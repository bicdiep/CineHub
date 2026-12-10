import { z } from 'zod';

export class SchedulingError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const databaseId = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine((s) => /^\d+$/.test(s) && BigInt(s) <= 9223372036854775807n);
export const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (s) =>
      !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) &&
      new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s,
  );
export const draftSchema = z
  .object({
    movieId: databaseId,
    roomId: databaseId,
    startTime: z.iso.datetime({ offset: true }),
    requestId: databaseId.nullish(),
  })
  .strict();
export const batchSchema = z.object({ drafts: z.array(draftSchema).min(1).max(366) }).strict();
export const editShowtimeSchema = z
  .object({
    movieId: databaseId,
    roomId: databaseId,
    startTime: z.iso.datetime({ offset: true }),
    expectedVersion: z.string().regex(/^[a-f0-9]{32}$/),
  })
  .strict();
export const cancelShowtimeSchema = z
  .object({
    reason: z.string().trim().min(1).max(1000),
    expectedVersion: z.string().regex(/^[a-f0-9]{32}$/),
  })
  .strict();
export const rangeSchema = z
  .object({ dateFrom: calendarDate, dateTo: calendarDate })
  .strict()
  .refine((v) => v.dateTo >= v.dateFrom, 'Khoảng ngày không hợp lệ.');
export type ShowtimeDraft = z.infer<typeof draftSchema>;
export type AdminActor = { userId: string };
export type DateRange = z.infer<typeof rangeSchema>;
export interface ScheduledShowtime {
  showtimeId: string;
  movieId: string;
  movieTitle: string;
  roomId: string;
  roomName: string;
  screenType: '2D' | '3D' | 'IMAX';
  requestId: string | null;
  startTime: string;
  filmEndTime: string;
  occupiedUntil: string;
  cleaningMinutes: number;
  version?: string;
  status?: 'SCHEDULED' | 'CANCELLED';
}
export interface RoomAvailabilityView {
  roomId: string;
  roomName: string;
  screenType: '2D' | '3D' | 'IMAX';
  slots: ScheduledShowtime[];
  totalSlotsInRange: number;
  truncated: boolean;
}
export interface ConflictCheckResult {
  status: 'NO_CONFLICT' | 'CONFLICT' | 'ROOM_NOT_AVAILABLE' | 'FILM_NOT_AVAILABLE' | 'INVALID_TIME';
  conflictingShowtimes: ScheduledShowtime[];
  conflictingCandidateIndexes: number[];
  nearestAvailableStartTimes: string[];
}
export interface BatchScheduleResult {
  status: 'CREATED' | 'REJECTED';
  showtimes: ScheduledShowtime[];
  failures: { candidateIndex: number; result: ConflictCheckResult }[];
}
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new SchedulingError(400, 'VALIDATION_ERROR', 'Dữ liệu lập lịch không hợp lệ.', {
      fields: result.error.issues.map((issue) => issue.path.join('.')),
    });
  return result.data;
}
export function vietnamIso(value: Date | string | number): string {
  return new Date(new Date(value).getTime() + 7 * 3600000).toISOString().replace('Z', '+07:00');
}
