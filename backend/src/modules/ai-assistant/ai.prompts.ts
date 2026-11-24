import { createHash } from 'node:crypto';
import type { SummaryPromptInput } from './ai.types.js';

export const SUMMARY_PROMPT_VERSION = 'uc22-vi-v1';
export const SUMMARY_LANGUAGE = 'vi';

export interface SummaryContextHashInput {
  synopsis: string;
  title?: string;
  genres?: readonly string[];
  durationMin?: number;
  language?: string;
  maxWords?: number;
  promptVersion?: string;
}

export interface BuiltPrompt {
  systemInstruction: string;
  userPrompt: string;
}

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_PATTERN = /(?<!\d)(?:\+84[\s.-]?|0)\d(?:[\s.-]?\d){8,9}(?!\d)/;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._-]{12,}/i;
const GOOGLE_API_KEY_PATTERN = /\bAIza[0-9A-Za-z_-]{20,}\b/;
const TICKET_TOKEN_PATTERN = /\bCH1-[0-9a-f]{16,}\b/i;
const SECRET_KV_PATTERN = /\b(?:password|secret|api[_-]?key|access[_-]?token|csrf)\s*[:=]\s*\S+/i;

export function normalizePromptWhitespace(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

/**
 * Computes a deterministic SHA-256 cache key for UC22 summaries.
 * Any change to synopsis, language, word limit, or prompt version invalidates reuse.
 */
export function computeSummaryContextHash(input: SummaryContextHashInput): string {
  const normalizedGenres = input.genres
    ? [...new Set(input.genres.map(normalizePromptWhitespace).filter(Boolean))].sort()
    : [];
  const payload = JSON.stringify([
    input.promptVersion ?? SUMMARY_PROMPT_VERSION,
    input.language ?? SUMMARY_LANGUAGE,
    input.maxWords ?? 150,
    normalizePromptWhitespace(input.synopsis),
    normalizePromptWhitespace(input.title ?? ''),
    normalizedGenres,
    input.durationMin ?? null,
  ]);
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

/**
 * Checks that prompt/output text contains no obvious PII, credentials, or booking tokens.
 */
export function containsPiiMarkers(text: string): boolean {
  return (
    EMAIL_PATTERN.test(text) ||
    PHONE_PATTERN.test(text) ||
    JWT_PATTERN.test(text) ||
    BEARER_PATTERN.test(text) ||
    GOOGLE_API_KEY_PATTERN.test(text) ||
    TICKET_TOKEN_PATTERN.test(text) ||
    SECRET_KV_PATTERN.test(text)
  );
}

/**
 * Builds strict Vietnamese spoiler-free summary instructions from distributor metadata only.
 * Customer identifiers and payment details are never included (UC22 Special Requirements).
 */
export function buildSpoilerFreeSummaryPrompt(input: SummaryPromptInput): BuiltPrompt {
  const maxWords = input.maxWords ?? 150;
  const recommendedMax = Math.min(maxWords, 130);
  const cleanTitle = normalizePromptWhitespace(input.title);
  const cleanSynopsis = normalizePromptWhitespace(input.synopsis);
  const cleanGenres = input.genres.map(normalizePromptWhitespace).filter(Boolean);
  const genresText = cleanGenres.length > 0 ? cleanGenres.join(', ') : 'Chưa phân loại';

  const systemInstruction = [
    'Bạn là trợ lý biên tập nội dung phim cho rạp chiếu phim CineHub.',
    'Nhiệm vụ: viết phần tóm tắt ngắn gọn, tự nhiên bằng tiếng Việt để khán giả tham khảo.',
    'Quy tắc bắt buộc:',
    '1. TUYỆT ĐỐI KHÔNG TIẾT LỘ NỘI DUNG (SPOILER-FREE): không tiết lộ plot twist,',
    'cái kết phim, trùm cuối, hung thủ hay số phận nhân vật (sống, chết, phản bội)',
    'nếu các chi tiết đó không có sẵn trong synopsis gốc từ nhà phát hành.',
    '2. KHÔNG suy diễn hay bịa thêm nhân vật, sự kiện ngoài synopsis gốc.',
    `3. ĐỘ DÀI: tối đa ${maxWords} từ (nên viết súc tích khoảng 60-${recommendedMax} từ).`,
    '4. ĐỊNH DẠNG: chỉ trả về văn xuôi tiếng Việt thuần văn bản (plain text);',
    'không dùng Markdown (** , *, #, -), không dùng HTML, không viết lời mở đầu.',
    '5. AN TOÀN: không chứa thông tin cá nhân, email, số điện thoại hay đường dẫn.',
  ].join(' ');

  const userPrompt = [
    `Tên phim: ${cleanTitle}`,
    `Thể loại: ${genresText}`,
    `Thời lượng: ${input.durationMin} phút`,
    `Tóm tắt gốc từ nhà phát hành: ${cleanSynopsis}`,
    `Hãy viết tóm tắt không tiết lộ tình tiết quan trọng bằng tiếng Việt (tối đa ${maxWords} từ).`,
  ].join('\n');

  return { systemInstruction, userPrompt };
}
