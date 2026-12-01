import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { ZodError } from 'zod';
import { CheckoutService } from './checkout.service.js';
import type { CheckoutView } from './checkout.types.js';
import { SeatHoldingService } from './seat-hold.service.js';
import { SeatHoldError } from './seat-hold.types.js';
import type { HoldResult, HoldView } from './seat-hold.types.js';

/**
 * UC08 checkout on real PostgreSQL, built from the REAL migrations 001-004 and 007 so the
 * constraints under test (inventory CHECK, UNIQUE hold_id, ux_ticket_seat_valid...) are the shipped ones.
 */
const url = process.env.TEST_DATABASE_URL;
const migration = (name: string) =>
  readFile(new URL(`../../../../db/migrations/${name}`, import.meta.url), 'utf8');

describe('Checkout on real PostgreSQL', { skip: !url, concurrency: false }, () => {
  const schema = 'checkout_' + randomUUID().replaceAll('-', '');
  let admin: pg.Pool;
  let pool: pg.Pool;
  let holds: SeatHoldingService;
  let checkout: CheckoutService; // allowSimulate = true (non-production)
  let production: CheckoutService; // allowSimulate = false
  let referenceSeed = '';
  const alice = { userId: '1', jti: 'alice-session' };
  const bob = { userId: '2', jti: 'bob-session' };

  const hold = async (ctx = alice, seatIds = ['1', '2']) => {
    const result: HoldResult<HoldView> = await holds.createHold(ctx, {
      showtimeId: '1',
      seatIds,
      idempotencyKey: randomUUID(),
    });
    assert.equal(result.status, 201);
    return result.data as HoldView;
  };
  const pay = (
    holdId: string,
    extra: { simulate?: 'SUCCESS' | 'FAILURE'; key?: string; ctx?: typeof alice } = {},
  ) =>
    checkout.pay(extra.ctx ?? alice, {
      holdId,
      method: 'MOMO',
      idempotencyKey: extra.key ?? randomUUID(),
      ...(extra.simulate ? { simulate: extra.simulate } : {}),
    });
  const cancel = (holdId: string, key = randomUUID()) =>
    checkout.cancel(alice, { holdId, idempotencyKey: key });
  const count = async (table: string, where = 'true') =>
    Number((await pool.query(`SELECT count(*) FROM ${table} WHERE ${where}`)).rows[0].count);
  const seatStates = async () =>
    (
      await pool.query<{ state: string }>(
        'SELECT state FROM showtime_seat_inventory WHERE showtime_id=1 AND seat_id IN (1,2) ORDER BY seat_id',
      )
    ).rows.map((r) => r.state);
  const expire = async (id: string) => {
    await pool.query(
      "UPDATE holds SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      [id],
    );
    await pool.query(
      'UPDATE showtime_seat_inventory SET expires_at=(SELECT expires_at FROM holds WHERE id=$1) WHERE hold_id=$1',
      [id],
    );
  };
  const code = async (promise: Promise<unknown>) =>
    promise.then(
      () => 'OK',
      (e: unknown) => (e instanceof SeatHoldError ? `${e.status} ${e.code}` : String(e)),
    );

  before(async () => {
    if (!url || !/test/i.test(new URL(url).pathname))
      throw new Error('Use an explicitly named test database');
    admin = new pg.Pool({ connectionString: url });
    await admin.query('CREATE EXTENSION IF NOT EXISTS btree_gist'); // needed by 003's EXCLUDE
    await admin.query('CREATE SCHEMA ' + schema);
    pool = new pg.Pool({
      connectionString: url,
      options: '-c search_path=' + schema + ',public',
      max: 20,
    });
    for (const file of [
      '001_extensions_accounts.sql',
      '002_catalog.sql',
      '003_cinema_scheduling.sql',
      '004_booking.sql',
      '009_room_layout_revisions.sql',
    ])
      await pool.query(await migration(file));
    referenceSeed = await migration('007_seed_reference_data.sql');
    holds = new SeatHoldingService(pool);
    checkout = new CheckoutService(pool, true);
    production = new CheckoutService(pool, false);
  });

  beforeEach(async () => {
    await pool.query(
      'TRUNCATE users,rooms,seat_types,movies,system_settings RESTART IDENTITY CASCADE',
    );
    await pool.query(referenceSeed);
    await pool.query(`
      INSERT INTO users(id,role,full_name,email,password_hash) OVERRIDING SYSTEM VALUE VALUES
        (1,'CUSTOMER','Alice','alice@example.test','x'),(2,'CUSTOMER','Bob','bob@example.test','x'),
        (3,'ADMIN','Admin','admin@example.test','x'),(4,'DISTRIBUTOR','Dist','dist@example.test','x');
      INSERT INTO sessions(jti,user_id,expires_at) VALUES
        ('alice-session',1,clock_timestamp()+interval '1 day'),
        ('bob-session',2,clock_timestamp()+interval '1 day');
      INSERT INTO rooms(name,screen_type,grid_rows,grid_cols) VALUES ('Room 01','2D',1,10);
      INSERT INTO seats(room_id,row_label,seat_number,seat_type_id,grid_row,grid_col,col_span)
        SELECT 1,'A',n,
               (SELECT id FROM seat_types WHERE code=CASE WHEN n=8 THEN 'COUPLE' WHEN n=7 THEN 'VIP' ELSE 'STANDARD' END),
               1,n,CASE WHEN n=8 THEN 2 ELSE 1 END
        FROM generate_series(1,10) n ORDER BY n;
      INSERT INTO movies(distributor_id,title,synopsis,duration_min,release_date)
        VALUES (4,'Fictional Movie','Synopsis',100,'2026-01-01');
      INSERT INTO showtimes(movie_id,room_id,start_time,cleaning_minutes,end_time,created_by)
        VALUES (1,1,clock_timestamp()+interval '1 day',15,clock_timestamp()+interval '1 day 2 hours',3);
      INSERT INTO showtime_seat_inventory(showtime_id,seat_id) SELECT 1,id FROM seats;`);
  });

  after(async () => {
    if (pool) await pool.end();
    if (admin) {
      await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
      await admin.end();
    }
  });

  test('success writes booking, one ticket per seat, SOLD seats, CONVERTED hold and payment together', async () => {
    const h = await hold(alice, ['1', '7', '8']); // Standard + VIP + Couple (one unit, one ticket)
    const r = await pay(h.holdId);
    const view = r.data as CheckoutView;
    assert.equal(r.status, 201);
    assert.equal(view.result, 'SUCCESS');
    assert.equal(view.totalAmount, '410000'); // 90.000 + 120.000 + 200.000
    assert.match(view.bookingCode!, /^CH[A-Z2-9]{8}$/);

    const booking = (await pool.query('SELECT * FROM bookings')).rows;
    assert.equal(booking.length, 1);
    assert.equal(booking[0].total_amount, '410000');
    assert.equal(booking[0].hold_id, h.holdId);

    const tickets = (await pool.query('SELECT * FROM tickets ORDER BY seat_id')).rows;
    assert.equal(tickets.length, 3);
    assert.equal(new Set(tickets.map((t) => t.qr_code)).size, 3);
    assert.ok(tickets.every((t) => /^CH1-[0-9a-f]{32}$/.test(t.qr_code)));
    assert.equal(tickets.reduce((s, t) => s + BigInt(t.unit_price), 0n).toString(), '410000');

    const inv = (
      await pool.query(
        'SELECT state,hold_id,booking_id,expires_at FROM showtime_seat_inventory WHERE seat_id IN (1,7,8)',
      )
    ).rows;
    assert.ok(inv.every((i) => i.state === 'SOLD' && i.hold_id === null && i.expires_at === null));
    assert.ok(inv.every((i) => i.booking_id === booking[0].id));

    assert.equal(
      (await pool.query('SELECT status,closed_at FROM holds')).rows[0].status,
      'CONVERTED',
    );
    const payment = (await pool.query('SELECT * FROM payments')).rows[0];
    assert.equal(payment.status, 'SUCCESS');
    assert.equal(payment.booking_id, booking[0].id);
    assert.equal(payment.amount, '410000');
  });

  test('replaying the same key returns the same booking; a new key on a converted hold conflicts', async () => {
    const h = await hold();
    const key = randomUUID();
    const first = await pay(h.holdId, { key });
    const replay = await pay(h.holdId, { key });
    assert.equal(replay.replayed, true);
    assert.deepEqual(replay.data, first.data);
    assert.equal(await count('bookings'), 1);
    assert.equal(await count('tickets'), 2);
    const second = await pay(h.holdId);
    assert.equal(second.status, 409);
    assert.deepEqual(second.data, { code: 'HOLD_NOT_ACTIVE' });
    assert.equal(await count('bookings'), 1);
    assert.equal(
      await code(pay(h.holdId, { key, simulate: 'FAILURE' })),
      '409 IDEMPOTENCY_KEY_REUSED',
    );
  });

  test('an expired hold cannot be paid: seats are released and nothing is sold', async () => {
    const h = await hold();
    await expire(h.holdId);
    const r = await pay(h.holdId);
    assert.equal(r.status, 409);
    assert.deepEqual(r.data, { code: 'HOLD_EXPIRED' });
    assert.deepEqual(await seatStates(), ['AVAILABLE', 'AVAILABLE']);
    assert.equal((await pool.query('SELECT status FROM holds')).rows[0].status, 'EXPIRED');
    assert.equal(await count('bookings'), 0);
    assert.equal(await count('tickets'), 0);
    assert.equal(await count('payments'), 0);
  });

  test('Failure ends the hold, frees the seats and records a FAILURE payment without a booking', async () => {
    const h = await hold();
    const r = await pay(h.holdId, { simulate: 'FAILURE' });
    assert.equal((r.data as CheckoutView).result, 'FAILURE');
    assert.deepEqual(await seatStates(), ['AVAILABLE', 'AVAILABLE']);
    assert.equal((await pool.query('SELECT status FROM holds')).rows[0].status, 'RELEASED');
    const payment = (await pool.query('SELECT status,booking_id,amount FROM payments')).rows[0];
    assert.deepEqual(payment, { status: 'FAILURE', booking_id: null, amount: '180000' });
    assert.equal(await count('bookings'), 0);
    assert.equal(await count('tickets'), 0);
    await hold(bob); // the seats can be held again straight away
  });

  test('Cancelled behaves like Failure but is recorded as CANCELLED', async () => {
    const h = await hold();
    const r = await cancel(h.holdId);
    assert.equal((r.data as CheckoutView).result, 'CANCELLED');
    assert.deepEqual(await seatStates(), ['AVAILABLE', 'AVAILABLE']);
    assert.equal((await pool.query('SELECT status FROM payments')).rows[0].status, 'CANCELLED');
    assert.equal(await count('bookings'), 0);
    assert.equal((await pay(h.holdId)).status, 409);
  });

  test('simulate is ignored when the service is built for production', async () => {
    const h = await hold();
    const r = await production.pay(alice, {
      holdId: h.holdId,
      method: 'MOMO',
      idempotencyKey: randomUUID(),
      simulate: 'FAILURE',
    });
    assert.equal((r.data as CheckoutView).result, 'SUCCESS');
  });

  test("another customer cannot pay, cancel or read someone else's hold or booking", async () => {
    const h = await hold();
    assert.equal((await pay(h.holdId, { ctx: bob })).status, 404);
    assert.equal(
      (await checkout.cancel(bob, { holdId: h.holdId, idempotencyKey: randomUUID() })).status,
      404,
    );
    assert.equal(await code(checkout.paymentSummary(bob, h.holdId)), '404 HOLD_NOT_FOUND');
    assert.deepEqual(await seatStates(), ['HELD', 'HELD']);
    const bookingId = ((await pay(h.holdId)).data as CheckoutView).bookingId!;
    assert.equal(await code(checkout.booking(bob, bookingId)), '404 BOOKING_NOT_FOUND');
    assert.equal((await checkout.booking(alice, bookingId)).tickets.length, 2);
  });

  test("booking history lists only the caller's bookings, newest first, without failed payments", async () => {
    const first = (await pay((await hold(alice, ['1'])).holdId)).data as CheckoutView;
    const second = (await pay((await hold(alice, ['2', '3'])).holdId)).data as CheckoutView;
    await pay((await hold(alice, ['4'])).holdId, { simulate: 'FAILURE' });
    const mine = await checkout.myBookings(alice);
    assert.deepEqual(
      mine.map((b) => b.bookingId),
      [second.bookingId, first.bookingId],
    );
    assert.deepEqual(
      mine.map((b) => b.ticketCount),
      [2, 1],
    );
    assert.deepEqual(await checkout.myBookings(bob), []);

    // Data isolation: once Bob buys a ticket, each customer sees only their own bookings.
    const bobs = (await pay((await hold(bob, ['5'])).holdId, { ctx: bob })).data as CheckoutView;
    assert.deepEqual(
      (await checkout.myBookings(bob)).map((b) => b.bookingId),
      [bobs.bookingId],
    );
    assert.deepEqual(
      (await checkout.myBookings(alice)).map((b) => b.bookingId),
      [second.bookingId, first.bookingId],
    );
  });

  test('history items carry the seat labels and a derived status: Valid, Past or Cancelled', async () => {
    // Showtime 2 is in the future; showtime 1 is moved into the past after its booking.
    await pool.query(`
      INSERT INTO showtimes(movie_id,room_id,start_time,cleaning_minutes,end_time,created_by)
        VALUES (1,1,clock_timestamp()+interval '3 days',15,clock_timestamp()+interval '3 days 2 hours',3);
      INSERT INTO showtime_seat_inventory(showtime_id,seat_id) SELECT 2,id FROM seats;`);
    const bookOn = async (showtimeId: string, seatIds: string[]) => {
      const held = await holds.createHold(alice, {
        showtimeId,
        seatIds,
        idempotencyKey: randomUUID(),
      });
      assert.equal(held.status, 201);
      const view = (await pay((held.data as HoldView).holdId)).data as CheckoutView;
      assert.equal(view.result, 'SUCCESS');
      return view.bookingId!;
    };

    const past = await bookOn('1', ['1']);
    await pool.query(
      "UPDATE showtimes SET start_time=clock_timestamp()-interval '3 hours',end_time=clock_timestamp()-interval '1 hour' WHERE id=1",
    );
    const valid = await bookOn('2', ['2', '3']);
    const cancelled = await bookOn('2', ['4']);
    await pool.query("UPDATE tickets SET status='CANCELLED' WHERE booking_id=$1", [cancelled]);
    await pool.query(
      "UPDATE showtime_seat_inventory SET state='AVAILABLE',booking_id=NULL WHERE booking_id=$1",
      [cancelled],
    );
    await pool.query("UPDATE bookings SET status='CANCELLED',cancelled_at=now() WHERE id=$1", [
      cancelled,
    ]);

    const list = await checkout.myBookings(alice);
    assert.deepEqual(
      list.map((b) => [b.bookingId, b.displayStatus, b.status]),
      [
        [cancelled, 'CANCELLED', 'CANCELLED'],
        [valid, 'VALID', 'VALID'],
        [past, 'PAST', 'VALID'],
      ],
    );
    assert.deepEqual(
      list.map((b) => b.seats),
      [['A4'], ['A2', 'A3'], ['A1']],
    );
    assert.deepEqual(
      list.map((b) => b.ticketCount),
      [1, 2, 1],
    );
    assert.equal(list[1].movieTitle, 'Fictional Movie');
    assert.equal(list[1].roomName, 'Room 01');

    // Details (UC09 step 5): QR codes for the tickets, cancellation time only when cancelled.
    const validView = await checkout.booking(alice, valid);
    assert.equal(validView.displayStatus, 'VALID');
    assert.equal(validView.cancelledAt, null);
    assert.equal(validView.tickets.length, 2);
    for (const t of validView.tickets) assert.match(t.qrCode, /^CH1-[0-9a-f]{32}$/);
    const cancelledView = await checkout.booking(alice, cancelled);
    assert.equal(cancelledView.displayStatus, 'CANCELLED');
    assert.ok(cancelledView.cancelledAt);
    assert.deepEqual(
      cancelledView.tickets.map((t) => t.status),
      ['CANCELLED'],
    );
    assert.equal((await checkout.booking(alice, past)).displayStatus, 'PAST');

    // Ownership is enforced in SQL whatever the status of the booking.
    for (const id of [past, valid, cancelled])
      assert.equal(await code(checkout.booking(bob, id)), '404 BOOKING_NOT_FOUND', id);
    assert.deepEqual(await checkout.myBookings(bob), []);
  });

  test('a revoked session cannot pay', async () => {
    const h = await hold();
    await pool.query("UPDATE sessions SET revoked_at=now() WHERE jti='alice-session'");
    assert.equal(await code(pay(h.holdId)), '401 SESSION_INVALID');
    assert.equal(await count('bookings'), 0);
  });

  test('a showtime that started while the seats were held is not sold; the hold is released', async () => {
    const h = await hold();
    await pool.query(
      "UPDATE showtimes SET start_time=clock_timestamp()-interval '1 hour',end_time=clock_timestamp()+interval '1 hour' WHERE id=1",
    );
    const r = await pay(h.holdId);
    assert.deepEqual(r.data, { code: 'SHOWTIME_UNAVAILABLE' });
    assert.deepEqual(await seatStates(), ['AVAILABLE', 'AVAILABLE']);
    assert.equal(await count('bookings'), 0);
  });

  test('an injected failure after the booking insert rolls back everything, then the retry succeeds', async () => {
    const h = await hold();
    await pool.query(
      "CREATE FUNCTION reject_payment_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END $$; CREATE TRIGGER reject_payment_test BEFORE INSERT ON payments FOR EACH ROW EXECUTE FUNCTION reject_payment_test()",
    );
    const key = randomUUID();
    try {
      await assert.rejects(() => pay(h.holdId, { key }));
      assert.equal(await count('bookings'), 0);
      assert.equal(await count('tickets'), 0);
      assert.equal(await count('payments'), 0);
      assert.equal(await count('request_receipts', "operation='PAY'"), 0);
      assert.deepEqual(await seatStates(), ['HELD', 'HELD']);
      assert.equal((await pool.query('SELECT status FROM holds')).rows[0].status, 'ACTIVE');
    } finally {
      await pool.query(
        'DROP TRIGGER reject_payment_test ON payments; DROP FUNCTION reject_payment_test()',
      );
    }
    assert.equal((await pay(h.holdId, { key })).status, 201);
  });

  test('pay racing cancel: exactly one wins and the stored state is consistent', async () => {
    for (let round = 0; round < 5; round++) {
      // Delete in FK order. TRUNCATE ... CASCADE would also empty showtime_seat_inventory.
      await pool.query(
        "UPDATE showtime_seat_inventory SET state='AVAILABLE',hold_id=NULL,booking_id=NULL,expires_at=NULL",
      );
      for (const table of ['refunds', 'payments', 'tickets', 'bookings', 'hold_items', 'holds'])
        await pool.query(`DELETE FROM ${table}`);
      await pool.query('DELETE FROM request_receipts');
      const h = await hold();
      const [a, b] = await Promise.all([pay(h.holdId), cancel(h.holdId)]);
      const statuses = [a.status, b.status].sort();
      assert.ok(
        (statuses[0] === 200 && statuses[1] === 409) ||
          (statuses[0] === 201 && statuses[1] === 409),
        `round ${round}: ${statuses.join(',')}`,
      );
      assert.equal(await count('payments'), 1);
      const sold = a.status === 201;
      assert.equal(await count('bookings'), sold ? 1 : 0);
      assert.equal(await count('tickets'), sold ? 2 : 0);
      assert.deepEqual(await seatStates(), sold ? ['SOLD', 'SOLD'] : ['AVAILABLE', 'AVAILABLE']);
    }
  });

  test('pay racing the expiry sweeper never sells an expired hold', async () => {
    const h = await hold();
    await expire(h.holdId);
    const [r] = await Promise.all([pay(h.holdId), holds.expireHolds()]);
    assert.equal(r.status, 409);
    assert.equal(await count('bookings'), 0);
    assert.deepEqual(await seatStates(), ['AVAILABLE', 'AVAILABLE']);
  });

  test('a seat held by one customer cannot be taken by another, and only the holder can buy it', async () => {
    const h = await hold(alice, ['1']);
    const other = await holds.createHold(bob, {
      showtimeId: '1',
      seatIds: ['1'],
      idempotencyKey: randomUUID(),
    });
    assert.equal(other.status, 409);
    assert.equal((await pay(h.holdId)).status, 201);
    assert.equal(await count('tickets'), 1);
  });

  test('payment summary shows the held seats with the price snapshot and the server clock', async () => {
    const h = await hold(alice, ['1', '8']);
    const s = await checkout.paymentSummary(alice, h.holdId);
    assert.equal(s.movieTitle, 'Fictional Movie');
    assert.equal(s.roomName, 'Room 01');
    assert.deepEqual(
      s.items.map((i) => [i.seatLabel, i.seatType, i.unitPrice]),
      [
        ['A1', 'STANDARD', '90000'],
        ['A8', 'COUPLE', '200000'],
      ],
    );
    assert.equal(s.totalAmount, '290000');
    assert.ok(Date.parse(s.expiresAt) > Date.parse(s.serverTime));
    await expire(h.holdId);
    assert.equal(await code(checkout.paymentSummary(alice, h.holdId)), '409 HOLD_EXPIRED');
  });

  test('input validation: unknown fields, bad method and bad IDs are rejected before any write', async () => {
    const h = await hold();
    const bad = (input: unknown) => checkout.pay(alice, input);
    await assert.rejects(
      () => bad({ holdId: h.holdId, method: 'VISA', idempotencyKey: 'k1' }),
      ZodError,
    );
    await assert.rejects(
      () => bad({ holdId: h.holdId, method: 'MOMO', idempotencyKey: 'k2', amount: '1' }),
      ZodError,
    );
    await assert.rejects(
      () => bad({ holdId: 'abc', method: 'MOMO', idempotencyKey: 'k3' }),
      ZodError,
    );
    assert.equal(await count('payments'), 0);
    assert.equal(await count('request_receipts', "operation='PAY'"), 0);
  });
});
