import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, describe, test } from 'node:test';
import pg from 'pg';
import { GenerationCoordinator } from './ai.coordinator.js';
import { AISummaryService, PgAICatalogRepository } from './ai.service.js';
import {
  AIAssistantError,
  AIProviderError,
  DEFAULT_AI_OUTPUT_POLICY,
  type AIProvider,
  type SummaryPromptInput,
} from './ai.types.js';
import { AIUsagePolicy, PgAIUsageRepository } from './ai.usage.js';

const url = process.env.TEST_DATABASE_URL;

interface FakeProviderBehavior {
  configured?: boolean;
  handler?: (input: SummaryPromptInput, timeoutMs?: number) => Promise<string>;
}

function createFakeProvider(behavior: FakeProviderBehavior = {}) {
  let calls = 0;
  let configured = behavior.configured ?? true;
  let handler =
    behavior.handler ??
    (async (input: SummaryPromptInput) =>
      `Tóm tắt không tiết lộ nội dung cho phim ${input.title}: kịch tính và giàu cảm xúc.`);

  const provider: AIProvider = {
    modelName: 'gemini-test-double',
    isConfigured: () => configured,
    generateText: async () => {
      calls += 1;
      return 'Generated text';
    },
    generateMovieSummary: async (input, timeoutMs) => {
      calls += 1;
      return handler(input, timeoutMs);
    },
  };

  return {
    provider,
    getCallCount: () => calls,
    resetCalls: () => {
      calls = 0;
    },
    setConfigured: (next: boolean) => {
      configured = next;
    },
    setHandler: (next: (input: SummaryPromptInput, timeoutMs?: number) => Promise<string>) => {
      handler = next;
    },
  };
}

