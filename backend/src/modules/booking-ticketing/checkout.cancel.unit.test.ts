import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, test } from 'node:test';
import type { Pool } from 'pg';
import { ZodError } from 'zod';
import { CheckoutService } from './checkout.service.js';
import type { CancelBookingView } from './checkout.types.js';
import type { PgCheckoutRepository } from './checkout.repository.js';
import type { PgSeatHoldRepository } from './seat-hold.repository.js';
import { SeatHoldError } from './seat-hold.types.js';

/**
 * UC10 on the service with fakes (no database): the ORDER of locks and clock (SAD 4.3), the rules
 * A1/A2, and what happens when an invariant of the booking does not hold.
 */
const START = new Date('2026-12-10T18:00:00.000Z');
const ME = { userId: '1', jti: 'alice-session' };

interface Setup {
  now: Date;
  start: Date;
  hours: number;
  booking: { id: string; code: string; status: string; total: string } | undefined;
  showtimeId: string | undefined;
  seats: { seat_id: string; state: string }[];
  tickets: number;
  released: number;
  bookingUpdated: number;
  payment: { id: string; amount: string } | undefined;
}

function build(over: Partial<Setup> = {}) {
  const o: Setup = {
    now: new Date('2026-12-09T18:00:00.000Z'),
    start: START,
    hours: 2,
    booking: { id: '5', code: 'CHABCDEFGH', status: 'VALID', total: '180000' },
    showtimeId: '9',
    seats: [
      { seat_id: '1', state: 'SOLD' },
      { seat_id: '2', state: 'SOLD' },
    ],
    tickets: 2,
    released: 2,
    bookingUpdated: 1,
    payment: { id: '77', amount: '180000' },
    ...over,
  };
  const calls: string[] = [];
  const refunds: unknown[] = [];
  const sql: string[] = [];
  const receipts = new Map<string, { hash: string; status: number; response: unknown }>();
  const log =
    <T>(name: string, value: T) =>
    async (): Promise<T> => {
      calls.push(name);
      return value;
    };

  const client = {
    query: async (text: string, params: unknown[] = []) => {
      const t = text.trim();
      if (/^(BEGIN|COMMIT|ROLLBACK)/.test(t)) {
        sql.push(t.split(/\s/)[0]!);
        return { rows: [], rowCount: 0 };
      }
      const key = `${params[0]}|${params[1]}|${params[2]}`;
      if (t.startsWith('INSERT INTO request_receipts')) {
        if (receipts.has(key)) return { rows: [], rowCount: 0 };
        receipts.set(key, { hash: String(params[3]), status: 0, response: null });
        return { rows: [{ id: key }], rowCount: 1 };
      }
      if (t.startsWith('SELECT payload_hash')) {
        const r = receipts.get(key)!;
        return {
          rows: [{ payload_hash: r.hash, status_code: r.status, response: r.response }],
          rowCount: 1,
        };
      }
      if (t.startsWith('UPDATE request_receipts')) {
        const r = receipts.get(String(params[0]))!;
        r.status = Number(params[1]);
        r.response = JSON.parse(String(params[2]));
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined,
  };
  const pool = {
    connect: async () => client,
    query: async () => ({ rows: [{ now: new Date('2026-12-09T18:00:01.000Z') }] }),
  } as unknown as Pool;

  const holds = {
    guardSession: log('guardSession', undefined),
    showtime: log('showtime', { id: '9', start_time: o.start, status: 'SCHEDULED' }),
    now: log('now', o.now),
  } as unknown as PgSeatHoldRepository;
  const repo = {
    bookingShowtimeId: log('bookingShowtimeId', o.showtimeId),
    lockBooking: log('lockBooking', o.booking),
    lockBookingInventory: log('lockBookingInventory', o.seats),
    cancelBeforeHours: log('cancelBeforeHours', o.hours),
    cancelTickets: log('cancelTickets', o.tickets),
    releaseSoldSeats: log('releaseSoldSeats', o.released),
    markBookingCancelled: log('markBookingCancelled', o.bookingUpdated),
    successfulPayment: log('successfulPayment', o.payment),
    insertRefund: async (_tx: unknown, p: unknown) => {
      calls.push('insertRefund');
      refunds.push(p);
    },
  } as unknown as PgCheckoutRepository;

  const service = new CheckoutService(pool, false, holds, repo);
  const cancel = (bookingId = '5', key = randomUUID()) =>
    service.cancelBooking(ME, bookingId, { idempotencyKey: key });
  return { service, cancel, calls, sql, refunds };
}

const WRITES = ['cancelTickets', 'releaseSoldSeats', 'markBookingCancelled', 'insertRefund'];

describe('CheckoutService.cancelBooking (UC10) with fakes', () => {
  test('main flow: answers 200 with the whole booking cancelled and the refund', async () => {
    const t = build();
    const r = await t.cancel();
    assert.equal(r.status, 200);
    assert.equal(r.replayed, false);
    const view = r.data as CancelBookingView;
    assert.deepEqual(
      { ...view, cancelledAt: 'x' },
      {
        bookingId: '5',
        bookingCode: 'CHABCDEFGH',
        status: 'CANCELLED',
        displayStatus: 'CANCELLED',
        cancelledAt: 'x',
        ticketsCancelled: 2,
        refund: { amount: '180000', status: 'COMPLETED' },
      },
    );
    // The booking is cancelled at the moment the database clock gave after the locks.
    assert.equal(view.cancelledAt, '2026-12-09T18:00:00.000Z');
    assert.deepEqual(t.refunds, [
      { paymentId: '77', bookingId: '5', refund: { amount: '180000', status: 'COMPLETED' } },
    ]);
    assert.deepEqual(t.sql, ['BEGIN', 'COMMIT']);
  });

  test('SAD 4.3 order: showtime -> booking -> seats -> clock -> rule -> writes, all in one transaction', async () => {
    const t = build();
    await t.cancel();
    const order = t.calls.filter((c) => c !== 'guardSession');
    assert.deepEqual(order, [
      'bookingShowtimeId',
      'showtime', // 1) showtime FOR SHARE
      'lockBooking', // 2) booking FOR UPDATE
      'lockBookingInventory', // 3) seats FOR UPDATE, ascending
      'now', // 4) the clock only after every lock
      'cancelBeforeHours',
      'cancelTickets',
      'releaseSoldSeats',
      'markBookingCancelled',
      'successfulPayment',
      'insertRefund',
    ]);
    assert.equal(t.sql.includes('ROLLBACK'), false);
    assert.equal(t.sql.filter((s) => s === 'COMMIT').length, 1); // one commit for everything
  });

  test('the customer comes from the session: another booking owner or a missing booking is a 404', async () => {
    for (const over of [{ showtimeId: undefined }, { booking: undefined }] as Partial<Setup>[]) {
      const t = build(over);
      const r = await t.cancel();
      assert.equal(r.status, 404);
      assert.deepEqual(r.data, { code: 'BOOKING_NOT_FOUND' });
      for (const w of WRITES) assert.equal(t.calls.includes(w), false, w);
    }
  });

  test('A1: less than 2 hours before the start -> 409, no write at all', async () => {
    const t = build({ now: new Date('2026-12-10T16:00:00.001Z') });
    const r = await t.cancel();
    assert.equal(r.status, 409);
    assert.deepEqual(r.data, { code: 'CANCELLATION_WINDOW_CLOSED' });
    for (const w of WRITES) assert.equal(t.calls.includes(w), false, w);
  });

  test('exactly 2 hours before the start is still allowed', async () => {
    const t = build({ now: new Date('2026-12-10T16:00:00.000Z') });
    assert.equal((await t.cancel()).status, 200);
  });

  test('A2: showtime in the past, or booking already cancelled -> 409, no write', async () => {
    const cases: [Partial<Setup>, string][] = [
      [{ now: new Date('2026-12-10T18:00:00.000Z') }, 'SHOWTIME_PASSED'],
      [{ now: new Date('2026-12-11T09:00:00.000Z') }, 'SHOWTIME_PASSED'],
      [
        { booking: { id: '5', code: 'C', status: 'CANCELLED', total: '1' } },
        'BOOKING_ALREADY_CANCELLED',
      ],
    ];
    for (const [over, code] of cases) {
      const t = build(over);
      const r = await t.cancel();
      assert.equal(r.status, 409, code);
      assert.deepEqual(r.data, { code });
      for (const w of WRITES) assert.equal(t.calls.includes(w), false, `${code} ${w}`);
    }
  });

  test('the limit is the cancel_before_hours setting, read inside the transaction', async () => {
    const early = build({ hours: 6, now: new Date('2026-12-10T12:00:00.001Z') });
    assert.deepEqual((await early.cancel()).data, { code: 'CANCELLATION_WINDOW_CLOSED' });
    const ok = build({ hours: 6, now: new Date('2026-12-10T12:00:00.000Z') });
    assert.equal((await ok.cancel()).status, 200);
  });

  test('A4: a broken invariant aborts the whole transaction: rollback, no refund, an error', async () => {
    const broken: [string, Partial<Setup>][] = [
      ['fewer seats freed than tickets cancelled', { tickets: 3, released: 2 }],
      ['no ticket to cancel', { tickets: 0, released: 0 }],
      ['a seat of the booking is not SOLD', { seats: [{ seat_id: '1', state: 'HELD' }] }],
      ['the booking was not VALID any more', { bookingUpdated: 0 }],
      ['no successful payment to refund', { payment: undefined }],
    ];
    for (const [name, over] of broken) {
      const t = build(over);
      await assert.rejects(t.cancel(), /CANCEL_INVARIANT_VIOLATED/, name);
      assert.equal(t.sql.includes('ROLLBACK'), true, name);
      assert.equal(t.sql.includes('COMMIT'), false, name);
      assert.equal(t.calls.includes('insertRefund'), false, name);
    }
  });

  test('A4: a retry with the same key returns the stored answer and cancels once', async () => {
    const t = build();
    const key = randomUUID();
    const first = await t.cancel('5', key);
    const retry = await t.cancel('5', key);
    assert.equal(retry.status, 200);
    assert.equal(retry.replayed, true);
    assert.deepEqual(retry.data, first.data);
    assert.equal(t.calls.filter((c) => c === 'cancelTickets').length, 1);
    assert.equal(t.refunds.length, 1);
  });

  test('the same key for another booking is IDEMPOTENCY_KEY_REUSED, not a retry', async () => {
    const t = build();
    const key = randomUUID();
    await t.cancel('5', key);
    await assert.rejects(
      t.cancel('6', key),
      (e: unknown) =>
        e instanceof SeatHoldError && e.status === 409 && e.code === 'IDEMPOTENCY_KEY_REUSED',
    );
  });

  test('input: a numeric booking id and only an idempotency key; nothing else is accepted', async () => {
    const t = build();
    await assert.rejects(t.service.cancelBooking(ME, '5', {}), ZodError);
    await assert.rejects(
      t.service.cancelBooking(ME, '5', { idempotencyKey: randomUUID(), bookingId: '9', refund: 1 }),
      ZodError,
    );
    await assert.rejects(t.service.cancelBooking(ME, '5; DROP', { idempotencyKey: randomUUID() }));
    await assert.rejects(t.service.cancelBooking(ME, '5', undefined));
    assert.deepEqual(t.calls, []); // nothing was read or written
  });
});
