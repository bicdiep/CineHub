import { apiRequest } from '../../shared/api/http.js';
import type { MovieSummary } from '../catalog/catalogApi.js';

// Mirrors docs/api/AI_SUGGESTIONS_API_CONTRACT.md (SCRUM-134 / CH-116).
export type SuggestionLabel = 'AI' | 'POPULAR' | 'EXPLORE';

export type SuggestionFallbackReason =
  | 'INSUFFICIENT_DATA'
  | 'AI_UNAVAILABLE'
  | 'AI_TIMEOUT'
  | 'INVALID_OUTPUT'
  | 'DAILY_LIMIT_REACHED'
  | 'SYSTEM_LIMIT_REACHED'
  | 'INPUTS_CHANGED'
  | 'CATALOGUE_EMPTY'
  | 'INSUFFICIENT_CATALOGUE'
  | 'STORAGE_ERROR';

export interface SuggestionItem {
  rank: number;
  movie: MovieSummary;
  /** Short plain-text reason; null in a general list. */
  reason: string | null;
}

export interface SuggestionsView {
  label: SuggestionLabel;
  title: string;
  isFallback: boolean;
  fallbackReason: SuggestionFallbackReason | null;
  message: string | null;
  generatedAt: string | null;
  expiresAt: string | null;
  items: SuggestionItem[];
}

/** UC23: one call when the Customer opens "Suggested for You" (the AI may take up to ~10 s). */
export async function fetchSuggestions(): Promise<SuggestionsView> {
  return (await apiRequest<{ data: SuggestionsView }>('/ai/suggestions')).data;
}
