import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { summarizeCinemaSales } from '../booking-ticketing/booking-sales.read.js';
import type { CinemaSalesRow } from '../booking-ticketing/booking-sales.read.js';
import {
  AdminSalesError,
  parseAdminSalesQuery,
  parseAdminTicketsQuery,
  parseTicketIdParam,
} from './admin-sales.types.js';

const row = (over: Partial<CinemaSalesRow>): CinemaSalesRow => ({
  movie_id: '1',
  movie_title: 'Phim A',
  showtime_id: '10',
  start_time: new Date('2026-12-05T12:00:00Z'),
  room_id: '1',
  room_name: 'R1',
  distributor_id: '10',
  distributor_name: 'Nhà phát hành A',
  sale_date: '2026-12-02',
  seat_type: 'STANDARD',
  tickets: 1,
  revenue: '80000',
  ...over,
});

const salesErrorCode = (query: unknown) => {
  try {
    parseAdminSalesQuery(query);
    return 'OK';
  } catch (error) {
    assert.ok(error instanceof AdminSalesError);
    return error.code;
  }
};

const ticketsErrorCode = (query: unknown) => {
  try {
    parseAdminTicketsQuery(query);
    return 'OK';
  } catch (error) {
    assert.ok(error instanceof AdminSalesError);
    return error.code;
  }
};

describe('UC21 admin sales query parsing', () => {
  test('supports DAY, WEEK, MONTH, YEAR presets in Vietnam time', () => {
    // 2026-12-06 18:00 UTC is 2026-12-07 01:00+07 (Monday)
    const mon = new Date('2026-12-06T18:00:00Z');
    assert.deepEqual(parseAdminSalesQuery({ period: 'DAY' }, mon), {
      from: '2026-12-07',
      to: '2026-12-07',
      movieId: null,
      roomId: null,
      showtimeId: null,
      distributorId: null,
      ticketType: null,
    });
    assert.deepEqual(parseAdminSalesQuery({ period: 'WEEK' }, mon), {
      from: '2026-12-07',
      to: '2026-12-13',
      movieId: null,
      roomId: null,
      showtimeId: null,
      distributorId: null,
      ticketType: null,
    });
    assert.deepEqual(parseAdminSalesQuery({ period: 'MONTH' }, mon), {
      from: '2026-12-01',
      to: '2026-12-31',
      movieId: null,
      roomId: null,
      showtimeId: null,
      distributorId: null,
      ticketType: null,
    });
    assert.deepEqual(parseAdminSalesQuery({ period: 'YEAR' }, mon), {
      from: '2026-01-01',
      to: '2026-12-31',
      movieId: null,
      roomId: null,
      showtimeId: null,
      distributorId: null,
      ticketType: null,
    });
  });

  test('rejects invalid periods and malformed IDs', () => {
    assert.equal(salesErrorCode({ from: '2026-12-01', to: '2026-12-01', roomId: '2' }), 'OK');
    assert.equal(salesErrorCode({ from: '2026-12-08', to: '2026-12-01' }), 'INVALID_PERIOD');
    assert.equal(
      salesErrorCode({ period: 'CUSTOM', fromDate: '2026-12-20', toDate: '2026-12-10' }),
      'INVALID_PERIOD',
    );
    assert.equal(salesErrorCode({ period: 'CUSTOM' }), 'VALIDATION_ERROR');
    assert.equal(salesErrorCode({ from: '2026-12-01' }), 'VALIDATION_ERROR');
    assert.equal(salesErrorCode({ roomId: '1 OR 1=1' }), 'VALIDATION_ERROR');
    assert.equal(salesErrorCode({ period: 'DECADE' }), 'VALIDATION_ERROR');
    assert.equal(salesErrorCode({ unknownKey: 'abc' }), 'VALIDATION_ERROR');
  });
});

