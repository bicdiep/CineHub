/**
 * UC10 Cancel Ticket: the rules, kept free of SQL so they can be tested without a database.
 * UCS v1.2 section 2.10: a customer cancels a WHOLE booking at least `cancel_before_hours` (2)
 * before the showtime; the server decides with its own clock.
 */

/** system_settings key `cancel_before_hours` (db/migrations/007): 2 hours by default. */
export const DEFAULT_CANCEL_BEFORE_HOURS = 2;
const MAX_CANCEL_BEFORE_HOURS = 720;
const HOUR_MS = 3_600_000;

/** A malformed or out-of-range setting falls back to the default instead of blocking sales. */
export function parseCancelBeforeHours(raw: string | null | undefined): number {
  const text = raw?.trim() ?? '';
  if (!/^\d{1,3}$/.test(text)) return DEFAULT_CANCEL_BEFORE_HOURS;
  const hours = Number(text);
  return hours <= MAX_CANCEL_BEFORE_HOURS ? hours : DEFAULT_CANCEL_BEFORE_HOURS;
}

/** The latest moment at which the booking can still be cancelled (inclusive). */
export const cancellationCutoff = (showtimeStart: Date, hours: number): Date =>
  new Date(showtimeStart.getTime() - hours * HOUR_MS);

/** Why a booking cannot be cancelled now. Null means it can. */
export type CancellationBlock = 'ALREADY_CANCELLED' | 'SHOWTIME_PASSED' | 'WITHIN_CUTOFF';

/** Error codes of POST /bookings/:id/cancel (409): UC10 A2 (two of them) and A1. */
export const CANCELLATION_CONFLICT_CODE: Record<CancellationBlock, string> = {
  ALREADY_CANCELLED: 'BOOKING_ALREADY_CANCELLED',
  SHOWTIME_PASSED: 'SHOWTIME_PASSED',
  WITHIN_CUTOFF: 'CANCELLATION_WINDOW_CLOSED',
};

/**
 * UC10 step 2 and A1/A2, in this order:
 * - A2: the booking is already cancelled, or the showtime has started (it is in the past);
 * - A1: the showtime starts in less than `cutoffHours` hours.
 * Exactly `cutoffHours` before the start is still allowed ("at least 2 hours").
 * `now` must be read from the database after every lock was taken.
 */
export function cancellationBlock(input: {
  status: string;
  showtimeStart: Date;
  now: Date;
  cutoffHours: number;
}): CancellationBlock | null {
  if (input.status !== 'VALID') return 'ALREADY_CANCELLED';
  const untilStart = input.showtimeStart.getTime() - input.now.getTime();
  if (untilStart <= 0) return 'SHOWTIME_PASSED';
  if (untilStart < input.cutoffHours * HOUR_MS) return 'WITHIN_CUTOFF';
  return null;
}

export type RefundStatus = 'PENDING' | 'COMPLETED';
export interface RefundDecision {
  /** VND, decimal string. */
  amount: string;
  status: RefundStatus;
}

/**
 * The refund of a cancelled booking. Payment is simulated, so the refund is too: the whole amount
 * paid is refunded and recorded as COMPLETED, the same as the demo seed (database/seeds/demo.sql).
 * The detailed refund rule is not part of UCS v1.2 (Vision F4.3, decided in a later assignment):
 * change it here and nowhere else.
 */
export function refundFor(amountPaid: string): RefundDecision {
  return { amount: amountPaid, status: 'COMPLETED' };
}
