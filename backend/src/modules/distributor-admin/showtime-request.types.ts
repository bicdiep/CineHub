import { z } from 'zod';
import { movieIdSchema } from './film-submission.types.js';

export const SHOWTIME_REQUEST_STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED', 'SCHEDULED'] as const;
export type ShowtimeRequestStatus = (typeof SHOWTIME_REQUEST_STATUSES)[number];

export const SUBMISSION_TYPES = ['ALL', 'MOVIE', 'SHOWTIME_REQUEST'] as const;
export type SubmissionTypeFilter = (typeof SUBMISSION_TYPES)[number];

export interface ScheduledShowtimeSlot {
  id: string;
  roomId: string;
  roomName: string;
  screenType: string;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
  startTime: string;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
  endTime: string;
}

export interface ShowtimeRequestItem {
  id: string;
  movieId: string;
  movieTitle: string;
  dateFrom: string;
  dateTo: string;
  preferredTimes: string[];
  showingsPerDay: number;
  notes: string | null;
  status: ShowtimeRequestStatus;
  rejectReason: string | null;
  reviewedBy: string | null;
  reviewedByName: string | null;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
  reviewedAt: string | null;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
  createdAt: string;
  scheduledShowtimes?: ScheduledShowtimeSlot[];
}

export interface DistributorSubmissionItem {
  id: string;
  type: 'MOVIE' | 'SHOWTIME_REQUEST';
  movieId: string;
  title: string;
  status: string;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
  decisionDate: string | null;
  rejectionReason: string | null;
  reviewerName: string | null;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
  createdAt: string;
  dateFrom?: string;
  dateTo?: string;
  preferredTimes?: string[];
  showingsPerDay?: number;
  notes?: string | null;
  scheduledShowtimes?: ScheduledShowtimeSlot[];
}

export type ShowtimeRequestStatusFilter = 'ALL' | ShowtimeRequestStatus;

export interface ShowtimeRequestListQuery {
  page: number;
  size: number;
  status: ShowtimeRequestStatusFilter;
  dateFrom?: string;
  dateTo?: string;
}

export interface ShowtimeRequestStatusCounts {
  ALL: number;
  PENDING: number;
  ACCEPTED: number;
  REJECTED: number;
  SCHEDULED: number;
}

export interface ShowtimeRequestPage {
  items: ShowtimeRequestItem[];
  page: number;
  size: number;
  totalItems: number;
  counts: ShowtimeRequestStatusCounts;
}

export type ShowtimeRequestErrorCode =
  | 'VALIDATION_ERROR'
  | 'DISTRIBUTOR_NOT_ACTIVE'
  | 'MOVIE_NOT_FOUND'
  | 'MOVIE_NOT_APPROVED'
  | 'DUPLICATE_SHOWTIME_REQUEST';

export class ShowtimeRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: ShowtimeRequestErrorCode,
    message: string,
    readonly fields?: string[],
  ) {
    super(message);
    this.name = 'ShowtimeRequestError';
  }
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const vietnamDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Returns current YYYY-MM-DD in Asia/Ho_Chi_Minh regardless of server TZ. */
export function todayInVietnam(now: Date = new Date()): string {
  const parts = vietnamDateFormatter.formatToParts(now);
  const get = (t: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m! - 1 && dt.getUTCDate() === d;
}

/**
 * Serializes `preferredTimes` as a JSON array string in `showtime_requests.preferred_times` (TEXT),
 * preserving exact 1-to-1 parity with `api-specification.md` F5.3 (`["18:00", "20:30"]`).
 */
export function serializePreferredTimes(times: string[]): string {
  return JSON.stringify(times);
}

/**
 * Parses `showtime_requests.preferred_times` (TEXT) into `string[]`.
 * Supports canonical JSON array strings as well as comma-separated fallback values.
 */
export function parsePreferredTimes(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null') return [];
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter(Boolean);
      }
      return [];
    } catch {
      if (trimmed.startsWith('{')) return [];
      // Fall through to comma-separated fallback.
    }
  }
  return trimmed
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

const createShowtimeRequestSchema = z
  .object({
    movieId: movieIdSchema,
    preferredStartDate: z
      .string({ error: 'Ngày bắt đầu mong muốn là bắt buộc' })
      .trim()
      .refine(isValidIsoDate, 'Ngày bắt đầu phải đúng định dạng YYYY-MM-DD hợp lệ'),
    preferredEndDate: z
      .string({ error: 'Ngày kết thúc mong muốn là bắt buộc' })
      .trim()
      .refine(isValidIsoDate, 'Ngày kết thúc phải đúng định dạng YYYY-MM-DD hợp lệ'),
    preferredTimes: z
      .array(
        z
          .string()
          .trim()
          .regex(TIME_HH_MM_RE, 'Khung giờ mong muốn phải theo định dạng HH:mm (ví dụ 18:00)'),
      )
      .max(20, 'Tối đa 20 khung giờ mong muốn')
      .optional()
      .default([]),
    screeningsPerDay: z
      .number({ error: 'Số suất chiếu mỗi ngày phải là số nguyên dương' })
      .int('Số suất chiếu mỗi ngày phải là số nguyên')
      .min(1, 'Số suất chiếu mỗi ngày tối thiểu là 1')
      .max(20, 'Số suất chiếu mỗi ngày tối đa là 20'),
    notes: z.string().trim().max(1000, 'Ghi chú tối đa 1000 ký tự').nullable().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.preferredEndDate < data.preferredStartDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['preferredEndDate'],
        message: 'Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu',
      });
    }
    const uniqueTimesCount = new Set(data.preferredTimes).size;
    if (uniqueTimesCount > data.screeningsPerDay) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['preferredTimes'],
        message: 'Số khung giờ mong muốn không được vượt quá số suất chiếu mỗi ngày',
      });
    }
  });

