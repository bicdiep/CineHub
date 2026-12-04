import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { Pool, PoolClient } from 'pg';
import { AccountsError } from '../accounts-permissions/accounts.types.js';
import { ApprovalController } from './approval.controller.js';
import { ApprovalPolicy } from './approval.policy.js';
import { formatVietnamIso, PgApprovalRepository } from './approval.repository.js';
import type {
  AuditLogEntry,
  IApprovalRepository,
  LockedDistributorRow,
  LockedMovieRow,
  NotificationEntry,
} from './approval.repository.js';
import { approvalErrorHandler, createApprovalRouter } from './approval.routes.js';
import type { ApprovalAuthGuards } from './approval.routes.js';
import { ApprovalService } from './approval.service.js';
import { ApprovalError } from './approval.types.js';
import type {
  AdminDistributorItem,
  AdminMovieItem,
  DistributorApprovalStatus,
  FilmApprovalStatus,
  IAccountsDistributorAdmin,
  ReviewAction,
} from './approval.types.js';

const isApprovalError = (status: number, code: string) => (err: unknown) =>
  err instanceof ApprovalError && err.status === status && err.code === code;

describe('formatVietnamIso (SAD v1.1 §4.0 +07:00 offset)', () => {
  test('formats UTC instants into Asia/Ho_Chi_Minh ISO 8601 with +07:00 and preserves exact epoch', () => {
    const d1 = new Date('2026-11-16T10:00:00.000Z');
    const s1 = formatVietnamIso(d1);
    assert.equal(s1, '2026-11-16T17:00:00.000+07:00');
    assert.equal(new Date(s1).getTime(), d1.getTime());

    // Rollover across midnight, month end, and year end into next day/month/year in +07:00
    const d2 = new Date('2026-11-30T18:05:09.007Z');
    const s2 = formatVietnamIso(d2);
    assert.equal(s2, '2026-12-01T01:05:09.007+07:00');
    assert.equal(new Date(s2).getTime(), d2.getTime());

    const d3 = new Date('2026-12-31T17:00:00.045Z');
    const s3 = formatVietnamIso(d3);
    assert.equal(s3, '2027-01-01T00:00:00.045+07:00');
    assert.equal(new Date(s3).getTime(), d3.getTime());
  });

  test('accepts ISO date strings and rejects invalid timestamps', () => {
    assert.equal(formatVietnamIso('2026-11-27T06:02:39.500Z'), '2026-11-27T13:02:39.500+07:00');
    assert.throws(() => formatVietnamIso('not-a-date'), RangeError);
  });
});

