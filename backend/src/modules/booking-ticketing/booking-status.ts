/**
 * UC09 step 3: the status shown in the booking history. The database only stores VALID or
 * CANCELLED (bookings.status); "Past" is derived, so it never needs a job to update rows.
 */
export type BookingDisplayStatus = 'VALID' | 'PAST' | 'CANCELLED';

/**
 * - CANCELLED: the booking was cancelled (UC10).
 * - PAST: not cancelled and its showtime has ended. The end (not the start) is used so that a
 *   customer who arrives a little late can still show the QR code at the counter.
 * - VALID: not cancelled and the showtime has not ended yet.
 * `now` must be the database clock of the same query, not the web server's.
 */
export function bookingDisplayStatus(
  status: string,
  showtimeEnd: Date,
  now: Date,
): BookingDisplayStatus {
  if (status === 'CANCELLED') return 'CANCELLED';
  return showtimeEnd.getTime() <= now.getTime() ? 'PAST' : 'VALID';
}
