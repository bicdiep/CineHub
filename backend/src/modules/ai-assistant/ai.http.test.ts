import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import bcrypt from 'bcrypt';
import express from 'express';
import pg from 'pg';
import {
  createAccountsModule,
  type AccountsModule,
} from '../accounts-permissions/accounts.module.js';
import type { AccountsConfig } from '../accounts-permissions/accounts.types.js';
import { createAIAssistantModule } from './ai.module.js';
import { aiErrorHandler, createAIRouter, type AIAuthGuards } from './ai.routes.js';
import {
  AISummaryService,
  type AICatalogRepository,
  type AISummaryCoordinator,
} from './ai.service.js';
import {
  AIAssistantError,
  AIProviderError,
  DEFAULT_GEMINI_MODEL,
  type AIProvider,
  type SummaryView,
} from './ai.types.js';
import { AIUsagePolicy } from './ai.usage.js';
import { loadAiMigrationsSql } from './test-fixtures/load-ai-migrations.js';

const url = process.env.TEST_DATABASE_URL;
const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'CorrectHorse1!'; // satisfies the UC01 A2 strength rule

const accountsConfig: AccountsConfig = {
  jwtSecret: 'j'.repeat(40),
  jwtIssuer: 'cinehub-test',
  jwtAudience: 'cinehub-web',
  csrfSecret: 'c'.repeat(40),
  sessionTtlSeconds: 3600,
  bcryptCost: 4,
};

