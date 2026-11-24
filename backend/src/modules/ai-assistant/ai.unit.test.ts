import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  SUMMARY_LANGUAGE,
  SUMMARY_PROMPT_VERSION,
  buildSpoilerFreeSummaryPrompt,
  computeSummaryContextHash,
  containsPiiMarkers,
} from './ai.prompts.js';
import {
  AISummaryService,
  type AICatalogRepository,
  type AISummaryCoordinator,
} from './ai.service.js';
import { AIAssistantError, AIProviderError, type AIProvider } from './ai.types.js';
import { AIUsagePolicy, type AIUsageRepository } from './ai.usage.js';
import { AIOutputValidator, countWords } from './ai.validator.js';
import { GeminiProviderAdapter } from './gemini.provider.js';

describe('ai.prompts', () => {
  test('buildSpoilerFreeSummaryPrompt builds safe Vietnamese prompt without PII', () => {
    const prompt = buildSpoilerFreeSummaryPrompt({
      movieId: '42',
      title: 'Hành Tinh Băng',
      synopsis: 'Một phi hành gia tìm cách sinh tồn trong năm 2026 suốt 120 phút.',
      genres: ['Khoa Học Viễn Tưởng', 'Phiêu Lưu'],
      durationMin: 120,
      maxWords: 150,
    });

    assert.match(prompt.systemInstruction, /SPOILER-FREE/);
    assert.match(prompt.systemInstruction, /150 từ/);
    assert.match(prompt.userPrompt, /Hành Tinh Băng/);
    assert.match(prompt.userPrompt, /Khoa Học Viễn Tưởng, Phiêu Lưu/);
    assert.match(prompt.userPrompt, /120 phút/);
    assert.equal(containsPiiMarkers(prompt.systemInstruction), false);
    assert.equal(containsPiiMarkers(prompt.userPrompt), false);
  });

  test('containsPiiMarkers flags PII/secrets and ignores normal film metadata', () => {
    assert.equal(containsPiiMarkers('Liên hệ user@example.com để nhận vé.'), true);
    assert.equal(containsPiiMarkers('Số điện thoại 0912345678 của khách.'), true);
    assert.equal(containsPiiMarkers('Gọi +84 912 345 678 ngay.'), true);
    assert.equal(containsPiiMarkers('Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghij.klmnopqrst'), true);
    assert.equal(containsPiiMarkers('Key AIzaSyDummySecretValue1234567890abcd'), true);
    assert.equal(containsPiiMarkers('Vé CH1-0123456789abcdef0123456789abcdef'), true);

    assert.equal(
      containsPiiMarkers('Điệp viên 007 trở lại năm 2026 với giá vé 90.000 đ trong 120 phút.'),
      false,
    );
  });

  test('computeSummaryContextHash changes on synopsis, language, maxWords, or version', () => {
    const baseHash = computeSummaryContextHash({
      synopsis: 'Một câu chuyện cảm động về tình bạn.',
      language: SUMMARY_LANGUAGE,
      maxWords: 150,
      promptVersion: SUMMARY_PROMPT_VERSION,
    });

    assert.equal(
      computeSummaryContextHash({
        synopsis: '  Một   câu chuyện cảm động về tình bạn.  ',
        language: SUMMARY_LANGUAGE,
        maxWords: 150,
        promptVersion: SUMMARY_PROMPT_VERSION,
      }),
      baseHash,
    );

    assert.notEqual(
      computeSummaryContextHash({
        synopsis: 'Một câu chuyện khác hoàn toàn.',
        language: SUMMARY_LANGUAGE,
        maxWords: 150,
        promptVersion: SUMMARY_PROMPT_VERSION,
      }),
      baseHash,
    );

    assert.notEqual(
      computeSummaryContextHash({
        synopsis: 'Một câu chuyện cảm động về tình bạn.',
        language: 'en',
        maxWords: 150,
        promptVersion: SUMMARY_PROMPT_VERSION,
      }),
      baseHash,
    );

    assert.notEqual(
      computeSummaryContextHash({
        synopsis: 'Một câu chuyện cảm động về tình bạn.',
        language: SUMMARY_LANGUAGE,
        maxWords: 120,
        promptVersion: SUMMARY_PROMPT_VERSION,
      }),
      baseHash,
    );

    assert.notEqual(
      computeSummaryContextHash({
        synopsis: 'Một câu chuyện cảm động về tình bạn.',
        language: SUMMARY_LANGUAGE,
        maxWords: 150,
        promptVersion: 'uc22-vi-v2',
      }),
      baseHash,
    );
  });
});

