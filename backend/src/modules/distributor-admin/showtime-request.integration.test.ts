import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import express from 'express';
import type { RequestHandler } from 'express';
import pg from 'pg';
import type { AuthContext } from '../accounts-permissions/accounts.types.js';
import { PgShowtimeRequestRepository } from './showtime-request.repository.js';
import {
  createShowtimeRequestRouter,
  showtimeRequestErrorHandler,
} from './showtime-request.routes.js';
import { ShowtimeRequestService } from './showtime-request.service.js';
import { ShowtimeRequestError, todayInVietnam } from './showtime-request.types.js';

const url = process.env.TEST_DATABASE_URL;
const VN_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+07:00$/;

const EXTRA_SCHEDULING_DDL = `
CREATE TABLE rooms (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  screen_type TEXT NOT NULL CHECK (screen_type IN ('2D','3D','IMAX')),
  grid_rows   INTEGER NOT NULL CHECK (grid_rows > 0),
  grid_cols   INTEGER NOT NULL CHECK (grid_cols > 0),
  status      TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE'))
);

CREATE TABLE showtime_requests (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  movie_id         BIGINT NOT NULL REFERENCES movies(id),
  date_from        DATE NOT NULL,
  date_to          DATE NOT NULL,
  preferred_times  TEXT,
  showings_per_day INTEGER NOT NULL CHECK (showings_per_day > 0),
  notes            TEXT,
  status           TEXT NOT NULL DEFAULT 'PENDING'
                   CHECK (status IN ('PENDING','ACCEPTED','REJECTED','SCHEDULED')),
  reject_reason    TEXT,
  reviewed_by      BIGINT REFERENCES users(id),
  reviewed_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (date_to >= date_from),
  CHECK (status <> 'REJECTED' OR reject_reason IS NOT NULL)
);

CREATE TABLE showtimes (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  movie_id         BIGINT NOT NULL REFERENCES movies(id),
  room_id          BIGINT NOT NULL REFERENCES rooms(id),
  request_id       BIGINT REFERENCES showtime_requests(id),
  start_time       TIMESTAMPTZ NOT NULL,
  cleaning_minutes INTEGER NOT NULL DEFAULT 15,
  end_time         TIMESTAMPTZ NOT NULL,
  status           TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','CANCELLED')),
  cancel_reason    TEXT,
  created_by       BIGINT NOT NULL REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);
`;

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return dt.toISOString().slice(0, 10);
}

