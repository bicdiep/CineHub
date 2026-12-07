import {
  DEFAULT_HISTORY_PAGE_SIZE,
  EFFECTIVE_FROM_PAST_GRACE_MS,
  hasControlChar,
  MAX_DESCRIPTION_LEN,
  MAX_HISTORY_PAGE_SIZE,
  MAX_TICKET_PRICE,
  PricingError,
  SEAT_TYPE_CODES,
} from './pricing.types.js';
import type {
  NormalizedBatchPriceItem,
  NormalizedBatchPriceUpdate,
  NormalizedSinglePriceUpdate,
  PriceHistoryFilter,
  SeatTypeCode,
} from './pricing.types.js';

const MAX_BIGINT = 9223372036854775807n;
const MAX_PAGE_NUMBER = 10_000;

const ISO_WITH_TZ_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|([+-])(\d{2}):?(\d{2}))$/;

const SINGLE_UPDATE_ALLOWED_KEYS = new Set(['seatType', 'price', 'description', 'effectiveFrom']);
const BATCH_UPDATE_ALLOWED_KEYS = new Set(['prices', 'effectiveFrom']);
const BATCH_ITEM_ALLOWED_KEYS = new Set(['seatType', 'price', 'description', 'effectiveFrom']);
const HISTORY_QUERY_ALLOWED_KEYS = new Set(['seatType', 'page', 'size']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function rejectUnknownKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  contextLabel: string,
): void {
  const unknown = Object.keys(obj).filter((k) => !allowed.has(k));
  if (unknown.length > 0) {
    throw new PricingError(
      400,
      'VALIDATION_ERROR',
      `${contextLabel} chứa trường không được hỗ trợ: ${unknown.join(', ')}.`,
      unknown,
    );
  }
}

function parseIsoDateTimeWithTz(raw: string): Date | null {
  const trimmed = raw.trim();
  const match = ISO_WITH_TZ_REGEX.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;
  const tzPart = match[8]!;

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;

  const utcCalendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    utcCalendarCheck.getUTCFullYear() !== year ||
    utcCalendarCheck.getUTCMonth() !== month - 1 ||
    utcCalendarCheck.getUTCDate() !== day
  ) {
    return null;
  }

  let normalized = trimmed;
  if (tzPart !== 'Z' && !tzPart.includes(':')) {
    const sign = match[9]!;
    const offH = match[10]!;
    const offM = match[11]!;
    normalized = `${trimmed.slice(0, trimmed.length - 5)}${sign}${offH}:${offM}`;
  }
  if (tzPart !== 'Z') {
    const offH = Number(match[10]);
    const offM = Number(match[11]);
    if (offH > 23 || offM > 59) return null;
  }

  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function parsePositiveIntStrict(raw: unknown, field: string, min: number, max: number): number {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < min || raw > max) {
      throw new PricingError(
        400,
        'VALIDATION_ERROR',
        `Tham số ${field} phải là số nguyên từ ${min} đến ${max}.`,
        [field],
      );
    }
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new PricingError(
        400,
        'VALIDATION_ERROR',
        `Tham số ${field} phải là số nguyên từ ${min} đến ${max}.`,
        [field],
      );
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
      throw new PricingError(
        400,
        'VALIDATION_ERROR',
        `Tham số ${field} phải là số nguyên từ ${min} đến ${max}.`,
        [field],
      );
    }
    return parsed;
  }
  throw new PricingError(
    400,
    'VALIDATION_ERROR',
    `Tham số ${field} phải là số nguyên từ ${min} đến ${max}.`,
    [field],
  );
}

export class PricingPolicy {
  parseActorId(raw: unknown, field = 'actorId'): string {
    if (typeof raw !== 'string' || !/^[1-9]\d{0,18}$/.test(raw) || BigInt(raw) > MAX_BIGINT) {
      throw new PricingError(401, 'SESSION_INVALID', 'Mã phiên quản trị viên không hợp lệ.', [
        field,
      ]);
    }
    return raw;
  }

  parseSeatType(raw: unknown, field = 'seatType'): SeatTypeCode {
    if (typeof raw !== 'string') {
      throw new PricingError(
        400,
        'INVALID_SEAT_TYPE',
        'Loại vé / loại ghế phải là STANDARD, VIP hoặc COUPLE.',
        [field],
      );
    }
    const normalized = raw.trim().toUpperCase();
    if (!SEAT_TYPE_CODES.includes(normalized as SeatTypeCode)) {
      throw new PricingError(
        400,
        'INVALID_SEAT_TYPE',
        `Loại vé "${raw}" không hợp lệ (chỉ hỗ trợ STANDARD, VIP hoặc COUPLE).`,
        [field],
      );
    }
    return normalized as SeatTypeCode;
  }

