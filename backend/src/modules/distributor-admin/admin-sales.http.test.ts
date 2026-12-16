import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import type { RequestHandler } from 'express';
import type { AuthContext } from '../accounts-permissions/accounts.types.js';
import { summarizeCinemaSales } from '../booking-ticketing/booking-sales.read.js';
import type {
  AdminTicketDetail,
  AdminTicketItem,
  AdminTicketsCriteria,
  CinemaSalesCriteria,
} from '../booking-ticketing/booking-sales.read.js';
import { adminSalesErrorHandler, createAdminSalesRouter } from './admin-sales.routes.js';
import { currentMonth } from './revenue.types.js';

const ACCOUNTS: Record<string, AuthContext> = {
  admin: { userId: '1', jti: 'j-1', role: 'ADMIN', distributorStatus: null },
  distributor: { userId: '20', jti: 'j-20', role: 'DISTRIBUTOR', distributorStatus: 'ACTIVE' },
  customer: { userId: '23', jti: 'j-23', role: 'CUSTOMER', distributorStatus: null },
};

const SAMPLE_ITEM: AdminTicketItem = {
  ticketId: '101',
  bookingId: '55',
  bookingCode: 'CH-BKG-001',
  customerName: 'Nguyễn Văn A',
  movieId: '1',
  movieTitle: 'Phim A',
  showtimeId: '10',
  startTime: '2026-12-10T10:00:00.000Z',
  roomId: '1',
  roomName: 'R1',
  screenType: '2D',
  seatLabel: 'A1',
  seatType: 'STANDARD',
  unitPrice: '85000',
  qrCode: 'CH1-abc123',
  status: 'VALID',
  paidAt: '2026-12-09T09:00:00.000Z',
  cancelledAt: null,
};

const SAMPLE_DETAIL: AdminTicketDetail = {
  ...SAMPLE_ITEM,
  customerEmail: 'a@example.test',
  customerPhone: '0901234567',
  bookingTotalAmount: '85000',
  bookingStatus: 'VALID',
  ticketStatus: 'VALID',
  endTime: '2026-12-10T12:00:00.000Z',
  paymentMethod: 'SIMULATED',
  paymentStatus: 'SUCCESS',
  refund: null,
};

describe('UC21 & UC25 Admin Sales and Tickets HTTP routes', () => {
  const salesCalls: CinemaSalesCriteria[] = [];
  const ticketCalls: AdminTicketsCriteria[] = [];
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
      createAdminSalesRouter(
        {
          getCinemaSales: async (criteria) => {
            salesCalls.push(criteria);
            return summarizeCinemaSales([], criteria);
          },
          listAdminTickets: async (criteria) => {
            ticketCalls.push(criteria);
            return {
              items: [SAMPLE_ITEM],
              page: criteria.page,
              size: criteria.size,
              totalItems: 1,
              counts: { VALID: 1, CANCELLED: 0 },
              options: { movies: [], rooms: [] },
            };
          },
          getAdminTicketById: async (ticketId) => (ticketId === '101' ? SAMPLE_DETAIL : undefined),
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
    app.use(adminSalesErrorHandler);
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(() => server.close());

  const req = (path: string, account = 'admin', method = 'GET') =>
    fetch(base + path, { method, headers: { 'x-test-account': account } });

  test('only ADMIN may access UC21 reports and UC25 tickets', async () => {
    for (const path of ['/admin/reports/sales', '/admin/tickets', '/admin/tickets/101']) {
      assert.equal((await req(path, 'nobody')).status, 401);
      assert.equal((await req(path, 'customer')).status, 403);
      assert.equal((await req(path, 'distributor')).status, 403);
    }
    assert.equal(salesCalls.length, 0);
    assert.equal(ticketCalls.length, 0);
  });

  test('UC21 GET /admin/reports/sales returns no-store summary and rejects inverted period', async () => {
    const ok = await req('/admin/reports/sales?from=2026-12-01&to=2026-12-07&roomId=3');
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('cache-control'), 'no-store');
    assert.equal(salesCalls.at(-1)?.roomId, '3');

    const bad = await req('/admin/reports/sales?from=2026-12-08&to=2026-12-01');
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error.code, 'INVALID_PERIOD');

    const missingCustom = await req('/admin/reports/sales?period=CUSTOM');
    assert.equal(missingCustom.status, 400);
    assert.equal((await missingCustom.json()).error.code, 'VALIDATION_ERROR');

    const dayRes = await req('/admin/reports/sales?period=DAY');
    assert.equal(dayRes.status, 200);
    const dayBody = (await dayRes.json()) as { data: { from: string; to: string } };
    assert.equal(dayBody.data.from, dayBody.data.to);
  });

  test('UC25 GET /admin/tickets returns 20/page list and detail, never cancellation', async () => {
    const list = await req(
      '/admin/tickets?keyword=CH-BKG&status=VALID&page=2&movieId=4&roomId=2&distributorId=5&ticketType=VIP',
    );
    assert.equal(list.status, 200);
    assert.equal(list.headers.get('cache-control'), 'no-store');
    const listBody = (await list.json()) as { data: { items: Record<string, unknown>[] } };
    assert.equal('customerEmail' in listBody.data.items[0]!, false);
    assert.deepEqual(ticketCalls.at(-1), {
      keyword: 'CH-BKG',
      status: 'VALID',
      movieId: '4',
      roomId: '2',
      showtimeId: null,
      distributorId: '5',
      ticketType: 'VIP',
      from: currentMonth(new Date()).from,
      to: currentMonth(new Date()).to,
      page: 2,
      size: 20,
    });

    const detail = await req('/admin/tickets/101');
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).data.bookingCode, 'CH-BKG-001');

    const missing = await req('/admin/tickets/999');
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error.code, 'TICKET_NOT_FOUND');

    const del = await req('/admin/tickets/101', 'admin', 'DELETE');
    assert.equal(del.status, 404);
  });
});
