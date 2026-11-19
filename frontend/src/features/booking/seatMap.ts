import type { SeatMapSeat, SeatType } from './seatHoldApi.js';

/**
 * F3.5 / UC07 A5: at most 8 seat units per booking. A couple seat is one seat row with
 * colSpan 2, and it counts as one unit and one ticket, so the unit count is the seat count.
 */
export const MAX_SEAT_UNITS = 8;

export const SEAT_TYPE_LABEL: Record<SeatType, string> = {
  STANDARD: 'Ghế thường',
  VIP: 'Ghế VIP',
  COUPLE: 'Ghế đôi',
};
export const SEAT_TYPE_ORDER: SeatType[] = ['STANDARD', 'VIP', 'COUPLE'];

export const seatLabel = (seat: Pick<SeatMapSeat, 'rowLabel' | 'seatNumber'>) =>
  `${seat.rowLabel}${seat.seatNumber}`;

/** A seat the customer can add to the selection right now. */
export const isSelectable = (seat: SeatMapSeat) =>
  seat.state === 'AVAILABLE' && seat.unitPrice !== null;

/**
 * UC07 A1 at step 3: the selected seats that another customer held or bought since they were
 * selected (seen on the latest refresh). Seats missing from the map count as unavailable.
 */
export function lostSeats(selected: string[], seats: SeatMapSeat[]): string[] {
  const byId = new Map(seats.map((s) => [s.seatId, s]));
  return selected.filter((seatId) => {
    const seat = byId.get(seatId);
    return !seat || !isSelectable(seat);
  });
}

/** Labels of seat IDs in seat-map order, e.g. "A3, A4". */
export function labelsOf(seatIds: string[], seats: SeatMapSeat[]): string {
  const wanted = new Set(seatIds);
  return seats
    .filter((s) => wanted.has(s.seatId))
    .map(seatLabel)
    .join(', ');
}

/** Sum of BIGINT decimal strings, exact. */
export const sumAmounts = (amounts: string[]) =>
  amounts.reduce((total, amount) => total + BigInt(amount), 0n).toString();

/** Lowest price of each seat type present in the room, for the legend (UC07 step 2). */
export function pricesByType(seats: SeatMapSeat[]): { seatType: SeatType; price: string }[] {
  const prices = new Map<SeatType, string>();
  for (const seat of seats)
    if (seat.unitPrice !== null && !prices.has(seat.seatType))
      prices.set(seat.seatType, seat.unitPrice);
  return SEAT_TYPE_ORDER.filter((t) => prices.has(t)).map((t) => ({
    seatType: t,
    price: prices.get(t)!,
  }));
}

/** Rows of the chart with the label shown at the left of each row. */
export function rowsOf(seats: SeatMapSeat[]): { gridRow: number; label: string }[] {
  const rows = new Map<number, string>();
  for (const seat of seats) if (!rows.has(seat.gridRow)) rows.set(seat.gridRow, seat.rowLabel);
  return [...rows.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([gridRow, label]) => ({ gridRow, label }));
}

/** 600000 -> "10:00". */
export function formatCountdown(ms: number): string {
  const total = Math.ceil(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
