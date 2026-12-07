import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PricingPolicy } from './pricing.policy.js';
import { formatVietnamIso, MAX_TICKET_PRICE, PricingError } from './pricing.types.js';

describe('SCRUM-136 (UC18): Ticket Types & Prices Unit Tests', () => {
  const policy = new PricingPolicy();
  const fixedNow = new Date('2026-11-29T10:00:00+07:00');

  test('formatVietnamIso renders ISO 8601 +07:00 midnight as T00:00:00+07:00 even under TZ=UTC', () => {
    const vietnamMidnightUtc = new Date('2026-11-19T17:00:00.000Z');
    assert.equal(formatVietnamIso(vietnamMidnightUtc), '2026-11-20T00:00:00+07:00');

    const utcMidnight = new Date('2026-01-01T00:00:00.000Z');
    assert.equal(formatVietnamIso(utcMidnight), '2026-01-01T07:00:00+07:00');
  });

  test('UC18 A1: rejects invalid prices (empty, null, undefined, boolean, non-numeric, float, negative, over cap)', () => {
    const invalidInputs: unknown[] = [
      '',
      '   ',
      null,
      undefined,
      true,
      false,
      'abc',
      '90.000',
      '90,000',
      '-5000',
      -1,
      -90000,
      90000.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      MAX_TICKET_PRICE + 1,
      String(MAX_TICKET_PRICE + 1),
      {},
      [],
    ];

    for (const bad of invalidInputs) {
      assert.throws(
        () => policy.parsePrice(bad),
        (err) => err instanceof PricingError && err.status === 400 && err.code === 'INVALID_PRICE',
        `Expected INVALID_PRICE for ${String(bad)}`,
      );
    }

    assert.equal(policy.parsePrice(0), 0);
    assert.equal(policy.parsePrice('0'), 0);
    assert.equal(policy.parsePrice(85000), 85000);
    assert.equal(policy.parsePrice(' 110000 '), 110000);
    assert.equal(policy.parsePrice(MAX_TICKET_PRICE), MAX_TICKET_PRICE);
  });

  test('validates seatType, description, and single-update strict body', () => {
    assert.equal(policy.parseSeatType('standard'), 'STANDARD');
    assert.equal(policy.parseSeatType(' VIP '), 'VIP');
    assert.equal(policy.parseSeatType('couple'), 'COUPLE');

    assert.throws(
      () => policy.parseSeatType('STUDENT'),
      (err) => err instanceof PricingError && err.code === 'INVALID_SEAT_TYPE',
    );

    assert.equal(policy.parseDescription(undefined), undefined);
    assert.equal(policy.parseDescription(null), null);
    assert.equal(policy.parseDescription('   '), null);
    assert.equal(policy.parseDescription('  Ghế hạng thương gia  '), 'Ghế hạng thương gia');

    assert.throws(
      () => policy.parseDescription('a'.repeat(501)),
      (err) => err instanceof PricingError && err.code === 'INVALID_DESCRIPTION',
    );
    assert.throws(
      () => policy.parseDescription('bad\x00desc'),
      (err) => err instanceof PricingError && err.code === 'INVALID_DESCRIPTION',
    );

    const single = policy.validateSingleUpdate(
      'vip',
      {
        price: 135000,
        description: 'Ghế VIP mới',
        effectiveFrom: null,
      },
      fixedNow,
    );
    assert.equal(single.seatType, 'VIP');
    assert.equal(single.price, 135000);
    assert.equal(single.description, 'Ghế VIP mới');
    assert.equal(single.effectiveFrom, null);

    // Reject unknown fields (.strict())
    assert.throws(
      () => policy.validateSingleUpdate('VIP', { price: 120000, extra: true }, fixedNow),
      (err) => err instanceof PricingError && err.code === 'VALIDATION_ERROR',
    );
  });

  test('validates effectiveFrom ISO 8601 with timezone and rejects past timestamps', () => {
    assert.equal(policy.parseEffectiveFrom(undefined, fixedNow), null);
    assert.equal(policy.parseEffectiveFrom(null, fixedNow), null);
    assert.equal(policy.parseEffectiveFrom('', fixedNow), null);

    const future = policy.parseEffectiveFrom('2026-12-01T00:00:00+07:00', fixedNow);
    assert.ok(future instanceof Date);
    assert.equal(formatVietnamIso(future), '2026-12-01T00:00:00+07:00');

    // Within 60s grace window is accepted
    const justInsideGrace = new Date(fixedNow.getTime() - 30_000).toISOString();
    assert.ok(policy.parseEffectiveFrom(justInsideGrace, fixedNow) instanceof Date);

    // Missing timezone offset -> 400 INVALID_EFFECTIVE_DATE
    assert.throws(
      () => policy.parseEffectiveFrom('2026-12-01T00:00:00', fixedNow),
      (err) => err instanceof PricingError && err.code === 'INVALID_EFFECTIVE_DATE',
    );

    // Invalid calendar date (Feb 30) -> 400 INVALID_EFFECTIVE_DATE
    assert.throws(
      () => policy.parseEffectiveFrom('2026-02-30T10:00:00+07:00', fixedNow),
      (err) => err instanceof PricingError && err.code === 'INVALID_EFFECTIVE_DATE',
    );

    // More than 60s in past -> 400 INVALID_EFFECTIVE_DATE
    assert.throws(
      () => policy.parseEffectiveFrom('2026-11-29T09:50:00+07:00', fixedNow),
      (err) => err instanceof PricingError && err.code === 'INVALID_EFFECTIVE_DATE',
    );
  });

  test('validates batch PUT /admin/pricing and strict PageRequest history query', () => {
    const batch = policy.validateBatchUpdate(
      {
        prices: [
          { seatType: 'STANDARD', price: 85000 },
          { seatType: 'VIP', price: 115000, description: 'VIP 2026' },
          { seatType: 'COUPLE', price: 210000, effectiveFrom: '2026-12-05T00:00:00+07:00' },
        ],
        effectiveFrom: '2026-12-01T00:00:00+07:00',
      },
      fixedNow,
    );

    assert.equal(batch.items.length, 3);
    assert.equal(formatVietnamIso(batch.items[0]!.effectiveFrom!), '2026-12-01T00:00:00+07:00');
    assert.equal(batch.items[1]!.description, 'VIP 2026');
    assert.equal(formatVietnamIso(batch.items[2]!.effectiveFrom!), '2026-12-05T00:00:00+07:00');

    // Duplicate seat type rejected
    assert.throws(
      () =>
        policy.validateBatchUpdate(
          {
            prices: [
              { seatType: 'VIP', price: 110000 },
              { seatType: 'VIP', price: 120000 },
            ],
          },
          fixedNow,
        ),
      (err) => err instanceof PricingError && err.code === 'VALIDATION_ERROR',
    );

    // Empty prices array rejected
    assert.throws(
      () => policy.validateBatchUpdate({ prices: [] }, fixedNow),
      (err) => err instanceof PricingError && err.code === 'VALIDATION_ERROR',
    );

    // PageRequest defaults and strictness
    assert.deepEqual(policy.parseHistoryQuery({}), { page: 1, size: 20 });
    assert.deepEqual(policy.parseHistoryQuery({ seatType: 'couple', page: '2', size: '50' }), {
      seatType: 'COUPLE',
      page: 2,
      size: 50,
    });
    assert.throws(
      () => policy.parseHistoryQuery({ page: 0 }),
      (err) => err instanceof PricingError && err.code === 'VALIDATION_ERROR',
    );
    assert.throws(
      () => policy.parseHistoryQuery({ size: 101 }),
      (err) => err instanceof PricingError && err.code === 'VALIDATION_ERROR',
    );
    assert.throws(
      () => policy.parseHistoryQuery({ unknownParam: '1' }),
      (err) => err instanceof PricingError && err.code === 'VALIDATION_ERROR',
    );
  });
});
