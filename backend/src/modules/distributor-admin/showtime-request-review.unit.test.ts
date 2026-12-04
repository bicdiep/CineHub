import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { Pool, PoolClient } from 'pg';
import { ApprovalController } from './approval.controller.js';
import { ApprovalPolicy, formatIsoDateDdMmYyyy, parsePreferredTimes } from './approval.policy.js';
import { PgApprovalRepository } from './approval.repository.js';
import type {
  AuditLogEntry,
  IApprovalRepository,
  LockedShowtimeRequestRow,
  NotificationEntry,
} from './approval.repository.js';
import { approvalErrorHandler, createApprovalRouter } from './approval.routes.js';
import type { ApprovalAuthGuards } from './approval.routes.js';
import { ApprovalService } from './approval.service.js';
import { ApprovalError } from './approval.types.js';
import type {
  AdminShowtimeRequestItem,
  IAccountsDistributorAdmin,
  LinkedShowtimeItem,
  MovieAllStatus,
  RoomAvailabilityView,
  ShowtimeDraftContext,
  ShowtimeRequestStatus,
} from './approval.types.js';
import {
  DEFAULT_CLEANING_MINUTES,
  MAX_OCCUPIED_SLOTS_PER_ROOM,
  PgSchedulingReadGateway,
} from './scheduling-gateway.js';
import type { IApprovalSchedulingGateway } from './scheduling-gateway.js';

const isApprovalError = (status: number, code: string) => (err: unknown) =>
  err instanceof ApprovalError && err.status === status && err.code === code;

describe('parsePreferredTimes & formatIsoDateDdMmYyyy (UC19 C5/C6)', () => {
  test('handles null, blank, JSON empty array/object/null, dirty JSON array, JSON string, delimited text, plain text, and deduplication', () => {
    assert.deepEqual(parsePreferredTimes(null), []);
    assert.deepEqual(parsePreferredTimes(undefined), []);
    assert.deepEqual(parsePreferredTimes(''), []);
    assert.deepEqual(parsePreferredTimes('   \t\n  '), []);
    assert.deepEqual(parsePreferredTimes('null'), []);
    assert.deepEqual(parsePreferredTimes('[]'), []);
    assert.deepEqual(parsePreferredTimes('{}'), []);
    assert.deepEqual(parsePreferredTimes('{"times":["18:00"]}'), []);
    assert.deepEqual(parsePreferredTimes('["18:00", "", "   ", null, 123, " 20:30 ", "18:00"]'), [
      '18:00',
      '20:30',
    ]);
    assert.deepEqual(parsePreferredTimes('"18:00, 20:30; 18:00"'), ['18:00', '20:30']);
    assert.deepEqual(parsePreferredTimes('""'), []);
    assert.deepEqual(parsePreferredTimes('18:00, 20:30; 21:45\n18:00\r\n20:30'), [
      '18:00',
      '20:30',
      '21:45',
    ]);
    assert.deepEqual(parsePreferredTimes('[invalid json, 19:00'), ['[invalid json', '19:00']);
    assert.deepEqual(parsePreferredTimes('Tối thứ 6 - Chủ nhật'), ['Tối thứ 6 - Chủ nhật']);
  });

  test('formats YYYY-MM-DD as DD/MM/YYYY purely by string splitting without Date TZ shift', () => {
    assert.equal(formatIsoDateDdMmYyyy('2026-12-05'), '05/12/2026');
    assert.equal(formatIsoDateDdMmYyyy('2027-01-01'), '01/01/2027');
    assert.equal(formatIsoDateDdMmYyyy('raw-value'), 'raw-value');
  });
});