describe('ApprovalPolicy (SAD v1.1 §4.4.2)', () => {
  const policy = new ApprovalPolicy();

  test('parses PageRequest defaults (page=1, size=20) and rejects unknown/legacy limit param', () => {
    assert.deepEqual(policy.parseListDistributorsQuery({}), {
      status: 'PENDING_APPROVAL',
      page: 1,
      size: 20,
    });
    assert.deepEqual(policy.parseListMoviesQuery({ status: 'APPROVED', page: '2', size: '15' }), {
      status: 'APPROVED',
      page: 2,
      size: 15,
    });
    assert.throws(
      () => policy.parseListDistributorsQuery({ limit: '10' }),
      isApprovalError(400, 'VALIDATION_ERROR'),
    );
    assert.throws(
      () => policy.parseListMoviesQuery({ page: '0', size: '101' }),
      isApprovalError(400, 'VALIDATION_ERROR'),
    );
    assert.throws(
      () => policy.parseListMoviesQuery({ status: 'DRAFT' }),
      isApprovalError(400, 'VALIDATION_ERROR'),
    );
  });

  test('enforces mandatory trimmed reason on REJECT and clears reason on APPROVE', () => {
    assert.deepEqual(policy.validateReviewDecision({ action: 'APPROVE', reason: 'ignored' }), {
      action: 'APPROVE',
      rejectionReason: null,
    });
    assert.deepEqual(
      policy.validateReviewDecision({ action: 'REJECT', reason: '  Thiếu hồ sơ  ' }),
      {
        action: 'REJECT',
        rejectionReason: 'Thiếu hồ sơ',
      },
    );
    assert.throws(
      () => policy.validateReviewDecision({ action: 'REJECT', reason: '   ' }),
      isApprovalError(400, 'REJECTION_REASON_MANDATORY'),
    );
    assert.throws(
      () => policy.validateReviewDecision({ action: 'REQUEST_INFO' }),
      isApprovalError(400, 'VALIDATION_ERROR'),
    );
  });

  test('enforces distributor and movie review preconditions', () => {
    assert.throws(
      () => policy.assertDistributorReviewable(null),
      isApprovalError(404, 'DISTRIBUTOR_NOT_FOUND'),
    );
    assert.throws(
      () =>
        policy.assertDistributorReviewable({
          user_id: '5',
          company_name: 'Co',
          approval_status: 'ACTIVE',
        }),
      isApprovalError(409, 'ALREADY_REVIEWED'),
    );
    assert.throws(
      () =>
        policy.assertMovieReviewable({
          id: '10',
          distributor_id: '5',
          title: 'Draft',
          status: 'DRAFT',
          distributor_status: 'ACTIVE',
        }),
      isApprovalError(404, 'MOVIE_NOT_FOUND'),
    );
    assert.throws(
      () =>
        policy.assertMovieReviewable({
          id: '10',
          distributor_id: '5',
          title: 'Pending Dist Film',
          status: 'PENDING',
          distributor_status: 'PENDING_APPROVAL',
        }),
      isApprovalError(403, 'DISTRIBUTOR_NOT_ACTIVE'),
    );
  });
});

describe('PgApprovalRepository row mapping & SQL boundary', () => {
  test('maps distributor and movie rows with +07:00 timestamps, sanitized URLs, and zero releaseDate', async () => {
    const repo = new PgApprovalRepository();
    const fakeDb = {
      async query(sql: string) {
        if (sql.includes('FROM movies m')) {
          assert.equal(
            sql.includes('release_date'),
            false,
            'MOVIE_SELECT must not select release_date',
          );
          if (sql.includes('count(*)')) {
            return { rows: [{ pending: '1', approved: '0', rejected: '0' }] };
          }
          return {
            rows: [
              {
                id: '9',
                distributor_id: '3',
                distributor_name: 'Sao Mai Films',
                distributor_email: 'dist@example.test',
                title: 'Đêm Phương Nam',
                synopsis: 'Tóm tắt phim.',
                duration_min: 118,
                poster_path: '/uploads/posters/9.jpg',
                trailer_url: 'javascript:alert(1)',
                genres: ['Tâm Lý'],
                status: 'PENDING',
                rejection_reason: null,
                reviewed_by: null,
                reviewed_by_name: null,
                reviewed_at: null,
                created_at: new Date('2026-11-27T01:00:00.000Z'),
                updated_at: new Date('2026-11-27T02:30:00.000Z'),
              },
            ],
          };
        }
        throw new Error('Unexpected SQL: ' + sql);
      },
    } as unknown as Pool;

    const { items, counts } = await repo.listMoviesForReview(fakeDb, 'PENDING', 20, 0);
    assert.equal(items.length, 1);
    assert.equal('releaseDate' in (items[0] as unknown as Record<string, unknown>), false);
    assert.equal(items[0]!.posterUrl, '/uploads/posters/9.jpg');
    assert.equal(items[0]!.trailerUrl, null);
    assert.equal(items[0]!.createdAt, '2026-11-27T08:00:00.000+07:00');
    assert.equal(items[0]!.updatedAt, '2026-11-27T09:30:00.000+07:00');
    assert.deepEqual(counts, { PENDING: 1, APPROVED: 0, REJECTED: 0 });
  });

  test('updateMovieDecision enforces WHERE id = $1 AND status = PENDING RETURNING reviewed_at', async () => {
    const repo = new PgApprovalRepository();
    const reviewedAt = new Date('2026-11-27T05:00:00.000Z');
    let matchRow = true;
    const fakeTx = {
      async query(sql: string, params: unknown[]) {
        assert.match(sql, /UPDATE\s+movies/i);
        assert.match(sql, /WHERE\s+id\s*=\s*\$1\s+AND\s+status\s*=\s*'PENDING'/i);
        assert.match(sql, /RETURNING\s+reviewed_at/i);
        assert.deepEqual(params, ['25', 'APPROVED', null, '1']);
        return { rows: matchRow ? [{ reviewed_at: reviewedAt }] : [] };
      },
    } as unknown as PoolClient;

    assert.deepEqual(await repo.updateMovieDecision(fakeTx, '25', 'APPROVED', null, '1'), {
      reviewedAt,
    });
    matchRow = false;
    assert.equal(await repo.updateMovieDecision(fakeTx, '25', 'APPROVED', null, '1'), undefined);
  });
});

