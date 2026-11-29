import type { Pool, PoolClient } from 'pg';
import { PgRoomAdminRepository } from './room-admin.repository.js';
import type { StoredSeatRow } from './room-admin.repository.js';
import {
  areSeatLayoutsEqual,
  normalizeRoomUpsertInput,
  parseDatabaseId,
  parseRoomListFilters,
  RoomAdminError,
} from './room-admin.types.js';
import type {
  AdminActor,
  IBookingSeatGuard,
  ICinemaSetupQuery,
  NormalizedSeatInput,
  ProtectedSeatView,
  RoomDetailView,
  RoomListResponse,
  RoomSeatSummary,
  RoomSummaryView,
  SeatTypeCounts,
  SeatTypePriceInfo,
} from './room-admin.types.js';

export class RoomAdminService implements ICinemaSetupQuery, IBookingSeatGuard {
  constructor(
    private readonly pool: Pool,
    private readonly repo = new PgRoomAdminRepository(),
  ) {}

  private async transaction<T>(work: (tx: PoolClient) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      const tx = await this.pool.connect();
      try {
        await tx.query('BEGIN');
        await tx.query("SET LOCAL lock_timeout = '3s'");
        await tx.query("SET LOCAL statement_timeout = '5s'");
        const result = await work(tx);
        await tx.query('COMMIT');
        return result;
      } catch (error) {
        await tx.query('ROLLBACK').catch(() => undefined);
        const pgCode = (error as { code?: string }).code;
        if (attempt < 2 && (pgCode === '40001' || pgCode === '40P01')) continue;
        if (pgCode === '23505') {
          const constraint = (error as { constraint?: string }).constraint ?? '';
          if (constraint.includes('rooms_name')) {
            throw new RoomAdminError(
              409,
              'ROOM_NAME_EXISTS',
              'Tên phòng chiếu đã tồn tại trong hệ thống.',
              ['name'],
            );
          }
        }
        throw error;
      } finally {
        tx.release();
      }
    }
  }

  private async readOnlyTransaction<T>(work: (tx: PoolClient) => Promise<T>): Promise<T> {
    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await tx.query("SET LOCAL statement_timeout = '5s'");
      const result = await work(tx);
      await tx.query('COMMIT');
      return result;
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      tx.release();
    }
  }

  async listRooms(query: Record<string, unknown> = {}): Promise<RoomListResponse> {
    const filters = parseRoomListFilters(query);
    return this.readOnlyTransaction(async (tx) => {
      const asOf = await this.repo.now(tx);
      const { rooms, counts } = await this.repo.listRooms(tx, filters, asOf);
      const seatTypes = await this.repo.listSeatTypesWithPrices(tx, asOf);
      return { rooms, counts, seatTypes };
    });
  }

  async getRoomDetail(roomIdRaw: unknown): Promise<RoomDetailView> {
    const roomId = parseDatabaseId(roomIdRaw, 'id');
    return this.readOnlyTransaction(async (tx) => {
      const asOf = await this.repo.now(tx);
      const room = await this.repo.findRoomById(tx, roomId);
      if (!room) {
        throw new RoomAdminError(404, 'ROOM_NOT_FOUND', 'Không tìm thấy phòng chiếu.');
      }

      const currentLayout = await this.repo.findCurrentLayout(tx, roomId);
      const seats = await this.repo.listSeatsForRoomLayout(tx, roomId, currentLayout?.id ?? null);
      const upcomingShowtimes = await this.repo.listUpcomingShowtimes(tx, roomId, asOf);
      const rawProtectedSeats = await this.repo.listProtectedSeats(tx, roomId, asOf);
      const protectedSeats = this.filterEnforceableProtectedSeats(
        rawProtectedSeats,
        currentLayout?.id ?? null,
        seats,
      );
      const layoutHistory = await this.repo.listLayoutHistory(tx, roomId);
      const seatTypes = await this.repo.listSeatTypesWithPrices(tx, asOf);

      return this.composeRoomDetail({
        room,
        layoutId: currentLayout?.id ?? null,
        layoutVersion: currentLayout?.version ?? 1,
        gridRows: currentLayout?.grid_rows ?? room.grid_rows,
        gridCols: currentLayout?.grid_cols ?? room.grid_cols,
        seats,
        upcomingShowtimes,
        protectedSeats,
        layoutHistory,
        seatTypes,
      });
    });
  }

  async createRoom(actor: AdminActor, rawInput: unknown): Promise<RoomDetailView> {
    const actorId = parseDatabaseId(actor.userId, 'actorId');
    const input = normalizeRoomUpsertInput(rawInput);

    const createdRoomId = await this.transaction(async (tx) => {
      await this.repo.guardAdminActor(tx, actorId);
      if (await this.repo.roomNameExists(tx, input.name)) {
        throw new RoomAdminError(
          409,
          'ROOM_NAME_EXISTS',
          `Tên phòng chiếu "${input.name}" đã tồn tại.`,
          ['name'],
        );
      }
      const seatTypeIds = await this.repo.resolveSeatTypeIds(tx);
      const { roomId, layoutId } = await this.repo.insertRoomAndLayout(
        tx,
        actorId,
        input,
        seatTypeIds,
      );
      await this.repo.insertAuditLog(tx, {
        actorId,
        entityId: roomId,
        action: 'ROOM_CREATED',
        oldValue: null,
        newValue: {
          name: input.name,
          screenType: input.screenType,
          status: input.status,
          gridRows: input.gridRows,
          gridCols: input.gridCols,
          layoutId,
          layoutVersion: 1,
          totalSeats: input.seats.filter((s) => !s.isBlocked).length,
          blockedSeats: input.seats.filter((s) => s.isBlocked).length,
        },
      });
      return roomId;
    });

    const detail = await this.getRoomDetail(createdRoomId);
    return { ...detail, layoutRevisionCreated: true, preservedShowtimeCount: 0 };
  }

  async updateRoom(
    actor: AdminActor,
    roomIdRaw: unknown,
    rawInput: unknown,
  ): Promise<RoomDetailView> {
    const actorId = parseDatabaseId(actor.userId, 'actorId');
    const roomId = parseDatabaseId(roomIdRaw, 'id');
    const parsedInput = normalizeRoomUpsertInput(rawInput);

    const outcome = await this.transaction(async (tx) => {
      await this.repo.guardAdminActor(tx, actorId);
      // Lock order: rooms (FOR UPDATE) -> showtimes (ORDER BY id FOR NO KEY UPDATE).
      // Serializes cleanly against SeatHoldingService (which locks showtimes FOR SHARE only).
      const room = await this.repo.lockRoomById(tx, roomId);
      if (!room) {
        throw new RoomAdminError(404, 'ROOM_NOT_FOUND', 'Không tìm thấy phòng chiếu.');
      }

      const targetStatus = parsedInput.statusExplicit ? parsedInput.status : room.status;
      const input = { ...parsedInput, status: targetStatus };

      if (await this.repo.roomNameExists(tx, input.name, roomId)) {
        throw new RoomAdminError(
          409,
          'ROOM_NAME_EXISTS',
          `Tên phòng chiếu "${input.name}" đã tồn tại.`,
          ['name'],
        );
      }

      await this.repo.lockRoomShowtimes(tx, roomId);
      const currentLayout = await this.repo.ensureCurrentLayout(tx, room, actorId);
      const currentSeats = await this.repo.listSeatsForRoomLayout(tx, roomId, currentLayout.id);
      // Sample DB clock strictly AFTER all resource locks are held.
      const now = await this.repo.now(tx);
      const upcomingShowtimes = await this.repo.listUpcomingShowtimes(tx, roomId, now);

      // UC17 A3: deactivating via edit form must pass the same upcoming-showtime check.
      if (room.status === 'ACTIVE' && input.status === 'INACTIVE' && upcomingShowtimes.length > 0) {
        throw new RoomAdminError(
          409,
          'ROOM_HAS_UPCOMING_SHOWTIMES',
          'Phòng chiếu đang có suất chiếu sắp diễn ra, không thể chuyển sang Ngừng hoạt động.',
          ['status'],
          { affectedShowtimes: upcomingShowtimes },
        );
      }

      const layoutUnchanged = areSeatLayoutsEqual(
        currentLayout.grid_rows,
        currentLayout.grid_cols,
        currentSeats.map((s) => ({
          rowLabel: s.row_label,
          seatNumber: s.seat_number,
          seatType: s.seat_type,
          gridRow: s.grid_row,
          gridCol: s.grid_col,
          colSpan: s.col_span,
          isBlocked: s.is_blocked,
        })),
        input,
      );

      if (layoutUnchanged) {
        const metaChanged =
          room.name !== input.name ||
          room.screen_type !== input.screenType ||
          room.status !== input.status;
        if (metaChanged) {
          await this.repo.updateRoomMetadata(tx, roomId, input);
          await this.repo.insertAuditLog(tx, {
            actorId,
            entityId: roomId,
            action: 'ROOM_UPDATED',
            oldValue: {
              name: room.name,
              screenType: room.screen_type,
              status: room.status,
            },
            newValue: {
              name: input.name,
              screenType: input.screenType,
              status: input.status,
            },
          });
        }
        return { layoutRevisionCreated: false, preservedShowtimeCount: 0 };
      }

      // UC17 A2 + SAD §4.3 IBookingSeatGuard: seats with SOLD or unexpired HELD inventory
      // on upcoming SCHEDULED showtimes that belong to (or are still preserved in) the
      // current layout cannot be removed, moved, relabeled, retyped, or blocked.
      const rawProtectedSeats = await this.repo.listProtectedSeats(tx, roomId, now);
      const protectedSeats = this.filterEnforceableProtectedSeats(
        rawProtectedSeats,
        currentLayout.id,
        currentSeats,
      );
      if (protectedSeats.length > 0) {
        const violated = this.findViolatedProtectedSeats(protectedSeats, input.seats);
        if (violated.length > 0) {
          const violatedShowtimeIds = new Set(violated.flatMap((v) => v.showtimeIds));
          const affectedShowtimes = upcomingShowtimes.filter((sw) =>
            violatedShowtimeIds.has(sw.id),
          );
          throw new RoomAdminError(
            409,
            'ROOM_HAS_PROTECTED_SEATS',
            `Không thể xóa, di chuyển hoặc thay đổi các ghế đang giữ hoặc đã bán vé ở suất chiếu sắp tới (${violated.map((v) => v.label).join(', ')}).`,
            ['seats'],
            {
              affectedShowtimes,
              protectedSeats: violated,
            },
          );
        }
      }

      const seatTypeIds = await this.repo.resolveSeatTypeIds(tx);
      const preservedShowtimeCount = await this.repo.countExistingShowtimesInRoom(tx, roomId);
      const { layoutId, version } = await this.repo.createLayoutRevision(
        tx,
        actorId,
        roomId,
        currentLayout,
        input,
        seatTypeIds,
      );

      await this.repo.insertAuditLog(tx, {
        actorId,
        entityId: roomId,
        action: 'ROOM_LAYOUT_REVISION_CREATED',
        oldValue: {
          name: room.name,
          screenType: room.screen_type,
          status: room.status,
          layoutId: currentLayout.id,
          layoutVersion: currentLayout.version,
          gridRows: currentLayout.grid_rows,
          gridCols: currentLayout.grid_cols,
        },
        newValue: {
          name: input.name,
          screenType: input.screenType,
          status: input.status,
          layoutId,
          layoutVersion: version,
          gridRows: input.gridRows,
          gridCols: input.gridCols,
          totalSeats: input.seats.filter((s) => !s.isBlocked).length,
          blockedSeats: input.seats.filter((s) => s.isBlocked).length,
          preservedShowtimeCount,
        },
      });

      return { layoutRevisionCreated: true, preservedShowtimeCount };
    });

    const detail = await this.getRoomDetail(roomId);
    return {
      ...detail,
      layoutRevisionCreated: outcome.layoutRevisionCreated,
      preservedShowtimeCount: outcome.preservedShowtimeCount,
    };
  }

  async deactivateRoom(actor: AdminActor, roomIdRaw: unknown): Promise<RoomSummaryView> {
    const actorId = parseDatabaseId(actor.userId, 'actorId');
    const roomId = parseDatabaseId(roomIdRaw, 'id');

    return this.transaction(async (tx) => {
      await this.repo.guardAdminActor(tx, actorId);
      const room = await this.repo.lockRoomById(tx, roomId);
      if (!room) {
        throw new RoomAdminError(404, 'ROOM_NOT_FOUND', 'Không tìm thấy phòng chiếu.');
      }

      await this.repo.lockRoomShowtimes(tx, roomId);
      const now = await this.repo.now(tx);
      const upcoming = await this.repo.listUpcomingShowtimes(tx, roomId, now);
      if (upcoming.length > 0) {
        throw new RoomAdminError(
          409,
          'ROOM_HAS_UPCOMING_SHOWTIMES',
          'Phòng chiếu đang có suất chiếu sắp diễn ra, không thể vô hiệu hóa.',
          ['status'],
          { affectedShowtimes: upcoming },
        );
      }

      if (room.status !== 'INACTIVE') {
        await this.repo.setRoomStatus(tx, roomId, 'INACTIVE');
        await this.repo.insertAuditLog(tx, {
          actorId,
          entityId: roomId,
          action: 'ROOM_DEACTIVATED',
          oldValue: { status: room.status },
          newValue: { status: 'INACTIVE' },
        });
      }

      const summary = await this.repo.findRoomSummaryById(tx, roomId, now);
      if (!summary) {
        throw new RoomAdminError(404, 'ROOM_NOT_FOUND', 'Không tìm thấy phòng chiếu.');
      }
      return summary;
    });
  }

  async activateRoom(actor: AdminActor, roomIdRaw: unknown): Promise<RoomSummaryView> {
    const actorId = parseDatabaseId(actor.userId, 'actorId');
    const roomId = parseDatabaseId(roomIdRaw, 'id');

    return this.transaction(async (tx) => {
      await this.repo.guardAdminActor(tx, actorId);
      const room = await this.repo.lockRoomById(tx, roomId);
      if (!room) {
        throw new RoomAdminError(404, 'ROOM_NOT_FOUND', 'Không tìm thấy phòng chiếu.');
      }
      if (room.status !== 'ACTIVE') {
        await this.repo.setRoomStatus(tx, roomId, 'ACTIVE');
        await this.repo.insertAuditLog(tx, {
          actorId,
          entityId: roomId,
          action: 'ROOM_ACTIVATED',
          oldValue: { status: room.status },
          newValue: { status: 'ACTIVE' },
        });
      }
      const now = await this.repo.now(tx);
      const summary = await this.repo.findRoomSummaryById(tx, roomId, now);
      if (!summary) {
        throw new RoomAdminError(404, 'ROOM_NOT_FOUND', 'Không tìm thấy phòng chiếu.');
      }
      return summary;
    });
  }

  // ---- SAD §4.4 ICinemaSetupQuery ----

  async getSeatLayout(roomIds: string[]): Promise<RoomSeatSummary[]> {
    const validIds = roomIds.map((id) => parseDatabaseId(id, 'roomId'));
    return this.repo.getSeatLayoutSummaries(this.pool, validIds);
  }

  async getCurrentRoomLayout(roomId: string): Promise<RoomSeatSummary | null> {
    const validId = parseDatabaseId(roomId, 'roomId');
    const list = await this.repo.getSeatLayoutSummaries(this.pool, [validId]);
    return list[0] ?? null;
  }

  async getSeatTypePrices(at?: Date): Promise<SeatTypePriceInfo[]> {
    const asOf = at ?? (await this.repo.now(this.pool));
    return this.repo.listSeatTypesWithPrices(this.pool, asOf);
  }

  // ---- SAD §4.3/§4.4 IBookingSeatGuard ----

  async hasSoldSeats(roomId: string, now?: Date): Promise<boolean> {
    const validId = parseDatabaseId(roomId, 'roomId');
    const asOf = now ?? (await this.repo.now(this.pool));
    const protectedSeats = await this.repo.listProtectedSeats(this.pool, validId, asOf);
    return protectedSeats.some((s) => s.soldCount > 0);
  }

  async hasHeldSeats(roomId: string, now?: Date): Promise<boolean> {
    const validId = parseDatabaseId(roomId, 'roomId');
    const asOf = now ?? (await this.repo.now(this.pool));
    const protectedSeats = await this.repo.listProtectedSeats(this.pool, validId, asOf);
    return protectedSeats.some((s) => s.heldCount > 0);
  }

  async getProtectedSeatIds(roomId: string, now?: Date, tx?: PoolClient): Promise<string[]> {
    const validId = parseDatabaseId(roomId, 'roomId');
    const db = tx ?? this.pool;
    const asOf = now ?? (await this.repo.now(db));
    const protectedSeats = await this.repo.listProtectedSeats(db, validId, asOf);
    return protectedSeats.map((s) => s.seatId);
  }

  /**
   * Filters room-wide protected seats to those applicable to the current layout being edited:
   * - Always includes seats belonging to `currentLayoutId` (or legacy `layoutId === null`).
   * - Includes seats from an older pinned revision ONLY if that exact seat spec
   *   (label, gridRow, gridCol, colSpan, seatType, !isBlocked) still exists in `currentSeats`.
   * Prevents a post-hoc ticket sale on an already-diverged historical revision from bricking
   * unrelated edits on the current layout while preserving protection for shared seats.
   */
  private filterEnforceableProtectedSeats(
    protectedSeats: ProtectedSeatView[],
    currentLayoutId: string | null,
    currentSeats: StoredSeatRow[],
  ): ProtectedSeatView[] {
    const currentActiveSpecs = new Set(
      currentSeats
        .filter((s) => !s.is_blocked)
        .map(
          (s) =>
            `${s.row_label}${s.seat_number}|${s.grid_row}|${s.grid_col}|${s.col_span}|${s.seat_type}`,
        ),
    );
    return protectedSeats.filter((ps) => {
      if (currentLayoutId === null || ps.layoutId === currentLayoutId || ps.layoutId === null) {
        return true;
      }
      const key = `${ps.label}|${ps.gridRow}|${ps.gridCol}|${ps.colSpan}|${ps.seatType}`;
      return currentActiveSpecs.has(key);
    });
  }

  private findViolatedProtectedSeats(
    protectedSeats: ProtectedSeatView[],
    nextSeats: NormalizedSeatInput[],
  ): ProtectedSeatView[] {
    const nextByLabel = new Map<string, NormalizedSeatInput>();
    for (const s of nextSeats) {
      nextByLabel.set(s.label, s);
    }
    return protectedSeats.filter((prot) => {
      const candidate = nextByLabel.get(prot.label);
      if (!candidate) return true;
      return (
        candidate.isBlocked ||
        candidate.gridRow !== prot.gridRow ||
        candidate.gridCol !== prot.gridCol ||
        candidate.colSpan !== prot.colSpan ||
        candidate.seatType !== prot.seatType
      );
    });
  }

  private composeRoomDetail(params: {
    room: {
      id: string;
      name: string;
      screen_type: RoomDetailView['screenType'];
      status: RoomDetailView['status'];
    };
    layoutId: string | null;
    layoutVersion: number;
    gridRows: number;
    gridCols: number;
    seats: StoredSeatRow[];
    upcomingShowtimes: RoomDetailView['upcomingShowtimes'];
    protectedSeats: RoomDetailView['protectedSeats'];
    layoutHistory: RoomDetailView['layoutHistory'];
    seatTypes: RoomDetailView['seatTypes'];
  }): RoomDetailView {
    const counts: SeatTypeCounts = { STANDARD: 0, VIP: 0, COUPLE: 0 };
    let totalSeats = 0;
    let blockedSeats = 0;
    for (const s of params.seats) {
      if (s.is_blocked) {
        blockedSeats += 1;
      } else {
        totalSeats += 1;
        counts[s.seat_type] += 1;
      }
    }
    const upcomingSoldSeatCount = params.upcomingShowtimes.reduce(
      (sum, sw) => sum + sw.soldCount,
      0,
    );
    const upcomingHeldSeatCount = params.upcomingShowtimes.reduce(
      (sum, sw) => sum + sw.heldCount,
      0,
    );

    return {
      id: params.room.id,
      name: params.room.name,
      screenType: params.room.screen_type,
      status: params.room.status,
      gridRows: params.gridRows,
      gridCols: params.gridCols,
      layoutId: params.layoutId,
      layoutVersion: params.layoutVersion,
      totalSeats,
      blockedSeats,
      seatTypeCounts: counts,
      upcomingShowtimeCount: params.upcomingShowtimes.length,
      upcomingSoldSeatCount,
      upcomingHeldSeatCount,
      seats: this.repo.buildSeatViews(params.seats, params.protectedSeats, params.layoutId),
      upcomingShowtimes: params.upcomingShowtimes,
      protectedSeats: params.protectedSeats,
      layoutHistory: params.layoutHistory,
      seatTypes: params.seatTypes,
    };
  }
}
