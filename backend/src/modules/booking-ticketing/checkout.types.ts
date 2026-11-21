import { z } from 'zod';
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
/** One row of the customer's booking history (UC09 / F4.1); details come from BookingView. */
export interface BookingListItem {
  bookingId: string;
  bookingCode: string;
  status: string;
  totalAmount: string;
  createdAt: string;
  movieTitle: string;
  roomName: string;
  screenType: string;
  startTime: string;
  ticketCount: number;
}

export interface BookingView {
  bookingId: string;
  bookingCode: string;
  status: string;
  totalAmount: string;
  createdAt: string;
  movieTitle: string;
  roomName: string;
  screenType: string;
  startTime: string;
  tickets: TicketView[];
}
