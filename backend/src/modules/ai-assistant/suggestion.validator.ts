import { containsPiiMarkers, normalizePromptWhitespace } from './ai.prompts.js';
import { SPOILER_PHRASES, countWords } from './ai.validator.js';
import type { ValidSuggestion } from './suggestion.types.js';

export type SuggestionValidationResult =
  { valid: true; items: ValidSuggestion[]; dropped: number } | { valid: false; reason: string };

const MAX_ENTRIES_READ = 20;
const MAX_REASON_CHARS = 200;
const MAX_REASON_WORDS = 35;
const HTML_TAG_PATTERN = /<\s*\/?\s*[a-zA-Z!/?][^>]*>/;
const SCRIPT_OR_URI_PATTERN = /<script\b|javascript:|\bon[a-z]+\s*=/i;
const MARKDOWN_PATTERN =
  /^\s*(?:#{1,6}\s+|[-*•]\s+)|\*\*[^*]+\*\*|__[^_]+__|`|\[[^\]]+\]\([^)]+\)/m;
const REFUSAL_PATTERN =
  /tôi không thể|xin lỗi,|rất tiếc,|là một mô hình ngôn ngữ|\bas an ai\b|\bi (?:cannot|can't|am unable)\b/i;

/** A reason is "supported" when it is short, plain, safe, spoiler-free text. */
export function validateSuggestionReason(
  raw: string,
): { valid: true; reason: string } | { valid: false; why: string } {
  const reason = normalizePromptWhitespace(raw);
  if (!reason) return { valid: false, why: 'EMPTY_REASON' };
  if (reason.length > MAX_REASON_CHARS || countWords(reason) > MAX_REASON_WORDS)
    return { valid: false, why: 'REASON_TOO_LONG' };
  if (HTML_TAG_PATTERN.test(raw) || SCRIPT_OR_URI_PATTERN.test(raw))
    return { valid: false, why: 'UNSAFE_HTML_CONTENT' };
  if (MARKDOWN_PATTERN.test(raw)) return { valid: false, why: 'MARKDOWN_FORBIDDEN' };
  if (containsPiiMarkers(reason)) return { valid: false, why: 'PII_DETECTED' };
  if (REFUSAL_PATTERN.test(reason)) return { valid: false, why: 'MODEL_REFUSAL' };
  const lower = reason.toLowerCase();
  if (SPOILER_PHRASES.some((phrase) => lower.includes(phrase)))
    return { valid: false, why: 'SPOILER_DETECTED' };
  return { valid: true, reason };
}

function parseJson(raw: string): unknown {
  const text = raw
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  return JSON.parse(text) as unknown;
}

/**
 * UC23 step 6 and A3. Keeps, in the order given by the AI, the entries that name a movie of the
 * candidate list, are not duplicates and have a supported reason; at most `max` of them. Fewer
 * than `min` left means the whole answer is rejected: nothing is ever invented to fill the list.
 */
export function validateSuggestions(
  raw: string,
  candidateIds: ReadonlySet<string>,
  limits: { min: number; max: number },
): SuggestionValidationResult {
  let parsed: unknown;
  try {
    parsed = parseJson(raw);
  } catch {
    return { valid: false, reason: 'MALFORMED_JSON' };
  }
  const entries: unknown = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? (parsed as { suggestions?: unknown }).suggestions
      : undefined;
  if (!Array.isArray(entries)) return { valid: false, reason: 'MISSING_SUGGESTIONS' };

  const items: ValidSuggestion[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const entry of entries.slice(0, MAX_ENTRIES_READ)) {
    const candidate = entry as { movieId?: unknown; reason?: unknown } | null;
    const id =
      typeof candidate?.movieId === 'string'
        ? candidate.movieId.trim()
        : typeof candidate?.movieId === 'number' && Number.isSafeInteger(candidate.movieId)
          ? String(candidate.movieId)
          : '';
    if (!candidateIds.has(id) || seen.has(id) || typeof candidate?.reason !== 'string') {
      dropped += 1;
      continue;
    }
    const checked = validateSuggestionReason(candidate.reason);
    if (!checked.valid) {
      dropped += 1;
      continue;
    }
    seen.add(id);
    items.push({ movieId: id, reason: checked.reason });
  }

  const kept = items.slice(0, limits.max);
  if (kept.length < limits.min) return { valid: false, reason: 'TOO_FEW_VALID_SUGGESTIONS' };
  return { valid: true, items: kept, dropped };
}
