import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Pool, PoolClient } from 'pg';
import type { AuthContext } from '../accounts-permissions/accounts.types.js';
import type {
  IShowtimeRequestRepository,
  InsertShowtimeRequestParams,
  OwnMovieForRequestRow,
  ShowtimeRequestAuditLogEntry,
} from './showtime-request.repository.js';
import { ShowtimeRequestService } from './showtime-request.service.js';
import {
  parseCreateShowtimeRequestInput,
  parseListShowtimeRequestsQuery,
  parsePreferredTimes,
  parseSubmissionTypeFilter,
  serializePreferredTimes,
  ShowtimeRequestError,
} from './showtime-request.types.js';
import type {
  DistributorSubmissionItem,
  ShowtimeRequestItem,
  ShowtimeRequestListQuery,
  ShowtimeRequestPage,
  SubmissionTypeFilter,
} from './showtime-request.types.js';

function createStubPool(): Pool {
  const client = {
    query: async () => ({ rows: [] }),
    release: () => undefined,
  } as unknown as PoolClient;
  return { connect: async () => client } as unknown as Pool;
}

class InMemoryShowtimeRequestRepo implements IShowtimeRequestRepository {
  movies = new Map<string, OwnMovieForRequestRow>();
  requests = new Map<string, ShowtimeRequestItem>();
  notifications: Array<{ adminIds: string[]; requestId: string; type: string; message: string }> =
    [];
  auditLogs: ShowtimeRequestAuditLogEntry[] = [];
  nextRequestId = 100;

  async findOwnMovieForRequest(
    _db: unknown,
    distributorId: string,
    movieId: string,
  ): Promise<OwnMovieForRequestRow | null> {
    const movie = this.movies.get(movieId);
    return movie && movie.distributor_id === distributorId ? movie : null;
  }

  async hasOverlappingPendingRequest(
    _tx: PoolClient,
    movieId: string,
    dateFrom: string,
    dateTo: string,
  ): Promise<boolean> {
    for (const req of this.requests.values()) {
      if (
        req.movieId === movieId &&
        req.status === 'PENDING' &&
        req.dateFrom <= dateTo &&
        req.dateTo >= dateFrom
      ) {
        return true;
      }
    }
    return false;
  }

  async insertShowtimeRequest(
    _tx: PoolClient,
    params: InsertShowtimeRequestParams,
  ): Promise<string> {
    const id = String(++this.nextRequestId);
    const movie = this.movies.get(params.movieId)!;
    this.requests.set(id, {
      id,
      movieId: params.movieId,
      movieTitle: movie.title,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      preferredTimes: parsePreferredTimes(params.preferredTimesJson),
      showingsPerDay: params.showingsPerDay,
      notes: params.notes,
      status: 'PENDING',
      rejectReason: null,
      reviewedBy: null,
      reviewedByName: null,
      reviewedAt: null,
      createdAt: '2026-12-01T10:00:00+07:00',
    });
    return id;
  }

  async findShowtimeRequestById(
    _db: unknown,
    distributorId: string,
    requestId: string,
  ): Promise<ShowtimeRequestItem | null> {
    const req = this.requests.get(requestId);
    if (!req) return null;
    const movie = this.movies.get(req.movieId);
    return movie && movie.distributor_id === distributorId ? req : null;
  }

  async listDistributorShowtimeRequests(
    _db: unknown,
    distributorId: string,
    query: ShowtimeRequestListQuery,
  ): Promise<ShowtimeRequestPage> {
    const own = Array.from(this.requests.values()).filter((req) => {
      const movie = this.movies.get(req.movieId);
      if (movie?.distributor_id !== distributorId) return false;
      if (query.dateFrom && req.dateTo < query.dateFrom) return false;
      if (query.dateTo && req.dateFrom > query.dateTo) return false;
      return true;
    });
    const counts = { ALL: own.length, PENDING: 0, ACCEPTED: 0, REJECTED: 0, SCHEDULED: 0 };
    for (const req of own) counts[req.status] += 1;
    const filtered = query.status === 'ALL' ? own : own.filter((r) => r.status === query.status);
    const offset = (query.page - 1) * query.size;
    return {
      items: filtered.slice(offset, offset + query.size),
      page: query.page,
      size: query.size,
      totalItems: filtered.length,
      counts,
    };
  }

