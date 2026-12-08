import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, describe, test } from 'node:test';
import pg from 'pg';
import { PgAccountsRepository } from '../accounts-permissions/accounts.repository.js';
import { DistributorStatusService } from '../accounts-permissions/distributor-status.service.js';
import { ApprovalPolicy } from './approval.policy.js';
import { PgApprovalRepository } from './approval.repository.js';
import { ApprovalService } from './approval.service.js';
import { ApprovalError } from './approval.types.js';
import { MAX_OCCUPIED_SLOTS_PER_ROOM, PgSchedulingReadGateway } from './scheduling-gateway.js';

const url = process.env.TEST_DATABASE_URL;
const VN_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+07:00$/;

const isApprovalError = (status: number, code: string) => (err: unknown) =>
  err instanceof ApprovalError && err.status === status && err.code === code;

if (!url) {
  test(
    'UC19 Showtime Request Review on real PostgreSQL',
    { skip: 'TEST_DATABASE_URL is not set' },
    () => {},
  );
} else {
  describe('UC19 Showtime Request Review on real PostgreSQL', { concurrency: false }, () => {
    const schema = 'uc19_review_' + randomUUID().replaceAll('-', '');
    let adminPool: pg.Pool;
    let pool: pg.Pool;
    let repository: PgApprovalRepository;
    let gateway: PgSchedulingReadGateway;
    let service: ApprovalService;

    let adminAId: string;
    let adminBId: string;

    async function insertUser(opts: {
      role: 'ADMIN' | 'CUSTOMER' | 'DISTRIBUTOR';
      email: string;
      fullName: string;
      status?: 'ACTIVE' | 'SUSPENDED' | 'BANNED';
    }): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO users(role, full_name, email, phone, password_hash, status)
         VALUES($1, $2, $3, '0912345678', 'hash-not-used', $4)
         RETURNING id::text AS id`,
        [opts.role, opts.fullName, opts.email, opts.status ?? 'ACTIVE'],
      );
      return rows[0]!.id;
    }

    async function insertDistributor(opts: {
      email: string;
      fullName: string;
      companyName?: string | null;
      taxCode?: string;
      userStatus?: 'ACTIVE' | 'SUSPENDED' | 'BANNED';
      approvalStatus?: 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED';
      rejectionReason?: string | null;
      withProfile?: boolean;
    }): Promise<string> {
      const userId = await insertUser({
        role: 'DISTRIBUTOR',
        email: opts.email,
        fullName: opts.fullName,
        status: opts.userStatus ?? 'ACTIVE',
      });
      if (opts.withProfile !== false) {
        await pool.query(
          `INSERT INTO distributor_profiles(
             user_id, company_name, representative_name, tax_code,
             approval_status, rejection_reason, reviewed_by, reviewed_at
           ) VALUES($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            userId,
            opts.companyName ?? 'Studio Mặc Định',
            opts.fullName,
            opts.taxCode ?? `010${userId.padStart(7, '0')}`,
            opts.approvalStatus ?? 'ACTIVE',
            opts.rejectionReason ?? (opts.approvalStatus === 'REJECTED' ? 'Hồ sơ không đạt' : null),
            opts.approvalStatus === 'PENDING_APPROVAL' ? null : adminAId,
            opts.approvalStatus === 'PENDING_APPROVAL' ? null : new Date('2026-12-01T08:00:00Z'),
          ],
        );
      }
      return userId;
    }

    async function insertMovie(opts: {
      distributorId: string;
      title: string;
      status?: 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED';
      durationMin?: number;
      posterPath?: string | null;
    }): Promise<string> {
      const status = opts.status ?? 'APPROVED';
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO movies(
           distributor_id, title, synopsis, duration_min, poster_path,
           status, rejection_reason, reviewed_by, reviewed_at
         ) VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id::text AS id`,
        [
          opts.distributorId,
          opts.title,
          `Tóm tắt ${opts.title}`,
          opts.durationMin ?? 115,
          opts.posterPath ?? '/uploads/posters/sample.jpg',
          status,
          status === 'REJECTED' ? 'Không đạt kiểm duyệt' : null,
          status === 'APPROVED' || status === 'REJECTED' ? adminAId : null,
          status === 'APPROVED' || status === 'REJECTED' ? new Date('2026-12-01T09:00:00Z') : null,
        ],
      );
      return rows[0]!.id;
    }

    async function insertRoom(opts: {
      name: string;
      screenType?: '2D' | '3D' | 'IMAX';
      status?: 'ACTIVE' | 'INACTIVE';
    }): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO rooms(name, screen_type, grid_rows, grid_cols, status)
         VALUES($1, $2, 8, 10, $3)
         RETURNING id::text AS id`,
        [opts.name, opts.screenType ?? '2D', opts.status ?? 'ACTIVE'],
      );
      return rows[0]!.id;
    }

    async function insertShowtimeRequest(opts: {
      movieId: string;
      dateFrom: string;
      dateTo: string;
      preferredTimes?: string | null;
      showingsPerDay?: number;
      notes?: string | null;
      status?: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'SCHEDULED';
      rejectReason?: string | null;
      reviewedBy?: string | null;
      reviewedAt?: string | null;
      createdAt?: string;
    }): Promise<string> {
      const status = opts.status ?? 'PENDING';
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO showtime_requests(
           movie_id, date_from, date_to, preferred_times, showings_per_day,
           notes, status, reject_reason, reviewed_by, reviewed_at, created_at
         ) VALUES($1, $2::date, $3::date, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id::text AS id`,
        [
          opts.movieId,
          opts.dateFrom,
          opts.dateTo,
          opts.preferredTimes ?? '["18:00","20:30"]',
          opts.showingsPerDay ?? 3,
          opts.notes ?? null,
          status,
          opts.rejectReason ?? (status === 'REJECTED' ? 'Lý do từ chối' : null),
          opts.reviewedBy ?? (status === 'PENDING' ? null : adminAId),
          opts.reviewedAt ?? (status === 'PENDING' ? null : '2026-12-03T10:00:00Z'),
          opts.createdAt ?? '2026-12-02T08:00:00Z',
        ],
      );
      return rows[0]!.id;
    }

    async function insertShowtime(opts: {
      movieId: string;
      roomId: string;
      requestId?: string | null;
      startTime: string;
      endTime: string;
      cleaningMinutes?: number;
      status?: 'SCHEDULED' | 'CANCELLED';
      cancelReason?: string | null;
    }): Promise<string> {
      const status = opts.status ?? 'SCHEDULED';
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO showtimes(
           movie_id, room_id, request_id, start_time, cleaning_minutes,
           end_time, status, cancel_reason, created_by
         ) VALUES($1, $2, $3, $4::timestamptz, $5, $6::timestamptz, $7, $8, $9)
         RETURNING id::text AS id`,
        [
          opts.movieId,
          opts.roomId,
          opts.requestId ?? null,
          opts.startTime,
          opts.cleaningMinutes ?? 15,
          opts.endTime,
          status,
          status === 'CANCELLED' ? (opts.cancelReason ?? 'Hủy bảo trì') : null,
          adminAId,
        ],
      );
      return rows[0]!.id;
    }

    before(async () => {
      if (!/test/i.test(new URL(url).pathname)) {
        throw new Error('Use an explicitly named test database');
      }
      adminPool = new pg.Pool({ connectionString: url, max: 1 });
      await adminPool.query('CREATE SCHEMA ' + schema);
      pool = new pg.Pool({ connectionString: url, options: '-c search_path=' + schema, max: 10 });
      const schemaSql = await readFile(
        new URL('./test-fixtures/showtime-request-schema.sql', import.meta.url),
        'utf8',
      );
      await pool.query(schemaSql);

      const policy = new ApprovalPolicy();
      repository = new PgApprovalRepository();
      gateway = new PgSchedulingReadGateway(pool, repository, policy);
      service = new ApprovalService(
        pool,
        repository,
        new DistributorStatusService(new PgAccountsRepository()),
        policy,
        gateway,
      );
    });

    beforeEach(async () => {
      await pool.query(
        'TRUNCATE audit_log, notifications, showtimes, showtime_requests, system_settings, room_seat_layouts, rooms, movie_genres, movies, genres, distributor_profiles, sessions, users RESTART IDENTITY CASCADE',
      );
      adminAId = await insertUser({
        role: 'ADMIN',
        email: 'admin-a@example.test',
        fullName: 'Quản trị A',
      });
      adminBId = await insertUser({
        role: 'ADMIN',
        email: 'admin-b@example.test',
        fullName: 'Quản trị B',
      });
    });

    after(async () => {
      await pool?.end();
      await adminPool?.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await adminPool?.end();
    });

    test('lists requests in FIFO for PENDING, newest-first for reviewed, includes A3 non-approved/inactive, preserves DATE strings and COALESCE name', async () => {
      const activeDistId = await insertDistributor({
        email: 'active@dist.test',
        fullName: 'Nguyễn Minh',
        companyName: 'Alpha Pictures',
      });
      const noProfileDistId = await insertDistributor({
        email: 'noprofile@dist.test',
        fullName: 'Phạm Hoàng',
        withProfile: false,
      });

      const approvedMovie = await insertMovie({
        distributorId: activeDistId,
        title: 'Phim Đã Duyệt',
        status: 'APPROVED',
      });
      const rejectedMovie = await insertMovie({
        distributorId: noProfileDistId,
        title: 'Phim Bị Gỡ',
        status: 'REJECTED',
      });

      const pendingEarly = await insertShowtimeRequest({
        movieId: approvedMovie,
        dateFrom: '2026-12-10',
        dateTo: '2026-12-15',
        preferredTimes: '18:00, 20:30; 18:00',
        showingsPerDay: 4,
        notes: 'Suất tối',
        createdAt: '2026-12-01T01:00:00Z',
      });
      const pendingLateA3 = await insertShowtimeRequest({
        movieId: rejectedMovie,
        dateFrom: '2026-12-16',
        dateTo: '2026-12-16',
        preferredTimes: '[]',
        showingsPerDay: 2,
        createdAt: '2026-12-02T01:00:00Z',
      });
      const acceptedOld = await insertShowtimeRequest({
        movieId: approvedMovie,
        dateFrom: '2026-12-05',
        dateTo: '2026-12-06',
        status: 'ACCEPTED',
        reviewedAt: '2026-12-03T05:00:00Z',
      });
      const acceptedNew = await insertShowtimeRequest({
        movieId: approvedMovie,
        dateFrom: '2026-12-07',
        dateTo: '2026-12-08',
        status: 'ACCEPTED',
        reviewedAt: '2026-12-04T05:00:00Z',
      });

      const roomId = await insertRoom({ name: 'Phòng 1' });
      await insertShowtime({
        movieId: approvedMovie,
        roomId,
        requestId: acceptedNew,
        startTime: '2026-12-07T18:00:00+07:00',
        endTime: '2026-12-07T20:10:00+07:00',
        status: 'SCHEDULED',
      });
      await insertShowtime({
        movieId: approvedMovie,
        roomId,
        requestId: acceptedNew,
        startTime: '2026-12-08T18:00:00+07:00',
        endTime: '2026-12-08T20:10:00+07:00',
        status: 'CANCELLED',
      });

      const pendingPage = await service.listShowtimeRequests({
        status: 'PENDING',
        page: 1,
        size: 10,
      });
      assert.equal(pendingPage.totalItems, 2);
      assert.deepEqual(pendingPage.counts, { PENDING: 2, ACCEPTED: 2, SCHEDULED: 0, REJECTED: 0 });
      assert.deepEqual(
        pendingPage.items.map((x) => x.id),
        [pendingEarly, pendingLateA3],
      );
      assert.equal(pendingPage.items[0]!.dateFrom, '2026-12-10');
      assert.equal(pendingPage.items[0]!.dateTo, '2026-12-15');
      assert.deepEqual(pendingPage.items[0]!.preferredTimes, ['18:00', '20:30']);
      assert.equal(pendingPage.items[0]!.screeningsPerDay, 4);
      assert.equal(pendingPage.items[0]!.distributorName, 'Alpha Pictures');
      assert.equal(pendingPage.items[0]!.distributorActive, true);
      assert.match(pendingPage.items[0]!.createdAt, VN_ISO_RE);

      // A3 request still visible with COALESCE fallback to users.full_name
      assert.equal(pendingPage.items[1]!.movieStatus, 'REJECTED');
      assert.equal(pendingPage.items[1]!.distributorName, 'Phạm Hoàng');
      assert.equal(pendingPage.items[1]!.distributorStatus, null);
      assert.equal(pendingPage.items[1]!.distributorActive, false);
      assert.deepEqual(pendingPage.items[1]!.preferredTimes, []);

      // Reviewed statuses ordered newest decision first, counting only SCHEDULED linked showtimes
      const acceptedPage = await service.listShowtimeRequests({ status: 'ACCEPTED' });
      assert.deepEqual(
        acceptedPage.items.map((x) => x.id),
        [acceptedNew, acceptedOld],
      );
      assert.equal(acceptedPage.items[0]!.scheduledShowtimeCount, 1);
      assert.equal(acceptedPage.items[1]!.scheduledShowtimeCount, 0);
    });

    test('getShowtimeRequest returns Step 5 room availability: 0 rooms, custom cleaning_minutes, overnight overlap, +07:00 bounds, and >200 truncation', async () => {
      const distId = await insertDistributor({
        email: 'avail@dist.test',
        fullName: 'Đại diện',
        companyName: 'Avail Studio',
      });
      const movieId = await insertMovie({ distributorId: distId, title: 'Phim Chính' });
      const otherMovieId = await insertMovie({ distributorId: distId, title: 'Phim Khác' });
      const reqId = await insertShowtimeRequest({
        movieId,
        dateFrom: '2026-12-10',
        dateTo: '2026-12-12',
        status: 'ACCEPTED',
      });

      // 0 active rooms + default cleaning_minutes = 15
      const detailEmpty = await service.getShowtimeRequest(reqId);
      assert.equal(detailEmpty.cleaningMinutesDefault, 15);
      assert.deepEqual(detailEmpty.roomAvailability, []);

      await pool.query(`INSERT INTO system_settings(key, value) VALUES('cleaning_minutes', '20')`);
      const room1 = await insertRoom({ name: 'Phòng 1', screenType: '2D', status: 'ACTIVE' });
      const room2 = await insertRoom({ name: 'Phòng 2', screenType: 'IMAX', status: 'ACTIVE' });
      const inactiveRoom = await insertRoom({
        name: 'Phòng Bảo Trì',
        screenType: '3D',
        status: 'INACTIVE',
      });

      // Boundary showtimes in +07:00
      // 1) Ends exactly at dateFrom 00:00+07:00 -> MUST NOT overlap
      await insertShowtime({
        movieId: otherMovieId,
        roomId: room1,
        startTime: '2026-12-09T22:00:00+07:00',
        endTime: '2026-12-10T00:00:00+07:00',
        cleaningMinutes: 15,
      });
      // 2) Overnight crossing midnight into dateFrom -> MUST overlap!
      const overnightId = await insertShowtime({
        movieId: otherMovieId,
        roomId: room1,
        startTime: '2026-12-09T23:00:00+07:00',
        endTime: '2026-12-10T01:15:00+07:00',
        cleaningMinutes: 15,
      });
      // 3) Linked SCHEDULED showtime inside range
      const linkedScheduledId = await insertShowtime({
        movieId,
        roomId: room1,
        requestId: reqId,
        startTime: '2026-12-11T19:00:00+07:00',
        endTime: '2026-12-11T21:15:00+07:00',
        cleaningMinutes: 20,
        status: 'SCHEDULED',
      });
      // 4) Linked CANCELLED showtime inside range -> excluded from roomAvailability, included in scheduledShowtimes
      const linkedCancelledId = await insertShowtime({
        movieId,
        roomId: room1,
        requestId: reqId,
        startTime: '2026-12-12T10:00:00+07:00',
        endTime: '2026-12-12T12:15:00+07:00',
        cleaningMinutes: 15,
        status: 'CANCELLED',
      });
      // 5) Starts exactly at (dateTo + 1) 00:00+07:00 -> MUST NOT overlap
      await insertShowtime({
        movieId: otherMovieId,
        roomId: room1,
        startTime: '2026-12-13T00:00:00+07:00',
        endTime: '2026-12-13T02:15:00+07:00',
        cleaningMinutes: 15,
      });
      // 6) Inactive room showtime -> inactive room omitted
      await insertShowtime({
        movieId: otherMovieId,
        roomId: inactiveRoom,
        startTime: '2026-12-11T14:00:00+07:00',
        endTime: '2026-12-11T16:15:00+07:00',
        cleaningMinutes: 15,
      });

      const detail = await service.getShowtimeRequest(reqId);
      assert.equal(detail.cleaningMinutesDefault, 20);
      assert.equal(detail.roomAvailability.length, 2);
      assert.deepEqual(
        detail.roomAvailability.map((r) => r.roomId),
        [room1, room2],
      );

      const r1 = detail.roomAvailability[0]!;
      assert.equal(r1.totalSlotsInRange, 2);
      assert.equal(r1.truncated, false);
      assert.deepEqual(
        r1.slots.map((s) => s.showtimeId),
        [overnightId, linkedScheduledId],
      );
      assert.equal(r1.slots[0]!.startTime, '2026-12-09T23:00:00.000+07:00');
      assert.equal(r1.slots[0]!.filmEndTime, '2026-12-10T01:00:00.000+07:00');
      assert.equal(r1.slots[0]!.occupiedUntil, '2026-12-10T01:15:00.000+07:00');
      assert.equal(r1.slots[1]!.filmEndTime, '2026-12-11T20:55:00.000+07:00');
      assert.equal(r1.slots[1]!.occupiedUntil, '2026-12-11T21:15:00.000+07:00');

      const r2 = detail.roomAvailability[1]!;
      assert.deepEqual(r2.slots, []);
      assert.equal(r2.totalSlotsInRange, 0);
      assert.equal(r2.truncated, false);

      assert.deepEqual(
        detail.scheduledShowtimes.map((s) => ({ id: s.id, status: s.status })),
        [
          { id: linkedScheduledId, status: 'SCHEDULED' },
          { id: linkedCancelledId, status: 'CANCELLED' },
        ],
      );

      // Single-room SAD §4.5.4 query
      const single = await gateway.findRoomAvailability(room1, {
        dateFrom: '2026-12-10',
        dateTo: '2026-12-12',
      });
      assert.ok(single);
      assert.equal(single.totalSlotsInRange, 2);
      assert.equal(
        await gateway.findRoomAvailability('999999', {
          dateFrom: '2026-12-10',
          dateTo: '2026-12-12',
        }),
        null,
      );

      // Truncation cap: insert 205 showtimes into room2 in [2026-12-10, 2026-12-12]
      const baseMs = Date.parse('2026-12-10T01:00:00+07:00');
      const values: string[] = [];
      for (let i = 0; i < 205; i += 1) {
        const s = new Date(baseMs + i * 10 * 60_000).toISOString();
        const e = new Date(baseMs + (i * 10 + 9) * 60_000).toISOString();
        values.push(
          `(${movieId}, ${room2}, NULL, '${s}'::timestamptz, 1, '${e}'::timestamptz, 'SCHEDULED', ${adminAId})`,
        );
      }
      await pool.query(
        `INSERT INTO showtimes(movie_id, room_id, request_id, start_time, cleaning_minutes, end_time, status, created_by)
         VALUES ${values.join(',')}`,
      );

      const truncatedDetail = await service.getShowtimeRequest(reqId);
      const r2Trunc = truncatedDetail.roomAvailability.find((r) => r.roomId === room2)!;
      assert.equal(r2Trunc.slots.length, MAX_OCCUPIED_SLOTS_PER_ROOM);
      assert.equal(r2Trunc.totalSlotsInRange, 205);
      assert.equal(r2Trunc.truncated, true);
    });

    test('ACCEPT & REJECT atomicity, zero showtime writes, A3 + SAD §4.1.2 guards, and concurrency 409', async () => {
      const activeDist = await insertDistributor({
        email: 'ok@dist.test',
        fullName: 'Đại diện OK',
        companyName: 'Cinema OK',
      });
      const suspendedDist = await insertDistributor({
        email: 'sus@dist.test',
        fullName: 'Đại diện Khóa',
        companyName: 'Suspended Co',
        userStatus: 'SUSPENDED',
        approvalStatus: 'ACTIVE',
      });
      const rejectedProfileDist = await insertDistributor({
        email: 'rejprof@dist.test',
        fullName: 'Đại diện Từ Chối',
        companyName: 'Rejected Co',
        userStatus: 'ACTIVE',
        approvalStatus: 'REJECTED',
      });

      const okMovie = await insertMovie({ distributorId: activeDist, title: 'Phim Hợp Lệ' });
      const unapprovedMovie = await insertMovie({
        distributorId: activeDist,
        title: 'Phim Chờ Duyệt',
        status: 'PENDING',
      });
      const susMovie = await insertMovie({
        distributorId: suspendedDist,
        title: 'Phim Tài Khoản Khóa',
      });
      const rejDistMovie = await insertMovie({
        distributorId: rejectedProfileDist,
        title: 'Phim NPH Từ Chối',
      });

      const okReq = await insertShowtimeRequest({
        movieId: okMovie,
        dateFrom: '2026-12-10',
        dateTo: '2026-12-14',
      });
      const a3Req = await insertShowtimeRequest({
        movieId: unapprovedMovie,
        dateFrom: '2026-12-10',
        dateTo: '2026-12-10',
      });
      const susReq = await insertShowtimeRequest({
        movieId: susMovie,
        dateFrom: '2026-12-10',
        dateTo: '2026-12-11',
      });
      const rejDistReq = await insertShowtimeRequest({
        movieId: rejDistMovie,
        dateFrom: '2026-12-10',
        dateTo: '2026-12-11',
      });

      // Atomicity check: notification failure rolls back status update
      class FailingNotifRepo extends PgApprovalRepository {
        override async insertNotification(): Promise<void> {
          throw new Error('notif failure');
        }
      }
      const failingService = new ApprovalService(
        pool,
        new FailingNotifRepo(),
        new DistributorStatusService(new PgAccountsRepository()),
      );
      await assert.rejects(
        failingService.reviewShowtimeRequest(adminAId, okReq, { action: 'ACCEPT' }),
        /notif failure/,
      );
      assert.equal((await service.getShowtimeRequest(okReq)).status, 'PENDING');

      // ACCEPT succeeds atomically without creating any showtimes
      const accepted = await service.reviewShowtimeRequest(adminAId, okReq, { action: 'ACCEPT' });
      assert.equal(accepted.status, 'ACCEPTED');
      assert.equal(accepted.rejectionReason, null);
      assert.equal(accepted.reviewedBy, adminAId);
      assert.equal(accepted.reviewedByName, 'Quản trị A');
      assert.ok(accepted.reviewedAt);
      assert.match(accepted.reviewedAt, VN_ISO_RE);

      const showtimesCount = (await pool.query('SELECT count(*)::int AS cnt FROM showtimes'))
        .rows[0]!.cnt;
      assert.equal(showtimesCount, 0);

      const audits = (
        await pool.query(
          `SELECT actor_id::text, action, old_value, new_value, reason
           FROM audit_log WHERE entity_type = 'SHOWTIME_REQUEST' AND entity_id = $1`,
          [okReq],
        )
      ).rows;
      assert.equal(audits.length, 1);
      assert.equal(audits[0].action, 'SHOWTIME_REQUEST_ACCEPTED');
      assert.deepEqual(audits[0].old_value, { status: 'PENDING' });
      assert.deepEqual(audits[0].new_value, { status: 'ACCEPTED', rejectionReason: null });

      const notifs = (
        await pool.query(
          `SELECT user_id::text, type, entity_type, entity_id::text, message
           FROM notifications WHERE entity_type = 'SHOWTIME_REQUEST' AND entity_id = $1`,
          [okReq],
        )
      ).rows;
      assert.equal(notifs.length, 1);
      assert.equal(notifs[0].user_id, activeDist);
      assert.equal(notifs[0].type, 'SHOWTIME_REQUEST_ACCEPTED');
      assert.match(notifs[0].message, /Phim Hợp Lệ/);
      assert.match(notifs[0].message, /từ 10\/12\/2026 đến 14\/12\/2026/);

      // A3: non-APPROVED movie -> 422 on ACCEPT, but REJECT succeeds cleanly
      await assert.rejects(
        service.reviewShowtimeRequest(adminAId, a3Req, { action: 'ACCEPT' }),
        isApprovalError(422, 'MOVIE_NOT_APPROVED'),
      );
      const rejectedA3 = await service.reviewShowtimeRequest(adminAId, a3Req, {
        action: 'REJECT',
        reason: '  Phim chưa được phê duyệt.  ',
      });
      assert.equal(rejectedA3.status, 'REJECTED');
      assert.equal(rejectedA3.rejectionReason, 'Phim chưa được phê duyệt.');
      const a3Notif = (
        await pool.query(
          `SELECT type, message FROM notifications WHERE entity_type = 'SHOWTIME_REQUEST' AND entity_id = $1`,
          [a3Req],
        )
      ).rows[0]!;
      assert.equal(a3Notif.type, 'SHOWTIME_REQUEST_REJECTED');
      assert.match(a3Notif.message, /ngày 10\/12\/2026/);
      assert.match(a3Notif.message, /Lý do: Phim chưa được phê duyệt\./);

      // SAD §4.1.2: suspended user AND rejected profile -> 403 on ACCEPT, REJECT allowed
      await assert.rejects(
        service.reviewShowtimeRequest(adminAId, susReq, { action: 'ACCEPT' }),
        isApprovalError(403, 'DISTRIBUTOR_NOT_ACTIVE'),
      );
      await assert.rejects(
        service.reviewShowtimeRequest(adminAId, rejDistReq, { action: 'ACCEPT' }),
        isApprovalError(403, 'DISTRIBUTOR_NOT_ACTIVE'),
      );
      const rejSus = await service.reviewShowtimeRequest(adminBId, susReq, {
        action: 'REJECT',
        reason: 'Tài khoản đang bị tạm khóa.',
      });
      assert.equal(rejSus.status, 'REJECTED');

      // Concurrency check: two admins review same PENDING request simultaneously
      const raceReq = await insertShowtimeRequest({
        movieId: okMovie,
        dateFrom: '2026-12-20',
        dateTo: '2026-12-22',
      });
      const results = await Promise.allSettled([
        service.reviewShowtimeRequest(adminAId, raceReq, { action: 'ACCEPT' }),
        service.reviewShowtimeRequest(adminBId, raceReq, {
          action: 'REJECT',
          reason: 'Từ chối đồng thời',
        }),
      ]);
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      assert.equal(fulfilled.length, 1);
      assert.equal(rejected.length, 1);
      const err = (rejected[0] as PromiseRejectedResult).reason;
      assert.ok(err instanceof ApprovalError);
      assert.equal(err.status, 409);
      assert.equal(err.code, 'ALREADY_REVIEWED');

      const raceAudits = await pool.query(
        `SELECT count(*)::int AS cnt FROM audit_log
         WHERE entity_type = 'SHOWTIME_REQUEST' AND entity_id = $1`,
        [raceReq],
      );
      assert.equal(raceAudits.rows[0].cnt, 1);
    });

    test('handoffAcceptedRequest returns read-only ShowtimeDraftContext and guards status/movie/distributor', async () => {
      const distId = await insertDistributor({
        email: 'handoff@dist.test',
        fullName: 'Đại diện Handoff',
        companyName: 'Handoff Studio',
      });
      const movieId = await insertMovie({ distributorId: distId, title: 'Phim Lập Lịch' });
      const roomId = await insertRoom({ name: 'Phòng IMAX', screenType: 'IMAX' });

      const pendingReq = await insertShowtimeRequest({
        movieId,
        dateFrom: '2026-12-15',
        dateTo: '2026-12-16',
        status: 'PENDING',
      });
      const acceptedReq = await insertShowtimeRequest({
        movieId,
        dateFrom: '2026-12-15',
        dateTo: '2026-12-16',
        status: 'ACCEPTED',
        preferredTimes: '["19:00","21:30"]',
        showingsPerDay: 2,
        notes: 'Ưu tiên phòng lớn',
      });
      const scheduledReq = await insertShowtimeRequest({
        movieId,
        dateFrom: '2026-12-17',
        dateTo: '2026-12-18',
        status: 'SCHEDULED',
      });

      const draft = await service.handoffAcceptedRequest(adminAId, acceptedReq);
      assert.equal(draft.requestId, acceptedReq);
      assert.equal(draft.movieId, movieId);
      assert.equal(draft.movieTitle, 'Phim Lập Lịch');
      assert.equal(draft.distributorName, 'Handoff Studio');
      assert.equal(draft.dateFrom, '2026-12-15');
      assert.equal(draft.dateTo, '2026-12-16');
      assert.deepEqual(draft.preferredTimes, ['19:00', '21:30']);
      assert.equal(draft.screeningsPerDay, 2);
      assert.equal(draft.status, 'ACCEPTED');
      assert.equal(draft.cleaningMinutesDefault, 15);
      assert.equal(draft.roomAvailability.length, 1);
      assert.equal(draft.roomAvailability[0]!.roomId, roomId);
      assert.deepEqual(draft.scheduledShowtimes, []);

      // Confirm zero writes occurred during handoff
      assert.equal(
        (await pool.query('SELECT count(*)::int AS cnt FROM showtimes')).rows[0]!.cnt,
        0,
      );
      assert.equal((await service.getShowtimeRequest(acceptedReq)).status, 'ACCEPTED');

      await assert.rejects(
        service.handoffAcceptedRequest(adminAId, pendingReq),
        isApprovalError(409, 'REQUEST_NOT_ACCEPTED'),
      );
      await assert.rejects(
        service.handoffAcceptedRequest(adminAId, scheduledReq),
        isApprovalError(409, 'REQUEST_NOT_ACCEPTED'),
      );
      await assert.rejects(
        service.handoffAcceptedRequest(adminAId, '999999'),
        isApprovalError(404, 'SHOWTIME_REQUEST_NOT_FOUND'),
      );

      // If movie becomes REJECTED after request was ACCEPTED -> 422 MOVIE_NOT_APPROVED
      await pool.query(
        `UPDATE movies SET status = 'REJECTED', rejection_reason = 'Thu hồi' WHERE id = $1`,
        [movieId],
      );
      await assert.rejects(
        service.handoffAcceptedRequest(adminAId, acceptedReq),
        isApprovalError(422, 'MOVIE_NOT_APPROVED'),
      );

      // Restore movie APPROVED, suspend distributor user -> 403 DISTRIBUTOR_NOT_ACTIVE
      await pool.query(
        `UPDATE movies SET status = 'APPROVED', rejection_reason = NULL WHERE id = $1`,
        [movieId],
      );
      await pool.query(`UPDATE users SET status = 'SUSPENDED' WHERE id = $1`, [distId]);
      await assert.rejects(
        service.handoffAcceptedRequest(adminAId, acceptedReq),
        isApprovalError(403, 'DISTRIBUTOR_NOT_ACTIVE'),
      );
    });
  });
}
