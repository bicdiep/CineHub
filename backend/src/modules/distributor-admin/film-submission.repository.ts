import type { Pool, PoolClient } from 'pg';
import { formatVietnamIso } from './approval.repository.js';
import type {
  AgeRating,
  DistributorMovie,
  DistributorMovieStatus,
  GenreOption,
} from './film-submission.types.js';

export type DbClient = Pool | PoolClient;

export interface LockedOwnMovieRow {
  id: string;
  distributor_id: string;
  title: string;
  poster_path: string | null;
  status: DistributorMovieStatus;
  rejection_reason: string | null;
}

interface DistributorMovieDbRow {
  id: string;
  distributor_id: string;
  title: string;
  duration_min: number;
  age_rating: AgeRating;
  genre_ids: string[] | null;
  genres: string[] | null;
  synopsis: string;
  trailer_url: string | null;
  poster_path: string | null;
  status: DistributorMovieStatus;
  rejection_reason: string | null;
  reviewed_by_name: string | null;
  reviewed_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface InsertMovieParams {
  distributorId: string;
  title: string;
  durationMin: number;
  ageRating: AgeRating;
  synopsis: string;
  trailerUrl: string | null;
  posterPath: string | null;
  status: 'DRAFT' | 'PENDING';
}

export interface UpdateMovieParams {
  movieId: string;
  title: string;
  durationMin: number;
  ageRating: AgeRating;
  synopsis: string;
  trailerUrl: string | null;
  posterPath: string | null;
  status: 'DRAFT' | 'PENDING' | 'REJECTED';
  clearReview: boolean;
}

export interface FilmAuditLogEntry {
  actorId: string;
  entityId: string;
  action: string;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown>;
}

export interface IFilmSubmissionRepository {
  listGenres(db: DbClient): Promise<GenreOption[]>;
  findExistingGenreIds(db: DbClient, genreIds: string[]): Promise<string[]>;
  findDistributorMovieById(
    db: DbClient,
    distributorId: string,
    movieId: string,
  ): Promise<DistributorMovie | null>;
  listDistributorMovies(db: DbClient, distributorId: string): Promise<DistributorMovie[]>;
  hasDuplicateTitle(
    db: DbClient,
    distributorId: string,
    title: string,
    excludeMovieId?: string,
  ): Promise<boolean>;
  lockOwnMovieForUpdate(
    tx: PoolClient,
    distributorId: string,
    movieId: string,
  ): Promise<LockedOwnMovieRow | null>;
  insertMovie(tx: PoolClient, params: InsertMovieParams): Promise<string>;
  updateMovie(tx: PoolClient, params: UpdateMovieParams): Promise<void>;
  replaceMovieGenres(tx: PoolClient, movieId: string, genreIds: string[]): Promise<void>;
  listActiveAdminIds(tx: PoolClient): Promise<string[]>;
  insertAdminNotifications(
    tx: PoolClient,
    adminIds: string[],
    movieId: string,
    type: string,
    message: string,
  ): Promise<void>;
  insertAuditLog(tx: PoolClient, entry: FilmAuditLogEntry): Promise<void>;
}

const DISTRIBUTOR_MOVIE_SELECT = `
  SELECT
    m.id::text AS id,
    m.distributor_id::text AS distributor_id,
    m.title,
    m.duration_min,
    m.age_rating,
    COALESCE(
      (SELECT array_agg(g.id::text ORDER BY g.name)
         FROM movie_genres mg
         JOIN genres g ON g.id = mg.genre_id
        WHERE mg.movie_id = m.id),
      '{}'
    ) AS genre_ids,
    COALESCE(
      (SELECT array_agg(g.name ORDER BY g.name)
         FROM movie_genres mg
         JOIN genres g ON g.id = mg.genre_id
        WHERE mg.movie_id = m.id),
      '{}'
    ) AS genres,
    m.synopsis,
    m.trailer_url,
    m.poster_path,
    m.status,
    m.rejection_reason,
    rev.full_name AS reviewed_by_name,
    m.reviewed_at,
    m.created_at,
    m.updated_at
  FROM movies m
  LEFT JOIN users rev ON rev.id = m.reviewed_by
`;

function mapMovieRow(row: DistributorMovieDbRow): DistributorMovie {
  return {
    id: row.id,
    distributorId: row.distributor_id,
    title: row.title,
    durationMin: row.duration_min,
    ageRating: row.age_rating,
    genreIds: row.genre_ids ?? [],
    genres: row.genres ?? [],
    synopsis: row.synopsis,
    trailerUrl: row.trailer_url,
    posterUrl: row.poster_path,
    status: row.status,
    rejectionReason: row.rejection_reason,
    reviewedByName: row.reviewed_by_name ?? null,
    reviewedAt: row.reviewed_at ? formatVietnamIso(row.reviewed_at) : null,
    createdAt: formatVietnamIso(row.created_at),
    updatedAt: formatVietnamIso(row.updated_at),
  };
}

export class PgFilmSubmissionRepository implements IFilmSubmissionRepository {
  async listGenres(db: DbClient): Promise<GenreOption[]> {
    const { rows } = await db.query<GenreOption>(
      'SELECT id::text AS id, name FROM genres ORDER BY name ASC, id ASC',
    );
    return rows;
  }

  async findExistingGenreIds(db: DbClient, genreIds: string[]): Promise<string[]> {
    if (genreIds.length === 0) return [];
    const { rows } = await db.query<{ id: string }>(
      'SELECT id::text AS id FROM genres WHERE id = ANY($1::bigint[])',
      [genreIds],
    );
    return rows.map((row) => row.id);
  }

