import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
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
import { aiErrorHandler } from './ai.routes.js';
import { AIProviderError, type AIProvider } from './ai.types.js';

const url = process.env.TEST_DATABASE_URL;
const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'CorrectHorse1';

const accountsConfig: AccountsConfig = {
  jwtSecret: 'j'.repeat(40),
  jwtIssuer: 'cinehub-test',
  jwtAudience: 'cinehub-web',
  csrfSecret: 'c'.repeat(40),
  sessionTtlSeconds: 3600,
  bcryptCost: 4,
};

describe('AI Assistant HTTP API (UC22)', { skip: !url, concurrency: false }, () => {
  const schema = 'ai_http_' + randomUUID().replaceAll('-', '');
  let admin: pg.Pool;
  let pool: pg.Pool;
  let accounts: AccountsModule;
  let server: Server;
  let baseUrl = '';
  let shouldFailProvider = false;
  let providerCalls = 0;

  let approvedMovieId = '';
  let draftMovieId = '';

  const fakeProvider: AIProvider = {
    modelName: 'gemini-http-test',
    isConfigured: () => true,
    generateText: async () => 'ok',
    generateMovieSummary: async (input) => {
      providerCalls += 1;
      if (shouldFailProvider) {
        throw new AIProviderError('AI_HTTP_ERROR', 'upstream 503', 503);
      }
      return `Tóm tắt HTTP hợp lệ cho phim ${input.title}.`;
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
      options: `-c search_path=${schema}`,
      max: 5,
    });
    const schemaSql = await readFile(
      new URL('./test-fixtures/ai-schema.sql', import.meta.url),
      'utf8',
    );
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
        geminiModel: 'gemini-2.0-flash',
        geminiApiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        aiTimeoutMs: 10_000,
        maxSystemCallsPerDay: 1000,
        maxCustomerCallsPerDay: 5,
        summaryMaxWords: 150,
      },
      provider: fakeProvider,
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
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin?.end();
  });

  beforeEach(async () => {
    shouldFailProvider = false;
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

  test('returns AI summary with no-store, falls back on error, caches at 5/5', async () => {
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
    shouldFailProvider = true;
    const failRes = await fetch(`${baseUrl}/api/v1/ai/movies/${secondMovie.id}/summary`, {
      headers: { cookie: freshCustomer.cookie },
    });
    assert.equal(failRes.status, 200);
    const failBody = (await failRes.json()) as typeof okBody;
    assert.equal(failBody.data.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(failBody.data.isFallback, true);
    assert.equal(failBody.data.fallbackReason, 'AI_UNAVAILABLE');
  });
});
