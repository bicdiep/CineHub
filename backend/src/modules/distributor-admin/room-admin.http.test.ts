import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import { accountsErrorHandler } from '../accounts-permissions/accounts.routes.js';
import { AccountsError } from '../accounts-permissions/accounts.types.js';
import type { UserRole } from '../accounts-permissions/accounts.types.js';
import { createRoomAdminRouter, roomAdminErrorHandler } from './room-admin.routes.js';
import type { RoomAdminService } from './room-admin.service.js';
import { RoomAdminError } from './room-admin.types.js';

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
        jti: 'sess-1',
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

describe('SCRUM-122 (UC17): Room Admin HTTP Routes & RBAC/CSRF Guard Tests', () => {
  let baseUrl = '';
  let server: ReturnType<express.Express['listen']>;

  const stubService: Partial<RoomAdminService> = {
    async listRooms() {
      return {
        rooms: [
          {
            id: '1',
            name: 'Phòng IMAX 01',
            screenType: 'IMAX',
            status: 'ACTIVE',
            gridRows: 3,
            gridCols: 6,
            layoutId: '10',
            layoutVersion: 1,
            totalSeats: 15,
            blockedSeats: 0,
            seatTypeCounts: { STANDARD: 6, VIP: 6, COUPLE: 3 },
            upcomingShowtimeCount: 1,
            upcomingSoldSeatCount: 0,
            upcomingHeldSeatCount: 0,
          },
        ],
        counts: { all: 1, active: 1, inactive: 0 },
        seatTypes: [],
      };
    },
    async createRoom(_actor, body) {
      const payload = body as { name?: string };
      if (payload.name === 'Duplicate') {
        throw new RoomAdminError(409, 'ROOM_NAME_EXISTS', 'Tên phòng chiếu đã tồn tại.', ['name']);
      }
      return {
        id: '2',
        name: payload.name ?? 'Phòng 2',
        screenType: '2D',
        status: 'ACTIVE',
        gridRows: 2,
        gridCols: 4,
        layoutId: '11',
        layoutVersion: 1,
        totalSeats: 4,
        blockedSeats: 0,
        seatTypeCounts: { STANDARD: 4, VIP: 0, COUPLE: 0 },
        upcomingShowtimeCount: 0,
        upcomingSoldSeatCount: 0,
        upcomingHeldSeatCount: 0,
        seats: [],
        upcomingShowtimes: [],
        protectedSeats: [],
        layoutHistory: [],
        seatTypes: [],
      };
    },
    async getRoomDetail(roomId) {
      return {
        id: String(roomId),
        name: 'Phòng IMAX 01',
        screenType: 'IMAX',
        status: 'ACTIVE',
        gridRows: 3,
        gridCols: 6,
        layoutId: '10',
        layoutVersion: 1,
        totalSeats: 15,
        blockedSeats: 0,
        seatTypeCounts: { STANDARD: 6, VIP: 6, COUPLE: 3 },
        upcomingShowtimeCount: 0,
        upcomingSoldSeatCount: 0,
        upcomingHeldSeatCount: 0,
        seats: [],
        upcomingShowtimes: [],
        protectedSeats: [],
        layoutHistory: [],
        seatTypes: [],
      };
    },
    async updateRoom(_actor, roomId, body) {
      const payload = body as { name?: string };
      return {
        id: String(roomId),
        name: payload.name ?? 'Phòng Đã Sửa',
        screenType: '3D',
        status: 'ACTIVE',
        gridRows: 3,
        gridCols: 6,
        layoutId: '12',
        layoutVersion: 2,
        totalSeats: 15,
        blockedSeats: 0,
        seatTypeCounts: { STANDARD: 6, VIP: 6, COUPLE: 3 },
        upcomingShowtimeCount: 0,
        upcomingSoldSeatCount: 0,
        upcomingHeldSeatCount: 0,
        seats: [],
        upcomingShowtimes: [],
        protectedSeats: [],
        layoutHistory: [],
        seatTypes: [],
        layoutRevisionCreated: true,
        preservedShowtimeCount: 0,
      };
    },
    async activateRoom(_actor, roomId) {
      return {
        id: String(roomId),
        name: 'Phòng 1',
        screenType: '2D',
        status: 'ACTIVE',
        gridRows: 3,
        gridCols: 6,
        layoutId: '10',
        layoutVersion: 1,
        totalSeats: 15,
        blockedSeats: 0,
        seatTypeCounts: { STANDARD: 6, VIP: 6, COUPLE: 3 },
        upcomingShowtimeCount: 0,
        upcomingSoldSeatCount: 0,
        upcomingHeldSeatCount: 0,
      };
    },
    async deactivateRoom(_actor, roomId) {
      if (roomId === '99') {
        throw new RoomAdminError(
          409,
          'ROOM_HAS_UPCOMING_SHOWTIMES',
          'Phòng có lịch chiếu sắp tới.',
          ['status'],
          {
            affectedShowtimes: [
              {
                id: '501',
                movieId: '7',
                movieTitle: 'Dune',
                startTime: '2026-12-01T19:00:00.000+07:00',
                localDate: '2026-12-01',
                localTime: '19:00',
                layoutId: '10',
                soldCount: 2,
                heldCount: 0,
                protectedSeatLabels: ['A1', 'A2'],
              },
            ],
          },
        );
      }
      return {
        id: String(roomId),
        name: 'Phòng 1',
        screenType: '2D',
        status: 'INACTIVE',
        gridRows: 3,
        gridCols: 6,
        layoutId: '10',
        layoutVersion: 1,
        totalSeats: 15,
        blockedSeats: 0,
        seatTypeCounts: { STANDARD: 6, VIP: 6, COUPLE: 3 },
        upcomingShowtimeCount: 0,
        upcomingSoldSeatCount: 0,
        upcomingHeldSeatCount: 0,
      };
    },
  };

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use(
      '/api/v1',
      createRoomAdminRouter(stubService as RoomAdminService, createStubAccounts()),
    );
    app.use(accountsErrorHandler);
    app.use(roomAdminErrorHandler);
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

  test('rejects unauthenticated (401) and non-ADMIN roles (403)', async () => {
    const res401 = await fetch(`${baseUrl}/admin/rooms`);
    assert.equal(res401.status, 401);

    const res403 = await fetch(`${baseUrl}/admin/rooms`, {
      headers: { 'x-test-role': 'CUSTOMER' },
    });
    assert.equal(res403.status, 403);

    const resDist403 = await fetch(`${baseUrl}/admin/rooms`, {
      headers: { 'x-test-role': 'DISTRIBUTOR' },
    });
    assert.equal(resDist403.status, 403);
  });

  test('enforces CSRF token on POST/PUT/PATCH mutations and sets Cache-Control: no-store', async () => {
    const getRes = await fetch(`${baseUrl}/admin/rooms`, {
      headers: { 'x-test-role': 'ADMIN' },
    });
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get('cache-control'), 'no-store');

    const csrfFail = await fetch(`${baseUrl}/admin/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'ADMIN' },
      body: JSON.stringify({ name: 'R2' }),
    });
    assert.equal(csrfFail.status, 403);
    const csrfBody = (await csrfFail.json()) as { error: { code: string } };
    assert.equal(csrfBody.error.code, 'CSRF_INVALID');
  });

  test('returns 201 on create and forwards 409 ROOM_HAS_UPCOMING_SHOWTIMES with affectedShowtimes', async () => {
    const created = await fetch(`${baseUrl}/admin/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'ADMIN',
        'x-csrf-token': 'valid-csrf',
      },
      body: JSON.stringify({ name: 'Phòng Chiếu Mới' }),
    });
    assert.equal(created.status, 201);

    const conflict = await fetch(`${baseUrl}/admin/rooms/99/deactivate`, {
      method: 'PATCH',
      headers: {
        'x-test-role': 'ADMIN',
        'x-csrf-token': 'valid-csrf',
      },
    });
    assert.equal(conflict.status, 409);
    const payload = (await conflict.json()) as {
      error: { code: string; affectedShowtimes: Array<{ id: string; movieTitle: string }> };
    };
    assert.equal(payload.error.code, 'ROOM_HAS_UPCOMING_SHOWTIMES');
    assert.equal(payload.error.affectedShowtimes.length, 1);
    assert.equal(payload.error.affectedShowtimes[0]!.movieTitle, 'Dune');
  });

  test('supports GET /:id, PUT /:id, PATCH /:id/activate and intentionally exposes no DELETE route', async () => {
    const detailRes = await fetch(`${baseUrl}/admin/rooms/1`, {
      headers: { 'x-test-role': 'ADMIN' },
    });
    assert.equal(detailRes.status, 200);
    const detailBody = (await detailRes.json()) as { data: { id: string; layoutVersion: number } };
    assert.equal(detailBody.data.id, '1');
    assert.equal(detailBody.data.layoutVersion, 1);

    const putRes = await fetch(`${baseUrl}/admin/rooms/1`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'ADMIN',
        'x-csrf-token': 'valid-csrf',
      },
      body: JSON.stringify({ name: 'Phòng Sửa' }),
    });
    assert.equal(putRes.status, 200);
    const putBody = (await putRes.json()) as { data: { layoutVersion: number } };
    assert.equal(putBody.data.layoutVersion, 2);

    const actRes = await fetch(`${baseUrl}/admin/rooms/1/activate`, {
      method: 'PATCH',
      headers: {
        'x-test-role': 'ADMIN',
        'x-csrf-token': 'valid-csrf',
      },
    });
    assert.equal(actRes.status, 200);
    const actBody = (await actRes.json()) as { data: { status: string } };
    assert.equal(actBody.data.status, 'ACTIVE');

    const delRes = await fetch(`${baseUrl}/admin/rooms/1`, {
      method: 'DELETE',
      headers: {
        'x-test-role': 'ADMIN',
        'x-csrf-token': 'valid-csrf',
      },
    });
    assert.equal(delRes.status, 404);
  });
});