  async findDistributorMovieById(
    db: DbClient,
    distributorId: string,
    movieId: string,
  ): Promise<DistributorMovie | null> {
    const { rows } = await db.query<DistributorMovieDbRow>(
      `${DISTRIBUTOR_MOVIE_SELECT}
       WHERE m.id = $1 AND m.distributor_id = $2`,
      [movieId, distributorId],
    );
    return rows[0] ? mapMovieRow(rows[0]) : null;
  }

  async listDistributorMovies(db: DbClient, distributorId: string): Promise<DistributorMovie[]> {
    const { rows } = await db.query<DistributorMovieDbRow>(
      `${DISTRIBUTOR_MOVIE_SELECT}
       WHERE m.distributor_id = $1
       ORDER BY m.updated_at DESC, m.id DESC`,
      [distributorId],
    );
    return rows.map(mapMovieRow);
  }

  async hasDuplicateTitle(
    db: DbClient,
    distributorId: string,
    title: string,
    excludeMovieId?: string,
  ): Promise<boolean> {
    const { rows } = await db.query<{ exists: boolean }>(
      excludeMovieId
        ? `SELECT EXISTS (
             SELECT 1 FROM movies
              WHERE distributor_id = $1
                AND lower(btrim(title)) = lower(btrim($2))
                AND id <> $3
           ) AS exists`
        : `SELECT EXISTS (
             SELECT 1 FROM movies
              WHERE distributor_id = $1
                AND lower(btrim(title)) = lower(btrim($2))
           ) AS exists`,
      excludeMovieId ? [distributorId, title, excludeMovieId] : [distributorId, title],
    );
    return rows[0]?.exists === true;
  }

  async lockOwnMovieForUpdate(
    tx: PoolClient,
    distributorId: string,
    movieId: string,
  ): Promise<LockedOwnMovieRow | null> {
    const { rows } = await tx.query<LockedOwnMovieRow>(
      `SELECT id::text AS id,
              distributor_id::text AS distributor_id,
              title,
              poster_path,
              status,
              rejection_reason
         FROM movies
        WHERE id = $1 AND distributor_id = $2
          FOR UPDATE`,
      [movieId, distributorId],
    );
    return rows[0] ?? null;
  }

  async insertMovie(tx: PoolClient, params: InsertMovieParams): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO movies (
         distributor_id,
         title,
         synopsis,
         duration_min,
         age_rating,
         release_date,
         poster_path,
         trailer_url,
         status
       )
       VALUES ($1, $2, $3, $4, $5, CURRENT_DATE, $6, $7, $8)
       RETURNING id::text AS id`,
      [
        params.distributorId,
        params.title,
        params.synopsis,
        params.durationMin,
        params.ageRating,
        params.posterPath,
        params.trailerUrl,
        params.status,
      ],
    );
    return rows[0].id;
  }

  async updateMovie(tx: PoolClient, params: UpdateMovieParams): Promise<void> {
    await tx.query(
      params.clearReview
        ? `UPDATE movies
              SET title = $2,
                  synopsis = $3,
                  duration_min = $4,
                  age_rating = $5,
                  poster_path = $6,
                  trailer_url = $7,
                  status = $8,
                  rejection_reason = NULL,
                  reviewed_by = NULL,
                  reviewed_at = NULL,
                  updated_at = now()
            WHERE id = $1`
        : `UPDATE movies
              SET title = $2,
                  synopsis = $3,
                  duration_min = $4,
                  age_rating = $5,
                  poster_path = $6,
                  trailer_url = $7,
                  status = $8,
                  updated_at = now()
            WHERE id = $1`,
      [
        params.movieId,
        params.title,
        params.synopsis,
        params.durationMin,
        params.ageRating,
        params.posterPath,
        params.trailerUrl,
        params.status,
      ],
    );
  }

  async replaceMovieGenres(tx: PoolClient, movieId: string, genreIds: string[]): Promise<void> {
    await tx.query('DELETE FROM movie_genres WHERE movie_id = $1', [movieId]);
    if (genreIds.length === 0) return;
    await tx.query(
      `INSERT INTO movie_genres (movie_id, genre_id)
       SELECT $1, unnest($2::bigint[])
       ON CONFLICT DO NOTHING`,
      [movieId, genreIds],
    );
  }

  async listActiveAdminIds(tx: PoolClient): Promise<string[]> {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id::text AS id FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE'`,
    );
    return rows.map((row) => row.id);
  }

  async insertAdminNotifications(
    tx: PoolClient,
    adminIds: string[],
    movieId: string,
    type: string,
    message: string,
  ): Promise<void> {
    if (adminIds.length === 0) return;
    await tx.query(
      `INSERT INTO notifications (user_id, type, message, entity_type, entity_id)
       SELECT unnest($1::bigint[]), $2, $3, 'MOVIE', $4`,
      [adminIds, type, message, movieId],
    );
  }

  async insertAuditLog(tx: PoolClient, entry: FilmAuditLogEntry): Promise<void> {
    await tx.query(
      `INSERT INTO audit_log (actor_id, entity_type, entity_id, action, old_value, new_value)
       VALUES ($1, 'MOVIE', $2, $3, $4::jsonb, $5::jsonb)`,
      [
        entry.actorId,
        entry.entityId,
        entry.action,
        entry.oldValue ? JSON.stringify(entry.oldValue) : null,
        JSON.stringify(entry.newValue),
      ],
    );
  }
}
