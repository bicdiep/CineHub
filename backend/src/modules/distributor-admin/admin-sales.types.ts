import { z } from 'zod';
import type {
  AdminTicketsCriteria,
  CinemaSalesCriteria,
} from '../booking-ticketing/booking-sales.read.js';
import { currentMonth } from './revenue.types.js';

export class AdminSalesError extends Error {
  constructor(
    readonly status: number,
    readonly code: 'VALIDATION_ERROR' | 'INVALID_PERIOD' | 'TICKET_NOT_FOUND',
    message: string,
    readonly fields: string[],
  ) {
    super(message);
    this.name = 'AdminSalesError';
  }
}

const MAX_BIGINT = 9223372036854775807n;
const id = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine((v) => !/^\d+$/.test(v) || BigInt(v) <= MAX_BIGINT);

const day = z.iso.date().refine((v) => v >= '2000-01-01' && v <= '2100-12-31');

const salesQuerySchema = z
  .object({
    period: z.enum(['DAY', 'WEEK', 'MONTH', 'YEAR', 'CUSTOM']).optional(),
    from: day.optional(),
    to: day.optional(),
    fromDate: day.optional(),
    toDate: day.optional(),
    movieId: id.optional(),
    roomId: id.optional(),
    showtimeId: id.optional(),
    distributorId: id.optional(),
    ticketType: z.enum(['STANDARD', 'VIP', 'COUPLE']).optional(),
  })
  .strict();

const ticketsQuerySchema = z.object({
  keyword: z.string().trim().max(100).optional(),
  status: z.enum(['VALID', 'CANCELLED']).optional(),
  movieId: id.optional(),
  roomId: id.optional(),
  showtimeId: id.optional(),
  distributorId: id.optional(),
  ticketType: z.enum(['STANDARD', 'VIP', 'COUPLE']).optional(),
  from: day.optional(),
  to: day.optional(),
  page: z.coerce.number().int().min(1).max(10000).optional(),
  size: z.coerce.number().int().min(1).max(20).optional(),
});

function vietnamToday(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(now);
}

/** Single calendar day in Vietnam time (UC21 DAY preset). */
export function currentDay(now: Date): { from: string; to: string } {
  const today = vietnamToday(now);
  return { from: today, to: today };
}

/** Monday..Sunday of the Vietnam calendar week containing `now`. */
export function currentWeek(now: Date): { from: string; to: string } {
  const today = vietnamToday(now);
  const [y, m, d] = today.split('-').map(Number);
  const utc = new Date(Date.UTC(y!, m! - 1, d!));
  const weekday = utc.getUTCDay(); // 0=Sun..6=Sat
  const offsetToMon = weekday === 0 ? -6 : 1 - weekday;
  const mon = new Date(utc.getTime() + offsetToMon * 86_400_000);
  const sun = new Date(mon.getTime() + 6 * 86_400_000);
  return { from: mon.toISOString().slice(0, 10), to: sun.toISOString().slice(0, 10) };
}

/** Full calendar year in Vietnam time. */
export function currentYear(now: Date): { from: string; to: string } {
  const year = vietnamToday(now).slice(0, 4);
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

export function parseAdminSalesQuery(raw: unknown, now = new Date()): CinemaSalesCriteria {
  const parsed = salesQuerySchema.safeParse(raw);
  if (!parsed.success) {
    throw new AdminSalesError(
      400,
      'VALIDATION_ERROR',
      'Bộ lọc thống kê doanh thu không hợp lệ.',
      parsed.error.issues.map((issue) => String(issue.path[0] ?? 'query')),
    );
  }
  const {
    period,
    from,
    to,
    fromDate,
    toDate,
    movieId = null,
    roomId = null,
    showtimeId = null,
    distributorId = null,
    ticketType = null,
  } = parsed.data;
  if (
    (from !== undefined && fromDate !== undefined && from !== fromDate) ||
    (to !== undefined && toDate !== undefined && to !== toDate)
  ) {
    throw new AdminSalesError(400, 'VALIDATION_ERROR', 'Tham số khoảng ngày không nhất quán.', [
      'from',
      'to',
    ]);
  }
  const effectiveFrom = from ?? fromDate;
  const effectiveTo = to ?? toDate;
  if ((effectiveFrom === undefined) !== (effectiveTo === undefined)) {
    throw new AdminSalesError(
      400,
      'VALIDATION_ERROR',
      'Vui lòng chọn cả ngày bắt đầu và kết thúc.',
      [effectiveFrom === undefined ? 'from' : 'to'],
    );
  }
  if (period === 'CUSTOM' && (effectiveFrom === undefined || effectiveTo === undefined)) {
    throw new AdminSalesError(
      400,
      'VALIDATION_ERROR',
      'Vui lòng chọn cả ngày bắt đầu và kết thúc cho kỳ tuỳ chọn.',
      ['from', 'to'],
    );
  }
  const range =
    effectiveFrom !== undefined && effectiveTo !== undefined
      ? { from: effectiveFrom, to: effectiveTo }
      : period === 'DAY'
        ? currentDay(now)
        : period === 'WEEK'
          ? currentWeek(now)
          : period === 'YEAR'
            ? currentYear(now)
            : currentMonth(now);

  if (range.from > range.to) {
    throw new AdminSalesError(
      400,
      'INVALID_PERIOD',
      'Ngày bắt đầu phải trước hoặc trùng ngày kết thúc. Vui lòng chọn lại.',
      ['from', 'to'],
    );
  }
  return { ...range, movieId, roomId, showtimeId, distributorId, ticketType };
}

export function parseAdminTicketsQuery(raw: unknown, now = new Date()): AdminTicketsCriteria {
  const parsed = ticketsQuerySchema.safeParse(raw);
  if (!parsed.success) {
    throw new AdminSalesError(
      400,
      'VALIDATION_ERROR',
      'Bộ lọc tra cứu vé không hợp lệ.',
      parsed.error.issues.map((issue) => String(issue.path[0] ?? 'query')),
    );
  }
  const {
    keyword,
    status = null,
    movieId = null,
    roomId = null,
    showtimeId = null,
    distributorId = null,
    ticketType = null,
    from,
    to,
    page = 1,
    size = 20,
  } = parsed.data;
  if ((from === undefined) !== (to === undefined)) {
    throw new AdminSalesError(
      400,
      'VALIDATION_ERROR',
      'Vui lòng chọn cả ngày bắt đầu và kết thúc.',
      [from === undefined ? 'from' : 'to'],
    );
  }
  if (from !== undefined && to !== undefined && from > to) {
    throw new AdminSalesError(
      400,
      'INVALID_PERIOD',
      'Ngày bắt đầu phải trước hoặc trùng ngày kết thúc. Vui lòng chọn lại.',
      ['from', 'to'],
    );
  }
  const period = from !== undefined && to !== undefined ? { from, to } : currentMonth(now);
  return {
    keyword: keyword && keyword.length > 0 ? keyword : null,
    status,
    movieId,
    roomId,
    showtimeId,
    distributorId,
    ticketType,
    from: period.from,
    to: period.to,
    page,
    size,
  };
}

export function parseTicketIdParam(rawId: unknown): string {
  const parsed = id.safeParse(rawId);
  if (!parsed.success) {
    throw new AdminSalesError(400, 'VALIDATION_ERROR', 'Mã vé không hợp lệ.', ['ticketId']);
  }
  return parsed.data;
}