  /** UC18 A1: reject empty, null, undefined, boolean, non-numeric, float, negative, or > cap. */
  parsePrice(raw: unknown, field = 'price'): number {
    if (typeof raw === 'number') {
      if (!Number.isSafeInteger(raw) || raw < 0 || raw > MAX_TICKET_PRICE) {
        throw new PricingError(
          400,
          'INVALID_PRICE',
          `Giá vé phải là số nguyên từ 0 đến ${MAX_TICKET_PRICE.toLocaleString('vi-VN')} đ.`,
          [field],
        );
      }
      return raw;
    }

    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed || !/^\d+$/.test(trimmed)) {
        throw new PricingError(
          400,
          'INVALID_PRICE',
          'Giá vé không hợp lệ (không được để trống, âm hoặc chứa ký tự không phải số).',
          [field],
        );
      }
      const parsed = Number(trimmed);
      if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > MAX_TICKET_PRICE) {
        throw new PricingError(
          400,
          'INVALID_PRICE',
          `Giá vé phải là số nguyên từ 0 đến ${MAX_TICKET_PRICE.toLocaleString('vi-VN')} đ.`,
          [field],
        );
      }
      return parsed;
    }

    throw new PricingError(
      400,
      'INVALID_PRICE',
      'Giá vé là bắt buộc và phải là số nguyên không âm hợp lệ.',
      [field],
    );
  }

  parseDescription(raw: unknown, field = 'description'): string | null | undefined {
    if (raw === undefined) return undefined;
    if (raw === null) return null;
    if (typeof raw !== 'string') {
      throw new PricingError(
        400,
        'INVALID_DESCRIPTION',
        'Mô tả loại vé phải là chuỗi ký tự hợp lệ.',
        [field],
      );
    }
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.length > MAX_DESCRIPTION_LEN || hasControlChar(trimmed)) {
      throw new PricingError(
        400,
        'INVALID_DESCRIPTION',
        `Mô tả loại vé tối đa ${MAX_DESCRIPTION_LEN} ký tự và không chứa ký tự điều khiển.`,
        [field],
      );
    }
    return trimmed;
  }

  parseEffectiveFrom(raw: unknown, now: Date = new Date(), field = 'effectiveFrom'): Date | null {
    if (raw === undefined || raw === null) return null;
    if (typeof raw === 'string' && raw.trim() === '') return null;
    if (typeof raw !== 'string') {
      throw new PricingError(
        400,
        'INVALID_EFFECTIVE_DATE',
        'Thời điểm áp dụng phải là chuỗi ngày giờ ISO 8601 có múi giờ (ví dụ +07:00).',
        [field],
      );
    }
    const parsed = parseIsoDateTimeWithTz(raw);
    if (!parsed) {
      throw new PricingError(
        400,
        'INVALID_EFFECTIVE_DATE',
        'Thời điểm áp dụng không đúng định dạng ISO 8601 có múi giờ (ví dụ 2026-11-20T00:00:00+07:00).',
        [field],
      );
    }
    this.assertEffectiveFromNotPast(parsed, now, field);
    return parsed;
  }

  assertEffectiveFromNotPast(effectiveFrom: Date | null, now: Date, field = 'effectiveFrom'): void {
    if (!effectiveFrom) return;
    if (effectiveFrom.getTime() < now.getTime() - EFFECTIVE_FROM_PAST_GRACE_MS) {
      throw new PricingError(
        400,
        'INVALID_EFFECTIVE_DATE',
        'Thời điểm áp dụng giá mới không được nằm trong quá khứ.',
        [field],
      );
    }
  }

  validateSingleUpdate(
    seatTypeRaw: unknown,
    rawBody: unknown,
    now: Date = new Date(),
  ): NormalizedSinglePriceUpdate {
    const seatType = this.parseSeatType(seatTypeRaw, 'seatType');
    if (!isPlainObject(rawBody)) {
      throw new PricingError(400, 'VALIDATION_ERROR', 'Dữ liệu cập nhật giá vé không hợp lệ.');
    }
    rejectUnknownKeys(rawBody, SINGLE_UPDATE_ALLOWED_KEYS, 'Dữ liệu cập nhật giá vé');

    if (rawBody.seatType !== undefined) {
      const bodySeatType = this.parseSeatType(rawBody.seatType, 'seatType');
      if (bodySeatType !== seatType) {
        throw new PricingError(
          400,
          'INVALID_SEAT_TYPE',
          `Loại vé trong nội dung (${bodySeatType}) không khớp với đường dẫn (${seatType}).`,
          ['seatType'],
        );
      }
    }

    const price = this.parsePrice(rawBody.price, 'price');
    const description = this.parseDescription(rawBody.description, 'description');
    const effectiveFrom = this.parseEffectiveFrom(rawBody.effectiveFrom, now, 'effectiveFrom');

    return {
      seatType,
      price,
      description,
      effectiveFrom,
    };
  }

  validateBatchUpdate(rawBody: unknown, now: Date = new Date()): NormalizedBatchPriceUpdate {
    if (!isPlainObject(rawBody)) {
      throw new PricingError(400, 'VALIDATION_ERROR', 'Dữ liệu cập nhật bảng giá vé không hợp lệ.');
    }
    rejectUnknownKeys(rawBody, BATCH_UPDATE_ALLOWED_KEYS, 'Dữ liệu cập nhật bảng giá');

    const sharedEffectiveFrom = this.parseEffectiveFrom(
      rawBody.effectiveFrom,
      now,
      'effectiveFrom',
    );

    if (!Array.isArray(rawBody.prices) || rawBody.prices.length < 1 || rawBody.prices.length > 3) {
      throw new PricingError(
        400,
        'VALIDATION_ERROR',
        'Danh sách prices phải chứa từ 1 đến 3 loại vé phân biệt.',
        ['prices'],
      );
    }

    const seenSeatTypes = new Set<SeatTypeCode>();
    const items: NormalizedBatchPriceItem[] = [];

    for (let idx = 0; idx < rawBody.prices.length; idx += 1) {
      const rawItem = rawBody.prices[idx];
      if (!isPlainObject(rawItem)) {
        throw new PricingError(400, 'VALIDATION_ERROR', `Mục giá vé thứ ${idx + 1} không hợp lệ.`, [
          `prices[${idx}]`,
        ]);
      }
      rejectUnknownKeys(rawItem, BATCH_ITEM_ALLOWED_KEYS, `Mục giá vé thứ ${idx + 1}`);

      const seatType = this.parseSeatType(rawItem.seatType, `prices[${idx}].seatType`);
      if (seenSeatTypes.has(seatType)) {
        throw new PricingError(
          400,
          'VALIDATION_ERROR',
          `Loại vé ${seatType} bị trùng lặp trong cùng yêu cầu cập nhật.`,
          ['prices'],
        );
      }
      seenSeatTypes.add(seatType);

      const price = this.parsePrice(rawItem.price, `prices[${idx}].price`);
      const description = this.parseDescription(rawItem.description, `prices[${idx}].description`);
      const itemEffectiveFrom =
        rawItem.effectiveFrom !== undefined
          ? this.parseEffectiveFrom(rawItem.effectiveFrom, now, `prices[${idx}].effectiveFrom`)
          : sharedEffectiveFrom;

      items.push({
        seatType,
        price,
        description,
        effectiveFrom: itemEffectiveFrom,
      });
    }

    return { items };
  }

  parseHistoryQuery(rawQuery: unknown): PriceHistoryFilter {
    if (rawQuery === undefined || rawQuery === null) {
      return { page: 1, size: DEFAULT_HISTORY_PAGE_SIZE };
    }
    if (!isPlainObject(rawQuery)) {
      throw new PricingError(400, 'VALIDATION_ERROR', 'Tham số truy vấn lịch sử giá không hợp lệ.');
    }
    rejectUnknownKeys(rawQuery, HISTORY_QUERY_ALLOWED_KEYS, 'Tham số truy vấn lịch sử giá');

    let seatType: SeatTypeCode | undefined;
    if (rawQuery.seatType !== undefined && rawQuery.seatType !== '') {
      seatType = this.parseSeatType(rawQuery.seatType, 'seatType');
    }

    const page =
      rawQuery.page !== undefined && rawQuery.page !== ''
        ? parsePositiveIntStrict(rawQuery.page, 'page', 1, MAX_PAGE_NUMBER)
        : 1;
    const size =
      rawQuery.size !== undefined && rawQuery.size !== ''
        ? parsePositiveIntStrict(rawQuery.size, 'size', 1, MAX_HISTORY_PAGE_SIZE)
        : DEFAULT_HISTORY_PAGE_SIZE;

    return {
      ...(seatType ? { seatType } : {}),
      page,
      size,
    };
  }
}
