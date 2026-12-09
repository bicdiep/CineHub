import { z } from 'zod';
import type { CancellationBlock, RefundStatus } from './booking-cancellation.js';
import type { BookingDisplayStatus } from './booking-status.js';
import { databaseId, requestKey } from './seat-hold.types.js';

/** UC08 step 4: the customer only picks a method; no card data is ever collected (simulated). */
export const PAYMENT_METHODS = ['MOMO', 'ZALOPAY_VNPAY_QR', 'SIMULATED_ATM'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const payInput = z
  .object({
    holdId: databaseId,
    method: z.enum(PAYMENT_METHODS),
    idempotencyKey: requestKey,
    /** Demo hook for UC08 A1. Ignored unless the service was built with allowSimulate. */
    simulate: z.enum(['SUCCESS', 'FAILURE']).optional(),
  })
  .strict();

export const cancelPaymentInput = z
  .object({ holdId: databaseId, idempotencyKey: requestKey })
  .strict();

/** UC10: only the idempotency key; the booking comes from the URL and the customer from the session. */
export const cancelBookingInput = z.object({ idempotencyKey: requestKey }).strict();

export type PaymentResult = 'SUCCESS' | 'FAILURE' | 'CANCELLED';

export interface CheckoutView {
  result: PaymentResult;
  holdId: string;
  paymentId: string;
  totalAmount: string;
  /** Present only when result is SUCCESS. */
  bookingId?: string;
  bookingCode?: string;
}

export interface PaymentSummaryItem {
  seatId: string;
  seatLabel: string;
  seatType: string;
  unitPrice: string;
}
export interface PaymentSummary {
  holdId: string;
  showtimeId: string;
  expiresAt: string;
  serverTime: string;
  movieTitle: string;
  roomName: string;
  screenType: string;
  startTime: string;
  items: PaymentSummaryItem[];
  totalAmount: string;
}

export interface TicketView {
  ticketId: string;
  seatLabel: string;
  seatType: string;
  unitPrice: string;
  qrCode: string;
  status: string;
}
export interface RefundView {
  /** VND, decimal string. */
  amount: string;
  status: RefundStatus;
}

/**
 * UC10 steps 2-3 as the booking details need them: can the booking be cancelled now, until when,
 * and what would be refunded. Computed with the database clock; POST /bookings/:id/cancel checks
 * it again inside its transaction, so this is only a hint for the screen.
 */
export interface CancellationInfo {
  allowed: boolean;
  /** Why not (UC10 A1/A2); null when allowed. */
  blockedBy: CancellationBlock | null;
  /** `cancel_before_hours` of system_settings (2 by default). */
  cutoffHours: number;
  /** Last moment to cancel (ISO), also when it has passed. */
  cutoffAt: string;
  /** What a cancellation would refund now; null when it is not allowed. */
  refundAmount: string | null;
}

/** Response of POST /bookings/:bookingId/cancel (UC10 step 6). */
export interface CancelBookingView {
  bookingId: string;
  bookingCode: string;
  status: 'CANCELLED';
  displayStatus: 'CANCELLED';
  cancelledAt: string;
  /** Tickets set to CANCELLED = seats freed (SOLD -> AVAILABLE). */
  ticketsCancelled: number;
  refund: RefundView;
}

/** One row of the customer's booking history (UC09 step 3); details come from BookingView. */
export interface BookingListItem {
  bookingId: string;
  bookingCode: string;
  /** Stored status: VALID or CANCELLED. */
  status: string;
  /** What the history shows: VALID, PAST (showtime ended) or CANCELLED. */
  displayStatus: BookingDisplayStatus;
  totalAmount: string;
  createdAt: string;
  movieTitle: string;
  roomName: string;
  screenType: string;
  startTime: string;
  ticketCount: number;
  /** Seat labels, in seating-chart order (for example ["A1", "A2"]). */
  seats: string[];
}

export interface BookingView {
  bookingId: string;
  bookingCode: string;
  /** Stored status: VALID or CANCELLED. */
  status: string;
  /** What the history shows: VALID, PAST (showtime ended) or CANCELLED. */
  displayStatus: BookingDisplayStatus;
  totalAmount: string;
  createdAt: string;
  /** Set only for a cancelled booking (UC10). */
  cancelledAt: string | null;
  movieTitle: string;
  roomName: string;
  screenType: string;
  startTime: string;
  tickets: TicketView[];
  /** UC10: whether "Cancel Booking" is possible now. */
  cancellation: CancellationInfo;
  /** The refund recorded when the booking was cancelled; null while it is not cancelled. */
  refund: RefundView | null;
}
