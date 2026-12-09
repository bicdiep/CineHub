import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  CANCELLATION_CONFLICT_CODE,
  DEFAULT_CANCEL_BEFORE_HOURS,
  cancellationBlock,
  cancellationCutoff,
  parseCancelBeforeHours,
  refundFor,
} from './booking-cancellation.js';

const at = (iso: string) => new Date(iso);
const start = at('2026-12-10T18:00:00.000Z');
type Input = Parameters<typeof cancellationBlock>[0];
const check = (now: string, over: Partial<Input> = {}) =>
  cancellationBlock({
    status: 'VALID',
    showtimeStart: start,
    now: at(now),
    cutoffHours: 2,
    ...over,
  });

describe('cancellationBlock (UC10 step 2, A1, A2): at least 2 hours before the showtime', () => {
  test('far enough before the showtime: allowed', () => {
    assert.equal(check('2026-12-09T18:00:00.000Z'), null); // a day before
    assert.equal(check('2026-12-10T15:00:00.000Z'), null); // 3 hours before
    assert.equal(check('2026-12-10T15:59:59.999Z'), null); // 2 hours and 1 ms before
  });

  test('exactly 2 hours before is still allowed ("at least 2 hours")', () => {
    assert.equal(check('2026-12-10T16:00:00.000Z'), null);
  });

  test('A1: less than 2 hours before the start is refused', () => {
    assert.equal(check('2026-12-10T16:00:00.001Z'), 'WITHIN_CUTOFF'); // 1 ms too late
    assert.equal(check('2026-12-10T17:00:00.000Z'), 'WITHIN_CUTOFF');
    assert.equal(check('2026-12-10T17:59:59.999Z'), 'WITHIN_CUTOFF');
  });

  test('A2: a showtime that has started or ended is "in the past", also at the exact start', () => {
    assert.equal(check('2026-12-10T18:00:00.000Z'), 'SHOWTIME_PASSED');
    assert.equal(check('2026-12-10T18:30:00.000Z'), 'SHOWTIME_PASSED');
    assert.equal(check('2026-12-11T09:00:00.000Z'), 'SHOWTIME_PASSED');
  });

  test('A2: an already cancelled booking is refused whatever the time', () => {
    assert.equal(check('2026-12-09T18:00:00.000Z', { status: 'CANCELLED' }), 'ALREADY_CANCELLED');
    assert.equal(check('2026-12-10T17:00:00.000Z', { status: 'CANCELLED' }), 'ALREADY_CANCELLED');
    assert.equal(check('2026-12-11T09:00:00.000Z', { status: 'CANCELLED' }), 'ALREADY_CANCELLED');
  });

  test('the cutoff follows the setting, not a constant', () => {
    assert.equal(check('2026-12-10T12:00:00.000Z', { cutoffHours: 6 }), null); // exactly 6 h
    assert.equal(check('2026-12-10T12:00:00.001Z', { cutoffHours: 6 }), 'WITHIN_CUTOFF');
    assert.equal(check('2026-12-10T17:59:00.000Z', { cutoffHours: 0 }), null); // until the start
    assert.equal(check('2026-12-10T18:00:00.000Z', { cutoffHours: 0 }), 'SHOWTIME_PASSED');
  });

  test('each block has its own error code', () => {
    assert.deepEqual(CANCELLATION_CONFLICT_CODE, {
      ALREADY_CANCELLED: 'BOOKING_ALREADY_CANCELLED',
      SHOWTIME_PASSED: 'SHOWTIME_PASSED',
      WITHIN_CUTOFF: 'CANCELLATION_WINDOW_CLOSED',
    });
  });
});

describe('cancel_before_hours setting', () => {
  test('a valid number of hours is used', () => {
    assert.equal(parseCancelBeforeHours('2'), 2);
    assert.equal(parseCancelBeforeHours(' 24 '), 24);
    assert.equal(parseCancelBeforeHours('0'), 0);
    assert.equal(parseCancelBeforeHours('720'), 720);
  });

  test('a missing or malformed value falls back to 2 hours instead of failing', () => {
    for (const bad of [undefined, null, '', 'abc', '-1', '2.5', '1e3', '721', '99999', '2 h']) {
      assert.equal(parseCancelBeforeHours(bad), DEFAULT_CANCEL_BEFORE_HOURS, String(bad));
    }
  });

  test('the cutoff is the start minus the hours', () => {
    assert.equal(cancellationCutoff(start, 2).toISOString(), '2026-12-10T16:00:00.000Z');
    assert.equal(cancellationCutoff(start, 0).toISOString(), start.toISOString());
  });
});

describe('refundFor (placeholder policy until Vision F4.3)', () => {
  test('refunds the whole amount paid, recorded as COMPLETED like the demo seed', () => {
    assert.deepEqual(refundFor('180000'), { amount: '180000', status: 'COMPLETED' });
    assert.deepEqual(refundFor('0'), { amount: '0', status: 'COMPLETED' });
  });
});
