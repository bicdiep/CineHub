import { z } from 'zod';

/** UC04: the two groups of the home page. */
export const MOVIE_GROUPS = ['NOW_SHOWING', 'COMING_SOON'] as const;
export type MovieGroup = (typeof MOVIE_GROUPS)[number];

/** Showtime dates and the Now Showing / Coming Soon split use the cinema's local day (NFR10). */
export const CINEMA_TIME_ZONE = 'Asia/Ho_Chi_Minh';

// PostgreSQL BIGINT identifiers cross JSON boundaries as decimal strings.
// Zod 4 still runs refine() after a failed regex, so the refine re-checks the digits itself.
export const movieIdParam = z
  .string()
  .refine((v) => /^[1-9]\d{0,18}$/.test(v) && BigInt(v) <= 9223372036854775807n);

export const listMoviesQuery = z.object({
  group: z.enum(MOVIE_GROUPS).default('NOW_SHOWING'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
});
export type ListMoviesQuery = z.infer<typeof listMoviesQuery>;

/** Empty query-string values ("?genre=") mean "no filter". */
const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

/** UC05: keyword (case-insensitive title), genre id(s), Now Showing / Coming Soon and showtime date. */
export const searchMoviesQuery = z.object({
  q: z.preprocess(blankToUndefined, z.string().trim().max(100).optional()),
  // One id or a comma-separated list ("1,3"): a movie matches when it has any of them.
  genre: z.preprocess(
    blankToUndefined,
    z
      .string()
      .regex(/^[1-9]\d{0,18}(,[1-9]\d{0,18}){0,9}$/)
      .transform((v) => [...new Set(v.split(','))])
      .optional(),
  ),
  status: z.preprocess(blankToUndefined, z.enum(MOVIE_GROUPS).optional()),
  date: z.preprocess(
    blankToUndefined,
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      // Zod 4 still runs refine() after a failed regex, so re-check the shape here.
      .refine((v) => {
        const d = new Date(v + 'T00:00:00Z');
        return (
          /^\d{4}-\d{2}-\d{2}$/.test(v) &&
          !Number.isNaN(d.getTime()) &&
          d.toISOString().startsWith(v)
        );
      })
      .optional(),
  ),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
});

export interface MovieSearchFilters {
  q?: string | undefined;
  /** A movie matches when it has at least one of these genres. */
  genreIds?: string[] | undefined;
  status?: MovieGroup | undefined;
  /** Cinema-local day, YYYY-MM-DD. */
  date?: string | undefined;
}

export interface GenreView {
  id: string;
  name: string;
}

export interface MovieSummary {
  id: string;
  title: string;
  durationMin: number;
  /** YYYY-MM-DD (DATE column, no time zone). */
  releaseDate: string;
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

export type SeatTypeCode = 'STANDARD' | 'VIP' | 'COUPLE';

export interface ShowtimeView {
  id: string;
  /** ISO 8601 instant. */
  startTime: string;
  /** Local date in the cinema time zone, YYYY-MM-DD (used to group by date, UC06 step 4). */
  date: string;
  /** Local start time in the cinema time zone, HH:mm. */
  time: string;
  room: { id: string; name: string; screenType: '2D' | '3D' | 'IMAX' };
  /** Bookable seat units (a Couple seat counts as one unit). */
  availableSeats: number;
  /** Current ticket price of each seat type present in the room, cheapest first. */
  prices: { seatType: SeatTypeCode; price: number }[];
}

export class CatalogError extends Error {
  constructor(
    readonly status: number,
    readonly code: 'MOVIE_NOT_FOUND' | 'VALIDATION_FAILED',
  ) {
    super(code);
  }
}
