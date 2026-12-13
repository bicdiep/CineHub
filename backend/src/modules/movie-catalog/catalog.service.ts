import type { CatalogRepository, MovieRow } from './catalog.repository.js';
import {
  CatalogError,
  CINEMA_TIME_ZONE,
  listMoviesQuery,
  movieIdParam,
  searchMoviesQuery,
} from './catalog.types.js';
import type {
  GenreView,
  MovieDetails,
  MoviePage,
  MovieSummary,
  ShowtimeView,
} from './catalog.types.js';

/** Only http(s) links are returned, so a stored value can never become a `javascript:` URL (NFR4). */
export function safeHttpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Poster files live on the CineHub server (absolute path) or behind an http(s) link. */
function posterUrl(path: string | null): string | null {
  if (!path) return null;
  if (path.startsWith('/') && !path.startsWith('//')) return path;
  return safeHttpUrl(path);
}

function toSummary(row: MovieRow): MovieSummary {
  return {
    id: row.id,
    title: row.title,
    durationMin: row.duration_min,
    releaseDate: row.release_date,
    posterUrl: posterUrl(row.poster_path),
    genres: row.genres,
    group: row.is_released ? 'NOW_SHOWING' : 'COMING_SOON',
  };
}

/** The cinema-local calendar day (YYYY-MM-DD) of an instant. */
function localDay(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CINEMA_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

export class CatalogService {
  constructor(
    private readonly repository: CatalogRepository,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** UC04 Browse Movies: one page of a group. */
  async listMovies(rawQuery: unknown): Promise<MoviePage> {
    const parsed = listMoviesQuery.safeParse(rawQuery);
    if (!parsed.success) throw new CatalogError(400, 'VALIDATION_FAILED');
    const { group, page, pageSize } = parsed.data;
    const { rows, total } = await this.repository.listMovies(
      group,
      pageSize,
      (page - 1) * pageSize,
      this.clock(),
    );
    return { data: rows.map(toSummary), meta: { page, pageSize, total } };
  }

  /** UC05 steps 4-5. A2: invalid criteria (malformed value, date in the past) give a 400. */
  async searchMovies(rawQuery: unknown): Promise<MoviePage> {
    const parsed = searchMoviesQuery.safeParse(rawQuery);
    if (!parsed.success) throw new CatalogError(400, 'VALIDATION_FAILED');
    const { q, genre, status, date, page, pageSize } = parsed.data;
    const asOf = this.clock();
    if (date && date < localDay(asOf)) throw new CatalogError(400, 'VALIDATION_FAILED');
    const { rows, total } = await this.repository.searchMovies(
      { q, genreIds: genre, status, date },
      pageSize,
      (page - 1) * pageSize,
      asOf,
    );
    return { data: rows.map(toSummary), meta: { page, pageSize, total } };
  }

  /** Genres offered as filter chips. */
  async listGenres(): Promise<GenreView[]> {
    return this.repository.listGenres();
  }

  /** UC06 steps 2-3. A1: a movie that is not published is reported as not found. */
  async getMovie(rawId: string): Promise<MovieDetails> {
    const id = this.parseId(rawId);
    const row = await this.repository.findPublishedMovie(id, this.clock());
    if (!row) throw new CatalogError(404, 'MOVIE_NOT_FOUND');
    return {
      ...toSummary(row),
      synopsis: row.synopsis,
      trailerUrl: safeHttpUrl(row.trailer_url),
    };
  }

  /** UC06 step 4. A2: an empty list means "No showtimes available yet". */
  async listShowtimes(rawMovieId: string): Promise<ShowtimeView[]> {
    const id = this.parseId(rawMovieId);
    const asOf = this.clock();
    const movie = await this.repository.findPublishedMovie(id, asOf);
    if (!movie) throw new CatalogError(404, 'MOVIE_NOT_FOUND');
    const rows = await this.repository.listUpcomingShowtimes(id, asOf);
    return rows.map((row) => ({
      id: row.id,
      startTime: row.start_time.toISOString(),
      date: row.local_date,
      time: row.local_time,
      room: { id: row.room_id, name: row.room_name, screenType: row.screen_type },
      availableSeats: Number(row.available_seats),
      prices: (row.prices ?? []).map((p) => ({ seatType: p.seatType, price: Number(p.price) })),
    }));
  }

  private parseId(raw: string): string {
    // A malformed id cannot match any movie, so it is reported the same way as a missing one.
    if (!movieIdParam.safeParse(raw).success) throw new CatalogError(404, 'MOVIE_NOT_FOUND');
    return raw;
  }
}
