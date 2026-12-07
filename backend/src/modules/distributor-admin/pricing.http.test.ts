import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import { accountsErrorHandler } from '../accounts-permissions/accounts.routes.js';
import { AccountsError } from '../accounts-permissions/accounts.types.js';
import type { UserRole } from '../accounts-permissions/accounts.types.js';
import { PricingController } from './pricing.controller.js';
import { createPricingRouter, pricingErrorHandler } from './pricing.routes.js';
import type { PricingService } from './pricing.service.js';
import { PricingError } from './pricing.types.js';

function createStubAccounts() {
  return {
    authenticate: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
      const roleHeader = req.headers['x-test-role'];
      if (!roleHeader || typeof roleHeader !== 'string') {
        return next(new AccountsError(401, 'SESSION_INVALID'));
      }
      req.auth = {
        userId: '1',
        role: roleHeader as UserRole,
        jti: 'sess-admin-1',
        distributorStatus: null,
      };
      next();
    },
    requireRole:
      (...roles: UserRole[]) =>
      (req: express.Request, _res: express.Response, next: express.NextFunction) => {
        if (!req.auth) return next(new AccountsError(401, 'SESSION_INVALID'));
        if (!roles.includes(req.auth.role)) return next(new AccountsError(403, 'FORBIDDEN'));
        next();
      },
    requireCsrf: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        if (req.headers['x-csrf-token'] !== 'valid-csrf') {
          return next(new AccountsError(403, 'CSRF_INVALID'));
        }
      }
      next();
    },
  };
}

