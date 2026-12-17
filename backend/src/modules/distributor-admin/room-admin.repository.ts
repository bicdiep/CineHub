import type { Pool, PoolClient } from 'pg';
import { CINEMA_TIME_ZONE } from '../movie-catalog/catalog.types.js';
import { formatVietnamIso } from './approval.repository.js';
import { RoomAdminError } from './room-admin.types.js';
import type {
  AffectedShowtimeView,
  LayoutRevisionSummary,
  NormalizedRoomUpsertInput,
  NormalizedSeatInput,
  ProtectedSeatView,
  RoomListFilters,
  RoomSeatSummary,
  RoomSeatView,
  RoomStatus,
  RoomSummaryView,
  ScreenType,
  SeatTypeCode,
  SeatTypePriceInfo,
} from './room-admin.types.js';

type DbHandle = Pool | PoolClient;

export interface LockedRoomRow {
  id: string;
  name: string;
  screen_type: ScreenType;
  grid_rows: number;
  grid_cols: number;
  status: RoomStatus;
}

export interface CurrentLayoutRow {
  id: string;
  room_id: string;
  version: number;
  grid_rows: number;
  grid_cols: number;
}

export interface StoredSeatRow {
  id: string;
  row_label: string;
  seat_number: number;
  seat_type: SeatTypeCode;
  grid_row: number;
  grid_col: number;
  col_span: 1 | 2;
  is_blocked: boolean;
}

export class PgRoomAdminRepository {
  async now(db: DbHandle): Promise<Date> {
    const { rows } = await db.query<{ now: Date }>(
      "SELECT date_trunc('milliseconds', clock_timestamp()) AS now",
    );
    return rows[0]!.now;
  }

  async guardAdminActor(tx: PoolClient, userId: string): Promise<void> {
    const { rows } = await tx.query<{ role: string; status: string }>(
      'SELECT role, status FROM users WHERE id = $1 FOR SHARE',
      [userId],
    );
    const actor = rows[0];
    if (!actor || actor.status !== 'ACTIVE') {
      throw new RoomAdminError(401, 'SESSION_INVALID', 'Phiên đăng nhập không còn hợp lệ.');
    }
    if (actor.role !== 'ADMIN') {
      throw new RoomAdminError(403, 'FORBIDDEN', 'Chỉ Quản trị viên mới có quyền thực hiện.');
    }
  }

  async listSeatTypesWithPrices(db: DbHandle, asOf: Date): Promise<SeatTypePriceInfo[]> {
    const { rows } = await db.query<{
      id: string;
      code: SeatTypeCode;
      name: string;
      description: string | null;
      price: string | null;
    }>(
      `SELECT st.id::text AS id, st.code, st.name, st.description,
              (SELECT p.price::text
                 FROM seat_type_prices p
                WHERE p.seat_type_id = st.id AND p.effective_from <= $1
                ORDER BY p.effective_from DESC
                LIMIT 1) AS price
         FROM seat_types st
        ORDER BY CASE st.code WHEN 'STANDARD' THEN 1 WHEN 'VIP' THEN 2 ELSE 3 END`,
      [asOf],
    );
    return rows.map((r) => ({
      seatTypeId: r.id,
      seatType: r.code,
      name: r.name,
      description: r.description,
      price: r.price,
    }));
  }

  async resolveSeatTypeIds(tx: PoolClient): Promise<Map<SeatTypeCode, string>> {
    const { rows } = await tx.query<{ id: string; code: SeatTypeCode }>(
      'SELECT id::text AS id, code FROM seat_types',
    );
    const byCode = new Map<SeatTypeCode, string>();
    for (const row of rows) {
      byCode.set(row.code, row.id);
    }
    for (const required of ['STANDARD', 'VIP', 'COUPLE'] as const) {
      if (!byCode.has(required)) {
        throw new RoomAdminError(
          500,
          'SEAT_TYPES_UNINITIALIZED',
          `Danh mục loại ghế chuẩn chưa có ${required}.`,
        );
      }
    }
    return byCode;
  }

