import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { Pool } from 'pg';
import express from 'express';
import { AccountsError } from '../accounts-permissions/accounts.types.js';
import type { UserRole } from '../accounts-permissions/accounts.types.js';
import { accountsErrorHandler } from '../accounts-permissions/accounts.routes.js';
import { createDistributorNotificationsRouter } from './notifications.routes.js';

let base: string;
let server: ReturnType<express.Express['listen']>;
const calls: unknown[][] = [];
before(async () => {
  const app = express();
  const notices = [
    { id: '9007199254740995', user: '7', message: 'Thông báo riêng của A' },
    { id: '9007199254740994', user: '8', message: 'Thông báo riêng của B' },
    { id: '9007199254740993', user: '7', message: 'Thông báo cũ của A' },
  ];
  app.use(
    createDistributorNotificationsRouter(
      {
        async query(_sql: string, params: [string, number, number]) {
          calls.push(params);
          const [owner, size, offset] = params;
          const owned = notices.filter((item) => item.user === owner);
          return {
            rows: [
              {
                total: String(owned.length),
                items: owned.slice(offset, offset + size).map((item) => ({
                  ...item,
                  type: 'SHOWTIME_UPDATED',
                  created_at: new Date('2026-12-13T01:00:00Z'),
                  is_read: false,
                })),
              },
            ],
          };
        },
      } as unknown as Pool,
      {
        authenticate(req, _res, next) {
          const role = req.headers['x-test-role'];
          if (typeof role !== 'string') return next(new AccountsError(401, 'SESSION_INVALID'));
          req.auth = {
            userId: String(req.headers['x-test-user'] ?? '7'),
            role: role as UserRole,
            jti: 'test',
            distributorStatus: 'ACTIVE',
          };
          next();
        },
        requireRole:
          (...roles) =>
          (req, _res, next) => {
            if (!req.auth || !roles.includes(req.auth.role))
              return next(new AccountsError(403, 'FORBIDDEN'));
            next();
          },
        requireCsrf: (_req, _res, next) => next(),
      },
    ),
  );
  app.use(accountsErrorHandler);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/distributor/notifications`;
});
after(
  () =>
    new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
);
const headers = { 'x-test-role': 'DISTRIBUTOR' };

test('notifications require authentication and Distributor role before any query', async () => {
  const beforeCount = calls.length;
  assert.equal((await fetch(base)).status, 401);
  for (const role of ['CUSTOMER', 'ADMIN'])
    assert.equal((await fetch(base, { headers: { 'x-test-role': role } })).status, 403);
  assert.equal(calls.length, beforeCount);
});
test('owner-scoped SAD pages retain BIGINT precision, +07:00 and no-store', async () => {
  const first = await fetch(base + '?size=1', { headers });
  assert.equal(first.headers.get('cache-control'), 'no-store');
  const page = await first.json();
  assert.equal(page.items[0].id, '9007199254740995');
  assert.equal(page.page, 1);
  assert.equal(page.size, 1);
  assert.equal(page.totalItems, 2);
  assert.equal(page.items[0].createdAt, '2026-12-13T08:00:00.000+07:00');
  const second = await (await fetch(base + '?size=1&page=2', { headers })).json();
  assert.equal(second.items[0].id, '9007199254740993');
  assert.equal(second.totalItems, 2);
  assert.deepEqual(calls.at(-1), ['7', 1, 1]);
  const empty = await (await fetch(base + '?page=3&size=1', { headers })).json();
  assert.deepEqual(empty.items, []);
  assert.equal(empty.totalItems, 2);
  const ownerB = await (await fetch(base, { headers: { ...headers, 'x-test-user': '8' } })).json();
  assert.equal(ownerB.items.length, 1);
  assert.equal(ownerB.items[0].message, 'Thông báo riêng của B');
});
test('cannot inject an owner or invalid/legacy pagination through query parameters', async () => {
  const beforeCount = calls.length;
  for (const query of [
    'userId=8',
    'page=0',
    'page=abc',
    'page=1.5',
    'page=1000001',
    'size=0',
    'size=51',
    'page=1&page=2',
    'before=0',
    'before=9223372036854775808',
    'limit=0',
    'limit=51',
    'limit=1&limit=2',
    'before=1%20OR%201=1',
  ]) {
    assert.equal((await fetch(base + '?' + query, { headers })).status, 400, query);
  }
  assert.equal(calls.length, beforeCount);
});
