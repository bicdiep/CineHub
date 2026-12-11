import { apiRequest } from '../../shared/api/http.js';

// Mirrors backend/src/modules/ai-assistant/ai.types.ts (GET /api/v1/ai/movies/:id/summary).
export type SummaryLabel = 'AI' | 'ORIGINAL_SYNOPSIS';

export type SummaryFallbackReason =
  | 'AI_UNAVAILABLE'
  | 'AI_TIMEOUT'
  | 'INVALID_OUTPUT'
  | 'DAILY_LIMIT_REACHED'
  | 'SYSTEM_LIMIT_REACHED'
  | 'MISSING_SYNOPSIS'
  | 'STORAGE_ERROR';

export interface MovieSummaryResponse {
  movieId: string;
  summary: string;
  label: SummaryLabel;
  isFallback: boolean;
  fallbackReason: SummaryFallbackReason | null;
  message: string | null;
}

/**
 * UC22: Fetch a spoiler-free AI summary (or labeled original synopsis fallback)
 * for an approved movie. Requires an authenticated CUSTOMER session.
 */
export async function fetchMovieAiSummary(
  movieId: string,
  options?: { signal?: AbortSignal },
): Promise<MovieSummaryResponse> {
  const res = await apiRequest<{ data: MovieSummaryResponse }>(
    `/ai/movies/${encodeURIComponent(movieId)}/summary`,
    { signal: options?.signal },
  );
  return res.data;
}
