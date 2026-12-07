import { ApiError, apiRequest } from '../../shared/api/http.js';

export const SEAT_TYPES = ['STANDARD', 'VIP', 'COUPLE'] as const;
export type SeatTypeCode = (typeof SEAT_TYPES)[number];

export const MAX_TICKET_PRICE = 100_000_000;
export const MAX_DESCRIPTION_LEN = 500;
export const HISTORY_PAGE_SIZE = 20;

export type PriceEntryStatus = 'ACTIVE' | 'SCHEDULED' | 'SUPERSEDED';

export interface TicketPriceItem {
  seatTypeId: string;
  seatType: SeatTypeCode;
  name: string;
  description: string | null;
  price: string | null;
  effectiveFrom: string | null;
  updatedAt: string | null;
  updatedByName: string | null;
}

export interface ScheduledPriceEntry {
  id: string;
  seatTypeId: string;
  seatType: SeatTypeCode;
  name: string;
  price: string;
  effectiveFrom: string;
  createdAt: string;
  createdByName: string;
}

export interface PriceHistoryEntry {
  id: string;
  seatTypeId: string;
  seatType: SeatTypeCode;
  name: string;
  price: string;
  effectiveFrom: string;
  createdAt: string;
  createdByName: string;
  status: PriceEntryStatus;
}

export interface PricingOverview {
  serverTime: string;
  ticketTypes: TicketPriceItem[];
  upcomingPrices: ScheduledPriceEntry[];
}

export interface Page<T> {
  items: T[];
  page: number;
  size: number;
  totalItems: number;
}

export const TICKET_TYPE_LABELS: Record<SeatTypeCode, string> = {
  STANDARD: 'Ghế Thường',
  VIP: 'Ghế VIP',
  COUPLE: 'Ghế Đôi',
};

export const TICKET_TYPE_ICONS: Record<SeatTypeCode, string> = {
  STANDARD: '■',
  VIP: '★',
  COUPLE: '♥',
};

export const PRICE_STATUS_DISPLAY: Record<
  PriceEntryStatus,
  { icon: string; label: string; className: string }
> = {
  ACTIVE: { icon: '✓', label: 'Đang áp dụng', className: 'is-active' },
  SCHEDULED: { icon: '◷', label: 'Đã lên lịch', className: 'is-scheduled' },
  SUPERSEDED: { icon: '•', label: 'Đã thay thế', className: 'is-superseded' },
};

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
}): PriceDraftValidationResult {
  let priceError: string | undefined;
  let descriptionError: string | undefined;
  let effectiveFromError: string | undefined;
  let parsedPrice: number | undefined;
  let parsedEffectiveIso: string | null = null;

  const trimmedPrice = input.priceInput.trim();
  if (!trimmedPrice) {
    priceError = 'Vui lòng nhập giá vé (không được để trống).';
  } else if (!/^\d+$/.test(trimmedPrice)) {
    priceError = 'Giá vé phải là số nguyên không âm (chỉ nhập chữ số, không dùng số âm hay ký tự).';
  } else {
    const numeric = Number(trimmedPrice);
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
    if (!iso) {
      effectiveFromError = 'Vui lòng chọn ngày và giờ áp dụng hợp lệ.';
    } else if (new Date(iso).getTime() < Date.now() - 60_000) {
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

export async function getAdminPricing(): Promise<PricingOverview> {
  const res = await apiRequest<{ data: PricingOverview }>('/admin/pricing');
  return res.data;
}

export async function listAdminPriceHistory(
  query: {
    seatType?: SeatTypeCode | 'ALL';
    page?: number;
    size?: number;
  } = {},
): Promise<Page<PriceHistoryEntry>> {
  const params = new URLSearchParams();
  if (query.seatType && query.seatType !== 'ALL') params.set('seatType', query.seatType);
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.size !== undefined) params.set('size', String(query.size));
  const qs = params.toString();
  return apiRequest<Page<PriceHistoryEntry>>(`/admin/pricing/history${qs ? `?${qs}` : ''}`);
}

export async function updateAdminSeatTypePrice(
  seatType: SeatTypeCode,
  payload: {
    price: number;
    description?: string | null;
    effectiveFrom?: string | null;
  },
): Promise<TicketPriceItem> {
  const res = await apiRequest<{ data: TicketPriceItem }>(
    `/admin/pricing/${encodeURIComponent(seatType)}`,
    {
      method: 'PUT',
      body: payload,
    },
  );
  return res.data;
}

export async function updateAdminPricingBatch(payload: {
  prices: Array<{
    seatType: SeatTypeCode;
    price: number;
    description?: string | null;
  }>;
  effectiveFrom?: string | null;
}): Promise<PricingOverview> {
  const res = await apiRequest<{ data: PricingOverview }>('/admin/pricing', {
    method: 'PUT',
    body: payload,
  });
  return res.data;
}

const ERROR_MESSAGES: Record<string, string> = {
  INVALID_PRICE: 'Giá vé không hợp lệ. Vui lòng nhập số nguyên từ 0 đến 100.000.000 đ.',
  INVALID_EFFECTIVE_DATE: 'Thời điểm áp dụng giá mới không hợp lệ hoặc nằm trong quá khứ.',
  INVALID_DESCRIPTION: 'Mô tả loại vé tối đa 500 ký tự hợp lệ.',
  INVALID_SEAT_TYPE: 'Loại vé không hợp lệ.',
  PRICE_EFFECTIVE_CONFLICT:
    'Đã tồn tại mức giá cho loại vé này tại đúng thời điểm áp dụng đã chọn. Vui lòng chọn thời điểm khác.',
  SEAT_TYPE_NOT_FOUND: 'Không tìm thấy loại vé trong hệ thống.',
  VALIDATION_ERROR: 'Dữ liệu cấu hình giá vé chưa hợp lệ. Vui lòng kiểm tra lại.',
  NETWORK_ERROR: 'Không thể kết nối máy chủ. Vui lòng kiểm tra mạng và thử lại.',
};

export interface ParsedPricingAdminError {
  isSessionExpired: boolean;
  code: string;
  message: string;
  fields: string[];
}

export function parsePricingAdminError(err: unknown): ParsedPricingAdminError {
  if (err instanceof ApiError) {
    if (
      err.status === 401 ||
      err.code === 'UNAUTHENTICATED' ||
      err.code === 'SESSION_INVALID' ||
      err.code === 'CSRF_INVALID'
    ) {
      return {
        isSessionExpired: true,
        code: err.code,
        message: 'Phiên làm việc Quản trị viên đã hết hạn. Vui lòng đăng nhập lại.',
        fields: err.fields,
      };
    }
    if (err.status === 403 || err.code === 'FORBIDDEN') {
      return {
        isSessionExpired: false,
        code: err.code,
        message: 'Tài khoản hiện tại không có quyền Quản trị viên (ADMIN).',
        fields: err.fields,
      };
    }
    const serverMsg =
      typeof err.details.message === 'string' && err.details.message.trim()
        ? err.details.message.trim()
        : undefined;
    return {
      isSessionExpired: false,
      code: err.code,
      message: ERROR_MESSAGES[err.code] ?? serverMsg ?? 'Đã xảy ra lỗi khi lưu giá vé.',
      fields: err.fields,
    };
  }
  return {
    isSessionExpired: false,
    code: 'UNKNOWN',
    message: 'Đã xảy ra lỗi không xác định. Vui lòng thử lại.',
    fields: [],
  };
}