describe('SCRUM-136 (UC18): Pricing Admin HTTP Routes, RBAC, CSRF & Error Mapping Tests', () => {
  let baseUrl = '';
  let server: ReturnType<express.Express['listen']>;

  const stubService: Partial<PricingService> = {
    async getPricingOverview() {
      return {
        serverTime: '2026-11-29T10:00:00+07:00',
        ticketTypes: [
          {
            seatTypeId: '1',
            seatType: 'STANDARD',
            name: 'Standard Seat',
            description: 'Single seat',
            price: '90000',
            effectiveFrom: '2026-01-01T07:00:00+07:00',
            updatedAt: '2026-01-01T07:00:00+07:00',
            updatedByName: 'Hệ thống',
          },
          {
            seatTypeId: '2',
            seatType: 'VIP',
            name: 'VIP Seat',
            description: 'Premium single seat',
            price: '120000',
            effectiveFrom: '2026-01-01T07:00:00+07:00',
            updatedAt: '2026-01-01T07:00:00+07:00',
            updatedByName: 'Hệ thống',
          },
          {
            seatTypeId: '3',
            seatType: 'COUPLE',
            name: 'Couple Seat',
            description: 'Double-width seat',
            price: '200000',
            effectiveFrom: '2026-01-01T07:00:00+07:00',
            updatedAt: '2026-01-01T07:00:00+07:00',
            updatedByName: 'Hệ thống',
          },
        ],
        upcomingPrices: [],
      };
    },
    async listPriceHistory(rawQuery) {
      const q = (rawQuery ?? {}) as { page?: string; size?: string; seatType?: string };
      return {
        items: [
          {
            id: '10',
            seatTypeId: '2',
            seatType: 'VIP',
            name: 'VIP Seat',
            price: '120000',
            effectiveFrom: '2026-01-01T07:00:00+07:00',
            createdAt: '2026-01-01T07:00:00+07:00',
            createdByName: 'Admin CineHub',
            status: 'ACTIVE',
          },
        ],
        page: Number(q.page ?? 1),
        size: Number(q.size ?? 20),
        totalItems: 1,
      };
    },
    async updateSeatTypePrice(_actor, seatTypeRaw, rawBody) {
      const body = rawBody as { price?: unknown; effectiveFrom?: unknown };
      if (body.price === -1 || body.price === '') {
        throw new PricingError(400, 'INVALID_PRICE', 'Giá vé không hợp lệ.', ['price']);
      }
      if (body.effectiveFrom === '2026-12-01T00:00:00+07:00') {
        throw new PricingError(409, 'PRICE_EFFECTIVE_CONFLICT', 'Trùng thời điểm áp dụng.', [
          'effectiveFrom',
        ]);
      }
      return {
        seatTypeId: '2',
        seatType: String(seatTypeRaw).toUpperCase() as 'VIP',
        name: 'VIP Seat',
        description: 'Premium single seat',
        price: String(body.price),
        effectiveFrom: '2026-11-29T10:05:00+07:00',
        updatedAt: '2026-11-29T10:05:00+07:00',
        updatedByName: 'Admin CineHub',
      };
    },
    async updatePrices(_actor, rawBody) {
      const body = rawBody as { prices?: Array<{ seatType: string; price: number }> };
      return {
        serverTime: '2026-11-29T10:05:00+07:00',
        ticketTypes: [
          {
            seatTypeId: '1',
            seatType: 'STANDARD',
            name: 'Standard Seat',
            description: 'Single seat',
            price: String(body.prices?.[0]?.price ?? 85000),
            effectiveFrom: '2026-11-29T10:05:00+07:00',
            updatedAt: '2026-11-29T10:05:00+07:00',
            updatedByName: 'Admin CineHub',
          },
        ],
        upcomingPrices: [],
      };
    },
  };

  before(async () => {
    const app = express();
    app.use(express.json());
    const controller = new PricingController(stubService as PricingService);
    app.use('/api/v1', createPricingRouter(controller, createStubAccounts()));
    app.use(accountsErrorHandler);
    app.use(pricingErrorHandler);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  });

  test('rejects unauthenticated (401) and non-ADMIN roles (403) across pricing endpoints', async () => {
    assert.equal((await fetch(`${baseUrl}/admin/pricing`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/admin/pricing/history`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/admin/pricing/VIP`, { method: 'PUT' })).status, 401);

    assert.equal(
      (await fetch(`${baseUrl}/admin/pricing`, { headers: { 'x-test-role': 'CUSTOMER' } })).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/admin/pricing/history`, {
          headers: { 'x-test-role': 'DISTRIBUTOR' },
        })
      ).status,
      403,
    );
  });

  test('enforces CSRF on PUT mutations and sets Cache-Control: no-store on all responses', async () => {
    const overviewRes = await fetch(`${baseUrl}/admin/pricing`, {
      headers: { 'x-test-role': 'ADMIN' },
    });
    assert.equal(overviewRes.status, 200);
    assert.equal(overviewRes.headers.get('cache-control'), 'no-store');
    const overviewBody = (await overviewRes.json()) as { data: { ticketTypes: unknown[] } };
    assert.equal(overviewBody.data.ticketTypes.length, 3);

    const csrfSingle = await fetch(`${baseUrl}/admin/pricing/VIP`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'ADMIN' },
      body: JSON.stringify({ price: 130000 }),
    });
    assert.equal(csrfSingle.status, 403);
    assert.equal(
      ((await csrfSingle.json()) as { error: { code: string } }).error.code,
      'CSRF_INVALID',
    );

    const csrfBatch = await fetch(`${baseUrl}/admin/pricing`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'ADMIN' },
      body: JSON.stringify({ prices: [{ seatType: 'STANDARD', price: 85000 }] }),
    });
    assert.equal(csrfBatch.status, 403);
  });

  test('returns Page<T> on GET /admin/pricing/history and forwards 200, 400, 409 on PUT', async () => {
    const historyRes = await fetch(`${baseUrl}/admin/pricing/history?seatType=VIP&page=1&size=20`, {
      headers: { 'x-test-role': 'ADMIN' },
    });
    assert.equal(historyRes.status, 200);
    assert.equal(historyRes.headers.get('cache-control'), 'no-store');
    const historyBody = (await historyRes.json()) as {
      items: Array<{ seatType: string; status: string }>;
      page: number;
      size: number;
      totalItems: number;
    };
    assert.equal(historyBody.page, 1);
    assert.equal(historyBody.size, 20);
    assert.equal(historyBody.totalItems, 1);
    assert.equal(historyBody.items[0]!.status, 'ACTIVE');

    const okSingle = await fetch(`${baseUrl}/admin/pricing/VIP`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'ADMIN',
        'x-csrf-token': 'valid-csrf',
      },
      body: JSON.stringify({ price: 135000 }),
    });
    assert.equal(okSingle.status, 200);
    assert.equal(((await okSingle.json()) as { data: { price: string } }).data.price, '135000');

    const okBatch = await fetch(`${baseUrl}/admin/pricing`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'ADMIN',
        'x-csrf-token': 'valid-csrf',
      },
      body: JSON.stringify({ prices: [{ seatType: 'STANDARD', price: 85000 }] }),
    });
    assert.equal(okBatch.status, 200);

    const bad400 = await fetch(`${baseUrl}/admin/pricing/VIP`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'ADMIN',
        'x-csrf-token': 'valid-csrf',
      },
      body: JSON.stringify({ price: -1 }),
    });
    assert.equal(bad400.status, 400);
    assert.equal(
      ((await bad400.json()) as { error: { code: string } }).error.code,
      'INVALID_PRICE',
    );

    const conflict409 = await fetch(`${baseUrl}/admin/pricing/VIP`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'ADMIN',
        'x-csrf-token': 'valid-csrf',
      },
      body: JSON.stringify({ price: 140000, effectiveFrom: '2026-12-01T00:00:00+07:00' }),
    });
    assert.equal(conflict409.status, 409);
    assert.equal(
      ((await conflict409.json()) as { error: { code: string } }).error.code,
      'PRICE_EFFECTIVE_CONFLICT',
    );
  });
});