describe('AI Assistant UC22 on real PostgreSQL', { skip: !url, concurrency: false }, () => {
  const schema = 'ai_test_' + randomUUID().replaceAll('-', '');
  let admin: pg.Pool;
  let pool: pg.Pool;
  let distributorId = '';
  let customer1Id = '';
  let customer2Id = '';
  let customer3Id = '';
  let approvedMovieId = '';
  let secondMovieId = '';
  let emptySynopsisMovieId = '';
  let draftMovieId = '';

  before(async () => {
    if (!url || !/test/i.test(new URL(url).pathname)) {
      throw new Error('TEST_DATABASE_URL must point to a database whose name contains "test"');
    }
    admin = new pg.Pool({ connectionString: url, max: 1 });
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new pg.Pool({
      connectionString: url,
      options: `-c search_path=${schema}`,
      max: 10,
    });
    const schemaSql = await readFile(
      new URL('./test-fixtures/ai-schema.sql', import.meta.url),
      'utf8',
    );
    await pool.query(schemaSql);
  });

  after(async () => {
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin?.end();
  });

  beforeEach(async () => {
    await pool.query(
      `TRUNCATE ai_usage_daily, ai_generations, ai_summaries, movie_genres, movies, genres,
                sessions, distributor_profiles, login_attempts, users RESTART IDENTITY CASCADE`,
    );

    const userRows = (
      await pool.query<{ id: string }>(
        `INSERT INTO users (role, full_name, email, password_hash, status) VALUES
           ('DISTRIBUTOR', 'Studio A', 'dist@example.com', 'hash', 'ACTIVE'),
           ('CUSTOMER', 'Khach 1', 'c1@example.com', 'hash', 'ACTIVE'),
           ('CUSTOMER', 'Khach 2', 'c2@example.com', 'hash', 'ACTIVE'),
           ('CUSTOMER', 'Khach 3', 'c3@example.com', 'hash', 'ACTIVE')
         RETURNING id::text AS id`,
      )
    ).rows;
    distributorId = userRows[0]!.id;
    customer1Id = userRows[1]!.id;
    customer2Id = userRows[2]!.id;
    customer3Id = userRows[3]!.id;

    const genreRows = (
      await pool.query<{ id: string }>(
        `INSERT INTO genres (name) VALUES ('Hành Động'), ('Khoa Học') RETURNING id::text AS id`,
      )
    ).rows;

    const movieRows = (
      await pool.query<{ id: string }>(
        `INSERT INTO movies (distributor_id, title, synopsis, duration_min, release_date, status)
         VALUES
           ($1, 'Ánh Sáng Phương Bắc', 'Nhà nghiên cứu khám phá vùng cực bí ẩn.',
            120, '2026-11-10', 'APPROVED'),
           ($1, 'Chuyến Tàu Đêm', 'Cuộc gặp gỡ tình cờ trên chuyến tàu đêm.',
            105, '2026-11-11', 'APPROVED'),
           ($1, 'Phim Thiếu Mô Tả', '   ', 95, '2026-11-12', 'APPROVED'),
           ($1, 'Phim Nháp', 'Chưa được phê duyệt phát hành.', 90, '2026-11-13', 'DRAFT')
         RETURNING id::text AS id`,
        [distributorId],
      )
    ).rows;
    approvedMovieId = movieRows[0]!.id;
    secondMovieId = movieRows[1]!.id;
    emptySynopsisMovieId = movieRows[2]!.id;
    draftMovieId = movieRows[3]!.id;

    await pool.query('INSERT INTO movie_genres (movie_id, genre_id) VALUES ($1, $2), ($1, $3)', [
      approvedMovieId,
      genreRows[0]!.id,
      genreRows[1]!.id,
    ]);
  });

  function makeService(
    provider: AIProvider,
    overrides: { maxSystemCallsPerDay?: number; maxCustomerCallsPerDay?: number } = {},
  ) {
    const usagePolicy = new AIUsagePolicy(new PgAIUsageRepository(pool), {
      maxSystemCallsPerDay: overrides.maxSystemCallsPerDay ?? 1000,
      maxCustomerCallsPerDay: overrides.maxCustomerCallsPerDay ?? 5,
    });
    const coordinator = new GenerationCoordinator(pool, 10_000, 30);
    const catalogRepo = new PgAICatalogRepository(pool);
    return {
      usagePolicy,
      coordinator,
      service: new AISummaryService({
        catalogRepo,
        coordinator,
        usagePolicy,
        provider,
        outputPolicy: DEFAULT_AI_OUTPUT_POLICY,
        logger: { warn: () => undefined, error: () => undefined },
      }),
    };
  }

  test('cache miss persists; cache hit consumes zero quota even at 5/5 limit', async () => {
    const fake = createFakeProvider();
    const { service, usagePolicy } = makeService(fake.provider);

    const first = await service.getMovieSummary(approvedMovieId, customer1Id);
    assert.equal(first.label, 'AI');
    assert.equal(first.isFallback, false);
    assert.equal(first.fallbackReason, null);
    assert.equal(fake.getCallCount(), 1);

    const snap1 = await usagePolicy.getUsageSnapshot(customer1Id);
    assert.equal(snap1.customerCalls, 1);
    assert.equal(snap1.systemCalls, 1);

    // Exhaust customer2's 5/5 daily quota before requesting the cached movie.
    await pool.query(
      `INSERT INTO ai_usage_daily (usage_date, user_id, call_count)
       VALUES ((clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, $1, 5)`,
      [customer2Id],
    );

    const cached = await service.getMovieSummary(approvedMovieId, customer2Id);
    assert.equal(cached.label, 'AI');
    assert.equal(cached.isFallback, false);
    assert.equal(cached.summary, first.summary);
    assert.equal(fake.getCallCount(), 1);

    const snap2 = await usagePolicy.getUsageSnapshot(customer2Id);
    assert.equal(snap2.customerCalls, 5);
    assert.equal(snap2.systemCalls, 6);
  });

  test('synopsis change invalidates cached summary automatically (UC22 2.22.3)', async () => {
    const fake = createFakeProvider({
      handler: async (input) => `Bản tóm tắt mới cho nội dung: ${input.synopsis}`,
    });
    const { service } = makeService(fake.provider);

    const first = await service.getMovieSummary(approvedMovieId, customer1Id);
    assert.match(first.summary, /vùng cực bí ẩn/);
    assert.equal(fake.getCallCount(), 1);

    await pool.query('UPDATE movies SET synopsis = $1 WHERE id = $2', [
      'Đội thám hiểm bước vào hành trình vượt sa mạc cát nóng.',
      approvedMovieId,
    ]);

    const regenerated = await service.getMovieSummary(approvedMovieId, customer2Id);
    assert.equal(regenerated.label, 'AI');
    assert.match(regenerated.summary, /sa mạc cát nóng/);
    assert.equal(fake.getCallCount(), 2);
  });

  test('enforces dual daily quota: 5 calls/customer and 1000 calls/system (NFR7)', async () => {
    const fake = createFakeProvider();
    const { service } = makeService(fake.provider);

    // Create 6 distinct approved uncached movies for customer1.
    const extraMovies = (
      await pool.query<{ id: string }>(
        `INSERT INTO movies (distributor_id, title, synopsis, duration_min, release_date, status)
         VALUES
           ($1, 'M1', 'Synopsis M1', 100, '2026-11-01', 'APPROVED'),
           ($1, 'M2', 'Synopsis M2', 100, '2026-11-02', 'APPROVED'),
           ($1, 'M3', 'Synopsis M3', 100, '2026-11-03', 'APPROVED'),
           ($1, 'M4', 'Synopsis M4', 100, '2026-11-04', 'APPROVED'),
           ($1, 'M5', 'Synopsis M5', 100, '2026-11-05', 'APPROVED'),
           ($1, 'M6', 'Synopsis M6', 100, '2026-11-06', 'APPROVED')
         RETURNING id::text AS id`,
        [distributorId],
      )
    ).rows;

    for (let i = 0; i < 5; i += 1) {
      const ok = await service.getMovieSummary(extraMovies[i]!.id, customer1Id);
      assert.equal(ok.label, 'AI');
    }
    assert.equal(fake.getCallCount(), 5);

    const sixth = await service.getMovieSummary(extraMovies[5]!.id, customer1Id);
    assert.equal(sixth.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(sixth.isFallback, true);
    assert.equal(sixth.fallbackReason, 'DAILY_LIMIT_REACHED');
    assert.equal(sixth.summary, 'Synopsis M6');
    assert.equal(fake.getCallCount(), 5);

    // System total approaches 1000 (5 from customer1 + 994 from customer2 = 999).
    await pool.query(
      `INSERT INTO ai_usage_daily (usage_date, user_id, call_count)
       VALUES ((clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, $1, 994)`,
      [customer2Id],
    );

    const call1000 = await service.getMovieSummary(extraMovies[5]!.id, customer3Id);
    assert.equal(call1000.label, 'AI');
    assert.equal(fake.getCallCount(), 6);

    const call1001 = await service.getMovieSummary(secondMovieId, customer3Id);
    assert.equal(call1001.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(call1001.isFallback, true);
    assert.equal(call1001.fallbackReason, 'SYSTEM_LIMIT_REACHED');
    assert.equal(fake.getCallCount(), 6);
  });

  test('single-flight coalesces concurrent identical calls to one provider invoke', async () => {
    let enteredCalls = 0;
    let releaseProvider: (() => void) | undefined;
    const providerGate = new Promise<void>((resolve) => {
      releaseProvider = resolve;
    });
    const fake = createFakeProvider({
      handler: async (input) => {
        enteredCalls += 1;
        await providerGate;
        return `Tóm tắt dùng chung cho ${input.title}.`;
      },
    });
    const { service, usagePolicy } = makeService(fake.provider);

    const pending = Promise.all([
      service.getMovieSummary(approvedMovieId, customer1Id),
      service.getMovieSummary(approvedMovieId, customer2Id),
      service.getMovieSummary(approvedMovieId, customer3Id),
      service.getMovieSummary(approvedMovieId, customer1Id),
      service.getMovieSummary(approvedMovieId, customer2Id),
    ]);

    // Wait briefly for all 5 concurrent callers to claim or join the single-flight lease.
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(enteredCalls, 1);
    releaseProvider?.();
    const results = await pending;

    assert.equal(fake.getCallCount(), 1);
    for (const view of results) {
      assert.equal(view.label, 'AI');
      assert.equal(view.isFallback, false);
      assert.equal(view.summary, 'Tóm tắt dùng chung cho Ánh Sáng Phương Bắc.');
    }

    const totalRow = await usagePolicy.getUsageSnapshot(customer1Id);
    assert.equal(totalRow.systemCalls, 1);
  });

  test('single-flight followers fall back cleanly without retrying when leader fails', async () => {
    let enteredCalls = 0;
    let releaseProvider: (() => void) | undefined;
    const providerGate = new Promise<void>((resolve) => {
      releaseProvider = resolve;
    });
    const fake = createFakeProvider({
      handler: async () => {
        enteredCalls += 1;
        await providerGate;
        throw new AIProviderError('AI_TIMEOUT', 'timed out');
      },
    });
    const { service } = makeService(fake.provider);

    const pending = Promise.all([
      service.getMovieSummary(approvedMovieId, customer1Id),
      service.getMovieSummary(approvedMovieId, customer2Id),
      service.getMovieSummary(approvedMovieId, customer3Id),
    ]);

    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(enteredCalls, 1);
    releaseProvider?.();
    const results = await pending;

    assert.equal(fake.getCallCount(), 1);
    for (const view of results) {
      assert.equal(view.label, 'ORIGINAL_SYNOPSIS');
      assert.equal(view.isFallback, true);
      assert.equal(view.fallbackReason, 'AI_TIMEOUT');
    }
  });

  test('exhausted customer does not block concurrent non-exhausted customer', async () => {
    await pool.query(
      `INSERT INTO ai_usage_daily (usage_date, user_id, call_count)
       VALUES ((clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, $1, 5)`,
      [customer1Id],
    );
    let releaseProvider: (() => void) | undefined;
    const providerGate = new Promise<void>((resolve) => {
      releaseProvider = resolve;
    });
    const fake = createFakeProvider({
      handler: async (input) => {
        await providerGate;
        return `Tóm tắt an toàn cho ${input.title}.`;
      },
    });
    const { service } = makeService(fake.provider);

    const pExhausted = service.getMovieSummary(approvedMovieId, customer1Id);
    const pFresh = service.getMovieSummary(approvedMovieId, customer2Id);
    const exhaustedView = await pExhausted;
    releaseProvider?.();
    const freshView = await pFresh;

    assert.equal(exhaustedView.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(exhaustedView.fallbackReason, 'DAILY_LIMIT_REACHED');
    assert.equal(freshView.label, 'AI');
    assert.equal(freshView.summary, 'Tóm tắt an toàn cho Ánh Sáng Phương Bắc.');
    assert.equal(fake.getCallCount(), 1);
  });

  test('fallbacks for unconfigured, >150 word output, missing synopsis, and 404', async () => {
    const fake = createFakeProvider({ configured: false });
    const { service } = makeService(fake.provider);

    const unconfigured = await service.getMovieSummary(approvedMovieId, customer1Id);
    assert.equal(unconfigured.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(unconfigured.fallbackReason, 'AI_UNAVAILABLE');
    assert.equal(fake.getCallCount(), 0);

    fake.setConfigured(true);
    fake.setHandler(async () => Array.from({ length: 151 }, () => 'từ').join(' '));
    const tooLong = await service.getMovieSummary(approvedMovieId, customer1Id);
    assert.equal(tooLong.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(tooLong.fallbackReason, 'INVALID_OUTPUT');

    const { rows: summaryRows } = await pool.query('SELECT count(*)::int AS n FROM ai_summaries');
    assert.equal(summaryRows[0]!.n, 0);

    const missing = await service.getMovieSummary(emptySynopsisMovieId, customer1Id);
    assert.equal(missing.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(missing.fallbackReason, 'MISSING_SYNOPSIS');
    assert.equal(missing.summary, '');

    await assert.rejects(
      service.getMovieSummary(draftMovieId, customer1Id),
      (err: unknown) => err instanceof AIAssistantError && err.status === 404,
    );
  });

  test('UC22 A4 and A1 late deadline discard stale or expired results', async () => {
    const fake = createFakeProvider({
      handler: async () => {
        await pool.query('UPDATE movies SET synopsis = $1 WHERE id = $2', [
          'Mô tả mới cập nhật giữa chừng.',
          approvedMovieId,
        ]);
        return 'Tóm tắt dựa trên mô tả cũ.';
      },
    });
    const { service } = makeService(fake.provider);

    const changed = await service.getMovieSummary(approvedMovieId, customer1Id);
    assert.equal(changed.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(changed.isFallback, true);
    assert.equal(changed.summary, 'Mô tả mới cập nhật giữa chừng.');

    const cacheAfterA4 = await pool.query('SELECT count(*)::int AS n FROM ai_summaries');
    assert.equal(cacheAfterA4.rows[0]!.n, 0);

    // Simulate deadline expiring before provider returns.
    fake.setHandler(async () => {
      await pool.query(
        `UPDATE ai_generations
         SET deadline_at = clock_timestamp() - interval '1 second'
         WHERE scope_id = $1`,
        [secondMovieId],
      );
      return 'Kết quả đến trễ.';
    });
    const late = await service.getMovieSummary(secondMovieId, customer2Id);
    assert.equal(late.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(late.fallbackReason, 'AI_TIMEOUT');
    const cacheAfterLate = await pool.query('SELECT count(*)::int AS n FROM ai_summaries');
    assert.equal(cacheAfterLate.rows[0]!.n, 0);
  });

  test('UC22 A5: storage write error returns summary without claiming cache save', async () => {
    await pool.query(`
      CREATE OR REPLACE FUNCTION fail_ai_summaries_write()
      RETURNS TRIGGER AS $$
      BEGIN
        RAISE EXCEPTION 'simulated disk full';
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER trg_fail_ai_summaries_write
        BEFORE INSERT OR UPDATE ON ai_summaries
        FOR EACH ROW EXECUTE FUNCTION fail_ai_summaries_write();
    `);

    try {
      const fake = createFakeProvider();
      const { service } = makeService(fake.provider);
      const view = await service.getMovieSummary(approvedMovieId, customer1Id);
      assert.equal(view.label, 'AI');
      assert.equal(view.isFallback, false);
      assert.equal(fake.getCallCount(), 1);

      const { rows } = await pool.query('SELECT count(*)::int AS n FROM ai_summaries');
      assert.equal(rows[0]!.n, 0);
    } finally {
      await pool.query('DROP TRIGGER IF EXISTS trg_fail_ai_summaries_write ON ai_summaries');
      await pool.query('DROP FUNCTION IF EXISTS fail_ai_summaries_write()');
    }
  });

  test('PgAIUsageRepository uses Asia/Ho_Chi_Minh cinema local date boundary', async () => {
    const usageRepo = new PgAIUsageRepository(pool);
    // 18:00 UTC on Nov 17 is already 01:00 on Nov 18 in Asia/Ho_Chi_Minh.
    const nextLocalDay = new Date('2026-11-17T18:00:00Z');
    const prevLocalDay = new Date('2026-11-17T16:59:59Z');

    const r1 = await usageRepo.tryConsumeDailyQuota(customer1Id, 1000, 5, prevLocalDay);
    assert.equal(r1.allowed, true);
    assert.equal(r1.usageDate, '2026-11-17');

    const r2 = await usageRepo.tryConsumeDailyQuota(customer1Id, 1000, 5, nextLocalDay);
    assert.equal(r2.allowed, true);
    assert.equal(r2.usageDate, '2026-11-18');
    assert.equal(r2.customerCalls, 1);
  });
});
