import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcrypt';
import pg from 'pg';
import { createApp } from '../../app.js';
import type { AccountsConfig } from '../accounts-permissions/accounts.types.js';

const url = process.env.TEST_DATABASE_URL;
const ORIGIN = 'http://localhost:5173';
const PASSWORD = 'CorrectHorse1';
const VN_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+07:00$/;

const accountsConfig: AccountsConfig = {
  jwtSecret: 'j'.repeat(40),
  jwtIssuer: 'cinehub-test',
  jwtAudience: 'cinehub-web',
  csrfSecret: 'c'.repeat(40),
  sessionTtlSeconds: 3600,
  bcryptCost: 4,
};

interface AuthSession {
  userId: string;
  cookie: string;
  csrf: string;
}

if (!url) {
  test(
    'Wired UC12 -> UC19 -> UC20/UC27 -> UC13 end-to-end (PostgreSQL 18)',
    { skip: 'TEST_DATABASE_URL is not set' },
    () => {},
  );
} else {
  describe(
    'Wired UC12 -> UC19 -> UC20/UC27 -> UC13 end-to-end (PostgreSQL 18)',
    { concurrency: false },
    () => {
      const schema = `uc19_uc20_gw_${randomUUID().replaceAll('-', '')}`;
      let bootstrap: pg.Pool;
      let pool: pg.Pool;
      let server: Server;
      let baseUrl = '';
      let appBundle: ReturnType<typeof createApp>;

      let adminSession: AuthSession;
      let distributorSession: AuthSession;
      let adminId: string;
      let distributorId: string;
      let movieId: string;
      let room1Id: string;
      let room2Id: string;

      async function call(
        method: string,
        path: string,
        opts: {
          body?: unknown;
          cookie?: string;
          csrf?: string;
          origin?: string | null;
        } = {},
      ) {
        const headers: Record<string, string> = {};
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
        assert.ok(setCookie);
        return {
          userId: String(res.body.user.id),
          cookie: setCookie.split(';')[0]!,
          csrf: String(res.body.csrfToken),
        };
      }

      before(async () => {
        if (!/test/i.test(new URL(url).pathname)) {
          throw new Error('Use an explicitly named test database');
        }
        bootstrap = new pg.Pool({ connectionString: url, max: 1 });
        await bootstrap.query('CREATE EXTENSION IF NOT EXISTS btree_gist');
        await bootstrap.query(`CREATE SCHEMA "${schema}"`);
        pool = new pg.Pool({
          connectionString: url,
          options: `-c search_path=${schema},public`,
          max: 10,
        });

        const migrationsDir = fileURLToPath(new URL('../../../../db/migrations/', import.meta.url));
        for (const name of readdirSync(migrationsDir)
          .filter((n) => /^\d{3}_.*\.sql$/.test(n))
          .sort()) {
          await pool.query(readFileSync(`${migrationsDir}/${name}`, 'utf8'));
        }

        appBundle = createApp({
          pool,
          accountsConfig,
          allowedOrigins: [ORIGIN],
        });

        await new Promise<void>((resolve) => {
          server = appBundle.app.listen(0, '127.0.0.1', () => {
            baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
            resolve();
          });
        });
      });

      beforeEach(async () => {
        await pool.query(
          'TRUNCATE audit_log, notifications, showtime_seat_inventory, showtimes, showtime_requests, system_settings, seats, room_seat_layouts, rooms, seat_types, movie_genres, movies, genres, distributor_profiles, login_attempts, sessions, users RESTART IDENTITY CASCADE',
        );

        const hash = await bcrypt.hash(PASSWORD, 4);
        const usersRes = await pool.query<{ id: string; email: string }>(
          `INSERT INTO users(role, full_name, email, phone, password_hash, status) VALUES
           ('ADMIN', 'Admin CineHub', 'admin@example.com', '0900000001', $1, 'ACTIVE'),
           ('DISTRIBUTOR', 'Galaxy Studio', 'dist@example.com', '0900000002', $1, 'ACTIVE')
           RETURNING id::text AS id, email`,
          [hash],
        );
        adminId = usersRes.rows.find((r) => r.email === 'admin@example.com')!.id;
        distributorId = usersRes.rows.find((r) => r.email === 'dist@example.com')!.id;

        await pool.query(
          `INSERT INTO distributor_profiles(
             user_id, company_name, representative_name, tax_code,
             approval_status, reviewed_by, reviewed_at
           ) VALUES($1, 'Galaxy Studio JSC', 'Nguyễn Văn A', '0109998887', 'ACTIVE', $2, now())`,
          [distributorId, adminId],
        );

        movieId = (
          await pool.query<{ id: string }>(
            `INSERT INTO movies(
               distributor_id, title, synopsis, duration_min, release_date, poster_path,
               status, reviewed_by, reviewed_at
             ) VALUES($1, 'Hành Trình Phương Nam', 'Phim điện ảnh thử nghiệm.', 120, '2099-05-01', '/uploads/posters/sample.jpg', 'APPROVED', $2, now())
             RETURNING id::text AS id`,
            [distributorId, adminId],
          )
        ).rows[0]!.id;

        const roomsRes = await pool.query<{ id: string; name: string }>(
          `INSERT INTO rooms(name, screen_type, grid_rows, grid_cols, status) VALUES
           ('Phòng 1', '2D', 2, 2, 'ACTIVE'),
           ('Phòng 2', 'IMAX', 2, 2, 'ACTIVE')
           RETURNING id::text AS id, name`,
        );
        room1Id = roomsRes.rows.find((r) => r.name === 'Phòng 1')!.id;
        room2Id = roomsRes.rows.find((r) => r.name === 'Phòng 2')!.id;

        await pool.query("INSERT INTO seat_types(code, name) VALUES('STANDARD', 'Ghế thường')");
        await pool.query(
          `INSERT INTO room_seat_layouts(room_id, version, grid_rows, grid_cols, is_current)
           SELECT id, 1, 2, 2, TRUE FROM rooms`,
        );
        await pool.query(
          `INSERT INTO seats(room_id, row_label, seat_number, seat_type_id, grid_row, grid_col, layout_id)
           SELECT l.room_id, 'A', 1, st.id, 1, 1, l.id
           FROM room_seat_layouts l
           CROSS JOIN seat_types st`,
        );
        await pool.query(
          `INSERT INTO system_settings(key, value) VALUES('cleaning_minutes', '20')`,
        );

        // Pre-existing showtime in Phòng 1 inside the requested window so UC19 Step 5 roomAvailability is non-empty
        await pool.query(
          `INSERT INTO showtimes(
             movie_id, room_id, start_time, cleaning_minutes, end_time, status, created_by
           ) VALUES($1, $2, '2099-05-10T14:00:00+07:00', 20, '2099-05-10T16:20:00+07:00', 'SCHEDULED', $3)`,
          [movieId, room1Id, adminId],
        );

        adminSession = await login('admin@example.com');
        distributorSession = await login('dist@example.com');
      });

      after(async () => {
        if (server) {
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
        await pool?.end();
        if (bootstrap) {
          await bootstrap.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
          await bootstrap.end();
        }
      });

      test('executes full UC12 -> UC19 -> UC20/UC27 -> UC13 workflow through wired createApp', async () => {
        assert.equal(appBundle.distributorAdmin.schedulingGateway, appBundle.scheduling.service);

        // 1. UC12: Active Distributor submits showtime request
        const createRes = await call('POST', '/api/v1/distributor/showtime-requests', {
          cookie: distributorSession.cookie,
          csrf: distributorSession.csrf,
          body: {
            movieId,
            preferredStartDate: '2099-05-10',
            preferredEndDate: '2099-05-11',
            preferredTimes: ['18:00'],
            screeningsPerDay: 1,
            notes: 'Ưu tiên phòng IMAX buổi tối',
          },
        });
        assert.equal(createRes.status, 201);
        assert.equal(createRes.body.data.status, 'PENDING');
        const requestId: string = createRes.body.data.requestId;

        // 2. UC19: Admin fetches detail -> room availability comes from wired scheduling.service
        const detailBefore = await call('GET', `/api/v1/admin/showtime-requests/${requestId}`, {
          cookie: adminSession.cookie,
          origin: null,
        });
        assert.equal(detailBefore.status, 200);
        assert.equal(detailBefore.body.data.status, 'PENDING');
        assert.equal(detailBefore.body.data.cleaningMinutesDefault, 20);
        assert.equal(detailBefore.body.data.roomAvailability.length, 2);
        const r1Avail = detailBefore.body.data.roomAvailability.find(
          (r: { roomId: string }) => r.roomId === room1Id,
        );
        assert.ok(r1Avail);
        assert.equal(r1Avail.slots.length, 1);
        assert.equal(r1Avail.slots[0].startTime, '2099-05-10T14:00:00.000+07:00');
        assert.equal(r1Avail.slots[0].occupiedUntil, '2099-05-10T16:20:00.000+07:00');

        // 3. UC19: Admin accepts showtime request
        const acceptRes = await call(
          'PATCH',
          `/api/v1/admin/showtime-requests/${requestId}/review`,
          {
            cookie: adminSession.cookie,
            csrf: adminSession.csrf,
            body: { action: 'ACCEPT' },
          },
        );
        assert.equal(acceptRes.status, 200);
        assert.equal(acceptRes.body.data.status, 'ACCEPTED');

        // 4. Both UC19 handoff and UC20 handoff return identical ShowtimeDraftContext
        const [uc19Handoff, uc20Handoff] = await Promise.all([
          call('GET', `/api/v1/admin/showtime-requests/${requestId}/handoff`, {
            cookie: adminSession.cookie,
            origin: null,
          }),
          call('GET', `/api/v1/admin/scheduling/requests/${requestId}`, {
            cookie: adminSession.cookie,
            origin: null,
          }),
        ]);
        assert.equal(uc19Handoff.status, 200);
        assert.equal(uc20Handoff.status, 200);
        assert.deepEqual(uc19Handoff.body.data, uc20Handoff.body.data);
        assert.equal(uc19Handoff.body.data.requestId, requestId);
        assert.equal(uc19Handoff.body.data.movieId, movieId);
        assert.equal(uc19Handoff.body.data.dateFrom, '2099-05-10');
        assert.equal(uc19Handoff.body.data.dateTo, '2099-05-11');
        assert.equal(uc19Handoff.body.data.screeningsPerDay, 1);
        assert.equal(uc19Handoff.body.data.roomAvailability.length, 2);

        // 5. UC20/UC27: Admin creates showtime batch covering both days
        const scheduleRes = await call('POST', '/api/v1/admin/showtimes', {
          cookie: adminSession.cookie,
          csrf: adminSession.csrf,
          body: {
            drafts: [
              {
                movieId,
                roomId: room2Id,
                startTime: '2099-05-10T18:00:00+07:00',
                requestId,
              },
              {
                movieId,
                roomId: room2Id,
                startTime: '2099-05-11T18:00:00+07:00',
                requestId,
              },
            ],
          },
        });
        assert.equal(scheduleRes.status, 201);
        assert.equal(scheduleRes.body.data.status, 'CREATED');
        assert.equal(scheduleRes.body.data.showtimes.length, 2);

        const invCount = (
          await pool.query<{ cnt: number }>(
            `SELECT count(*)::int AS cnt FROM showtime_seat_inventory WHERE state = 'AVAILABLE'`,
          )
        ).rows[0]!.cnt;
        assert.equal(invCount, 2);

        // 6a. Post-schedule UC19 handoff -> 409 REQUEST_NOT_ACCEPTED cleanly from wired scheduling.service
        const postHandoff = await call(
          'GET',
          `/api/v1/admin/showtime-requests/${requestId}/handoff`,
          {
            cookie: adminSession.cookie,
            origin: null,
          },
        );
        assert.equal(postHandoff.status, 409);
        assert.equal(postHandoff.headers.get('cache-control'), 'no-store');
        assert.equal(postHandoff.body.error.code, 'REQUEST_NOT_ACCEPTED');
        assert.deepEqual(Object.keys(postHandoff.body.error).sort(), ['code', 'message']);

        // 6b. Post-schedule UC19 detail -> SCHEDULED + linked showtimes
        const detailAfter = await call('GET', `/api/v1/admin/showtime-requests/${requestId}`, {
          cookie: adminSession.cookie,
          origin: null,
        });
        assert.equal(detailAfter.status, 200);
        assert.equal(detailAfter.body.data.status, 'SCHEDULED');
        assert.equal(detailAfter.body.data.scheduledShowtimes.length, 2);

        // 6c. Post-schedule UC13 -> Distributor sees SCHEDULED & linked showtimes (+07:00)
        const uc13Res = await call(
          'GET',
          '/api/v1/distributor/showtime-requests?status=SCHEDULED',
          {
            cookie: distributorSession.cookie,
            origin: null,
          },
        );
        assert.equal(uc13Res.status, 200);
        assert.equal(uc13Res.body.items.length, 1);
        const item = uc13Res.body.items[0];
        assert.equal(item.id, requestId);
        assert.equal(item.status, 'SCHEDULED');
        assert.equal(item.scheduledShowtimes.length, 2);
        assert.equal(item.scheduledShowtimes[0].roomName, 'Phòng 2');
        assert.match(item.scheduledShowtimes[0].startTime, VN_ISO_RE);
        assert.match(item.scheduledShowtimes[0].endTime, VN_ISO_RE);
      });

      test('wired UC19 handoff enforces 404, 422, and 403 error parity via schedulingErrorHandler', async () => {
        // Missing ID -> 404 SHOWTIME_REQUEST_NOT_FOUND
        const missing = await call('GET', '/api/v1/admin/showtime-requests/999999/handoff', {
          cookie: adminSession.cookie,
          origin: null,
        });
        assert.equal(missing.status, 404);
        assert.equal(missing.body.error.code, 'SHOWTIME_REQUEST_NOT_FOUND');

        const reqId = (
          await pool.query<{ id: string }>(
            `INSERT INTO showtime_requests(
               movie_id, date_from, date_to, preferred_times, showings_per_day, status, reviewed_by, reviewed_at
             ) VALUES($1, '2099-06-01', '2099-06-02', '["19:00"]', 1, 'ACCEPTED', $2, now())
             RETURNING id::text AS id`,
            [movieId, adminId],
          )
        ).rows[0]!.id;

        // Movie becomes REJECTED -> 422 MOVIE_NOT_APPROVED
        await pool.query(
          `UPDATE movies SET status = 'REJECTED', rejection_reason = 'Thu hồi duyệt phim kiểm thử' WHERE id = $1`,
          [movieId],
        );
        const badMovie = await call('GET', `/api/v1/admin/showtime-requests/${reqId}/handoff`, {
          cookie: adminSession.cookie,
          origin: null,
        });
        assert.equal(badMovie.status, 422);
        assert.equal(badMovie.body.error.code, 'MOVIE_NOT_APPROVED');

        // Restore movie, delete distributor_profiles -> 403 DISTRIBUTOR_NOT_ACTIVE (not 422!)
        await pool.query(
          `UPDATE movies SET status = 'APPROVED', rejection_reason = NULL WHERE id = $1`,
          [movieId],
        );
        await pool.query(`DELETE FROM distributor_profiles WHERE user_id = $1`, [distributorId]);
        const noProfile = await call('GET', `/api/v1/admin/showtime-requests/${reqId}/handoff`, {
          cookie: adminSession.cookie,
          origin: null,
        });
        assert.equal(noProfile.status, 403);
        assert.equal(noProfile.body.error.code, 'DISTRIBUTOR_NOT_ACTIVE');
      });
    },
  );
}
