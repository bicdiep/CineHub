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

const TOKEN_PATTERN = /[\p{L}\p{N}]+/gu;
const HYPHEN_COMPOUND_PATTERN = /[\p{L}]+(?:-[\p{L}]+)+/gu;
const STARTS_UPPER_PATTERN = /^\p{Lu}/u;
const HAS_UPPER_PATTERN = /\p{Lu}/u;

// Anchored with bounded {1,50}? quantifiers and Unicode lookahead boundaries (no ASCII \b).
const OPENER_VERB_PREFIX_PATTERN =
  /^(?:bộ\s+)?phim\s+(?:kể\s+về|xoay\s+quanh|theo\s+chân|mô\s+tả|nói\s+về|lấy\s+bối\s+cảnh|khắc\s+họa|tái\s+hiện|là(?![\p{L}\p{N}]))/iu;

const EXPLICIT_TITLE_FRAMING_PATTERN =
  /^(?:bộ\s+)?phim\s+(?:(["“«'])([^,.:;!?()""»'\n]{1,50}?)(["”»'])|([^,.:;!?()""»'\n]{1,50}?))\s+(?:kể\s+về|xoay\s+quanh|theo\s+chân|mô\s+tả|nói\s+về|lấy\s+bối\s+cảnh|khắc\s+họa|tái\s+hiện|là\s+(?:câu\s+chuyện|tác\s+phẩm|bộ\s+phim))(?![\p{L}\p{N}])/iu;

const QUOTED_OPENING_TITLE_PATTERN =
  /^["“«]([^,.:;!?()""»'\n]{1,50}?)["”»]\s+(?:kể\s+về|xoay\s+quanh|theo\s+chân|mô\s+tả|nói\s+về|lấy\s+bối\s+cảnh|khắc\s+họa|tái\s+hiện|là\s+(?:câu\s+chuyện|tác\s+phẩm|bộ\s+phim))(?![\p{L}\p{N}])/iu;

const SHORT_CODE_TITLE_PATTERN = /^phim\s+([a-z0-9]{1,3})$/i;
// Match "phim" case-insensitively, but require an uppercase/numeric code or single ASCII letter
// so normal Vietnamese words like "phim thu hút", "phim ma", "phim ghi lại" never false-positive.
const MENTIONED_SHORT_CODE_PATTERN =
  /(?<![\p{L}\p{N}])[Pp][Hh][Ii][Mm]\s+([A-Z][A-Z0-9]{0,2}|\d{1,3}|[a-z])(?![\p{L}\p{N}])/gu;
const IGNORED_FORMAT_OR_RATING_CODES = new Set<string>([
  '2d',
  '3d',
  '4d',
  '4dx',
  't13',
  't16',
  't18',
  'c13',
  'c16',
  'c18',
  'hd',
  '4k',
  'tv',
]);
const SEQUEL_PART_PATTERN = /(?<![\p{L}\p{N}])phần\s+(một|hai|ba|1|2|3|i{1,3})(?![\p{L}\p{N}])/giu;

const SEQUEL_PART_CANONICAL: Readonly<Record<string, string>> = {
  '1': '1',
  một: '1',
  i: '1',
  '2': '2',
  hai: '2',
  ii: '2',
  '3': '3',
  ba: '3',
  iii: '3',
};

