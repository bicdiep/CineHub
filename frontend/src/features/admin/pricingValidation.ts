export const SEAT_TYPES = ['STANDARD', 'VIP', 'COUPLE'] as const;
export type SeatTypeCode = (typeof SEAT_TYPES)[number];

export const MAX_TICKET_PRICE = 100_000_000;
export const MAX_DESCRIPTION_LEN = 500;

const PLAIN_NON_NEGATIVE_INT_RE = /^\d+$/;
const VN_GROUPED_INT_RE = /^[1-9]\d{0,2}(\.\d{3})+$/;

const VIETNAM_DATETIME_FORMATTER = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** NFR10 / design_rules.md §7: DD/MM/YYYY HH:mm strictly in Asia/Ho_Chi_Minh. */
export function formatVietnamDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const parts = VIETNAM_DATETIME_FORMATTER.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`;
}

/** Default value for `<input type="datetime-local">` in Asia/Ho_Chi_Minh (+07:00). */
export function toVietnamDateTimeLocalInput(
  date: Date = new Date(Date.now() + 60 * 60_000),
): string {
  const parts = VIETNAM_DATETIME_FORMATTER.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

export function datetimeLocalToVietnamIso(localValue: string): string | null {
  const trimmed = localValue.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const iso = `${trimmed}:00+07:00`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  // Reject JS calendar rollovers (e.g. 2026-02-30 rolling into March) in any browser TZ.
  const parts = VIETNAM_DATETIME_FORMATTER.formatToParts(parsed);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  if (
    get('year') !== match[1] ||
    get('month') !== match[2] ||
    get('day') !== match[3] ||
    get('hour') !== match[4] ||
    get('minute') !== match[5]
  ) {
    return null;
  }
  return iso;
}

export function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

/**
 * Normalizes a ticket price draft before validation:
 * - Preserves plain non-negative digit strings (`"0"`, `"000"`, `"95000"`).
 * - Strips Vietnamese thousands grouping dots ONLY for valid grouped integers (`"95.000"`, `"1.200.000"`).
 * - Leaves invalid text (`"-1"`, `"-0"`, `"100.5"`, `"1.23"`, `"0.000"`, `"abc"`) untouched so validation rejects it.
 */
export function normalizePriceInputForValidation(raw: string): string {
  const trimmed = raw.trim();
  if (PLAIN_NON_NEGATIVE_INT_RE.test(trimmed)) return trimmed;
  if (VN_GROUPED_INT_RE.test(trimmed)) return trimmed.replace(/\./g, '');
  return trimmed;
}

/** Parses a valid ticket price draft (`0..MAX_TICKET_PRICE`) or returns `null` if invalid. */
export function parseValidPriceInput(raw: string): number | null {
  const normalized = normalizePriceInputForValidation(raw);
  if (!normalized || !PLAIN_NON_NEGATIVE_INT_RE.test(normalized)) return null;
  const numeric = Number(normalized);
  if (!Number.isSafeInteger(numeric) || numeric < 0 || numeric > MAX_TICKET_PRICE) return null;
  return numeric;
}

/**
 * Formats a valid ticket price with Vietnamese thousands grouping dots (`95000` -> `"95.000"`, `"0"` -> `"0"`).
 * Leaves any invalid or out-of-range raw text untouched so user errors are never silently rewritten.
 */
export function formatPriceInputDisplay(raw: string): string {
  const parsed = parseValidPriceInput(raw);
  if (parsed === null) return raw;
  return String(parsed).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Applies a quick-adjust delta while keeping the result clamped within `[0, MAX_TICKET_PRICE]`. */
export function applyPriceQuickDelta(
  currentInput: string,
  fallbackPriceRaw: string | null | undefined,
  delta: number,
): string {
  const parsedCurrent = parseValidPriceInput(currentInput);
  const fallbackBase =
    fallbackPriceRaw !== null && fallbackPriceRaw !== undefined
      ? (parseValidPriceInput(fallbackPriceRaw) ?? 0)
      : 0;
  const base = parsedCurrent ?? fallbackBase;
  const next = Math.min(MAX_TICKET_PRICE, Math.max(0, base + delta));
  return formatPriceInputDisplay(String(next));
}

export interface PriceDraftValidationResult {
  valid: boolean;
  priceError?: string;
  descriptionError?: string;
  effectiveFromError?: string;
  parsedPrice?: number;
  parsedDescription?: string | null;
  parsedEffectiveIso?: string | null;
}

export function validatePriceDraft(input: {
  priceInput: string;
  descriptionInput: string;
  effectiveMode: 'IMMEDIATE' | 'SCHEDULED';
  effectiveLocal: string;
  nowMs?: number;
}): PriceDraftValidationResult {
  let priceError: string | undefined;
  let descriptionError: string | undefined;
  let effectiveFromError: string | undefined;
  let parsedPrice: number | undefined;
  let parsedEffectiveIso: string | null = null;

  const normalizedPrice = normalizePriceInputForValidation(input.priceInput);
  if (!normalizedPrice) {
    priceError = 'Vui lòng nhập giá vé (không được để trống).';
  } else if (!PLAIN_NON_NEGATIVE_INT_RE.test(normalizedPrice)) {
    priceError = 'Giá vé phải là số nguyên không âm (chỉ nhập chữ số, không dùng số âm hay ký tự).';
  } else {
    const numeric = Number(normalizedPrice);
    if (!Number.isSafeInteger(numeric) || numeric < 0 || numeric > MAX_TICKET_PRICE) {
      priceError = 'Giá vé phải từ 0 đến 100.000.000 đ.';
    } else {
      parsedPrice = numeric;
    }
  }

  const trimmedDesc = input.descriptionInput.trim();
  if (trimmedDesc.length > MAX_DESCRIPTION_LEN || hasControlChar(trimmedDesc)) {
    descriptionError = `Mô tả loại vé tối đa ${MAX_DESCRIPTION_LEN} ký tự hợp lệ.`;
  }

  if (input.effectiveMode === 'SCHEDULED') {
    const iso = datetimeLocalToVietnamIso(input.effectiveLocal);
    const nowMs = input.nowMs ?? Date.now();
    if (!iso) {
      effectiveFromError = 'Vui lòng chọn ngày và giờ áp dụng hợp lệ.';
    } else if (new Date(iso).getTime() < nowMs - 60_000) {
      effectiveFromError = 'Thời điểm áp dụng giá mới không được nằm trong quá khứ.';
    } else {
      parsedEffectiveIso = iso;
    }
  }

  return {
    valid: !priceError && !descriptionError && !effectiveFromError,
    priceError,
    descriptionError,
    effectiveFromError,
    parsedPrice,
    parsedDescription: trimmedDesc ? trimmedDesc : null,
    parsedEffectiveIso,
  };
}

export interface BatchPriceRowDraftInput {
  seatType: SeatTypeCode;
  priceInput: string;
  descriptionInput: string;
}

export interface BatchPriceValidationResult {
  valid: boolean;
  rowErrors: Partial<Record<SeatTypeCode, { price?: string; description?: string }>>;
  effectiveFromError?: string;
  payloadPrices: Array<{
    seatType: SeatTypeCode;
    price: number;
    description?: string | null;
  }>;
  effectiveFromIso: string | null;
}

export function validateBatchPriceDrafts(input: {
  drafts: BatchPriceRowDraftInput[];
  effectiveMode: 'IMMEDIATE' | 'SCHEDULED';
  effectiveLocal: string;
  nowMs?: number;
}): BatchPriceValidationResult {
  const rowErrors: Partial<Record<SeatTypeCode, { price?: string; description?: string }>> = {};
  const payloadPrices: Array<{
    seatType: SeatTypeCode;
    price: number;
    description?: string | null;
  }> = [];
  let hasError = false;

  for (const draft of input.drafts) {
    const res = validatePriceDraft({
      priceInput: draft.priceInput,
      descriptionInput: draft.descriptionInput,
      effectiveMode: 'IMMEDIATE',
      effectiveLocal: '',
      nowMs: input.nowMs,
    });
    if (res.priceError || res.descriptionError) {
      hasError = true;
      rowErrors[draft.seatType] = {
        price: res.priceError,
        description: res.descriptionError,
      };
    } else {
      payloadPrices.push({
        seatType: draft.seatType,
        price: res.parsedPrice!,
        description: res.parsedDescription,
      });
    }
  }

  let effectiveFromError: string | undefined;
  let effectiveFromIso: string | null = null;
  if (input.effectiveMode === 'SCHEDULED') {
    const iso = datetimeLocalToVietnamIso(input.effectiveLocal);
    const nowMs = input.nowMs ?? Date.now();
    if (!iso) {
      effectiveFromError = 'Vui lòng chọn ngày và giờ áp dụng hợp lệ.';
      hasError = true;
    } else if (new Date(iso).getTime() < nowMs - 60_000) {
      effectiveFromError = 'Thời điểm áp dụng giá mới không được nằm trong quá khứ.';
      hasError = true;
    } else {
      effectiveFromIso = iso;
    }
  }

  return {
    valid: !hasError,
    rowErrors,
    effectiveFromError,
    payloadPrices: hasError ? [] : payloadPrices,
    effectiveFromIso,
  };
}
