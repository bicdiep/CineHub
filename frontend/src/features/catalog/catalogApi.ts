import { apiRequest } from '../../shared/api/http.js';

// Mirrors backend/src/modules/movie-catalog/catalog.types.ts.
export type MovieGroup = 'NOW_SHOWING' | 'COMING_SOON';
export type ScreenType = '2D' | '3D' | 'IMAX';
export type SeatType = 'STANDARD' | 'VIP' | 'COUPLE';

export interface MovieSummary {
  id: string;
  title: string;
  durationMin: number;
  releaseDate: string; // YYYY-MM-DD
  posterUrl: string | null;
  genres: string[];
  group: MovieGroup;
}

export interface MovieDetails extends MovieSummary {
  synopsis: string;
  trailerUrl: string | null;
}

export interface MoviePage {
  data: MovieSummary[];
  meta: { page: number; pageSize: number; total: number };
}

export interface Showtime {
  id: string;
  startTime: string;
  date: string; // YYYY-MM-DD, cinema local day
  time: string; // HH:mm, cinema local time
  room: { id: string; name: string; screenType: ScreenType };
  availableSeats: number;
  prices: { seatType: SeatType; price: number }[];
}

export const PAGE_SIZE = 12;

export function fetchMovies(group: MovieGroup, page = 1, pageSize = PAGE_SIZE): Promise<MoviePage> {
  const query = new URLSearchParams({ group, page: String(page), pageSize: String(pageSize) });
  return apiRequest<MoviePage>(`/movies?${query.toString()}`);
}

export async function fetchMovie(id: string): Promise<MovieDetails> {
  return (await apiRequest<{ data: MovieDetails }>(`/movies/${encodeURIComponent(id)}`)).data;
}

export async function fetchShowtimes(movieId: string): Promise<Showtime[]> {
  return (
    await apiRequest<{ data: Showtime[] }>(`/movies/${encodeURIComponent(movieId)}/showtimes`)
  ).data;
}

/** Lowest ticket price over the given showtimes, or null when there are none. */
export function lowestPrice(showtimes: Showtime[]): number | null {
  const prices = showtimes.flatMap((s) => s.prices.map((p) => p.price));
  return prices.length ? Math.min(...prices) : null;
}

/** Screen formats in a stable order (2D, 3D, IMAX). */
export function formatsOf(showtimes: Showtime[]): ScreenType[] {
  const order: ScreenType[] = ['2D', '3D', 'IMAX'];
  const present = new Set(showtimes.map((s) => s.room.screenType));
  return order.filter((f) => present.has(f));
}

export interface Genre {
  id: string;
  name: string;
}

export interface SearchCriteria {
  q: string;
  genres: string[]; // genre ids, [] = any; a movie matches when it has any of them
  status: MovieGroup | ''; // '' = both
  date: string; // YYYY-MM-DD, '' = any
}

/** UC05: keyword, genre, Now Showing / Coming Soon and showtime-date search. */
export function searchMovies(
  criteria: SearchCriteria,
  page = 1,
  pageSize = PAGE_SIZE,
): Promise<MoviePage> {
  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (criteria.q.trim()) query.set('q', criteria.q.trim());
  if (criteria.genres.length) query.set('genre', criteria.genres.join(','));
  if (criteria.status) query.set('status', criteria.status);
  if (criteria.date) query.set('date', criteria.date);
  return apiRequest<MoviePage>(`/movies/search?${query.toString()}`);
}

export async function fetchGenres(): Promise<Genre[]> {
  return (await apiRequest<{ data: Genre[] }>('/movies/genres')).data;
}