  async listRooms(
    db: DbHandle,
    filters: RoomListFilters,
    asOf: Date,
  ): Promise<{
    rooms: RoomSummaryView[];
    counts: { all: number; active: number; inactive: number };
  }> {
    const params: unknown[] = [asOf];
    const predicates: string[] = [];

    if (filters.status !== 'ALL') {
      params.push(filters.status);
      predicates.push(`r.status = $${params.length}`);
    }
    if (filters.screenType !== 'ALL') {
      params.push(filters.screenType);
      predicates.push(`r.screen_type = $${params.length}`);
    }
    if (filters.q) {
      params.push(`%${filters.q.replace(/[\\%_]/g, '\\$&')}%`);
      predicates.push(`r.name ILIKE $${params.length} ESCAPE '\\'`);
    }
    const whereSql = predicates.length ? `WHERE ${predicates.join(' AND ')}` : '';

    const listRes = await db.query<{
      id: string;
      name: string;
      screen_type: ScreenType;
      status: RoomStatus;
      grid_rows: number;
      grid_cols: number;
      layout_id: string | null;
      layout_version: number;
      total_seats: string;
      blocked_seats: string;
      standard_seats: string;
      vip_seats: string;
      couple_seats: string;
      upcoming_showtime_count: string;
      upcoming_sold_count: string;
      upcoming_held_count: string;
    }>(
      `SELECT r.id::text AS id,
              r.name,
              r.screen_type,
              r.status,
              COALESCE(l.grid_rows, r.grid_rows) AS grid_rows,
              COALESCE(l.grid_cols, r.grid_cols) AS grid_cols,
              l.id::text AS layout_id,
              COALESCE(l.version, 1) AS layout_version,
              COALESCE(sc.total_seats, 0)::text AS total_seats,
              COALESCE(sc.blocked_seats, 0)::text AS blocked_seats,
              COALESCE(sc.standard_seats, 0)::text AS standard_seats,
              COALESCE(sc.vip_seats, 0)::text AS vip_seats,
              COALESCE(sc.couple_seats, 0)::text AS couple_seats,
              COALESCE(sh.upcoming_showtime_count, 0)::text AS upcoming_showtime_count,
              COALESCE(sh.upcoming_sold_count, 0)::text AS upcoming_sold_count,
              COALESCE(sh.upcoming_held_count, 0)::text AS upcoming_held_count
         FROM rooms r
         LEFT JOIN room_seat_layouts l ON l.room_id = r.id AND l.is_current
         LEFT JOIN LATERAL (
           SELECT count(*) FILTER (WHERE NOT s.is_blocked) AS total_seats,
                  count(*) FILTER (WHERE s.is_blocked) AS blocked_seats,
                  count(*) FILTER (WHERE NOT s.is_blocked AND st.code = 'STANDARD') AS standard_seats,
                  count(*) FILTER (WHERE NOT s.is_blocked AND st.code = 'VIP') AS vip_seats,
                  count(*) FILTER (WHERE NOT s.is_blocked AND st.code = 'COUPLE') AS couple_seats
             FROM seats s
             JOIN seat_types st ON st.id = s.seat_type_id
            WHERE s.room_id = r.id
              AND ((l.id IS NOT NULL AND s.layout_id = l.id) OR (l.id IS NULL AND s.is_active))
         ) sc ON TRUE
         LEFT JOIN LATERAL (
           SELECT count(DISTINCT sw.id) AS upcoming_showtime_count,
                  count(i.seat_id) FILTER (WHERE i.state = 'SOLD') AS upcoming_sold_count,
                  count(i.seat_id) FILTER (WHERE i.state = 'HELD' AND i.expires_at > $1) AS upcoming_held_count
             FROM showtimes sw
             LEFT JOIN showtime_seat_inventory i ON i.showtime_id = sw.id
            WHERE sw.room_id = r.id AND sw.status = 'SCHEDULED' AND sw.start_time > $1
         ) sh ON TRUE
         ${whereSql}
        ORDER BY CASE r.status WHEN 'ACTIVE' THEN 0 ELSE 1 END, lower(r.name), r.id`,
      params,
    );
    const countRes = await db.query<{
      all_count: string;
      active_count: string;
      inactive_count: string;
    }>(
      `SELECT count(*)::text AS all_count,
              count(*) FILTER (WHERE status = 'ACTIVE')::text AS active_count,
              count(*) FILTER (WHERE status = 'INACTIVE')::text AS inactive_count
         FROM rooms`,
    );

    const c = countRes.rows[0];
    return {
      rooms: listRes.rows.map((row) => ({
        id: row.id,
        name: row.name,
        screenType: row.screen_type,
        status: row.status,
        gridRows: row.grid_rows,
        gridCols: row.grid_cols,
        layoutId: row.layout_id,
        layoutVersion: row.layout_version,
        totalSeats: Number(row.total_seats),
        blockedSeats: Number(row.blocked_seats),
        seatTypeCounts: {
          STANDARD: Number(row.standard_seats),
          VIP: Number(row.vip_seats),
          COUPLE: Number(row.couple_seats),
        },
        upcomingShowtimeCount: Number(row.upcoming_showtime_count),
        upcomingSoldSeatCount: Number(row.upcoming_sold_count),
        upcomingHeldSeatCount: Number(row.upcoming_held_count),
      })),
      counts: {
        all: Number(c?.all_count ?? 0),
        active: Number(c?.active_count ?? 0),
        inactive: Number(c?.inactive_count ?? 0),
      },
    };
  }

