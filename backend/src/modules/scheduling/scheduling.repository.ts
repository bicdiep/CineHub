import type { PoolClient } from 'pg';
import { SchedulingError, vietnamIso } from './scheduling.types.js';
import type { ScheduledShowtime, ShowtimeDraft } from './scheduling.types.js';

export interface RoomRow {
  id: string;
  name: string;
  screen_type: '2D' | '3D' | 'IMAX';
  status: string;
  layout_id: string | null;
}
export interface MovieRow {
  id: string;
  title: string;
  duration_min: number;
  status: string;
  distributor_id: string;
  distributor_active: boolean;
  distributor_name: string;
  poster_path: string | null;
}
export interface RequestRow {
  id: string;
  movie_id: string;
  date_from: string;
  date_to: string;
  showings_per_day: number;
  preferred_times: string | null;
  notes: string | null;
  status: string;
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  reviewed_at: Date | null;
}

export const showtimeSelect = `SELECT sh.id::text AS "showtimeId", sh.movie_id::text AS "movieId",
  m.title AS "movieTitle", sh.room_id::text AS "roomId", r.name AS "roomName", r.screen_type AS "screenType",
  sh.request_id::text AS "requestId", sh.start_time AS "startTime",
  sh.end_time - make_interval(mins => sh.cleaning_minutes) AS "filmEndTime",
  sh.end_time AS "occupiedUntil", sh.cleaning_minutes AS "cleaningMinutes", sh.status,
  md5(concat_ws('|',sh.movie_id,sh.room_id,sh.request_id,sh.start_time,sh.end_time,
    sh.cleaning_minutes,sh.layout_id,sh.status,sh.updated_at,sh.cancelled_at)) AS version
  FROM showtimes sh JOIN movies m ON m.id = sh.movie_id JOIN rooms r ON r.id = sh.room_id`;
export function mapShowtime(row: ScheduledShowtime): ScheduledShowtime {
  return {
    ...row,
    startTime: vietnamIso(row.startTime),
    filmEndTime: vietnamIso(row.filmEndTime),
    occupiedUntil: vietnamIso(row.occupiedUntil),
  };
}