  async listDistributorSubmissions(
    _db: unknown,
    distributorId: string,
    type: SubmissionTypeFilter,
  ): Promise<DistributorSubmissionItem[]> {
    const items: DistributorSubmissionItem[] = [];
    if (type === 'ALL' || type === 'MOVIE') {
      for (const m of this.movies.values()) {
        if (m.distributor_id === distributorId) {
          items.push({
            id: m.id,
            type: 'MOVIE',
            movieId: m.id,
            title: m.title,
            status: m.status,
            decisionDate: null,
            rejectionReason: null,
            reviewerName: null,
            createdAt: '2026-12-01T09:00:00+07:00',
          });
        }
      }
    }
    if (type === 'ALL' || type === 'SHOWTIME_REQUEST') {
      for (const req of this.requests.values()) {
        const movie = this.movies.get(req.movieId);
        if (movie?.distributor_id === distributorId) {
          items.push({
            id: req.id,
            type: 'SHOWTIME_REQUEST',
            movieId: req.movieId,
            title: req.movieTitle,
            status: req.status,
            decisionDate: req.reviewedAt,
            rejectionReason: req.rejectReason,
            reviewerName: req.reviewedByName,
            createdAt: req.createdAt,
            dateFrom: req.dateFrom,
            dateTo: req.dateTo,
            preferredTimes: req.preferredTimes,
            showingsPerDay: req.showingsPerDay,
            notes: req.notes,
          });
        }
      }
    }
    return items;
  }

  async listActiveAdminIds(): Promise<string[]> {
    return ['1', '2'];
  }

  async insertAdminNotifications(
    _tx: PoolClient,
    adminIds: string[],
    requestId: string,
    type: string,
    message: string,
  ): Promise<void> {
    this.notifications.push({ adminIds, requestId, type, message });
  }

  async insertAuditLog(_tx: PoolClient, entry: ShowtimeRequestAuditLogEntry): Promise<void> {
    this.auditLogs.push(entry);
  }
}

const ACTIVE_DIST: AuthContext = {
  userId: '20',
  jti: 'j-20',
  role: 'DISTRIBUTOR',
  distributorStatus: 'ACTIVE',
};

const PENDING_DIST: AuthContext = {
  userId: '21',
  jti: 'j-21',
  role: 'DISTRIBUTOR',
  distributorStatus: 'PENDING_APPROVAL',
};

