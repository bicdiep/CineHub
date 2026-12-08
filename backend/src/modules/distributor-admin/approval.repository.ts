import type { Pool, PoolClient } from 'pg';
import { CINEMA_TIME_ZONE } from '../movie-catalog/catalog.types.js';
import { parsePreferredTimes } from './approval.policy.js';
import type {
  AdminDistributorItem,
  AdminMovieItem,
  AdminShowtimeRequestItem,
  DistributorApprovalStatus,
  DistributorStatusCounts,
  FilmApprovalStatus,
  LinkedShowtimeItem,
  LinkedShowtimeStatus,
  MovieAllStatus,
  MovieStatusCounts,
  RoomScreenType,
  ShowtimeRequestStatus,
  ShowtimeRequestStatusCounts,
  UserAccountStatus,
} from './approval.types.js';

export type DbClient = Pool | PoolClient;

export interface LockedDistributorRow {
  user_id: string;
  company_name: string;
  approval_status: DistributorApprovalStatus;
}

export interface LockedMovieRow {
  id: string;
  distributor_id: string;
  title: string;
  status: 'DRAFT' | FilmApprovalStatus;
  distributor_status: DistributorApprovalStatus | null;
}

export interface LockedShowtimeRequestRow {
  id: string;
  movie_id: string;
  movie_title: string;
  movie_status: MovieAllStatus;
  distributor_id: string;
  distributor_status: DistributorApprovalStatus | null;
  distributor_account_status: UserAccountStatus;
  date_from: string;
  date_to: string;
  status: ShowtimeRequestStatus;
}

export interface AuditLogEntry {
  actorId: string;
  entityType: string;
  entityId: string;
  action: string;
  oldValue: Record<string, unknown>;
  newValue: Record<string, unknown>;
  reason: string | null;
}

export interface NotificationEntry {
  userId: string;
  type: string;
  message: string;
  entityType: string;
  entityId: string;
}

export interface IApprovalRepository {
  listDistributors(
    db: DbClient,
    status: DistributorApprovalStatus,
    size: number,
    offset: number,
  ): Promise<{ items: AdminDistributorItem[]; counts: DistributorStatusCounts }>;
  findDistributorById(db: DbClient, userId: string): Promise<AdminDistributorItem | null>;
  lockDistributorForReview(tx: PoolClient, userId: string): Promise<LockedDistributorRow | null>;
  listMoviesForReview(
    db: DbClient,
    status: FilmApprovalStatus,
    size: number,
    offset: number,
  ): Promise<{ items: AdminMovieItem[]; counts: MovieStatusCounts }>;
  findMovieForReviewById(db: DbClient, movieId: string): Promise<AdminMovieItem | null>;
  lockMovieForReview(tx: PoolClient, movieId: string): Promise<LockedMovieRow | null>;
  updateMovieDecision(
    tx: PoolClient,
    movieId: string,
    status: Exclude<FilmApprovalStatus, 'PENDING'>,
    rejectionReason: string | null,
    reviewedBy: string,
  ): Promise<{ reviewedAt: Date } | undefined>;
  listShowtimeRequests(
    db: DbClient,
    status: ShowtimeRequestStatus,
    size: number,
    offset: number,
  ): Promise<{ items: AdminShowtimeRequestItem[]; counts: ShowtimeRequestStatusCounts }>;
  findShowtimeRequestById(
    db: DbClient,
    requestId: string,
  ): Promise<AdminShowtimeRequestItem | null>;
  findLinkedShowtimesByRequestId(db: DbClient, requestId: string): Promise<LinkedShowtimeItem[]>;
  lockShowtimeRequestForReview(
    tx: PoolClient,
    requestId: string,
  ): Promise<LockedShowtimeRequestRow | null>;
  updateShowtimeRequestDecision(
    tx: PoolClient,
    requestId: string,
    status: Extract<ShowtimeRequestStatus, 'ACCEPTED' | 'REJECTED'>,
    rejectionReason: string | null,
    reviewedBy: string,
  ): Promise<{ reviewedAt: Date } | undefined>;
  insertAuditLog(tx: PoolClient, entry: AuditLogEntry): Promise<void>;
  insertNotification(tx: PoolClient, entry: NotificationEntry): Promise<void>;
}

