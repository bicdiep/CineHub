import type { Pool } from 'pg';

/**
 * SAD 4.4 `IBookingSalesRead`, provided by Booking & Ticketing: read-only sales aggregates.
 *
 * A ticket counts only when both the ticket and its booking are VALID, i.e. it was paid and not
 * cancelled or refunded. Holds never create a ticket, so held and expired seats cannot appear.
 * A sale belongs to the Vietnam calendar day on which the booking was paid.
 */
export interface SalesCriteria {
  /** First and last sale day, both inclusive, as `YYYY-MM-DD`. */
  from: string;
  to: string;
  movieId: string | null;
  showtimeId: string | null;
}

/** Money is a BIGINT in VND, carried as a string. */
export interface SalesFigures {
  tickets: number;
  revenue: string;
}

export interface MovieSales extends SalesFigures {
  movieId: string;
  title: string;
}

export interface DateSales extends SalesFigures {
  date: string;
}

export interface ShowtimeSales extends SalesFigures {
  showtimeId: string;
  movieId: string;
  movieTitle: string;
  roomName: string;
  startTime: string;
}

export type SeatTypeCode = 'STANDARD' | 'VIP' | 'COUPLE';

export interface TicketTypeSales extends SalesFigures {
  code: SeatTypeCode;
}

export interface SalesSummary {
  totals: SalesFigures;
  byMovie: MovieSales[];
  byDate: DateSales[];
  byShowtime: ShowtimeSales[];
  byTicketType: TicketTypeSales[];
  /** Choices for the film and showtime filters: everything sold in the period, unfiltered. */
  options: {
    movies: { movieId: string; title: string }[];
    showtimes: Omit<ShowtimeSales, 'tickets' | 'revenue'>[];
  };
}

export interface IBookingSalesRead {
  getOwnedRevenue(distributorId: string, criteria: SalesCriteria): Promise<SalesSummary>;
}

/** One group of paid tickets sharing a sale day, a showtime and a ticket type. */
export interface SalesRow {
  movie_id: string;
  movie_title: string;
  showtime_id: string;
  start_time: Date;
  room_name: string;
  sale_date: string;
  seat_type: SeatTypeCode;
  tickets: number;
  revenue: string;
}

const SEAT_TYPES: SeatTypeCode[] = ['STANDARD', 'VIP', 'COUPLE'];

interface Bucket<T> {
  info: T;
  tickets: number;
  revenue: bigint;
}

function groupBy<T>(rows: SalesRow[], key: (row: SalesRow) => string, info: (row: SalesRow) => T) {
  const buckets = new Map<string, Bucket<T>>();
  for (const row of rows) {
    const id = key(row);
    const bucket = buckets.get(id) ?? { info: info(row), tickets: 0, revenue: 0n };
    bucket.tickets += row.tickets;
    bucket.revenue += BigInt(row.revenue);
    buckets.set(id, bucket);
  }
  return [...buckets.values()];
}

const figures = <T>(bucket: Bucket<T>) => ({
  ...bucket.info,
  tickets: bucket.tickets,
  revenue: bucket.revenue.toString(),
});

/** Highest revenue first. */
const byRevenue = <T>(a: Bucket<T>, b: Bucket<T>) =>
  a.revenue === b.revenue ? b.tickets - a.tickets : a.revenue < b.revenue ? 1 : -1;

const showtimeInfo = (row: SalesRow) => ({
  showtimeId: row.showtime_id,
  movieId: row.movie_id,
  movieTitle: row.movie_title,
  roomName: row.room_name,
  startTime: row.start_time.toISOString(),
});

/** Builds every breakdown from the same rows, so they always add up to the same totals. */
export function summarizeSales(
  rows: SalesRow[],
  filter: Pick<SalesCriteria, 'movieId' | 'showtimeId'>,
): SalesSummary {
  const selected = rows.filter(
    (row) =>
      (filter.movieId === null || row.movie_id === filter.movieId) &&
      (filter.showtimeId === null || row.showtime_id === filter.showtimeId),
  );
  const movieInfo = (row: SalesRow) => ({ movieId: row.movie_id, title: row.movie_title });
  const types = groupBy(
    selected,
    (row) => row.seat_type,
    (row) => ({ code: row.seat_type }),
  );
  const typeByCode = new Map(types.map((bucket) => [bucket.info.code, bucket]));

  return {
    totals: {
      tickets: types.reduce((sum, bucket) => sum + bucket.tickets, 0),
      revenue: types.reduce((sum, bucket) => sum + bucket.revenue, 0n).toString(),
    },
    byMovie: groupBy(selected, (row) => row.movie_id, movieInfo)
      .sort(byRevenue)
      .map(figures),
    byDate: groupBy(
      selected,
      (row) => row.sale_date,
      (row) => ({ date: row.sale_date }),
    )
      .sort((a, b) => a.info.date.localeCompare(b.info.date))
      .map(figures),
    byShowtime: groupBy(selected, (row) => row.showtime_id, showtimeInfo)
      .sort((a, b) => a.info.startTime.localeCompare(b.info.startTime))
      .map(figures),
    // All three types are always listed (UC14 step 5), including the ones with no sale.
    byTicketType: SEAT_TYPES.map((code) => {
      const bucket = typeByCode.get(code);
      return bucket ? figures(bucket) : { code, tickets: 0, revenue: '0' };
    }),
    options: {
      movies: groupBy(rows, (row) => row.movie_id, movieInfo)
        .map((bucket) => bucket.info)
        .sort((a, b) => a.title.localeCompare(b.title, 'vi')),
      showtimes: groupBy(rows, (row) => row.showtime_id, showtimeInfo)
        .map((bucket) => bucket.info)
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    },
  };
}

export class PgBookingSalesRead implements IBookingSalesRead {
  constructor(private readonly pool: Pool) {}

  /** The ownership condition is in SQL: another distributor's rows are never read. */
  async getOwnedRevenue(distributorId: string, criteria: SalesCriteria): Promise<SalesSummary> {
    const { rows } = await this.pool.query<SalesRow>(
      `SELECT m.id::text AS movie_id,
              m.title AS movie_title,
              s.id::text AS showtime_id,
              s.start_time,
              r.name AS room_name,
              to_char(b.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS sale_date,
              st.code AS seat_type,
              count(*)::int AS tickets,
              sum(t.unit_price)::text AS revenue
         FROM movies m
         JOIN showtimes s ON s.movie_id = m.id
         JOIN tickets t ON t.showtime_id = s.id AND t.status = 'VALID'
         JOIN bookings b ON b.id = t.booking_id AND b.status = 'VALID'
         JOIN rooms r ON r.id = s.room_id
         JOIN seat_types st ON st.id = t.seat_type_id
        WHERE m.distributor_id = $1
          AND b.created_at >= ($2::date)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'
          AND b.created_at <  ($3::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'
        GROUP BY m.id, m.title, s.id, s.start_time, r.name, sale_date, st.code`,
      [distributorId, criteria.from, criteria.to],
    );
    return summarizeSales(rows, criteria);
  }
}
