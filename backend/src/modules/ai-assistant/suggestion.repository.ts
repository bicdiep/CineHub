import type { Pool, PoolClient } from 'pg';
import { CINEMA_TIME_ZONE } from './ai.types.js';
import { MAX_HISTORY_GENRES, MAX_SUGGESTION_CANDIDATES } from './suggestion.prompts.js';
import type {
  CandidateMovie,
  GenreInterest,
  GenreRef,
  StoredSuggestionList,
  SuggestedMovie,
  UserSignals,
  ValidSuggestion,
} from './suggestion.types.js';

type Db = Pool | PoolClient;

/** Paid tickets of the last days count for "Popular Movies" (UC23 general fallback, UC21 rules). */
export const POPULAR_WINDOW_DAYS = 30;
/** Rows read from the catalogue before the most relevant ones are picked. */
const CATALOGUE_READ_LIMIT = 200;

export interface SuggestionRepository {
  getSignals(db: Db, userId: string): Promise<UserSignals>;
  listCandidates(db: Db, signals: UserSignals): Promise<CandidateMovie[]>;
  findStoredList(db: Db, userId: string, inputHash: string): Promise<StoredSuggestionList | null>;
  discardOutdatedList(db: Db, userId: string, inputHash: string): Promise<boolean>;
  saveSuggestions(
    db: PoolClient,
    params: { userId: string; inputHash: string; items: ValidSuggestion[]; ttlHours: number },
  ): Promise<{ generatedAt: Date; expiresAt: Date } | null>;
  listPopular(db: Db, limit: number): Promise<SuggestedMovie[]>;
  listExplore(db: Db, limit: number): Promise<SuggestedMovie[]>;
}