describe('AIOutputValidator', () => {
  const validator = new AIOutputValidator();
  const title = 'Bóng Đêm Thành Phố';
  const synopsis = 'Một thám tử trẻ điều tra chuỗi sự kiện bí ẩn tại thành phố cảng.';

  test('accepts normalized prose up to 150 words', () => {
    const words150 = Array.from({ length: 150 }, (_, idx) => `từ${idx + 1}`).join(' ');
    assert.equal(countWords(words150), 150);
    const res = validator.validateSummary(`  ${words150} \n`, title, synopsis, 150);
    assert.deepEqual(res, { valid: true, summary: words150 });
  });

  test('rejects 151 words, empty output, HTML tags, refusal boilerplate, and PII', () => {
    const words151 = Array.from({ length: 151 }, (_, idx) => `từ${idx + 1}`).join(' ');
    assert.deepEqual(validator.validateSummary(words151, title, synopsis, 150), {
      valid: false,
      reason: 'SUMMARY_TOO_LONG',
    });

    assert.deepEqual(validator.validateSummary('   \n\t ', title, synopsis), {
      valid: false,
      reason: 'EMPTY_OUTPUT',
    });

    assert.deepEqual(
      validator.validateSummary('<script>alert(1)</script> Tóm tắt phim', title, synopsis),
      { valid: false, reason: 'UNSAFE_HTML_CONTENT' },
    );

    assert.deepEqual(validator.validateSummary('<p>Tóm tắt hay</p>', title, synopsis), {
      valid: false,
      reason: 'UNSAFE_HTML_CONTENT',
    });

    assert.deepEqual(
      validator.validateSummary('Xin lỗi, tôi không thể tóm tắt bộ phim này.', title, synopsis),
      { valid: false, reason: 'MODEL_REFUSAL' },
    );

    assert.deepEqual(
      validator.validateSummary('Liên hệ admin@cinehub.vn để biết thêm.', title, synopsis),
      { valid: false, reason: 'PII_DETECTED' },
    );
  });

  test('rejects spoiler ending phrases unless present in distributor synopsis', () => {
    for (const spoilerText of [
      'Bộ phim mở màn gay cấn và ở cuối phim kẻ phản diện lộ diện.',
      'Cái kết của bộ phim khiến khán giả bất ngờ.',
      'Kết thúc phim để lại nhiều suy ngẫm.',
      'Hóa ra trùm cuối là người đồng hành từ đầu.',
      'Nhân vật chính chết trong trận chiến cuối cùng.',
    ]) {
      assert.deepEqual(validator.validateSummary(spoilerText, title, synopsis), {
        valid: false,
        reason: 'SPOILER_DETECTED',
      });
    }

    const synopsisWithEndingWord = 'Hành trình đi đến cái kết của một kỷ nguyên hào hùng.';
    const safeParaphrase = 'Bộ phim khắc họa hành trình đi đến cái kết của một kỷ nguyên.';
    assert.deepEqual(validator.validateSummary(safeParaphrase, title, synopsisWithEndingWord), {
      valid: true,
      summary: safeParaphrase,
    });
  });
});

describe('GeminiProviderAdapter', () => {
  test('reports unconfigured and refuses to call fetch when apiKey is missing', async () => {
    let fetchCalled = false;
    const provider = new GeminiProviderAdapter({
      apiKey: '   ',
      model: 'gemini-2.0-flash',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response('{}', { status: 200 });
      },
    });

    assert.equal(provider.isConfigured(), false);
    await assert.rejects(
      provider.generateText({ systemInstruction: 'sys', userPrompt: 'usr' }),
      (err: unknown) => err instanceof AIProviderError && err.code === 'AI_NOT_CONFIGURED',
    );
    assert.equal(fetchCalled, false);
  });

  test('sends x-goog-api-key header (never in URL) and parses candidate text', async () => {
    let seenUrl = '';
    let seenHeaderKey: string | null = null;
    let seenMethod = '';

    const provider = new GeminiProviderAdapter({
      apiKey: 'secret-test-key',
      model: 'gemini-2.0-flash',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/',
      defaultTimeoutMs: 5000,
      fetchImpl: async (input, init) => {
        seenUrl = String(input);
        seenMethod = init?.method ?? '';
        seenHeaderKey = new Headers(init?.headers).get('x-goog-api-key');
        return new Response(
          JSON.stringify({
            candidates: [
              {
                finishReason: 'STOP',
                content: { parts: [{ text: '  Tóm tắt phim hấp dẫn.  ' }] },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });

    const out = await provider.generateMovieSummary({
      movieId: '1',
      title: 'Dune',
      synopsis: 'Cuộc chiến trên hành tinh cát.',
      genres: ['Khoa Học'],
      durationMin: 155,
    });

    assert.equal(out, 'Tóm tắt phim hấp dẫn.');
    assert.equal(seenMethod, 'POST');
    assert.equal(
      seenUrl,
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent',
    );
    assert.equal(seenUrl.includes('secret-test-key'), false);
    assert.equal(seenHeaderKey, 'secret-test-key');
  });

  test('maps timeout abort to AI_TIMEOUT without retries', async () => {
    let calls = 0;
    const provider = new GeminiProviderAdapter({
      apiKey: 'secret-test-key',
      model: 'gemini-2.0-flash',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      defaultTimeoutMs: 120,
      fetchImpl: (_input, init) => {
        calls += 1;
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              reject(new DOMException('The operation was aborted.', 'AbortError'));
            },
            { once: true },
          );
        });
      },
    });

    await assert.rejects(
      provider.generateText({ systemInstruction: 'sys', userPrompt: 'usr' }, 120),
      (err: unknown) => err instanceof AIProviderError && err.code === 'AI_TIMEOUT',
    );
    assert.equal(calls, 1);
  });

  test('maps non-2xx HTTP, blocked/empty, and network errors without retries', async () => {
    let calls = 0;
    const httpErrorProvider = new GeminiProviderAdapter({
      apiKey: 'secret-test-key',
      model: 'gemini-2.0-flash',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      fetchImpl: async () => {
        calls += 1;
        return new Response('rate limited', { status: 429 });
      },
    });

    await assert.rejects(
      httpErrorProvider.generateText({ systemInstruction: 'sys', userPrompt: 'usr' }),
      (err: unknown) =>
        err instanceof AIProviderError && err.code === 'AI_HTTP_ERROR' && err.httpStatus === 429,
    );
    assert.equal(calls, 1);

    const blockedProvider = new GeminiProviderAdapter({
      apiKey: 'secret-test-key',
      model: 'gemini-2.0-flash',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] }),
          { status: 200 },
        ),
    });

    await assert.rejects(
      blockedProvider.generateText({ systemInstruction: 'sys', userPrompt: 'usr' }),
      (err: unknown) => err instanceof AIProviderError && err.code === 'AI_BLOCKED_OR_EMPTY',
    );

    const networkErrorProvider = new GeminiProviderAdapter({
      apiKey: 'secret-test-key',
      model: 'gemini-2.0-flash',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    });

    await assert.rejects(
      networkErrorProvider.generateText({ systemInstruction: 'sys', userPrompt: 'usr' }),
      (err: unknown) => err instanceof AIProviderError && err.code === 'AI_NETWORK_ERROR',
    );
  });
});