// Function words + generic Vietnamese/English movie boilerplate excluded from distinctive overlap.
const NON_DISTINCTIVE_TOKENS = new Set<string>([
  'và',
  'của',
  'là',
  'có',
  'trong',
  'một',
  'những',
  'các',
  'cho',
  'với',
  'được',
  'để',
  'khi',
  'này',
  'đó',
  'nhưng',
  'vào',
  'ra',
  'về',
  'tại',
  'từ',
  'đến',
  'tới',
  'trên',
  'dưới',
  'giữa',
  'sau',
  'trước',
  'qua',
  'lại',
  'đã',
  'đang',
  'sẽ',
  'phải',
  'cần',
  'không',
  'chưa',
  'chỉ',
  'còn',
  'cũng',
  'rất',
  'nhiều',
  'nhất',
  'hơn',
  'bằng',
  'như',
  'hay',
  'hoặc',
  'nếu',
  'thì',
  'vì',
  'do',
  'nên',
  'mà',
  'bị',
  'bởi',
  'cùng',
  'theo',
  'vẫn',
  'vừa',
  'mới',
  'cũ',
  'khác',
  'nhau',
  'mình',
  'họ',
  'cô',
  'anh',
  'ông',
  'bà',
  'nó',
  'ta',
  'tôi',
  'người',
  'mọi',
  'tất',
  'cả',
  'hai',
  'ba',
  'bốn',
  'năm',
  'lần',
  'ngày',
  'tháng',
  'tuần',
  'giờ',
  'phút',
  'giây',
  'lúc',
  'nơi',
  'chỗ',
  'cách',
  'điều',
  'việc',
  'thứ',
  'bộ',
  'sự',
  'cái',
  'con',
  'chiếc',
  'đứa',
  'nhà',
  'đầu',
  'tiên',
  'cuối',
  'rồi',
  'thêm',
  'lên',
  'xuống',
  'đi',
  'làm',
  'thấy',
  'biết',
  'muốn',
  'đưa',
  'mang',
  'gặp',
  'sống',
  'tìm',
  'giữ',
  'bước',
  'đẩy',
  'khiến',
  'buộc',
  'đối',
  'diện',
  'mặt',
  'vượt',
  'rơi',
  'mở',
  'bắt',
  'đặt',
  'nhận',
  'trở',
  'thành',
  'xuất',
  'hiện',
  'xảy',
  'lấy',
  'dẫn',
  'chống',
  'dần',
  'tưởng',
  'ngay',
  'đúng',
  'nào',
  'nữa',
  'quá',
  'thật',
  'đầy',
  'lớn',
  'nhỏ',
  'mạnh',
  'cao',
  'xa',
  'gần',
  'dài',
  'ngắn',
  'toàn',
  'riêng',
  'chung',
  'từng',
  'mỗi',
  'đều',
  'chính',
  'bản',
  'thân',
  'lòng',
  'tay',
  'mắt',
  // Generic cinema / synopsis boilerplate
  'phim',
  'điện',
  'ảnh',
  'câu',
  'chuyện',
  'nhân',
  'vật',
  'hành',
  'trình',
  'thử',
  'thách',
  'biến',
  'cố',
  'bí',
  'ẩn',
  'khán',
  'giả',
  'tóm',
  'tắt',
  'nội',
  'dung',
  'cốt',
  'truyện',
  'mô',
  'tả',
  'gốc',
  'phát',
  'kể',
  'xoay',
  'quanh',
  'khắc',
  'họa',
  'tác',
  'phẩm',
  'thế',
  'giới',
  'hiểm',
  'nguy',
  'cơ',
  'hội',
  'mối',
  'quan',
  'hệ',
  'lời',
  'giải',
  'sâu',
  'sắc',
  'tình',
  'cảm',
  'xúc',
  'kịch',
  'tính',
  'hấp',
  'dẫn',
  'lôi',
  'cuốn',
  'bất',
  'ngờ',
  'gia',
  'đình',
  'bảo',
  'vệ',
  'yêu',
  'thương',
  'bạn',
  'lực',
  'khó',
  'khăn',
  'lựa',
  'chọn',
  'gái',
  'trai',
  'em',
  'mẹ',
  'cha',
  'bố',
  'cậu',
  'bé',
  'chàng',
  'nàng',
  'khứ',
  'tương',
  'lai',
  'số',
  'phận',
  'vận',
  'mệnh',
  'định',
  'bình',
  'yên',
  'cứu',
  'đường',
  'chuyến',
  'khám',
  'phá',
  'kiếm',
  'sinh',
  'kỳ',
  'buổi',
  'đêm',
  'sáng',
  'nữ',
  'nam',
  'nhóm',
  'phần',
  'phiên',
  'đặc',
  'biệt',
  'chiếu',
  'rạp',
  'thường',
  'quen',
  'thuộc',
  'cuộc',
  'cạnh',
  'khát',
  'vọng',
  'hy',
  'tâm',
  'lý',
  'động',
  'hài',
  'phiêu',
  'lưu',
  'kinh',
  'dị',
  'hoạt',
  'hình',
  'hồi',
  'hộp',
  'giật',
  'gân',
  'thần',
  'thoại',
  'chiến',
  'tranh',
  'lịch',
  'sử',
  'giả',
  'khoa',
  'học',
  'viễn',
  'căng',
  'thẳng',
  'mẽ',
  'kết',
  'nối',
  'cấp',
  'bức',
  'bối',
  'cảnh',
  'chân',
  'thực',
  'gay',
  'cấn',
  // English function words & cinema boilerplate
  'the',
  'and',
  'for',
  'with',
  'from',
  'into',
  'that',
  'this',
  'his',
  'her',
  'their',
  'are',
  'was',
  'were',
  'has',
  'have',
  'had',
  'not',
  'but',
  'all',
  'one',
  'two',
  'movie',
  'film',
  'story',
  'part',
]);

