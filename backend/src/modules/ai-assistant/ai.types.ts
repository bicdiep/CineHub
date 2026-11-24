import { z } from 'zod';

export const CINEMA_TIME_ZONE = 'Asia/Ho_Chi_Minh';

// Zod 4 runs refine() even when regex() fails, so guard regex inside refine() before BigInt().
export const aiMovieIdParam = z
  .string()
  .refine((v) => /^[1-9]\d{0,18}$/.test(v) && BigInt(v) <= 9223372036854775807n, {
    message: 'Movie ID must be a positive 64-bit integer string',
  });

export type SummaryLabel = 'AI' | 'ORIGINAL_SYNOPSIS';
export type SuggestionLabel = 'AI' | 'POPULAR' | 'EXPLORE';

export type FallbackReason =
  | 'AI_UNAVAILABLE'
  | 'AI_TIMEOUT'
  | 'INVALID_OUTPUT'
  | 'DAILY_LIMIT_REACHED'
  | 'SYSTEM_LIMIT_REACHED'
  | 'MISSING_SYNOPSIS'
  | 'STORAGE_ERROR';

export interface SummaryView {
  movieId: string;
  summary: string;
  label: SummaryLabel;
  isFallback: boolean;
  fallbackReason: FallbackReason | null;
  message: string | null;
}

export interface AIOutputPolicy {
  maxSummaryWords: number;
  minSuggestions: number;
  maxSuggestions: number;
  responseTimeoutMs: number;
  suggestionTtlHours: number;
  leaseDurationSec: number;
}

export const DEFAULT_AI_OUTPUT_POLICY: AIOutputPolicy = {
  maxSummaryWords: 150,
  minSuggestions: 3,
  maxSuggestions: 5,
  responseTimeoutMs: 10_000,
  suggestionTtlHours: 6,
  leaseDurationSec: 30,
};

export interface SummaryPromptInput {
  movieId: string;
  title: string;
  synopsis: string;
  genres: string[];
  durationMin: number;
  maxWords?: number;
}

export interface AIGenerateTextRequest {
  systemInstruction: string;
  userPrompt: string;
  maxOutputTokens?: number;
  responseMimeType?: 'text/plain' | 'application/json';
  temperature?: number;
}

export interface AIProvider {
  readonly modelName: string;
  isConfigured(): boolean;
  generateText(request: AIGenerateTextRequest, timeoutMs?: number): Promise<string>;
  generateMovieSummary(input: SummaryPromptInput, timeoutMs?: number): Promise<string>;
}

export type AIProviderErrorCode =
  'AI_NOT_CONFIGURED' | 'AI_TIMEOUT' | 'AI_HTTP_ERROR' | 'AI_BLOCKED_OR_EMPTY' | 'AI_NETWORK_ERROR';

export class AIProviderError extends Error {
  constructor(
    readonly code: AIProviderErrorCode,
    message: string,
    readonly httpStatus?: number,
  ) {
    super(message);
    this.name = 'AIProviderError';
  }
}

export type AIAssistantErrorCode = 'VALIDATION_ERROR' | 'MOVIE_NOT_FOUND';

export class AIAssistantError extends Error {
  constructor(
    readonly status: number,
    readonly code: AIAssistantErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AIAssistantError';
  }
}

export type GenerationKind = 'SUMMARY' | 'SUGGESTIONS';
export type GenerationState = 'RUNNING' | 'ACCEPTED' | 'FAILED' | 'TIMED_OUT' | 'SUPERSEDED';

export interface MovieSummarySource {
  id: string;
  title: string;
  synopsis: string;
  genres: string[];
  durationMin: number;
}
