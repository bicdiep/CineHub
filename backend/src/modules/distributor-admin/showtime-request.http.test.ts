import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import type { RequestHandler } from 'express';
import type { Pool, PoolClient } from 'pg';
import type { AuthContext } from '../accounts-permissions/accounts.types.js';
import type {
  IShowtimeRequestRepository,
  InsertShowtimeRequestParams,
  OwnMovieForRequestRow,
} from './showtime-request.repository.js';
import {
  createShowtimeRequestRouter,
  showtimeRequestErrorHandler,
} from './showtime-request.routes.js';
import { ShowtimeRequestService } from './showtime-request.service.js';
import { parsePreferredTimes } from './showtime-request.types.js';
import type {
  DistributorSubmissionItem,
  ShowtimeRequestItem,
  ShowtimeRequestListQuery,
  ShowtimeRequestPage,
  SubmissionTypeFilter,
} from './showtime-request.types.js';

const ACCOUNTS_BY_TOKEN: Record<string, AuthContext> = {
  active: { userId: '20', jti: 'j-20', role: 'DISTRIBUTOR', distributorStatus: 'ACTIVE' },
  pending: {
    userId: '21',
    jti: 'j-21',
    role: 'DISTRIBUTOR',
    distributorStatus: 'PENDING_APPROVAL',
  },
  customer: { userId: '23', jti: 'j-23', role: 'CUSTOMER', distributorStatus: null },
};

function createStubPool(): Pool {
  const client = {
    query: async () => ({ rows: [] }),
    release: () => undefined,
  } as unknown as PoolClient;
  return { connect: async () => client } as unknown as Pool;
}

class StubShowtimeRepo implements IShowtimeRequestRepository {
  movies = new Map<string, OwnMovieForRequestRow>([
    ['501', { id: '501', distributor_id: '20', title: 'Dune 3', status: 'APPROVED' }],
    ['502', { id: '502', distributor_id: '20', title: 'Draft Film', status: 'PENDING' }],
  ]);
  requests = new Map<string, ShowtimeRequestItem>();
  nextId = 900;

