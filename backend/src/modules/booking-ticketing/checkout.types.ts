import { z } from 'zod';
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
}