/** Same rule as the catalogue: a stored path on this server, or an http(s) link (NFR4). */
export function toPosterUrl(path: string | null): string | null {
  if (!path) return null;
  if (path.startsWith('/') && !path.startsWith('//')) return path;
  try {
    const url = new URL(path);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

interface MovieRow {
  id: string;
  title: string;
  duration_min: number;
  release_date: string;
  poster_path: string | null;
  genres: string[];
  genre_ids: string[];
  is_released: boolean;
}

// Only APPROVED movies are published. "Now Showing" = released on or before today (cinema local
// day), "Coming Soon" = released later, exactly as in the catalogue (UC04 step 2).
const MOVIE_COLUMNS = `
  m.id::text AS id, m.title, m.duration_min,
  to_char(m.release_date, 'YYYY-MM-DD') AS release_date, m.poster_path,
  COALESCE((SELECT array_agg(g.name ORDER BY g.name)
              FROM movie_genres mg JOIN genres g ON g.id = mg.genre_id
             WHERE mg.movie_id = m.id), '{}') AS genres,
  COALESCE((SELECT array_agg(g.id::text ORDER BY g.id)
              FROM movie_genres mg JOIN genres g ON g.id = mg.genre_id
             WHERE mg.movie_id = m.id), '{}') AS genre_ids,
  m.release_date <= (clock_timestamp() AT TIME ZONE '${CINEMA_TIME_ZONE}')::date AS is_released`;

function toMovie(row: MovieRow): CandidateMovie {
  return {
    id: row.id,
    title: row.title,
    durationMin: row.duration_min,
    releaseDate: row.release_date,
    posterUrl: toPosterUrl(row.poster_path),
    genres: row.genres,
    genreIds: row.genre_ids,
    group: row.is_released ? 'NOW_SHOWING' : 'COMING_SOON',
  };
}

function toSuggestedMovie(row: MovieRow): SuggestedMovie {
  return {
    id: row.id,
    title: row.title,
    durationMin: row.duration_min,
    releaseDate: row.release_date,
    posterUrl: toPosterUrl(row.poster_path),
    genres: row.genres,
    group: row.is_released ? 'NOW_SHOWING' : 'COMING_SOON',
  };
}

/** Candidates that match more of the customer's genres come first; ties keep catalogue order. */
export function rankCandidates(
  movies: readonly CandidateMovie[],
  signals: UserSignals,
  limit = MAX_SUGGESTION_CANDIDATES,
): CandidateMovie[] {
  const preferred = new Set(signals.preferredGenres.map((g) => g.id));
  const history = new Set(signals.historyGenres.map((g) => g.id));
  const score = (m: CandidateMovie) =>
    m.genreIds.reduce(
      (sum, id) => sum + (preferred.has(id) ? 3 : 0) + (history.has(id) ? 1 : 0),
      0,
    );
  return movies
    .map((movie, order) => ({ movie, order, score: score(movie) }))
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map((entry) => entry.movie);
}

interface StoredRow extends MovieRow {
  rank: number;
  reason: string;
  generated_at: Date;
  expires_at: Date;
}

/** SQL only: transaction ownership stays in AISuggestionService. */
export class PgSuggestionRepository implements SuggestionRepository {
  /**
   * UC23 step 2. Preferred genres come from the profile (UC03). History signals come from past,
   * non-cancelled bookings only: a booking whose showtime has ended. A booking for a showtime that
   * has not ended yet is not viewing history, and a booking is an interest, not proof of viewing.
   */
  async getSignals(db: Db, userId: string): Promise<UserSignals> {
    // One after the other: inside a transaction both run on the same client anyway.
    const preferred = await db.query<GenreRef>(
      `SELECT g.id::text AS id, g.name
         FROM user_genre_preferences ugp JOIN genres g ON g.id = ugp.genre_id
        WHERE ugp.user_id = $1
        ORDER BY g.name, g.id`,
      [userId],
    );
    const history = await db.query<{ id: string; name: string; booking_count: number }>(
      `SELECT g.id::text AS id, g.name, count(DISTINCT b.id)::int AS booking_count
         FROM bookings b
         JOIN showtimes s ON s.id = b.showtime_id
         JOIN movie_genres mg ON mg.movie_id = s.movie_id
         JOIN genres g ON g.id = mg.genre_id
        WHERE b.user_id = $1 AND b.status = 'VALID'
          AND s.status = 'SCHEDULED' AND s.end_time <= clock_timestamp()
        GROUP BY g.id, g.name
        ORDER BY booking_count DESC, g.name, g.id
        LIMIT $2`,
      [userId, MAX_HISTORY_GENRES],
    );
    return {
      preferredGenres: preferred.rows,
      historyGenres: history.rows.map((r): GenreInterest => ({
        id: r.id,
        name: r.name,
        bookingCount: r.booking_count,
      })),
    };
  }

  /** UC23 step 3: published "Now Showing" and "Coming Soon" movies, the most relevant first. */
  async listCandidates(db: Db, signals: UserSignals): Promise<CandidateMovie[]> {
    const { rows } = await db.query<MovieRow>(
      `SELECT * FROM (SELECT ${MOVIE_COLUMNS} FROM movies m WHERE m.status = 'APPROVED') x
        ORDER BY x.is_released DESC,
                 CASE WHEN x.is_released THEN x.release_date END DESC,
                 CASE WHEN NOT x.is_released THEN x.release_date END ASC,
                 x.title, x.id
        LIMIT ${CATALOGUE_READ_LIMIT}`,
    );
    return rankCandidates(rows.map(toMovie), signals);
  }

  /**
   * The customer's stored list when it matches the current inputs and has not expired. Items whose
   * movie is no longer published are left out (eligibility is rechecked before display).
   */
  async findStoredList(
    db: Db,
    userId: string,
    inputHash: string,
  ): Promise<StoredSuggestionList | null> {
    const { rows } = await db.query<StoredRow>(
      `SELECT ${MOVIE_COLUMNS}, i.rank, i.reason, s.generated_at, s.expires_at
         FROM ai_suggestions s
         JOIN ai_suggestion_items i ON i.suggestion_id = s.id
         JOIN movies m ON m.id = i.movie_id AND m.status = 'APPROVED'
        WHERE s.user_id = $1 AND s.input_hash = $2 AND s.expires_at > clock_timestamp()
        ORDER BY i.rank`,
      [userId, inputHash],
    );
    if (rows.length === 0) return null;
    return {
      generatedAt: rows[0]!.generated_at,
      expiresAt: rows[0]!.expires_at,
      items: rows.map((r) => ({ rank: r.rank, movie: toSuggestedMovie(r), reason: r.reason })),
    };
  }

  /**
   * A5: removes the customer's unexpired list when it was made for other inputs. Returns true when
   * there was one, so this request shows the general list and only a later one asks the AI again.
   */
  async discardOutdatedList(db: Db, userId: string, inputHash: string): Promise<boolean> {
    const { rowCount } = await db.query(
      `DELETE FROM ai_suggestions
        WHERE user_id = $1 AND input_hash <> $2 AND expires_at > clock_timestamp()`,
      [userId, inputHash],
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * Replaces the customer's single stored list inside the caller's transaction. `generated_at` and
   * `expires_at` are set only here, so reading or logging in again never extends the lifetime.
   * Returns null when a movie stopped being published, so the caller rolls back.
   */
  async saveSuggestions(
    db: PoolClient,
    params: { userId: string; inputHash: string; items: ValidSuggestion[]; ttlHours: number },
  ): Promise<{ generatedAt: Date; expiresAt: Date } | null> {
    const head = (
      await db.query<{ id: string; generated_at: Date; expires_at: Date }>(
        `WITH t AS (SELECT clock_timestamp() AS now)
         INSERT INTO ai_suggestions (user_id, input_hash, generated_at, expires_at)
         SELECT $1::bigint, $2::text, t.now, t.now + make_interval(hours => $3::int) FROM t WHERE true
         ON CONFLICT (user_id) DO UPDATE
           SET input_hash = EXCLUDED.input_hash,
               generated_at = EXCLUDED.generated_at,
               expires_at = EXCLUDED.expires_at
         RETURNING id::text AS id, generated_at, expires_at`,
        [params.userId, params.inputHash, params.ttlHours],
      )
    ).rows[0]!;
    await db.query('DELETE FROM ai_suggestion_items WHERE suggestion_id = $1', [head.id]);
    const inserted = await db.query(
      `INSERT INTO ai_suggestion_items (suggestion_id, rank, movie_id, reason)
       SELECT $1::bigint, r.rank, r.movie_id, r.reason
         FROM unnest($2::int[], $3::bigint[], $4::text[]) AS r(rank, movie_id, reason)
         JOIN movies m ON m.id = r.movie_id AND m.status = 'APPROVED'`,
      [
        head.id,
        params.items.map((_, index) => index + 1),
        params.items.map((item) => item.movieId),
        params.items.map((item) => item.reason),
      ],
    );
    if ((inserted.rowCount ?? 0) !== params.items.length) return null;
    return { generatedAt: head.generated_at, expiresAt: head.expires_at };
  }

  /**
   * "Popular Movies": published movies ranked by paid tickets (valid tickets of valid bookings, so
   * cancelled and refunded tickets are not counted, as in UC21) over the last days.
   */
  async listPopular(db: Db, limit: number): Promise<SuggestedMovie[]> {
    const { rows } = await db.query<MovieRow>(
      `SELECT ${MOVIE_COLUMNS}
         FROM movies m
         JOIN (SELECT s.movie_id, count(t.id) AS sold
                 FROM tickets t
                 JOIN bookings b ON b.id = t.booking_id AND b.status = 'VALID'
                 JOIN showtimes s ON s.id = t.showtime_id AND s.status = 'SCHEDULED'
                WHERE t.status = 'VALID'
                  AND b.created_at >= clock_timestamp() - make_interval(days => $2)
                GROUP BY s.movie_id) p ON p.movie_id = m.id
        WHERE m.status = 'APPROVED'
        ORDER BY p.sold DESC, m.release_date DESC, m.id
        LIMIT $1`,
      [limit, POPULAR_WINDOW_DAYS],
    );
    return rows.map(toSuggestedMovie);
  }

  /** "Explore Movies": the normal catalogue order (Now Showing newest first, then Coming Soon). */
  async listExplore(db: Db, limit: number): Promise<SuggestedMovie[]> {
    const { rows } = await db.query<MovieRow>(
      `SELECT * FROM (SELECT ${MOVIE_COLUMNS} FROM movies m WHERE m.status = 'APPROVED') x
        ORDER BY x.is_released DESC,
                 CASE WHEN x.is_released THEN x.release_date END DESC,
                 CASE WHEN NOT x.is_released THEN x.release_date END ASC,
                 x.title, x.id
        LIMIT $1`,
      [limit],
    );
    return rows.map(toSuggestedMovie);
  }
}