describe('AI Assistant HTTP router contract (standalone Express)', () => {
  let server: Server;
  let baseUrl = '';
  let nextView: SummaryView | Error = {
    movieId: '1',
    summary: 'Tóm tắt thử nghiệm.',
    label: 'AI',
    isFallback: false,
    fallbackReason: null,
    message: null,
  };

  before(async () => {
    const mockAuth: AIAuthGuards = {
      authenticate: (req, res, next) => {
        const roleHeader = req.header('x-test-role');
        if (!roleHeader) {
          res.status(401).json({ error: { code: 'SESSION_INVALID', message: 'Unauthorized' } });
          return;
        }
        req.auth = {
          userId: req.header('x-test-user') ?? '1',
          jti: 'test-jti',
          role: roleHeader as 'CUSTOMER' | 'DISTRIBUTOR' | 'ADMIN',
          distributorStatus: null,
        };
        next();
      },
      requireRole:
        (...roles) =>
        (req, res, next) => {
          if (!req.auth || !roles.includes(req.auth.role)) {
            res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Forbidden' } });
            return;
          }
          next();
        },
    };

    const stubService = {
      async getMovieSummary(): Promise<SummaryView> {
        if (nextView instanceof Error) throw nextView;
        return nextView;
      },
    } as unknown as AISummaryService;

    const app = express();
    app.use('/api/v1', createAIRouter(stubService, mockAuth));
    app.use((_req, res) => {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
    });
    app.use(aiErrorHandler);

    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  test('handles RBAC, 400/404 AIAssistantError, unrelated 404s, SYSTEM_LIMIT_REACHED, and AI_TIMEOUT', async () => {
    const unauth = await fetch(`${baseUrl}/api/v1/ai/movies/1/summary`);
    assert.equal(unauth.status, 401);

    const forbidden = await fetch(`${baseUrl}/api/v1/ai/movies/1/summary`, {
      headers: { 'x-test-role': 'ADMIN' },
    });
    assert.equal(forbidden.status, 403);

    const unrelated = await fetch(`${baseUrl}/api/v1/unknown-endpoint`);
    assert.equal(unrelated.status, 404);
    const unrelatedBody = (await unrelated.json()) as { error: { code: string } };
    assert.equal(unrelatedBody.error.code, 'NOT_FOUND');

    nextView = new AIAssistantError(400, 'VALIDATION_ERROR', 'Bad movie id');
    const badId = await fetch(`${baseUrl}/api/v1/ai/movies/bad/summary`, {
      headers: { 'x-test-role': 'CUSTOMER' },
    });
    assert.equal(badId.status, 400);
    assert.equal(badId.headers.get('cache-control'), 'no-store');

    nextView = {
      movieId: '1',
      summary: 'Mô tả gốc hệ thống đạt trần.',
      label: 'ORIGINAL_SYNOPSIS',
      isFallback: true,
      fallbackReason: 'SYSTEM_LIMIT_REACHED',
      message: 'Hệ thống AI đã đạt giới hạn lượt gọi trong ngày. Đang hiển thị mô tả gốc.',
    };
    const sysLimitRes = await fetch(`${baseUrl}/api/v1/ai/movies/1/summary`, {
      headers: { 'x-test-role': 'CUSTOMER' },
    });
    assert.equal(sysLimitRes.status, 200);
    assert.equal(sysLimitRes.headers.get('cache-control'), 'no-store');
    const sysLimitBody = (await sysLimitRes.json()) as { data: SummaryView };
    assert.equal(sysLimitBody.data.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(sysLimitBody.data.fallbackReason, 'SYSTEM_LIMIT_REACHED');

    nextView = {
      movieId: '1',
      summary: 'Mô tả gốc khi quá hạn 10 giây.',
      label: 'ORIGINAL_SYNOPSIS',
      isFallback: true,
      fallbackReason: 'AI_TIMEOUT',
      message: 'Dịch vụ AI phản hồi quá thời gian quy định. Đang hiển thị mô tả gốc.',
    };
    const timeoutRes = await fetch(`${baseUrl}/api/v1/ai/movies/1/summary`, {
      headers: { 'x-test-role': 'CUSTOMER' },
    });
    assert.equal(timeoutRes.status, 200);
    const timeoutBody = (await timeoutRes.json()) as { data: SummaryView };
    assert.equal(timeoutBody.data.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(timeoutBody.data.fallbackReason, 'AI_TIMEOUT');
  });

  test('CH140-BUG-01 HTTP contract: rejects unrelated movie summary with INVALID_OUTPUT and no cache write', async () => {
    let savedToCache = false;
    const phimCSynopsis =
      'Một phi hành gia tìm cách sinh tồn trên hành tinh băng giá xa xôi sau sự cố tàu vũ trụ.';
    const catalogRepo: AICatalogRepository = {
      async findMovieForSummary(movieId) {
        if (movieId !== '30') return null;
        return {
          id: '30',
          title: 'Phim C',
          synopsis: phimCSynopsis,
          genres: ['Khoa Học Viễn Tưởng'],
          durationMin: 118,
        };
      },
    };
    const coordinator: AISummaryCoordinator = {
      async getCachedSummary() {
        return null;
      },
      async claimOrJoin() {
        return {
          isLeader: true,
          generationId: '901',
          generationToken: '00000000-0000-4000-8000-000000000901',
          deadlineAtMs: Date.now() + 9_000,
          kind: 'SUMMARY',
          scopeId: '30',
          contextHash: 'hash-phim-c',
        };
      },
      async awaitSharedResult() {
        throw new Error('Unexpected follower path');
      },
      async finalizeAndSaveSummary() {
        savedToCache = true;
        return { accepted: true, saved: true };
      },
      async markFailed() {},
    };
    const usagePolicy = new AIUsagePolicy({
      async getDailyUsage() {
        return { usageDate: '2026-12-13', systemCalls: 0, customerCalls: 0 };
      },
      async tryConsumeDailyQuota() {
        return { allowed: true, usageDate: '2026-12-13', systemCalls: 1, customerCalls: 1 };
      },
    });
    const wrongMovieProvider: AIProvider = {
      modelName: 'stub-wrong-movie',
      isConfigured: () => true,
      generateText: async () => 'unused',
      generateMovieSummary: async () =>
        'Phim B kể về hai người bạn cùng vượt qua đất nước đầy nắng gió và tìm thấy ý nghĩa cuộc sống.',
    };
    const realService = new AISummaryService({
      catalogRepo,
      coordinator,
      usagePolicy,
      provider: wrongMovieProvider,
      logger: { warn: () => undefined, error: () => undefined },
    });

    const mockAuth: AIAuthGuards = {
      authenticate: (req, _res, next) => {
        req.auth = {
          userId: '1',
          jti: 'test-jti',
          role: 'CUSTOMER',
          distributorStatus: null,
        };
        next();
      },
      requireRole: () => (_req, _res, next) => {
        next();
      },
    };

    const app = express();
    app.use('/api/v1', createAIRouter(realService, mockAuth));
    app.use(aiErrorHandler);
    const localServer = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => localServer.once('listening', resolve));
    const localUrl = `http://127.0.0.1:${(localServer.address() as AddressInfo).port}`;

    try {
      const res = await fetch(`${localUrl}/api/v1/ai/movies/30/summary`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const body = (await res.json()) as { data: SummaryView };
      assert.equal(body.data.movieId, '30');
      assert.equal(body.data.label, 'ORIGINAL_SYNOPSIS');
      assert.equal(body.data.isFallback, true);
      assert.equal(body.data.fallbackReason, 'INVALID_OUTPUT');
      assert.equal(body.data.summary, phimCSynopsis);
      assert.equal(savedToCache, false);
    } finally {
      await new Promise<void>((resolve) => localServer.close(() => resolve()));
    }
  });
});

const describePg = url ? describe : describe.skip;

describePg('AI Assistant HTTP API (UC22 on PostgreSQL)', { concurrency: false }, () => {
  const schema = 'ai_http_' + randomUUID().replaceAll('-', '');
  let admin: pg.Pool;
  let pool: pg.Pool;
  let accounts: AccountsModule;
  let server: Server;
  let baseUrl = '';
  let providerMode: 'OK' | 'HTTP_ERROR' | 'TIMEOUT' | 'WRONG_MOVIE' = 'OK';
  let providerCalls = 0;

  let approvedMovieId = '';
  let draftMovieId = '';

  const fakeProvider: AIProvider = {
    modelName: 'gemini-http-test',
    isConfigured: () => true,
    generateText: async () => 'ok',
    generateMovieSummary: async (input) => {
      providerCalls += 1;
      if (providerMode === 'HTTP_ERROR') {
        throw new AIProviderError('AI_HTTP_ERROR', 'upstream 503', 503);
      }
      if (providerMode === 'TIMEOUT') {
        throw new AIProviderError('AI_TIMEOUT', 'timed out after 10000ms');
      }
      if (providerMode === 'WRONG_MOVIE') {
        return 'Phim B kể về hai người bạn cùng vượt qua đất nước đầy nắng gió và tìm thấy ý nghĩa cuộc sống.';
      }
      return `Tóm tắt hợp lệ cho ${input.title}: ${input.synopsis}`;
    },
  };

  before(async () => {
    if (!url || !/test/i.test(new URL(url).pathname)) {
      throw new Error('TEST_DATABASE_URL must point to a database whose name contains "test"');
    }
    admin = new pg.Pool({ connectionString: url, max: 1 });
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new pg.Pool({
      connectionString: url,
      options: `-c search_path=${schema},public`,
      max: 5,
    });
    const schemaSql = await loadAiMigrationsSql();
    await pool.query(schemaSql);

    accounts = createAccountsModule({
      pool,
      config: accountsConfig,
      allowedOrigins: [ORIGIN],
      secureCookies: false,
      revocation: { releaseHoldsOfSession: async () => undefined },
    });

    const aiAssistant = createAIAssistantModule({
      pool,
      auth: accounts,
      config: {
        geminiApiKey: 'test-key',
        geminiModel: DEFAULT_GEMINI_MODEL,
        geminiApiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        aiTimeoutMs: 10_000,
        maxSystemCallsPerDay: 1000,
        maxCustomerCallsPerDay: 5,
        summaryMaxWords: 150,
        failureCooldownMs: 0,
      },
      provider: fakeProvider,
      logger: { warn: () => undefined, error: () => undefined },
    });

    const app = express();
    app.use(express.json());
    app.use('/api/v1/auth', accounts.router);
    app.use('/api/v1', aiAssistant.router);
    app.use(accounts.errorHandler);
    app.use(aiErrorHandler);

    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin?.end();
  });

  beforeEach(async () => {
    providerMode = 'OK';
    providerCalls = 0;
    await pool.query(
      `TRUNCATE ai_usage_daily, ai_generations, ai_summaries, movie_genres, movies, genres,
                sessions, distributor_profiles, login_attempts, users RESTART IDENTITY CASCADE`,
    );

    const dist = (
      await pool.query<{ id: string }>(
        `INSERT INTO users (role, full_name, email, password_hash, status)
         VALUES ('DISTRIBUTOR', 'Dist', 'dist@example.com', $1, 'ACTIVE')
         RETURNING id::text AS id`,
        [await bcrypt.hash(PASSWORD, 4)],
      )
    ).rows[0]!;

    await pool.query(
      `INSERT INTO distributor_profiles
         (user_id, company_name, representative_name, tax_code, approval_status)
       VALUES ($1, 'Acme', 'Dist', '0312345678', 'ACTIVE')`,
      [dist.id],
    );

    await pool.query(
      `INSERT INTO users (role, full_name, email, password_hash, status)
       VALUES ('ADMIN', 'Admin', 'admin@example.com', $1, 'ACTIVE')`,
      [await bcrypt.hash(PASSWORD, 4)],
    );

    const movieRows = (
      await pool.query<{ id: string }>(
        `INSERT INTO movies (distributor_id, title, synopsis, duration_min, release_date, status)
         VALUES
           ($1, 'Phim Chính', 'Mô tả gốc từ nhà phát hành.', 115, '2026-11-10', 'APPROVED'),
           ($1, 'Phim Nháp', 'Nội dung nháp.', 90, '2026-11-12', 'DRAFT')
         RETURNING id::text AS id`,
        [dist.id],
      )
    ).rows;
    approvedMovieId = movieRows[0]!.id;
    draftMovieId = movieRows[1]!.id;
  });

  async function registerCustomerAndLogin(email = 'cus@example.com') {
    const reg = await fetch(`${baseUrl}/api/v1/auth/register/customer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({
        email,
        password: PASSWORD,
        confirmPassword: PASSWORD,
        fullName: 'Customer One',
        phone: '0912345678',
      }),
    });
    assert.equal(reg.status, 201);
    return login(email);
  }

  async function login(email: string) {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    assert.equal(res.status, 200);
    const cookie = res.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    return { cookie };
  }

  test('enforces CUSTOMER RBAC (401 unauthenticated, 403 ADMIN and DISTRIBUTOR)', async () => {
    const anon = await fetch(`${baseUrl}/api/v1/ai/movies/${approvedMovieId}/summary`);
    assert.equal(anon.status, 401);

    const distSession = await login('dist@example.com');
    const distRes = await fetch(`${baseUrl}/api/v1/ai/movies/${approvedMovieId}/summary`, {
      headers: { cookie: distSession.cookie },
    });
    assert.equal(distRes.status, 403);

    const adminSession = await login('admin@example.com');
    const adminRes = await fetch(`${baseUrl}/api/v1/ai/movies/${approvedMovieId}/summary`, {
      headers: { cookie: adminSession.cookie },
    });
    assert.equal(adminRes.status, 403);
  });

  test('validates movieId (400) and rejects unpublished movies (404)', async () => {
    const { cookie } = await registerCustomerAndLogin();

    const invalid = await fetch(`${baseUrl}/api/v1/ai/movies/not-a-number/summary`, {
      headers: { cookie },
    });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.headers.get('cache-control'), 'no-store');

    const draft = await fetch(`${baseUrl}/api/v1/ai/movies/${draftMovieId}/summary`, {
      headers: { cookie },
    });
    assert.equal(draft.status, 404);
    assert.equal(draft.headers.get('cache-control'), 'no-store');
  });

  test('returns AI summary with no-store, caches at 5/5, and handles HTTP error, timeout & system limit', async () => {
    const { cookie } = await registerCustomerAndLogin();

    const okRes = await fetch(`${baseUrl}/api/v1/ai/movies/${approvedMovieId}/summary`, {
      headers: { cookie },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('cache-control'), 'no-store');
    const okBody = (await okRes.json()) as {
      data: {
        movieId: string;
        summary: string;
        label: string;
        isFallback: boolean;
        fallbackReason: string | null;
      };
    };
    assert.equal(okBody.data.movieId, approvedMovieId);
    assert.equal(okBody.data.label, 'AI');
    assert.equal(okBody.data.isFallback, false);
    assert.equal(okBody.data.fallbackReason, null);
    assert.equal(providerCalls, 1);

    // Exhaust customer quota (1 already used + 4 more = 5).
    await pool.query('UPDATE ai_usage_daily SET call_count = 5');

    // Cached movie remains readable at 5/5 quota.
    const cachedAtLimit = await fetch(`${baseUrl}/api/v1/ai/movies/${approvedMovieId}/summary`, {
      headers: { cookie },
    });
    assert.equal(cachedAtLimit.status, 200);
    const cachedBody = (await cachedAtLimit.json()) as typeof okBody;
    assert.equal(cachedBody.data.label, 'AI');
    assert.equal(providerCalls, 1);

    // Uncached movie hits DAILY_LIMIT_REACHED fallback.
    const secondMovie = (
      await pool.query<{ id: string }>(
        `INSERT INTO movies (distributor_id, title, synopsis, duration_min, release_date, status)
         VALUES ((SELECT id FROM users WHERE role = 'DISTRIBUTOR' LIMIT 1),
                 'Phim Thứ Hai', 'Mô tả phim thứ hai.', 100, '2026-11-15', 'APPROVED')
         RETURNING id::text AS id`,
      )
    ).rows[0]!;

    const limitedRes = await fetch(`${baseUrl}/api/v1/ai/movies/${secondMovie.id}/summary`, {
      headers: { cookie },
    });
    assert.equal(limitedRes.status, 200);
    const limitedBody = (await limitedRes.json()) as typeof okBody;
    assert.equal(limitedBody.data.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(limitedBody.data.isFallback, true);
    assert.equal(limitedBody.data.fallbackReason, 'DAILY_LIMIT_REACHED');
    assert.equal(limitedBody.data.summary, 'Mô tả phim thứ hai.');

    // Provider HTTP error triggers AI_UNAVAILABLE fallback on fresh customer.
    const freshCustomer = await registerCustomerAndLogin('cus2@example.com');
    providerMode = 'HTTP_ERROR';
    const failRes = await fetch(`${baseUrl}/api/v1/ai/movies/${secondMovie.id}/summary`, {
      headers: { cookie: freshCustomer.cookie },
    });
    assert.equal(failRes.status, 200);
    const failBody = (await failRes.json()) as typeof okBody;
    assert.equal(failBody.data.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(failBody.data.isFallback, true);
    assert.equal(failBody.data.fallbackReason, 'AI_UNAVAILABLE');

    // Provider timeout triggers AI_TIMEOUT fallback.
    providerMode = 'TIMEOUT';
    const timeoutRes = await fetch(`${baseUrl}/api/v1/ai/movies/${secondMovie.id}/summary`, {
      headers: { cookie: freshCustomer.cookie },
    });
    assert.equal(timeoutRes.status, 200);
    const timeoutBody = (await timeoutRes.json()) as typeof okBody;
    assert.equal(timeoutBody.data.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(timeoutBody.data.isFallback, true);
    assert.equal(timeoutBody.data.fallbackReason, 'AI_TIMEOUT');

    // System daily limit (1000/day) triggers SYSTEM_LIMIT_REACHED even for a fresh customer at 0/5.
    const customer3 = await registerCustomerAndLogin('cus3@example.com');
    await pool.query(
      `INSERT INTO ai_usage_daily (usage_date, user_id, call_count)
       VALUES ((clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,
               (SELECT id FROM users WHERE email = 'admin@example.com'), 1000)`,
    );
    providerMode = 'OK';
    const sysRes = await fetch(`${baseUrl}/api/v1/ai/movies/${secondMovie.id}/summary`, {
      headers: { cookie: customer3.cookie },
    });
    assert.equal(sysRes.status, 200);
    const sysBody = (await sysRes.json()) as typeof okBody;
    assert.equal(sysBody.data.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(sysBody.data.isFallback, true);
    assert.equal(sysBody.data.fallbackReason, 'SYSTEM_LIMIT_REACHED');
  });

  test('CH140-BUG-01 HTTP PG: rejects wrong-movie summary (INVALID_OUTPUT, not cached) and recovers on next call', async () => {
    const phimCSynopsis =
      'Một phi hành gia tìm cách sinh tồn trên hành tinh băng giá xa xôi sau sự cố tàu vũ trụ.';
    const phimC = (
      await pool.query<{ id: string }>(
        `INSERT INTO movies (distributor_id, title, synopsis, duration_min, release_date, status)
         VALUES ((SELECT id FROM users WHERE role = 'DISTRIBUTOR' LIMIT 1),
                 'Phim C', $1, 118, '2026-11-20', 'APPROVED')
         RETURNING id::text AS id`,
        [phimCSynopsis],
      )
    ).rows[0]!;

    const cus1 = await registerCustomerAndLogin('ch140-1@example.com');
    const cus2 = await registerCustomerAndLogin('ch140-2@example.com');

    providerMode = 'WRONG_MOVIE';
    const rejectedRes = await fetch(`${baseUrl}/api/v1/ai/movies/${phimC.id}/summary`, {
      headers: { cookie: cus1.cookie },
    });
    assert.equal(rejectedRes.status, 200);
    const rejectedBody = (await rejectedRes.json()) as { data: SummaryView };
    assert.equal(rejectedBody.data.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(rejectedBody.data.isFallback, true);
    assert.equal(rejectedBody.data.fallbackReason, 'INVALID_OUTPUT');
    assert.equal(rejectedBody.data.summary, phimCSynopsis);

    const cachedRows = await pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM ai_summaries WHERE movie_id = $1',
      [phimC.id],
    );
    assert.equal(cachedRows.rows[0]!.n, 0);

    // Subsequent customer immediately succeeds once AI returns valid output (no 180s cooldown lockout).
    providerMode = 'OK';
    const validRes = await fetch(`${baseUrl}/api/v1/ai/movies/${phimC.id}/summary`, {
      headers: { cookie: cus2.cookie },
    });
    assert.equal(validRes.status, 200);
    const validBody = (await validRes.json()) as { data: SummaryView };
    assert.equal(validBody.data.label, 'AI');
    assert.equal(validBody.data.isFallback, false);
    assert.match(validBody.data.summary, /Phim C/);
  });
});