describe('UC12 & UC13 Showtime Request validation & service rules', () => {
  test('preferred_times JSON array serialization and parsing round-trips cleanly with fallback', () => {
    const serialized = serializePreferredTimes(['18:00', '20:30']);
    assert.equal(serialized, '["18:00","20:30"]');
    assert.deepEqual(parsePreferredTimes(serialized), ['18:00', '20:30']);
    assert.deepEqual(parsePreferredTimes('18:00, 20:30'), ['18:00', '20:30']);
    assert.deepEqual(parsePreferredTimes(null), []);
    assert.deepEqual(parsePreferredTimes('null'), []);
    assert.deepEqual(parsePreferredTimes('{}'), []);
    assert.deepEqual(parsePreferredTimes('{"a":1}'), []);
  });

  test('parseCreateShowtimeRequestInput validates dates, past date in Vietnam TZ, HH:mm times, screeningsPerDay, and strict keys', () => {
    const parsed = parseCreateShowtimeRequestInput(
      {
        movieId: '501',
        preferredStartDate: '2099-12-01',
        preferredEndDate: '2099-12-07',
        preferredTimes: ['18:00', '20:30', '18:00'],
        screeningsPerDay: 4,
        notes: '  Ưu tiên phòng IMAX  ',
      },
      '2026-12-08',
    );
    assert.deepEqual(parsed.preferredTimes, ['18:00', '20:30']);
    assert.equal(parsed.notes, 'Ưu tiên phòng IMAX');

    // Allows up to 20 preferredTimes (M5)
    const twentyTimes = Array.from({ length: 20 }, (_, i) => `${String(i).padStart(2, '0')}:00`);
    const parsed20 = parseCreateShowtimeRequestInput(
      {
        movieId: '501',
        preferredStartDate: '2099-12-01',
        preferredEndDate: '2099-12-07',
        preferredTimes: twentyTimes,
        screeningsPerDay: 20,
      },
      '2026-12-08',
    );
    assert.equal(parsed20.preferredTimes.length, 20);

    // B1: Rejects startDate in the past relative to Vietnam today
    assert.throws(
      () =>
        parseCreateShowtimeRequestInput(
          {
            movieId: '501',
            preferredStartDate: '2026-12-07',
            preferredEndDate: '2026-12-10',
            screeningsPerDay: 4,
          },
          '2026-12-08',
        ),
      (err: unknown) =>
        err instanceof ShowtimeRequestError &&
        err.code === 'VALIDATION_ERROR' &&
        err.fields?.includes('preferredStartDate'),
    );

    assert.throws(
      () =>
        parseCreateShowtimeRequestInput({
          movieId: '501',
          preferredStartDate: '2099-12-10',
          preferredEndDate: '2099-12-07',
          screeningsPerDay: 4,
        }),
      (err: unknown) => err instanceof ShowtimeRequestError && err.code === 'VALIDATION_ERROR',
    );

    assert.throws(
      () =>
        parseCreateShowtimeRequestInput({
          movieId: '501',
          preferredStartDate: '2099-12-01',
          preferredEndDate: '2099-12-07',
          preferredTimes: ['25:99'],
          screeningsPerDay: 4,
        }),
      (err: unknown) => err instanceof ShowtimeRequestError && err.code === 'VALIDATION_ERROR',
    );

    assert.throws(
      () =>
        parseCreateShowtimeRequestInput({
          movieId: '501',
          preferredStartDate: '2099-12-01',
          preferredEndDate: '2099-12-07',
          screeningsPerDay: 0,
        }),
      (err: unknown) => err instanceof ShowtimeRequestError && err.code === 'VALIDATION_ERROR',
    );

    assert.throws(
      () =>
        parseCreateShowtimeRequestInput({
          movieId: '501',
          preferredStartDate: '2099-12-01',
          preferredEndDate: '2099-12-07',
          preferredTimes: ['10:00', '14:00', '18:00'],
          screeningsPerDay: 2,
        }),
      (err: unknown) => err instanceof ShowtimeRequestError && err.code === 'VALIDATION_ERROR',
    );
  });

  test('parseListShowtimeRequestsQuery validates PageRequest and filters (M3)', () => {
    assert.deepEqual(parseListShowtimeRequestsQuery({}), { page: 1, size: 20, status: 'ALL' });
    assert.deepEqual(
      parseListShowtimeRequestsQuery({
        page: '2',
        size: '10',
        status: 'scheduled',
        dateFrom: '2026-12-01',
        dateTo: '2026-12-31',
      }),
      { page: 2, size: 10, status: 'SCHEDULED', dateFrom: '2026-12-01', dateTo: '2026-12-31' },
    );
    assert.throws(
      () => parseListShowtimeRequestsQuery({ page: '0' }),
      (err: unknown) => err instanceof ShowtimeRequestError && err.code === 'VALIDATION_ERROR',
    );
    assert.throws(
      () => parseListShowtimeRequestsQuery({ dateFrom: '2026-12-10', dateTo: '2026-12-01' }),
      (err: unknown) => err instanceof ShowtimeRequestError && err.code === 'VALIDATION_ERROR',
    );
  });

  test('parseSubmissionTypeFilter accepts ALL, MOVIE, SHOWTIME_REQUEST and rejects unknown', () => {
    assert.equal(parseSubmissionTypeFilter(undefined), 'ALL');
    assert.equal(parseSubmissionTypeFilter('SHOWTIME_REQUEST'), 'SHOWTIME_REQUEST');
    assert.throws(
      () => parseSubmissionTypeFilter('UNKNOWN'),
      (err: unknown) => err instanceof ShowtimeRequestError && err.code === 'VALIDATION_ERROR',
    );
  });

  test('blocks non-ACTIVE distributors with 403 DISTRIBUTOR_NOT_ACTIVE', async () => {
    const repo = new InMemoryShowtimeRequestRepo();
    const service = new ShowtimeRequestService(createStubPool(), repo);

    await assert.rejects(
      service.createShowtimeRequest(PENDING_DIST, {
        movieId: '1',
        preferredStartDate: '2099-12-01',
        preferredEndDate: '2099-12-07',
        screeningsPerDay: 3,
      }),
      (err: unknown) =>
        err instanceof ShowtimeRequestError &&
        err.status === 403 &&
        err.code === 'DISTRIBUTOR_NOT_ACTIVE',
    );
  });

  test('rejects unapproved film with 422 MOVIE_NOT_APPROVED and missing/other film with 404', async () => {
    const repo = new InMemoryShowtimeRequestRepo();
    repo.movies.set('501', {
      id: '501',
      distributor_id: '20',
      title: 'Pending Film',
      status: 'PENDING',
    });
    repo.movies.set('502', {
      id: '502',
      distributor_id: '99',
      title: 'Other Distributor Film',
      status: 'APPROVED',
    });
    const service = new ShowtimeRequestService(createStubPool(), repo);

    await assert.rejects(
      service.createShowtimeRequest(ACTIVE_DIST, {
        movieId: '501',
        preferredStartDate: '2099-12-01',
        preferredEndDate: '2099-12-07',
        screeningsPerDay: 3,
      }),
      (err: unknown) =>
        err instanceof ShowtimeRequestError &&
        err.status === 422 &&
        err.code === 'MOVIE_NOT_APPROVED',
    );

    await assert.rejects(
      service.createShowtimeRequest(ACTIVE_DIST, {
        movieId: '502',
        preferredStartDate: '2099-12-01',
        preferredEndDate: '2099-12-07',
        screeningsPerDay: 3,
      }),
      (err: unknown) =>
        err instanceof ShowtimeRequestError && err.status === 404 && err.code === 'MOVIE_NOT_FOUND',
    );
  });

  test('creates PENDING showtime request for APPROVED film, blocks overlapping PENDING (409), writes audit_log and notifies admins', async () => {
    const repo = new InMemoryShowtimeRequestRepo();
    repo.movies.set('503', {
      id: '503',
      distributor_id: '20',
      title: 'Approved Film',
      status: 'APPROVED',
    });
    const service = new ShowtimeRequestService(createStubPool(), repo);

    const created = await service.createShowtimeRequest(ACTIVE_DIST, {
      movieId: '503',
      preferredStartDate: '2099-12-01',
      preferredEndDate: '2099-12-07',
      preferredTimes: ['18:00', '20:30'],
      screeningsPerDay: 4,
      notes: 'Ưu tiên phòng chiếu lớn',
    });

    assert.equal(created.status, 'PENDING');
    assert.equal(created.request.movieTitle, 'Approved Film');
    assert.deepEqual(created.request.preferredTimes, ['18:00', '20:30']);
    assert.equal(repo.auditLogs.length, 1);
    assert.equal(repo.auditLogs[0]?.action, 'SHOWTIME_REQUEST_SUBMITTED');
    assert.equal(repo.notifications.length, 1);
    assert.equal(repo.notifications[0]?.type, 'SHOWTIME_REQUEST_SUBMITTED');
    assert.deepEqual(repo.notifications[0]?.adminIds, ['1', '2']);
    assert.ok(repo.notifications[0]?.message.includes('01/12/2099 đến 07/12/2099'));

    // B2: Overlapping PENDING request returns 409 DUPLICATE_SHOWTIME_REQUEST
    await assert.rejects(
      service.createShowtimeRequest(ACTIVE_DIST, {
        movieId: '503',
        preferredStartDate: '2099-12-05',
        preferredEndDate: '2099-12-10',
        screeningsPerDay: 2,
      }),
      (err: unknown) =>
        err instanceof ShowtimeRequestError &&
        err.status === 409 &&
        err.code === 'DUPLICATE_SHOWTIME_REQUEST',
    );

    const page = await service.listOwnShowtimeRequests(ACTIVE_DIST);
    assert.equal(page.items.length, 1);
    assert.equal(page.totalItems, 1);
    assert.equal(page.page, 1);
    assert.equal(page.size, 20);

    const submissions = await service.listOwnSubmissions(ACTIVE_DIST, 'SHOWTIME_REQUEST');
    assert.equal(submissions.length, 1);
    assert.equal(submissions[0]?.type, 'SHOWTIME_REQUEST');
  });
});