if (!url) {
  test(
    'UC12 & UC13 Showtime Request on real PostgreSQL',
    { skip: 'TEST_DATABASE_URL is not set' },
    () => {},
  );
} else {
  describe('UC12 & UC13 Showtime Request on real PostgreSQL', { concurrency: false }, () => {
    const schema = 'showtime_req_' + randomUUID().replaceAll('-', '');
    let adminPool: pg.Pool;
    let pool: pg.Pool;
    let service: ShowtimeRequestService;
    let server: Server;
    let baseUrl = '';

    let adminId: string;
    let distA: AuthContext;
    let distB: AuthContext;
    let approvedMovieA: string;
    let pendingMovieA: string;
    let roomId: string;

    async function insertDistributor(email: string, taxCode: string): Promise<AuthContext> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO users(role, full_name, email, phone, password_hash, status)
         VALUES('DISTRIBUTOR', $1, $2, '0901234567', 'hash-not-used', 'ACTIVE')
         RETURNING id::text AS id`,
        [email, email],
      );
      const userId = rows[0]!.id;
      await pool.query(
        `INSERT INTO distributor_profiles(user_id, company_name, representative_name, tax_code, approval_status)
         VALUES($1, $2, $3, $4, 'ACTIVE')`,
        [userId, `Công ty ${email}`, 'Đại diện', taxCode],
      );
      return {
        userId,
        jti: `jti-${userId}`,
        role: 'DISTRIBUTOR',
        distributorStatus: 'ACTIVE',
      };
    }

    before(async () => {
      if (!/test/i.test(new URL(url).pathname)) {
        throw new Error('Use an explicitly named test database');
      }
      adminPool = new pg.Pool({ connectionString: url, max: 1 });
      await adminPool.query('CREATE SCHEMA ' + schema);
      pool = new pg.Pool({ connectionString: url, options: '-c search_path=' + schema, max: 10 });
      const baseSql = await readFile(
        new URL('./test-fixtures/distributor-admin-schema.sql', import.meta.url),
        'utf8',
      );
      await pool.query(baseSql);
      await pool.query(EXTRA_SCHEDULING_DDL);

      service = new ShowtimeRequestService(pool, new PgShowtimeRequestRepository());

      const authenticate: RequestHandler = (req, res, next) => {
        const token = req.header('x-test-auth');
        if (token === 'distA') req.auth = distA;
        else if (token === 'distB') req.auth = distB;
        else {
          res.status(401).json({ error: { code: 'SESSION_INVALID', message: 'Unauthorized' } });
          return;
        }
        next();
      };
      const requireCsrf: RequestHandler = (req, res, next) => {
        if (req.header('x-csrf-token') !== 'ok') {
          res.status(403).json({ error: { code: 'CSRF_INVALID', message: 'CSRF invalid' } });
          return;
        }
        next();
      };
      const requireRole =
        (role: AuthContext['role']): RequestHandler =>
        (req, res, next) => {
          if (!req.auth || req.auth.role !== role) {
            res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Forbidden' } });
            return;
          }
          next();
        };

      const app = express();
      app.use(express.json());
      app.use(
        '/api/v1',
        createShowtimeRequestRouter(service, { authenticate, requireCsrf, requireRole }),
      );
      app.use(showtimeRequestErrorHandler);

      await new Promise<void>((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
          const addr = server.address() as AddressInfo;
          baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
          resolve();
        });
      });
    });

    beforeEach(async () => {
      await pool.query(
        'TRUNCATE showtimes, showtime_requests, rooms, audit_log, notifications, movie_genres, movies, genres, distributor_profiles, users RESTART IDENTITY CASCADE',
      );
      const adminRes = await pool.query<{ id: string }>(
        `INSERT INTO users(role, full_name, email, phone, password_hash, status)
         VALUES('ADMIN', 'Admin CineHub', 'admin@example.test', '0911111111', 'hash', 'ACTIVE')
         RETURNING id::text AS id`,
      );
      adminId = adminRes.rows[0]!.id;
      distA = await insertDistributor('dist-a@example.test', '0310000001');
      distB = await insertDistributor('dist-b@example.test', '0310000002');

      const m1 = await pool.query<{ id: string }>(
        `INSERT INTO movies(distributor_id, title, synopsis, duration_min, age_rating, status)
         VALUES($1, 'Phim Duyệt A', 'Nội dung phim A', 120, 'T13', 'APPROVED')
         RETURNING id::text AS id`,
        [distA.userId],
      );
      approvedMovieA = m1.rows[0]!.id;

      const m2 = await pool.query<{ id: string }>(
        `INSERT INTO movies(distributor_id, title, synopsis, duration_min, age_rating, status)
         VALUES($1, 'Phim Chờ Duyệt A', 'Nội dung phim B', 100, 'P', 'PENDING')
         RETURNING id::text AS id`,
        [distA.userId],
      );
      pendingMovieA = m2.rows[0]!.id;

      const r1 = await pool.query<{ id: string }>(
        `INSERT INTO rooms(name, screen_type, grid_rows, grid_cols, status)
         VALUES('Phòng IMAX 1', 'IMAX', 10, 12, 'ACTIVE')
         RETURNING id::text AS id`,
      );
      roomId = r1.rows[0]!.id;
    });

    after(async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      await pool.end();
      await adminPool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await adminPool.end();
    });

    test('UC12: creates PENDING request, writes audit_log & notifications, enforces A2 past date & A3 overlap 409', async () => {
      const today = todayInVietnam();
      const yesterday = addDaysIso(today, -1);
      const start = addDaysIso(today, 2);
      const end = addDaysIso(today, 6);

      // A2: past preferredStartDate rejected
      await assert.rejects(
        service.createShowtimeRequest(distA, {
          movieId: approvedMovieA,
          preferredStartDate: yesterday,
          preferredEndDate: end,
          screeningsPerDay: 3,
        }),
        (err: unknown) => err instanceof ShowtimeRequestError && err.status === 400,
      );

      // Unapproved movie rejected
      await assert.rejects(
        service.createShowtimeRequest(distA, {
          movieId: pendingMovieA,
          preferredStartDate: start,
          preferredEndDate: end,
          screeningsPerDay: 3,
        }),
        (err: unknown) =>
          err instanceof ShowtimeRequestError &&
          err.status === 422 &&
          err.code === 'MOVIE_NOT_APPROVED',
      );

      // Cross-distributor isolation: Dist B cannot request for Dist A's movie
      await assert.rejects(
        service.createShowtimeRequest(distB, {
          movieId: approvedMovieA,
          preferredStartDate: start,
          preferredEndDate: end,
          screeningsPerDay: 3,
        }),
        (err: unknown) =>
          err instanceof ShowtimeRequestError &&
          err.status === 404 &&
          err.code === 'MOVIE_NOT_FOUND',
      );

      // Happy path
      const created = await service.createShowtimeRequest(distA, {
        movieId: approvedMovieA,
        preferredStartDate: start,
        preferredEndDate: end,
        preferredTimes: ['18:00', '20:30'],
        screeningsPerDay: 4,
        notes: 'Ưu tiên cuối tuần',
      });
      assert.equal(created.status, 'PENDING');
      assert.match(created.request.createdAt, VN_ISO_RE);
      assert.deepEqual(created.request.preferredTimes, ['18:00', '20:30']);

      const auditRows = await pool.query<{ action: string; entity_id: string }>(
        `SELECT action, entity_id::text FROM audit_log WHERE entity_type = 'SHOWTIME_REQUEST'`,
      );
      assert.equal(auditRows.rows.length, 1);
      assert.equal(auditRows.rows[0]?.action, 'SHOWTIME_REQUEST_SUBMITTED');
      assert.equal(auditRows.rows[0]?.entity_id, created.requestId);

      const notifRows = await pool.query<{ user_id: string; type: string; message: string }>(
        `SELECT user_id::text, type, message FROM notifications WHERE entity_type = 'SHOWTIME_REQUEST'`,
      );
      assert.equal(notifRows.rows.length, 1);
      assert.equal(notifRows.rows[0]?.user_id, adminId);
      assert.equal(notifRows.rows[0]?.type, 'SHOWTIME_REQUEST_SUBMITTED');

      // A3: overlapping PENDING request returns 409 DUPLICATE_SHOWTIME_REQUEST
      await assert.rejects(
        service.createShowtimeRequest(distA, {
          movieId: approvedMovieA,
          preferredStartDate: addDaysIso(today, 4),
          preferredEndDate: addDaysIso(today, 8),
          screeningsPerDay: 2,
        }),
        (err: unknown) =>
          err instanceof ShowtimeRequestError &&
          err.status === 409 &&
          err.code === 'DUPLICATE_SHOWTIME_REQUEST',
      );

      // Non-overlapping future range succeeds
      const second = await service.createShowtimeRequest(distA, {
        movieId: approvedMovieA,
        preferredStartDate: addDaysIso(today, 10),
        preferredEndDate: addDaysIso(today, 12),
        screeningsPerDay: 2,
      });
      assert.equal(second.status, 'PENDING');
    });

    test('UC13: batch queries scheduled showtimes JOIN rooms, supports Page<T>, date/status filters, UNION ALL, and no-store header', async () => {
      const today = todayInVietnam();
      const d1 = addDaysIso(today, 1);
      const d2 = addDaysIso(today, 3);
      const d3 = addDaysIso(today, 10);
      const d4 = addDaysIso(today, 12);

      const sr1 = await pool.query<{ id: string }>(
        `INSERT INTO showtime_requests(movie_id, date_from, date_to, preferred_times, showings_per_day, status, reviewed_by, reviewed_at)
         VALUES($1, $2, $3, '["18:00"]', 2, 'SCHEDULED', $4, now())
         RETURNING id::text AS id`,
        [approvedMovieA, d1, d2, adminId],
      );
      const reqScheduledId = sr1.rows[0]!.id;

      await pool.query(
        `INSERT INTO showtime_requests(movie_id, date_from, date_to, preferred_times, showings_per_day, status, reject_reason, reviewed_by, reviewed_at)
         VALUES($1, $2, $3, '["20:00"]', 1, 'REJECTED', 'Kín lịch phòng chiếu', $4, now())`,
        [approvedMovieA, d3, d4, adminId],
      );

      // Insert 1 SCHEDULED and 1 CANCELLED showtime linked to reqScheduledId
      await pool.query(
        `INSERT INTO showtimes(movie_id, room_id, request_id, start_time, cleaning_minutes, end_time, status, created_by)
         VALUES
           ($1, $2, $3, $4::timestamptz, 15, ($4::timestamptz + interval '135 minutes'), 'SCHEDULED', $5),
           ($1, $2, $3, $6::timestamptz, 15, ($6::timestamptz + interval '135 minutes'), 'CANCELLED', $5)`,
        [
          approvedMovieA,
          roomId,
          reqScheduledId,
          `${d1}T18:00:00+07:00`,
          adminId,
          `${d2}T20:00:00+07:00`,
        ],
      );

      // HTTP GET with Cache-Control: no-store, status filter, and Page<T>
      const res = await fetch(
        `${baseUrl}/distributor/showtime-requests?status=SCHEDULED&page=1&size=10`,
        { headers: { 'x-test-auth': 'distA' } },
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const body = await res.json();
      assert.equal(body.page, 1);
      assert.equal(body.size, 10);
      assert.equal(body.totalItems, 1);
      assert.equal(body.counts.ALL, 2);
      assert.equal(body.counts.SCHEDULED, 1);
      assert.equal(body.counts.REJECTED, 1);
      assert.equal(body.items.length, 1);
      assert.equal(body.items[0].scheduledShowtimes.length, 1);
      assert.equal(body.items[0].scheduledShowtimes[0].roomName, 'Phòng IMAX 1');
      assert.equal(body.items[0].scheduledShowtimes[0].screenType, 'IMAX');
      assert.match(body.items[0].scheduledShowtimes[0].startTime, VN_ISO_RE);

      // Date filter
      const dateFiltered = await service.listOwnShowtimeRequests(distA, {
        dateFrom: d3,
        dateTo: d4,
      });
      assert.equal(dateFiltered.totalItems, 1);
      assert.equal(dateFiltered.items[0]?.status, 'REJECTED');

      // Cross-distributor isolation
      const distBList = await service.listOwnShowtimeRequests(distB, {});
      assert.equal(distBList.totalItems, 0);

      // UNION ALL submissions
      const submissions = await service.listOwnSubmissions(distA, 'ALL');
      assert.equal(submissions.length, 4); // 2 movies + 2 showtime_requests
    });
  });
}
