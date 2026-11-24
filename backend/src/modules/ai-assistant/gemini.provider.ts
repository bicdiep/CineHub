import { buildSpoilerFreeSummaryPrompt } from './ai.prompts.js';
import {
  AIProviderError,
  type AIGenerateTextRequest,
  type AIProvider,
  type SummaryPromptInput,
} from './ai.types.js';

export interface GeminiProviderOptions {
  apiKey: string;
  model: string;
  baseUrl: string;
  defaultTimeoutMs?: number;
  maxTimeoutMs?: number;
  fetchImpl?: typeof globalThis.fetch;
}

interface GeminiPartPayload {
  text?: unknown;
}

interface GeminiCandidatePayload {
  finishReason?: unknown;
  content?: {
    parts?: unknown;
  };
}

interface GeminiResponsePayload {
  promptFeedback?: {
    blockReason?: unknown;
  };
  candidates?: unknown;
}

const BLOCKED_FINISH_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isAbortOrTimeoutError(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
    return true;
  }
  return false;
}

function extractCandidateText(payload: unknown): string {
  if (!isRecord(payload)) {
    throw new AIProviderError('AI_BLOCKED_OR_EMPTY', 'Gemini response payload is not an object');
  }
  const typed = payload as GeminiResponsePayload;
  if (isRecord(typed.promptFeedback) && typeof typed.promptFeedback.blockReason === 'string') {
    throw new AIProviderError(
      'AI_BLOCKED_OR_EMPTY',
      `Gemini blocked prompt: ${typed.promptFeedback.blockReason}`,
    );
  }
  if (!Array.isArray(typed.candidates) || typed.candidates.length === 0) {
    throw new AIProviderError('AI_BLOCKED_OR_EMPTY', 'Gemini returned no candidates');
  }
  const first = typed.candidates[0];
  if (!isRecord(first)) {
    throw new AIProviderError('AI_BLOCKED_OR_EMPTY', 'Gemini candidate is malformed');
  }
  const candidate = first as GeminiCandidatePayload;
  if (
    typeof candidate.finishReason === 'string' &&
    BLOCKED_FINISH_REASONS.has(candidate.finishReason)
  ) {
    throw new AIProviderError(
      'AI_BLOCKED_OR_EMPTY',
      `Gemini blocked candidate: ${candidate.finishReason}`,
    );
  }
  const parts = isRecord(candidate.content) ? candidate.content.parts : undefined;
  if (!Array.isArray(parts)) {
    throw new AIProviderError('AI_BLOCKED_OR_EMPTY', 'Gemini candidate contains no content parts');
  }
  const text = parts
    .filter((part): part is GeminiPartPayload => isRecord(part))
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .join('')
    .trim();
  if (!text) {
    throw new AIProviderError('AI_BLOCKED_OR_EMPTY', 'Gemini returned empty text');
  }
  return text;
}

export class GeminiProviderAdapter implements AIProvider {
  readonly modelName: string;
  readonly maxTimeoutMs: number;
  readonly defaultTimeoutMs: number;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(options: GeminiProviderOptions) {
    this.apiKey = options.apiKey.trim();
    this.modelName = options.model.trim();
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.maxTimeoutMs = Math.max(100, options.maxTimeoutMs ?? 10_000);
    this.defaultTimeoutMs = Math.min(
      Math.max(100, options.defaultTimeoutMs ?? this.maxTimeoutMs),
      this.maxTimeoutMs,
    );
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async generateText(request: AIGenerateTextRequest, timeoutMs?: number): Promise<string> {
    if (!this.isConfigured()) {
      throw new AIProviderError('AI_NOT_CONFIGURED', 'Gemini API key is not configured');
    }
    const requestedTimeout = timeoutMs ?? this.defaultTimeoutMs;
    const clampedTimeoutMs = Math.max(1, Math.min(requestedTimeout, this.maxTimeoutMs));
    const url = `${this.baseUrl}/models/${encodeURIComponent(this.modelName)}:generateContent`;

    const generationConfig: Record<string, unknown> = {
      temperature: request.temperature ?? 0.3,
      maxOutputTokens: request.maxOutputTokens ?? 450,
    };
    if (request.responseMimeType) {
      generationConfig.responseMimeType = request.responseMimeType;
    }

    const requestBody = {
      systemInstruction: {
        parts: [{ text: request.systemInstruction }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: request.userPrompt }],
        },
      ],
      generationConfig,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, clampedTimeoutMs);

    try {
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-goog-api-key': this.apiKey,
          },
          body: JSON.stringify(requestBody),
          signal: controller.signal,
        });
      } catch (error) {
        if (isAbortOrTimeoutError(error, controller.signal)) {
          throw new AIProviderError(
            'AI_TIMEOUT',
            `Gemini request timed out after ${clampedTimeoutMs}ms`,
          );
        }
        throw new AIProviderError(
          'AI_NETWORK_ERROR',
          error instanceof Error ? error.message : 'Gemini network request failed',
        );
      }

      if (!response.ok) {
        await response.text().catch(() => '');
        throw new AIProviderError(
          'AI_HTTP_ERROR',
          `Gemini API returned HTTP ${response.status}`,
          response.status,
        );
      }

      let rawBody: string;
      try {
        rawBody = await response.text();
      } catch (error) {
        if (isAbortOrTimeoutError(error, controller.signal)) {
          throw new AIProviderError(
            'AI_TIMEOUT',
            `Gemini response stream timed out after ${clampedTimeoutMs}ms`,
          );
        }
        throw new AIProviderError('AI_NETWORK_ERROR', 'Failed to read Gemini response body');
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        throw new AIProviderError('AI_HTTP_ERROR', 'Gemini API returned invalid JSON');
      }

      return extractCandidateText(parsed);
    } finally {
      clearTimeout(timer);
    }
  }

  async generateMovieSummary(input: SummaryPromptInput, timeoutMs?: number): Promise<string> {
    const prompt = buildSpoilerFreeSummaryPrompt(input);
    return this.generateText(
      {
        systemInstruction: prompt.systemInstruction,
        userPrompt: prompt.userPrompt,
        maxOutputTokens: 450,
        responseMimeType: 'text/plain',
        temperature: 0.3,
      },
      timeoutMs,
    );
  }
}
