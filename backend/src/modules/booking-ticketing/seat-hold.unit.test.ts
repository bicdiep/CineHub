import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Pool, PoolClient } from 'pg';
import { ZodError } from 'zod';
import { databaseId, createHoldInput, releaseHoldInput, SeatHoldError } from './seat-hold.types.js';
import { SeatHoldingService } from './seat-hold.service.js';
import { createCountdownController } from '../../test-helpers/countdown.js';

describe('SCRUM-87: Unit Tests & Regression Verifications', () => {
  describe('1. databaseId Schema & Non-Numeric Input Validation', () => {
    test('accepts valid 64-bit positive integer strings', () => {
      assert.equal(databaseId.parse('1'), '1');
      assert.equal(databaseId.parse('12345'), '12345');
      assert.equal(databaseId.parse('9223372036854775807'), '9223372036854775807');
    });

    test("rejects non-numeric string 'abc' with ZodError (never throws SyntaxError / 500)", () => {
      try {
        databaseId.parse('abc');
        assert.fail('Should have thrown ZodError');
      } catch (err) {
        assert.ok(err instanceof ZodError, 'Error must be an instance of ZodError');
        assert.ok(!(err instanceof SyntaxError), 'Must never throw raw SyntaxError');
      }
    });

    test('rejects zero, negative numbers, decimals, and leading zeros', () => {
      const invalidIds = ['0', '-1', '-100', '1.5', '0123', ''];
      for (const id of invalidIds) {
        assert.throws(
          () => databaseId.parse(id),
          (err) => err instanceof ZodError,
          `Expected ZodError for id: "${id}"`,
        );
      }
    });

    test('rejects integers exceeding PostgreSQL BIGINT (signed 64-bit max)', () => {
      const overflows = ['9223372036854775808', '99999999999999999999'];
      for (const id of overflows) {
        assert.throws(
          () => databaseId.parse(id),
          (err) => err instanceof ZodError,
          `Expected ZodError for overflowing id: "${id}"`,
        );
      }
    });

    test('createHoldInput and releaseHoldInput reject non-numeric IDs cleanly', () => {
      assert.throws(
        () =>
          createHoldInput.parse({
            showtimeId: 'abc',
            seatIds: ['1', '2'],
            idempotencyKey: 'key-123',
          }),
        (err) => err instanceof ZodError,
      );

      assert.throws(
        () =>
          createHoldInput.parse({
            showtimeId: '1',
            seatIds: ['abc'],
            idempotencyKey: 'key-123',
          }),
        (err) => err instanceof ZodError,
      );

      assert.throws(
        () =>
          releaseHoldInput.parse({
            holdId: 'abc',
            idempotencyKey: 'key-123',
          }),
        (err) => err instanceof ZodError,
      );
    });
  });

  describe('2. Countdown Controller Logic & Expiration Guard', () => {
    test('stops immediately and triggers onExpired without setInterval when hold is already expired at start', () => {
      let ticks = 0;
      let expiredCalls = 0;
      const sync = {
        serverTime: '2026-11-19T10:00:00.000Z',
        expiresAt: '2026-11-19T09:59:00.000Z', // Expired 1 minute ago
        remainingSeconds: 0,
      };

      const controller = createCountdownController(
        sync,
        () => {
          ticks++;
        },
        () => {
          expiredCalls++;
        },
      );

      controller.start();
      assert.equal(ticks, 1, 'Initial tick should report 00:00');
      assert.equal(expiredCalls, 1, 'onExpired must be called once');

      // Calling start again should not re-trigger or create recurring intervals
      controller.start();
      assert.equal(expiredCalls, 1, 'onExpired must not be called repeatedly');
    });

    test('stop() cleanly halts execution and prevents further ticks', () => {
      let ticks = 0;
      let expired = false;
      const sync = {
        serverTime: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        remainingSeconds: 600,
      };

      const controller = createCountdownController(
        sync,
        () => {
          ticks++;
        },
        () => {
          expired = true;
        },
      );

      controller.start();
      assert.equal(ticks, 1);
      controller.stop();
      assert.equal(expired, false);
    });
  });

  describe('3. validateAndLockForCheckout and convertHoldToBooking Show Start Time Enforcement', () => {
    test('validateAndLockForCheckout throws 409 SHOWTIME_UNAVAILABLE if show has started (start_time <= now)', async () => {
      const now = new Date('2026-11-19T12:00:00.000Z');
      const mockTx = {
        query: async (sql: string) => {
          if (sql.includes('FROM holds WHERE id=$1')) {
            return { rows: [{ showtime_id: '10' }] };
          }
          if (sql.includes('FROM holds') && sql.includes('FOR UPDATE')) {
            return {
              rows: [
                {
                  id: '100',
                  showtime_id: '10',
                  user_id: '1',
                  status: 'ACTIVE',
                  expires_at: new Date('2026-11-19T12:05:00.000Z'),
                },
              ],
            };
          }
          if (sql.includes('FROM showtime_seat_inventory')) {
            return { rows: [{ seat_id: '1', state: 'HELD', hold_id: '100' }] };
          }
          if (sql.includes('clock_timestamp')) {
            return { rows: [{ now }] };
          }
          if (sql.includes('FROM hold_items')) {
            return {
              rows: [
                {
                  seat_id: '1',
                  seat_type_id: '1',
                  seat_type: 'STANDARD',
                  unit_price: '90000',
                  row_label: 'C',
                  seat_number: 4,
                },
              ],
            };
          }
          return { rows: [] };
        },
      };

      const mockPool = { query: async () => ({ rows: [] }) };
      const service = new SeatHoldingService(mockPool as unknown as Pool);
      (service as unknown as { repo: unknown }).repo = {
        showtime: async () => ({
          id: '10',
          room_id: '1',
          status: 'SCHEDULED',
          room_status: 'ACTIVE',
          start_time: new Date('2026-11-19T11:59:00.000Z'), // show already started 1 minute ago!
        }),
        now: async () => now,
      };

      await assert.rejects(
        async () => {
          await service.validateAndLockForCheckout('100', mockTx as unknown as PoolClient, '1');
        },
        (err) => {
          assert.ok(err instanceof SeatHoldError);
          assert.equal(err.status, 409);
          assert.equal(err.code, 'SHOWTIME_UNAVAILABLE');
          return true;
        },
      );
    });

    test('validateAndLockForCheckout succeeds when show has not started and hold is active, returning seat labels', async () => {
      const now = new Date('2026-11-19T12:00:00.000Z');
      const mockTx = {
        query: async (sql: string) => {
          if (sql.includes('FROM holds WHERE id=$1')) {
            return { rows: [{ showtime_id: '10' }] };
          }
          if (sql.includes('FROM holds') && sql.includes('FOR UPDATE')) {
            return {
              rows: [
                {
                  id: '100',
                  showtime_id: '10',
                  user_id: '1',
                  status: 'ACTIVE',
                  expires_at: new Date('2026-11-19T12:09:00.000Z'),
                },
              ],
            };
          }
          if (sql.includes('FROM showtime_seat_inventory')) {
            return { rows: [{ seat_id: '8', state: 'HELD', hold_id: '100' }] };
          }
          if (sql.includes('clock_timestamp')) {
            return { rows: [{ now }] };
          }
          if (sql.includes('FROM hold_items')) {
            return {
              rows: [
                {
                  seat_id: '8',
                  seat_type_id: '3',
                  seat_type: 'COUPLE',
                  unit_price: '200000',
                  row_label: 'C',
                  seat_number: 4,
                },
              ],
            };
          }
          return { rows: [] };
        },
      };

      const mockPool = { query: async () => ({ rows: [] }) };
      const service = new SeatHoldingService(mockPool as unknown as Pool);
      (service as unknown as { repo: unknown }).repo = {
        showtime: async () => ({
          id: '10',
          room_id: '1',
          status: 'SCHEDULED',
          room_status: 'ACTIVE',
          start_time: new Date('2026-11-19T13:00:00.000Z'), // Future showtime
        }),
        now: async () => now,
      };

      const result = await service.validateAndLockForCheckout(
        '100',
        mockTx as unknown as PoolClient,
        '1',
      );
      assert.equal(result.holdId, '100');
      assert.equal(result.items.length, 1);
      assert.equal(result.items[0].label, 'C4');
      assert.equal(result.items[0].rowCode, 'C');
      assert.equal(result.items[0].seatNumber, 4);
      assert.equal(result.items[0].unitPrice, '200000');
      assert.equal(result.totalAmount, '200000');
    });

    test('convertHoldToBooking throws 409 SHOWTIME_UNAVAILABLE if show has started (start_time <= now)', async () => {
      const now = new Date('2026-11-19T12:00:00.000Z');
      const mockTx = {
        query: async (sql: string) => {
          if (sql.includes('FROM holds WHERE id=$1') && !sql.includes('FOR UPDATE')) {
            return { rows: [{ showtime_id: '10' }] };
          }
          if (sql.includes('FROM holds WHERE id=$1 FOR UPDATE')) {
            return {
              rows: [
                {
                  id: '100',
                  showtime_id: '10',
                  status: 'ACTIVE',
                  expires_at: new Date('2026-11-19T12:05:00.000Z'),
                },
              ],
            };
          }
          if (sql.includes('FROM showtime_seat_inventory')) {
            return { rows: [{ seat_id: '1' }] };
          }
          return { rows: [] };
        },
      };

      const mockPool = { query: async () => ({ rows: [] }) };
      const service = new SeatHoldingService(mockPool as unknown as Pool);
      (service as unknown as { repo: unknown }).repo = {
        showtime: async () => ({
          id: '10',
          room_id: '1',
          status: 'SCHEDULED',
          room_status: 'ACTIVE',
          start_time: new Date('2026-11-19T11:50:00.000Z'), // show started 10m ago!
        }),
        now: async () => now,
      };

      await assert.rejects(
        async () => {
          await service.convertHoldToBooking('100', '999', mockTx as unknown as PoolClient);
        },
        (err) => {
          assert.ok(err instanceof SeatHoldError);
          assert.equal(err.status, 409);
          assert.equal(err.code, 'SHOWTIME_UNAVAILABLE');
          return true;
        },
      );
    });
  });
});