export interface CreateShowtimeRequestInput {
  movieId: string;
  preferredStartDate: string;
  preferredEndDate: string;
  preferredTimes: string[];
  screeningsPerDay: number;
  notes: string | null;
}

export function parseCreateShowtimeRequestInput(
  rawBody: unknown,
  todayDate: string = todayInVietnam(),
): CreateShowtimeRequestInput {
  const result = createShowtimeRequestSchema.safeParse(rawBody);
  if (!result.success) {
    const fields = Array.from(
      new Set(result.error.issues.map((issue) => String(issue.path[0] ?? 'body'))),
    );
    const firstMessage =
      result.error.issues[0]?.message ?? 'Dữ liệu yêu cầu suất chiếu không hợp lệ.';
    throw new ShowtimeRequestError(400, 'VALIDATION_ERROR', firstMessage, fields);
  }

  if (result.data.preferredStartDate < todayDate) {
    throw new ShowtimeRequestError(
      400,
      'VALIDATION_ERROR',
      'Ngày bắt đầu không được ở trong quá khứ (theo giờ Việt Nam).',
      ['preferredStartDate'],
    );
  }

  const dedupedTimes = Array.from(new Set(result.data.preferredTimes));
  const normalizedNotes = result.data.notes ? result.data.notes.trim() || null : null;

  return {
    movieId: result.data.movieId,
    preferredStartDate: result.data.preferredStartDate,
    preferredEndDate: result.data.preferredEndDate,
    preferredTimes: dedupedTimes,
    screeningsPerDay: result.data.screeningsPerDay,
    notes: normalizedNotes,
  };
}

export const DEFAULT_SHOWTIME_REQUEST_PAGE_SIZE = 20;
export const MAX_SHOWTIME_REQUEST_PAGE_SIZE = 100;

export function parseListShowtimeRequestsQuery(rawQuery: unknown): ShowtimeRequestListQuery {
  const q = (rawQuery && typeof rawQuery === 'object' ? rawQuery : {}) as Record<string, unknown>;

  let page = 1;
  if (q.page !== undefined && q.page !== '') {
    const n = Number(q.page);
    if (!Number.isInteger(n) || n < 1) {
      throw new ShowtimeRequestError(
        400,
        'VALIDATION_ERROR',
        'Tham số page phải là số nguyên dương.',
        ['page'],
      );
    }
    page = n;
  }

  let size = DEFAULT_SHOWTIME_REQUEST_PAGE_SIZE;
  if (q.size !== undefined && q.size !== '') {
    const n = Number(q.size);
    if (!Number.isInteger(n) || n < 1 || n > MAX_SHOWTIME_REQUEST_PAGE_SIZE) {
      throw new ShowtimeRequestError(
        400,
        'VALIDATION_ERROR',
        `Tham số size phải là số nguyên từ 1 đến ${MAX_SHOWTIME_REQUEST_PAGE_SIZE}.`,
        ['size'],
      );
    }
    size = n;
  }

  let status: ShowtimeRequestStatusFilter = 'ALL';
  if (q.status !== undefined && q.status !== '') {
    const s = String(q.status).trim().toUpperCase();
    if (s !== 'ALL' && !(SHOWTIME_REQUEST_STATUSES as readonly string[]).includes(s)) {
      throw new ShowtimeRequestError(
        400,
        'VALIDATION_ERROR',
        'Tham số status chỉ chấp nhận ALL, PENDING, ACCEPTED, REJECTED hoặc SCHEDULED.',
        ['status'],
      );
    }
    status = s as ShowtimeRequestStatusFilter;
  }

  let dateFrom: string | undefined;
  if (q.dateFrom !== undefined && q.dateFrom !== '') {
    const df = String(q.dateFrom).trim();
    if (!isValidIsoDate(df)) {
      throw new ShowtimeRequestError(
        400,
        'VALIDATION_ERROR',
        'Tham số dateFrom phải đúng định dạng YYYY-MM-DD.',
        ['dateFrom'],
      );
    }
    dateFrom = df;
  }

  let dateTo: string | undefined;
  if (q.dateTo !== undefined && q.dateTo !== '') {
    const dt = String(q.dateTo).trim();
    if (!isValidIsoDate(dt)) {
      throw new ShowtimeRequestError(
        400,
        'VALIDATION_ERROR',
        'Tham số dateTo phải đúng định dạng YYYY-MM-DD.',
        ['dateTo'],
      );
    }
    dateTo = dt;
  }

  if (dateFrom && dateTo && dateTo < dateFrom) {
    throw new ShowtimeRequestError(
      400,
      'VALIDATION_ERROR',
      'Tham số dateTo phải lớn hơn hoặc bằng dateFrom.',
      ['dateTo'],
    );
  }

  return { page, size, status, ...(dateFrom ? { dateFrom } : {}), ...(dateTo ? { dateTo } : {}) };
}

export function parseSubmissionTypeFilter(rawType: unknown): SubmissionTypeFilter {
  if (rawType === undefined || rawType === null || rawType === '') {
    return 'ALL';
  }
  const value = String(rawType).trim().toUpperCase();
  if ((SUBMISSION_TYPES as readonly string[]).includes(value)) {
    return value as SubmissionTypeFilter;
  }
  throw new ShowtimeRequestError(
    400,
    'VALIDATION_ERROR',
    'Tham số type chỉ chấp nhận ALL, MOVIE hoặc SHOWTIME_REQUEST.',
    ['type'],
  );
}