describe('ApprovalController & ApprovalService transaction orchestration over HTTP', () => {
  const events: string[] = [];
  let gatewayError: unknown = null;
  let forceStaleMovieUpdate = false;
  let distributorStatus: DistributorApprovalStatus = 'PENDING_APPROVAL';
  let movieStatus: FilmApprovalStatus = 'PENDING';
  let server: Server;
  let baseUrl = '';

  const txMarker = {
    async query(sql: string) {
      const normalized = sql.trim().split(/\s+/)[0]!.toUpperCase();
      if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
        events.push(`TX:${normalized}`);
      }
      return { rows: [] };
    },
    release() {
      events.push('TX:RELEASE');
    },
  } as unknown as PoolClient;

  const fakePool = {
    async connect() {
      events.push('POOL:CONNECT');
      return txMarker;
    },
  } as unknown as Pool;

  const fakeAccountsGateway: IAccountsDistributorAdmin = {
    async setDistributorStatus(
      distributorId: string,
      decision: ReviewAction,
      reviewerId: string,
      reason: string | null,
      tx: PoolClient,
    ) {
      assert.equal(tx, txMarker, 'must execute inside caller PoolClient transaction');
      events.push(
        `ACCOUNTS:setDistributorStatus(${distributorId},${decision},${reviewerId},${reason ?? 'null'})`,
      );
      if (gatewayError) {
        throw gatewayError;
      }
      distributorStatus = decision === 'APPROVE' ? 'ACTIVE' : 'REJECTED';
      return {
        approvalStatus: distributorStatus,
        reviewedAt: new Date('2026-11-27T07:00:00.000Z'),
      };
    },
  };

  const fakeRepo: IApprovalRepository = {
    async listDistributors(_db, status, size, offset) {
      events.push(`REPO:listDistributors(${status},${size},${offset})`);
      const item: AdminDistributorItem = {
        userId: '12',
        email: 'dist@example.test',
        fullName: 'Nguyễn Minh Khôi',
        phone: '0909123456',
        companyName: 'Sao Mai Studio',
        representativeName: 'Nguyễn Minh Khôi',
        taxCode: '0319888777',
        approvalStatus: distributorStatus,
        rejectionReason: null,
        reviewedBy: distributorStatus === 'PENDING_APPROVAL' ? null : '1',
        reviewedByName: distributorStatus === 'PENDING_APPROVAL' ? null : 'Admin',
        reviewedAt:
          distributorStatus === 'PENDING_APPROVAL' ? null : '2026-11-27T14:00:00.000+07:00',
        createdAt: '2026-11-27T10:00:00.000+07:00',
      };
      const items = distributorStatus === status ? [item] : [];
      return {
        items,
        counts: {
          PENDING_APPROVAL: distributorStatus === 'PENDING_APPROVAL' ? 1 : 0,
          ACTIVE: distributorStatus === 'ACTIVE' ? 1 : 0,
          REJECTED: distributorStatus === 'REJECTED' ? 1 : 0,
        },
      };
    },
    async findDistributorById(_db, userId) {
      if (userId !== '12') return null;
      return {
        userId: '12',
        email: 'dist@example.test',
        fullName: 'Nguyễn Minh Khôi',
        phone: '0909123456',
        companyName: 'Sao Mai Studio',
        representativeName: 'Nguyễn Minh Khôi',
        taxCode: '0319888777',
        approvalStatus: distributorStatus,
        rejectionReason: null,
        reviewedBy: distributorStatus === 'PENDING_APPROVAL' ? null : '1',
        reviewedByName: distributorStatus === 'PENDING_APPROVAL' ? null : 'Admin',
        reviewedAt:
          distributorStatus === 'PENDING_APPROVAL' ? null : '2026-11-27T14:00:00.000+07:00',
        createdAt: '2026-11-27T10:00:00.000+07:00',
      };
    },
    async lockDistributorForReview(tx, userId): Promise<LockedDistributorRow | null> {
      assert.equal(tx, txMarker);
      events.push(`REPO:lockDistributorForReview(${userId})`);
      if (userId !== '12') return null;
      return {
        user_id: '12',
        company_name: 'Sao Mai Studio',
        approval_status: distributorStatus,
      };
    },
    async listMoviesForReview(_db, status, size, offset) {
      events.push(`REPO:listMoviesForReview(${status},${size},${offset})`);
      const movie: AdminMovieItem = {
        id: '25',
        distributorId: '12',
        distributorName: 'Sao Mai Studio',
        distributorEmail: 'dist@example.test',
        title: 'Chuyến Tàu Đêm',
        synopsis: 'Nội dung tóm tắt.',
        durationMin: 118,
        posterUrl: '/uploads/posters/25.jpg',
        trailerUrl: 'https://example.test/watch',
        genres: ['Tâm Lý'],
        status: movieStatus,
        rejectionReason: null,
        reviewedBy: movieStatus === 'PENDING' ? null : '1',
        reviewedByName: movieStatus === 'PENDING' ? null : 'Admin',
        reviewedAt: movieStatus === 'PENDING' ? null : '2026-11-27T14:05:00.000+07:00',
        createdAt: '2026-11-27T11:00:00.000+07:00',
        updatedAt: '2026-11-27T11:00:00.000+07:00',
      };
      return {
        items: movieStatus === status ? [movie] : [],
        counts: {
          PENDING: movieStatus === 'PENDING' ? 1 : 0,
          APPROVED: movieStatus === 'APPROVED' ? 1 : 0,
          REJECTED: movieStatus === 'REJECTED' ? 1 : 0,
        },
      };
    },
    async findMovieForReviewById(_db, movieId) {
      if (movieId !== '25') return null;
      return {
        id: '25',
        distributorId: '12',
        distributorName: 'Sao Mai Studio',
        distributorEmail: 'dist@example.test',
        title: 'Chuyến Tàu Đêm',
        synopsis: 'Nội dung tóm tắt.',
        durationMin: 118,
        posterUrl: '/uploads/posters/25.jpg',
        trailerUrl: 'https://example.test/watch',
        genres: ['Tâm Lý'],
        status: movieStatus,
        rejectionReason: null,
        reviewedBy: movieStatus === 'PENDING' ? null : '1',
        reviewedByName: movieStatus === 'PENDING' ? null : 'Admin',
        reviewedAt: movieStatus === 'PENDING' ? null : '2026-11-27T14:05:00.000+07:00',
        createdAt: '2026-11-27T11:00:00.000+07:00',
        updatedAt: '2026-11-27T11:00:00.000+07:00',
      };
    },
    async lockMovieForReview(tx, movieId): Promise<LockedMovieRow | null> {
      assert.equal(tx, txMarker);
      if (movieId !== '25') return null;
      return {
        id: '25',
        distributor_id: '12',
        title: 'Chuyến Tàu Đêm',
        status: movieStatus,
        distributor_status: 'ACTIVE',
      };
    },
    async updateMovieDecision(tx, movieId, status) {
      assert.equal(tx, txMarker);
      events.push(`REPO:updateMovieDecision(${movieId},${status})`);
      if (forceStaleMovieUpdate || movieStatus !== 'PENDING') {
        return undefined;
      }
      movieStatus = status;
      return { reviewedAt: new Date('2026-11-27T07:05:00.000Z') };
    },
    async listShowtimeRequests() {
      return {
        items: [],
        counts: { PENDING: 0, ACCEPTED: 0, SCHEDULED: 0, REJECTED: 0 },
      };
    },
    async findShowtimeRequestById() {
      return null;
    },
    async findLinkedShowtimesByRequestId() {
      return [];
    },
    async lockShowtimeRequestForReview() {
      return null;
    },
    async updateShowtimeRequestDecision() {
      return undefined;
    },
    async insertAuditLog(tx, entry: AuditLogEntry) {
      assert.equal(tx, txMarker);
      events.push(`REPO:insertAuditLog(${entry.action})`);
    },
    async insertNotification(tx, entry: NotificationEntry) {
      assert.equal(tx, txMarker);
      events.push(`REPO:insertNotification(${entry.type})`);
    },
  };

  const fakeGuards: ApprovalAuthGuards = {
    authenticate(req: Request, _res: Response, next: NextFunction) {
      req.auth = { userId: '1', jti: 'jti-1', role: 'ADMIN', distributorStatus: null };
      next();
    },
    requireCsrf(_req: Request, _res: Response, next: NextFunction) {
      next();
    },
    requireRole() {
      return (_req: Request, _res: Response, next: NextFunction) => next();
    },
  };

  before(async () => {
    const service = new ApprovalService(fakePool, fakeRepo, fakeAccountsGateway);
    const controller = new ApprovalController(service);
    const app = express();
    app.use(express.json());
    app.use('/api/v1', createApprovalRouter(controller, fakeGuards));
    app.use(approvalErrorHandler);
    app.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      void _next;
      res.status(500).json({ error: { code: 'INTERNAL_ERROR' } });
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('GET /admin/distributors & /admin/movies return Page<T> { items, page, size, totalItems, counts } and reject legacy limit', async () => {
    events.length = 0;
    const distRes = await fetch(
      `${baseUrl}/api/v1/admin/distributors?status=PENDING_APPROVAL&page=1&size=15`,
    );
    assert.equal(distRes.status, 200);
    assert.equal(distRes.headers.get('cache-control'), 'no-store');
    const distBody = await distRes.json();
    assert.equal(distBody.page, 1);
    assert.equal(distBody.size, 15);
    assert.equal(distBody.totalItems, 1);
    assert.equal(distBody.items.length, 1);
    assert.equal('data' in distBody, false);
    assert.equal('meta' in distBody, false);
    assert.match(distBody.items[0].createdAt, /\+07:00$/);

    const legacyLimit = await fetch(`${baseUrl}/api/v1/admin/distributors?limit=10`);
    assert.equal(legacyLimit.status, 400);
    assert.equal((await legacyLimit.json()).error.code, 'VALIDATION_ERROR');

    const movieRes = await fetch(`${baseUrl}/api/v1/admin/movies`);
    assert.equal(movieRes.status, 200);
    const movieBody = await movieRes.json();
    assert.equal(movieBody.page, 1);
    assert.equal(movieBody.size, 20);
    assert.equal(movieBody.totalItems, 1);
    assert.equal('releaseDate' in movieBody.items[0], false);
    assert.match(movieBody.items[0].createdAt, /\+07:00$/);
    assert.match(movieBody.items[0].updatedAt, /\+07:00$/);
  });

  test('PATCH /admin/distributors/:id/review rolls back cleanly if IAccountsDistributorAdmin fails, then commits lock -> setDistributorStatus -> audit -> notification in one tx', async () => {
    events.length = 0;
    distributorStatus = 'PENDING_APPROVAL';
    gatewayError = new Error('simulated accounts gateway failure');

    const failedRes = await fetch(`${baseUrl}/api/v1/admin/distributors/12/review`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE' }),
    });
    assert.equal(failedRes.status, 500);
    assert.deepEqual(events, [
      'POOL:CONNECT',
      'TX:BEGIN',
      'REPO:lockDistributorForReview(12)',
      'ACCOUNTS:setDistributorStatus(12,APPROVE,1,null)',
      'TX:ROLLBACK',
      'TX:RELEASE',
    ]);

    events.length = 0;
    gatewayError = null;
    const okRes = await fetch(`${baseUrl}/api/v1/admin/distributors/12/review`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE' }),
    });
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.data.approvalStatus, 'ACTIVE');
    assert.match(okBody.data.reviewedAt, /\+07:00$/);
    assert.deepEqual(events, [
      'POOL:CONNECT',
      'TX:BEGIN',
      'REPO:lockDistributorForReview(12)',
      'ACCOUNTS:setDistributorStatus(12,APPROVE,1,null)',
      'REPO:insertAuditLog(DISTRIBUTOR_APPROVED)',
      'REPO:insertNotification(DISTRIBUTOR_APPROVED)',
      'TX:COMMIT',
      'TX:RELEASE',
    ]);
  });

  test('translates AccountsError from IAccountsDistributorAdmin into ApprovalError HTTP responses with rollback', async () => {
    for (const [accErr, expectedStatus, expectedCode] of [
      [new AccountsError(409, 'ALREADY_REVIEWED'), 409, 'ALREADY_REVIEWED'],
      [new AccountsError(400, 'REJECTION_REASON_MANDATORY'), 400, 'REJECTION_REASON_MANDATORY'],
      [new AccountsError(404, 'DISTRIBUTOR_NOT_FOUND'), 404, 'DISTRIBUTOR_NOT_FOUND'],
      [new AccountsError(400, 'VALIDATION_FAILED'), 400, 'VALIDATION_ERROR'],
    ] as const) {
      events.length = 0;
      distributorStatus = 'PENDING_APPROVAL';
      gatewayError = accErr;

      const res = await fetch(`${baseUrl}/api/v1/admin/distributors/12/review`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'REJECT', reason: 'Lý do hợp lệ' }),
      });
      assert.equal(res.status, expectedStatus);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const body = await res.json();
      assert.equal(body.error.code, expectedCode);
      assert.equal(typeof body.error.message, 'string');
      assert.ok(body.error.message.length > 0);
      assert.deepEqual(events, [
        'POOL:CONNECT',
        'TX:BEGIN',
        'REPO:lockDistributorForReview(12)',
        'ACCOUNTS:setDistributorStatus(12,REJECT,1,Lý do hợp lệ)',
        'TX:ROLLBACK',
        'TX:RELEASE',
      ]);
    }
    gatewayError = null;
  });

  test('PATCH /admin/movies/:id/review returns 409 ALREADY_REVIEWED and rolls back if updateMovieDecision returns undefined', async () => {
    events.length = 0;
    movieStatus = 'PENDING';
    forceStaleMovieUpdate = true;

    const res = await fetch(`${baseUrl}/api/v1/admin/movies/25/review`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE' }),
    });
    assert.equal(res.status, 409);
    const body = await res.json();
    assert.equal(body.error.code, 'ALREADY_REVIEWED');
    assert.ok(body.error.message);
    assert.deepEqual(events, [
      'POOL:CONNECT',
      'TX:BEGIN',
      'REPO:updateMovieDecision(25,APPROVED)',
      'TX:ROLLBACK',
      'TX:RELEASE',
    ]);
    forceStaleMovieUpdate = false;
  });
});
