import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import bcrypt from 'bcrypt';
import express from 'express';
import pg from 'pg';
import {
  createAccountsModule,
  type AccountsModule,
} from '../accounts-permissions/accounts.module.js';
import type { AccountsConfig } from '../accounts-permissions/accounts.types.js';
import { GenerationCoordinator } from './ai.coordinator.js';
import { aiErrorHandler } from './ai.routes.js';
import {
  AIProviderError,
  DEFAULT_AI_OUTPUT_POLICY,
  type AIGenerateTextRequest,
  type AIOutputPolicy,
  type AIProvider,
} from './ai.types.js';
import { AIUsagePolicy, PgAIUsageRepository } from './ai.usage.js';
import { createAISuggestionsModule } from './suggestion.module.js';
import type { SuggestionsView } from './suggestion.types.js';

const url = process.env.TEST_DATABASE_URL;
const describePg = url ? describe : describe.skip;
const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'CorrectHorse1!';
const accountsConfig: AccountsConfig = {
  jwtSecret: 'j'.repeat(40),
  jwtIssuer: 'cinehub-test',
  jwtAudience: 'cinehub-web',
  csrfSecret: 'c'.repeat(40),
  sessionTtlSeconds: 3600,
  bcryptCost: 4,
};

// Real migrations, so the constraints under test are the shipped ones. 007 is the reference seed.
const MIGRATIONS = [
  '001_extensions_accounts.sql',
  '002_catalog.sql',
  '003_cinema_scheduling.sql',
  '004_booking.sql',
  '005_ai.sql',
  '008_ai_usage_daily.sql',
  '009_room_layout_revisions.sql',
  '010_movie_submission_fields.sql',
];
const migration = async (name: string) =>
  (await readFile(new URL(`../../../../db/migrations/${name}`, import.meta.url), 'utf8')).replace(
    /^\s*CREATE\s+EXTENSION\b[^;]*;\s*$/gim,
    '',
  );

// Users: 1 distributor, 2 admin, 3 Alice, 4 Bob, 5 Cara (customers).
const ALICE = { id: '3', email: 'alice@example.test' };
const BOB = { id: '4', email: 'bob@example.test' };
const CARA = { id: '5', email: 'cara@example.test' };
const ACTION = '1';
const DRAMA = '2';
const SCIFI = '3';