const GENERIC_SUBJECT_WORDS = new Set<string>([
  'này',
  'đó',
  'ấy',
  'mới',
  'cũ',
  'hay',
  'lớn',
  'nhỏ',
  'ngắn',
  'dài',
  'chiếu',
  'rạp',
  'điện',
  'ảnh',
  'hoạt',
  'hình',
  'kinh',
  'dị',
  'hành',
  'động',
  'tâm',
  'lý',
  'hài',
  'hước',
  'tình',
  'cảm',
  'gia',
  'đình',
  'phiêu',
  'lưu',
  'khoa',
  'học',
  'viễn',
  'tưởng',
  'giả',
  'thần',
  'thoại',
  'lịch',
  'sử',
  'chiến',
  'tranh',
  'sự',
  'tài',
  'liệu',
  'lãng',
  'mạn',
  'cổ',
  'trang',
  'võ',
  'thuật',
  'bom',
  'tấn',
  'gốc',
  'nổi',
  'tiếng',
  'hấp',
  'dẫn',
  'kịch',
  'tính',
  'hồi',
  'hộp',
  'giật',
  'gân',
  'bí',
  'ẩn',
  'siêu',
  'nhiên',
  'thanh',
  'xuân',
  'chính',
  'ca',
  'nhạc',
  'thiếu',
  'nhi',
  'đặc',
  'sắc',
  'xuất',
  'sắp',
  'ra',
  'mắt',
  'đang',
  'và',
  'về',
  'của',
  'trên',
  'cho',
  'được',
  'rất',
  'đầy',
  'mang',
  'đậm',
  'chất',
  'gay',
  'cấn',
  'sâu',
  'ấm',
  'áp',
  'rùng',
  'rợn',
  'căng',
  'thẳng',
  'nhẹ',
  'nhàng',
  'mãn',
  'nhãn',
  'việt',
  'nam',
  'nhật',
  'bản',
  'hàn',
  'quốc',
  'thái',
  'lan',
  'mỹ',
  'âu',
  'á',
]);

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractRawTokens(text: string, minLen = 2): Set<string> {
  const out = new Set<string>();
  for (const match of text.matchAll(TOKEN_PATTERN)) {
    const lower = match[0].toLowerCase();
    if (lower.length >= minLen) {
      out.add(lower);
    }
  }
  // Include de-hyphenated transliterations (e.g. "Ma-ri-a" -> "maria", "Giê-su" -> "giêsu").
  for (const match of text.matchAll(HYPHEN_COMPOUND_PATTERN)) {
    const joined = match[0].replace(/-/g, '').toLowerCase();
    if (joined.length >= 3) {
      out.add(joined);
    }
  }
  return out;
}

function extractDistinctiveTokens(text: string): Set<string> {
  const raw = extractRawTokens(text, 2);
  const out = new Set<string>();
  for (const token of raw) {
    if (!NON_DISTINCTIVE_TOKENS.has(token)) {
      out.add(token);
    }
  }
  return out;
}

function extractProperTokens(text: string, skipSentenceInitial: boolean): Set<string> {
  const out = new Set<string>();
  const segments = skipSentenceInitial ? text.split(/(?:[.!?:;—–\n]+)\s*/) : [text];
  for (const segment of segments) {
    const matches = [...segment.matchAll(TOKEN_PATTERN)];
    for (let i = 0; i < matches.length; i += 1) {
      if (skipSentenceInitial && i === 0) continue;
      const word = matches[i]?.[0];
      if (!word || word.length < 2) continue;
      const lower = word.toLowerCase();
      if (NON_DISTINCTIVE_TOKENS.has(lower)) continue;
      if (STARTS_UPPER_PATTERN.test(word) || (!skipSentenceInitial && /^\d{2,}$/.test(word))) {
        out.add(lower);
      }
    }
    for (const match of segment.matchAll(HYPHEN_COMPOUND_PATTERN)) {
      if (skipSentenceInitial && match.index === 0) continue;
      if (STARTS_UPPER_PATTERN.test(match[0])) {
        const joined = match[0].replace(/-/g, '').toLowerCase();
        if (joined.length >= 3 && !NON_DISTINCTIVE_TOKENS.has(joined)) {
          out.add(joined);
        }
      }
    }
  }
  return out;
}

