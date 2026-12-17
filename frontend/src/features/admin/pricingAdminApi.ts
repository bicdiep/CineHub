import { ApiError, apiRequest } from '../../shared/api/http.js';
import type { SeatTypeCode } from './pricingValidation.js';

export {
  applyPriceQuickDelta,
  datetimeLocalToVietnamIso,
  formatPriceInputDisplay,
  formatVietnamDateTime,
  hasControlChar,
  MAX_DESCRIPTION_LEN,
  MAX_TICKET_PRICE,
  normalizePriceInputForValidation,
  parseValidPriceInput,
  SEAT_TYPES,
  toVietnamDateTimeLocalInput,
  validateBatchPriceDrafts,
  validatePriceDraft,
} from './pricingValidation.js';
export type {
  BatchPriceRowDraftInput,
  BatchPriceValidationResult,
  PriceDraftValidationResult,
  SeatTypeCode,
} from './pricingValidation.js';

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