describePg('UC23 Suggested for You on real PostgreSQL (HTTP)', { concurrency: false }, () => {
  const schema = 'ai_sugg_' + randomUUID().replaceAll('-', '');
  let admin: pg.Pool;
  let pool: pg.Pool;
  let accounts: AccountsModule;
  let usagePolicy: AIUsagePolicy;
  let server: Server;
  let baseUrl = '';
  let referenceSeed = '';

  // The service reads this object on every request, so a test can switch the cooldown on.
  const outputPolicy: AIOutputPolicy = { ...DEFAULT_AI_OUTPUT_POLICY, failureCooldownMs: 0 };
  const setCooldown = (ms: number) => {
    (outputPolicy as { failureCooldownMs: number }).failureCooldownMs = ms;
  };

  // Provider double: by default it suggests the first three candidates it is offered.
  let providerCalls = 0;
  let lastRequest: AIGenerateTextRequest | undefined;
  let behavior: (request: AIGenerateTextRequest) => Promise<string> = async (request) => {
    const ids = candidateIds(request);
    return JSON.stringify({
      suggestions: ids.slice(0, 3).map((id) => ({
        movieId: id,
        reason: 'Phù hợp với sở thích của bạn.',
      })),
    });
  };
  const candidateIds = (request: AIGenerateTextRequest): string[] =>
    (
      JSON.parse(/<candidates>(.*)<\/candidates>/s.exec(request.userPrompt)![1]!) as {
        movieId: string;
      }[]
    ).map((c) => c.movieId);
  const provider: AIProvider = {
    modelName: 'gemini-uc23-test',
    isConfigured: () => true,
    generateText: async (request) => {
      providerCalls += 1;
      lastRequest = request;
      return behavior(request);
    },
    generateMovieSummary: async () => 'unused',
  };

  before(async () => {
    if (!url || !/test/i.test(new URL(url).pathname)) {
      throw new Error('TEST_DATABASE_URL must point to a database whose name contains "test"');
    }
    admin = new pg.Pool({ connectionString: url, max: 1 });
    await admin.query('CREATE EXTENSION IF NOT EXISTS btree_gist'); // needed by 003's EXCLUDE
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new pg.Pool({
      connectionString: url,
      options: `-c search_path=${schema},public`,
      max: 12,
    });
    for (const file of MIGRATIONS) await pool.query(await migration(file));
    referenceSeed = await migration('007_seed_reference_data.sql');

    accounts = createAccountsModule({
      pool,
      config: accountsConfig,
      allowedOrigins: [ORIGIN],
      secureCookies: false,
      revocation: { releaseHoldsOfSession: async () => undefined },
    });
    usagePolicy = new AIUsagePolicy(new PgAIUsageRepository(pool), {
      maxSystemCallsPerDay: 1000,
      maxCustomerCallsPerDay: 5,
    });
    const suggestions = createAISuggestionsModule({
      pool,
      auth: accounts,
      ai: {
        provider,
        usagePolicy,
        coordinator: new GenerationCoordinator(pool, 10_000, 30),
        outputPolicy,
      },
      logger: { warn: () => undefined, error: () => undefined },
    });
    const app = express();
    app.use(express.json());
    app.use('/api/v1/auth', accounts.router);
    app.use('/api/v1', suggestions.router);
    app.use(accounts.errorHandler);
    app.use(aiErrorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin?.end();
  });

  // ---- fixtures -----------------------------------------------------------------------------
  const ids: Record<string, string> = {};

  afterEach(async () => {
    // Whatever the outcome, no generation may stay RUNNING (a leaked lease blocks later requests).
    const running = await pool.query("SELECT id FROM ai_generations WHERE state = 'RUNNING'");
    assert.equal(running.rowCount, 0, 'a generation was left RUNNING');
  });

  beforeEach(async () => {
    setCooldown(0);
    providerCalls = 0;
    lastRequest = undefined;
    behavior = async (request) =>
      JSON.stringify({
        suggestions: candidateIds(request)
          .slice(0, 3)
          .map((id) => ({ movieId: id, reason: 'Phù hợp với sở thích của bạn.' })),
      });
    await pool.query(
      `TRUNCATE ai_usage_daily, ai_generations, ai_suggestions, ai_suggestion_items, users, rooms, seat_types, movies, genres, system_settings RESTART IDENTITY CASCADE`,
    );
    await pool.query(referenceSeed);
    const hash = await bcrypt.hash(PASSWORD, 4);
    await pool.query(
      `INSERT INTO users (id, role, full_name, email, password_hash) OVERRIDING SYSTEM VALUE VALUES
        (1, 'DISTRIBUTOR', 'Dist', 'dist@example.test', $1),
        (2, 'ADMIN', 'Admin', 'admin@example.test', $1),
        (3, 'CUSTOMER', 'Alice', '${ALICE.email}', $1),
        (4, 'CUSTOMER', 'Bob', '${BOB.email}', $1),
        (5, 'CUSTOMER', 'Cara', '${CARA.email}', $1)`,
      [hash],
    );
    await pool.query(
      `INSERT INTO distributor_profiles (user_id, company_name, representative_name, tax_code, approval_status)
         VALUES (1, 'Acme', 'Dist', '0312345678', 'ACTIVE')`,
    );
    await pool.query(
      `INSERT INTO sessions (jti, user_id, expires_at)
         SELECT 'fx-' || u, u, clock_timestamp() + interval '1 day' FROM generate_series(3, 5) u`,
    );
    await pool.query(
      `INSERT INTO genres (name) VALUES ('Hành Động'), ('Chính Kịch'), ('Khoa Học Viễn Tưởng'), ('Hài')`,
    );
    await pool.query(
      `INSERT INTO rooms (name, screen_type, grid_rows, grid_cols) VALUES ('Room 01', '2D', 1, 12)`,
    );
    await pool.query(
      `INSERT INTO seats (room_id, row_label, seat_number, seat_type_id, grid_row, grid_col, col_span)
         SELECT 1, 'A', n, (SELECT id FROM seat_types WHERE code = 'STANDARD'), 1, n, 1
         FROM generate_series(1, 12) n ORDER BY n`,
    );
    // Movies 1-4 are published (3 are Now Showing, 5 is Coming Soon), 6 is a draft.
    await pool.query(
      `INSERT INTO movies (distributor_id, title, synopsis, duration_min, release_date, status, poster_path)
      VALUES
         (1, 'Phim Hành Động', 's', 100, current_date - 10, 'APPROVED', '/uploads/posters/m1.png'),
         (1, 'Phim Chính Kịch', 's', 110, current_date - 20, 'APPROVED', NULL),
         (1, 'Phim Khoa Học', 's', 120, current_date - 40, 'APPROVED', NULL),
         (1, 'Phim Hài', 's', 90, current_date - 30, 'APPROVED', NULL),
         (1, 'Phim Sắp Chiếu', 's', 95, current_date + 60, 'APPROVED', NULL),
         (1, 'Phim Nháp', 's', 95, current_date - 5, 'DRAFT', NULL)`,
    );
    await pool.query(
      `INSERT INTO movie_genres (movie_id, genre_id)
       VALUES (1, ${ACTION}), (2, ${DRAMA}), (3, ${SCIFI}), (4, 4), (5, ${ACTION}), (6, ${ACTION})`,
    );
    ids.m1past = await showtime(1, '-5 days');
    ids.m2past = await showtime(2, '-6 days');
    ids.m3past = await showtime(3, '-8 days');
    ids.m4past = await showtime(4, '-4 days');
    ids.m4future = await showtime(4, '2 days');
  });

  async function showtime(movieId: number, offset: string): Promise<string> {
    return (
      await pool.query<{ id: string }>(
        `INSERT INTO showtimes (movie_id, room_id, start_time, cleaning_minutes, end_time, created_by)
         SELECT $1::bigint, 1, s, 15, s + interval '2 hours', 2
           FROM (SELECT clock_timestamp() + $2::interval AS s) x
         RETURNING id::text AS id`,
        [movieId, offset],
      )
    ).rows[0]!.id;
  }

  /** A booking with one VALID or CANCELLED ticket per seat (a hold that became a booking). */
  async function book(
    user: { id: string },
    showtimeId: string,
    seats: number[],
    options: { cancelled?: boolean; daysAgo?: number } = {},
  ): Promise<void> {
    const hold = (
      await pool.query<{ id: string }>(
        `INSERT INTO holds (showtime_id, user_id, session_id, status, expires_at, closed_at)
         VALUES ($1::bigint, $2::bigint, 'fx-' || $2::text, 'CONVERTED',
                 clock_timestamp() + interval '1 day', clock_timestamp())
         RETURNING id::text AS id`,
        [showtimeId, user.id],
      )
    ).rows[0]!;
    const status = options.cancelled ? 'CANCELLED' : 'VALID';
    const booking = (
      await pool.query<{ id: string }>(
        `INSERT INTO bookings (booking_code, hold_id, user_id, showtime_id, status, total_amount,
                               created_at, cancelled_at)
         VALUES ($1, $2::bigint, $3::bigint, $4::bigint, $5::text, 90000 * $6::int,
                 clock_timestamp() - make_interval(days => $7::int),
                 CASE WHEN $5::text = 'CANCELLED' THEN clock_timestamp() END)
         RETURNING id::text AS id`,
        [
          `CH-${randomUUID().slice(0, 8)}`,
          hold.id,
          user.id,
          showtimeId,
          status,
          seats.length,
          options.daysAgo ?? 0,
        ],
      )
    ).rows[0]!;
    for (const seat of seats) {
      await pool.query(
        `INSERT INTO tickets (booking_id, showtime_id, seat_id, seat_type_id, unit_price, qr_code, status)
         VALUES ($1, $2, $3, (SELECT seat_type_id FROM seats WHERE id = $3), 90000, $4, $5)`,
        [booking.id, showtimeId, seat, `qr-${randomUUID()}`, status],
      );
    }
  }

  const prefer = (user: { id: string }, ...genreIds: string[]) =>
    pool.query(
      `INSERT INTO user_genre_preferences (user_id, genre_id)
       SELECT $1::bigint, g FROM unnest($2::bigint[]) g`,
      [user.id, genreIds],
    );

  async function login(email: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    assert.equal(res.status, 200, `login ${email}`);
    return res.headers.getSetCookie()[0]!.split(';')[0]!;
  }

  async function suggestions(cookie: string, query = '') {
    const res = await fetch(`${baseUrl}/api/v1/ai/suggestions${query}`, { headers: { cookie } });
    const body = (await res.json()) as { data?: SuggestionsView; error?: { code: string } };
    return { status: res.status, headers: res.headers, data: body.data!, error: body.error };
  }

  const one = async <T>(sql: string, params: unknown[] = []) =>
    (await pool.query(sql, params)).rows[0] as T;
  const usageOf = async (userId: string) =>
    Number(
      (
        await one<{ n: string }>(
          'SELECT COALESCE(sum(call_count), 0) AS n FROM ai_usage_daily WHERE user_id = $1',
          [userId],
        )
      ).n,
    );
  const storedLists = async () =>
    Number((await one<{ n: string }>('SELECT count(*) AS n FROM ai_suggestions')).n);
  const generationOf = async (userId: string) =>
    one<{ state: string; failure_reason: string | null }>(
      `SELECT state, failure_reason FROM ai_generations
        WHERE kind = 'SUGGESTIONS' AND scope_id = $1 ORDER BY id DESC LIMIT 1`,
      [userId],
    );

  // ---- access control -----------------------------------------------------------------------
  test('needs a session (401) and a Customer role (403)', async () => {
    const anonymous = await fetch(`${baseUrl}/api/v1/ai/suggestions`);
    assert.equal(anonymous.status, 401);
    for (const email of ['dist@example.test', 'admin@example.test']) {
      const res = await suggestions(await login(email));
      assert.equal(res.status, 403, email);
    }
    assert.equal(providerCalls, 0);
  });

  // ---- main flow ----------------------------------------------------------------------------
  test('UC23 main flow: 3 AI suggestions with a reason each, saved for 6 hours, quota used once', async () => {
    await prefer(ALICE, ACTION);
    const cookie = await login(ALICE.email);

    const res = await suggestions(cookie);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.data.label, 'AI');
    assert.equal(res.data.isFallback, false);
    assert.equal(res.data.fallbackReason, null);
    assert.equal(res.data.items.length, 3);
    assert.deepEqual(
      res.data.items.map((i) => i.rank),
      [1, 2, 3],
    );
    for (const item of res.data.items) {
      assert.equal(typeof item.reason, 'string');
      assert.deepEqual(Object.keys(item.movie).sort(), [
        'durationMin',
        'genres',
        'group',
        'id',
        'posterUrl',
        'releaseDate',
        'title',
      ]);
      assert.notEqual(item.movie.title, 'Phim Nháp'); // a draft is never suggested
    }
    // The preferred genre ranks first among the candidates sent to the AI.
    assert.equal(candidateIds(lastRequest!)[0], '1');
    assert.equal(res.data.items[0]!.movie.title, 'Phim Hành Động');
    assert.equal(res.data.items[0]!.movie.posterUrl, '/uploads/posters/m1.png');
    assert.equal(res.data.items[0]!.movie.group, 'NOW_SHOWING');

    assert.equal(providerCalls, 1);
    assert.equal(await usageOf(ALICE.id), 1);
    assert.equal(await storedLists(), 1);
    const row = await one<{ hours: number; items: string }>(
      `SELECT extract(epoch FROM (s.expires_at - s.generated_at)) / 3600 AS hours,
              (SELECT count(*) FROM ai_suggestion_items WHERE suggestion_id = s.id) AS items
         FROM ai_suggestions s WHERE s.user_id = $1`,
      [ALICE.id],
    );
    assert.equal(Number(row.hours), 6);
    assert.equal(Number(row.items), 3);
    assert.equal((await generationOf(ALICE.id)).state, 'ACCEPTED');
  });

  test('the request to the AI carries genres and catalogue only: no id, name, e-mail or booking', async () => {
    await prefer(ALICE, ACTION);
    await suggestions(await login(ALICE.email));
    const sent = lastRequest!.systemInstruction + lastRequest!.userPrompt;
    for (const secret of [ALICE.email, 'Alice', 'alice', 'fx-3', 'CH-', 'qr-', 'userId']) {
      assert.equal(sent.includes(secret), false, secret);
    }
    assert.equal(lastRequest!.responseMimeType, 'application/json');
  });

  test('a second visit reuses the stored list: no AI call, no quota, same list, same expiry', async () => {
    await prefer(ALICE, ACTION);
    const cookie = await login(ALICE.email);
    const first = await suggestions(cookie);
    const second = await suggestions(cookie);
    assert.deepEqual(second.data, first.data);
    assert.equal(providerCalls, 1);
    assert.equal(await usageOf(ALICE.id), 1);
    // Logging in again does not extend the lifetime either.
    const again = await suggestions(await login(ALICE.email));
    assert.equal(again.data.expiresAt, first.data.expiresAt);
    assert.equal(providerCalls, 1);
  });

  test('a stored list is still shown when the daily limit is reached (A7) and while the AI is down (A2)', async () => {
    await prefer(ALICE, ACTION);
    const cookie = await login(ALICE.email);
    const first = await suggestions(cookie);
    for (let i = 0; i < 4; i += 1) await usagePolicy.tryConsumeQuota(ALICE.id);
    assert.equal(await usageOf(ALICE.id), 5);
    behavior = async () => {
      throw new AIProviderError('AI_HTTP_ERROR', 'down', 503);
    };
    const res = await suggestions(cookie);
    assert.deepEqual(res.data, first.data);
    assert.equal(providerCalls, 1);
  });

  test('an expired list is regenerated; the customer still has one list only', async () => {
    await prefer(ALICE, ACTION);
    const cookie = await login(ALICE.email);
    await suggestions(cookie);
    await pool.query(
      `UPDATE ai_suggestions SET generated_at = clock_timestamp() - interval '7 hours',
                                 expires_at = clock_timestamp() - interval '1 hour'`,
    );
    const res = await suggestions(cookie);
    assert.equal(res.data.label, 'AI');
    assert.equal(providerCalls, 2);
    assert.equal(await storedLists(), 1);
    assert.equal(await usageOf(ALICE.id), 2);
  });

  test('changed preferences, or a movie that stops being published, invalidate the stored list', async () => {
    await prefer(ALICE, ACTION);
    const cookie = await login(ALICE.email);
    await suggestions(cookie);

    await prefer(ALICE, DRAMA);
    const changed = await suggestions(cookie);
    assert.equal(changed.data.fallbackReason, 'INPUTS_CHANGED');
    assert.equal(changed.data.isFallback, true);
    assert.equal(providerCalls, 1); // no immediate regeneration
    assert.equal(await storedLists(), 0);
    await suggestions(cookie);
    assert.equal(providerCalls, 2);

    await pool.query(`UPDATE movies SET status = 'DRAFT' WHERE id = 1`);
    const unpublished = await suggestions(cookie);
    assert.equal(unpublished.data.fallbackReason, 'INPUTS_CHANGED');
    assert.equal(providerCalls, 2);
    const res = await suggestions(cookie);
    assert.equal(providerCalls, 3);
    assert.equal(
      res.data.items.some((i) => i.movie.id === '1'),
      false,
    );
    assert.equal(await storedLists(), 1);
  });

  // ---- signals ------------------------------------------------------------------------------
  test('history signals: only past, non-cancelled bookings count, once per booking', async () => {
    await book(BOB, ids.m2past!, [1, 2]); // past, valid, two tickets: one booking
    await book(BOB, ids.m2past!, [3]); // a second past booking of a Drama
    await book(BOB, ids.m1past!, [1], { cancelled: true }); // cancelled: ignored
    await book(BOB, ids.m4future!, [1]); // not shown yet: not viewing history
    const res = await suggestions(await login(BOB.email));
    assert.equal(res.data.label, 'AI'); // history alone is enough data
    const prompt = lastRequest!.userPrompt;
    assert.match(prompt, /yêu thích: chưa chọn/);
    assert.match(prompt, /^Thể loại khách từng đặt vé.*: Chính Kịch \(2 lần\)$/m);
  });

  test('A1: no preferred genre and nothing but cancelled or upcoming bookings -> general list, no AI', async () => {
    await book(CARA, ids.m1past!, [1], { cancelled: true });
    await book(CARA, ids.m4future!, [1]);
    const res = await suggestions(await login(CARA.email));
    assert.equal(res.status, 200);
    assert.equal(res.data.isFallback, true);
    assert.equal(res.data.fallbackReason, 'INSUFFICIENT_DATA');
    assert.notEqual(res.data.label, 'AI');
    assert.equal(providerCalls, 0);
    assert.equal(await usageOf(CARA.id), 0);
    assert.equal(await storedLists(), 0);
  });

  test('fewer than 3 published movies: no AI call, no quota, no lease, a labelled general list', async () => {
    await prefer(ALICE, ACTION);
    await pool.query(`UPDATE movies SET status = 'DRAFT' WHERE id IN (3, 4, 5)`); // 1 and 2 remain
    const res = await suggestions(await login(ALICE.email));
    assert.equal(res.status, 200);
    assert.equal(res.data.isFallback, true);
    assert.equal(res.data.fallbackReason, 'INSUFFICIENT_CATALOGUE');
    assert.notEqual(res.data.label, 'AI');
    assert.deepEqual(
      res.data.items.map((i) => i.movie.id),
      ['1', '2'],
    );
    assert.equal(providerCalls, 0);
    assert.equal(await usageOf(ALICE.id), 0);
    assert.equal(await storedLists(), 0);
    const generations = await one<{ n: string }>('SELECT count(*) AS n FROM ai_generations');
    assert.equal(Number(generations.n), 0);

    // One more published movie and the AI is used again.
    await pool.query(`UPDATE movies SET status = 'APPROVED' WHERE id = 3`);
    const again = await suggestions(await login(ALICE.email));
    assert.equal(again.data.label, 'AI');
    assert.equal(providerCalls, 1);
  });

  // ---- general list -------------------------------------------------------------------------
  test('general list without sales: "Explore" in catalogue order, drafts excluded, no reasons', async () => {
    const res = await suggestions(await login(CARA.email));
    assert.equal(res.data.label, 'EXPLORE');
    assert.equal(res.data.title, 'Khám phá phim');
    // Now Showing newest first, then Coming Soon.
    assert.deepEqual(
      res.data.items.map((i) => [i.movie.id, i.movie.group, i.reason]),
      [
        ['1', 'NOW_SHOWING', null],
        ['2', 'NOW_SHOWING', null],
        ['4', 'NOW_SHOWING', null],
        ['3', 'NOW_SHOWING', null],
        ['5', 'COMING_SOON', null],
      ],
    );
    assert.equal(res.data.generatedAt, null);
    assert.equal(res.data.expiresAt, null);
  });

  test('general list with sales: "Popular" counts valid tickets of valid bookings of the last 30 days', async () => {
    await book(BOB, ids.m4past!, [1, 2, 3]); // movie 4: 3 paid tickets
    await book(BOB, ids.m3past!, [1]); // movie 3: 1 paid ticket
    await book(BOB, ids.m1past!, [1, 2, 3, 4, 5], { cancelled: true }); // refunded: not counted
    await book(BOB, ids.m2past!, [1, 2, 3, 4], { daysAgo: 40 }); // too old
    const res = await suggestions(await login(CARA.email));
    assert.equal(res.data.label, 'POPULAR');
    assert.equal(res.data.title, 'Phim phổ biến');
    assert.deepEqual(
      res.data.items.map((i) => [i.rank, i.movie.id, i.reason]),
      [
        [1, '4', null],
        [2, '3', null],
      ],
    );
    assert.equal(providerCalls, 0);
  });

  // ---- failures end in a labelled general list ----------------------------------------------
  test('A2: the AI is down -> 200 with a general list; the failure is recorded; nothing is saved', async () => {
    await prefer(ALICE, ACTION);
    behavior = async () => {
      throw new AIProviderError('AI_HTTP_ERROR', 'upstream 503', 503);
    };
    const res = await suggestions(await login(ALICE.email));
    assert.equal(res.status, 200);
    assert.equal(res.data.isFallback, true);
    assert.equal(res.data.fallbackReason, 'AI_UNAVAILABLE');
    assert.notEqual(res.data.label, 'AI');
    assert.ok(res.data.message);
    assert.equal(await storedLists(), 0);
    assert.deepEqual(await generationOf(ALICE.id), {
      state: 'FAILED',
      failure_reason: 'PROVIDER_ERROR',
    });
    assert.equal(providerCalls, 1); // no automatic retry
  });

  test('A2: the cooldown stops the same failing input from being sent to the AI again', async () => {
    await prefer(ALICE, ACTION);
    setCooldown(180_000);
    behavior = async () => {
      throw new AIProviderError('AI_HTTP_ERROR', 'upstream 503', 503);
    };
    const cookie = await login(ALICE.email);
    const first = await suggestions(cookie);
    const second = await suggestions(cookie);
    assert.equal(first.data.fallbackReason, 'AI_UNAVAILABLE');
    assert.equal(second.data.fallbackReason, 'AI_UNAVAILABLE');
    assert.equal(providerCalls, 1); // the second request never reached the AI
    assert.equal(await usageOf(ALICE.id), 1); // and did not cost a quota unit
    // Different inputs are not blocked by the cooldown.
    await prefer(ALICE, DRAMA);
    behavior = async (request) =>
      JSON.stringify({
        suggestions: candidateIds(request)
          .slice(0, 3)
          .map((id) => ({ movieId: id, reason: 'Hợp gu của bạn.' })),
      });
    const third = await suggestions(cookie);
    assert.equal(third.data.label, 'AI');
    assert.equal(providerCalls, 2);
  });

  test('A2: a timeout -> general list, recorded as TIMED_OUT', async () => {
    await prefer(ALICE, ACTION);
    behavior = async () => {
      throw new AIProviderError('AI_TIMEOUT', 'timed out after 10000ms');
    };
    const res = await suggestions(await login(ALICE.email));
    assert.equal(res.data.fallbackReason, 'AI_TIMEOUT');
    assert.equal((await generationOf(ALICE.id)).state, 'TIMED_OUT');
  });

  test('A3: invalid suggestions (unknown movies) -> general list, nothing saved', async () => {
    await prefer(ALICE, ACTION);
    behavior = async () =>
      JSON.stringify({
        suggestions: [
          { movieId: '1', reason: 'Hợp gu của bạn.' },
          { movieId: '6', reason: 'Phim nháp không được xuất bản.' },
          { movieId: '999', reason: 'Phim không tồn tại.' },
        ],
      });
    const res = await suggestions(await login(ALICE.email));
    assert.equal(res.data.fallbackReason, 'INVALID_OUTPUT');
    assert.equal(res.data.isFallback, true);
    assert.equal(await storedLists(), 0);
    assert.equal((await generationOf(ALICE.id)).failure_reason, 'INVALID_OUTPUT');
  });

  test('A7: at the daily limit and with no stored list -> general list, the AI is not called', async () => {
    await prefer(ALICE, ACTION);
    for (let i = 0; i < 5; i += 1) await usagePolicy.tryConsumeQuota(ALICE.id);
    const res = await suggestions(await login(ALICE.email));
    assert.equal(res.data.fallbackReason, 'DAILY_LIMIT_REACHED');
    assert.equal(providerCalls, 0);
    assert.equal(await usageOf(ALICE.id), 5);
  });

  test('A5: preferences change while the AI is working -> not saved, general list, no regeneration loop', async () => {
    await prefer(ALICE, ACTION);
    behavior = async (request) => {
      await prefer(ALICE, SCIFI); // the customer edits the profile (UC03) during the call
      return JSON.stringify({
        suggestions: candidateIds(request)
          .slice(0, 3)
          .map((id) => ({ movieId: id, reason: 'Hợp gu của bạn.' })),
      });
    };
    const res = await suggestions(await login(ALICE.email));
    assert.equal(res.data.fallbackReason, 'INPUTS_CHANGED');
    assert.equal(res.data.isFallback, true);
    assert.equal(providerCalls, 1);
    assert.equal(await storedLists(), 0);
    assert.equal((await generationOf(ALICE.id)).state, 'SUPERSEDED');
  });

  // ---- concurrency and isolation ------------------------------------------------------------
  test('two simultaneous requests of one customer share one generation and one quota unit', async () => {
    await prefer(ALICE, ACTION);
    behavior = async (request) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return JSON.stringify({
        suggestions: candidateIds(request)
          .slice(0, 3)
          .map((id) => ({ movieId: id, reason: 'Hợp gu của bạn.' })),
      });
    };
    const cookie = await login(ALICE.email);
    const [a, b] = await Promise.all([suggestions(cookie), suggestions(cookie)]);
    assert.equal(a.data.label, 'AI');
    assert.equal(b.data.label, 'AI');
    assert.deepEqual(
      a.data.items.map((i) => i.movie.id),
      b.data.items.map((i) => i.movie.id),
    );
    assert.equal(providerCalls, 1);
    assert.equal(await usageOf(ALICE.id), 1);
    assert.equal(await storedLists(), 1);
  });

  test('lists are separate per customer, and the customer always comes from the session', async () => {
    await prefer(ALICE, ACTION);
    await prefer(BOB, DRAMA);
    const alice = await suggestions(await login(ALICE.email));
    const bob = await suggestions(
      await login(BOB.email),
      `?userId=${ALICE.id}&customerId=${ALICE.id}`,
    );
    assert.equal(alice.data.label, 'AI');
    assert.equal(bob.data.label, 'AI');
    assert.equal(providerCalls, 2);
    assert.equal(await storedLists(), 2);
    const owners = (await pool.query('SELECT user_id::text AS u FROM ai_suggestions ORDER BY 1'))
      .rows;
    assert.deepEqual(
      owners.map((r) => r.u),
      [ALICE.id, BOB.id],
    );
    assert.equal(await usageOf(ALICE.id), 1);
    assert.equal(await usageOf(BOB.id), 1);
  });
});