  async findRoomSummaryById(
    db: DbHandle,
    roomId: string,
    asOf: Date,
  ): Promise<RoomSummaryView | null> {
    const { rows } = await db.query<{
      id: string;
      name: string;
      screen_type: ScreenType;
      status: RoomStatus;
      grid_rows: number;
      grid_cols: number;
      layout_id: string | null;
      layout_version: number;
      total_seats: string;
      blocked_seats: string;
      standard_seats: string;
      vip_seats: string;
      couple_seats: string;
      upcoming_showtime_count: string;
      upcoming_sold_count: string;
      upcoming_held_count: string;
    }>(
      `SELECT r.id::text AS id,
              r.name,
              r.screen_type,
              r.status,
              COALESCE(l.grid_rows, r.grid_rows) AS grid_rows,
              COALESCE(l.grid_cols, r.grid_cols) AS grid_cols,
              l.id::text AS layout_id,
              COALESCE(l.version, 1) AS layout_version,
              COALESCE(sc.total_seats, 0)::text AS total_seats,
              COALESCE(sc.blocked_seats, 0)::text AS blocked_seats,
              COALESCE(sc.standard_seats, 0)::text AS standard_seats,
              COALESCE(sc.vip_seats, 0)::text AS vip_seats,
              COALESCE(sc.couple_seats, 0)::text AS couple_seats,
              COALESCE(sh.upcoming_showtime_count, 0)::text AS upcoming_showtime_count,
              COALESCE(sh.upcoming_sold_count, 0)::text AS upcoming_sold_count,
              COALESCE(sh.upcoming_held_count, 0)::text AS upcoming_held_count
         FROM rooms r
         LEFT JOIN room_seat_layouts l ON l.room_id = r.id AND l.is_current
         LEFT JOIN LATERAL (
           SELECT count(*) FILTER (WHERE NOT s.is_blocked) AS total_seats,
                  count(*) FILTER (WHERE s.is_blocked) AS blocked_seats,
                  count(*) FILTER (WHERE NOT s.is_blocked AND st.code = 'STANDARD') AS standard_seats,
                  count(*) FILTER (WHERE NOT s.is_blocked AND st.code = 'VIP') AS vip_seats,
                  count(*) FILTER (WHERE NOT s.is_blocked AND st.code = 'COUPLE') AS couple_seats
             FROM seats s
             JOIN seat_types st ON st.id = s.seat_type_id
            WHERE s.room_id = r.id
              AND ((l.id IS NOT NULL AND s.layout_id = l.id) OR (l.id IS NULL AND s.is_active))
         ) sc ON TRUE
         LEFT JOIN LATERAL (
           SELECT count(DISTINCT sw.id) AS upcoming_showtime_count,
                  count(i.seat_id) FILTER (WHERE i.state = 'SOLD') AS upcoming_sold_count,
                  count(i.seat_id) FILTER (WHERE i.state = 'HELD' AND i.expires_at > $2) AS upcoming_held_count
             FROM showtimes sw
             LEFT JOIN showtime_seat_inventory i ON i.showtime_id = sw.id
            WHERE sw.room_id = r.id AND sw.status = 'SCHEDULED' AND sw.start_time > $2
         ) sh ON TRUE
        WHERE r.id = $1`,
      [roomId, asOf],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      screenType: row.screen_type,
      status: row.status,
      gridRows: row.grid_rows,
      gridCols: row.grid_cols,
      layoutId: row.layout_id,
      layoutVersion: row.layout_version,
      totalSeats: Number(row.total_seats),
      blockedSeats: Number(row.blocked_seats),
      seatTypeCounts: {
        STANDARD: Number(row.standard_seats),
        VIP: Number(row.vip_seats),
        COUPLE: Number(row.couple_seats),
      },
      upcomingShowtimeCount: Number(row.upcoming_showtime_count),
      upcomingSoldSeatCount: Number(row.upcoming_sold_count),
      upcomingHeldSeatCount: Number(row.upcoming_held_count),
    };
  }