describe('ApprovalPolicy UC19 rules (SAD v1.1 §4.1.2, §4.4, §4.5)', () => {
  const policy: ApprovalPolicy = new ApprovalPolicy();

  test('parses showtime request list PageRequest and rejects unknown/legacy limit query params', () => {
    assert.deepEqual(policy.parseListShowtimeRequestsQuery({}), {
      status: 'PENDING',
      page: 1,
      size: 20,
    });
    assert.deepEqual(
      policy.parseListShowtimeRequestsQuery({ status: 'SCHEDULED', page: '3', size: '15' }),
      { status: 'SCHEDULED', page: 3, size: 15 },
    );
    assert.throws(
      () => policy.parseListShowtimeRequestsQuery({ limit: '10' }),
      isApprovalError(400, 'VALIDATION_ERROR'),
    );
    assert.throws(
      () => policy.parseListShowtimeRequestsQuery({ status: 'APPROVED' }),
      isApprovalError(400, 'VALIDATION_ERROR'),
    );
    assert.throws(
      () => policy.parseListShowtimeRequestsQuery({ page: '0', size: '101' }),
      isApprovalError(400, 'VALIDATION_ERROR'),
    );
  });

  test('validates ACCEPT / REJECT decision body strictly (rejects APPROVE, COUNTER_PROPOSE, blank reason)', () => {
    assert.deepEqual(
      policy.validateShowtimeRequestDecision({ action: 'ACCEPT', reason: 'ignored' }),
      { action: 'ACCEPT', rejectionReason: null },
    );
    assert.deepEqual(
      policy.validateShowtimeRequestDecision({
        action: 'REJECT',
        reason: '  Lịch phòng đã kín trong dịp lễ  ',
      }),
      { action: 'REJECT', rejectionReason: 'Lịch phòng đã kín trong dịp lễ' },
    );
    assert.throws(
      () => policy.validateShowtimeRequestDecision({ action: 'REJECT', reason: '   ' }),
      isApprovalError(400, 'REJECTION_REASON_MANDATORY'),
    );
    assert.throws(
      () => policy.validateShowtimeRequestDecision({ action: 'REJECT' }),
      isApprovalError(400, 'REJECTION_REASON_MANDATORY'),
    );
    for (const bad of [
      { action: 'APPROVE' },
      { action: 'COUNTER_PROPOSE' },
      { action: 'ACCEPT', extra: true },
      { action: 'REJECT', reason: 'x'.repeat(2001) },
    ]) {
      assert.throws(
        () => policy.validateShowtimeRequestDecision(bad),
        isApprovalError(400, 'VALIDATION_ERROR'),
      );
    }
  });

  test('enforces review preconditions for ACCEPT (A3 + SAD §4.1.2) while allowing REJECT on stuck PENDING requests', () => {
    const baseLocked: LockedShowtimeRequestRow = {
      id: '41',
      movie_id: '10',
      movie_title: 'Phim Thử Nghiệm',
      movie_status: 'APPROVED',
      distributor_id: '5',
      distributor_status: 'ACTIVE',
      distributor_account_status: 'ACTIVE',
      date_from: '2026-12-10',
      date_to: '2026-12-15',
      status: 'PENDING',
    };

    assert.throws(
      () => policy.assertShowtimeRequestReviewable(null, 'ACCEPT'),
      isApprovalError(404, 'SHOWTIME_REQUEST_NOT_FOUND'),
    );
    for (const doneStatus of ['ACCEPTED', 'REJECTED', 'SCHEDULED'] as const) {
      assert.throws(
        () =>
          policy.assertShowtimeRequestReviewable({ ...baseLocked, status: doneStatus }, 'ACCEPT'),
        isApprovalError(409, 'ALREADY_REVIEWED'),
      );
      assert.throws(
        () =>
          policy.assertShowtimeRequestReviewable({ ...baseLocked, status: doneStatus }, 'REJECT'),
        isApprovalError(409, 'ALREADY_REVIEWED'),
      );
    }

    // UC19 A3: non-APPROVED movie blocks ACCEPT with 422, but allows REJECT
    for (const badMovieStatus of ['DRAFT', 'PENDING', 'REJECTED'] as const) {
      const row = { ...baseLocked, movie_status: badMovieStatus };
      assert.throws(
        () => policy.assertShowtimeRequestReviewable(row, 'ACCEPT'),
        isApprovalError(422, 'MOVIE_NOT_APPROVED'),
      );
      assert.doesNotThrow(() => policy.assertShowtimeRequestReviewable(row, 'REJECT'));
    }

    // SAD §4.1.2: suspended/banned user OR non-ACTIVE/missing profile blocks ACCEPT with 403, allows REJECT
    for (const inactiveRow of [
      { ...baseLocked, distributor_account_status: 'SUSPENDED' as const },
      { ...baseLocked, distributor_account_status: 'BANNED' as const },
      { ...baseLocked, distributor_status: 'PENDING_APPROVAL' as const },
      { ...baseLocked, distributor_status: 'REJECTED' as const },
      { ...baseLocked, distributor_status: null },
    ]) {
      assert.throws(
        () => policy.assertShowtimeRequestReviewable(inactiveRow, 'ACCEPT'),
        isApprovalError(403, 'DISTRIBUTOR_NOT_ACTIVE'),
      );
      assert.doesNotThrow(() => policy.assertShowtimeRequestReviewable(inactiveRow, 'REJECT'));
    }
  });

  test('enforces handoff preconditions (404, 409 REQUEST_NOT_ACCEPTED, 422 MOVIE_NOT_APPROVED, 403 DISTRIBUTOR_NOT_ACTIVE)', () => {
    const acceptedItem: AdminShowtimeRequestItem = {
      id: '41',
      movieId: '10',
      movieTitle: 'Phim Đã Duyệt',
      movieDurationMin: 115,
      moviePosterUrl: '/uploads/posters/10.jpg',
      movieStatus: 'APPROVED',
      distributorId: '5',
      distributorName: 'Sao Mai Studio',
      distributorEmail: 'dist@example.test',
      distributorStatus: 'ACTIVE',
      distributorAccountStatus: 'ACTIVE',
      distributorActive: true,
      dateFrom: '2026-12-10',
      dateTo: '2026-12-15',
      preferredTimes: ['18:00', '20:30'],
      screeningsPerDay: 3,
      notes: null,
      status: 'ACCEPTED',
      rejectionReason: null,
      reviewedBy: '1',
      reviewedByName: 'Admin',
      reviewedAt: '2026-12-04T15:00:00.000+07:00',
      createdAt: '2026-12-04T10:00:00.000+07:00',
      scheduledShowtimeCount: 0,
    };

    assert.doesNotThrow(() => policy.assertShowtimeRequestHandoffable(acceptedItem));
    assert.throws(
      () => policy.assertShowtimeRequestHandoffable(null),
      isApprovalError(404, 'SHOWTIME_REQUEST_NOT_FOUND'),
    );
    for (const status of ['PENDING', 'REJECTED', 'SCHEDULED'] as const) {
      assert.throws(
        () => policy.assertShowtimeRequestHandoffable({ ...acceptedItem, status }),
        isApprovalError(409, 'REQUEST_NOT_ACCEPTED'),
      );
    }
    assert.throws(
      () => policy.assertShowtimeRequestHandoffable({ ...acceptedItem, movieStatus: 'REJECTED' }),
      isApprovalError(422, 'MOVIE_NOT_APPROVED'),
    );
    assert.throws(
      () =>
        policy.assertShowtimeRequestHandoffable({
          ...acceptedItem,
          distributorAccountStatus: 'SUSPENDED',
          distributorActive: false,
        }),
      isApprovalError(403, 'DISTRIBUTOR_NOT_ACTIVE'),
    );
  });
});