describe('AIUsagePolicy & AISummaryService unit guards', () => {
  test('AIUsagePolicy enforces system and customer limits with zero cache-hit cost', async () => {
    const repo: AIUsageRepository = {
      async getDailyUsage(customerId) {
        return {
          usageDate: '2026-11-24',
          systemCalls: customerId === '2' ? 1000 : 12,
          customerCalls: customerId === '1' ? 5 : 2,
        };
      },
      async tryConsumeDailyQuota() {
        return { allowed: true, usageDate: '2026-11-24', systemCalls: 13, customerCalls: 3 };
      },
    };

    const policy = new AIUsagePolicy(repo);
    assert.equal(policy.cacheHitConsumesQuota, false);
    assert.equal(policy.maxSystemCallsPerDay, 1000);
    assert.equal(policy.maxCustomerCallsPerDay, 5);
    assert.equal(await policy.canInvokeProvider('3'), true);
    assert.equal(await policy.canInvokeProvider('1'), false);
    assert.equal(await policy.canInvokeProvider('2'), false);
  });

  test('AISummaryService rejects bad IDs and falls back on cache read failure (A5)', async () => {
    let providerCalled = false;
    const catalogRepo: AICatalogRepository = {
      async findMovieForSummary(movieId) {
        if (movieId !== '10') return null;
        return {
          id: '10',
          title: 'Test Movie',
          synopsis: 'Mô tả gốc của phim.',
          genres: ['Hành Động'],
          durationMin: 110,
        };
      },
    };
    const coordinator: AISummaryCoordinator = {
      async getCachedSummary() {
        throw new Error('ECONNREFUSED');
      },
      async claimOrJoin() {
        throw new Error('Should not be called');
      },
      async awaitSharedResult() {
        throw new Error('Should not be called');
      },
      async finalizeAndSaveSummary() {
        throw new Error('Should not be called');
      },
      async markFailed() {},
    };
    const usagePolicy = new AIUsagePolicy({
      async getDailyUsage() {
        return { usageDate: '2026-11-24', systemCalls: 0, customerCalls: 0 };
      },
      async tryConsumeDailyQuota() {
        throw new Error('Should not consume quota');
      },
    });
    const provider: AIProvider = {
      modelName: 'fake',
      isConfigured: () => true,
      generateText: async () => {
        providerCalled = true;
        return 'ok';
      },
      generateMovieSummary: async () => {
        providerCalled = true;
        return 'ok';
      },
    };

    const service = new AISummaryService({
      catalogRepo,
      coordinator,
      usagePolicy,
      provider,
      logger: { warn: () => undefined, error: () => undefined },
    });

    await assert.rejects(
      service.getMovieSummary('abc', '1'),
      (err: unknown) => err instanceof AIAssistantError && err.status === 400,
    );

    const view = await service.getMovieSummary('10', '1');
    assert.equal(view.label, 'ORIGINAL_SYNOPSIS');
    assert.equal(view.isFallback, true);
    assert.equal(view.fallbackReason, 'STORAGE_ERROR');
    assert.equal(view.summary, 'Mô tả gốc của phim.');
    assert.equal(providerCalled, false);
  });
});
