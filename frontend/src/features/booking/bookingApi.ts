import { apiRequest } from '../../shared/api/http.js';

export type PaymentMethod = 'MOMO' | 'ZALOPAY_VNPAY_QR' | 'SIMULATED_ATM';
export type PaymentResult = 'SUCCESS' | 'FAILURE' | 'CANCELLED';

export interface PaymentSummary {
  holdId: string;
  showtimeId: string;
  expiresAt: string;
  serverTime: string;
  movieTitle: string;
  roomName: string;
  screenType: string;
  startTime: string;
  items: { seatId: string; seatLabel: string; seatType: string; unitPrice: string }[];
  totalAmount: string;
}
export interface CheckoutResponse {
  result: PaymentResult;
  holdId: string;
  paymentId: string;
  totalAmount: string;
  bookingId?: string;
  bookingCode?: string;
}
export interface Ticket {
  ticketId: string;
  seatLabel: string;
  seatType: string;
  unitPrice: string;
  qrCode: string;
  status: string;
}
/** UC09 step 3: VALID, PAST (the showtime has ended) or CANCELLED. */
export type BookingDisplayStatus = 'VALID' | 'PAST' | 'CANCELLED';

export type RefundStatus = 'PENDING' | 'COMPLETED';
export interface Refund {
  /** VND, decimal string. */
  amount: string;
  status: RefundStatus;
}
/** UC10 A2 (ALREADY_CANCELLED, SHOWTIME_PASSED) and A1 (WITHIN_CUTOFF). */
export type CancellationBlock = 'ALREADY_CANCELLED' | 'SHOWTIME_PASSED' | 'WITHIN_CUTOFF';
/** UC10 steps 2-3: can this booking be cancelled now, until when, and for how much. */
export interface CancellationInfo {
  allowed: boolean;
  blockedBy: CancellationBlock | null;
  /** The cancel_before_hours setting, 2 by default. */
  cutoffHours: number;
  /** Last moment to cancel (ISO). */
  cutoffAt: string;
  /** What a cancellation would refund now; null when it is not allowed. */
  refundAmount: string | null;
}

export interface Booking {
  bookingId: string;
  bookingCode: string;
  /** Stored status: VALID or CANCELLED. */
  status: string;
  displayStatus: BookingDisplayStatus;
  totalAmount: string;
  createdAt: string;
  /** Set only for a cancelled booking (UC10). */
  cancelledAt: string | null;
  movieTitle: string;
  roomName: string;
  screenType: string;
  startTime: string;
  tickets: Ticket[];
  /** UC10: whether "Hủy đơn vé" is possible now (the server checks again when it is confirmed). */
  cancellation: CancellationInfo;
  /** The refund recorded when the booking was cancelled; null otherwise. */
  refund: Refund | null;
}

/** Where "chọn lại ghế" leads. Change in this one place to match the seat-selection route. */
export const seatSelectionPath = (showtimeId: string) => `/showtimes/${showtimeId}/seats`;

export const getPaymentSummary = (holdId: string) =>
  apiRequest<PaymentSummary>(`/holds/${holdId}/payment-summary`);

/** `simulate` is a demo hook (UC08 A1); the server ignores it in production. */
export const pay = (body: {
  holdId: string;
  method: PaymentMethod;
  idempotencyKey: string;
  simulate?: 'SUCCESS' | 'FAILURE';
}) => apiRequest<CheckoutResponse>('/payments', { method: 'POST', body });

export const cancelPayment = (body: { holdId: string; idempotencyKey: string }) =>
  apiRequest<CheckoutResponse>('/payments/cancel', { method: 'POST', body });

export interface BookingListItem {
  bookingId: string;
  bookingCode: string;
  status: string;
  displayStatus: BookingDisplayStatus;
  totalAmount: string;
  createdAt: string;
  movieTitle: string;
  roomName: string;
  screenType: string;
  startTime: string;
  ticketCount: number;
  /** Seat labels in seating-chart order, for example ["A1", "A2"]. */
  seats: string[];
}

/** UC09 step 2: the signed-in customer's own bookings, newest first. */
export const getMyBookings = () =>
  apiRequest<{ bookings: BookingListItem[] }>('/bookings/me').then((r) => r.bookings);

export const getBooking = (bookingId: string) => apiRequest<Booking>(`/bookings/${bookingId}`);

export interface CancelBookingResult {
  bookingId: string;
  bookingCode: string;
  status: 'CANCELLED';
  displayStatus: 'CANCELLED';
  cancelledAt: string;
  /** Tickets cancelled = seats freed. */
  ticketsCancelled: number;
  refund: Refund;
  replayed: boolean;
}

/**
 * UC10 step 5: cancels the WHOLE booking. `idempotencyKey` must stay the same for a retry of the
 * same confirmation, so a lost answer never cancels or refunds twice.
 */
export const cancelBooking = (bookingId: string, idempotencyKey: string) =>
  apiRequest<CancelBookingResult>(`/bookings/${bookingId}/cancel`, {
    method: 'POST',
    body: { idempotencyKey },
  });
