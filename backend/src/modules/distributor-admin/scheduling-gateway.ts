import type { Pool } from 'pg';
import { ApprovalPolicy } from './approval.policy.js';
import { formatVietnamIso, PgApprovalRepository } from './approval.repository.js';
import type { IApprovalRepository } from './approval.repository.js';
import { ApprovalError } from './approval.types.js';
import type {
  AdminActor,
  DateRange,
  OccupiedSlotView,
  RoomAvailabilityView,
  RoomScreenType,
  ShowtimeDraftContext,
} from './approval.types.js';

export const DEFAULT_CLEANING_MINUTES = 15;
export const MAX_OCCUPIED_SLOTS_PER_ROOM = 200;

/**
 * SAD v1.1 §4.5.4 `ISchedulingGateway` subset consumed by Distributor Portal & Admin Management
 * (§4.4) for UC19 room availability inspection and accepted-request handoff to UC20.
 * Zero `PoolClient` / `tx` parameter is exposed across the component boundary.
 */
export interface IApprovalSchedulingGateway {
  findRoomAvailability(roomId: string, range: DateRange): Promise<RoomAvailabilityView | null>;
  findAllActiveRoomsAvailability(range: DateRange): Promise<{
    cleaningMinutesDefault: number;
    rooms: RoomAvailabilityView[];
  }>;
  handoffAcceptedRequest(requestId: string, actor: AdminActor): Promise<ShowtimeDraftContext>;
}

interface ActiveRoomWithSettingRow {
  room_id: string | null;
  room_name: string | null;
  screen_type: RoomScreenType | null;
  cleaning_minutes_value: string | null;
}

interface RoomHeaderRow {
  room_id: string;
  room_name: string;
  screen_type: RoomScreenType;
}

interface WindowedSlotRow {
  showtime_id: string;
  room_id: string;
  movie_id: string;
  movie_title: string;
  start_time: Date | string;
  film_end_time: Date | string;
  occupied_until: Date | string;
  cleaning_minutes: number;
  total_slots_in_range: number | string;
}

function isValidIsoCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

function assertValidDateRange(range: DateRange): void {
  if (
    !isValidIsoCalendarDate(range.dateFrom) ||
    !isValidIsoCalendarDate(range.dateTo) ||
    range.dateTo < range.dateFrom
  ) {
    throw new ApprovalError(400, 'VALIDATION_ERROR', 'Khoảng ngày kiểm tra phòng không hợp lệ.');
  }
}

function parseCleaningMinutes(rawValue: string | null | undefined): number {
  if (typeof rawValue !== 'string') return DEFAULT_CLEANING_MINUTES;
  const trimmed = rawValue.trim();
  if (!/^\d+$/.test(trimmed)) return DEFAULT_CLEANING_MINUTES;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : DEFAULT_CLEANING_MINUTES;
}

function mapOccupiedSlotRow(row: WindowedSlotRow): OccupiedSlotView {
  return {
    showtimeId: row.showtime_id,
    movieId: row.movie_id,
    movieTitle: row.movie_title,
    startTime: formatVietnamIso(row.start_time),
    filmEndTime: formatVietnamIso(row.film_end_time),
    occupiedUntil: formatVietnamIso(row.occupied_until),
    cleaningMinutes: row.cleaning_minutes,
  };
}

/**
 * Temporary read-only realization of `IApprovalSchedulingGateway` backed directly by PostgreSQL
 * until `SCRUM-127` (UC20/UC27) wires the full `SchedulingService`. Never writes to `showtimes`
 * and never transitions `showtime_requests` to `SCHEDULED`.
 */
export class PgSchedulingReadGateway implements IApprovalSchedulingGateway {
  constructor(
    private readonly pool: Pool,
    private readonly repository: IApprovalRepository = new PgApprovalRepository(),
    private readonly policy: ApprovalPolicy = new ApprovalPolicy(),
  ) {}

