import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Pool } from 'pg';
import { PgRoomAdminRepository } from './room-admin.repository.js';
import {
  areSeatLayoutsEqual,
  normalizeRoomUpsertInput,
  parseDatabaseId,
  parseRoomListFilters,
  RoomAdminError,
} from './room-admin.types.js';

describe('SCRUM-122 (UC17): Room & Seat Layout Validation Unit Tests', () => {
  test('accepts official api-specification.md payload with rows, columns, Couple seat and blockedOrAisles', () => {
    const parsed = normalizeRoomUpsertInput({
      name: '  Phòng Chiếu 1  ',
      screenType: '2d',
      rows: 10,
      columns: 12,
      seats: [
        { label: 'A1', row: 'A', column: 1, seatType: 'STANDARD' },
        { label: 'F5', row: 'F', column: 5, seatType: 'VIP' },
        { label: 'J1', row: 'J', column: 1, seatType: 'COUPLE' },
      ],
      blockedOrAisles: ['E1', 'E2'],
    });

    assert.equal(parsed.name, 'Phòng Chiếu 1');
    assert.equal(parsed.screenType, '2D');
    assert.equal(parsed.status, 'ACTIVE');
    assert.equal(parsed.gridRows, 10);
    assert.equal(parsed.gridCols, 12);
    assert.equal(parsed.seats.length, 5);

    const couple = parsed.seats.find((s) => s.label === 'J1');
    assert.ok(couple);
    assert.equal(couple.colSpan, 2);
    assert.equal(couple.gridRow, 10);
    assert.equal(couple.gridCol, 1);
    assert.equal(couple.isBlocked, false);

    const blockedE1 = parsed.seats.find((s) => s.label === 'E1');
    assert.ok(blockedE1);
    assert.equal(blockedE1.isBlocked, true);
    assert.equal(blockedE1.gridRow, 5);
    assert.equal(blockedE1.gridCol, 1);
  });

  test('rejects empty seat map or seat map with only blocked seats (UC17 A4)', () => {
    assert.throws(
      () =>
        normalizeRoomUpsertInput({
          name: 'Phòng Rỗng',
          screenType: '2D',
          gridRows: 3,
          gridCols: 4,
          seats: [],
        }),
      (err) => err instanceof RoomAdminError && err.code === 'EMPTY_SEAT_MAP',
    );

    assert.throws(
      () =>
        normalizeRoomUpsertInput({
          name: 'Phòng Toàn Ghế Khóa',
          screenType: 'IMAX',
          gridRows: 2,
          gridCols: 2,
          seats: [
            {
              rowLabel: 'A',
              seatNumber: 1,
              gridRow: 1,
              gridCol: 1,
              seatType: 'STANDARD',
              isBlocked: true,
            },
          ],
        }),
      (err) => err instanceof RoomAdminError && err.code === 'EMPTY_SEAT_MAP',
    );
  });

  test('rejects duplicate seat labels in the same room (UC17 A4)', () => {
    assert.throws(
      () =>
        normalizeRoomUpsertInput({
          name: 'Phòng Trùng Nhãn',
          screenType: '3D',
          gridRows: 3,
          gridCols: 6,
          seats: [
            { rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'STANDARD' },
            { rowLabel: 'a', seatNumber: 1, gridRow: 1, gridCol: 2, seatType: 'VIP' },
          ],
        }),
      (err) => err instanceof RoomAdminError && err.code === 'DUPLICATE_SEAT_LABEL',
    );
  });

  test('rejects Couple seat overflowing gridCols or overlapping an adjacent seat', () => {
    assert.throws(
      () =>
        normalizeRoomUpsertInput({
          name: 'Phòng Tràn Lưới',
          screenType: '2D',
          gridRows: 2,
          gridCols: 4,
          seats: [{ rowLabel: 'B', seatNumber: 1, gridRow: 2, gridCol: 4, seatType: 'COUPLE' }],
        }),
      (err) => err instanceof RoomAdminError && err.code === 'SEAT_OUT_OF_BOUNDS',
    );

    assert.throws(
      () =>
        normalizeRoomUpsertInput({
          name: 'Phòng Đè Ô',
          screenType: '2D',
          gridRows: 2,
          gridCols: 6,
          seats: [
            { rowLabel: 'B', seatNumber: 1, gridRow: 2, gridCol: 2, seatType: 'COUPLE' },
            { rowLabel: 'B', seatNumber: 2, gridRow: 2, gridCol: 3, seatType: 'STANDARD' },
          ],
        }),
      (err) => err instanceof RoomAdminError && err.code === 'SEAT_GRID_OVERLAP',
    );
  });

  test('validates IDs, list filters, and deterministic layout equality', () => {
    assert.equal(parseDatabaseId('42'), '42');
    assert.throws(
      () => parseDatabaseId('0'),
      (err) => err instanceof RoomAdminError && err.code === 'INVALID_ROOM_ID',
    );
    assert.throws(
      () => parseRoomListFilters({ status: 'DELETED' }),
      (err) => err instanceof RoomAdminError && err.code === 'VALIDATION_ERROR',
    );

    const a = normalizeRoomUpsertInput({
      name: 'R1',
      screenType: '2D',
      gridRows: 2,
      gridCols: 4,
      seats: [
        { rowLabel: 'A', seatNumber: 2, gridRow: 1, gridCol: 2, seatType: 'VIP' },
        { rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'STANDARD' },
      ],
    });
    assert.equal(
      areSeatLayoutsEqual(
        2,
        4,
        [
          {
            rowLabel: 'A',
            seatNumber: 1,
            seatType: 'STANDARD',
            gridRow: 1,
            gridCol: 1,
            colSpan: 1,
            isBlocked: false,
          },
          {
            rowLabel: 'A',
            seatNumber: 2,
            seatType: 'VIP',
            gridRow: 1,
            gridCol: 2,
            colSpan: 1,
            isBlocked: false,
          },
        ],
        {
          ...a,
          seats: [...a.seats].reverse(),
        },
      ),
      true,
    );
  });

  test('rejects invalid explicit seatNumber, gridRow, non-boolean isBlocked, and bad blockedOrAisles', () => {
    assert.throws(
      () =>
        normalizeRoomUpsertInput({
          name: 'Bad SeatNumber',
          screenType: '2D',
          gridRows: 2,
          gridCols: 4,
          seats: [{ rowLabel: 'A', seatNumber: -5, gridRow: 1, gridCol: 1, seatType: 'STANDARD' }],
        }),
      (err) => err instanceof RoomAdminError && err.code === 'VALIDATION_ERROR',
    );

    assert.throws(
      () =>
        normalizeRoomUpsertInput({
          name: 'Bad GridRow',
          screenType: '2D',
          gridRows: 2,
          gridCols: 4,
          seats: [{ rowLabel: 'A', seatNumber: 1, gridRow: 0, gridCol: 1, seatType: 'STANDARD' }],
        }),
      (err) => err instanceof RoomAdminError && err.code === 'VALIDATION_ERROR',
    );

    assert.throws(
      () =>
        normalizeRoomUpsertInput({
          name: 'Bad IsBlocked',
          screenType: '2D',
          gridRows: 2,
          gridCols: 4,
          seats: [
            {
              rowLabel: 'A',
              seatNumber: 1,
              gridRow: 1,
              gridCol: 1,
              seatType: 'STANDARD',
              isBlocked: 'true',
            },
          ],
        }),
      (err) => err instanceof RoomAdminError && err.code === 'VALIDATION_ERROR',
    );

    assert.throws(
      () =>
        normalizeRoomUpsertInput({
          name: 'Blocked Out Of Bounds',
          screenType: '2D',
          gridRows: 2,
          gridCols: 4,
          seats: [{ rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'STANDARD' }],
          blockedOrAisles: ['Z99'],
        }),
      (err) => err instanceof RoomAdminError && err.code === 'SEAT_OUT_OF_BOUNDS',
    );

    assert.throws(
      () =>
        normalizeRoomUpsertInput({
          name: 'Blocked Overlaps Couple',
          screenType: '2D',
          gridRows: 2,
          gridCols: 4,
          seats: [{ rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'COUPLE' }],
          blockedOrAisles: ['A2'],
        }),
      (err) => err instanceof RoomAdminError && err.code === 'SEAT_GRID_OVERLAP',
    );
  });

  test('LOW-2: PgRoomAdminRepository formats layout createdAt and upcoming startTime with +07:00 offset (SAD v1.1 §4.0)', async () => {
    const repo = new PgRoomAdminRepository();

    const layoutDb = {
      query: async () => ({
        rows: [
          {
            id: '10',
            version: 1,
            grid_rows: 5,
            grid_cols: 8,
            is_current: true,
            created_at: new Date('2026-12-01T12:00:00.000Z'),
            total_seats: '38',
            blocked_seats: '2',
          },
        ],
      }),
    } as unknown as Pool;
    const history = await repo.listLayoutHistory(layoutDb, '1');
    assert.equal(history.length, 1);
    assert.equal(history[0]!.createdAt, '2026-12-01T19:00:00.000+07:00');
    assert.equal(history[0]!.createdAt.endsWith('+07:00'), true);

    const showtimeDb = {
      query: async () => ({
        rows: [
          {
            id: '501',
            movie_id: '7',
            movie_title: 'Dune',
            start_time: new Date('2026-12-01T12:00:00.000Z'),
            local_date: '2026-12-01',
            local_time: '19:00',
            layout_id: '10',
            sold_count: '2',
            held_count: '0',
            protected_labels: ['A1', 'A2'],
          },
        ],
      }),
    } as unknown as Pool;
    const upcoming = await repo.listUpcomingShowtimes(
      showtimeDb,
      '1',
      new Date('2026-12-01T10:00:00.000Z'),
    );
    assert.equal(upcoming.length, 1);
    assert.equal(upcoming[0]!.startTime, '2026-12-01T19:00:00.000+07:00');
    assert.equal(upcoming[0]!.startTime.endsWith('+07:00'), true);
  });
});
