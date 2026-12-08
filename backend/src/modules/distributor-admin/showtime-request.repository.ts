import type { Pool, PoolClient } from 'pg';
import { formatVietnamIso } from './approval.repository.js';
import { parsePreferredTimes } from './showtime-request.types.js';
import type {
  DistributorSubmissionItem,
  ScheduledShowtimeSlot,
  ShowtimeRequestItem,
  ShowtimeRequestListQuery,
  ShowtimeRequestPage,
  ShowtimeRequestStatus,
  ShowtimeRequestStatusCounts,
  SubmissionTypeFilter,
} from './showtime-request.types.js';

export type DbClient = Pool | PoolClient;

export interface OwnMovieForRequestRow {
  id: string;
  distributor_id: string;
  title: string;
  status: string;
}

export interface InsertShowtimeRequestParams {
  movieId: string;
  dateFrom: string;
  dateTo: string;
  preferredTimesJson: string;
  showingsPerDay: number;
  notes: string | null;
}

export interface ShowtimeRequestAuditLogEntry {
  actorId: string;
  entityId: string;
  action: string;
  newValue: Record<string, unknown>;
}

interface ShowtimeRequestDbRow {
  id: string;
  movie_id: string;
  movie_title: string;
  date_from: Date | string;
  date_to: Date | string;
  preferred_times: string | null;
  showings_per_day: number;
  notes: string | null;
  status: ShowtimeRequestStatus;
  reject_reason: string | null;
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  reviewed_at: Date | string | null;
  created_at: Date | string;
}

interface SubmissionDbRow {
  id: string;
  type: 'MOVIE' | 'SHOWTIME_REQUEST';
  movie_id: string;
  title: string;
  status: string;
  decision_date: Date | string | null;
  rejection_reason: string | null;
  reviewer_name: string | null;
  created_at: Date | string;
  date_from: Date | string | null;
  date_to: Date | string | null;
  preferred_times: string | null;
  showings_per_day: number | null;
  notes: string | null;
}

