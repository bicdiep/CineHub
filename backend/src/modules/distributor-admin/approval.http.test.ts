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
  test('Approval HTTP API (PostgreSQL)', { skip: 'TEST_DATABASE_URL is not set' }, () => {});
} else {
  describe('Approval HTTP API (UC15 & UC16)', { concurrency: false }, () => {
    const schema = 'dist_admin_http_' + randomUUID().replaceAll('-', '');
    let adminPool: pg.Pool;
    let pool: pg.Pool;
    let accounts: AccountsModule;
    let server: Server;
    let baseUrl = '';

    let adminSession: AuthSession;
    let customerSession: AuthSession;
    let activeDistSession: AuthSession;
    let pendingDistId: string;
    let activeDistMovieId: string;
    let pendingDistMovieId: string;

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
        new URL('./test-fixtures/distributor-admin-schema.sql', import.meta.url),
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
        'TRUNCATE audit_log, notifications, movie_genres, movies, genres, distributor_profiles, sessions, users RESTART IDENTITY CASCADE',
      );
      const hash = await bcrypt.hash(PASSWORD, 4);
      const inserted = await pool.query<{ id: string; email: string }>(
        `INSERT INTO users(role, full_name, email, phone, password_hash, status) VALUES
         ('ADMIN', 'Admin User', 'admin@example.com', '0900000001', $1, 'ACTIVE'),
         ('CUSTOMER', 'Customer User', 'customer@example.com', '0900000002', $1, 'ACTIVE'),
         ('DISTRIBUTOR', 'Active Dist', 'active-dist@example.com', '0900000003', $1, 'ACTIVE'),
         ('DISTRIBUTOR', 'Pending Dist', 'pending-dist@example.com', '0900000004', $1, 'ACTIVE')
         RETURNING id::text AS id, email`,
        [hash],
      );
      const idByEmail = new Map(inserted.rows.map((r) => [r.email, r.id]));
      const adminId = idByEmail.get('admin@example.com')!;
      const activeDistId = idByEmail.get('active-dist@example.com')!;
      pendingDistId = idByEmail.get('pending-dist@example.com')!;

      await pool.query(
        `INSERT INTO distributor_profiles(
           user_id, company_name, representative_name, tax_code,
           approval_status, reviewed_by, reviewed_at
         ) VALUES
         ($1, 'Active Films JSC', 'Active Dist', '0101010101', 'ACTIVE', $3, now()),
         ($2, 'Pending Studio LLC', 'Pending Dist', '0202020202', 'PENDING_APPROVAL', NULL, NULL)`,
        [activeDistId, pendingDistId, adminId],
      );

      const moviesRes = await pool.query<{ id: string; title: string }>(
        `INSERT INTO movies(
           distributor_id, title, synopsis, duration_min, release_date, trailer_url, status
         ) VALUES
         ($1, 'Pending Film', 'Synopsis 1', 110, '2026-11-25', 'https://example.test/watch', 'PENDING'),
         ($2, 'Hidden Film', 'Synopsis 2', 95, '2026-11-26', NULL, 'PENDING')
         RETURNING id::text AS id, title`,
        [activeDistId, pendingDistId],
      );
      activeDistMovieId = moviesRes.rows.find((r) => r.title === 'Pending Film')!.id;
      pendingDistMovieId = moviesRes.rows.find((r) => r.title === 'Hidden Film')!.id;

      adminSession = await login('admin@example.com');
      customerSession = await login('customer@example.com');
      activeDistSession = await login('active-dist@example.com');
    });

    after(async () => {
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
      await pool?.end();
      await adminPool?.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await adminPool?.end();
    });

    test('unauthenticated requests get 401 and unknown routes stay 404', async () => {
      const unknown = await call('GET', '/api/v1/not-a-route', { origin: null });
      assert.equal(unknown.status, 404);
      assert.equal(unknown.body.error.code, 'NOT_FOUND');

      for (const [method, path] of [
        ['GET', '/api/v1/admin/distributors'],
        ['GET', `/api/v1/admin/distributors/${pendingDistId}`],
        ['PATCH', `/api/v1/admin/distributors/${pendingDistId}/review`],
        ['GET', '/api/v1/admin/movies'],
        ['GET', `/api/v1/admin/movies/${activeDistMovieId}`],
        ['PATCH', `/api/v1/admin/movies/${activeDistMovieId}/review`],
      ]) {
        const res = await call(method, path, {
          body: method === 'PATCH' ? { action: 'APPROVE' } : undefined,
        });
        assert.equal(res.status, 401, `${method} ${path}`);
        assert.equal(res.body.error.code, 'SESSION_INVALID');
      }
    });

    test('CUSTOMER and DISTRIBUTOR are forbidden (403 FORBIDDEN) from admin endpoints', async () => {
      for (const session of [customerSession, activeDistSession]) {
        const listRes = await call('GET', '/api/v1/admin/distributors', {
          cookie: session.cookie,
          origin: null,
        });
        assert.equal(listRes.status, 403);
        assert.equal(listRes.body.error.code, 'FORBIDDEN');

        const patchRes = await call('PATCH', `/api/v1/admin/movies/${activeDistMovieId}/review`, {
          cookie: session.cookie,
          csrf: session.csrf,
          body: { action: 'APPROVE' },
        });
        assert.equal(patchRes.status, 403);
        assert.equal(patchRes.body.error.code, 'FORBIDDEN');
      }
    });

    test('PATCH requires valid CSRF token and allowed Origin', async () => {
      const noCsrf = await call('PATCH', `/api/v1/admin/distributors/${pendingDistId}/review`, {
        cookie: adminSession.cookie,
        body: { action: 'APPROVE' },
      });
      assert.equal(noCsrf.status, 403);
      assert.equal(noCsrf.body.error.code, 'CSRF_INVALID');

      const badOrigin = await call('PATCH', `/api/v1/admin/distributors/${pendingDistId}/review`, {
        cookie: adminSession.cookie,
        csrf: adminSession.csrf,
        origin: 'https://evil.example',
        body: { action: 'APPROVE' },
      });
      assert.equal(badOrigin.status, 403);
      assert.equal(badOrigin.body.error.code, 'ORIGIN_NOT_ALLOWED');
    });

    test('ADMIN approves distributor via DistributorStatusService, returns Page<T> + +07:00, and rejects duplicate (409)', async () => {
      const listRes = await call(
        'GET',
        '/api/v1/admin/distributors?status=PENDING_APPROVAL&page=1&size=20',
        {
          cookie: adminSession.cookie,
          origin: null,
        },
      );
      assert.equal(listRes.status, 200);
      assert.equal(listRes.headers.get('cache-control'), 'no-store');
      assert.equal(listRes.body.page, 1);
      assert.equal(listRes.body.size, 20);
      assert.equal(listRes.body.totalItems, 1);
      assert.equal(listRes.body.items.length, 1);
      assert.match(listRes.body.items[0].createdAt, VN_ISO_RE);
      assert.deepEqual(listRes.body.counts, { PENDING_APPROVAL: 1, ACTIVE: 1, REJECTED: 0 });

      const legacyLimitRes = await call('GET', '/api/v1/admin/distributors?limit=5', {
        cookie: adminSession.cookie,
        origin: null,
      });
      assert.equal(legacyLimitRes.status, 400);
      assert.equal(legacyLimitRes.body.error.code, 'VALIDATION_ERROR');

      const approveRes = await call('PATCH', `/api/v1/admin/distributors/${pendingDistId}/review`, {
        cookie: adminSession.cookie,
        csrf: adminSession.csrf,
        body: { action: 'APPROVE' },
      });
      assert.equal(approveRes.status, 200);
      assert.equal(approveRes.body.data.approvalStatus, 'ACTIVE');
      assert.equal(approveRes.body.data.reviewedBy, adminSession.userId);
      assert.match(approveRes.body.data.reviewedAt, VN_ISO_RE);
      assert.match(approveRes.body.data.createdAt, VN_ISO_RE);

      const dupRes = await call('PATCH', `/api/v1/admin/distributors/${pendingDistId}/review`, {
        cookie: adminSession.cookie,
        csrf: adminSession.csrf,
        body: { action: 'REJECT', reason: 'Too late' },
      });
      assert.equal(dupRes.status, 409);
      assert.equal(dupRes.body.error.code, 'ALREADY_REVIEWED');
      assert.ok(dupRes.body.error.message);
    });

    test('ADMIN film review validates reason, checks distributor active, omits releaseDate, and formats +07:00', async () => {
      const listRes = await call('GET', '/api/v1/admin/movies?status=PENDING', {
        cookie: adminSession.cookie,
        origin: null,
      });
      assert.equal(listRes.status, 200);
      assert.equal(listRes.headers.get('cache-control'), 'no-store');
      assert.equal(listRes.body.page, 1);
      assert.equal(listRes.body.size, 20);
      assert.equal(listRes.body.totalItems, 1);
      assert.equal(listRes.body.items.length, 1);
      assert.equal(listRes.body.items[0].id, activeDistMovieId);
      assert.equal('releaseDate' in listRes.body.items[0], false);
      assert.match(listRes.body.items[0].createdAt, VN_ISO_RE);
      assert.match(listRes.body.items[0].updatedAt, VN_ISO_RE);

      const inactiveRes = await call('PATCH', `/api/v1/admin/movies/${pendingDistMovieId}/review`, {
        cookie: adminSession.cookie,
        csrf: adminSession.csrf,
        body: { action: 'APPROVE' },
      });
      assert.equal(inactiveRes.status, 403);
      assert.equal(inactiveRes.body.error.code, 'DISTRIBUTOR_NOT_ACTIVE');

      const badReject = await call('PATCH', `/api/v1/admin/movies/${activeDistMovieId}/review`, {
        cookie: adminSession.cookie,
        csrf: adminSession.csrf,
        body: { action: 'REJECT', reason: '   ' },
      });
      assert.equal(badReject.status, 400);
      assert.equal(badReject.body.error.code, 'REJECTION_REASON_MANDATORY');

      const approveMovie = await call('PATCH', `/api/v1/admin/movies/${activeDistMovieId}/review`, {
        cookie: adminSession.cookie,
        csrf: adminSession.csrf,
        body: { action: 'APPROVE' },
      });
      assert.equal(approveMovie.status, 200);
      assert.equal(approveMovie.body.data.status, 'APPROVED');
      assert.equal('releaseDate' in approveMovie.body.data, false);
      assert.match(approveMovie.body.data.reviewedAt, VN_ISO_RE);

      const dupMovie = await call('PATCH', `/api/v1/admin/movies/${activeDistMovieId}/review`, {
        cookie: adminSession.cookie,
        csrf: adminSession.csrf,
        body: { action: 'APPROVE' },
      });
      assert.equal(dupMovie.status, 409);
      assert.equal(dupMovie.body.error.code, 'ALREADY_REVIEWED');
    });

    test('ADMIN GET detail endpoints return 200 without releaseDate and validate bad ids / 404s', async () => {
      const distDetail = await call('GET', `/api/v1/admin/distributors/${pendingDistId}`, {
        cookie: adminSession.cookie,
        origin: null,
      });
      assert.equal(distDetail.status, 200);
      assert.equal(distDetail.headers.get('cache-control'), 'no-store');
      assert.equal(distDetail.body.data.userId, pendingDistId);
      assert.match(distDetail.body.data.createdAt, VN_ISO_RE);

      const movieDetail = await call('GET', `/api/v1/admin/movies/${activeDistMovieId}`, {
        cookie: adminSession.cookie,
        origin: null,
      });
      assert.equal(movieDetail.status, 200);
      assert.equal(movieDetail.headers.get('cache-control'), 'no-store');
      assert.equal(movieDetail.body.data.id, activeDistMovieId);
      assert.equal('releaseDate' in movieDetail.body.data, false);
      assert.match(movieDetail.body.data.createdAt, VN_ISO_RE);

      const badDistId = await call('GET', '/api/v1/admin/distributors/abc', {
        cookie: adminSession.cookie,
        origin: null,
      });
      assert.equal(badDistId.status, 400);
      assert.equal(badDistId.body.error.code, 'VALIDATION_ERROR');

      const missingMovie = await call('GET', '/api/v1/admin/movies/999999', {
        cookie: adminSession.cookie,
        origin: null,
      });
      assert.equal(missingMovie.status, 404);
      assert.equal(missingMovie.body.error.code, 'MOVIE_NOT_FOUND');
    });
  });
}
