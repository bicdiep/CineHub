import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { SeatHoldingService } from './seat-hold.service.js';
import { SeatHoldError, type HoldResult, type HoldView } from './seat-hold.types.js';

const url = process.env.TEST_DATABASE_URL;
describe('Seat holding on real PostgreSQL', { skip: !url, concurrency: false }, () => {
  const schema = 'seat_hold_' + randomUUID().replaceAll('-', '');
  let admin: pg.Pool;
  let pool: pg.Pool;
  let service: SeatHoldingService;
  const alice = { userId: '1', jti: 'alice-session' };
  const bob = { userId: '2', jti: 'bob-session' };
  const acquire = (ctx = alice, seatIds = ['1'], key = randomUUID(), showtimeId = '1') =>
    service.createHold(ctx, { showtimeId, seatIds, idempotencyKey: key });
  const hold = (result: HoldResult<HoldView>) => {
    assert.equal(result.status, 201);
    return result.data as HoldView;
  };
  const count = async (table: 'holds' | 'hold_items' | 'request_receipts') =>
    Number((await pool.query('SELECT count(*) FROM ' + table)).rows[0].count);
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
  before(async () => {
    if (!url || !/test/i.test(new URL(url).pathname))
      throw new Error('Use an explicitly named test database');
    admin = new pg.Pool({ connectionString: url });
    await admin.query('CREATE SCHEMA ' + schema);
    pool = new pg.Pool({
      connectionString: url,
      options: '-c search_path=' + schema + ',public',
      max: 35,
    });
    await pool.query(
      await readFile(new URL('./test-fixtures/seat-hold-schema.sql', import.meta.url), 'utf8'),
    );
    service = new SeatHoldingService(pool);
  });
  beforeEach(async () => {
    await pool.query(
      'TRUNCATE users,rooms,seat_types,seats,showtimes,holds,bookings,request_receipts RESTART IDENTITY CASCADE',
    );
    await pool.query(
      "INSERT INTO users VALUES(1,'CUSTOMER','ACTIVE'),(2,'CUSTOMER','ACTIVE'),(3,'ADMIN','ACTIVE'); INSERT INTO rooms(id,status) VALUES(1,'ACTIVE'),(2,'ACTIVE'); INSERT INTO seat_types VALUES(1,'STANDARD'),(2,'VIP'),(3,'COUPLE');",
    );
    await pool.query(
      "INSERT INTO sessions VALUES('alice-session',1,clock_timestamp()+interval '1 day',NULL),('bob-session',2,clock_timestamp()+interval '1 day',NULL),('alice-other',1,clock_timestamp()+interval '1 day',NULL),('admin-session',3,clock_timestamp()+interval '1 day',NULL)",
    );
    await pool.query(
      "INSERT INTO seat_type_prices(seat_type_id,price,effective_from) VALUES(1,90000,'2026-01-01'),(2,120000,'2026-01-01'),(3,200000,'2026-01-01'); INSERT INTO seats(id,room_id,seat_type_id,row_label,seat_number,grid_row,grid_col) SELECT n,1,CASE WHEN n=8 THEN 3 WHEN n=7 THEN 2 ELSE 1 END,CHR(65 + ((n-1)/10)::integer),((n-1)%10)+1,1,n FROM generate_series(1,10) n; INSERT INTO seats(id,room_id,seat_type_id,is_active,is_blocked) VALUES(11,2,1,true,false)",
    );
    await pool.query(
      "INSERT INTO showtimes VALUES(1,1,clock_timestamp()+interval '1 day','SCHEDULED'),(2,1,clock_timestamp()+interval '2 days','SCHEDULED'); INSERT INTO showtime_seat_inventory(showtime_id,seat_id) SELECT sh.id,s.id FROM showtimes sh JOIN seats s ON s.room_id=sh.room_id",
    );
  });
  after(async () => {
    if (pool) await pool.end();
    if (admin) {
      await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
      await admin.end();
    }
  });

  test('holds all eight units including Couple with exact decimal price snapshots', async () => {
    const h = hold(await acquire(alice, ['1', '2', '3', '4', '5', '6', '7', '8']));
    assert.equal(h.items.length, 8);
    assert.equal(h.totalAmount, '860000');
    assert.equal(h.items.find((i) => i.seatId === '8')?.seatType, 'COUPLE');
    assert.equal(await count('hold_items'), 8);
  });
  test('rejects empty, nine, duplicate, invalid IDs and client price/TTL overrides', async () => {
    for (const seatIds of [
      [],
      ['1', '1'],
      Array.from({ length: 9 }, (_, i) => String(i + 1)),
      ['9223372036854775808'],
    ])
      await assert.rejects(() => acquire(alice, seatIds));
    await assert.rejects(() =>
      service.createHold(alice, {
        showtimeId: '1',
        seatIds: ['1'],
        idempotencyKey: 'x',
        price: 1,
        ttl: 30,
      }),
    );
    assert.equal(await count('holds'), 0);
  });
  test('rejects foreign-room, blocked and inactive seats without partial mutation', async () => {
    assert.equal((await acquire(alice, ['1', '11'])).status, 400);
    await pool.query('UPDATE seats SET is_blocked=true WHERE id=2');
    assert.equal((await acquire(alice, ['1', '2'])).status, 400);
    await pool.query('UPDATE seats SET is_active=false WHERE id=3');
    assert.equal((await acquire(alice, ['1', '3'])).status, 400);
    assert.equal(await count('holds'), 0);
  });
  test('exactly one of two customers wins the same seat', async () => {
    const results = await Promise.all([acquire(alice), acquire(bob)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    assert.equal(await count('holds'), 1);
  });
  test('twenty distinct attempts have one winner and nineteen conflicts', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => acquire(i % 2 ? alice : bob)),
    );
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(results.filter((r) => r.status === 409).length, 19);
    assert.equal(await count('hold_items'), 1);
  });
  test('overlapping batches remain all-or-nothing', async () => {
    const results = await Promise.all([acquire(alice, ['1', '2']), acquire(bob, ['2', '3'])]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    assert.equal(await count('hold_items'), 2);
  });
  test('a rejected new selection preserves the original hold and prices', async () => {
    const old = hold(await acquire(alice, ['1', '2']));
    await acquire(bob, ['3']);
    assert.equal((await acquire(alice, ['1', '3'])).status, 409);
    assert.equal(
      (
        await pool.query('SELECT expires_at FROM holds WHERE id=$1', [old.holdId])
      ).rows[0].expires_at.toISOString(),
      old.expiresAt,
    );
    assert.equal(
      (
        await pool.query('SELECT count(*) FROM showtime_seat_inventory WHERE hold_id=$1', [
          old.holdId,
        ])
      ).rows[0].count,
      '2',
    );
  });
  test('independent holds of the same customer and different sessions are allowed', async () => {
    await acquire(alice, ['1']);
    hold(await acquire({ ...alice, jti: 'alice-other' }, ['2']));
    assert.equal(await count('holds'), 2);
  });
  test('one physical seat can be held for two different showtimes', async () => {
    const results = await Promise.all([acquire(alice), acquire(bob, ['1'], randomUUID(), '2')]);
    assert.ok(results.every((r) => r.status === 201));
  });
  test('parallel replay with reordered seats creates one resource and receipt', async () => {
    const key = randomUUID();
    const results = await Promise.all([
      acquire(alice, ['1', '2'], key),
      acquire(alice, ['2', '1'], key),
    ]);
    assert.equal(hold(results[0]).holdId, hold(results[1]).holdId);
    assert.equal(await count('holds'), 1);
    assert.equal(await count('request_receipts'), 1);
  });
  test('replay keeps the deadline but returns fresh server time', async () => {
    const key = randomUUID();
    const first = await acquire(alice, ['1'], key);
    await delay(20);
    const second = await acquire(alice, ['1'], key);
    assert.equal(hold(first).expiresAt, hold(second).expiresAt);
    assert.ok(second.replayed);
    assert.ok(Date.parse(second.serverTime) > Date.parse(first.serverTime));
  });
  test('same key with a different payload is a business conflict', async () => {
    const key = randomUUID();
    await acquire(alice, ['1'], key);
    await assert.rejects(
      () => acquire(alice, ['2'], key),
      (e) => e instanceof SeatHoldError && e.code === 'IDEMPOTENCY_KEY_REUSED',
    );
  });
  test('a stored conflict remains stable after release', async () => {
    const old = hold(await acquire(alice));
    const key = randomUUID();
    assert.equal((await acquire(bob, ['1'], key)).status, 409);
    await service.releaseHold(alice, { holdId: old.holdId, idempotencyKey: randomUUID() });
    assert.equal((await acquire(bob, ['1'], key)).status, 409);
    hold(await acquire(bob));
  });
  test('effective expired inventory is readable and reclaimable without a worker', async () => {
    const old = hold(await acquire());
    await expire(old.holdId);
    const map = await service.getSeatMap(bob, '1');
    assert.equal(map.seats[0].state, 'AVAILABLE');
    hold(await acquire(bob));
  });
  test('old worker and old owner cannot clear a replacement hold', async () => {
    const old = hold(await acquire());
    await expire(old.holdId);
    const next = hold(await acquire(bob));
    await service.expireHolds();
    await service.releaseHold(alice, { holdId: old.holdId, idempotencyKey: randomUUID() });
    assert.equal(
      (
        await pool.query(
          'SELECT hold_id FROM showtime_seat_inventory WHERE showtime_id=1 AND seat_id=1',
        )
      ).rows[0].hold_id,
      next.holdId,
    );
  });
  test('a batch containing a SOLD seat never leaves a partial hold', async () => {
    await pool.query(
      "INSERT INTO bookings VALUES(1,1); UPDATE showtime_seat_inventory SET state='SOLD',booking_id=1 WHERE showtime_id=1 AND seat_id=2",
    );
    assert.equal((await acquire(alice, ['1', '2'])).status, 409);
    assert.equal(await count('holds'), 0);
    assert.equal(
      (
        await pool.query(
          'SELECT state FROM showtime_seat_inventory WHERE showtime_id=1 AND seat_id=1',
        )
      ).rows[0].state,
      'AVAILABLE',
    );
  });

  test('the worker releases expired rows once and never SOLD rows', async () => {
    await pool.query(
      "INSERT INTO bookings VALUES(1,1); UPDATE showtime_seat_inventory SET state='SOLD',booking_id=1 WHERE showtime_id=1 AND seat_id=10",
    );
    const old = hold(await acquire(alice, ['1', '2']));
    await expire(old.holdId);
    assert.equal(await service.expireHolds(), 2);
    assert.equal(await service.expireHolds(), 0);
    assert.equal(
      (
        await pool.query(
          'SELECT state FROM showtime_seat_inventory WHERE showtime_id=1 AND seat_id=10',
        )
      ).rows[0].state,
      'SOLD',
    );
  });
  test('post-lock database time permits reclamation after a real lock wait', async () => {
    const old = hold(await acquire());
    await pool.query(
      "UPDATE holds SET expires_at=clock_timestamp()+interval '400 milliseconds' WHERE id=$1",
      [old.holdId],
    );
    await pool.query(
      'UPDATE showtime_seat_inventory SET expires_at=(SELECT expires_at FROM holds WHERE id=$1) WHERE hold_id=$1',
      [old.holdId],
    );
    const blocker = await pool.connect();
    await blocker.query('BEGIN');
    await blocker.query(
      'SELECT * FROM showtime_seat_inventory WHERE showtime_id=1 AND seat_id=1 FOR UPDATE',
    );
    try {
      const waiting = acquire(bob);
      await blocker.query('SELECT pg_sleep(0.9)');
      await blocker.query('COMMIT');
      hold(await waiting);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
    }
  });
  test('near-start hold gets 600 seconds; a started showtime still rejects acquisition', async () => {
    await pool.query(
      "UPDATE showtimes SET start_time=clock_timestamp()+interval '30 seconds' WHERE id=1",
    );
    const h = hold(await acquire());
    const row = (
      await pool.query(
        'SELECT expires_at-created_at AS duration,extract(epoch FROM expires_at-created_at) AS seconds FROM holds WHERE id=$1',
        [h.holdId],
      )
    ).rows[0];
    assert.equal(Number(row.seconds), 600);
    await pool.query(
      "UPDATE showtimes SET start_time=clock_timestamp()-interval '1 second' WHERE id=1",
    );
    assert.equal((await acquire(bob, ['2'])).status, 409);
  });
  test('cancelled showtimes and inactive rooms reject new holds', async () => {
    await pool.query("UPDATE showtimes SET status='CANCELLED' WHERE id=1");
    assert.equal((await acquire()).status, 409);
    await pool.query("UPDATE rooms SET status='INACTIVE' WHERE id=1");
    assert.equal((await acquire(alice, ['2'], randomUUID(), '2')).status, 409);
  });
  test('owner checks hide other holds; repeated release is stable', async () => {
    const h = hold(await acquire());
    assert.equal(
      (await service.releaseHold(bob, { holdId: h.holdId, idempotencyKey: randomUUID() })).status,
      404,
    );
    const req = { holdId: h.holdId, idempotencyKey: randomUUID() };
    const first = await service.releaseHold(alice, req);
    assert.deepEqual((await service.releaseHold(alice, req)).data, first.data);
  });
  test('invalid/revoked sessions and non-customer roles cannot mutate', async () => {
    await pool.query(
      "UPDATE sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE jti='bob-session'",
    );
    await assert.rejects(
      () => acquire(bob),
      (e) => e instanceof SeatHoldError && e.status === 401,
    );
    await pool.query("UPDATE sessions SET revoked_at=clock_timestamp() WHERE jti='alice-session'");
    await assert.rejects(
      () => acquire(),
      (e) => e instanceof SeatHoldError && e.status === 401,
    );
    await assert.rejects(
      () => acquire({ userId: '3', jti: 'admin-session' }),
      (e) => e instanceof SeatHoldError && e.status === 403,
    );
    assert.equal(await count('holds'), 0);
  });
  test('BIGINT amounts beyond Number precision remain exact and held prices stay fixed', async () => {
    await pool.query(
      'INSERT INTO seat_type_prices(seat_type_id,price,effective_from) VALUES(1,9007199254740993,clock_timestamp())',
    );
    const h = hold(await acquire(alice, ['1', '2']));
    assert.equal(h.totalAmount, '18014398509481986');
    await pool.query(
      'INSERT INTO seat_type_prices(seat_type_id,price,effective_from) VALUES(1,110000,clock_timestamp())',
    );
    assert.equal(
      (await pool.query('SELECT unit_price FROM hold_items WHERE hold_id=$1', [h.holdId])).rows[0]
        .unit_price,
      '9007199254740993',
    );
    assert.equal(hold(await acquire(bob, ['3'])).totalAmount, '110000');
  });
  test('Accounts can revoke one session and release only that sessions holds atomically', async () => {
    await acquire(alice);
    const other = hold(await acquire({ ...alice, jti: 'alice-other' }, ['2']));
    const tx = await pool.connect();
    await tx.query('BEGIN');
    await tx.query("SELECT jti FROM sessions WHERE jti='alice-session' FOR UPDATE");
    try {
      await service.releaseHoldsOfSession(alice.jti, tx);
      await tx.query("UPDATE sessions SET revoked_at=clock_timestamp() WHERE jti='alice-session'");
      await tx.query('COMMIT');
    } finally {
      tx.release();
    }
    assert.equal(
      (
        await pool.query(
          'SELECT hold_id FROM showtime_seat_inventory WHERE showtime_id=1 AND seat_id=2',
        )
      ).rows[0].hold_id,
      other.holdId,
    );
    await assert.rejects(() => acquire());
  });
  test('an injected database failure rolls back ownership, items and receipt', async () => {
    await pool.query(
      "CREATE FUNCTION reject_hold_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END $$; CREATE TRIGGER reject_hold_test BEFORE UPDATE ON showtime_seat_inventory FOR EACH ROW EXECUTE FUNCTION reject_hold_test()",
    );
    const key = randomUUID();
    try {
      await assert.rejects(() => acquire(alice, ['1', '2'], key));
      assert.equal(await count('holds'), 0);
      assert.equal(await count('hold_items'), 0);
      assert.equal(await count('request_receipts'), 0);
    } finally {
      await pool.query(
        'DROP TRIGGER reject_hold_test ON showtime_seat_inventory; DROP FUNCTION reject_hold_test()',
      );
    }
    hold(await acquire(alice, ['1', '2'], key));
  });
  test('seat maps expose no other owner ID and never invent missing inventory', async () => {
    await acquire(alice);
    await pool.query('DELETE FROM showtime_seat_inventory WHERE showtime_id=1 AND seat_id=2');
    const map = await service.getSeatMap(bob, '1');
    assert.equal(map.seats[0].heldByMe, false);
    assert.equal(map.seats[1].state, 'UNAVAILABLE');
    assert.ok(!JSON.stringify(map).includes('alice-session'));
    assert.ok(!('holdId' in map.seats[0]));
  });
});
