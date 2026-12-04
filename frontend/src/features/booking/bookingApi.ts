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
