import type { SuggestionLabel } from './ai.types.js';

/**
 * Why a general list is shown instead of a personalized one (UC23 general fallback and A1-A7).
 * The UI shows `message`; the code is for logic and tests.
 */
export type SuggestionFallbackReason =
  | 'INSUFFICIENT_DATA' // A1: no preferred genre and no usable booking history
  | 'AI_UNAVAILABLE' // A2: provider error, not configured, or a failed generation shared by a follower
  | 'AI_TIMEOUT' // A2: no answer within the 10-second deadline (late answers are ignored)
  | 'INVALID_OUTPUT' // A3: fewer than 3 valid suggestions remain
  | 'DAILY_LIMIT_REACHED' // A7: the customer used 5 AI calls today
  | 'SYSTEM_LIMIT_REACHED' // A7: the system used 1,000 AI calls today
  | 'INPUTS_CHANGED' // A5: preferences, history or catalogue changed while the AI was working
  | 'CATALOGUE_EMPTY' // A4: no published movie to suggest
  | 'INSUFFICIENT_CATALOGUE' // fewer published movies than the 3 a list needs: the AI is not asked
  | 'STORAGE_ERROR'; // A1/A6: the data could not be read

export type SuggestedMovieGroup = 'NOW_SHOWING' | 'COMING_SOON';

/** Same shape as `MovieSummary` of the movie catalogue, so the UI reuses its movie card. */
export interface SuggestedMovie {
  id: string;
  title: string;
  durationMin: number;
  /** YYYY-MM-DD. */
  releaseDate: string;
  posterUrl: string | null;
  genres: string[];
  group: SuggestedMovieGroup;
}

export interface SuggestionItem {
  /** 1-based position in the list shown to the customer. */
  rank: number;
  movie: SuggestedMovie;
  /** Short spoiler-free reason for an AI list; always null in a general list. */
  reason: string | null;
}

/** Response of `GET /api/v1/ai/suggestions` (inside `{ data }`). */
export interface SuggestionsView {
  /** AI = personalized; POPULAR / EXPLORE = general lists, never to be called personalized. */
  label: SuggestionLabel;
  /** Heading for the section, already in Vietnamese. */
  title: string;
  isFallback: boolean;
  fallbackReason: SuggestionFallbackReason | null;
  /** Vietnamese notice to show when `isFallback` is true; null for an AI list. */
  message: string | null;
  /** When the AI list was generated; null for general lists. */
  generatedAt: string | null;
  /** When the stored list stops being reused; null for general lists and unsaved AI lists. */
  expiresAt: string | null;
  items: SuggestionItem[];
}

export interface GenreRef {
  id: string;
  name: string;
}

export interface GenreInterest extends GenreRef {
  /** Number of past, non-cancelled bookings of a movie of this genre (an interest signal only). */
  bookingCount: number;
}

/** What UC23 step 2 reads about the customer. Never contains identifiers or booking details. */
export interface UserSignals {
  preferredGenres: GenreRef[];
  historyGenres: GenreInterest[];
}

export interface CandidateMovie extends SuggestedMovie {
  genreIds: string[];
}

export interface StoredSuggestionList {
  generatedAt: Date;
  expiresAt: Date;
  items: { rank: number; movie: SuggestedMovie; reason: string }[];
}

export interface ValidSuggestion {
  movieId: string;
  reason: string;
}
