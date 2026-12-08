import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { summarizeSales } from '../booking-ticketing/booking-sales.read.js';
import type { SalesRow } from '../booking-ticketing/booking-sales.read.js';
import { parseRevenueQuery, RevenueError } from './revenue.types.js';

const row = (over: Partial<SalesRow>): SalesRow => ({
  movie_id: '1',
  movie_title: 'Phim A',
  showtime_id: '10',
  start_time: new Date('2026-12-05T12:00:00Z'),
  room_name: 'R1',
  sale_date: '2026-12-02',
  seat_type: 'STANDARD',
  tickets: 1,
  revenue: '80000',
  ...over,
});

const code = (query: unknown) => {
  try {
    parseRevenueQuery(query);
    return 'OK';
  } catch (error) {
    assert.ok(error instanceof RevenueError);
    return error.code;
  }
};

describe('UC14 revenue period', () => {
  test('defaults to the current month in Vietnam time', () => {
    // 31/01 20:00 UTC is already 01/02 in Vietnam.
    assert.deepEqual(parseRevenueQuery({}, new Date('2028-01-31T20:00:00Z')), {
      from: '2028-02-01',
      to: '2028-02-29',
      movieId: null,
      showtimeId: null,
    });
  });

  test('accepts a single day and rejects bad periods', () => {
    assert.equal(code({ from: '2026-12-01', to: '2026-12-01', movieId: '3' }), 'OK');
    assert.equal(code({ from: '2026-12-02', to: '2026-12-01' }), 'INVALID_PERIOD');
    assert.equal(code({ from: '2026-12-01' }), 'VALIDATION_ERROR');
    assert.equal(code({ from: '2026-02-30', to: '2026-03-01' }), 'VALIDATION_ERROR');
    assert.equal(code({ movieId: '1 OR 1=1' }), 'VALIDATION_ERROR');
    assert.equal(code({ showtimeId: ['1', '2'] }), 'VALIDATION_ERROR');
  });
});

describe('UC14 revenue summary', () => {
  const rows = [
    row({ tickets: 2, revenue: '160000' }),
    row({ sale_date: '2026-12-01', seat_type: 'VIP', revenue: '120000' }),
    row({
      movie_id: '2',
      movie_title: 'Phim B',
      showtime_id: '20',
      start_time: new Date('2026-12-03T12:00:00Z'),
      seat_type: 'COUPLE',
      revenue: '9007199254740993',
    }),
  ];

  test('every breakdown adds up and money keeps BIGINT precision', () => {
    const summary = summarizeSales(rows, { movieId: null, showtimeId: null });
    assert.deepEqual(summary.totals, { tickets: 4, revenue: '9007199255020993' });
    assert.deepEqual(
      summary.byMovie.map((m) => [m.title, m.tickets, m.revenue]),
      [
        ['Phim B', 1, '9007199254740993'],
        ['Phim A', 3, '280000'],
      ],
    );
    assert.deepEqual(
      summary.byDate.map((d) => d.date),
      ['2026-12-01', '2026-12-02'],
    );
    assert.deepEqual(
      summary.byShowtime.map((s) => s.showtimeId),
      ['20', '10'],
    );
    assert.deepEqual(
      summary.byTicketType.map((t) => [t.code, t.tickets]),
      [
        ['STANDARD', 2],
        ['VIP', 1],
        ['COUPLE', 1],
      ],
    );
  });

  test('film and showtime filters keep the filter choices complete', () => {
    const summary = summarizeSales(rows, { movieId: '1', showtimeId: '10' });
    assert.deepEqual(summary.totals, { tickets: 3, revenue: '280000' });
    assert.equal(summary.options.movies.length, 2);
    assert.equal(summary.options.showtimes.length, 2);
  });

  test('no sales gives zero values for every ticket type (A1)', () => {
    const summary = summarizeSales([], { movieId: null, showtimeId: null });
    assert.deepEqual(summary.totals, { tickets: 0, revenue: '0' });
    assert.deepEqual(summary.byMovie, []);
    assert.deepEqual(
      summary.byTicketType.map((t) => t.revenue),
      ['0', '0', '0'],
    );
  });
});