  async findRoomAvailability(
    roomId: string,
    range: DateRange,
  ): Promise<RoomAvailabilityView | null> {
    const parsedRoomId = this.policy.parseEntityId(roomId, 'phòng chiếu');
    assertValidDateRange(range);

    const roomRes = await this.pool.query<RoomHeaderRow>(
      `SELECT
         r.id::text AS room_id,
         r.name AS room_name,
         r.screen_type
       FROM rooms r
       WHERE r.id = $1`,
      [parsedRoomId],
    );
    const room = roomRes.rows[0];
    if (!room) return null;

    const slotsRes = await this.pool.query<WindowedSlotRow>(
      `WITH windowed AS (
         SELECT
           sh.id::text AS showtime_id,
           sh.room_id::text AS room_id,
           sh.movie_id::text AS movie_id,
           m.title AS movie_title,
           sh.start_time,
           GREATEST(
             sh.start_time,
             sh.end_time - make_interval(mins => sh.cleaning_minutes)
           ) AS film_end_time,
           sh.end_time AS occupied_until,
           sh.cleaning_minutes,
           ROW_NUMBER() OVER (ORDER BY sh.start_time ASC, sh.id ASC) AS rn,
           COUNT(*) OVER ()::int AS total_slots_in_range
         FROM showtimes sh
         JOIN movies m ON m.id = sh.movie_id
         WHERE sh.room_id = $1
           AND sh.status = 'SCHEDULED'
           AND sh.start_time < (($3::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
           AND sh.end_time > (($2::date)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
       )
       SELECT
         showtime_id,
         room_id,
         movie_id,
         movie_title,
         start_time,
         film_end_time,
         occupied_until,
         cleaning_minutes,
         total_slots_in_range
       FROM windowed
       WHERE rn <= $4
       ORDER BY rn ASC`,
      [parsedRoomId, range.dateFrom, range.dateTo, MAX_OCCUPIED_SLOTS_PER_ROOM],
    );

    const totalSlotsInRange =
      slotsRes.rows.length > 0 ? Number(slotsRes.rows[0]!.total_slots_in_range) : 0;

    return {
      roomId: room.room_id,
      roomName: room.room_name,
      screenType: room.screen_type,
      slots: slotsRes.rows.map(mapOccupiedSlotRow),
      totalSlotsInRange,
      truncated: totalSlotsInRange > MAX_OCCUPIED_SLOTS_PER_ROOM,
    };
  }