function hasSharedDistinctiveBigram(sourceText: string, candidateText: string): boolean {
  const srcSeq = [...sourceText.matchAll(TOKEN_PATTERN)].map((m) => m[0].toLowerCase());
  const candSeq = [...candidateText.matchAll(TOKEN_PATTERN)].map((m) => m[0].toLowerCase());
  const srcBigrams = new Set<string>();
  for (let i = 0; i < srcSeq.length - 1; i += 1) {
    const a = srcSeq[i];
    const b = srcSeq[i + 1];
    if (a && b && !NON_DISTINCTIVE_TOKENS.has(a) && !NON_DISTINCTIVE_TOKENS.has(b)) {
      srcBigrams.add(`${a} ${b}`);
    }
  }
  for (let i = 0; i < candSeq.length - 1; i += 1) {
    const a = candSeq[i];
    const b = candSeq[i + 1];
    if (a && b && srcBigrams.has(`${a} ${b}`)) {
      return true;
    }
  }
  return false;
}

function hasSharedCompoundWithDistinctive(sourceText: string, candidateText: string): boolean {
  const srcSeq = [...sourceText.matchAll(TOKEN_PATTERN)].map((m) => m[0].toLowerCase());
  const candSeq = [...candidateText.matchAll(TOKEN_PATTERN)].map((m) => m[0].toLowerCase());
  const srcPhrases = new Set<string>();
  for (let i = 0; i < srcSeq.length - 1; i += 1) {
    const a = srcSeq[i];
    const b = srcSeq[i + 1];
    if (a && b && (!NON_DISTINCTIVE_TOKENS.has(a) || !NON_DISTINCTIVE_TOKENS.has(b))) {
      srcPhrases.add(`${a} ${b}`);
    }
  }
  for (let i = 0; i < candSeq.length - 1; i += 1) {
    const a = candSeq[i];
    const b = candSeq[i + 1];
    if (a && b && srcPhrases.has(`${a} ${b}`)) {
      return true;
    }
  }
  return false;
}

/**
 * Deterministic movie-identity and source-grounding check (UC22 Step 5 & A2 / CH140-BUG-01).
 * Rejects unrelated-movie summaries while preserving valid Vietnamese paraphrases (even title-less).
 */