  async findRoomById(db: DbHandle, roomId: string): Promise<LockedRoomRow | null> {
    const { rows } = await db.query<LockedRoomRow>(
      `SELECT id::text AS id, name, screen_type, grid_rows, grid_cols, status
         FROM rooms WHERE id = $1`,
      [roomId],
    );
    return rows[0] ?? null;
  }

  async lockRoomById(tx: PoolClient, roomId: string): Promise<LockedRoomRow | null> {
    const { rows } = await tx.query<LockedRoomRow>(
      `SELECT id::text AS id, name, screen_type, grid_rows, grid_cols, status
         FROM rooms WHERE id = $1 FOR UPDATE`,
      [roomId],
    );
    return rows[0] ?? null;
  }

  async findCurrentLayout(db: DbHandle, roomId: string): Promise<CurrentLayoutRow | null> {
    const { rows } = await db.query<CurrentLayoutRow>(
      `SELECT id::text AS id, room_id::text AS room_id, version, grid_rows, grid_cols
         FROM room_seat_layouts
        WHERE room_id = $1 AND is_current
        LIMIT 1`,
      [roomId],
    );
    return rows[0] ?? null;
  }

  /**
   * Ensures rooms seeded via SQL without a `room_seat_layouts` row (e.g. demo.sql run after schema)
   * get a canonical version=1 layout and all legacy seats & showtimes are pinned to it before editing.
   */
  async ensureCurrentLayout(
    tx: PoolClient,
    room: LockedRoomRow,
    actorId: string | null,
  ): Promise<CurrentLayoutRow> {
    const existing = await tx.query<CurrentLayoutRow>(
      `SELECT id::text AS id, room_id::text AS room_id, version, grid_rows, grid_cols
         FROM room_seat_layouts
        WHERE room_id = $1 AND is_current
        FOR UPDATE`,
      [room.id],
    );
    let current = existing.rows[0];
    if (!current) {
      const inserted = await tx.query<CurrentLayoutRow>(
        `INSERT INTO room_seat_layouts (room_id, version, grid_rows, grid_cols, is_current, created_by)
         VALUES ($1, 1, $2, $3, TRUE, $4)
         RETURNING id::text AS id, room_id::text AS room_id, version, grid_rows, grid_cols`,
        [room.id, room.grid_rows, room.grid_cols, actorId],
      );
      current = inserted.rows[0]!;
    }
    await tx.query(
      'UPDATE seats SET layout_id = $2 WHERE room_id = $1 AND is_active AND layout_id IS NULL',
      [room.id, current.id],
    );
    await tx.query('UPDATE showtimes SET layout_id = $2 WHERE room_id = $1 AND layout_id IS NULL', [
      room.id,
      current.id,
    ]);
    return current;
  }

  async listSeatsForRoomLayout(
    db: DbHandle,
    roomId: string,
    layoutId: string | null,
  ): Promise<StoredSeatRow[]> {
    const { rows } = await db.query<StoredSeatRow>(
      `SELECT s.id::text AS id,
              s.row_label,
              s.seat_number,
              st.code AS seat_type,
              s.grid_row,
              s.grid_col,
              s.col_span,
              s.is_blocked
         FROM seats s
         JOIN seat_types st ON st.id = s.seat_type_id
        WHERE s.room_id = $1
          AND (($2::bigint IS NOT NULL AND s.layout_id = $2) OR ($2::bigint IS NULL AND s.is_active))
        ORDER BY s.grid_row ASC, s.grid_col ASC, s.id ASC`,
      [roomId, layoutId],
    );
    return rows;
  }