  /**
   * UC19 Step 5 batch read: executes at most 2 SQL queries total (active rooms + `cleaning_minutes`
   * setting, followed by one windowed query across all active rooms capped at 200 slots/room).
   */
  async findAllActiveRoomsAvailability(range: DateRange): Promise<{
    cleaningMinutesDefault: number;
    rooms: RoomAvailabilityView[];
  }> {
    assertValidDateRange(range);

    const roomsRes = await this.pool.query<ActiveRoomWithSettingRow>(
      `WITH setting AS (
         SELECT value FROM system_settings WHERE key = 'cleaning_minutes'
       )
       SELECT
         r.id::text AS room_id,
         r.name AS room_name,
         r.screen_type,
         (SELECT value FROM setting) AS cleaning_minutes_value
       FROM (SELECT 1) AS anchor
       LEFT JOIN rooms r ON r.status = 'ACTIVE'
       ORDER BY r.name ASC NULLS LAST, r.id ASC NULLS LAST`,
    );

    const cleaningMinutesDefault = parseCleaningMinutes(roomsRes.rows[0]?.cleaning_minutes_value);
    const activeRooms = roomsRes.rows.filter(
      (
        row,
      ): row is {
        room_id: string;
        room_name: string;
        screen_type: RoomScreenType;
        cleaning_minutes_value: string | null;
      } => row.room_id !== null && row.room_name !== null && row.screen_type !== null,
    );

    if (activeRooms.length === 0) {
      return { cleaningMinutesDefault, rooms: [] };
    }

    const slotsRes = await this.pool.query<WindowedSlotRow>(
      `WITH windowed AS (
         SELECT
           sh.id::text AS showtime_id,
           sh.room_id::text AS room_id,
           sh.movie_id::text AS movie_id,
           m.title AS movie_title,
           sh.start_time,
           GREATEST(
             sh.start_time,
             sh.end_time - make_interval(mins => sh.cleaning_minutes)
           ) AS film_end_time,
           sh.end_time AS occupied_until,
           sh.cleaning_minutes,
           ROW_NUMBER() OVER (PARTITION BY sh.room_id ORDER BY sh.start_time ASC, sh.id ASC) AS rn,
           COUNT(*) OVER (PARTITION BY sh.room_id)::int AS total_slots_in_range
         FROM showtimes sh
         JOIN rooms r ON r.id = sh.room_id
         JOIN movies m ON m.id = sh.movie_id
         WHERE r.status = 'ACTIVE'
           AND sh.status = 'SCHEDULED'
           AND sh.start_time < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
           AND sh.end_time > (($1::date)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
       )
       SELECT
         showtime_id,
         room_id,
         movie_id,
         movie_title,
         start_time,
         film_end_time,
         occupied_until,
         cleaning_minutes,
         total_slots_in_range
       FROM windowed
       WHERE rn <= $3
       ORDER BY room_id ASC, rn ASC`,
      [range.dateFrom, range.dateTo, MAX_OCCUPIED_SLOTS_PER_ROOM],
    );

    const slotsByRoom = new Map<string, { slots: OccupiedSlotView[]; totalSlotsInRange: number }>();
    for (const row of slotsRes.rows) {
      let bucket = slotsByRoom.get(row.room_id);
      if (!bucket) {
        bucket = { slots: [], totalSlotsInRange: Number(row.total_slots_in_range) };
        slotsByRoom.set(row.room_id, bucket);
      }
      bucket.slots.push(mapOccupiedSlotRow(row));
    }

    const rooms: RoomAvailabilityView[] = activeRooms.map((room) => {
      const bucket = slotsByRoom.get(room.room_id);
      const totalSlotsInRange = bucket?.totalSlotsInRange ?? 0;
      return {
        roomId: room.room_id,
        roomName: room.room_name,
        screenType: room.screen_type,
        slots: bucket?.slots ?? [],
        totalSlotsInRange,
        truncated: totalSlotsInRange > MAX_OCCUPIED_SLOTS_PER_ROOM,
      };
    });

    return { cleaningMinutesDefault, rooms };
  }

  /**
   * SAD v1.1 §4.5.4: Supplies read-only scheduling draft context for an ACCEPTED UC19 request.
   * Never writes `showtimes` or mutates `showtime_requests`.
   */
  async handoffAcceptedRequest(
    requestId: string,
    actor: AdminActor,
  ): Promise<ShowtimeDraftContext> {
    this.policy.parseEntityId(actor.userId, 'quản trị viên');
    const parsedRequestId = this.policy.parseEntityId(requestId, 'yêu cầu suất chiếu');

    const request = await this.repository.findShowtimeRequestById(this.pool, parsedRequestId);
    this.policy.assertShowtimeRequestHandoffable(request);

    const [availability, scheduledShowtimes] = await Promise.all([
      this.findAllActiveRoomsAvailability({
        dateFrom: request.dateFrom,
        dateTo: request.dateTo,
      }),
      this.repository.findLinkedShowtimesByRequestId(this.pool, parsedRequestId),
    ]);

    return {
      requestId: request.id,
      movieId: request.movieId,
      movieTitle: request.movieTitle,
      movieDurationMin: request.movieDurationMin,
      moviePosterUrl: request.moviePosterUrl,
      distributorId: request.distributorId,
      distributorName: request.distributorName,
      dateFrom: request.dateFrom,
      dateTo: request.dateTo,
      preferredTimes: request.preferredTimes,
      screeningsPerDay: request.screeningsPerDay,
      notes: request.notes,
      status: 'ACCEPTED',
      reviewedBy: request.reviewedBy,
      reviewedByName: request.reviewedByName,
      reviewedAt: request.reviewedAt,
      cleaningMinutesDefault: availability.cleaningMinutesDefault,
      roomAvailability: availability.rooms,
      scheduledShowtimes,
    };
  }
}
