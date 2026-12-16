import type { Pool } from 'pg';
import { CINEMA_TIME_ZONE } from './catalog.types.js';
import type { MovieGroup, MovieSearchFilters, SeatTypeCode } from './catalog.types.js';

export interface MovieRow {
  id: string;
  title: string;
  duration_min: number;
  release_date: string;
  poster_path: string | null;
  genres: string[];
  is_released: boolean;
}

export interface MovieDetailsRow extends MovieRow {
  synopsis: string;
  trailer_url: string | null;
}

export interface ShowtimeRow {
  id: string;
  start_time: Date;
  local_date: string;
  local_time: string;
  room_id: string;
  room_name: string;
  screen_type: '2D' | '3D' | 'IMAX';
  available_seats: string;
  prices: { seatType: SeatTypeCode; price: number }[] | null;
}

export interface CatalogRepository {
  listMovies(
    group: MovieGroup,
    limit: number,
    offset: number,
    asOf: Date,
  ): Promise<{ rows: MovieRow[]; total: number }>;
  searchMovies(
    filters: MovieSearchFilters,
    limit: number,
    offset: number,
    asOf: Date,
  ): Promise<{ rows: MovieRow[]; total: number }>;
  listGenres(): Promise<{ id: string; name: string }[]>;
  findPublishedMovie(id: string, asOf: Date): Promise<MovieDetailsRow | null>;
  listUpcomingShowtimes(movieId: string, asOf: Date): Promise<ShowtimeRow[]>;
}

// Only APPROVED movies are published (UC06 precondition). The local "today" decides the group:
// released on or before today = Now Showing, released later = Coming Soon (UC04 step 2).
const MOVIE_COLUMNS = `
  m.id::text AS id, m.title, m.duration_min,
  to_char(m.release_date, 'YYYY-MM-DD') AS release_date,
  m.poster_path,
  COALESCE(
    (SELECT array_agg(g.name ORDER BY g.name)
       FROM movie_genres mg JOIN genres g ON g.id = mg.genre_id
      WHERE mg.movie_id = m.id),
    '{}'
  ) AS genres,
  m.release_date <= ($1::timestamptz AT TIME ZONE '${CINEMA_TIME_ZONE}')::date AS is_released`;

const GROUP_FILTER: Record<MovieGroup, string> = {
  NOW_SHOWING: `m.release_date <= ($1::timestamptz AT TIME ZONE '${CINEMA_TIME_ZONE}')::date`,
  COMING_SOON: `m.release_date > ($1::timestamptz AT TIME ZONE '${CINEMA_TIME_ZONE}')::date`,
};

// Newest releases first for Now Showing; the nearest release first for Coming Soon.
const GROUP_ORDER: Record<MovieGroup, string> = {
  NOW_SHOWING: 'm.release_date DESC, m.title, m.id',
  COMING_SOON: 'm.release_date ASC, m.title, m.id',
};

export class PgCatalogRepository implements CatalogRepository {
  constructor(private readonly pool: Pool) {}

  async listMovies(group: MovieGroup, limit: number, offset: number, asOf: Date) {
    const where = `m.status = 'APPROVED' AND ${GROUP_FILTER[group]}`;
    const [page, count] = await Promise.all([
      this.pool.query<MovieRow>(
        `SELECT ${MOVIE_COLUMNS} FROM movies m WHERE ${where}
         ORDER BY ${GROUP_ORDER[group]} LIMIT $2 OFFSET $3`,
        [asOf, limit, offset],
      ),
      this.pool.query<{ total: string }>(
        `SELECT count(*)::text AS total FROM movies m WHERE ${where}`,
        [asOf],
      ),
    ]);
    return { rows: page.rows, total: Number(count.rows[0]?.total ?? 0) };
  }

