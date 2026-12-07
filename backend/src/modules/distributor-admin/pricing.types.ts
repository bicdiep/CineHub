import { CINEMA_TIME_ZONE } from '../movie-catalog/catalog.types.js';

export const SEAT_TYPE_CODES = ['STANDARD', 'VIP', 'COUPLE'] as const;
export type SeatTypeCode = (typeof SEAT_TYPE_CODES)[number];

export const MAX_TICKET_PRICE = 100_000_000;
export const MAX_DESCRIPTION_LEN = 500;
export const DEFAULT_HISTORY_PAGE_SIZE = 20;
export const MAX_HISTORY_PAGE_SIZE = 100;
export const EFFECTIVE_FROM_PAST_GRACE_MS = 60_000;
export const DEFAULT_SYSTEM_EDITOR_NAME = 'Hệ thống';

export type PriceEntryStatus = 'ACTIVE' | 'SCHEDULED' | 'SUPERSEDED';

export interface PageRequest {
  page: number;
  size: number;
}

export interface Page<T> {
  items: T[];
  page: number;
  size: number;
  totalItems: number;
}

export interface AdminActor {
  userId: string;
}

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

export interface SeatTypePriceInfo {
  seatTypeId: string;
  seatType: SeatTypeCode;
  name: string;
  description: string | null;
  price: string | null;
}

export interface NormalizedSinglePriceUpdate {
  seatType: SeatTypeCode;
  price: number;
  description?: string | null;
  effectiveFrom: Date | null;
}

export interface NormalizedBatchPriceItem {
  seatType: SeatTypeCode;
  price: number;
  description?: string | null;
  effectiveFrom: Date | null;
}

export interface NormalizedBatchPriceUpdate {
  items: NormalizedBatchPriceItem[];
}

export interface PriceHistoryFilter extends PageRequest {
  seatType?: SeatTypeCode;
}

export type PricingErrorCode =
  | 'INVALID_SEAT_TYPE'
  | 'INVALID_PRICE'
  | 'INVALID_DESCRIPTION'
  | 'INVALID_EFFECTIVE_DATE'
  | 'VALIDATION_ERROR'
  | 'SEAT_TYPE_NOT_FOUND'
  | 'SEAT_TYPES_UNINITIALIZED'
  | 'PRICE_EFFECTIVE_CONFLICT'
  | 'SESSION_INVALID'
  | 'FORBIDDEN';

export class PricingError extends Error {
  constructor(
    readonly status: number,
    readonly code: PricingErrorCode,
    message: string,
    readonly fields: string[] = [],
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'PricingError';
  }
}

const VIETNAM_ISO_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: CINEMA_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * Formats an instant as ISO 8601 in Asia/Ho_Chi_Minh (+07:00) using hourCycle 'h23'
 * so midnight is always `T00:00:00+07:00` regardless of host TZ (e.g. TZ=UTC).
 */
export function formatVietnamIso(date: Date): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new PricingError(500, 'VALIDATION_ERROR', 'Giá trị thời gian không hợp lệ.');
  }
  const parts = VIETNAM_ISO_FORMATTER.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}+07:00`;
}

export function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}