  async listLayoutHistory(db: DbHandle, roomId: string): Promise<LayoutRevisionSummary[]> {
    const { rows } = await db.query<{
      id: string;
      version: number;
      grid_rows: number;
      grid_cols: number;
      is_current: boolean;
      created_at: Date;
      total_seats: string;
      blocked_seats: string;
    }>(
      `SELECT l.id::text AS id,
              l.version,
              l.grid_rows,
              l.grid_cols,
              l.is_current,
              l.created_at,
              count(s.id) FILTER (WHERE NOT s.is_blocked)::text AS total_seats,
              count(s.id) FILTER (WHERE s.is_blocked)::text AS blocked_seats
         FROM room_seat_layouts l
         LEFT JOIN seats s ON s.layout_id = l.id
        WHERE l.room_id = $1
        GROUP BY l.id
        ORDER BY l.version DESC`,
      [roomId],
    );
    return rows.map((r) => ({
      id: r.id,
      version: r.version,
      gridRows: r.grid_rows,
      gridCols: r.grid_cols,
      isCurrent: r.is_current,
      totalSeats: Number(r.total_seats),
      blockedSeats: Number(r.blocked_seats),
      createdAt: formatVietnamIso(r.created_at),
    }));
  }

  /**
   * Acquires deterministic FOR NO KEY UPDATE locks on all relevant showtimes for a room
   * (any SCHEDULED showtime or legacy unpinned showtime) in ascending id order.
   * Because SeatHoldingService locks showtimes FOR SHARE (and never locks rooms),
   * locking rooms (FOR UPDATE) -> showtimes (ORDER BY id FOR NO KEY UPDATE) serializes
   * UC17 A2/A3 checks against concurrent holds/checkouts with zero lock-upgrade deadlocks.
   */
  async lockRoomShowtimes(tx: PoolClient, roomId: string): Promise<void> {
    await tx.query(
      `SELECT id FROM showtimes
        WHERE room_id = $1 AND (status = 'SCHEDULED' OR layout_id IS NULL)
        ORDER BY id ASC
        FOR NO KEY UPDATE`,
      [roomId],
    );
  }

  async listUpcomingShowtimes(
    db: DbHandle,
    roomId: string,
    asOf: Date,
  ): Promise<AffectedShowtimeView[]> {
    const { rows } = await db.query<{
      id: string;
      movie_id: string;
      movie_title: string;
      start_time: Date;
      local_date: string;
      local_time: string;
      layout_id: string | null;
      sold_count: string;
      held_count: string;
      protected_labels: string[] | null;
    }>(
      `SELECT sw.id::text AS id,
              sw.movie_id::text AS movie_id,
              COALESCE(m.title, 'Suất chiếu #' || sw.id::text) AS movie_title,
              sw.start_time,
              to_char(sw.start_time AT TIME ZONE '${CINEMA_TIME_ZONE}', 'YYYY-MM-DD') AS local_date,
              to_char(sw.start_time AT TIME ZONE '${CINEMA_TIME_ZONE}', 'HH24:MI') AS local_time,
              sw.layout_id::text AS layout_id,
              count(i.seat_id) FILTER (WHERE i.state = 'SOLD')::text AS sold_count,
              count(i.seat_id) FILTER (WHERE i.state = 'HELD' AND i.expires_at > $2)::text AS held_count,
              array_agg(se.row_label || se.seat_number::text ORDER BY se.grid_row, se.grid_col)
                FILTER (WHERE i.state = 'SOLD' OR (i.state = 'HELD' AND i.expires_at > $2)) AS protected_labels
         FROM showtimes sw
         LEFT JOIN movies m ON m.id = sw.movie_id
         LEFT JOIN showtime_seat_inventory i ON i.showtime_id = sw.id
         LEFT JOIN seats se ON se.id = i.seat_id
        WHERE sw.room_id = $1 AND sw.status = 'SCHEDULED' AND sw.start_time > $2
        GROUP BY sw.id, m.title
        ORDER BY sw.start_time ASC, sw.id ASC`,
      [roomId, asOf],
    );
    return rows.map((r) => ({
      id: r.id,
      movieId: r.movie_id,
      movieTitle: r.movie_title,
      startTime: formatVietnamIso(r.start_time),
      localDate: r.local_date,
      localTime: r.local_time,
      layoutId: r.layout_id,
      soldCount: Number(r.sold_count),
      heldCount: Number(r.held_count),
      protectedSeatLabels: r.protected_labels ?? [],
    }));
  }

