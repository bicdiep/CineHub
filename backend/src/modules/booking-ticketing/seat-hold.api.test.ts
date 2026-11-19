import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import express from 'express';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import {
  createAccountsModule,
  type AccountsModule,
} from '../accounts-permissions/accounts.module.js';
import type { AccountsConfig } from '../accounts-permissions/accounts.types.js';
import { SeatHoldController } from './seat-hold.controller.js';
import { createSeatHoldRouter } from './seat-hold.routes.js';
import { SeatHoldingService } from './seat-hold.service.js';
import { SeatHoldError } from './seat-hold.types.js';

const url = process.env.TEST_DATABASE_URL;
const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'CorrectHorse1';
const accountsConfig: AccountsConfig = {
  jwtSecret: 'j'.repeat(40),
  jwtIssuer: 'cinehub-test',
  jwtAudience: 'cinehub-web',
  csrfSecret: 'c'.repeat(40),
  sessionTtlSeconds: 3600,
  bcryptCost: 4,
};

const BOOKING_TABLES_SQL = `
CREATE TABLE rooms (id bigint PRIMARY KEY, name text NOT NULL DEFAULT 'Test room', screen_type text NOT NULL DEFAULT '2D', grid_rows integer NOT NULL DEFAULT 1, grid_cols integer NOT NULL DEFAULT 10, status text NOT NULL);
CREATE TABLE movies (id bigint PRIMARY KEY, title text NOT NULL);
CREATE TABLE seat_types (id bigint PRIMARY KEY, code text NOT NULL CHECK (code IN ('STANDARD','VIP','COUPLE')));
CREATE TABLE seat_type_prices (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, seat_type_id bigint REFERENCES seat_types(id), price bigint NOT NULL CHECK (price>=0), effective_from timestamptz NOT NULL, UNIQUE(seat_type_id,effective_from));
CREATE TABLE seats (id bigint PRIMARY KEY, room_id bigint REFERENCES rooms(id), row_label text NOT NULL DEFAULT 'A', seat_number integer NOT NULL DEFAULT 1, seat_type_id bigint REFERENCES seat_types(id), grid_row integer NOT NULL DEFAULT 1, grid_col integer NOT NULL DEFAULT 1, col_span integer NOT NULL DEFAULT 1, is_active boolean NOT NULL DEFAULT true, is_blocked boolean NOT NULL DEFAULT false);
CREATE TABLE showtimes (id bigint PRIMARY KEY, room_id bigint REFERENCES rooms(id), start_time timestamptz NOT NULL, status text NOT NULL DEFAULT 'SCHEDULED', movie_id bigint REFERENCES movies(id));
CREATE TABLE holds (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, showtime_id bigint REFERENCES showtimes(id), user_id bigint REFERENCES users(id), session_id text REFERENCES sessions(jti), status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','EXPIRED','RELEASED','CONVERTED')), expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), closed_at timestamptz, UNIQUE(id,showtime_id));
CREATE TABLE hold_items (hold_id bigint REFERENCES holds(id), seat_id bigint REFERENCES seats(id), seat_type_id bigint REFERENCES seat_types(id), unit_price bigint NOT NULL CHECK (unit_price>=0), PRIMARY KEY(hold_id,seat_id));
CREATE TABLE bookings (id bigint PRIMARY KEY, showtime_id bigint REFERENCES showtimes(id), UNIQUE(id,showtime_id));
CREATE TABLE showtime_seat_inventory (showtime_id bigint REFERENCES showtimes(id), seat_id bigint REFERENCES seats(id), state text NOT NULL DEFAULT 'AVAILABLE', hold_id bigint, booking_id bigint, expires_at timestamptz, PRIMARY KEY(showtime_id,seat_id), FOREIGN KEY(hold_id,showtime_id) REFERENCES holds(id,showtime_id), FOREIGN KEY(booking_id,showtime_id) REFERENCES bookings(id,showtime_id), CHECK ((state='AVAILABLE' AND hold_id IS NULL AND booking_id IS NULL AND expires_at IS NULL) OR (state='HELD' AND hold_id IS NOT NULL AND booking_id IS NULL AND expires_at IS NOT NULL) OR (state='SOLD' AND hold_id IS NULL AND booking_id IS NOT NULL AND expires_at IS NULL)));
CREATE TABLE request_receipts (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id bigint REFERENCES users(id), operation text NOT NULL, idempotency_key text NOT NULL, payload_hash text NOT NULL, status_code integer, response jsonb, resource_type text, resource_id bigint, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), completed_at timestamptz, UNIQUE(user_id,operation,idempotency_key));
CREATE INDEX ix_holds_expiry ON holds(expires_at) WHERE status='ACTIVE';
CREATE INDEX ix_inventory_hold ON showtime_seat_inventory(hold_id) WHERE hold_id IS NOT NULL;
`;

