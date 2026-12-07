import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import type { RequestHandler } from 'express';
import { summarizeSales } from '../booking-ticketing/booking-sales.read.js';
import type { SalesCriteria } from '../booking-ticketing/booking-sales.read.js';
import type { AuthContext } from '../accounts-permissions/accounts.types.js';
import { filmSubmissionErrorHandler } from './film-submission.routes.js';
import { createRevenueRouter } from './revenue.routes.js';

const ACCOUNTS: Record<string, AuthContext> = {
  active: { userId: '20', jti: 'j-20', role: 'DISTRIBUTOR', distributorStatus: 'ACTIVE' },
  pending: {
    userId: '21',
    jti: 'j-21',
    role: 'DISTRIBUTOR',
    distributorStatus: 'PENDING_APPROVAL',
  },
  customer: { userId: '23', jti: 'j-23', role: 'CUSTOMER', distributorStatus: null },
};

describe('UC14 GET /distributor/revenue', () => {
  const calls: [string, SalesCriteria][] = [];
  let server: Server;
  let base: string;

  const authenticate: RequestHandler = (req, res, next) => {
    const account = ACCOUNTS[String(req.headers['x-test-account'])];
    if (!account) {
      res.status(401).json({ error: { code: 'SESSION_INVALID' } });
      return;
    }
    req.auth = account;
    next();
  };

  before(async () => {
    const app = express();
    app.use(
      createRevenueRouter(
        {
          getOwnedRevenue: async (distributorId, criteria) => {
            calls.push([distributorId, criteria]);
            return summarizeSales([], criteria);
          },
        },
        {
          authenticate,
          requireRole:
            (...roles) =>
            (req, res, next) => {
              if (roles.includes(req.auth!.role)) next();
              else res.status(403).json({ error: { code: 'FORBIDDEN' } });
            },
        },
      ),
    );
    app.use(filmSubmissionErrorHandler);
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/distributor/revenue`;
  });

  after(() => server.close());

  const get = (account: string, query = '') =>
    fetch(base + query, { headers: { 'x-test-account': account } });

  test('only an Active distributor may read revenue', async () => {
    assert.equal((await get('nobody')).status, 401);
    assert.equal((await get('customer')).status, 403);
    const pending = await get('pending');
    assert.equal(pending.status, 403);
    assert.equal((await pending.json()).error.code, 'DISTRIBUTOR_NOT_ACTIVE');
    assert.equal(calls.length, 0);
  });

  test('uses the session account, not a distributor id from the query', async () => {
    const response = await get('active', '?from=2026-12-01&to=2026-12-07&distributorId=99');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { data } = await response.json();
    assert.deepEqual(data.totals, { tickets: 0, revenue: '0' });
    assert.equal(data.from, '2026-12-01');
    assert.equal(calls.at(-1)![0], '20');
  });

  test('start date after end date is refused (A2)', async () => {
    const response = await get('active', '?from=2026-12-08&to=2026-12-01');
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'INVALID_PERIOD');
  });
});
