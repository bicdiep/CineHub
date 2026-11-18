/** Seat selection step (UC07), opened when a showtime is selected (UC06 step 6). */
export function seatSelectionPath(showtimeId: string): string {
  return `/showtimes/${encodeURIComponent(showtimeId)}/seats`;
}