  async listProtectedSeats(db: DbHandle, roomId: string, asOf: Date): Promise<ProtectedSeatView[]> {
    const { rows } = await db.query<{
      seat_id: string;
      layout_id: string | null;
      row_label: string;
      seat_number: number;
      seat_type: SeatTypeCode;
      grid_row: number;
      grid_col: number;
      col_span: 1 | 2;
      sold_count: string;
      held_count: string;
      showtime_ids: string[];
    }>(
      `SELECT se.id::text AS seat_id,
              se.layout_id::text AS layout_id,
              se.row_label,
              se.seat_number,
              st.code AS seat_type,
              se.grid_row,
              se.grid_col,
              se.col_span,
              count(*) FILTER (WHERE i.state = 'SOLD')::text AS sold_count,
              count(*) FILTER (WHERE i.state = 'HELD' AND i.expires_at > $2)::text AS held_count,
              array_agg(DISTINCT sw.id::text ORDER BY sw.id::text) AS showtime_ids
         FROM showtimes sw
         JOIN showtime_seat_inventory i ON i.showtime_id = sw.id
         JOIN seats se ON se.id = i.seat_id
         JOIN seat_types st ON st.id = se.seat_type_id
        WHERE sw.room_id = $1
          AND sw.status = 'SCHEDULED'
          AND sw.start_time > $2
          AND (i.state = 'SOLD' OR (i.state = 'HELD' AND i.expires_at > $2))
        GROUP BY se.id, st.code
        ORDER BY se.grid_row ASC, se.grid_col ASC, se.id ASC`,
      [roomId, asOf],
    );
    return rows.map((r) => ({
      seatId: r.seat_id,
      layoutId: r.layout_id,
      label: `${r.row_label}${r.seat_number}`,
      rowLabel: r.row_label,
      seatNumber: r.seat_number,
      seatType: r.seat_type,
      gridRow: r.grid_row,
      gridCol: r.grid_col,
      colSpan: r.col_span,
      soldCount: Number(r.sold_count),
      heldCount: Number(r.held_count),
      showtimeIds: r.showtime_ids ?? [],
    }));
  }

  async roomNameExists(tx: PoolClient, name: string, excludeRoomId?: string): Promise<boolean> {
    const { rowCount } = await tx.query(
      `SELECT 1 FROM rooms
        WHERE lower(btrim(name)) = lower(btrim($1))
          AND ($2::bigint IS NULL OR id <> $2)
        LIMIT 1`,
      [name, excludeRoomId ?? null],
    );
    return (rowCount ?? 0) > 0;
  }

  async countExistingShowtimesInRoom(tx: PoolClient, roomId: string): Promise<number> {
    const { rows } = await tx.query<{ cnt: string }>(
      'SELECT count(*)::text AS cnt FROM showtimes WHERE room_id = $1',
      [roomId],
    );
    return Number(rows[0]?.cnt ?? 0);
  }

  async insertRoomAndLayout(
    tx: PoolClient,
    actorId: string,
    input: NormalizedRoomUpsertInput,
    seatTypeIds: Map<SeatTypeCode, string>,
  ): Promise<{ roomId: string; layoutId: string }> {
    const roomRes = await tx.query<{ id: string }>(
      `INSERT INTO rooms (name, screen_type, grid_rows, grid_cols, status)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id::text AS id`,
      [input.name, input.screenType, input.gridRows, input.gridCols, input.status],
    );
    const roomId = roomRes.rows[0]!.id;

    const layoutRes = await tx.query<{ id: string }>(
      `INSERT INTO room_seat_layouts (room_id, version, grid_rows, grid_cols, is_current, created_by)
       VALUES ($1, 1, $2, $3, TRUE, $4)
       RETURNING id::text AS id`,
      [roomId, input.gridRows, input.gridCols, actorId],
    );
    const layoutId = layoutRes.rows[0]!.id;

    await this.insertSeatsBatch(tx, roomId, layoutId, input.seats, seatTypeIds);
    return { roomId, layoutId };
  }

