import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { AccountsModule } from '../accounts-permissions/accounts.module.js';
import type { CheckoutService } from './checkout.service.js';
import { checkoutErrorHandler, createCheckoutRouter } from './checkout.routes.js';

/** Route wiring for GET /bookings/me (UC09 / F4.1) with stub guards and a fake service. */
describe('GET /bookings/me routing and guards', () => {
  let server: Server;
  let base = '';
  const seen: string[] = [];

  // Stub guards: x-test-user is the signed-in user, x-test-role is that user's role.
  const guards = {
    authenticate: (req: Request, res: Response, next: NextFunction) => {
      const userId = req.header('x-test-user');
      if (!userId) return void res.status(401).json({ error: { code: 'SESSION_INVALID' } });
      (req as unknown as { auth: unknown }).auth = { userId, jti: `jti-${userId}` };
      next();
    },
    requireRole: (role: string) => (req: Request, res: Response, next: NextFunction) => {
      if (req.header('x-test-role') !== role)
        return void res.status(403).json({ error: { code: 'FORBIDDEN' } });
      next();
    },
    requireCsrf: (_req: Request, _res: Response, next: NextFunction) => next(),
  } as unknown as Pick<AccountsModule, 'authenticate' | 'requireRole' | 'requireCsrf'>;

  const service = {
    myBookings: async (ctx: { userId: string }) => {
      seen.push(`list:${ctx.userId}`);
      return [{ bookingId: `b-of-${ctx.userId}` }];
    },
    booking: async (_ctx: unknown, id: string) => {
      seen.push(`detail:${id}`);
      return { bookingId: id };
    },
  } as unknown as CheckoutService;

  before(async () => {
    const app = express();
    app.use('/api/v1', createCheckoutRouter(service, guards));
    app.use(checkoutErrorHandler);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });

  after(() => new Promise((resolve) => server.close(resolve)));

  const get = (path: string, headers: Record<string, string> = {}) =>
    fetch(base + path, { headers });

  test('requires a session', async () => {
    assert.equal((await get('/bookings/me')).status, 401);
  });

  test('is customer-only', async () => {
    for (const role of ['ADMIN', 'DISTRIBUTOR'])
      assert.equal(
        (await get('/bookings/me', { 'x-test-user': '9', 'x-test-role': role })).status,
        403,
      );
  });

  test('is not captured by /bookings/:bookingId and is never cached', async () => {
    seen.length = 0;
    const res = await get('/bookings/me', { 'x-test-user': '1', 'x-test-role': 'CUSTOMER' });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(seen, ['list:1']);
  });

  test("lists only the session's own bookings, whatever the client asks for", async () => {
    const as = (userId: string) => ({ 'x-test-user': userId, 'x-test-role': 'CUSTOMER' });
    const one = await (await get('/bookings/me?userId=2', as('1'))).json();
    const two = await (await get('/bookings/me', { ...as('2'), 'x-user-id': '1' })).json();
    assert.deepEqual(one, { bookings: [{ bookingId: 'b-of-1' }] });
    assert.deepEqual(two, { bookings: [{ bookingId: 'b-of-2' }] });
  });

  test('/bookings/:bookingId still reaches the detail handler', async () => {
    seen.length = 0;
    await get('/bookings/42', { 'x-test-user': '1', 'x-test-role': 'CUSTOMER' });
    assert.deepEqual(seen, ['detail:42']);
  });
});

/** Route wiring for POST /bookings/:bookingId/cancel (UC10) with stub guards and a fake service. */
describe('POST /bookings/:bookingId/cancel routing and guards (UC10)', () => {
  let server: Server;
  let base = '';
  const seen: { userId: string; bookingId: string; body: unknown }[] = [];
  let outcome: { status: number; data: unknown } = { status: 200, data: { status: 'CANCELLED' } };

  const guards = {
    authenticate: (req: Request, res: Response, next: NextFunction) => {
      const userId = req.header('x-test-user');
      if (!userId) return void res.status(401).json({ error: { code: 'SESSION_INVALID' } });
      (req as unknown as { auth: unknown }).auth = { userId, jti: `jti-${userId}` };
      next();
    },
    requireRole: (role: string) => (req: Request, res: Response, next: NextFunction) => {
      if (req.header('x-test-role') !== role)
        return void res.status(403).json({ error: { code: 'FORBIDDEN' } });
      next();
    },
    // A state-changing route needs the CSRF token: the stub checks a header.
    requireCsrf: (req: Request, res: Response, next: NextFunction) => {
      if (req.header('x-test-csrf') !== 'ok')
        return void res.status(403).json({ error: { code: 'CSRF_INVALID' } });
      next();
    },
  } as unknown as Pick<AccountsModule, 'authenticate' | 'requireRole' | 'requireCsrf'>;

  const service = {
    cancelBooking: async (ctx: { userId: string }, bookingId: string, body: unknown) => {
      seen.push({ userId: ctx.userId, bookingId, body });
      return { ...outcome, serverTime: '2026-12-09T18:00:00.000Z', replayed: false };
    },
  } as unknown as CheckoutService;

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/v1', createCheckoutRouter(service, guards));
    app.use(checkoutErrorHandler);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });

  after(() => new Promise((resolve) => server.close(resolve)));

  const customer = { 'x-test-user': '1', 'x-test-role': 'CUSTOMER', 'x-test-csrf': 'ok' };
  const post = (path: string, headers: Record<string, string> = {}, body: unknown = {}) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  test('needs a session, the Customer role and the CSRF token', async () => {
    seen.length = 0;
    assert.equal((await post('/bookings/42/cancel')).status, 401);
    for (const role of ['ADMIN', 'DISTRIBUTOR'])
      assert.equal(
        (await post('/bookings/42/cancel', { ...customer, 'x-test-role': role })).status,
        403,
      );
    const noCsrf = await post('/bookings/42/cancel', { ...customer, 'x-test-csrf': 'no' });
    assert.equal(noCsrf.status, 403);
    assert.equal(((await noCsrf.json()) as { error: { code: string } }).error.code, 'CSRF_INVALID');
    assert.deepEqual(seen, []);
  });

  test('passes the booking of the URL, the user of the session and the body to the service', async () => {
    seen.length = 0;
    outcome = { status: 200, data: { bookingId: '42', status: 'CANCELLED' } };
    const res = await post('/bookings/42/cancel', customer, { idempotencyKey: 'k', userId: '2' });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(), {
      bookingId: '42',
      status: 'CANCELLED',
      serverTime: '2026-12-09T18:00:00.000Z',
      replayed: false,
    });
    assert.deepEqual(seen, [
      { userId: '1', bookingId: '42', body: { idempotencyKey: 'k', userId: '2' } },
    ]);
  });

  test('a refused cancellation uses the error envelope with its code', async () => {
    for (const [status, code] of [
      [409, 'CANCELLATION_WINDOW_CLOSED'],
      [409, 'BOOKING_ALREADY_CANCELLED'],
      [409, 'SHOWTIME_PASSED'],
      [404, 'BOOKING_NOT_FOUND'],
    ] as const) {
      outcome = { status, data: { code } };
      const res = await post('/bookings/42/cancel', customer, { idempotencyKey: 'k' });
      assert.equal(res.status, status);
      assert.deepEqual(await res.json(), { error: { code } });
    }
  });

  test('only POST cancels: a GET of the same path is not served', async () => {
    const res = await fetch(`${base}/bookings/42/cancel`, { headers: customer });
    assert.equal(res.status, 404);
  });
});
