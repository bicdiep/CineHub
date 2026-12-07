import { containsPiiMarkers, normalizePromptWhitespace } from './ai.prompts.js';

export type SummaryValidationResult =
  { valid: true; summary: string } | { valid: false; reason: string };

const HTML_TAG_PATTERN = /<\s*\/?\s*[a-zA-Z!/?][^>]*>/;
const SCRIPT_OR_URI_PATTERN = /<script\b|javascript:|\bon[a-z]+\s*=/i;
const MARKDOWN_LINE_PATTERN = /^\s*(?:#{1,6}\s+|[-*•]\s+)/m;
const MARKDOWN_INLINE_PATTERN = /\*\*[^*]+\*\*|__[^_]+__|`|\[[^\]]+\]\([^)]+\)/;

const REFUSAL_PATTERNS: readonly RegExp[] = [
  /tôi không thể tóm tắt/i,
  /tôi không thể cung cấp/i,
  /tôi là một mô hình ngôn ngữ/i,
  /là một trợ lý ai/i,
  /xin lỗi,\s*tôi không thể/i,
  /rất tiếc,\s*tôi không thể/i,
  /không đủ thông tin để tóm tắt/i,
  /\bas an ai\b/i,
  /\bi am an ai\b/i,
  /\bi'?m sorry,\s*i can(?:not|'t)\b/i,
  /\bi cannot (?:summarize|fulfill|provide)\b/i,
  /\bi am unable to\b/i,
];

export const SPOILER_PHRASES: readonly string[] = [
  'kết thúc phim',
  'cái kết',
  'ở cuối phim',
  'vào cuối phim',
  'trùm cuối là',
  'phản diện thực sự là',
  'kẻ phản diện thực sự là',
  'hung thủ thực sự là',
  'hung thủ thật sự là',
  'nhân vật chính chết',
  'nhân vật chính qua đời',
  'nhân vật chính hy sinh',
  'plot twist là',
  'cú twist là',
  'tiết lộ kết cục',
  'the ending reveals',
  'at the end of the movie',
  'main character dies',
  'the killer is',
  'the villain turns out to be',
];

export function countWords(text: string): number {
  const normalized = normalizePromptWhitespace(text);
  if (!normalized) return 0;
  return normalized.split(' ').length;
}

export class AIOutputValidator {
  validateSummary(
    rawText: string,
    movieTitle: string,
    sourceSynopsis: string,
    maxWords = 150,
  ): SummaryValidationResult {
    const trimmedRaw = rawText.trim();
    const normalized = normalizePromptWhitespace(trimmedRaw);
    if (!normalized) {
      return { valid: false, reason: 'EMPTY_OUTPUT' };
    }

    if (HTML_TAG_PATTERN.test(trimmedRaw) || SCRIPT_OR_URI_PATTERN.test(trimmedRaw)) {
      return { valid: false, reason: 'UNSAFE_HTML_CONTENT' };
    }

    if (MARKDOWN_LINE_PATTERN.test(trimmedRaw) || MARKDOWN_INLINE_PATTERN.test(normalized)) {
      return { valid: false, reason: 'MARKDOWN_FORBIDDEN' };
    }

    if (containsPiiMarkers(normalized)) {
      return { valid: false, reason: 'PII_DETECTED' };
    }

    for (const pattern of REFUSAL_PATTERNS) {
      if (pattern.test(normalized)) {
        return { valid: false, reason: 'MODEL_REFUSAL' };
      }
    }

    const normalizedTitle = normalizePromptWhitespace(movieTitle).toLowerCase();
    if (normalizedTitle && normalized.toLowerCase() === normalizedTitle) {
      return { valid: false, reason: 'INVALID_SUMMARY_CONTENT' };
    }

    const wordCount = countWords(normalized);
    if (wordCount > maxWords) {
      return { valid: false, reason: 'SUMMARY_TOO_LONG' };
    }

    const lowerOutput = normalized.toLowerCase();
    const lowerSource = normalizePromptWhitespace(sourceSynopsis).toLowerCase();
    for (const phrase of SPOILER_PHRASES) {
      if (lowerOutput.includes(phrase) && !lowerSource.includes(phrase)) {
        return { valid: false, reason: 'SPOILER_DETECTED' };
      }
    }

    return { valid: true, summary: normalized };
  }
}
