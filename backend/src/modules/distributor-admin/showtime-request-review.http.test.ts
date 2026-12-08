import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import bcrypt from 'bcrypt';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import pg from 'pg';
import { createAccountsModule } from '../accounts-permissions/accounts.module.js';
import type { AccountsModule } from '../accounts-permissions/accounts.module.js';
import type {
  AccountsConfig,
  SessionRevocationHook,
} from '../accounts-permissions/accounts.types.js';
import { createDistributorAdminModule } from './distributor-admin.module.js';

const url = process.env.TEST_DATABASE_URL;
const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'CorrectHorse1';
const VN_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+07:00$/;

const accountsConfig: AccountsConfig = {
  jwtSecret: 'j'.repeat(40),
  jwtIssuer: 'cinehub-test',
  jwtAudience: 'cinehub-web',
  csrfSecret: 'c'.repeat(40),
  sessionTtlSeconds: 3600,
  bcryptCost: 4,
};

const noopRevocation: SessionRevocationHook = {
  async releaseHoldsOfSession(): Promise<void> {
    return undefined;
  },
};

interface AuthSession {
  userId: string;
  cookie: string;
  csrf: string;
}

if (!url) {
  test(
    'Showtime Request Review HTTP API (PostgreSQL)',
    { skip: 'TEST_DATABASE_URL is not set' },
    () => {},
  );
} else {
  describe('Showtime Request Review HTTP API (UC19)', { concurrency: false }, () => {
    const schema = 'uc19_http_' + randomUUID().replaceAll('-', '');
    let adminPool: pg.Pool;
    let pool: pg.Pool;
    let accounts: AccountsModule;
    let server: Server;
    let baseUrl = '';

    let adminSession: AuthSession;
    let customerSession: AuthSession;
    let distributorSession: AuthSession;
    let validPendingReqId: string;
    let unapprovedMovieReqId: string;
    let suspendedDistReqId: string;
    let roomId: string;

    async function call(
      method: string,
      path: string,
      opts: {
        body?: unknown;
        cookie?: string;
        csrf?: string;
        origin?: string | null;
      } = {},
    ) {
      const headers: Record<string, string> = {};
      if (opts.body !== undefined) headers['content-type'] = 'application/json';
      if (opts.cookie) headers.cookie = opts.cookie;
      if (opts.csrf) headers['x-csrf-token'] = opts.csrf;
      const origin = opts.origin === undefined ? ORIGIN : opts.origin;
      if (origin) headers.origin = origin;

      const res = await fetch(baseUrl + path, {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });
      const text = await res.text();
      const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
      return {
        status: res.status,
        body: isJson && text ? JSON.parse(text) : undefined,
        headers: res.headers,
      };
    }

    async function login(email: string): Promise<AuthSession> {
      const res = await call('POST', '/api/v1/auth/login', {
        body: { email, password: PASSWORD },
      });
      assert.equal(res.status, 200);
      const setCookie = res.headers.getSetCookie()[0];
      assert.ok(setCookie);
      return {
        userId: String(res.body.user.id),
        cookie: setCookie.split(';')[0]!,
        csrf: String(res.body.csrfToken),
      };
    }

    before(async () => {
      if (!/test/i.test(new URL(url).pathname)) {
        throw new Error('Use an explicitly named test database');
      }
      adminPool = new pg.Pool({ connectionString: url, max: 1 });
      await adminPool.query('CREATE SCHEMA ' + schema);
      pool = new pg.Pool({ connectionString: url, options: '-c search_path=' + schema, max: 10 });

      const schemaSql = await readFile(
        new URL('./test-fixtures/showtime-request-schema.sql', import.meta.url),
        'utf8',
      );
      await pool.query(schemaSql);

      accounts = createAccountsModule({
        pool,
        config: accountsConfig,
        allowedOrigins: [ORIGIN],
        secureCookies: false,
        revocation: noopRevocation,
      });
      const distributorAdmin = createDistributorAdminModule({ pool, accounts });

      const app = express();
      app.disable('x-powered-by');
      app.use(express.json({ limit: '1mb' }));
      app.use(accounts.originGuard);
      app.use('/api/v1/auth', accounts.router);
      app.use('/api/v1', distributorAdmin.router);
      app.use((_req, res) => {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
      });
      app.use(accounts.errorHandler);
      app.use(distributorAdmin.errorHandler);
      app.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
        void _next;
        res
          .status(500)
          .json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
      });

      await new Promise<void>((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
          baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
          resolve();
        });
      });
    });

    beforeEach(async () => {
      await pool.query(
        'TRUNCATE audit_log, notifications, showtimes, showtime_requests, system_settings, room_seat_layouts, rooms, movie_genres, movies, genres, distributor_profiles, login_attempts, sessions, users RESTART IDENTITY CASCADE',
      );
      const hash = await bcrypt.hash(PASSWORD, 4);
      const inserted = await pool.query<{ id: string; email: string }>(
        `INSERT INTO users(role, full_name, email, phone, password_hash, status) VALUES
         ('ADMIN', 'Admin User', 'admin@example.com', '0900000001', $1, 'ACTIVE'),
         ('CUSTOMER', 'Customer User', 'customer@example.com', '0900000002', $1, 'ACTIVE'),
         ('DISTRIBUTOR', 'Active Dist', 'active-dist@example.com', '0900000003', $1, 'ACTIVE'),
         ('DISTRIBUTOR', 'Suspended Dist', 'sus-dist@example.com', '0900000004', $1, 'SUSPENDED')
         RETURNING id::text AS id, email`,
        [hash],
      );
      const idByEmail = new Map(inserted.rows.map((r) => [r.email, r.id]));
      const adminId = idByEmail.get('admin@example.com')!;
      const activeDistId = idByEmail.get('active-dist@example.com')!;
      const susDistId = idByEmail.get('sus-dist@example.com')!;

      await pool.query(
        `INSERT INTO distributor_profiles(
           user_id, company_name, representative_name, tax_code,
           approval_status, reviewed_by, reviewed_at
         ) VALUES
         ($1, 'Active Films JSC', 'Active Dist', '0101010101', 'ACTIVE', $3, now()),
         ($2, 'Suspended Studio LLC', 'Suspended Dist', '0202020202', 'ACTIVE', $3, now())`,
        [activeDistId, susDistId, adminId],
      );

      const moviesRes = await pool.query<{ id: string; title: string }>(
        `INSERT INTO movies(
           distributor_id, title, synopsis, duration_min, status, rejection_reason
         ) VALUES
         ($1, 'Phim Sẵn Sàng', 'Tóm tắt 1', 120, 'APPROVED', NULL),
         ($1, 'Phim Bị Thu Hồi', 'Tóm tắt 2', 95, 'REJECTED', 'Không đạt chuẩn'),
         ($2, 'Phim NPH Khóa', 'Tóm tắt 3', 105, 'APPROVED', NULL)
         RETURNING id::text AS id, title`,
        [activeDistId, susDistId],
      );
      const approvedMovieId = moviesRes.rows.find((r) => r.title === 'Phim Sẵn Sàng')!.id;
      const rejectedMovieId = moviesRes.rows.find((r) => r.title === 'Phim Bị Thu Hồi')!.id;
      const susMovieId = moviesRes.rows.find((r) => r.title === 'Phim NPH Khóa')!.id;

      roomId = (
        await pool.query<{ id: string }>(
          `INSERT INTO rooms(name, screen_type, grid_rows, grid_cols, status)
           VALUES('Phòng 1', '2D', 8, 10, 'ACTIVE')
           RETURNING id::text AS id`,
        )
      ).rows[0]!.id;

      await pool.query(
        `INSERT INTO showtimes(movie_id, room_id, start_time, cleaning_minutes, end_time, status, created_by)
         VALUES($1, $2, '2026-12-11T18:00:00+07:00', 15, '2026-12-11T20:15:00+07:00', 'SCHEDULED', $3)`,
        [approvedMovieId, roomId, adminId],
      );

      const reqs = await pool.query<{ id: string; movie_id: string }>(
        `INSERT INTO showtime_requests(
           movie_id, date_from, date_to, preferred_times, showings_per_day, notes, status
         ) VALUES
         ($1, '2026-12-10', '2026-12-12', '["18:00","20:30"]', 3, 'Ưu tiên tối', 'PENDING'),
         ($2, '2026-12-10', '2026-12-12', '19:00', 2, NULL, 'PENDING'),
         ($3, '2026-12-10', '2026-12-12', '20:00', 1, NULL, 'PENDING')
         RETURNING id::text AS id, movie_id::text AS movie_id`,
        [approvedMovieId, rejectedMovieId, susMovieId],
      );
      validPendingReqId = reqs.rows.find((r) => r.movie_id === approvedMovieId)!.id;
      unapprovedMovieReqId = reqs.rows.find((r) => r.movie_id === rejectedMovieId)!.id;
      suspendedDistReqId = reqs.rows.find((r) => r.movie_id === susMovieId)!.id;

      adminSession = await login('admin@example.com');
      customerSession = await login('customer@example.com');
      distributorSession = await login('active-dist@example.com');
    });

    after(async () => {
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
      await pool?.end();
      await adminPool?.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await adminPool?.end();
    });

    test('enforces authentication (401), ADMIN role (403), CSRF (403), and Origin (403)', async () => {
      for (const [method, path] of [
        ['GET', '/api/v1/admin/showtime-requests'],
        ['GET', `/api/v1/admin/showtime-requests/${validPendingReqId}`],
        ['GET', `/api/v1/admin/showtime-requests/${validPendingReqId}/handoff`],
        ['PATCH', `/api/v1/admin/showtime-requests/${validPendingReqId}/review`],
      ]) {
        const unauth = await call(method, path, {
          body: method === 'PATCH' ? { action: 'ACCEPT' } : undefined,
        });
        assert.equal(unauth.status, 401, `${method} ${path}`);
        assert.equal(unauth.body.error.code, 'SESSION_INVALID');
      }

      for (const session of [customerSession, distributorSession]) {
        const listRes = await call('GET', '/api/v1/admin/showtime-requests', {
          cookie: session.cookie,
          origin: null,
        });
        assert.equal(listRes.status, 403);
        assert.equal(listRes.body.error.code, 'FORBIDDEN');

        const patchRes = await call(
          'PATCH',
          `/api/v1/admin/showtime-requests/${validPendingReqId}/review`,
          {
            cookie: session.cookie,
            csrf: session.csrf,
            body: { action: 'ACCEPT' },
          },
        );
        assert.equal(patchRes.status, 403);
        assert.equal(patchRes.body.error.code, 'FORBIDDEN');
      }

      const noCsrf = await call(
        'PATCH',
        `/api/v1/admin/showtime-requests/${validPendingReqId}/review`,
        {
          cookie: adminSession.cookie,
          body: { action: 'ACCEPT' },
        },
      );
      assert.equal(noCsrf.status, 403);
      assert.equal(noCsrf.body.error.code, 'CSRF_INVALID');

      const badOrigin = await call(
        'PATCH',
        `/api/v1/admin/showtime-requests/${validPendingReqId}/review`,
        {
          cookie: adminSession.cookie,
          csrf: adminSession.csrf,
          origin: 'https://evil.example',
          body: { action: 'ACCEPT' },
        },
      );
      assert.equal(badOrigin.status, 403);
      assert.equal(badOrigin.body.error.code, 'ORIGIN_NOT_ALLOWED');
    });

    test('ADMIN full UC19 lifecycle: list, detail with Step 5 availability, ACCEPT -> handoff, duplicate 409, A3 422, inactive 403, REJECT', async () => {
      const listRes = await call(
        'GET',
        '/api/v1/admin/showtime-requests?status=PENDING&page=1&size=20',
        {
          cookie: adminSession.cookie,
          origin: null,
        },
      );
      assert.equal(listRes.status, 200);
      assert.equal(listRes.headers.get('cache-control'), 'no-store');
      assert.equal(listRes.body.page, 1);
      assert.equal(listRes.body.size, 20);
      assert.equal(listRes.body.totalItems, 3);
      assert.deepEqual(listRes.body.counts, { PENDING: 3, ACCEPTED: 0, SCHEDULED: 0, REJECTED: 0 });

      const legacyLimit = await call('GET', '/api/v1/admin/showtime-requests?limit=5', {
        cookie: adminSession.cookie,
        origin: null,
      });
      assert.equal(legacyLimit.status, 400);
      assert.equal(legacyLimit.body.error.code, 'VALIDATION_ERROR');

      const detailRes = await call('GET', `/api/v1/admin/showtime-requests/${validPendingReqId}`, {
        cookie: adminSession.cookie,
        origin: null,
      });
      assert.equal(detailRes.status, 200);
      assert.equal(detailRes.headers.get('cache-control'), 'no-store');
      assert.equal(detailRes.body.data.dateFrom, '2026-12-10');
      assert.equal(detailRes.body.data.dateTo, '2026-12-12');
      assert.equal(detailRes.body.data.cleaningMinutesDefault, 15);
      assert.equal(detailRes.body.data.roomAvailability.length, 1);
      assert.equal(detailRes.body.data.roomAvailability[0].roomId, roomId);
      assert.equal(detailRes.body.data.roomAvailability[0].slots.length, 1);
      assert.match(detailRes.body.data.roomAvailability[0].slots[0].startTime, VN_ISO_RE);

      // Handoff before ACCEPT -> 409 REQUEST_NOT_ACCEPTED
      const earlyHandoff = await call(
        'GET',
        `/api/v1/admin/showtime-requests/${validPendingReqId}/handoff`,
        { cookie: adminSession.cookie, origin: null },
      );
      assert.equal(earlyHandoff.status, 409);
      assert.equal(earlyHandoff.body.error.code, 'REQUEST_NOT_ACCEPTED');

      // Invalid action APPROVE -> 400 VALIDATION_ERROR
      const badAction = await call(
        'PATCH',
        `/api/v1/admin/showtime-requests/${validPendingReqId}/review`,
        {
          cookie: adminSession.cookie,
          csrf: adminSession.csrf,
          body: { action: 'APPROVE' },
        },
      );
      assert.equal(badAction.status, 400);
      assert.equal(badAction.body.error.code, 'VALIDATION_ERROR');

      // ACCEPT -> 200 + handoff -> 200
      const acceptRes = await call(
        'PATCH',
        `/api/v1/admin/showtime-requests/${validPendingReqId}/review`,
        {
          cookie: adminSession.cookie,
          csrf: adminSession.csrf,
          body: { action: 'ACCEPT' },
        },
      );
      assert.equal(acceptRes.status, 200);
      assert.equal(acceptRes.headers.get('cache-control'), 'no-store');
      assert.equal(acceptRes.body.data.status, 'ACCEPTED');
      assert.equal(acceptRes.body.data.reviewedBy, adminSession.userId);
      assert.match(acceptRes.body.data.reviewedAt, VN_ISO_RE);

      const handoffRes = await call(
        'GET',
        `/api/v1/admin/showtime-requests/${validPendingReqId}/handoff`,
        { cookie: adminSession.cookie, origin: null },
      );
      assert.equal(handoffRes.status, 200);
      assert.equal(handoffRes.headers.get('cache-control'), 'no-store');
      assert.equal(handoffRes.body.data.requestId, validPendingReqId);
      assert.equal(handoffRes.body.data.status, 'ACCEPTED');
      assert.equal(handoffRes.body.data.roomAvailability.length, 1);

      // Duplicate review -> 409 ALREADY_REVIEWED
      const dupRes = await call(
        'PATCH',
        `/api/v1/admin/showtime-requests/${validPendingReqId}/review`,
        {
          cookie: adminSession.cookie,
          csrf: adminSession.csrf,
          body: { action: 'REJECT', reason: 'Quá muộn' },
        },
      );
      assert.equal(dupRes.status, 409);
      assert.equal(dupRes.body.error.code, 'ALREADY_REVIEWED');

      // A3: non-APPROVED movie -> 422 MOVIE_NOT_APPROVED on ACCEPT, 400 blank reason, 200 valid REJECT
      const a3Accept = await call(
        'PATCH',
        `/api/v1/admin/showtime-requests/${unapprovedMovieReqId}/review`,
        {
          cookie: adminSession.cookie,
          csrf: adminSession.csrf,
          body: { action: 'ACCEPT' },
        },
      );
      assert.equal(a3Accept.status, 422);
      assert.equal(a3Accept.body.error.code, 'MOVIE_NOT_APPROVED');

      const blankReject = await call(
        'PATCH',
        `/api/v1/admin/showtime-requests/${unapprovedMovieReqId}/review`,
        {
          cookie: adminSession.cookie,
          csrf: adminSession.csrf,
          body: { action: 'REJECT', reason: '   ' },
        },
      );
      assert.equal(blankReject.status, 400);
      assert.equal(blankReject.body.error.code, 'REJECTION_REASON_MANDATORY');

      const a3Reject = await call(
        'PATCH',
        `/api/v1/admin/showtime-requests/${unapprovedMovieReqId}/review`,
        {
          cookie: adminSession.cookie,
          csrf: adminSession.csrf,
          body: { action: 'REJECT', reason: 'Phim không còn ở trạng thái đã duyệt.' },
        },
      );
      assert.equal(a3Reject.status, 200);
      assert.equal(a3Reject.body.data.status, 'REJECTED');
      assert.equal(a3Reject.body.data.rejectionReason, 'Phim không còn ở trạng thái đã duyệt.');

      // Suspended distributor -> 403 DISTRIBUTOR_NOT_ACTIVE on ACCEPT
      const susAccept = await call(
        'PATCH',
        `/api/v1/admin/showtime-requests/${suspendedDistReqId}/review`,
        {
          cookie: adminSession.cookie,
          csrf: adminSession.csrf,
          body: { action: 'ACCEPT' },
        },
      );
      assert.equal(susAccept.status, 403);
      assert.equal(susAccept.body.error.code, 'DISTRIBUTOR_NOT_ACTIVE');

      // Bad ID / Missing ID
      const badId = await call('GET', '/api/v1/admin/showtime-requests/abc', {
        cookie: adminSession.cookie,
        origin: null,
      });
      assert.equal(badId.status, 400);
      assert.equal(badId.body.error.code, 'VALIDATION_ERROR');

      const missingId = await call('GET', '/api/v1/admin/showtime-requests/999999', {
        cookie: adminSession.cookie,
        origin: null,
      });
      assert.equal(missingId.status, 404);
      assert.equal(missingId.body.error.code, 'SHOWTIME_REQUEST_NOT_FOUND');
    });
  });
}
