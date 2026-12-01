import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { bookingDisplayStatus } from './booking-status.js';

const at = (iso: string) => new Date(iso);
const now = at('2026-12-01T12:00:00Z');

describe('bookingDisplayStatus (UC09 step 3: Valid, Cancelled or Past)', () => {
  test('a booking whose showtime has not ended is VALID', () => {
    assert.equal(bookingDisplayStatus('VALID', at('2026-12-01T12:00:01Z'), now), 'VALID');
    assert.equal(bookingDisplayStatus('VALID', at('2026-12-05T20:00:00Z'), now), 'VALID');
  });

  test('a showtime that is running (started, not ended) is still VALID', () => {
    // The QR code must still work at the counter while the film is on.
    assert.equal(bookingDisplayStatus('VALID', at('2026-12-01T13:30:00Z'), now), 'VALID');
  });

  test('a booking whose showtime has ended is PAST, at the exact end time too', () => {
    assert.equal(bookingDisplayStatus('VALID', at('2026-12-01T12:00:00Z'), now), 'PAST');
    assert.equal(bookingDisplayStatus('VALID', at('2026-11-20T10:00:00Z'), now), 'PAST');
  });

  test('a cancelled booking is CANCELLED whatever its showtime', () => {
    assert.equal(bookingDisplayStatus('CANCELLED', at('2026-12-05T20:00:00Z'), now), 'CANCELLED');
    assert.equal(bookingDisplayStatus('CANCELLED', at('2026-11-20T10:00:00Z'), now), 'CANCELLED');
  });
});
