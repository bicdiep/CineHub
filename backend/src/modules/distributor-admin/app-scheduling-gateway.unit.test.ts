import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import jwt from 'jsonwebtoken';
import type { Pool, PoolClient } from 'pg';
import { createApp } from '../../app.js';
import { SESSION_COOKIE } from '../accounts-permissions/accounts.middleware.js';
import type { AccountsConfig } from '../accounts-permissions/accounts.types.js';
import { PgSchedulingReadGateway } from './scheduling-gateway.js';

const ORIGIN = 'http://localhost:5173';
const accountsConfig: AccountsConfig = {
  jwtSecret: 'j'.repeat(40),
  jwtIssuer: 'cinehub-test',
  jwtAudience: 'cinehub-web',
  csrfSecret: 'c'.repeat(40),
  sessionTtlSeconds: 3600,
  bcryptCost: 4,
};

interface MockRequestState {
  exists: boolean;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'SCHEDULED';
  movieStatus: 'APPROVED' | 'REJECTED';
  hasDistributorProfile: boolean;
  distributorActive: boolean;
}

describe('createApp schedulingGateway wiring & error parity (unit, no DB required)', () => {
  const state: MockRequestState = {
    exists: true,
    status: 'ACCEPTED',
    movieStatus: 'APPROVED',
    hasDistributorProfile: true,
    distributorActive: true,
  };

  let txQueries: string[] = [];

  function runMockQuery(
    sql: string,
    params: unknown[] = [],
  ): { rows: unknown[]; rowCount: number } {
    if (
      sql.includes('BEGIN') ||
      sql.includes('COMMIT') ||
      sql.includes('ROLLBACK') ||
      sql.includes('SET LOCAL')
    ) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('FROM sessions s')) {
      return {
        rows: [
          {
            jti: 'admin-jti',
            user_id: '1',
            role: 'ADMIN',
            status: 'ACTIVE',
            distributor_status: null,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes("role='ADMIN' AND status='ACTIVE'")) {
      return { rows: [{ '?column?': 1 }], rowCount: 1 };
    }
    if (sql.includes('FROM showtime_requests sr') && sql.includes('COALESCE(dp.company_name')) {
      if (!state.exists) return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            id: '42',
            movie_id: '10',
            movie_title: 'Đêm Đen',
            movie_duration_min: 115,
            movie_poster_path: '/uploads/posters/10.jpg',
            movie_status: state.movieStatus,
            distributor_id: '5',
            distributor_name: 'Alpha Studio',
            distributor_email: 'alpha@example.test',
            distributor_status: state.hasDistributorProfile
              ? state.distributorActive
                ? 'ACTIVE'
                : 'REJECTED'
              : null,
            distributor_account_status: state.distributorActive ? 'ACTIVE' : 'SUSPENDED',
            date_from: '2099-05-10',
            date_to: '2099-05-11',
            preferred_times: '["18:00","20:30"]',
            showings_per_day: 2,
            notes: 'Ưu tiên phòng lớn',
            status: state.status,
            reject_reason: null,
            reviewed_by: '1',
            reviewed_by_name: 'Admin',
            reviewed_at: new Date('2099-05-01T08:00:00Z'),
            created_at: new Date('2099-05-01T07:00:00Z'),
            scheduled_showtime_count: 0,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM showtime_requests sr') && sql.includes('sr.showings_per_day')) {
      const reqId = String(params[0] ?? '');
      if (!state.exists || reqId !== '42') return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            id: '42',
            movie_id: '10',
            date_from: '2099-05-10',
            date_to: '2099-05-11',
            showings_per_day: 2,
            preferred_times: '["18:00","20:30"]',
            notes: 'Ưu tiên phòng lớn',
            status: state.status,
            reviewed_by: '1',
            reviewed_by_name: 'Admin',
            reviewed_at: new Date('2099-05-01T08:00:00Z'),
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM movies m JOIN users u ON u.id = m.distributor_id')) {
      assert.match(sql, /LEFT JOIN distributor_profiles dp/i);
      return {
        rows: [
          {
            id: '10',
            title: 'Đêm Đen',
            duration_min: 115,
            status: state.movieStatus,
            distributor_id: '5',
            distributor_active: state.hasDistributorProfile && state.distributorActive,
            distributor_name: state.hasDistributorProfile ? 'Alpha Studio' : 'Nguyễn Minh',
            poster_path: '/uploads/posters/10.jpg',
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM showtimes sh JOIN rooms r ON r.id=sh.room_id WHERE sh.request_id=$1')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('FROM showtimes sh') && sql.includes('WHERE sh.request_id = $1')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes("FROM rooms WHERE status='ACTIVE'")) {
      return {
        rows: [{ id: '3', name: 'Phòng IMAX', screen_type: 'IMAX' }],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM showtimes sh JOIN movies m ON m.id = sh.movie_id')) {
      return {
        rows: [
          {
            showtimeId: '77',
            movieId: '9',
            movieTitle: 'Phim Hiện Hữu',
            roomId: '3',
            roomName: 'Phòng IMAX',
            screenType: 'IMAX',
            requestId: null,
            startTime: new Date('2099-05-10T03:00:00Z'),
            filmEndTime: new Date('2099-05-10T05:00:00Z'),
            occupiedUntil: new Date('2099-05-10T05:20:00Z'),
            cleaningMinutes: 20,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('FROM system_settings WHERE key = $1')) {
      return { rows: [{ value: '20' }], rowCount: 1 };
    }
    throw new Error(`Unexpected mock SQL: ${sql}`);
  }

  const fakePool = {
    async query(sql: string, params?: unknown[]) {
      return runMockQuery(sql, params);
    },
    async connect() {
      const client = {
        async query(sql: string, params?: unknown[]) {
          txQueries.push(sql);
          return runMockQuery(sql, params);
        },
        release() {},
      } as unknown as PoolClient;
      return client;
    },
  } as unknown as Pool;

  let server: Server;
  let baseUrl = '';
  let adminCookie = '';
  let appBundle: ReturnType<typeof createApp>;

  before(async () => {
    appBundle = createApp({
      pool: fakePool,
      accountsConfig,
      allowedOrigins: [ORIGIN],
    });
    const token = jwt.sign({ jti: 'admin-jti', sub: '1' }, accountsConfig.jwtSecret, {
      algorithm: 'HS256',
      issuer: accountsConfig.jwtIssuer,
      audience: accountsConfig.jwtAudience,
      expiresIn: 3600,
    });
    adminCookie = `${SESSION_COOKIE}=${encodeURIComponent(token)}`;

    await new Promise<void>((resolve) => {
      server = appBundle.app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('wires scheduling.service directly into distributorAdmin instead of PgSchedulingReadGateway', () => {
    assert.equal(appBundle.distributorAdmin.schedulingGateway, appBundle.scheduling.service);
    assert.equal(
      appBundle.distributorAdmin.schedulingGateway instanceof PgSchedulingReadGateway,
      false,
    );
  });

  test('GET /admin/showtime-requests/:id delegates room availability to wired scheduling.service', async () => {
    txQueries = [];
    Object.assign(state, {
      exists: true,
      status: 'ACCEPTED',
      movieStatus: 'APPROVED',
      hasDistributorProfile: true,
      distributorActive: true,
    });

    const res = await fetch(`${baseUrl}/api/v1/admin/showtime-requests/42`, {
      headers: { cookie: adminCookie },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = await res.json();
    assert.equal(body.data.cleaningMinutesDefault, 20);
    assert.equal(body.data.roomAvailability.length, 1);
    assert.equal(body.data.roomAvailability[0].roomId, '3');
    assert.equal(body.data.roomAvailability[0].slots[0].showtimeId, '77');
    assert.equal(
      txQueries.some((q) => q.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')),
      true,
    );
  });

  test('GET /admin/showtime-requests/:id/handoff returns ShowtimeDraftContext and preserves SchedulingError parity', async () => {
    Object.assign(state, {
      exists: true,
      status: 'ACCEPTED',
      movieStatus: 'APPROVED',
      hasDistributorProfile: true,
      distributorActive: true,
    });

    const okRes = await fetch(`${baseUrl}/api/v1/admin/showtime-requests/42/handoff`, {
      headers: { cookie: adminCookie },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('cache-control'), 'no-store');
    const okBody = await okRes.json();
    assert.equal(okBody.data.requestId, '42');
    assert.equal(okBody.data.status, 'ACCEPTED');
    assert.equal(okBody.data.cleaningMinutesDefault, 20);
    assert.equal(okBody.data.roomAvailability[0].slots[0].showtimeId, '77');

    // 409 REQUEST_NOT_ACCEPTED
    state.status = 'SCHEDULED';
    const scheduledRes = await fetch(`${baseUrl}/api/v1/admin/showtime-requests/42/handoff`, {
      headers: { cookie: adminCookie },
    });
    assert.equal(scheduledRes.status, 409);
    assert.equal(scheduledRes.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Object.keys((await scheduledRes.json()).error).sort(), ['code', 'message']);

    // 422 MOVIE_NOT_APPROVED
    state.status = 'ACCEPTED';
    state.movieStatus = 'REJECTED';
    const unapprovedRes = await fetch(`${baseUrl}/api/v1/admin/showtime-requests/42/handoff`, {
      headers: { cookie: adminCookie },
    });
    assert.equal(unapprovedRes.status, 422);
    assert.equal((await unapprovedRes.json()).error.code, 'MOVIE_NOT_APPROVED');

    // 403 DISTRIBUTOR_NOT_ACTIVE even when distributor_profiles row is absent
    state.movieStatus = 'APPROVED';
    state.hasDistributorProfile = false;
    state.distributorActive = false;
    const noProfileRes = await fetch(`${baseUrl}/api/v1/admin/showtime-requests/42/handoff`, {
      headers: { cookie: adminCookie },
    });
    assert.equal(noProfileRes.status, 403);
    assert.equal((await noProfileRes.json()).error.code, 'DISTRIBUTOR_NOT_ACTIVE');

    // 404 SHOWTIME_REQUEST_NOT_FOUND
    state.exists = false;
    const missingRes = await fetch(`${baseUrl}/api/v1/admin/showtime-requests/999/handoff`, {
      headers: { cookie: adminCookie },
    });
    assert.equal(missingRes.status, 404);
    assert.equal((await missingRes.json()).error.code, 'SHOWTIME_REQUEST_NOT_FOUND');
  });
});