describe('UC21 cinema sales summary', () => {
  const rows = [
    row({ room_id: '1', room_name: 'R1', tickets: 2, revenue: '160000' }),
    row({
      room_id: '2',
      room_name: 'R2',
      showtime_id: '11',
      sale_date: '2026-12-01',
      seat_type: 'VIP',
      tickets: 1,
      revenue: '120000',
    }),
    row({
      movie_id: '2',
      movie_title: 'Phim B',
      distributor_id: '11',
      distributor_name: 'Nhà phát hành B',
      room_id: '2',
      room_name: 'R2',
      showtime_id: '20',
      start_time: new Date('2026-12-03T12:00:00Z'),
      seat_type: 'COUPLE',
      tickets: 1,
      revenue: '9007199254740993',
    }),
  ];

  test('computes byMovie, byRoom, byDate, byTicketType with BIGINT precision', () => {
    const summary = summarizeCinemaSales(rows, {
      movieId: null,
      roomId: null,
      showtimeId: null,
      distributorId: null,
      ticketType: null,
    });
    assert.deepEqual(summary.totals, { tickets: 4, revenue: '9007199255020993' });
    assert.deepEqual(
      summary.byMovie.map((m) => m.title),
      ['Phim A', 'Phim B'],
    );
    assert.deepEqual(
      summary.byRoom.map((r) => [r.roomName, r.tickets, r.revenue]),
      [
        ['R2', 2, '9007199254860993'],
        ['R1', 2, '160000'],
      ],
    );
    assert.equal(summary.options.rooms.length, 2);
    assert.equal(summary.options.movies.length, 2);
  });

  test('roomId filter narrows totals while keeping filter options complete', () => {
    const summary = summarizeCinemaSales(rows, {
      movieId: null,
      roomId: '1',
      showtimeId: null,
      distributorId: null,
      ticketType: null,
    });
    assert.deepEqual(summary.totals, { tickets: 2, revenue: '160000' });
    assert.equal(summary.byRoom.length, 1);
    assert.equal(summary.options.rooms.length, 2);
    assert.equal(summary.options.movies.length, 2);
  });

  test('ticket count defines best-selling order and distributor and ticket-type filters narrow totals', () => {
    const rowsWithDistributor = [
      row({ movie_id: '1', tickets: 1, revenue: '200000' }),
      row({
        movie_id: '2',
        movie_title: 'Phim B',
        distributor_id: '11',
        distributor_name: 'Nhà phát hành B',
        seat_type: 'VIP',
        tickets: 2,
        revenue: '160000',
      }),
    ];
    const summary = summarizeCinemaSales(rowsWithDistributor, {
      movieId: null,
      roomId: null,
      showtimeId: null,
      distributorId: null,
      ticketType: null,
    });
    assert.equal(summary.byMovie[0]?.title, 'Phim B');
    const filtered = summarizeCinemaSales(rowsWithDistributor, {
      movieId: null,
      roomId: null,
      showtimeId: null,
      distributorId: '11',
      ticketType: 'VIP',
    });
    assert.deepEqual(filtered.totals, { tickets: 2, revenue: '160000' });
  });
});

describe('UC25 admin tickets query parsing', () => {
  test('defaults to current month, page 1, and 20 items per page', () => {
    assert.deepEqual(
      parseAdminTicketsQuery(
        { keyword: '  CH-BKG  ', status: 'VALID' },
        new Date('2026-12-10T00:00:00Z'),
      ),
      {
        keyword: 'CH-BKG',
        status: 'VALID',
        movieId: null,
        roomId: null,
        showtimeId: null,
        distributorId: null,
        ticketType: null,
        from: '2026-12-01',
        to: '2026-12-31',
        page: 1,
        size: 20,
      },
    );
  });

  test('rejects page size > 20, bad status, and inverted date range', () => {
    assert.equal(ticketsErrorCode({ size: '21' }), 'VALIDATION_ERROR');
    assert.equal(ticketsErrorCode({ status: 'USED' }), 'VALIDATION_ERROR');
    assert.equal(ticketsErrorCode({ from: '2026-12-10', to: '2026-12-01' }), 'INVALID_PERIOD');
    assert.throws(() => parseTicketIdParam('abc'), AdminSalesError);
    assert.equal(parseTicketIdParam('42'), '42');
  });
});