export class PgSchedulingRepository {
  async guardAdmin(tx: PoolClient, userId: string) {
    const { rows } = await tx.query('SELECT role, status FROM users WHERE id = $1 FOR SHARE', [
      userId,
    ]);
    if (rows[0]?.role !== 'ADMIN' || rows[0]?.status !== 'ACTIVE')
      throw new SchedulingError(
        403,
        'FORBIDDEN',
        'Chỉ quản trị viên đang hoạt động được lập lịch.',
      );
  }
  async room(tx: PoolClient, id: string, lock = false): Promise<RoomRow | undefined> {
    const { rows } = await tx.query<RoomRow>(
      `SELECT id::text, name, screen_type, status,
      (SELECT l.id::text FROM room_seat_layouts l WHERE l.room_id = rooms.id AND l.is_current) AS layout_id
      FROM rooms WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`,
      [id],
    );
    return rows[0];
  }
  async movie(tx: PoolClient, id: string, lock = false): Promise<MovieRow | undefined> {
    // Lock movies and users rows; LEFT JOIN distributor_profiles so missing profiles surface as
    // DISTRIBUTOR_NOT_ACTIVE (403) instead of MOVIE_NOT_APPROVED (422) during UC19 handoff.
    const { rows } = await tx.query<MovieRow>(
      `SELECT m.id::text, m.title, m.duration_min, m.status,
      m.distributor_id::text,
      COALESCE(u.status = 'ACTIVE' AND dp.approval_status = 'ACTIVE', false) AS distributor_active,
      COALESCE(dp.company_name,u.full_name) AS distributor_name, m.poster_path
      FROM movies m JOIN users u ON u.id = m.distributor_id
      LEFT JOIN distributor_profiles dp ON dp.user_id = u.id WHERE m.id = $1
      ${lock ? 'FOR SHARE OF m, u' : ''}`,
      [id],
    );
    return rows[0];
  }
  async request(tx: PoolClient, id: string, lock = false): Promise<RequestRow | undefined> {
    const { rows } = await tx.query<RequestRow>(
      `SELECT sr.id::text, sr.movie_id::text,
      sr.date_from::text, sr.date_to::text, sr.showings_per_day, sr.preferred_times, sr.notes,
      sr.status, sr.reviewed_by::text, u.full_name AS reviewed_by_name, sr.reviewed_at
      FROM showtime_requests sr LEFT JOIN users u ON u.id = sr.reviewed_by WHERE sr.id = $1
      ${lock ? 'FOR UPDATE OF sr' : ''}`,
      [id],
    );
    return rows[0];
  }
  async cleaningMinutes(tx: PoolClient, lock = false): Promise<number> {
    const { rows } = await tx.query(
      'SELECT value FROM system_settings WHERE key = $1' + (lock ? ' FOR SHARE' : ''),
      ['cleaning_minutes'],
    );
    const raw = rows[0]?.value ?? '15';
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 0 || value > 2147483647)
      throw new SchedulingError(
        503,
        'INVALID_CLEANING_SETTING',
        'Thời gian dọn phòng chưa được cấu hình hợp lệ.',
      );
    return value;
  }
  async roomSchedule(tx: PoolClient, roomId: string, excludedId: string | null = null) {
    return this.schedules(tx, [roomId], excludedId);
  }
  async schedules(tx: PoolClient, roomIds: string[], excludedId: string | null = null) {
    const { rows } = await tx.query<ScheduledShowtime>(
      `${showtimeSelect}
      WHERE sh.room_id = ANY($1::bigint[]) AND sh.status = 'SCHEDULED' AND ($2::bigint IS NULL OR sh.id <> $2)
      ORDER BY sh.start_time, sh.id`,
      [roomIds, excludedId],
    );
    return rows.map(mapShowtime);
  }
  async insert(
    tx: PoolClient,
    draft: ShowtimeDraft,
    room: RoomRow,
    movie: MovieRow,
    cleaning: number,
    actorId: string,
  ) {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO showtimes
      (movie_id, room_id, request_id, start_time, cleaning_minutes, end_time, created_by, layout_id)
      VALUES ($1,$2,$3,$4,$5,$4::timestamptz + make_interval(mins => $6::int) + make_interval(mins => $5::int),$7,$8)
      RETURNING id::text`,
      [
        draft.movieId,
        draft.roomId,
        draft.requestId ?? null,
        draft.startTime,
        cleaning,
        movie.duration_min,
        actorId,
        room.layout_id,
      ],
    );
    const id = rows[0]!.id;
    // The room lock is shared with UC17. New screenings use only the CURRENT layout revision.
    const inventory = await tx.query(
      `INSERT INTO showtime_seat_inventory (showtime_id, seat_id, state)
      SELECT $1, s.id, 'AVAILABLE' FROM seats s WHERE s.room_id = $2 AND s.is_active
      AND s.layout_id = $3 AND NOT s.is_blocked`,
      [id, room.id, room.layout_id],
    );
    if (!inventory.rowCount)
      throw new SchedulingError(
        409,
        'ROOM_HAS_NO_SEATS',
        'Phòng chưa có ghế khả dụng trong sơ đồ hiện tại.',
      );
    const created = (await tx.query<ScheduledShowtime>(`${showtimeSelect} WHERE sh.id = $1`, [id]))
      .rows[0]!;
    await tx.query(
      `INSERT INTO audit_log (actor_id, entity_type, entity_id, action, new_value)
      VALUES ($1,'SHOWTIME',$2,'CREATE',$3::jsonb)`,
      [actorId, id, JSON.stringify(mapShowtime(created))],
    );
    return mapShowtime(created);
  }
  async completeRequest(tx: PoolClient, request: RequestRow, movie: MovieRow, actorId: string) {
    // A total count alone is insufficient: every requested calendar day must be fulfilled.
    const { rows } = await tx.query<{ complete: boolean }>(
      `SELECT NOT EXISTS (
      SELECT 1 FROM generate_series($2::date::timestamp, $3::date::timestamp, interval '1 day') day
      WHERE (SELECT count(*) FROM showtimes sh WHERE sh.request_id = $1 AND sh.status = 'SCHEDULED'
        AND (sh.start_time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = day::date) < $4
    ) AS complete`,
      [request.id, request.date_from, request.date_to, request.showings_per_day],
    );
    if (!rows[0]!.complete) return;
    await tx.query(
      "UPDATE showtime_requests SET status = 'SCHEDULED' WHERE id = $1 AND status = 'ACCEPTED'",
      [request.id],
    );
    await tx.query(
      `INSERT INTO notifications (user_id,type,message,entity_type,entity_id)
      VALUES ($1,'SHOWTIME_REQUEST_SCHEDULED',$2,'SHOWTIME_REQUEST',$3)`,
      [
        movie.distributor_id,
        `Yêu cầu suất chiếu cho phim ${movie.title} đã được lập lịch đầy đủ.`,
        request.id,
      ],
    );
    await tx.query(
      `INSERT INTO audit_log (actor_id,entity_type,entity_id,action,old_value,new_value)
      VALUES ($1,'SHOWTIME_REQUEST',$2,'SCHEDULE','{"status":"ACCEPTED"}','{"status":"SCHEDULED"}')`,
      [actorId, request.id],
    );
  }
}
