import { z } from 'zod';

// PostgreSQL BIGINT identifiers and amounts cross JSON boundaries as decimal strings.
export const databaseId = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  // Zod 4 still runs refine() after a failed regex, and BigInt('abc') throws SyntaxError (HTTP 500).
  .refine((v) => !/^[1-9]\d{0,18}$/.test(v) || BigInt(v) <= 9223372036854775807n);
export const requestKey = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[\x21-\x7e]+$/);
export const createHoldInput = z
  .object({
    showtimeId: databaseId,
    seatIds: z
      .array(databaseId)
      .min(1)
      .max(8)
      .refine((ids) => new Set(ids).size === ids.length),
    idempotencyKey: requestKey,
  })
  .strict();
export const releaseHoldInput = z
  .object({ holdId: databaseId, idempotencyKey: requestKey })
  .strict();

/** Constructed by verified Accounts middleware, never from a request body/header user ID. */
export interface CustomerSession {
  userId: string;
  jti: string;
}
export interface HoldItem {
  seatId: string;
  seatTypeId: string;
  seatType: string;
  unitPrice: string;
}
export interface HoldView {
  holdId: string;
  showtimeId: string;
  expiresAt: string;
  items: HoldItem[];
  totalAmount: string;
}
export interface ReleaseView {
  holdId: string;
  releasedSeatIds: string[];
}
export interface BusinessConflict {
  code: string;
  unavailableSeatIds?: string[];
}
export interface HoldResult<T> {
  status: number;
  data: T | BusinessConflict;
  serverTime: string;
  replayed: boolean;
}
export class SeatHoldError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}
