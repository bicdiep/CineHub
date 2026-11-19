/** Seat selection step (UC07), opened when a showtime is selected (UC06 step 6). */
export function seatSelectionPath(showtimeId: string): string {
  return `/showtimes/${encodeURIComponent(showtimeId)}/seats`;
}

/** Payment step (UC08 step 3), opened with the hold created by UC07 (CH-72 owns the page). */
export function checkoutPath(holdId: string): string {
  return `/checkout/${encodeURIComponent(holdId)}`;
}
