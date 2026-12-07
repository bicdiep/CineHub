import type { Pool, PoolClient } from 'pg';
import { safeHttpUrl } from '../movie-catalog/catalog.service.js';
import { emptyConflict, hasOverlap, nearestFreeStarts } from './conflict.policy.js';
import type { Interval } from './conflict.policy.js';
import { PgSchedulingRepository } from './scheduling.repository.js';
import type { MovieRow, RequestRow, RoomRow } from './scheduling.repository.js';
import {
  batchSchema,
  databaseId,
  draftSchema,
  parse,
  rangeSchema,
  SchedulingError,
  vietnamIso,
} from './scheduling.types.js';
import type {
  AdminActor,
  BatchScheduleResult,
  ConflictCheckResult,
  DateRange,
  ScheduledShowtime,
  ShowtimeDraft,
  RoomAvailabilityView,
} from './scheduling.types.js';

function interval(slot: ScheduledShowtime): Interval {
  return {
    roomId: slot.roomId,
    start: Date.parse(slot.startTime),
    end: Date.parse(slot.occupiedUntil),
  };
}
const orderedIds = (values: string[]) =>
  [...new Set(values)].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));

export class SchedulingService {
  constructor(
    private readonly pool: Pool,
    private readonly repo = new PgSchedulingRepository(),
  ) {}