  async updateRoomMetadata(
    tx: PoolClient,
    roomId: string,
    input: Pick<NormalizedRoomUpsertInput, 'name' | 'screenType' | 'status'>,
  ): Promise<void> {
    await tx.query('UPDATE rooms SET name = $2, screen_type = $3, status = $4 WHERE id = $1', [
      roomId,
      input.name,
      input.screenType,
      input.status,
    ]);
  }

  async createLayoutRevision(
    tx: PoolClient,
    actorId: string,
    roomId: string,
    currentLayout: CurrentLayoutRow,
    input: NormalizedRoomUpsertInput,
    seatTypeIds: Map<SeatTypeCode, string>,
  ): Promise<{ layoutId: string; version: number }> {
    // Pin any legacy unpinned showtimes to the prior layout before switching `is_current`
    // so existing showtimes never drift when the new revision becomes current.
    await tx.query('UPDATE showtimes SET layout_id = $2 WHERE room_id = $1 AND layout_id IS NULL', [
      roomId,
      currentLayout.id,
    ]);

    await tx.query(
      'UPDATE room_seat_layouts SET is_current = FALSE WHERE room_id = $1 AND is_current',
      [roomId],
    );

    await tx.query('UPDATE seats SET is_active = FALSE WHERE room_id = $1 AND is_active', [roomId]);

    const nextVersion = currentLayout.version + 1;
    const layoutRes = await tx.query<{ id: string }>(
      `INSERT INTO room_seat_layouts (room_id, version, grid_rows, grid_cols, is_current, created_by)
       VALUES ($1, $2, $3, $4, TRUE, $5)
       RETURNING id::text AS id`,
      [roomId, nextVersion, input.gridRows, input.gridCols, actorId],
    );
    const layoutId = layoutRes.rows[0]!.id;

    await this.insertSeatsBatch(tx, roomId, layoutId, input.seats, seatTypeIds);

    await tx.query(
      'UPDATE rooms SET name = $2, screen_type = $3, grid_rows = $4, grid_cols = $5, status = $6 WHERE id = $1',
      [roomId, input.name, input.screenType, input.gridRows, input.gridCols, input.status],
    );

    return { layoutId, version: nextVersion };
  }

  async setRoomStatus(tx: PoolClient, roomId: string, status: RoomStatus): Promise<void> {
    await tx.query('UPDATE rooms SET status = $2 WHERE id = $1', [roomId, status]);
  }

  private async insertSeatsBatch(
    tx: PoolClient,
    roomId: string,
    layoutId: string,
    seats: NormalizedSeatInput[],
    seatTypeIds: Map<SeatTypeCode, string>,
  ): Promise<void> {
    if (seats.length === 0) return;
    const valuesSql: string[] = [];
    const params: unknown[] = [];

    for (const s of seats) {
      const seatTypeId = seatTypeIds.get(s.seatType)!;
      const offset = params.length;
      params.push(
        roomId,
        layoutId,
        s.rowLabel,
        s.seatNumber,
        seatTypeId,
        s.gridRow,
        s.gridCol,
        s.colSpan,
        s.isBlocked,
      );
      valuesSql.push(
        `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7}, $${offset + 8}, $${offset + 9}, TRUE)`,
      );
    }

    await tx.query(
      `INSERT INTO seats (
         room_id, layout_id, row_label, seat_number, seat_type_id,
         grid_row, grid_col, col_span, is_blocked, is_active
       ) VALUES ${valuesSql.join(', ')}`,
      params,
    );
  }