  /**
   * UC05: keyword + genre(s) + status + showtime date. Every user value is a bound parameter; only the
   * fixed SQL fragments below are concatenated. $1 is always "now".
   */
  async searchMovies(filters: MovieSearchFilters, limit: number, offset: number, asOf: Date) {
    const params: unknown[] = [asOf];
    const bind = (value: unknown) => `$${params.push(value)}`;
    const conditions = [`m.status = 'APPROVED'`];
    if (filters.q) {
      // Escape LIKE wildcards so "100%" or "_" are matched literally (case-insensitive).
      const escaped = filters.q.replace(/[\\%_]/g, (c) => `\\${c}`);
      conditions.push(`m.title ILIKE ${bind(`%${escaped}%`)} ESCAPE '\\'`);
    }
    if (filters.genreIds?.length) {
      conditions.push(
        `EXISTS (SELECT 1 FROM movie_genres mg
                  WHERE mg.movie_id = m.id AND mg.genre_id = ANY(${bind(filters.genreIds)}::bigint[]))`,
      );
    }
    if (filters.status) conditions.push(GROUP_FILTER[filters.status]);
    if (filters.date) {
      conditions.push(
        `EXISTS (SELECT 1 FROM showtimes s
                  WHERE s.movie_id = m.id AND s.status = 'SCHEDULED' AND s.start_time > $1
                    AND (s.start_time AT TIME ZONE '${CINEMA_TIME_ZONE}')::date = ${bind(filters.date)}::date)`,
      );
    }
    const where = conditions.join(' AND ');
    const filterParams = [...params];
    const [page, count] = await Promise.all([
      this.pool.query<MovieRow>(
        `SELECT ${MOVIE_COLUMNS} FROM movies m WHERE ${where}
         ORDER BY m.release_date DESC, m.title, m.id
         LIMIT ${bind(limit)} OFFSET ${bind(offset)}`,
        params,
      ),
      this.pool.query<{ total: string }>(
        // $1 ("now") must appear even when no filter uses it: PostgreSQL cannot infer the type of
        // an unused parameter (error 42P18).
        `SELECT count(*)::text AS total FROM movies m
          WHERE ${where} AND $1::timestamptz IS NOT NULL`,
        filterParams,
      ),
    ]);
    return { rows: page.rows, total: Number(count.rows[0]?.total ?? 0) };
  }

  /** Genres that at least one published movie has: the filter chips. */
  async listGenres() {
    const { rows } = await this.pool.query<{ id: string; name: string }>(
      `SELECT g.id::text AS id, g.name FROM genres g
        WHERE EXISTS (SELECT 1 FROM movie_genres mg JOIN movies m ON m.id = mg.movie_id
                       WHERE mg.genre_id = g.id AND m.status = 'APPROVED')
        ORDER BY g.name`,
    );
    return rows;
  }

  async findPublishedMovie(id: string, asOf: Date) {
    const { rows } = await this.pool.query<MovieDetailsRow>(
      `SELECT ${MOVIE_COLUMNS}, m.synopsis, m.trailer_url
         FROM movies m WHERE m.id = $2 AND m.status = 'APPROVED'`,
      [asOf, id],
    );
    return rows[0] ?? null;
  }

  /**
   * UC06 step 4: scheduled showtimes that have not started yet (special requirement), with the room,
   * the current price of each seat type in the room and the number of bookable seat units.
   * A HELD seat whose hold has already expired counts as available (the sweeper releases it).
   */
  async listUpcomingShowtimes(movieId: string, asOf: Date) {
    const { rows } = await this.pool.query<ShowtimeRow>(
      `SELECT s.id::text AS id, s.start_time,
              to_char(s.start_time AT TIME ZONE '${CINEMA_TIME_ZONE}', 'YYYY-MM-DD') AS local_date,
              to_char(s.start_time AT TIME ZONE '${CINEMA_TIME_ZONE}', 'HH24:MI') AS local_time,
              r.id::text AS room_id, r.name AS room_name, r.screen_type,
              (SELECT count(*)::text
                 FROM showtime_seat_inventory i JOIN seats se ON se.id = i.seat_id
                WHERE i.showtime_id = s.id
                  AND ((s.layout_id IS NOT NULL AND se.layout_id = s.layout_id)
                       OR (s.layout_id IS NULL AND se.is_active))
                  AND NOT se.is_blocked
                  AND (i.state = 'AVAILABLE' OR (i.state = 'HELD' AND i.expires_at <= $2))
              ) AS available_seats,
              (SELECT json_agg(json_build_object('seatType', t.code, 'price', cp.price)
                               ORDER BY cp.price, t.code)
                 FROM seat_types t
                 JOIN LATERAL (SELECT p.price FROM seat_type_prices p
                                WHERE p.seat_type_id = t.id AND p.effective_from <= $2
                                ORDER BY p.effective_from DESC LIMIT 1) cp ON TRUE
                WHERE EXISTS (SELECT 1 FROM seats se
                               WHERE se.room_id = s.room_id AND se.seat_type_id = t.id
                                 AND ((s.layout_id IS NOT NULL AND se.layout_id = s.layout_id)
                                      OR (s.layout_id IS NULL AND se.is_active))
                                 AND NOT se.is_blocked)
              ) AS prices
         FROM showtimes s JOIN rooms r ON r.id = s.room_id
        WHERE s.movie_id = $1 AND s.status = 'SCHEDULED' AND s.start_time > $2
        ORDER BY s.start_time, r.name, s.id
        LIMIT 300`,
      [movieId, asOf],
    );
    return rows;
  }
}