interface AuthSession {
  userId: string;
  cookie: string;
  csrf: string;
}

describe(
  'Seat holding HTTP API integrated with Accounts & Checkout Contract',
  { skip: !url, concurrency: false },
  () => {
    const schema = 'seat_hold_api_' + randomUUID().replaceAll('-', '');
    let admin: pg.Pool;
    let pool: pg.Pool;
    let service: SeatHoldingService;
    let accounts: AccountsModule;
    let server: Server;
    let baseUrl: string;

    let alice: AuthSession;
    let bob: AuthSession;
    let adminUser: AuthSession;
    let distributorUser: AuthSession;

    async function call(
      method: string,
      path: string,
      opts: {
        body?: unknown;
        cookie?: string;
        csrf?: string;
        origin?: string | null;
        extraHeaders?: Record<string, string>;
      } = {},
    ) {
      const headers: Record<string, string> = { ...(opts.extraHeaders ?? {}) };
      if (opts.body !== undefined) headers['content-type'] = 'application/json';
      if (opts.cookie) headers.cookie = opts.cookie;
      if (opts.csrf) headers['x-csrf-token'] = opts.csrf;
      const origin = opts.origin === undefined ? ORIGIN : opts.origin;
      if (origin) headers.origin = origin;

      const res = await fetch(baseUrl + path, {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });
      const text = await res.text();
      const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
      return {
        status: res.status,
        body: isJson && text ? JSON.parse(text) : undefined,
        headers: res.headers,
      };
    }

    async function login(email: string): Promise<AuthSession> {
      const res = await call('POST', '/api/v1/auth/login', {
        body: { email, password: PASSWORD },
      });
      assert.equal(res.status, 200);
      const setCookie = res.headers.getSetCookie()[0];
      assert.ok(setCookie, 'Expected cinehub_session Set-Cookie header');
      return {
        userId: String(res.body.user.id),
        cookie: setCookie.split(';')[0],
        csrf: String(res.body.csrfToken),
      };
    }

    before(async () => {
      if (!url || !/test/i.test(new URL(url).pathname)) {
        throw new Error('Use an explicitly named test database');
      }
      admin = new pg.Pool({ connectionString: url });
      await admin.query('CREATE SCHEMA ' + schema);
      pool = new pg.Pool({
        connectionString: url,
        options: '-c search_path=' + schema + ',public',
        max: 30,
      });

      const accountsSql = await readFile(
        new URL('../accounts-permissions/test-fixtures/accounts-schema.sql', import.meta.url),
        'utf8',
      );
      await pool.query(accountsSql);
      await pool.query(BOOKING_TABLES_SQL);

      service = new SeatHoldingService(pool);
      accounts = createAccountsModule({
        pool,
        config: accountsConfig,
        allowedOrigins: [ORIGIN],
        secureCookies: false,
        revocation: service,
      });

      const controller = new SeatHoldController(service);
      const seatHoldRouter = createSeatHoldRouter(controller, accounts);

      const app = express();
      app.disable('x-powered-by');
      app.use(express.json({ limit: '1mb' }));
      app.use(accounts.originGuard);
      app.use('/api/v1/auth', accounts.router);
      app.use('/api/v1', seatHoldRouter);
      app.use('/api', seatHoldRouter);
      app.use((_req, res) => {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
      });
      app.use(accounts.errorHandler);

      await new Promise<void>((resolve) => {
        server = app.listen(0, () => {
          const port = (server.address() as AddressInfo).port;
          baseUrl = `http://127.0.0.1:${port}`;
          resolve();
        });
      });
    });

    beforeEach(async () => {
      await pool.query(
        'TRUNCATE users,rooms,seat_types,seats,showtimes,holds,bookings,request_receipts RESTART IDENTITY CASCADE',
      );

      const passwordHash = await bcrypt.hash(PASSWORD, 4);
      await pool.query(
        `INSERT INTO users(role, full_name, email, phone, password_hash, status) VALUES
         ('CUSTOMER', 'Alice Customer', 'alice@example.com', '0900000001', $1, 'ACTIVE'),
         ('CUSTOMER', 'Bob Customer', 'bob@example.com', '0900000002', $1, 'ACTIVE'),
         ('ADMIN', 'Admin User', 'admin@example.com', '0900000003', $1, 'ACTIVE'),
         ('DISTRIBUTOR', 'Distributor User', 'dist@example.com', '0900000004', $1, 'ACTIVE')`,
        [passwordHash],
      );
      await pool.query(
        "INSERT INTO rooms(id,status) VALUES(1,'ACTIVE'),(2,'ACTIVE'); " +
          "INSERT INTO seat_types VALUES(1,'STANDARD'),(2,'VIP'),(3,'COUPLE');",
      );
      await pool.query(
        "INSERT INTO seat_type_prices(seat_type_id,price,effective_from) VALUES(1,90000,'2026-01-01'),(2,120000,'2026-01-01'),(3,200000,'2026-01-01'); " +
          'INSERT INTO seats(id,room_id,seat_type_id,row_label,seat_number,grid_row,grid_col) SELECT n,1,CASE WHEN n=8 THEN 3 WHEN n=7 THEN 2 ELSE 1 END,CHR(65 + ((n-1)/10)::integer),((n-1)%10)+1,1,n FROM generate_series(1,10) n; ' +
          'INSERT INTO seats(id,room_id,seat_type_id,is_active,is_blocked) VALUES(11,2,1,true,false);',
      );
      await pool.query(
        "INSERT INTO showtimes VALUES(1,1,clock_timestamp()+interval '1 day','SCHEDULED')," +
          "(2,1,clock_timestamp()+interval '2 days','SCHEDULED'); " +
          'INSERT INTO showtime_seat_inventory(showtime_id,seat_id) SELECT sh.id,s.id FROM showtimes sh JOIN seats s ON s.room_id=sh.room_id;',
      );

      alice = await login('alice@example.com');
      bob = await login('bob@example.com');
      adminUser = await login('admin@example.com');
      distributorUser = await login('dist@example.com');
    });

    after(async () => {
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
      if (pool) await pool.end();
      if (admin) {
        await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
        await admin.end();
      }
    });

    test('Security: rejects spoofed headers, forged Bearer tokens, bad Origin, bad CSRF, and non-CUSTOMER roles', async () => {
      // 1. Spoofed x-user-id / x-session-id headers without cookie -> 401 SESSION_INVALID
      const spoofedHeader = await call('POST', '/api/v1/showtimes/1/holds', {
        body: { seatIds: ['1'] },
        extraHeaders: { 'x-user-id': alice.userId, 'x-session-id': 'forged-jti' },
      });
      assert.equal(spoofedHeader.status, 401);
      assert.equal(spoofedHeader.body.error.code, 'SESSION_INVALID');

      // 2. Unsigned/forged Bearer token without session cookie -> 401 SESSION_INVALID
      const forgedJwt = jwt.sign({ sub: alice.userId, jti: 'forged' }, 'wrong-secret');
      const bearerAttempt = await call('POST', '/api/v1/showtimes/1/holds', {
        body: { seatIds: ['1'] },
        extraHeaders: { authorization: `Bearer ${forgedJwt}` },
      });
      assert.equal(bearerAttempt.status, 401);
      assert.equal(bearerAttempt.body.error.code, 'SESSION_INVALID');

      // 3. Disallowed Origin on POST -> 403 ORIGIN_NOT_ALLOWED
      const badOrigin = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: alice.cookie,
        csrf: alice.csrf,
        origin: 'https://evil.example',
        body: { seatIds: ['1'] },
      });
      assert.equal(badOrigin.status, 403);
      assert.equal(badOrigin.body.error.code, 'ORIGIN_NOT_ALLOWED');

      // 4. Missing or invalid X-CSRF-Token on POST -> 403 CSRF_INVALID
      const missingCsrf = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: alice.cookie,
        body: { seatIds: ['1'] },
      });
      assert.equal(missingCsrf.status, 403);
      assert.equal(missingCsrf.body.error.code, 'CSRF_INVALID');

      // 5. ADMIN and DISTRIBUTOR roles are forbidden from holding seats -> 403 FORBIDDEN
      const adminHold = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: adminUser.cookie,
        csrf: adminUser.csrf,
        body: { seatIds: ['1'] },
      });
      assert.equal(adminHold.status, 403);
      assert.equal(adminHold.body.error.code, 'FORBIDDEN');

      const distHold = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: distributorUser.cookie,
        csrf: distributorUser.csrf,
        body: { seatIds: ['1'] },
      });
      assert.equal(distHold.status, 403);
      assert.equal(distHold.body.error.code, 'FORBIDDEN');
    });

    test('GET /api/v1/showtimes/:showtimeId/seat-map returns seats and verified heldByMe state', async () => {
      // Guest request (no cookie)
      const guestRes = await call('GET', '/api/v1/showtimes/1/seat-map', { origin: null });
      assert.equal(guestRes.status, 200);
      assert.equal(guestRes.body.showtimeId, '1');
      assert.equal(guestRes.body.bookable, true);
      assert.equal(guestRes.body.seats.length, 10);
      assert.equal(guestRes.body.seats[0].state, 'AVAILABLE');
      assert.equal(guestRes.body.seats[0].heldByMe, false);
      assert.equal(guestRes.body.seats[0].unitPrice, '90000');
      // Layout and header used by the UC07 seating chart (SCRUM-88).
      assert.equal(guestRes.body.seats[0].rowLabel, 'A');
      assert.equal(guestRes.body.seats[0].gridRow, 1);
      assert.equal(guestRes.body.seats[0].colSpan, 1);
      assert.equal(guestRes.body.showtime.roomName, 'Test room');
      assert.equal(guestRes.body.showtime.gridCols, 10);
      assert.match(guestRes.body.showtime.date, /^\d{4}-\d{2}-\d{2}$/);
      assert.match(guestRes.body.showtime.time, /^\d{2}:\d{2}$/);

      // Alice acquires hold using real session cookie + CSRF + Origin
      const holdRes = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: alice.cookie,
        csrf: alice.csrf,
        body: { seatIds: ['1', '2'] },
        extraHeaders: { 'Idempotency-Key': randomUUID() },
      });
      assert.equal(holdRes.status, 201);

      // Alice queries seat map -> heldByMe: true on seat 1, 2
      const aliceMap = await call('GET', '/api/v1/showtimes/1/seat-map', {
        cookie: alice.cookie,
        origin: null,
      });
      assert.equal(aliceMap.status, 200);
      assert.equal(
        aliceMap.body.seats.find((s: { seatId: string }) => s.seatId === '1')?.heldByMe,
        true,
      );
      assert.equal(
        aliceMap.body.seats.find((s: { seatId: string }) => s.seatId === '1')?.state,
        'HELD',
      );

      // Bob queries seat map -> heldByMe: false, state is HELD
      const bobMap = await call('GET', '/api/v1/showtimes/1/seat-map', {
        cookie: bob.cookie,
        origin: null,
      });
      assert.equal(bobMap.status, 200);
      assert.equal(
        bobMap.body.seats.find((s: { seatId: string }) => s.seatId === '1')?.heldByMe,
        false,
      );
      assert.equal(
        bobMap.body.seats.find((s: { seatId: string }) => s.seatId === '1')?.state,
        'HELD',
      );

      // Admin or stale cookie on public seat map degrades safely to guest (200, heldByMe: false)
      const adminMap = await call('GET', '/api/v1/showtimes/1/seat-map', {
        cookie: adminUser.cookie,
        origin: null,
      });
      assert.equal(adminMap.status, 200);
      assert.equal(
        adminMap.body.seats.find((s: { seatId: string }) => s.seatId === '1')?.heldByMe,
        false,
      );

      const staleCookieMap = await call('GET', '/api/showtimes/1/seats', {
        cookie: 'cinehub_session=invalid.token.value',
        origin: null,
      });
      assert.equal(staleCookieMap.status, 200);
      assert.equal(
        staleCookieMap.body.seats.find((s: { seatId: string }) => s.seatId === '1')?.heldByMe,
        false,
      );
    });

    test('POST /api/v1/showtimes/:showtimeId/holds creates 10-minute hold, supports replay & conflict envelope', async () => {
      const key = randomUUID();
      const res = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: alice.cookie,
        csrf: alice.csrf,
        body: { seatIds: ['7', '8'] }, // VIP (120k) + COUPLE (200k) = 320k
        extraHeaders: { 'Idempotency-Key': key },
      });
      assert.equal(res.status, 201);
      assert.equal(res.headers.get('Idempotent-Replay'), 'false');
      assert.ok(res.body.holdId);
      assert.equal(res.body.totalAmount, '320000');
      assert.ok(res.body.remainingSeconds >= 598 && res.body.remainingSeconds <= 600);
      assert.ok(res.body.expiresAt);
      assert.ok(res.body.serverTime);

      // Replay with identical key returns fresh serverTime and identical holdId
      await delay(20);
      const replayRes = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: alice.cookie,
        csrf: alice.csrf,
        body: { seatIds: ['7', '8'] },
        extraHeaders: { 'Idempotency-Key': key },
      });
      assert.equal(replayRes.status, 201);
      assert.equal(replayRes.headers.get('Idempotent-Replay'), 'true');
      assert.equal(replayRes.body.holdId, res.body.holdId);
      assert.equal(replayRes.body.expiresAt, res.body.expiresAt);
      assert.ok(Date.parse(replayRes.body.serverTime) > Date.parse(res.body.serverTime));

      // Conflict when Bob attempts to hold seat 8
      const conflictRes = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: bob.cookie,
        csrf: bob.csrf,
        body: { seatIds: ['8'] },
      });
      assert.equal(conflictRes.status, 409);
      assert.equal(conflictRes.body.error.code, 'SEAT_CONFLICT');
      assert.deepEqual(conflictRes.body.error.unavailableSeatIds, ['8']);
    });

    test('GET /api/v1/holds/:holdId queries real-time status & hides other customers holds', async () => {
      const createRes = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: alice.cookie,
        csrf: alice.csrf,
        body: { seatIds: ['3'] },
      });
      assert.equal(createRes.status, 201);

      const getRes = await call('GET', `/api/v1/holds/${createRes.body.holdId}`, {
        cookie: alice.cookie,
        origin: null,
      });
      assert.equal(getRes.status, 200);
      assert.equal(getRes.body.holdId, createRes.body.holdId);
      assert.equal(getRes.body.status, 'ACTIVE');
      assert.ok(getRes.body.remainingSeconds <= 600 && getRes.body.remainingSeconds >= 598);

      // Bob cannot inspect Alice's hold -> 404 HOLD_NOT_FOUND
      const bobQuery = await call('GET', `/api/v1/holds/${createRes.body.holdId}`, {
        cookie: bob.cookie,
        origin: null,
      });
      assert.equal(bobQuery.status, 404);
      assert.equal(bobQuery.body.error.code, 'HOLD_NOT_FOUND');
    });

    test('DELETE /api/v1/holds/:holdId & POST /release restore availability immediately', async () => {
      const createRes = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: alice.cookie,
        csrf: alice.csrf,
        body: { seatIds: ['4', '5'] },
      });
      assert.equal(createRes.status, 201);

      const deleteRes = await call('DELETE', `/api/v1/holds/${createRes.body.holdId}`, {
        cookie: alice.cookie,
        csrf: alice.csrf,
      });
      assert.equal(deleteRes.status, 200);
      assert.equal(deleteRes.body.holdId, createRes.body.holdId);
      assert.deepEqual([...deleteRes.body.releasedSeatIds].sort(), ['4', '5']);
      assert.equal(deleteRes.body.status, 'RELEASED');
      assert.ok(deleteRes.body.serverTime);

      // Bob can immediately hold seat 4 (also verifying /api alias)
      const bobRes = await call('POST', '/api/showtimes/1/holds', {
        cookie: bob.cookie,
        csrf: bob.csrf,
        body: { seatIds: ['4'] },
      });
      assert.equal(bobRes.status, 201);

      // Bob releases via POST /api/v1/holds/:holdId/release alias
      const releaseAliasRes = await call('POST', `/api/v1/holds/${bobRes.body.holdId}/release`, {
        cookie: bob.cookie,
        csrf: bob.csrf,
      });
      assert.equal(releaseAliasRes.status, 200);
      assert.deepEqual(releaseAliasRes.body.releasedSeatIds, ['4']);
      assert.equal(releaseAliasRes.body.status, 'RELEASED');
    });

    test('Accounts logout handoff: POST /api/v1/auth/logout atomically releases active holds of that session', async () => {
      const holdRes = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: alice.cookie,
        csrf: alice.csrf,
        body: { seatIds: ['1', '2'] },
      });
      assert.equal(holdRes.status, 201);

      // Alice logs out via Accounts endpoint
      const logoutRes = await call('POST', '/api/v1/auth/logout', {
        cookie: alice.cookie,
        csrf: alice.csrf,
      });
      assert.equal(logoutRes.status, 204);

      // Hold is marked RELEASED in DB
      const holdRow = (
        await pool.query<{ status: string }>('SELECT status FROM holds WHERE id=$1', [
          holdRes.body.holdId,
        ])
      ).rows[0];
      assert.equal(holdRow.status, 'RELEASED');

      // Alice's revoked cookie can no longer query holds
      const revokedRes = await call('GET', `/api/v1/holds/${holdRes.body.holdId}`, {
        cookie: alice.cookie,
        origin: null,
      });
      assert.equal(revokedRes.status, 401);
      assert.equal(revokedRes.body.error.code, 'SESSION_INVALID');

      // Bob can immediately hold seats 1 & 2
      const bobRes = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: bob.cookie,
        csrf: bob.csrf,
        body: { seatIds: ['1', '2'] },
      });
      assert.equal(bobRes.status, 201);
    });

    test('Internal service contract for Payment (SCRUM-89): validateAndLockForCheckout & convertHoldToBooking', async () => {
      const holdRes = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: alice.cookie,
        csrf: alice.csrf,
        body: { seatIds: ['1', '2'] },
      });
      assert.equal(holdRes.status, 201);
      const holdId = String(holdRes.body.holdId);

      // Checkout transaction
      const tx = await pool.connect();
      await tx.query('BEGIN');
      try {
        const checkoutDetails = await service.validateAndLockForCheckout(holdId, tx, alice.userId);
        assert.equal(checkoutDetails.holdId, holdId);
        assert.equal(checkoutDetails.totalAmount, '180000');
        assert.equal(checkoutDetails.items.length, 2);
        assert.ok(checkoutDetails.remainingSeconds > 0);

        await tx.query('INSERT INTO bookings(id, showtime_id) VALUES(999, 1)');
        await service.convertHoldToBooking(holdId, '999', tx);

        await tx.query('COMMIT');
      } catch (e) {
        await tx.query('ROLLBACK');
        throw e;
      } finally {
        tx.release();
      }

      // Verify hold is CONVERTED and inventory is SOLD
      const holdRow = (
        await pool.query('SELECT status, closed_at FROM holds WHERE id=$1', [holdId])
      ).rows[0];
      assert.equal(holdRow.status, 'CONVERTED');
      assert.ok(holdRow.closed_at);

      const invRows = (
        await pool.query(
          'SELECT state, booking_id, hold_id FROM showtime_seat_inventory WHERE showtime_id=1 AND seat_id=ANY($1::bigint[])',
          [['1', '2']],
        )
      ).rows;
      assert.equal(invRows.length, 2);
      assert.ok(
        invRows.every((r) => r.state === 'SOLD' && r.booking_id === '999' && r.hold_id === null),
      );

      // Verify validateAndLockForCheckout rejects already-converted hold
      const tx2 = await pool.connect();
      await tx2.query('BEGIN');
      try {
        await assert.rejects(
          () => service.validateAndLockForCheckout(holdId, tx2, alice.userId),
          (err: unknown) => err instanceof SeatHoldError && err.code === 'HOLD_EXPIRED',
        );
      } finally {
        await tx2.query('ROLLBACK');
        tx2.release();
      }

      // Verify convertHoldToBooking defensive check throws SEAT_CONVERSION_FAILED when inventory mismatches
      const hold2Res = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: bob.cookie,
        csrf: bob.csrf,
        body: { seatIds: ['6'] },
      });
      assert.equal(hold2Res.status, 201);
      const hold2Id = String(hold2Res.body.holdId);
      // Corrupt inventory row directly to simulate unexpected state drift
      await pool.query(
        "UPDATE showtime_seat_inventory SET state='AVAILABLE', hold_id=NULL, expires_at=NULL WHERE showtime_id=1 AND seat_id=6",
      );
      const tx3 = await pool.connect();
      await tx3.query('BEGIN');
      try {
        await tx3.query('INSERT INTO bookings(id, showtime_id) VALUES(1000, 1)');
        await assert.rejects(
          () => service.convertHoldToBooking(hold2Id, '1000', tx3),
          (err: unknown) => err instanceof SeatHoldError && err.code === 'SEAT_CONVERSION_FAILED',
        );
      } finally {
        await tx3.query('ROLLBACK');
        tx3.release();
      }
    });

    test('Regression #1: DELETE /api/v1/holds/:holdId on CONVERTED hold returns 409 HOLD_NOT_ACTIVE and replays idempotently', async () => {
      const holdRes = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: alice.cookie,
        csrf: alice.csrf,
        body: { seatIds: ['1', '2'] },
      });
      assert.equal(holdRes.status, 201);
      const holdId = String(holdRes.body.holdId);

      // Convert hold to permanent booking
      const tx = await pool.connect();
      await tx.query('BEGIN');
      try {
        await service.validateAndLockForCheckout(holdId, tx, alice.userId);
        await tx.query('INSERT INTO bookings(id, showtime_id) VALUES(501, 1)');
        await service.convertHoldToBooking(holdId, '501', tx);
        await tx.query('COMMIT');
      } finally {
        tx.release();
      }

      const key = randomUUID();
      const firstDel = await call('DELETE', `/api/v1/holds/${holdId}`, {
        cookie: alice.cookie,
        csrf: alice.csrf,
        extraHeaders: { 'Idempotency-Key': key },
      });
      assert.equal(firstDel.status, 409);
      assert.equal(firstDel.body.error.code, 'HOLD_NOT_ACTIVE');
      assert.equal(firstDel.headers.get('Idempotent-Replay'), 'false');

      // Replay with same key preserves 409 HOLD_NOT_ACTIVE
      const replayDel = await call('DELETE', `/api/v1/holds/${holdId}`, {
        cookie: alice.cookie,
        csrf: alice.csrf,
        extraHeaders: { 'Idempotency-Key': key },
      });
      assert.equal(replayDel.status, 409);
      assert.equal(replayDel.body.error.code, 'HOLD_NOT_ACTIVE');
      assert.equal(replayDel.headers.get('Idempotent-Replay'), 'true');

      // Verify DB retains CONVERTED hold and SOLD inventory
      const holdRow = (await pool.query('SELECT status FROM holds WHERE id=$1', [holdId])).rows[0];
      assert.equal(holdRow.status, 'CONVERTED');
      const invRows = (
        await pool.query(
          'SELECT state, booking_id FROM showtime_seat_inventory WHERE showtime_id=1 AND seat_id=ANY($1::bigint[])',
          [['1', '2']],
        )
      ).rows;
      assert.ok(invRows.every((r) => r.state === 'SOLD' && r.booking_id === '501'));
    });

    test('Regression #2: DELETE /api/v1/holds/:holdId on pre-worker expired hold returns 200 with status EXPIRED and frees seats', async () => {
      const holdRes = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: alice.cookie,
        csrf: alice.csrf,
        body: { seatIds: ['3'] },
      });
      assert.equal(holdRes.status, 201);
      const holdId = String(holdRes.body.holdId);

      // Force hold expiry in DB before background worker runs
      await pool.query(
        "UPDATE holds SET expires_at=clock_timestamp()-interval '5 seconds' WHERE id=$1",
        [holdId],
      );
      await pool.query(
        'UPDATE showtime_seat_inventory SET expires_at=(SELECT expires_at FROM holds WHERE id=$1) WHERE hold_id=$1',
        [holdId],
      );

      const delRes = await call('DELETE', `/api/v1/holds/${holdId}`, {
        cookie: alice.cookie,
        csrf: alice.csrf,
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.body.status, 'EXPIRED');
      assert.deepEqual(delRes.body.releasedSeatIds, ['3']);

      const holdRow = (await pool.query('SELECT status FROM holds WHERE id=$1', [holdId])).rows[0];
      assert.equal(holdRow.status, 'EXPIRED');
      const invRow = (
        await pool.query(
          'SELECT state, hold_id FROM showtime_seat_inventory WHERE showtime_id=1 AND seat_id=3',
        )
      ).rows[0];
      assert.equal(invRow.state, 'AVAILABLE');
      assert.equal(invRow.hold_id, null);
    });

    test('Regression #3: DELETE /api/v1/holds/:holdId on post-worker EXPIRED hold returns 200 with status EXPIRED and empty releasedSeatIds', async () => {
      const holdRes = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: alice.cookie,
        csrf: alice.csrf,
        body: { seatIds: ['4'] },
      });
      assert.equal(holdRes.status, 201);
      const holdId = String(holdRes.body.holdId);

      await pool.query(
        "UPDATE holds SET expires_at=clock_timestamp()-interval '5 seconds' WHERE id=$1",
        [holdId],
      );
      await pool.query(
        'UPDATE showtime_seat_inventory SET expires_at=(SELECT expires_at FROM holds WHERE id=$1) WHERE hold_id=$1',
        [holdId],
      );
      assert.equal(await service.expireHolds(), 1);

      const delRes = await call('DELETE', `/api/v1/holds/${holdId}`, {
        cookie: alice.cookie,
        csrf: alice.csrf,
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.body.status, 'EXPIRED');
      assert.deepEqual(delRes.body.releasedSeatIds, []);
    });

    test('Regression #4: validateAndLockForCheckout rejects CANCELLED showtime and INACTIVE room with 409 SHOWTIME_UNAVAILABLE', async () => {
      // Cancelled showtime
      const hold1Res = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: alice.cookie,
        csrf: alice.csrf,
        body: { seatIds: ['1'] },
      });
      assert.equal(hold1Res.status, 201);
      await pool.query("UPDATE showtimes SET status='CANCELLED' WHERE id=1");

      const tx1 = await pool.connect();
      await tx1.query('BEGIN');
      try {
        await assert.rejects(
          () => service.validateAndLockForCheckout(String(hold1Res.body.holdId), tx1, alice.userId),
          (err: unknown) =>
            err instanceof SeatHoldError &&
            err.status === 409 &&
            err.code === 'SHOWTIME_UNAVAILABLE',
        );
      } finally {
        await tx1.query('ROLLBACK');
        tx1.release();
      }

      // Inactive room (using showtime 2 in room 1)
      const hold2Res = await call('POST', '/api/v1/showtimes/2/holds', {
        cookie: bob.cookie,
        csrf: bob.csrf,
        body: { seatIds: ['2'] },
      });
      assert.equal(hold2Res.status, 201);
      await pool.query("UPDATE rooms SET status='INACTIVE' WHERE id=1");

      const tx2 = await pool.connect();
      await tx2.query('BEGIN');
      try {
        await assert.rejects(
          () => service.validateAndLockForCheckout(String(hold2Res.body.holdId), tx2, bob.userId),
          (err: unknown) =>
            err instanceof SeatHoldError &&
            err.status === 409 &&
            err.code === 'SHOWTIME_UNAVAILABLE',
        );
      } finally {
        await tx2.query('ROLLBACK');
        tx2.release();
      }
    });

    test('Regression #5: convertHoldToBooking standalone rejects expired hold (409 HOLD_EXPIRED) and CANCELLED showtime (409 SHOWTIME_UNAVAILABLE)', async () => {
      // Case A: Expired hold
      const hold1Res = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: alice.cookie,
        csrf: alice.csrf,
        body: { seatIds: ['5'] },
      });
      assert.equal(hold1Res.status, 201);
      const hold1Id = String(hold1Res.body.holdId);
      await pool.query(
        "UPDATE holds SET expires_at=clock_timestamp()-interval '2 seconds' WHERE id=$1",
        [hold1Id],
      );

      const tx1 = await pool.connect();
      await tx1.query('BEGIN');
      try {
        await tx1.query('INSERT INTO bookings(id, showtime_id) VALUES(601, 1)');
        await assert.rejects(
          () => service.convertHoldToBooking(hold1Id, '601', tx1),
          (err: unknown) =>
            err instanceof SeatHoldError && err.status === 409 && err.code === 'HOLD_EXPIRED',
        );
      } finally {
        await tx1.query('ROLLBACK');
        tx1.release();
      }

      // Case B: Cancelled showtime
      const hold2Res = await call('POST', '/api/v1/showtimes/2/holds', {
        cookie: bob.cookie,
        csrf: bob.csrf,
        body: { seatIds: ['6'] },
      });
      assert.equal(hold2Res.status, 201);
      const hold2Id = String(hold2Res.body.holdId);
      await pool.query("UPDATE showtimes SET status='CANCELLED' WHERE id=2");

      const tx2 = await pool.connect();
      await tx2.query('BEGIN');
      try {
        await tx2.query('INSERT INTO bookings(id, showtime_id) VALUES(602, 2)');
        await assert.rejects(
          () => service.convertHoldToBooking(hold2Id, '602', tx2),
          (err: unknown) =>
            err instanceof SeatHoldError &&
            err.status === 409 &&
            err.code === 'SHOWTIME_UNAVAILABLE',
        );
      } finally {
        await tx2.query('ROLLBACK');
        tx2.release();
      }
    });

    test('Regression #6: security matrix on DELETE & POST /release, pre-worker GET /holds/:id expired, and Malformed JSON', async () => {
      const holdRes = await call('POST', '/api/v1/showtimes/1/holds', {
        cookie: alice.cookie,
        csrf: alice.csrf,
        body: { seatIds: ['9'] },
      });
      assert.equal(holdRes.status, 201);
      const holdId = String(holdRes.body.holdId);

      // Security matrix for DELETE /api/v1/holds/:id and POST /api/v1/holds/:id/release
      for (const [method, path] of [
        ['DELETE', `/api/v1/holds/${holdId}`],
        ['POST', `/api/v1/holds/${holdId}/release`],
      ] as const) {
        const badOrigin = await call(method, path, {
          cookie: alice.cookie,
          csrf: alice.csrf,
          origin: 'https://evil.example',
        });
        assert.equal(badOrigin.status, 403);
        assert.equal(badOrigin.body.error.code, 'ORIGIN_NOT_ALLOWED');

        const missingCsrf = await call(method, path, { cookie: alice.cookie });
        assert.equal(missingCsrf.status, 403);
        assert.equal(missingCsrf.body.error.code, 'CSRF_INVALID');

        const adminAttempt = await call(method, path, {
          cookie: adminUser.cookie,
          csrf: adminUser.csrf,
        });
        assert.equal(adminAttempt.status, 403);
        assert.equal(adminAttempt.body.error.code, 'FORBIDDEN');

        const distAttempt = await call(method, path, {
          cookie: distributorUser.cookie,
          csrf: distributorUser.csrf,
        });
        assert.equal(distAttempt.status, 403);
        assert.equal(distAttempt.body.error.code, 'FORBIDDEN');
      }

      // GET /api/v1/holds/:id on pre-worker expired hold reports status: EXPIRED & remainingSeconds: 0
      await pool.query(
        "UPDATE holds SET expires_at=clock_timestamp()-interval '3 seconds' WHERE id=$1",
        [holdId],
      );
      const getExpired = await call('GET', `/api/v1/holds/${holdId}`, {
        cookie: alice.cookie,
        origin: null,
      });
      assert.equal(getExpired.status, 200);
      assert.equal(getExpired.body.status, 'EXPIRED');
      assert.equal(getExpired.body.remainingSeconds, 0);

      // Malformed JSON -> 400 MALFORMED_JSON
      const malformedRes = await fetch(`${baseUrl}/api/v1/showtimes/1/holds`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: ORIGIN,
          cookie: alice.cookie,
          'x-csrf-token': alice.csrf,
        },
        body: '{"seatIds": [',
      });
      assert.equal(malformedRes.status, 400);
      const malformedBody = await malformedRes.json();
      assert.equal(malformedBody.error.code, 'MALFORMED_JSON');
    });

    test('Regression #7: route scoping does not leak Cache-Control: no-store to non-seat-hold routes', async () => {
      const unknownRes = await call('GET', '/api/v1/unknown', { origin: null });
      assert.equal(unknownRes.status, 404);
      assert.equal(unknownRes.headers.get('cache-control'), null);

      // Seat-hold routes themselves still set Cache-Control: no-store
      const seatMapRes = await call('GET', '/api/v1/showtimes/1/seat-map', { origin: null });
      assert.equal(seatMapRes.status, 200);
      assert.equal(seatMapRes.headers.get('cache-control'), 'no-store');
    });
  },
);