  async insertAuditLog(
    tx: PoolClient,
    entry: {
      actorId: string;
      entityId: string;
      action: string;
      oldValue: Record<string, unknown> | null;
      newValue: Record<string, unknown> | null;
      reason?: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO audit_log (actor_id, entity_type, entity_id, action, old_value, new_value, reason)
       VALUES ($1, 'ROOM', $2, $3, $4, $5, $6)`,
      [
        entry.actorId,
        entry.entityId,
        entry.action,
        entry.oldValue ? JSON.stringify(entry.oldValue) : null,
        entry.newValue ? JSON.stringify(entry.newValue) : null,
        entry.reason ?? null,
      ],
    );
  }

  async getSeatLayoutSummaries(db: DbHandle, roomIds: string[]): Promise<RoomSeatSummary[]> {
    if (roomIds.length === 0) return [];
    const { rows } = await db.query<{
      id: string;
      name: string;
      screen_type: ScreenType;
      status: RoomStatus;
      layout_id: string | null;
      layout_version: number;
      grid_rows: number;
      grid_cols: number;
      total_seats: string;
      seat_types: SeatTypeCode[] | null;
    }>(
      `SELECT r.id::text AS id,
              r.name,
              r.screen_type,
              r.status,
              l.id::text AS layout_id,
              COALESCE(l.version, 1) AS layout_version,
              COALESCE(l.grid_rows, r.grid_rows) AS grid_rows,
              COALESCE(l.grid_cols, r.grid_cols) AS grid_cols,
              COALESCE(sc.total_seats, 0)::text AS total_seats,
              sc.seat_types
         FROM rooms r
         LEFT JOIN room_seat_layouts l ON l.room_id = r.id AND l.is_current
         LEFT JOIN LATERAL (
           SELECT count(*) FILTER (WHERE NOT s.is_blocked) AS total_seats,
                  array_agg(DISTINCT st.code ORDER BY st.code) FILTER (WHERE NOT s.is_blocked) AS seat_types
             FROM seats s
             JOIN seat_types st ON st.id = s.seat_type_id
            WHERE s.room_id = r.id
              AND ((l.id IS NOT NULL AND s.layout_id = l.id) OR (l.id IS NULL AND s.is_active))
         ) sc ON TRUE
        WHERE r.id = ANY($1::bigint[])
        ORDER BY r.id ASC`,
      [roomIds],
    );
    return rows.map((r) => ({
      roomId: r.id,
      roomName: r.name,
      screenType: r.screen_type,
      status: r.status,
      layoutId: r.layout_id,
      layoutVersion: r.layout_version,
      gridRows: r.grid_rows,
      gridCols: r.grid_cols,
      totalSeats: Number(r.total_seats),
      seatTypes: r.seat_types ?? [],
    }));
  }

  buildSeatViews(
    seats: StoredSeatRow[],
    protectedSeats: ProtectedSeatView[],
    currentLayoutId: string | null = null,
  ): RoomSeatView[] {
    // Only protect seats that belong to the current layout or still match the exact physical
    // spec (label, gridRow, gridCol, colSpan, seatType, !isBlocked) in the current layout.
    // Aggregate soldCount/heldCount across multiple revisions without silently overwriting.
    const specKey = (s: {
      label: string;
      gridRow: number;
      gridCol: number;
      colSpan: number;
      seatType: SeatTypeCode;
    }) => `${s.label}|${s.gridRow}|${s.gridCol}|${s.colSpan}|${s.seatType}`;

    const bySeatId = new Map<string, { sold: number; held: number }>();
    const bySpec = new Map<string, { sold: number; held: number }>();

    for (const ps of protectedSeats) {
      if (currentLayoutId === null || ps.layoutId === currentLayoutId || ps.layoutId === null) {
        const prev = bySeatId.get(ps.seatId) ?? { sold: 0, held: 0 };
        bySeatId.set(ps.seatId, { sold: prev.sold + ps.soldCount, held: prev.held + ps.heldCount });
      }
      const key = specKey(ps);
      const prevSpec = bySpec.get(key) ?? { sold: 0, held: 0 };
      bySpec.set(key, { sold: prevSpec.sold + ps.soldCount, held: prevSpec.held + ps.heldCount });
    }

    return seats.map((s) => {
      const label = `${s.row_label}${s.seat_number}`;
      const matched =
        bySeatId.get(s.id) ??
        (!s.is_blocked
          ? bySpec.get(
              specKey({
                label,
                gridRow: s.grid_row,
                gridCol: s.grid_col,
                colSpan: s.col_span,
                seatType: s.seat_type,
              }),
            )
          : undefined);
      return {
        id: s.id,
        rowLabel: s.row_label,
        seatNumber: s.seat_number,
        label,
        seatType: s.seat_type,
        gridRow: s.grid_row,
        gridCol: s.grid_col,
        colSpan: s.col_span,
        isBlocked: s.is_blocked,
        isProtected: Boolean(matched),
        soldCount: matched?.sold ?? 0,
        heldCount: matched?.held ?? 0,
      };
    });
  }
}