  private async transaction<T>(
    readOnly: boolean,
    work: (tx: PoolClient) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const tx = await this.pool.connect();
      try {
        await tx.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
        await tx.query("SET LOCAL lock_timeout = '5s'");
        await tx.query("SET LOCAL statement_timeout = '15s'");
        const result = await work(tx);
        await tx.query('COMMIT');
        return result;
      } catch (error) {
        await tx.query('ROLLBACK').catch(() => undefined);
        const code = (error as { code?: string }).code;
        // A legacy writer may bypass room locks; the exclusion constraint still prevents overlaps.
        if (!readOnly && attempt < 2 && ['40P01', '40001', '23P01'].includes(code ?? '')) continue;
        if (['55P03', '57014', '40P01', '40001', '23P01'].includes(code ?? ''))
          throw new SchedulingError(
            409,
            'SCHEDULE_CHANGED',
            'Lịch phòng vừa thay đổi hoặc đang bận. Vui lòng kiểm tra lại.',
          );
        throw error;
      } finally {
        tx.release();
      }
    }
  }

  private async checkAll(
    tx: PoolClient,
    drafts: ShowtimeDraft[],
    rooms: Map<string, RoomRow | undefined>,
    movies: Map<string, MovieRow | undefined>,
    cleaning: number,
    excludedId: string | null = null,
  ) {
    // Time is sampled after all mutation locks, not at transaction start or in the browser.
    const now = (
      await tx.query<{ now: Date }>('SELECT clock_timestamp() AS now')
    ).rows[0]!.now.getTime();
    const intervals = drafts.map((d) => ({
      roomId: d.roomId,
      start: Date.parse(d.startTime),
      end:
        Date.parse(d.startTime) + ((movies.get(d.movieId)?.duration_min ?? 0) + cleaning) * 60000,
    }));
    const schedules = new Map<string, ScheduledShowtime[]>();
    const allScheduled = await this.repo.schedules(tx, [...rooms.keys()], excludedId);
    for (const roomId of rooms.keys())
      schedules.set(
        roomId,
        allScheduled.filter((s) => s.roomId === roomId),
      );
    return drafts.map((d, index): ConflictCheckResult => {
      const movie = movies.get(d.movieId),
        room = rooms.get(d.roomId);
      if (!room || room.status !== 'ACTIVE') return emptyConflict('ROOM_NOT_AVAILABLE');
      if (
        !movie ||
        movie.status !== 'APPROVED' ||
        !movie.distributor_active ||
        !(movie.duration_min > 0)
      )
        return emptyConflict('FILM_NOT_AVAILABLE');
      const candidate = intervals[index]!;
      if (candidate.start <= now) return emptyConflict('INVALID_TIME');
      const existing = schedules.get(d.roomId)!;
      const siblings = intervals
        .map((slot, i) => ({ slot, i }))
        .filter(
          ({ slot, i }) =>
            i !== index && movies.get(drafts[i]!.movieId)?.duration_min && slot.start > now,
        );
      const persisted = existing.filter((slot) => hasOverlap(candidate, interval(slot)));
      const indexes = siblings.filter(({ slot }) => hasOverlap(candidate, slot)).map(({ i }) => i);
      const conflict = persisted.length > 0 || indexes.length > 0;
      return {
        status: conflict ? 'CONFLICT' : 'NO_CONFLICT',
        conflictingShowtimes: persisted,
        conflictingCandidateIndexes: indexes,
        nearestAvailableStartTimes: conflict
          ? nearestFreeStarts(
              candidate,
              [...existing.map(interval), ...siblings.map((s) => s.slot)],
              now,
            ).map(vietnamIso)
          : [],
      };
    });
  }

  async checkRoomConflict(
    rawCandidate: unknown,
    excludedId: string | null,
    actor: AdminActor,
  ): Promise<ConflictCheckResult> {
    const draft = parse(draftSchema, rawCandidate);
    const actorId = parse(databaseId, actor.userId);
    const excluded = excludedId === null ? null : parse(databaseId, excludedId);
    return this.transaction(true, async (tx) => {
      // Read-only checks never take row locks or reserve a slot. Save always checks again.
      const admin = await tx.query(
        "SELECT 1 FROM users WHERE id=$1 AND role='ADMIN' AND status='ACTIVE'",
        [actorId],
      );
      if (!admin.rowCount)
        throw new SchedulingError(403, 'FORBIDDEN', 'Không có quyền kiểm tra lịch.');
      return (
        await this.checkAll(
          tx,
          [draft],
          new Map([[draft.roomId, await this.repo.room(tx, draft.roomId)]]),
          new Map([[draft.movieId, await this.repo.movie(tx, draft.movieId)]]),
          await this.repo.cleaningMinutes(tx),
          excluded,
        )
      )[0]!;
    });
  }

  async createShowtimeBatch(rawDrafts: unknown, actor: AdminActor): Promise<BatchScheduleResult> {
    const { drafts } = parse(batchSchema, { drafts: rawDrafts });
    const actorId = parse(databaseId, actor.userId);
    return this.transaction(false, async (tx) => {
      await this.repo.guardAdmin(tx, actorId);
      const rooms = new Map<string, RoomRow | undefined>();
      for (const id of orderedIds(drafts.map((d) => d.roomId)))
        rooms.set(id, await this.repo.room(tx, id, true));
      const requests = new Map<string, RequestRow>();
      for (const id of orderedIds(drafts.flatMap((d) => (d.requestId ? [d.requestId] : [])))) {
        const request = await this.repo.request(tx, id, true);
        if (!request)
          throw new SchedulingError(
            404,
            'SHOWTIME_REQUEST_NOT_FOUND',
            'Không tìm thấy yêu cầu suất chiếu.',
          );
        if (request.status !== 'ACCEPTED')
          throw new SchedulingError(
            409,
            'REQUEST_NOT_ACCEPTED',
            'Yêu cầu phải ở trạng thái đã chấp nhận và chưa hoàn tất lịch.',
          );
        requests.set(id, request);
      }
      const movies = new Map<string, MovieRow | undefined>();
      for (const id of orderedIds(drafts.map((d) => d.movieId)))
        movies.set(id, await this.repo.movie(tx, id, true));
      const cleaning = await this.repo.cleaningMinutes(tx, true);
      for (const draft of drafts)
        if (draft.requestId) {
          const request = requests.get(draft.requestId)!;
          const day = vietnamIso(draft.startTime).slice(0, 10);
          if (
            request.movie_id !== draft.movieId ||
            day < request.date_from ||
            day > request.date_to
          )
            throw new SchedulingError(
              400,
              'REQUEST_DRAFT_MISMATCH',
              'Phim và ngày chiếu phải thuộc yêu cầu đã chấp nhận.',
            );
        }
      const checks = await this.checkAll(tx, drafts, rooms, movies, cleaning);
      const failures = checks.flatMap((result, candidateIndex) =>
        result.status === 'NO_CONFLICT' ? [] : [{ candidateIndex, result }],
      );
      if (failures.length) return { status: 'REJECTED', showtimes: [], failures };
      const showtimes: ScheduledShowtime[] = [];
      for (const draft of drafts)
        showtimes.push(
          await this.repo.insert(
            tx,
            draft,
            rooms.get(draft.roomId)!,
            movies.get(draft.movieId)!,
            cleaning,
            actorId,
          ),
        );
      for (const request of requests.values())
        await this.repo.completeRequest(tx, request, movies.get(request.movie_id)!, actorId);
      return { status: 'CREATED', showtimes, failures: [] };
    });
  }

  async findRoomAvailability(roomId: string, rawRange: DateRange) {
    const id = parse(databaseId, roomId),
      range = parse(rangeSchema, rawRange);
    return this.transaction(true, async (tx) => {
      const room = await this.repo.room(tx, id);
      if (!room) return null;
      const start = Date.parse(`${range.dateFrom}T00:00:00+07:00`);
      const end = Date.parse(`${range.dateTo}T00:00:00+07:00`) + 86400000;
      const slots = (await this.repo.roomSchedule(tx, id)).filter(
        (s) => Date.parse(s.startTime) < end && Date.parse(s.occupiedUntil) > start,
      );
      return {
        roomId: id,
        roomName: room.name,
        screenType: room.screen_type,
        slots,
        totalSlotsInRange: slots.length,
        truncated: false,
      };
    });
  }

  async getOverview(rawRange: unknown) {
    const range = parse(rangeSchema, rawRange);
    return this.transaction(true, async (tx) => {
      const movies = (
        await tx.query(`SELECT m.id::text, m.title, m.duration_min AS "durationMin"
        FROM movies m JOIN users u ON u.id=m.distributor_id JOIN distributor_profiles dp ON dp.user_id=u.id
        WHERE m.status='APPROVED' AND u.status='ACTIVE' AND dp.approval_status='ACTIVE' ORDER BY m.title,m.id`)
      ).rows;
      const rooms = (
        await tx.query(
          'SELECT id::text, name, screen_type AS "screenType" FROM rooms WHERE status=\'ACTIVE\' ORDER BY name,id',
        )
      ).rows;
      const schedule: ScheduledShowtime[] = [];
      const start = Date.parse(`${range.dateFrom}T00:00:00+07:00`),
        end = Date.parse(`${range.dateTo}T00:00:00+07:00`) + 86400000;
      schedule.push(
        ...(
          await this.repo.schedules(
            tx,
            rooms.map((r) => r.id),
          )
        ).filter((s) => Date.parse(s.startTime) < end && Date.parse(s.occupiedUntil) > start),
      );
      return {
        movies,
        rooms,
        showtimes: schedule,
        cleaningMinutesDefault: await this.repo.cleaningMinutes(tx),
        serverTime: vietnamIso((await tx.query('SELECT clock_timestamp() AS now')).rows[0].now),
      };
    });
  }

  private async availabilityInTransaction(
    tx: PoolClient,
    range: DateRange,
  ): Promise<RoomAvailabilityView[]> {
    const rooms = (
      await tx.query<{ id: string; name: string; screen_type: '2D' | '3D' | 'IMAX' }>(
        "SELECT id::text,name,screen_type FROM rooms WHERE status='ACTIVE' ORDER BY name,id",
      )
    ).rows;
    const scheduled = await this.repo.schedules(
      tx,
      rooms.map((r) => r.id),
    );
    const start = Date.parse(`${range.dateFrom}T00:00:00+07:00`),
      end = Date.parse(`${range.dateTo}T00:00:00+07:00`) + 86400000;
    return rooms.map((room) => {
      const slots = scheduled.filter(
        (s) =>
          s.roomId === room.id &&
          Date.parse(s.startTime) < end &&
          Date.parse(s.occupiedUntil) > start,
      );
      return {
        roomId: room.id,
        roomName: room.name,
        screenType: room.screen_type,
        slots,
        totalSlotsInRange: slots.length,
        truncated: false,
      };
    });
  }

  /** Structural implementation of SCRUM-137's read gateway; caller never passes a transaction. */
  async findAllActiveRoomsAvailability(rawRange: DateRange) {
    const range = parse(rangeSchema, rawRange);
    return this.transaction(true, async (tx) => ({
      cleaningMinutesDefault: await this.repo.cleaningMinutes(tx),
      rooms: await this.availabilityInTransaction(tx, range),
    }));
  }

  async findUpcomingShowtimes(roomId: string, now: Date | string) {
    const id = parse(databaseId, roomId);
    const stamp = new Date(now).getTime();
    if (!Number.isFinite(stamp))
      throw new SchedulingError(400, 'VALIDATION_ERROR', 'Thời gian không hợp lệ.');
    return this.transaction(true, async (tx) =>
      (await this.repo.roomSchedule(tx, id)).filter((s) => Date.parse(s.startTime) > stamp),
    );
  }

  async handoffAcceptedRequest(requestId: string, actor: AdminActor) {
    const id = parse(databaseId, requestId),
      actorId = parse(databaseId, actor.userId);
    return this.transaction(true, async (tx) => {
      const admin = await tx.query(
        "SELECT 1 FROM users WHERE id=$1 AND role='ADMIN' AND status='ACTIVE'",
        [actorId],
      );
      if (!admin.rowCount) throw new SchedulingError(403, 'FORBIDDEN', 'Không có quyền lập lịch.');
      const request = await this.repo.request(tx, id);
      if (!request)
        throw new SchedulingError(404, 'SHOWTIME_REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu.');
      if (request.status !== 'ACCEPTED')
        throw new SchedulingError(
          409,
          'REQUEST_NOT_ACCEPTED',
          'Yêu cầu chưa được chấp nhận hoặc đã lập lịch đầy đủ.',
        );
      const movie = await this.repo.movie(tx, request.movie_id);
      if (!movie || movie.status !== 'APPROVED')
        throw new SchedulingError(422, 'MOVIE_NOT_APPROVED', 'Phim chưa được duyệt.');
      if (!movie.distributor_active)
        throw new SchedulingError(403, 'DISTRIBUTOR_NOT_ACTIVE', 'Nhà phát hành chưa hoạt động.');
      let preferredTimes: string[];
      try {
        const parsed: unknown = JSON.parse(request.preferred_times ?? '[]');
        preferredTimes = Array.isArray(parsed)
          ? parsed.filter((v): v is string => typeof v === 'string')
          : [];
      } catch {
        preferredTimes = (request.preferred_times ?? '')
          .split(/[,;\n]/)
          .map((v) => v.trim())
          .filter(Boolean);
      }
      const linked = (
        await tx.query<{
          id: string;
          roomId: string;
          roomName: string;
          screenType: '2D' | '3D' | 'IMAX';
          startTime: Date;
          endTime: Date;
          cleaningMinutes: number;
          status: 'SCHEDULED' | 'CANCELLED';
        }>(
          `SELECT sh.id::text, sh.room_id::text AS "roomId",r.name AS "roomName",r.screen_type AS "screenType",
        sh.start_time AS "startTime",sh.end_time AS "endTime",sh.cleaning_minutes AS "cleaningMinutes",sh.status
        FROM showtimes sh JOIN rooms r ON r.id=sh.room_id WHERE sh.request_id=$1 ORDER BY sh.start_time,sh.id`,
          [id],
        )
      ).rows.map((s) => ({
        ...s,
        startTime: vietnamIso(s.startTime),
        endTime: vietnamIso(s.endTime),
      }));
      const path = movie.poster_path;
      const posterUrl =
        path &&
        path.startsWith('/') &&
        !path.startsWith('//') &&
        !path.includes('\\') &&
        !Array.from(path).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
          ? path
          : safeHttpUrl(path);
      return {
        requestId: id,
        movieId: movie.id,
        movieTitle: movie.title,
        movieDurationMin: movie.duration_min,
        moviePosterUrl: posterUrl,
        distributorId: movie.distributor_id,
        distributorName: movie.distributor_name,
        dateFrom: request.date_from,
        dateTo: request.date_to,
        preferredTimes,
        screeningsPerDay: request.showings_per_day,
        notes: request.notes,
        status: 'ACCEPTED' as const,
        reviewedBy: request.reviewed_by,
        reviewedByName: request.reviewed_by_name,
        reviewedAt: request.reviewed_at ? vietnamIso(request.reviewed_at) : null,
        roomAvailability: await this.availabilityInTransaction(tx, {
          dateFrom: request.date_from,
          dateTo: request.date_to,
        }),
        scheduledShowtimes: linked,
        cleaningMinutesDefault: await this.repo.cleaningMinutes(tx),
      };
    });
  }
}