function matchesMovieIdentity(
  normalizedCandidate: string,
  movieTitle: string,
  sourceSynopsis: string,
): boolean {
  const normTitle = normalizePromptWhitespace(movieTitle);
  const normSynopsis = normalizePromptWhitespace(sourceSynopsis);
  const lowerTitle = normTitle.toLowerCase();
  const lowerSynopsis = normSynopsis.toLowerCase();
  const lowerCand = normalizedCandidate.toLowerCase();

  // Rule 1a: Explicit wrong-title opener framing (e.g. "Phim B kể về...", "Phim Titanic kể về...").
  // Skip completely when the opener goes straight from "Phim" into a verb ("Phim kể về...",
  // "Phim lấy bối cảnh...") so multi-verb sentences never capture an intermediate clause as title.
  if (!OPENER_VERB_PREFIX_PATTERN.test(normalizedCandidate)) {
    let framedSubject: string | null = null;
    let wasQuoted = false;
    const framingMatch = EXPLICIT_TITLE_FRAMING_PATTERN.exec(normalizedCandidate);
    if (framingMatch) {
      if (framingMatch[2]) {
        framedSubject = normalizePromptWhitespace(framingMatch[2]);
        wasQuoted = true;
      } else if (framingMatch[4]) {
        framedSubject = normalizePromptWhitespace(framingMatch[4]);
      }
    } else {
      const quotedMatch = QUOTED_OPENING_TITLE_PATTERN.exec(normalizedCandidate);
      if (quotedMatch?.[1]) {
        framedSubject = normalizePromptWhitespace(quotedMatch[1]);
        wasQuoted = true;
      }
    }

    if (framedSubject) {
      const subjectTokens = [...framedSubject.matchAll(TOKEN_PATTERN)].map((m) =>
        m[0].toLowerCase(),
      );
      const isAllGeneric =
        subjectTokens.length > 0 && subjectTokens.every((tok) => GENERIC_SUBJECT_WORDS.has(tok));
      // Unquoted subjects must start like a title (uppercase or digit) so descriptive clauses
      // ("Bộ phim có tiết tấu kịch tính kể về...", "Phim điện ảnh Đức kể về...") never false-positive.
      const looksLikeExplicitTitle =
        wasQuoted || STARTS_UPPER_PATTERN.test(framedSubject) || /^\d/.test(framedSubject);

      if (subjectTokens.length > 0 && !isAllGeneric && looksLikeExplicitTitle) {
        const lowerSubject = framedSubject.toLowerCase();
        const titleTokensAll = new Set(
          [...normTitle.matchAll(TOKEN_PATTERN)].map((m) => m[0].toLowerCase()),
        );
        const subjectNonStop = subjectTokens.filter(
          (tok) => !NON_DISTINCTIVE_TOKENS.has(tok) && !GENERIC_SUBJECT_WORDS.has(tok),
        );
        const matchesTitle =
          (lowerSubject.length >= 2 && lowerTitle.includes(lowerSubject)) ||
          (lowerTitle.length >= 2 && lowerSubject.includes(lowerTitle)) ||
          (subjectNonStop.length > 0 && subjectNonStop.some((tok) => titleTokensAll.has(tok))) ||
          (subjectNonStop.length === 0 &&
            subjectTokens.some((tok) => tok !== 'phim' && tok !== 'bộ' && titleTokensAll.has(tok)));
        if (!matchesTitle) {
          return false;
        }
      }
    }
  }

  // Rule 1b: Short code placeholder titles ("Phim C" rejecting mentions of "Phim B").
  const shortCodeTitle = SHORT_CODE_TITLE_PATTERN.exec(normTitle);
  if (shortCodeTitle?.[1]) {
    const expectedCode = shortCodeTitle[1].toLowerCase();
    for (const match of normalizedCandidate.matchAll(MENTIONED_SHORT_CODE_PATTERN)) {
      const mentioned = match[1]?.toLowerCase();
      if (
        mentioned &&
        mentioned !== expectedCode &&
        !IGNORED_FORMAT_OR_RATING_CODES.has(mentioned) &&
        !GENERIC_SUBJECT_WORDS.has(mentioned) &&
        !NON_DISTINCTIVE_TOKENS.has(mentioned)
      ) {
        return false;
      }
    }
  }

  // Rule 1c: Conflicting explicit sequel part ("Phần Một" vs "Phần Hai").
  const titlePartMatches = [...lowerTitle.matchAll(SEQUEL_PART_PATTERN)];
  const titlePartKey = titlePartMatches[0]?.[1]?.toLowerCase();
  const expectedPart = titlePartKey ? SEQUEL_PART_CANONICAL[titlePartKey] : undefined;
  if (expectedPart) {
    for (const match of lowerCand.matchAll(SEQUEL_PART_PATTERN)) {
      const mentionedKey = match[1]?.toLowerCase();
      const mentionedPart = mentionedKey ? SEQUEL_PART_CANONICAL[mentionedKey] : undefined;
      if (mentionedPart && mentionedPart !== expectedPart && !lowerSynopsis.includes(match[0])) {
        return false;
      }
    }
  }

  // Rule 2: Distinctive content-token overlap.
  const combinedSource = `${normTitle} ${normSynopsis}`.trim();
  const srcTokens = extractDistinctiveTokens(combinedSource);
  const titleTokens = extractDistinctiveTokens(normTitle);
  const candTokens = extractDistinctiveTokens(normalizedCandidate);
  const srcRawAll = extractRawTokens(combinedSource, 1);

  if (srcTokens.size === 0) {
    const candRaw = extractRawTokens(normalizedCandidate, 2);
    for (const token of candRaw) {
      if (srcRawAll.has(token)) {
        return true;
      }
    }
    return false;
  }

  const shared = new Set<string>();
  for (const token of candTokens) {
    if (srcTokens.has(token)) {
      shared.add(token);
    }
  }
  const sharedTitle = new Set<string>();
  for (const token of candTokens) {
    if (titleTokens.has(token)) {
      sharedTitle.add(token);
    }
  }

  const titleWords = [...normTitle.matchAll(TOKEN_PATTERN)].map((m) => m[0]);
  const escapedTitle = escapeRegExp(normTitle);
  // For single-word capitalized titles (e.g. "Mai"), require exact capitalization so common
  // lowercase Vietnamese words ("rày đây mai đó", "ngày mai") do not falsely match.
  const fullTitleInCand =
    normTitle.length >= 2 &&
    (titleWords.length === 1 && HAS_UPPER_PATTERN.test(normTitle) && !/\d/.test(normTitle)
      ? new RegExp(`(?<![\\p{L}\\p{N}])${escapedTitle}(?![\\p{L}\\p{N}])`, 'u').test(
          normalizedCandidate,
        )
      : new RegExp(`(?<![\\p{L}\\p{N}])${escapedTitle}(?![\\p{L}\\p{N}])`, 'iu').test(
          normalizedCandidate,
        ));

  // Rule 3: Case-aware proper-noun mismatch (prevents e.g. "Dương" matching lowercase "đại dương").
  const candProper = extractProperTokens(normalizedCandidate, true);
  const srcProper = extractProperTokens(combinedSource, false);
  const matchedProper = new Set<string>();
  const foreignProper = new Set<string>();
  for (const proper of candProper) {
    if (srcProper.has(proper)) {
      matchedProper.add(proper);
    } else if (!srcRawAll.has(proper)) {
      foreignProper.add(proper);
    }
  }

  const denom = Math.max(1, Math.min(srcTokens.size, candTokens.size));
  const ratio = shared.size / denom;
  const strongGroundedWithProper = shared.size >= 3 && ratio >= 0.6 && matchedProper.size >= 1;

  if (
    foreignProper.size >= 2 &&
    foreignProper.size > matchedProper.size &&
    !fullTitleInCand &&
    shared.size < 5 &&
    !strongGroundedWithProper
  ) {
    return false;
  }

  // Rule 4: Adaptive overlap tiers based on distinctive source token count.
  const hasAnchor = sharedTitle.size >= 1 || matchedProper.size >= 1 || fullTitleInCand;

  if (srcTokens.size <= 4) {
    return shared.size >= 1 || fullTitleInCand;
  }

  if (srcTokens.size <= 8) {
    const candPrecision = shared.size / Math.max(1, candTokens.size);
    const foreignAllowedForStrong =
      foreignProper.size <= matchedProper.size || strongGroundedWithProper;
    return (
      (shared.size >= 3 && foreignAllowedForStrong) ||
      (shared.size >= 2 &&
        foreignProper.size === 0 &&
        (candPrecision >= 0.2 ||
          matchedProper.size >= 1 ||
          hasSharedDistinctiveBigram(combinedSource, normalizedCandidate) ||
          (ratio >= 0.25 &&
            hasSharedCompoundWithDistinctive(combinedSource, normalizedCandidate)))) ||
      (shared.size >= 1 && matchedProper.size >= 1 && ratio >= 0.2 && foreignProper.size === 0) ||
      (fullTitleInCand && shared.size >= 1 && foreignAllowedForStrong)
    );
  }

  const foreignBlocked =
    foreignProper.size > matchedProper.size &&
    !fullTitleInCand &&
    shared.size < 5 &&
    !strongGroundedWithProper;
  return (
    (shared.size >= 3 && ratio >= 0.22 && !foreignBlocked) ||
    (shared.size >= 3 && hasAnchor && foreignProper.size <= matchedProper.size) ||
    (shared.size >= 2 && matchedProper.size >= 1 && ratio >= 0.2 && foreignProper.size === 0) ||
    (shared.size >= 2 &&
      sharedTitle.size >= 1 &&
      ratio >= 0.2 &&
      candTokens.size <= 10 &&
      foreignProper.size === 0) ||
    (fullTitleInCand && shared.size >= 2)
  );
}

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

    if (!matchesMovieIdentity(normalized, movieTitle, sourceSynopsis)) {
      return { valid: false, reason: 'MOVIE_MISMATCH' };
    }

    return { valid: true, summary: normalized };
  }
}
