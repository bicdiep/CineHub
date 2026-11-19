import { z } from 'zod';

// PostgreSQL BIGINT identifiers and amounts cross JSON boundaries as decimal strings.
export const databaseId = z
  .string()
  .regex(/^[1-9]\d{0,18}$/, { message: 'Database ID must be a positive integer decimal string' })
  .refine(
    (v) => {
      if (!/^[1-9]\d{0,18}$/.test(v)) return false;
      try {
        return BigInt(v) <= 9223372036854775807n;
      } catch {
        return false;
      }
    },
    { message: 'Database ID exceeds maximum allowed 64-bit signed integer' },
  );
export const requestKey = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[\x21-\x7e]+$/);
export const createHoldInput = z
  .object({
    showtimeId: databaseId,
    seatIds: z
      .array(databaseId)
      .min(1)
      .max(8)
      .refine((ids) => new Set(ids).size === ids.length),
    idempotencyKey: requestKey,
  })
  .strict();
export const releaseHoldInput = z
  .object({ holdId: databaseId, idempotencyKey: requestKey })
  .strict();

/** Constructed by verified Accounts middleware, never from a request body/header user ID. */
export interface CustomerSession {
  userId: string;
  jti: string;
}
export interface HoldItem {
  seatId: string;
  seatTypeId: string;
  seatType: string;
  unitPrice: string;
  rowCode?: string;
  row_code?: string;
  seatNumber?: number;
  seat_number?: number;
  label?: string;
}
export interface HoldView {
  holdId: string;
  showtimeId: string;
  expiresAt: string;
  serverTime?: string;
  remainingSeconds?: number;
  items: HoldItem[];
  totalAmount: string;
}
export interface ReleaseView {
  holdId: string;
  releasedSeatIds: string[];
  status: 'RELEASED' | 'EXPIRED' | string;
  serverTime?: string;
}
export interface HoldStatusView {
  holdId: string;
  showtimeId: string;
  status: 'ACTIVE' | 'EXPIRED' | 'RELEASED' | 'CONVERTED' | string;
  expiresAt: string;
  serverTime: string;
  remainingSeconds: number;
  items: HoldItem[];
  totalAmount: string;
}
export interface CheckoutHoldView {
  holdId: string;
  showtimeId: string;
  userId: string;
  expiresAt: string;
  remainingSeconds: number;
  items: HoldItem[];
  totalAmount: string;
}
export interface SeatMapSeat {
  seatId: string;
  seatType: string;
  state: string;
  heldByMe: boolean;
  unitPrice: string | null;
  /** Layout for the seating chart (UC07 step 2): label is `${rowLabel}${seatNumber}`. */
  rowLabel: string;
  /** Aliases of rowLabel / seatNumber kept for the SCRUM-87 contract. */
  rowCode: string;
  row_code: string;
  seatNumber: number;
  seat_number: number;
  label: string;
  gridRow: number;
  gridCol: number;
  /** 2 for a couple seat (one seat unit, one ticket, two grid columns). */
  colSpan: number;
}
/** Header of the seat selection page: what is being booked (UC07 step 2, UC08 step 3). */
export interface SeatMapShowtime {
  movieId: string | null;
  movieTitle: string | null;
  roomName: string;
  screenType: string;
  startTime: string;
  /** Cinema local day (YYYY-MM-DD) and time (HH:mm), as in the catalog showtimes API. */
  date: string;
  time: string;
  gridRows: number;
  gridCols: number;
}
export interface SeatMapRoom {
  id: string;
  name: string;
  screenType: string;
  gridRows: number;
  gridCols: number;
}
export interface SeatMapView {
  showtimeId: string;
  serverTime: string;
  bookable: boolean;
  showtime: SeatMapShowtime;
  room: SeatMapRoom;
  seats: SeatMapSeat[];
}
export type HoldErrorCode =
  | 'SESSION_INVALID'
  | 'CUSTOMER_REQUIRED'
  | 'FORBIDDEN'
  | 'CSRF_INVALID'
  | 'ORIGIN_NOT_ALLOWED'
  | 'SHOWTIME_NOT_FOUND'
  | 'SHOWTIME_UNAVAILABLE'
  | 'INVALID_INPUT'
  | 'INVALID_SEATS'
  | 'SEAT_CONFLICT'
  | 'HOLD_NOT_FOUND'
  | 'HOLD_EXPIRED'
  | 'SEAT_INVENTORY_MISMATCH'
  | 'HOLD_NOT_ACTIVE'
  | 'SEAT_CONVERSION_FAILED'
  | 'PRICE_UNAVAILABLE'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'REQUEST_PENDING';

export interface BusinessConflict {
  code: string;
  message?: string;
  unavailableSeatIds?: string[];
}
export interface HoldResult<T> {
  status: number;
  data: T | BusinessConflict;
  serverTime: string;
  replayed: boolean;
}
export class SeatHoldError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}
