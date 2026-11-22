/**
 * Query parameter of the seat-selection page that carries an existing hold, so that a reload,
 * "back" from the payment page or a new login restores it with its deadline (UC07 A2, A4).
 */
export const HOLD_PARAM = 'hold';

/** Seat selection step (UC07), opened when a showtime is selected (UC06 step 6). */
export function seatSelectionPath(showtimeId: string): string {
  return `/showtimes/${encodeURIComponent(showtimeId)}/seats`;
}

/** Payment step (UC08 step 3), opened with the hold created by UC07 (CH-72 owns the page). */
export function checkoutPath(holdId: string): string {
  return `/checkout/${encodeURIComponent(holdId)}`;
}