interface DistributorDbRow {
  user_id: string;
  email: string;
  full_name: string;
  phone: string | null;
  company_name: string;
  representative_name: string;
  tax_code: string;
  approval_status: DistributorApprovalStatus;
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  reviewed_at: Date | string | null;
  created_at: Date | string;
}

interface MovieDbRow {
  id: string;
  distributor_id: string;
  distributor_name: string;
  distributor_email: string;
  title: string;
  synopsis: string;
  duration_min: number;
  poster_path: string | null;
  trailer_url: string | null;
  genres: string[] | null;
  status: FilmApprovalStatus;
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  reviewed_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface ShowtimeRequestDbRow {
  id: string;
  movie_id: string;
  movie_title: string;
  movie_duration_min: number;
  movie_poster_path: string | null;
  movie_status: MovieAllStatus;
  distributor_id: string;
  distributor_name: string;
  distributor_email: string;
  distributor_status: DistributorApprovalStatus | null;
  distributor_account_status: UserAccountStatus;
  date_from: string;
  date_to: string;
  preferred_times: string | null;
  showings_per_day: number;
  notes: string | null;
  status: ShowtimeRequestStatus;
  reject_reason: string | null;
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  reviewed_at: Date | string | null;
  created_at: Date | string;
  scheduled_showtime_count: number | string;
}

interface LinkedShowtimeDbRow {
  id: string;
  room_id: string;
  room_name: string;
  screen_type: RoomScreenType;
  start_time: Date | string;
  end_time: Date | string;
  cleaning_minutes: number;
  status: LinkedShowtimeStatus;
}

const vietnamTimestampFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: CINEMA_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * SAD v1.1 §4.0: Serializes instants as ISO 8601 with +07:00 offset (`Asia/Ho_Chi_Minh`),
 * independent of the Node process `TZ` setting.
 */
export function formatVietnamIso(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Invalid timestamp value');
  }
  const parts = vietnamTimestampFormatter.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? '';
  const rawHour = get('hour');
  const hour = rawHour === '24' ? '00' : rawHour;
  const ms = String(date.getUTCMilliseconds()).padStart(3, '0');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}:${get('second')}.${ms}+07:00`;
}

function toNullableVietnamIso(value: Date | string | null): string | null {
  return value === null ? null : formatVietnamIso(value);
}

/** Only http(s) links are exposed, preventing `javascript:` URLs in admin previews (NFR4). */
function safeHttpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** Poster files live on the CineHub server (single leading slash, no backslashes) or http(s). */
function safePosterUrl(path: string | null): string | null {
  if (!path) return null;
  if (hasControlChar(path)) return null;
  if (path.startsWith('/') && !path.startsWith('//') && !path.includes('\\')) return path;
  return safeHttpUrl(path);
}

function mapDistributorRow(row: DistributorDbRow): AdminDistributorItem {
  return {
    userId: row.user_id,
    email: row.email,
    fullName: row.full_name,
    phone: row.phone,
    companyName: row.company_name,
    representativeName: row.representative_name,
    taxCode: row.tax_code,
    approvalStatus: row.approval_status,
    rejectionReason: row.rejection_reason,
    reviewedBy: row.reviewed_by,
    reviewedByName: row.reviewed_by_name,
    reviewedAt: toNullableVietnamIso(row.reviewed_at),
    createdAt: formatVietnamIso(row.created_at),
  };
}

function mapMovieRow(row: MovieDbRow): AdminMovieItem {
  return {
    id: row.id,
    distributorId: row.distributor_id,
    distributorName: row.distributor_name,
    distributorEmail: row.distributor_email,
    title: row.title,
    synopsis: row.synopsis,
    durationMin: row.duration_min,
    posterUrl: safePosterUrl(row.poster_path),
    trailerUrl: safeHttpUrl(row.trailer_url),
    genres: row.genres ?? [],
    status: row.status,
    rejectionReason: row.rejection_reason,
    reviewedBy: row.reviewed_by,
    reviewedByName: row.reviewed_by_name,
    reviewedAt: toNullableVietnamIso(row.reviewed_at),
    createdAt: formatVietnamIso(row.created_at),
    updatedAt: formatVietnamIso(row.updated_at),
  };
}

function mapShowtimeRequestRow(row: ShowtimeRequestDbRow): AdminShowtimeRequestItem {
  const distributorActive =
    row.distributor_account_status === 'ACTIVE' && row.distributor_status === 'ACTIVE';
  return {
    id: row.id,
    movieId: row.movie_id,
    movieTitle: row.movie_title,
    movieDurationMin: row.movie_duration_min,
    moviePosterUrl: safePosterUrl(row.movie_poster_path),
    movieStatus: row.movie_status,
    distributorId: row.distributor_id,
    distributorName: row.distributor_name,
    distributorEmail: row.distributor_email,
    distributorStatus: row.distributor_status,
    distributorAccountStatus: row.distributor_account_status,
    distributorActive,
    dateFrom: row.date_from,
    dateTo: row.date_to,
    preferredTimes: parsePreferredTimes(row.preferred_times),
    screeningsPerDay: row.showings_per_day,
    notes: row.notes,
    status: row.status,
    rejectionReason: row.reject_reason,
    reviewedBy: row.reviewed_by,
    reviewedByName: row.reviewed_by_name,
    reviewedAt: toNullableVietnamIso(row.reviewed_at),
    createdAt: formatVietnamIso(row.created_at),
    scheduledShowtimeCount: Number(row.scheduled_showtime_count ?? 0),
  };
}

function mapLinkedShowtimeRow(row: LinkedShowtimeDbRow): LinkedShowtimeItem {
  return {
    id: row.id,
    roomId: row.room_id,
    roomName: row.room_name,
    screenType: row.screen_type,
    startTime: formatVietnamIso(row.start_time),
    endTime: formatVietnamIso(row.end_time),
    cleaningMinutes: row.cleaning_minutes,
    status: row.status,
  };
}

const DISTRIBUTOR_SELECT = `
  SELECT
    dp.user_id::text AS user_id,
    u.email,
    u.full_name,
    u.phone,
    dp.company_name,
    dp.representative_name,
    dp.tax_code,
    dp.approval_status,
    dp.rejection_reason,
    dp.reviewed_by::text AS reviewed_by,
    rv.full_name AS reviewed_by_name,
    dp.reviewed_at,
    u.created_at
  FROM distributor_profiles dp
  JOIN users u ON u.id = dp.user_id
  LEFT JOIN users rv ON rv.id = dp.reviewed_by`;

const MOVIE_SELECT = `
  SELECT
    m.id::text AS id,
    m.distributor_id::text AS distributor_id,
    dp.company_name AS distributor_name,
    u.email AS distributor_email,
    m.title,
    m.synopsis,
    m.duration_min,
    m.poster_path,
    m.trailer_url,
    COALESCE(
      (SELECT array_agg(g.name ORDER BY g.name)
         FROM movie_genres mg
         JOIN genres g ON g.id = mg.genre_id
        WHERE mg.movie_id = m.id),
      '{}'
    ) AS genres,
    m.status,
    m.rejection_reason,
    m.reviewed_by::text AS reviewed_by,
    rv.full_name AS reviewed_by_name,
    m.reviewed_at,
    m.created_at,
    m.updated_at
  FROM movies m
  JOIN users u ON u.id = m.distributor_id
  JOIN distributor_profiles dp ON dp.user_id = m.distributor_id
  LEFT JOIN users rv ON rv.id = m.reviewed_by`;

const SHOWTIME_REQUEST_SELECT = `
  SELECT
    sr.id::text AS id,
    sr.movie_id::text AS movie_id,
    m.title AS movie_title,
    m.duration_min AS movie_duration_min,
    m.poster_path AS movie_poster_path,
    m.status AS movie_status,
    m.distributor_id::text AS distributor_id,
    COALESCE(dp.company_name, u.full_name) AS distributor_name,
    u.email AS distributor_email,
    dp.approval_status AS distributor_status,
    u.status AS distributor_account_status,
    sr.date_from::text AS date_from,
    sr.date_to::text AS date_to,
    sr.preferred_times,
    sr.showings_per_day,
    sr.notes,
    sr.status,
    sr.reject_reason,
    sr.reviewed_by::text AS reviewed_by,
    rv.full_name AS reviewed_by_name,
    sr.reviewed_at,
    sr.created_at,
    (SELECT count(*)::int
       FROM showtimes sh
      WHERE sh.request_id = sr.id
        AND sh.status = 'SCHEDULED') AS scheduled_showtime_count
  FROM showtime_requests sr
  JOIN movies m ON m.id = sr.movie_id
  JOIN users u ON u.id = m.distributor_id
  LEFT JOIN distributor_profiles dp ON dp.user_id = m.distributor_id
  LEFT JOIN users rv ON rv.id = sr.reviewed_by`;

/**
 * SAD v1.1 §4.4.2: SQL persistence for UC15, UC16, and UC19 reviews.
 * Note: Accounts & Permissions owns `distributor_profiles`; UC15 status updates are delegated
 * through `IAccountsDistributorAdmin` (`DistributorStatusService.setDistributorStatus`), never here.
 * Scheduling & Conflict Check owns `showtimes`; UC19 never writes `showtimes` rows here.
 */
export class PgApprovalRepository implements IApprovalRepository {
  async listDistributors(
    db: DbClient,
    status: DistributorApprovalStatus,
    size: number,
    offset: number,
  ): Promise<{ items: AdminDistributorItem[]; counts: DistributorStatusCounts }> {
    const orderClause =
      status === 'PENDING_APPROVAL'
        ? 'u.created_at ASC, dp.user_id ASC'
        : 'dp.reviewed_at DESC NULLS LAST, u.created_at DESC, dp.user_id DESC';

    const [pageRes, countsRes] = await Promise.all([
      db.query<DistributorDbRow>(
        `${DISTRIBUTOR_SELECT}
         WHERE u.role = 'DISTRIBUTOR' AND dp.approval_status = $1
         ORDER BY ${orderClause}
         LIMIT $2 OFFSET $3`,
        [status, size, offset],
      ),
      db.query<{ pending_approval: string; active: string; rejected: string }>(
        `SELECT
           count(*) FILTER (WHERE dp.approval_status = 'PENDING_APPROVAL')::text AS pending_approval,
           count(*) FILTER (WHERE dp.approval_status = 'ACTIVE')::text AS active,
           count(*) FILTER (WHERE dp.approval_status = 'REJECTED')::text AS rejected
         FROM distributor_profiles dp
         JOIN users u ON u.id = dp.user_id
         WHERE u.role = 'DISTRIBUTOR'`,
      ),
    ]);

    const rawCounts = countsRes.rows[0];
    return {
      items: pageRes.rows.map(mapDistributorRow),
      counts: {
        PENDING_APPROVAL: Number(rawCounts?.pending_approval ?? 0),
        ACTIVE: Number(rawCounts?.active ?? 0),
        REJECTED: Number(rawCounts?.rejected ?? 0),
      },
    };
  }

  async findDistributorById(db: DbClient, userId: string): Promise<AdminDistributorItem | null> {
    const { rows } = await db.query<DistributorDbRow>(
      `${DISTRIBUTOR_SELECT}
       WHERE dp.user_id = $1 AND u.role = 'DISTRIBUTOR'`,
      [userId],
    );
    return rows[0] ? mapDistributorRow(rows[0]) : null;
  }

  async lockDistributorForReview(
    tx: PoolClient,
    userId: string,
  ): Promise<LockedDistributorRow | null> {
    const { rows } = await tx.query<LockedDistributorRow>(
      `SELECT dp.user_id::text AS user_id, dp.company_name, dp.approval_status
       FROM distributor_profiles dp
       JOIN users u ON u.id = dp.user_id
       WHERE dp.user_id = $1 AND u.role = 'DISTRIBUTOR'
       FOR UPDATE OF dp`,
      [userId],
    );
    return rows[0] ?? null;
  }

  /**
   * UC16 Special Requirement: only list films submitted by ACTIVE distributors with
   * non-DRAFT review status (PENDING, APPROVED, REJECTED).
   */
  async listMoviesForReview(
    db: DbClient,
    status: FilmApprovalStatus,
    size: number,
    offset: number,
  ): Promise<{ items: AdminMovieItem[]; counts: MovieStatusCounts }> {
    const orderClause =
      status === 'PENDING'
        ? 'm.created_at ASC, m.id ASC'
        : 'm.reviewed_at DESC NULLS LAST, m.created_at DESC, m.id DESC';

    const [pageRes, countsRes] = await Promise.all([
      db.query<MovieDbRow>(
        `${MOVIE_SELECT}
         WHERE dp.approval_status = 'ACTIVE'
           AND m.status IN ('PENDING', 'APPROVED', 'REJECTED')
           AND m.status = $1
         ORDER BY ${orderClause}
         LIMIT $2 OFFSET $3`,
        [status, size, offset],
      ),
      db.query<{ pending: string; approved: string; rejected: string }>(
        `SELECT
           count(*) FILTER (WHERE m.status = 'PENDING')::text AS pending,
           count(*) FILTER (WHERE m.status = 'APPROVED')::text AS approved,
           count(*) FILTER (WHERE m.status = 'REJECTED')::text AS rejected
         FROM movies m
         JOIN distributor_profiles dp ON dp.user_id = m.distributor_id
         WHERE dp.approval_status = 'ACTIVE'
           AND m.status IN ('PENDING', 'APPROVED', 'REJECTED')`,
      ),
    ]);

    const rawCounts = countsRes.rows[0];
    return {
      items: pageRes.rows.map(mapMovieRow),
      counts: {
        PENDING: Number(rawCounts?.pending ?? 0),
        APPROVED: Number(rawCounts?.approved ?? 0),
        REJECTED: Number(rawCounts?.rejected ?? 0),
      },
    };
  }

  async findMovieForReviewById(db: DbClient, movieId: string): Promise<AdminMovieItem | null> {
    const { rows } = await db.query<MovieDbRow>(
      `${MOVIE_SELECT}
       WHERE m.id = $1
         AND dp.approval_status = 'ACTIVE'
         AND m.status <> 'DRAFT'`,
      [movieId],
    );
    return rows[0] ? mapMovieRow(rows[0]) : null;
  }

  async lockMovieForReview(tx: PoolClient, movieId: string): Promise<LockedMovieRow | null> {
    // FOR UPDATE OF m is required so PostgreSQL does not reject locking alongside LEFT JOIN.
    const { rows } = await tx.query<LockedMovieRow>(
      `SELECT
         m.id::text AS id,
         m.distributor_id::text AS distributor_id,
         m.title,
         m.status,
         dp.approval_status AS distributor_status
       FROM movies m
       LEFT JOIN distributor_profiles dp ON dp.user_id = m.distributor_id
       WHERE m.id = $1
       FOR UPDATE OF m`,
      [movieId],
    );
    return rows[0] ?? null;
  }

  async updateMovieDecision(
    tx: PoolClient,
    movieId: string,
    status: Exclude<FilmApprovalStatus, 'PENDING'>,
    rejectionReason: string | null,
    reviewedBy: string,
  ): Promise<{ reviewedAt: Date } | undefined> {
    const row = (
      await tx.query<{ reviewed_at: Date }>(
        `UPDATE movies
         SET status = $2,
             rejection_reason = $3,
             reviewed_by = $4,
             reviewed_at = clock_timestamp(),
             updated_at = clock_timestamp()
         WHERE id = $1 AND status = 'PENDING'
         RETURNING reviewed_at`,
        [movieId, status, rejectionReason, reviewedBy],
      )
    ).rows[0];
    return row ? { reviewedAt: row.reviewed_at } : undefined;
  }

  /**
   * UC19 (incl. A3): Lists requests across all movies and distributors without hiding requests
   * whose movie is no longer APPROVED or whose distributor became inactive, so Admin can inspect
   * the A3 warning and cleanly reject stuck PENDING requests.
   */
  async listShowtimeRequests(
    db: DbClient,
    status: ShowtimeRequestStatus,
    size: number,
    offset: number,
  ): Promise<{ items: AdminShowtimeRequestItem[]; counts: ShowtimeRequestStatusCounts }> {
    const orderClause =
      status === 'PENDING'
        ? 'sr.created_at ASC, sr.id ASC'
        : 'sr.reviewed_at DESC NULLS LAST, sr.created_at DESC, sr.id DESC';

    const [pageRes, countsRes] = await Promise.all([
      db.query<ShowtimeRequestDbRow>(
        `${SHOWTIME_REQUEST_SELECT}
         WHERE sr.status = $1
         ORDER BY ${orderClause}
         LIMIT $2 OFFSET $3`,
        [status, size, offset],
      ),
      db.query<{ pending: string; accepted: string; scheduled: string; rejected: string }>(
        `SELECT
           count(*) FILTER (WHERE sr.status = 'PENDING')::text AS pending,
           count(*) FILTER (WHERE sr.status = 'ACCEPTED')::text AS accepted,
           count(*) FILTER (WHERE sr.status = 'SCHEDULED')::text AS scheduled,
           count(*) FILTER (WHERE sr.status = 'REJECTED')::text AS rejected
         FROM showtime_requests sr
         JOIN movies m ON m.id = sr.movie_id
         JOIN users u ON u.id = m.distributor_id`,
      ),
    ]);

    const rawCounts = countsRes.rows[0];
    return {
      items: pageRes.rows.map(mapShowtimeRequestRow),
      counts: {
        PENDING: Number(rawCounts?.pending ?? 0),
        ACCEPTED: Number(rawCounts?.accepted ?? 0),
        SCHEDULED: Number(rawCounts?.scheduled ?? 0),
        REJECTED: Number(rawCounts?.rejected ?? 0),
      },
    };
  }

  async findShowtimeRequestById(
    db: DbClient,
    requestId: string,
  ): Promise<AdminShowtimeRequestItem | null> {
    const { rows } = await db.query<ShowtimeRequestDbRow>(
      `${SHOWTIME_REQUEST_SELECT}
       WHERE sr.id = $1`,
      [requestId],
    );
    return rows[0] ? mapShowtimeRequestRow(rows[0]) : null;
  }

  async findLinkedShowtimesByRequestId(
    db: DbClient,
    requestId: string,
  ): Promise<LinkedShowtimeItem[]> {
    const { rows } = await db.query<LinkedShowtimeDbRow>(
      `SELECT
         sh.id::text AS id,
         sh.room_id::text AS room_id,
         r.name AS room_name,
         r.screen_type,
         sh.start_time,
         sh.end_time,
         sh.cleaning_minutes,
         sh.status
       FROM showtimes sh
       JOIN rooms r ON r.id = sh.room_id
       WHERE sh.request_id = $1
       ORDER BY sh.start_time ASC, sh.id ASC`,
      [requestId],
    );
    return rows.map(mapLinkedShowtimeRow);
  }

  async lockShowtimeRequestForReview(
    tx: PoolClient,
    requestId: string,
  ): Promise<LockedShowtimeRequestRow | null> {
    // Lock sr FOR UPDATE and inner-joined m, u FOR SHARE; never lock outer-joined dp (PG 0A000).
    const { rows } = await tx.query<LockedShowtimeRequestRow>(
      `SELECT
         sr.id::text AS id,
         sr.movie_id::text AS movie_id,
         m.title AS movie_title,
         m.status AS movie_status,
         m.distributor_id::text AS distributor_id,
         dp.approval_status AS distributor_status,
         u.status AS distributor_account_status,
         sr.date_from::text AS date_from,
         sr.date_to::text AS date_to,
         sr.status
       FROM showtime_requests sr
       JOIN movies m ON m.id = sr.movie_id
       JOIN users u ON u.id = m.distributor_id
       LEFT JOIN distributor_profiles dp ON dp.user_id = m.distributor_id
       WHERE sr.id = $1
       FOR UPDATE OF sr FOR SHARE OF m, u`,
      [requestId],
    );
    return rows[0] ?? null;
  }

  async updateShowtimeRequestDecision(
    tx: PoolClient,
    requestId: string,
    status: Extract<ShowtimeRequestStatus, 'ACCEPTED' | 'REJECTED'>,
    rejectionReason: string | null,
    reviewedBy: string,
  ): Promise<{ reviewedAt: Date } | undefined> {
    const row = (
      await tx.query<{ reviewed_at: Date }>(
        `UPDATE showtime_requests
         SET status = $2,
             reject_reason = $3,
             reviewed_by = $4,
             reviewed_at = clock_timestamp()
         WHERE id = $1 AND status = 'PENDING'
         RETURNING reviewed_at`,
        [requestId, status, rejectionReason, reviewedBy],
      )
    ).rows[0];
    return row ? { reviewedAt: row.reviewed_at } : undefined;
  }

  async insertAuditLog(tx: PoolClient, entry: AuditLogEntry): Promise<void> {
    await tx.query(
      `INSERT INTO audit_log(actor_id, entity_type, entity_id, action, old_value, new_value, reason)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)`,
      [
        entry.actorId,
        entry.entityType,
        entry.entityId,
        entry.action,
        JSON.stringify(entry.oldValue),
        JSON.stringify(entry.newValue),
        entry.reason,
      ],
    );
  }

  async insertNotification(tx: PoolClient, entry: NotificationEntry): Promise<void> {
    await tx.query(
      `INSERT INTO notifications(user_id, type, message, entity_type, entity_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [entry.userId, entry.type, entry.message, entry.entityType, entry.entityId],
    );
  }
}