  async findOwnMovieForRequest(_db: unknown, distributorId: string, movieId: string) {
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

  async insertShowtimeRequest(_tx: PoolClient, params: InsertShowtimeRequestParams) {
    const id = String(++this.nextId);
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

  async findShowtimeRequestById(_db: unknown, distributorId: string, requestId: string) {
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
      return movie?.distributor_id === distributorId;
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
    const out: DistributorSubmissionItem[] = [];
    if (type === 'ALL' || type === 'MOVIE') {
      for (const m of this.movies.values()) {
        if (m.distributor_id === distributorId) {
          out.push({
            id: m.id,
            type: 'MOVIE',
            movieId: m.id,
            title: m.title,
            status: m.status,
            decisionDate: null,
            rejectionReason: null,
            reviewerName: null,
            createdAt: '2026-12-01T08:00:00+07:00',
          });
        }
      }
    }
    if (type === 'ALL' || type === 'SHOWTIME_REQUEST') {
      for (const req of this.requests.values()) {
        const movie = this.movies.get(req.movieId);
        if (movie?.distributor_id === distributorId) {
          out.push({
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
    return out;
  }

  async listActiveAdminIds() {
    return ['1'];
  }
  async insertAdminNotifications() {}
  async insertAuditLog() {}
}

describe('UC12 & UC13 Showtime Request HTTP routes', () => {
  let server: Server;
  let baseUrl = '';

  before(async () => {
    const repo = new StubShowtimeRepo();
    const service = new ShowtimeRequestService(createStubPool(), repo);

    const authenticate: RequestHandler = (req, res, next) => {
      const token = req.header('x-test-auth');
      if (!token || !ACCOUNTS_BY_TOKEN[token]) {
        res.status(401).json({ error: { code: 'SESSION_INVALID', message: 'Unauthorized' } });
        return;
      }
      req.auth = ACCOUNTS_BY_TOKEN[token];
      next();
    };
    const requireCsrf: RequestHandler = (req, res, next) => {
      if (req.header('x-csrf-token') !== 'ok') {
        res.status(403).json({ error: { code: 'CSRF_INVALID', message: 'CSRF invalid' } });
        return;
      }
      next();
    };
    const requireRole =
      (role: AuthContext['role']): RequestHandler =>
      (req, res, next) => {
        if (!req.auth || req.auth.role !== role) {
          res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Forbidden' } });
          return;
        }
        next();
      };

    const app = express();
    app.use(express.json());
    app.use(
      '/api/v1',
      createShowtimeRequestRouter(service, { authenticate, requireCsrf, requireRole }),
    );
    app.use(showtimeRequestErrorHandler);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  test('enforces auth, role, CSRF, and ACTIVE distributor status', async () => {
    const unauth = await fetch(`${baseUrl}/distributor/showtime-requests`);
    assert.equal(unauth.status, 401);

    const customer = await fetch(`${baseUrl}/distributor/showtime-requests`, {
      headers: { 'x-test-auth': 'customer' },
    });
    assert.equal(customer.status, 403);

    const pending = await fetch(`${baseUrl}/distributor/showtime-requests`, {
      headers: { 'x-test-auth': 'pending' },
    });
    assert.equal(pending.status, 403);
    assert.equal((await pending.json()).error.code, 'DISTRIBUTOR_NOT_ACTIVE');

    const noCsrf = await fetch(`${baseUrl}/distributor/showtime-requests`, {
      method: 'POST',
      headers: { 'x-test-auth': 'active', 'content-type': 'application/json' },
      body: JSON.stringify({
        movieId: '501',
        preferredStartDate: '2099-12-01',
        preferredEndDate: '2099-12-07',
        screeningsPerDay: 4,
      }),
    });
    assert.equal(noCsrf.status, 403);
  });

  test('creates showtime request (201), rejects unapproved film (422), rejects duplicate pending (409), and lists paged requests & submissions', async () => {
    const unapproved = await fetch(`${baseUrl}/distributor/showtime-requests`, {
      method: 'POST',
      headers: {
        'x-test-auth': 'active',
        'x-csrf-token': 'ok',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        movieId: '502',
        preferredStartDate: '2099-12-01',
        preferredEndDate: '2099-12-07',
        preferredTimes: ['18:00'],
        screeningsPerDay: 3,
      }),
    });
    assert.equal(unapproved.status, 422);
    assert.equal((await unapproved.json()).error.code, 'MOVIE_NOT_APPROVED');

    const created = await fetch(`${baseUrl}/distributor/showtime-requests`, {
      method: 'POST',
      headers: {
        'x-test-auth': 'active',
        'x-csrf-token': 'ok',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        movieId: '501',
        preferredStartDate: '2099-12-01',
        preferredEndDate: '2099-12-07',
        preferredTimes: ['18:00', '20:30'],
        screeningsPerDay: 4,
        notes: 'Ưu tiên phòng chiếu lớn',
      }),
    });
    assert.equal(created.status, 201);
    const createdBody = await created.json();
    assert.equal(createdBody.data.status, 'PENDING');
    assert.equal(createdBody.data.request.movieTitle, 'Dune 3');

    const duplicate = await fetch(`${baseUrl}/distributor/showtime-requests`, {
      method: 'POST',
      headers: {
        'x-test-auth': 'active',
        'x-csrf-token': 'ok',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        movieId: '501',
        preferredStartDate: '2099-12-03',
        preferredEndDate: '2099-12-10',
        screeningsPerDay: 2,
      }),
    });
    assert.equal(duplicate.status, 409);
    assert.equal((await duplicate.json()).error.code, 'DUPLICATE_SHOWTIME_REQUEST');

    const listRes = await fetch(`${baseUrl}/distributor/showtime-requests?page=1&size=20`, {
      headers: { 'x-test-auth': 'active' },
    });
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.items.length, 1);
    assert.equal(listBody.page, 1);
    assert.equal(listBody.size, 20);
    assert.equal(listBody.totalItems, 1);
    assert.equal(listBody.counts.PENDING, 1);

    const submissionsRes = await fetch(`${baseUrl}/distributor/submissions?type=ALL`, {
      headers: { 'x-test-auth': 'active' },
    });
    assert.equal(submissionsRes.status, 200);
    const subBody = await submissionsRes.json();
    assert.equal(subBody.data.length, 3);
  });
});