describe('PgApprovalRepository & PgSchedulingReadGateway SQL contracts (UC19)', () => {
  test('PgApprovalRepository selects date::text, COALESCE distributor name, omits release_date, and locks sr/m/u only', async () => {
    const repo = new PgApprovalRepository();
    const fakeDb = {
      async query(sql: string) {
        if (sql.includes('FROM showtime_requests sr') && sql.includes('FILTER (WHERE sr.status')) {
          return { rows: [{ pending: '1', accepted: '2', scheduled: '3', rejected: '4' }] };
        }
        if (sql.includes('FROM showtime_requests sr')) {
          assert.equal(sql.includes('release_date'), false, 'must not select movies.release_date');
          assert.match(sql, /sr\.date_from::text\s+AS\s+date_from/i);
          assert.match(sql, /sr\.date_to::text\s+AS\s+date_to/i);
          assert.match(sql, /COALESCE\(dp\.company_name,\s*u\.full_name\)/i);
          return {
            rows: [
              {
                id: '55',
                movie_id: '12',
                movie_title: 'Đêm Trắng',
                movie_duration_min: 108,
                movie_poster_path: 'javascript:alert(1)',
                movie_status: 'APPROVED',
                distributor_id: '7',
                distributor_name: 'Fallback Full Name',
                distributor_email: 'dist7@example.test',
                distributor_status: null,
                distributor_account_status: 'ACTIVE',
                date_from: '2026-12-10',
                date_to: '2026-12-12',
                preferred_times: '["18:00", "", null, "20:30", "18:00"]',
                showings_per_day: 2,
                notes: 'Ưu tiên phòng IMAX',
                status: 'PENDING',
                reject_reason: null,
                reviewed_by: null,
                reviewed_by_name: null,
                reviewed_at: null,
                created_at: new Date('2026-12-04T02:00:00.000Z'),
                scheduled_showtime_count: '0',
              },
            ],
          };
        }
        throw new Error('Unexpected SQL: ' + sql);
      },
    } as unknown as Pool;

    const { items, counts } = await repo.listShowtimeRequests(fakeDb, 'PENDING', 20, 0);
    assert.equal(items.length, 1);
    const item = items[0]!;
    assert.equal('releaseDate' in (item as unknown as Record<string, unknown>), false);
    assert.equal(item.moviePosterUrl, null);
    assert.equal(item.distributorName, 'Fallback Full Name');
    assert.equal(item.distributorStatus, null);
    assert.equal(item.distributorAccountStatus, 'ACTIVE');
    assert.equal(item.distributorActive, false);
    assert.equal(item.dateFrom, '2026-12-10');
    assert.equal(item.dateTo, '2026-12-12');
    assert.deepEqual(item.preferredTimes, ['18:00', '20:30']);
    assert.equal(item.screeningsPerDay, 2);
    assert.equal(item.createdAt, '2026-12-04T09:00:00.000+07:00');
    assert.deepEqual(counts, { PENDING: 1, ACCEPTED: 2, SCHEDULED: 3, REJECTED: 4 });

    // Lock query must lock sr FOR UPDATE and m, u FOR SHARE — never outer-joined dp
    const lockTx = {
      async query(sql: string) {
        assert.match(sql, /FOR UPDATE OF sr FOR SHARE OF m,\s*u/i);
        assert.equal(/OF\s+[^;]*\bdp\b/i.test(sql), false, 'must never lock outer-joined dp');
        assert.match(sql, /sr\.date_from::text/i);
        assert.match(sql, /sr\.date_to::text/i);
        return { rows: [] };
      },
    } as unknown as PoolClient;
    assert.equal(await repo.lockShowtimeRequestForReview(lockTx, '55'), null);

    // Update query must use reject_reason, omit updated_at, and guard WHERE status = 'PENDING'
    const reviewedAt = new Date('2026-12-04T07:00:00.000Z');
    const updateTx = {
      async query(sql: string, params: unknown[]) {
        assert.match(sql, /UPDATE\s+showtime_requests/i);
        assert.match(sql, /reject_reason\s*=\s*\$3/i);
        assert.equal(sql.includes('updated_at'), false, 'showtime_requests has no updated_at');
        assert.match(sql, /WHERE\s+id\s*=\s*\$1\s+AND\s+status\s*=\s*'PENDING'/i);
        assert.match(sql, /RETURNING\s+reviewed_at/i);
        assert.deepEqual(params, ['55', 'REJECTED', 'Kín lịch', '1']);
        return { rows: [{ reviewed_at: reviewedAt }] };
      },
    } as unknown as PoolClient;
    assert.deepEqual(
      await repo.updateShowtimeRequestDecision(updateTx, '55', 'REJECTED', 'Kín lịch', '1'),
      { reviewedAt },
    );
  });

  test('PgSchedulingReadGateway uses 2 queries, defaults cleaning_minutes to 15, flags truncation, and handles 0 active rooms', async () => {
    let queryCount = 0;
    const emptyRoomsPool = {
      async query() {
        queryCount += 1;
        return {
          rows: [
            {
              room_id: null,
              room_name: null,
              screen_type: null,
              cleaning_minutes_value: null,
            },
          ],
        };
      },
    } as unknown as Pool;

    const emptyGateway = new PgSchedulingReadGateway(emptyRoomsPool);
    const emptyRes = await emptyGateway.findAllActiveRoomsAvailability({
      dateFrom: '2026-12-10',
      dateTo: '2026-12-12',
    });
    assert.equal(queryCount, 1);
    assert.equal(emptyRes.cleaningMinutesDefault, DEFAULT_CLEANING_MINUTES);
    assert.deepEqual(emptyRes.rooms, []);

    let batchQueries = 0;
    const populatedPool = {
      async query(sql: string, params?: unknown[]) {
        batchQueries += 1;
        if (batchQueries === 1) {
          return {
            rows: [
              {
                room_id: '1',
                room_name: 'Phòng 1',
                screen_type: '2D',
                cleaning_minutes_value: '20',
              },
              {
                room_id: '2',
                room_name: 'Phòng 2',
                screen_type: 'IMAX',
                cleaning_minutes_value: '20',
              },
            ],
          };
        }
        assert.match(sql, /ROW_NUMBER\(\)\s+OVER\s*\(PARTITION BY sh\.room_id/i);
        assert.match(sql, /COUNT\(\*\)\s+OVER\s*\(PARTITION BY sh\.room_id\)/i);
        assert.match(sql, /GREATEST\(/i);
        assert.match(sql, /AT TIME ZONE 'Asia\/Ho_Chi_Minh'/i);
        assert.deepEqual(params, ['2026-12-10', '2026-12-12', MAX_OCCUPIED_SLOTS_PER_ROOM]);
        return {
          rows: [
            {
              showtime_id: '101',
              room_id: '1',
              movie_id: '9',
              movie_title: 'Phim Khuya',
              start_time: new Date('2026-12-09T16:00:00.000Z'), // 23:00+07:00
              film_end_time: new Date('2026-12-09T18:00:00.000Z'), // 01:00+07:00 next day
              occupied_until: new Date('2026-12-09T18:15:00.000Z'), // 01:15+07:00 next day
              cleaning_minutes: 15,
              total_slots_in_range: 205,
            },
          ],
        };
      },
    } as unknown as Pool;

    const gateway = new PgSchedulingReadGateway(populatedPool);
    const result = await gateway.findAllActiveRoomsAvailability({
      dateFrom: '2026-12-10',
      dateTo: '2026-12-12',
    });
    assert.equal(batchQueries, 2);
    assert.equal(result.cleaningMinutesDefault, 20);
    assert.equal(result.rooms.length, 2);
    assert.equal(result.rooms[0]!.roomId, '1');
    assert.equal(result.rooms[0]!.totalSlotsInRange, 205);
    assert.equal(result.rooms[0]!.truncated, true);
    assert.equal(result.rooms[0]!.slots[0]!.startTime, '2026-12-09T23:00:00.000+07:00');
    assert.equal(result.rooms[0]!.slots[0]!.filmEndTime, '2026-12-10T01:00:00.000+07:00');
    assert.equal(result.rooms[0]!.slots[0]!.occupiedUntil, '2026-12-10T01:15:00.000+07:00');
    assert.equal(result.rooms[1]!.roomId, '2');
    assert.deepEqual(result.rooms[1]!.slots, []);
    assert.equal(result.rooms[1]!.totalSlotsInRange, 0);
    assert.equal(result.rooms[1]!.truncated, false);

    // Invalid date range rejected before querying DB
    await assert.rejects(
      gateway.findAllActiveRoomsAvailability({ dateFrom: '2026-12-15', dateTo: '2026-12-10' }),
      isApprovalError(400, 'VALIDATION_ERROR'),
    );
    await assert.rejects(
      gateway.findRoomAvailability('1', { dateFrom: '2026-02-30', dateTo: '2026-03-01' }),
      isApprovalError(400, 'VALIDATION_ERROR'),
    );
  });
});

describe('ApprovalController & ApprovalService UC19 HTTP orchestration', () => {
  const events: string[] = [];
  const recordedNotifications: NotificationEntry[] = [];
  const recordedAudits: AuditLogEntry[] = [];
  let reqStatus: ShowtimeRequestStatus = 'PENDING';
  let movieStatus: MovieAllStatus = 'APPROVED';
  let distActive = true;
  let rejectReason: string | null = null;
  let dateFrom = '2026-12-10';
  let dateTo = '2026-12-14';
  let forceStaleUpdate = false;
  let failNotification = false;
  let server: Server;
  let baseUrl = '';

  const sampleRooms: RoomAvailabilityView[] = [
    {
      roomId: '1',
      roomName: 'Phòng 1',
      screenType: '2D',
      slots: [],
      totalSlotsInRange: 0,
      truncated: false,
    },
  ];
  const sampleLinked: LinkedShowtimeItem[] = [];

  const txMarker = {
    async query(sql: string) {
      const token = sql.trim().split(/\s+/)[0]!.toUpperCase();
      if (token === 'BEGIN' || token === 'COMMIT' || token === 'ROLLBACK') {
        events.push(`TX:${token}`);
      }
      return { rows: [] };
    },
    release() {
      events.push('TX:RELEASE');
    },
  } as unknown as PoolClient;

  const fakePool = {
    async connect() {
      events.push('POOL:CONNECT');
      return txMarker;
    },
  } as unknown as Pool;

  const fakeAccountsGateway: IAccountsDistributorAdmin = {
    async setDistributorStatus() {
      throw new Error('Not used in UC19');
    },
  };

  function currentRequestItem(): AdminShowtimeRequestItem {
    return {
      id: '88',
      movieId: '25',
      movieTitle: 'Chuyến Tàu Đêm',
      movieDurationMin: 118,
      moviePosterUrl: '/uploads/posters/25.jpg',
      movieStatus,
      distributorId: '12',
      distributorName: 'Sao Mai Studio',
      distributorEmail: 'dist@example.test',
      distributorStatus: distActive ? 'ACTIVE' : 'REJECTED',
      distributorAccountStatus: distActive ? 'ACTIVE' : 'SUSPENDED',
      distributorActive: distActive,
      dateFrom,
      dateTo,
      preferredTimes: ['18:00', '20:30'],
      screeningsPerDay: 3,
      notes: 'Ưu tiên tối cuối tuần',
      status: reqStatus,
      rejectionReason: rejectReason,
      reviewedBy: reqStatus === 'PENDING' ? null : '1',
      reviewedByName: reqStatus === 'PENDING' ? null : 'Admin',
      reviewedAt: reqStatus === 'PENDING' ? null : '2026-12-04T15:00:00.000+07:00',
      createdAt: '2026-12-04T10:00:00.000+07:00',
      scheduledShowtimeCount: 0,
    };
  }

  const fakeRepo: IApprovalRepository = {
    async listDistributors() {
      return { items: [], counts: { PENDING_APPROVAL: 0, ACTIVE: 0, REJECTED: 0 } };
    },
    async findDistributorById() {
      return null;
    },
    async lockDistributorForReview() {
      return null;
    },
    async listMoviesForReview() {
      return { items: [], counts: { PENDING: 0, APPROVED: 0, REJECTED: 0 } };
    },
    async findMovieForReviewById() {
      return null;
    },
    async lockMovieForReview() {
      return null;
    },
    async updateMovieDecision() {
      return undefined;
    },
    async listShowtimeRequests(_db, status, size, offset) {
      events.push(`REPO:listShowtimeRequests(${status},${size},${offset})`);
      const item = currentRequestItem();
      return {
        items: item.status === status ? [item] : [],
        counts: {
          PENDING: item.status === 'PENDING' ? 1 : 0,
          ACCEPTED: item.status === 'ACCEPTED' ? 1 : 0,
          SCHEDULED: item.status === 'SCHEDULED' ? 1 : 0,
          REJECTED: item.status === 'REJECTED' ? 1 : 0,
        },
      };
    },
    async findShowtimeRequestById(_db, requestId) {
      return requestId === '88' ? currentRequestItem() : null;
    },
    async findLinkedShowtimesByRequestId(_db, requestId) {
      return requestId === '88' ? sampleLinked : [];
    },
    async lockShowtimeRequestForReview(tx, requestId) {
      assert.equal(tx, txMarker);
      events.push(`REPO:lockShowtimeRequestForReview(${requestId})`);
      if (requestId !== '88') return null;
      return {
        id: '88',
        movie_id: '25',
        movie_title: 'Chuyến Tàu Đêm',
        movie_status: movieStatus,
        distributor_id: '12',
        distributor_status: distActive ? 'ACTIVE' : 'REJECTED',
        distributor_account_status: distActive ? 'ACTIVE' : 'SUSPENDED',
        date_from: dateFrom,
        date_to: dateTo,
        status: reqStatus,
      };
    },
    async updateShowtimeRequestDecision(tx, requestId, status, reason) {
      assert.equal(tx, txMarker);
      events.push(`REPO:updateShowtimeRequestDecision(${requestId},${status})`);
      if (forceStaleUpdate || reqStatus !== 'PENDING') return undefined;
      reqStatus = status;
      rejectReason = reason;
      return { reviewedAt: new Date('2026-12-04T08:00:00.000Z') };
    },
    async insertAuditLog(tx, entry) {
      assert.equal(tx, txMarker);
      events.push(`REPO:insertAuditLog(${entry.action})`);
      recordedAudits.push(entry);
    },
    async insertNotification(tx, entry) {
      assert.equal(tx, txMarker);
      events.push(`REPO:insertNotification(${entry.type})`);
      if (failNotification) {
        throw new Error('simulated notification failure');
      }
      recordedNotifications.push(entry);
    },
  };

  const policy: ApprovalPolicy = new ApprovalPolicy();
  const fakeGateway: IApprovalSchedulingGateway = {
    async findRoomAvailability() {
      return sampleRooms[0]!;
    },
    async findAllActiveRoomsAvailability(range) {
      events.push(`GW:findAllActiveRoomsAvailability(${range.dateFrom},${range.dateTo})`);
      return { cleaningMinutesDefault: 15, rooms: sampleRooms };
    },
    async handoffAcceptedRequest(requestId, actor): Promise<ShowtimeDraftContext> {
      events.push(`GW:handoffAcceptedRequest(${requestId},${actor.userId})`);
      const item = await fakeRepo.findShowtimeRequestById(fakePool, requestId);
      policy.assertShowtimeRequestHandoffable(item);
      return {
        requestId: item.id,
        movieId: item.movieId,
        movieTitle: item.movieTitle,
        movieDurationMin: item.movieDurationMin,
        moviePosterUrl: item.moviePosterUrl,
        distributorId: item.distributorId,
        distributorName: item.distributorName,
        dateFrom: item.dateFrom,
        dateTo: item.dateTo,
        preferredTimes: item.preferredTimes,
        screeningsPerDay: item.screeningsPerDay,
        notes: item.notes,
        status: 'ACCEPTED',
        reviewedBy: item.reviewedBy,
        reviewedByName: item.reviewedByName,
        reviewedAt: item.reviewedAt,
        cleaningMinutesDefault: 15,
        roomAvailability: sampleRooms,
        scheduledShowtimes: sampleLinked,
      };
    },
  };

  const fakeGuards: ApprovalAuthGuards = {
    authenticate(req: Request, _res: Response, next: NextFunction) {
      req.auth = { userId: '1', jti: 'jti-1', role: 'ADMIN', distributorStatus: null };
      next();
    },
    requireCsrf(_req: Request, _res: Response, next: NextFunction) {
      next();
    },
    requireRole() {
      return (_req: Request, _res: Response, next: NextFunction) => next();
    },
  };

  before(async () => {
    const service = new ApprovalService(
      fakePool,
      fakeRepo,
      fakeAccountsGateway,
      policy,
      fakeGateway,
    );
    const controller = new ApprovalController(service);
    const app = express();
    app.use(express.json());
    app.use('/api/v1', createApprovalRouter(controller, fakeGuards));
    app.use(approvalErrorHandler);
    app.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      void _next;
      res.status(500).json({ error: { code: 'INTERNAL_ERROR' } });
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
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

  test('GET /admin/showtime-requests & /:id return SAD Page<T> and detail with roomAvailability + Cache-Control: no-store', async () => {
    events.length = 0;
    reqStatus = 'PENDING';
    movieStatus = 'APPROVED';
    distActive = true;

    const listRes = await fetch(`${baseUrl}/api/v1/admin/showtime-requests`);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.headers.get('cache-control'), 'no-store');
    const listBody = await listRes.json();
    assert.equal(listBody.page, 1);
    assert.equal(listBody.size, 20);
    assert.equal(listBody.totalItems, 1);
    assert.deepEqual(listBody.counts, { PENDING: 1, ACCEPTED: 0, SCHEDULED: 0, REJECTED: 0 });
    assert.equal(listBody.items[0].id, '88');
    assert.equal(listBody.items[0].screeningsPerDay, 3);

    const legacyLimit = await fetch(`${baseUrl}/api/v1/admin/showtime-requests?limit=10`);
    assert.equal(legacyLimit.status, 400);
    assert.equal((await legacyLimit.json()).error.code, 'VALIDATION_ERROR');

    const detailRes = await fetch(`${baseUrl}/api/v1/admin/showtime-requests/88`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.headers.get('cache-control'), 'no-store');
    const detailBody = await detailRes.json();
    assert.equal(detailBody.data.cleaningMinutesDefault, 15);
    assert.equal(detailBody.data.roomAvailability.length, 1);
    assert.deepEqual(detailBody.data.scheduledShowtimes, []);
  });

  test('PATCH /review ACCEPT commits atomically with Vietnamese DD/MM/YYYY notification and enables GET /handoff', async () => {
    events.length = 0;
    recordedAudits.length = 0;
    recordedNotifications.length = 0;
    reqStatus = 'PENDING';
    movieStatus = 'APPROVED';
    distActive = true;
    rejectReason = null;
    dateFrom = '2026-12-10';
    dateTo = '2026-12-14';
    failNotification = false;

    const acceptRes = await fetch(`${baseUrl}/api/v1/admin/showtime-requests/88/review`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'ACCEPT' }),
    });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.headers.get('cache-control'), 'no-store');
    const acceptBody = await acceptRes.json();
    assert.equal(acceptBody.data.status, 'ACCEPTED');
    assert.equal(acceptBody.data.rejectionReason, null);
    assert.deepEqual(events, [
      'POOL:CONNECT',
      'TX:BEGIN',
      'REPO:lockShowtimeRequestForReview(88)',
      'REPO:updateShowtimeRequestDecision(88,ACCEPTED)',
      'REPO:insertAuditLog(SHOWTIME_REQUEST_ACCEPTED)',
      'REPO:insertNotification(SHOWTIME_REQUEST_ACCEPTED)',
      'TX:COMMIT',
      'TX:RELEASE',
    ]);
    assert.equal(recordedAudits[0]!.entityType, 'SHOWTIME_REQUEST');
    assert.match(recordedNotifications[0]!.message, /từ 10\/12\/2026 đến 14\/12\/2026/);

    const handoffRes = await fetch(`${baseUrl}/api/v1/admin/showtime-requests/88/handoff`);
    assert.equal(handoffRes.status, 200);
    assert.equal(handoffRes.headers.get('cache-control'), 'no-store');
    const handoffBody = await handoffRes.json();
    assert.equal(handoffBody.data.requestId, '88');
    assert.equal(handoffBody.data.status, 'ACCEPTED');
    assert.equal(handoffBody.data.cleaningMinutesDefault, 15);
  });

  test('PATCH /review REJECT formats single-day DD/MM/YYYY, rolls back on errors, and enforces stale 409', async () => {
    events.length = 0;
    recordedNotifications.length = 0;
    reqStatus = 'PENDING';
    movieStatus = 'REJECTED';
    distActive = false;
    dateFrom = '2026-12-20';
    dateTo = '2026-12-20';
    failNotification = true;

    const failed = await fetch(`${baseUrl}/api/v1/admin/showtime-requests/88/review`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'REJECT', reason: 'Phim đã bị gỡ.' }),
    });
    assert.equal(failed.status, 500);
    assert.ok(events.includes('TX:ROLLBACK'));

    events.length = 0;
    reqStatus = 'PENDING';
    failNotification = false;
    const rejected = await fetch(`${baseUrl}/api/v1/admin/showtime-requests/88/review`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'REJECT', reason: '  Phim đã bị gỡ.  ' }),
    });
    assert.equal(rejected.status, 200);
    const rejBody = await rejected.json();
    assert.equal(rejBody.data.status, 'REJECTED');
    assert.equal(rejBody.data.rejectionReason, 'Phim đã bị gỡ.');
    assert.match(recordedNotifications[0]!.message, /ngày 20\/12\/2026/);
    assert.match(recordedNotifications[0]!.message, /Lý do: Phim đã bị gỡ\./);

    // Handoff on REJECTED returns 409 REQUEST_NOT_ACCEPTED
    const badHandoff = await fetch(`${baseUrl}/api/v1/admin/showtime-requests/88/handoff`);
    assert.equal(badHandoff.status, 409);
    assert.equal((await badHandoff.json()).error.code, 'REQUEST_NOT_ACCEPTED');

    // Stale update returns 409 ALREADY_REVIEWED with rollback
    events.length = 0;
    reqStatus = 'PENDING';
    movieStatus = 'APPROVED';
    distActive = true;
    forceStaleUpdate = true;
    const stale = await fetch(`${baseUrl}/api/v1/admin/showtime-requests/88/review`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'ACCEPT' }),
    });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).error.code, 'ALREADY_REVIEWED');
    assert.ok(events.includes('TX:ROLLBACK'));
    forceStaleUpdate = false;
  });
});
