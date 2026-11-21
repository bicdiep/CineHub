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