function formatDateOnly(value: Date | string): string {
  if (typeof value === 'string') return value.slice(0, 10);
  const y = value.getUTCFullYear();
  const m = String(value.getUTCMonth() + 1).padStart(2, '0');
  const d = String(value.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

interface ScheduledShowtimeDbRow {
  id: string;
  request_id: string;
  room_id: string;
  room_name: string;
  screen_type: string;
  start_time: Date | string;
  end_time: Date | string;
}

function mapScheduledShowtimeRow(row: ScheduledShowtimeDbRow): ScheduledShowtimeSlot {
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    roomName: row.room_name,
    screenType: row.screen_type,
    startTime: formatVietnamIso(row.start_time),
    endTime: formatVietnamIso(row.end_time),
  };
}

function mapShowtimeRequestRow(
  row: ShowtimeRequestDbRow,
  scheduledShowtimes?: ScheduledShowtimeSlot[],
): ShowtimeRequestItem {
  return {
    id: String(row.id),
    movieId: String(row.movie_id),
    movieTitle: row.movie_title,
    dateFrom: formatDateOnly(row.date_from),
    dateTo: formatDateOnly(row.date_to),
    preferredTimes: parsePreferredTimes(row.preferred_times),
    showingsPerDay: Number(row.showings_per_day),
    notes: row.notes,
    status: row.status,
    rejectReason: row.reject_reason,
    reviewedBy: row.reviewed_by ? String(row.reviewed_by) : null,
    reviewedByName: row.reviewed_by_name,
    reviewedAt: row.reviewed_at ? formatVietnamIso(row.reviewed_at) : null,
    createdAt: formatVietnamIso(row.created_at),
    ...(scheduledShowtimes ? { scheduledShowtimes } : {}),
  };
}

function mapSubmissionRow(
  row: SubmissionDbRow,
  scheduledShowtimes?: ScheduledShowtimeSlot[],
): DistributorSubmissionItem {
  const base: DistributorSubmissionItem = {
    id: String(row.id),
    type: row.type,
    movieId: String(row.movie_id),
    title: row.title,
    status: row.status,
    decisionDate: row.decision_date ? formatVietnamIso(row.decision_date) : null,
    rejectionReason: row.rejection_reason,
    reviewerName: row.reviewer_name,
    createdAt: formatVietnamIso(row.created_at),
  };
  if (row.type === 'SHOWTIME_REQUEST') {
    base.dateFrom = row.date_from ? formatDateOnly(row.date_from) : undefined;
    base.dateTo = row.date_to ? formatDateOnly(row.date_to) : undefined;
    base.preferredTimes = parsePreferredTimes(row.preferred_times);
    base.showingsPerDay = row.showings_per_day !== null ? Number(row.showings_per_day) : undefined;
    base.notes = row.notes;
    if (scheduledShowtimes) {
      base.scheduledShowtimes = scheduledShowtimes;
    }
  }
  return base;
}

export interface IShowtimeRequestRepository {
  findOwnMovieForRequest(
    db: DbClient,
    distributorId: string,
    movieId: string,
    lockForUpdate?: boolean,
  ): Promise<OwnMovieForRequestRow | null>;
  hasOverlappingPendingRequest(
    tx: PoolClient,
    movieId: string,
    dateFrom: string,
    dateTo: string,
  ): Promise<boolean>;
  insertShowtimeRequest(tx: PoolClient, params: InsertShowtimeRequestParams): Promise<string>;
  findShowtimeRequestById(
    db: DbClient,
    distributorId: string,
    requestId: string,
  ): Promise<ShowtimeRequestItem | null>;
  listDistributorShowtimeRequests(
    db: DbClient,
    distributorId: string,
    query: ShowtimeRequestListQuery,
  ): Promise<ShowtimeRequestPage>;
  listDistributorSubmissions(
    db: DbClient,
    distributorId: string,
    type: SubmissionTypeFilter,
  ): Promise<DistributorSubmissionItem[]>;
  listActiveAdminIds(db: DbClient): Promise<string[]>;
  insertAdminNotifications(
    tx: PoolClient,
    adminIds: string[],
    requestId: string,
    type: string,
    message: string,
  ): Promise<void>;
  insertAuditLog(tx: PoolClient, entry: ShowtimeRequestAuditLogEntry): Promise<void>;
}

export class PgShowtimeRequestRepository implements IShowtimeRequestRepository {
  private async fetchScheduledShowtimesByRequestIds(
    db: DbClient,
    requestIds: string[],
  ): Promise<Map<string, ScheduledShowtimeSlot[]>> {
    const map = new Map<string, ScheduledShowtimeSlot[]>();
    if (requestIds.length === 0) return map;

    const result = await db.query<ScheduledShowtimeDbRow>(
      `SELECT s.id::text AS id,
              s.request_id::text AS request_id,
              s.room_id::text AS room_id,
              r.name AS room_name,
              r.screen_type,
              s.start_time,
              s.end_time
         FROM showtimes s
         JOIN rooms r ON r.id = s.room_id
        WHERE s.request_id = ANY($1::bigint[])
          AND s.status = 'SCHEDULED'
     ORDER BY s.start_time ASC, s.id ASC`,
      [requestIds],
    );

    for (const row of result.rows) {
      const reqId = String(row.request_id);
      const list = map.get(reqId);
      const slot = mapScheduledShowtimeRow(row);
      if (list) {
        list.push(slot);
      } else {
        map.set(reqId, [slot]);
      }
    }
    return map;
  }

  async findOwnMovieForRequest(
    db: DbClient,
    distributorId: string,
    movieId: string,
    lockForUpdate = false,
  ): Promise<OwnMovieForRequestRow | null> {
    const result = await db.query<OwnMovieForRequestRow>(
      `SELECT id::text, distributor_id::text, title, status
         FROM movies
        WHERE id = $1::bigint AND distributor_id = $2::bigint${lockForUpdate ? ' FOR UPDATE' : ''}`,
      [movieId, distributorId],
    );
    return result.rows[0] ?? null;
  }

  async hasOverlappingPendingRequest(
    tx: PoolClient,
    movieId: string,
    dateFrom: string,
    dateTo: string,
  ): Promise<boolean> {
    const result = await tx.query<{ found: number }>(
      `SELECT 1 AS found
         FROM showtime_requests
        WHERE movie_id = $1::bigint
          AND status = 'PENDING'
          AND date_from <= $3::date
          AND date_to >= $2::date
        LIMIT 1`,
      [movieId, dateFrom, dateTo],
    );
    return result.rows.length > 0;
  }

  async insertShowtimeRequest(
    tx: PoolClient,
    params: InsertShowtimeRequestParams,
  ): Promise<string> {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO showtime_requests
         (movie_id, date_from, date_to, preferred_times, showings_per_day, notes, status)
       VALUES
         ($1::bigint, $2::date, $3::date, $4, $5::integer, $6, 'PENDING')
       RETURNING id::text`,
      [
        params.movieId,
        params.dateFrom,
        params.dateTo,
        params.preferredTimesJson,
        params.showingsPerDay,
        params.notes,
      ],
    );
    return result.rows[0]!.id;
  }

  async findShowtimeRequestById(
    db: DbClient,
    distributorId: string,
    requestId: string,
  ): Promise<ShowtimeRequestItem | null> {
    const result = await db.query<ShowtimeRequestDbRow>(
      `SELECT sr.id::text,
              sr.movie_id::text,
              m.title AS movie_title,
              sr.date_from::text AS date_from,
              sr.date_to::text AS date_to,
              sr.preferred_times,
              sr.showings_per_day,
              sr.notes,
              sr.status,
              sr.reject_reason,
              sr.reviewed_by::text,
              u.full_name AS reviewed_by_name,
              sr.reviewed_at,
              sr.created_at
         FROM showtime_requests sr
         JOIN movies m ON m.id = sr.movie_id
    LEFT JOIN users u ON u.id = sr.reviewed_by
        WHERE sr.id = $1::bigint AND m.distributor_id = $2::bigint`,
      [requestId, distributorId],
    );
    const row = result.rows[0];
    if (!row) return null;
    if (row.status === 'SCHEDULED') {
      const slotsMap = await this.fetchScheduledShowtimesByRequestIds(db, [String(row.id)]);
      return mapShowtimeRequestRow(row, slotsMap.get(String(row.id)) ?? []);
    }
    return mapShowtimeRequestRow(row);
  }

  async listDistributorShowtimeRequests(
    db: DbClient,
    distributorId: string,
    query: ShowtimeRequestListQuery,
  ): Promise<ShowtimeRequestPage> {
    const baseWhere: string[] = ['m.distributor_id = $1::bigint'];
    const baseParams: unknown[] = [distributorId];

    if (query.dateFrom) {
      baseParams.push(query.dateFrom);
      baseWhere.push(`sr.date_to >= $${baseParams.length}::date`);
    }
    if (query.dateTo) {
      baseParams.push(query.dateTo);
      baseWhere.push(`sr.date_from <= $${baseParams.length}::date`);
    }

    const baseWhereSql = baseWhere.join(' AND ');
    const countsResult = await db.query<{ status: ShowtimeRequestStatus; cnt: number }>(
      `SELECT sr.status, COUNT(*)::int AS cnt
         FROM showtime_requests sr
         JOIN movies m ON m.id = sr.movie_id
        WHERE ${baseWhereSql}
     GROUP BY sr.status`,
      baseParams,
    );

    const counts: ShowtimeRequestStatusCounts = {
      ALL: 0,
      PENDING: 0,
      ACCEPTED: 0,
      REJECTED: 0,
      SCHEDULED: 0,
    };
    for (const row of countsResult.rows) {
      counts[row.status] = Number(row.cnt);
      counts.ALL += Number(row.cnt);
    }

    const listWhere = [...baseWhere];
    const listParams = [...baseParams];
    if (query.status !== 'ALL') {
      listParams.push(query.status);
      listWhere.push(`sr.status = $${listParams.length}`);
    }

    const offset = (query.page - 1) * query.size;
    listParams.push(query.size, offset);
    const limitParam = `$${listParams.length - 1}::integer`;
    const offsetParam = `$${listParams.length}::integer`;

    const result = await db.query<ShowtimeRequestDbRow>(
      `SELECT sr.id::text,
              sr.movie_id::text,
              m.title AS movie_title,
              sr.date_from::text AS date_from,
              sr.date_to::text AS date_to,
              sr.preferred_times,
              sr.showings_per_day,
              sr.notes,
              sr.status,
              sr.reject_reason,
              sr.reviewed_by::text,
              u.full_name AS reviewed_by_name,
              sr.reviewed_at,
              sr.created_at
         FROM showtime_requests sr
         JOIN movies m ON m.id = sr.movie_id
    LEFT JOIN users u ON u.id = sr.reviewed_by
        WHERE ${listWhere.join(' AND ')}
     ORDER BY sr.created_at DESC, sr.id DESC
        LIMIT ${limitParam} OFFSET ${offsetParam}`,
      listParams,
    );

    const scheduledIds = result.rows
      .filter((r) => r.status === 'SCHEDULED')
      .map((r) => String(r.id));
    const slotsMap = await this.fetchScheduledShowtimesByRequestIds(db, scheduledIds);

    return {
      items: result.rows.map((row) =>
        row.status === 'SCHEDULED'
          ? mapShowtimeRequestRow(row, slotsMap.get(String(row.id)) ?? [])
          : mapShowtimeRequestRow(row),
      ),
      page: query.page,
      size: query.size,
      totalItems: counts[query.status],
      counts,
    };
  }

  async listDistributorSubmissions(
    db: DbClient,
    distributorId: string,
    type: SubmissionTypeFilter,
  ): Promise<DistributorSubmissionItem[]> {
    const parts: string[] = [];

    if (type === 'ALL' || type === 'MOVIE') {
      parts.push(`
        SELECT m.id::text AS id,
               'MOVIE'::text AS type,
               m.id::text AS movie_id,
               m.title,
               m.status,
               m.reviewed_at AS decision_date,
               m.rejection_reason,
               u.full_name AS reviewer_name,
               m.created_at,
               NULL::text AS date_from,
               NULL::text AS date_to,
               NULL::text AS preferred_times,
               NULL::integer AS showings_per_day,
               NULL::text AS notes
          FROM movies m
     LEFT JOIN users u ON u.id = m.reviewed_by
         WHERE m.distributor_id = $1::bigint
      `);
    }

    if (type === 'ALL' || type === 'SHOWTIME_REQUEST') {
      parts.push(`
        SELECT sr.id::text AS id,
               'SHOWTIME_REQUEST'::text AS type,
               sr.movie_id::text AS movie_id,
               m.title,
               sr.status,
               sr.reviewed_at AS decision_date,
               sr.reject_reason AS rejection_reason,
               u.full_name AS reviewer_name,
               sr.created_at,
               sr.date_from::text AS date_from,
               sr.date_to::text AS date_to,
               sr.preferred_times,
               sr.showings_per_day,
               sr.notes
          FROM showtime_requests sr
          JOIN movies m ON m.id = sr.movie_id
     LEFT JOIN users u ON u.id = sr.reviewed_by
         WHERE m.distributor_id = $1::bigint
      `);
    }

    const sql = `
      SELECT *
        FROM (${parts.join(' UNION ALL ')}) AS submissions
    ORDER BY created_at DESC, id::bigint DESC
    `;

    const result = await db.query<SubmissionDbRow>(sql, [distributorId]);
    const scheduledIds = result.rows
      .filter((r) => r.type === 'SHOWTIME_REQUEST' && r.status === 'SCHEDULED')
      .map((r) => String(r.id));
    const slotsMap = await this.fetchScheduledShowtimesByRequestIds(db, scheduledIds);

    return result.rows.map((row) =>
      row.type === 'SHOWTIME_REQUEST' && row.status === 'SCHEDULED'
        ? mapSubmissionRow(row, slotsMap.get(String(row.id)) ?? [])
        : mapSubmissionRow(row),
    );
  }

  async listActiveAdminIds(db: DbClient): Promise<string[]> {
    const result = await db.query<{ id: string }>(
      `SELECT id::text FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE'`,
    );
    return result.rows.map((r) => r.id);
  }

  async insertAdminNotifications(
    tx: PoolClient,
    adminIds: string[],
    requestId: string,
    type: string,
    message: string,
  ): Promise<void> {
    if (adminIds.length === 0) return;
    await tx.query(
      `INSERT INTO notifications (user_id, type, message, entity_type, entity_id)
       SELECT uid, $2, $3, 'SHOWTIME_REQUEST', $4::bigint
         FROM unnest($1::bigint[]) AS uid`,
      [adminIds, type, message, requestId],
    );
  }

  async insertAuditLog(tx: PoolClient, entry: ShowtimeRequestAuditLogEntry): Promise<void> {
    await tx.query(
      `INSERT INTO audit_log (actor_id, entity_type, entity_id, action, old_value, new_value)
       VALUES ($1::bigint, 'SHOWTIME_REQUEST', $2::bigint, $3, NULL, $4::jsonb)`,
      [entry.actorId, entry.entityId, entry.action, JSON.stringify(entry.newValue)],
    );
  }
}
