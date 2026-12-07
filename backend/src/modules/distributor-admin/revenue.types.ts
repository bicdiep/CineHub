import { z } from 'zod';
import type { SalesCriteria } from '../booking-ticketing/booking-sales.read.js';

export class RevenueError extends Error {
  constructor(
    readonly status: number,
    readonly code: 'VALIDATION_ERROR' | 'INVALID_PERIOD',
    message: string,
    readonly fields: string[],
  ) {
    super(message);
    this.name = 'RevenueError';
  }
}

const MAX_BIGINT = 9223372036854775807n;
const id = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine((v) => !/^\d+$/.test(v) || BigInt(v) <= MAX_BIGINT);

// z.iso.date() rejects impossible days such as 2026-02-30.
const day = z.iso.date().refine((v) => v >= '2000-01-01' && v <= '2100-12-31');

const querySchema = z.object({
  from: day.optional(),
  to: day.optional(),
  movieId: id.optional(),
  showtimeId: id.optional(),
});

/** First and last day of the current month in Vietnam time (UC14 step 2). */
export function currentMonth(now: Date): { from: string; to: string } {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(now);
  const [year, month] = today.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year!, month!, 0)).getUTCDate();
  const prefix = today.slice(0, 8);
  return { from: `${prefix}01`, to: `${prefix}${lastDay}` };
}

/** `from` and `to` come together; with neither, the period is the current month. */
export function parseRevenueQuery(raw: unknown, now = new Date()): SalesCriteria {
  const parsed = querySchema.safeParse(raw);
  if (!parsed.success) {
    throw new RevenueError(
      400,
      'VALIDATION_ERROR',
      'Bộ lọc doanh thu không hợp lệ.',
      parsed.error.issues.map((issue) => String(issue.path[0] ?? 'query')),
    );
  }
  const { from, to, movieId = null, showtimeId = null } = parsed.data;
  if ((from === undefined) !== (to === undefined)) {
    throw new RevenueError(400, 'VALIDATION_ERROR', 'Vui lòng chọn cả ngày bắt đầu và kết thúc.', [
      from === undefined ? 'from' : 'to',
    ]);
  }
  const period = from !== undefined && to !== undefined ? { from, to } : currentMonth(now);
  if (period.from > period.to) {
    // UC14 A2.
    throw new RevenueError(
      400,
      'INVALID_PERIOD',
      'Ngày bắt đầu phải trước hoặc trùng ngày kết thúc. Vui lòng chọn lại.',
      ['from', 'to'],
    );
  }
  return { ...period, movieId, showtimeId };
}
