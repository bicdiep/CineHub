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

export interface RoomSales extends SalesFigures {
  roomId: string;
  roomName: string;
}

export interface CinemaSalesCriteria extends SalesCriteria {
  roomId: string | null;
  distributorId: string | null;
  ticketType: SeatTypeCode | null;
}

export interface CinemaSalesSummary extends SalesSummary {
  byRoom: RoomSales[];
  options: SalesSummary['options'] & {
    rooms: { roomId: string; roomName: string }[];
    distributors: { distributorId: string; distributorName: string }[];
  };
}

export type TicketAuditStatus = 'VALID' | 'CANCELLED';

export interface AdminTicketsCriteria {
  keyword: string | null;
  status: TicketAuditStatus | null;
  movieId: string | null;
  roomId: string | null;
  showtimeId: string | null;
  distributorId: string | null;
  ticketType: SeatTypeCode | null;
  from: string | null;
  to: string | null;
  page: number;
  size: number;
}

export interface AdminTicketItem {
  ticketId: string;
  bookingId: string;
  bookingCode: string;
  customerName: string;
  movieId: string;
  movieTitle: string;
  showtimeId: string;
  startTime: string;
  roomId: string;
  roomName: string;
  screenType: string;
  seatLabel: string;
  seatType: SeatTypeCode;
  unitPrice: string;
  qrCode: string;
  status: TicketAuditStatus;
  paidAt: string;
  cancelledAt: string | null;
}

export interface AdminTicketDetail extends AdminTicketItem {
  customerEmail: string;
  customerPhone: string | null;
  bookingTotalAmount: string;
  bookingStatus: TicketAuditStatus;
  ticketStatus: TicketAuditStatus;
  endTime: string;
  paymentMethod: string | null;
  paymentStatus: 'SUCCESS' | 'FAILURE' | 'CANCELLED' | null;
  refund: { amount: string; status: 'PENDING' | 'COMPLETED'; createdAt: string } | null;
}

export interface AdminTicketsPage {
  items: AdminTicketItem[];
  page: number;
  size: number;
  totalItems: number;
  counts: {
    VALID: number;
    CANCELLED: number;
  };
  options: {
    movies: { movieId: string; title: string }[];
    rooms: { roomId: string; roomName: string }[];
    distributors?: { distributorId: string; distributorName: string }[];
    showtimes?: Omit<ShowtimeSales, 'tickets' | 'revenue'>[];
  };
}

export interface IBookingSalesRead {
  getOwnedRevenue(distributorId: string, criteria: SalesCriteria): Promise<SalesSummary>;
  getCinemaSales(criteria: CinemaSalesCriteria): Promise<CinemaSalesSummary>;
  listAdminTickets(criteria: AdminTicketsCriteria): Promise<AdminTicketsPage>;
  getAdminTicketById(ticketId: string): Promise<AdminTicketDetail | undefined>;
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

export interface CinemaSalesRow extends SalesRow {
  room_id: string;
  distributor_id: string;
  distributor_name: string;
}

const SEAT_TYPES: SeatTypeCode[] = ['STANDARD', 'VIP', 'COUPLE'];

interface Bucket<T> {
  info: T;
  tickets: number;
  revenue: bigint;
}

function groupBy<T, R extends SalesRow = SalesRow>(
  rows: R[],
  key: (row: R) => string,
  info: (row: R) => T,
) {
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

export function summarizeCinemaSales(
  rows: CinemaSalesRow[],
  filter: Pick<
    CinemaSalesCriteria,
    'movieId' | 'roomId' | 'showtimeId' | 'distributorId' | 'ticketType'
  >,
): CinemaSalesSummary {
  const selected = rows.filter(
    (row) =>
      (filter.movieId === null || row.movie_id === filter.movieId) &&
      (filter.roomId === null || row.room_id === filter.roomId) &&
      (filter.showtimeId === null || row.showtime_id === filter.showtimeId) &&
      (filter.distributorId === null || row.distributor_id === filter.distributorId) &&
      (filter.ticketType === null || row.seat_type === filter.ticketType),
  );
  const base = summarizeSales(selected, { movieId: null, showtimeId: null });
  base.byMovie.sort((a, b) => {
    if (a.tickets !== b.tickets) return b.tickets - a.tickets;
    const revenueA = BigInt(a.revenue);
    const revenueB = BigInt(b.revenue);
    return revenueA === revenueB ? 0 : revenueA < revenueB ? 1 : -1;
  });
  const movieInfo = (row: CinemaSalesRow) => ({ movieId: row.movie_id, title: row.movie_title });
  const roomInfo = (row: CinemaSalesRow) => ({ roomId: row.room_id, roomName: row.room_name });

  return {
    ...base,
    byRoom: groupBy(selected, (row) => row.room_id, roomInfo)
      .sort(byRevenue)
      .map(figures),
    options: {
      movies: groupBy(rows, (row) => row.movie_id, movieInfo)
        .map((bucket) => bucket.info)
        .sort((a, b) => a.title.localeCompare(b.title, 'vi')),
      rooms: groupBy(rows, (row) => row.room_id, roomInfo)
        .map((bucket) => bucket.info)
        .sort((a, b) => a.roomName.localeCompare(b.roomName, 'vi')),
      distributors: groupBy(
        rows,
        (row) => row.distributor_id,
        (row) => ({
          distributorId: row.distributor_id,
          distributorName: row.distributor_name,
        }),
      )
        .map((bucket) => bucket.info)
        .sort((a, b) => a.distributorName.localeCompare(b.distributorName, 'vi')),
      showtimes: groupBy(rows, (row) => row.showtime_id, showtimeInfo)
        .map((bucket) => bucket.info)
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    },
  };
}

interface AdminTicketSqlRow {
  ticket_id: string;
  booking_id: string;
  booking_code: string;
  customer_name: string;
  customer_email?: string;
  customer_phone?: string | null;
  movie_id: string;
  movie_title: string;
  showtime_id: string;
  start_time: Date;
  end_time?: Date;
  room_id: string;
  room_name: string;
  screen_type: string;
  seat_label: string;
  seat_type: SeatTypeCode;
  unit_price: string;
  qr_code: string;
  ticket_status: TicketAuditStatus;
  booking_status: TicketAuditStatus;
  booking_total_amount?: string;
  paid_at: Date;
  cancelled_at: Date | null;
  payment_method?: string | null;
  payment_status?: 'SUCCESS' | 'FAILURE' | 'CANCELLED' | null;
  refund_amount?: string | null;
  refund_status?: 'PENDING' | 'COMPLETED' | null;
  refund_created_at?: Date | null;
}

function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, '\\$&');
}

function mapAdminTicketItem(row: AdminTicketSqlRow): AdminTicketItem {
  const effectiveStatus: TicketAuditStatus =
    row.ticket_status === 'VALID' && row.booking_status === 'VALID' ? 'VALID' : 'CANCELLED';
  return {
    ticketId: row.ticket_id,
    bookingId: row.booking_id,
    bookingCode: row.booking_code,
    customerName: row.customer_name,
    movieId: row.movie_id,
    movieTitle: row.movie_title,
    showtimeId: row.showtime_id,
    startTime: row.start_time.toISOString(),
    roomId: row.room_id,
    roomName: row.room_name,
    screenType: row.screen_type,
    seatLabel: row.seat_label,
    seatType: row.seat_type,
    unitPrice: row.unit_price,
    qrCode: row.qr_code,
    status: effectiveStatus,
    paidAt: row.paid_at.toISOString(),
    cancelledAt: row.cancelled_at ? row.cancelled_at.toISOString() : null,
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

  /**
   * UC21 Cinema-wide sales aggregates: uses the exact same SAD 4.4 / UC14 rules
   * (VALID ticket & VALID booking, Vietnam calendar day of bookings.created_at, sum of unit_price).
   */
  async getCinemaSales(criteria: CinemaSalesCriteria): Promise<CinemaSalesSummary> {
    const [salesResult, movieOptions, roomOptions, distributorOptions] = await Promise.all([
      this.pool.query<CinemaSalesRow>(
        `SELECT m.id::text AS movie_id,
                m.title AS movie_title,
                m.distributor_id::text AS distributor_id,
                u.full_name AS distributor_name,
                s.id::text AS showtime_id,
                s.start_time,
                r.id::text AS room_id,
                r.name AS room_name,
                to_char(b.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS sale_date,
                st.code AS seat_type,
                count(*)::int AS tickets,
                sum(t.unit_price)::text AS revenue
           FROM movies m
           JOIN users u ON u.id = m.distributor_id
           JOIN showtimes s ON s.movie_id = m.id
           JOIN tickets t ON t.showtime_id = s.id AND t.status = 'VALID'
           JOIN bookings b ON b.id = t.booking_id AND b.status = 'VALID'
           JOIN rooms r ON r.id = s.room_id
           JOIN seat_types st ON st.id = t.seat_type_id
          WHERE b.created_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'
            AND b.created_at <  ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'
          GROUP BY m.id, m.title, m.distributor_id, u.full_name, s.id, s.start_time, r.id, r.name, sale_date, st.code`,
        [criteria.from, criteria.to],
      ),
      this.pool.query<{ movie_id: string; title: string }>(
        `SELECT id::text AS movie_id, title FROM movies WHERE status = 'APPROVED'`,
      ),
      this.pool.query<{ room_id: string; room_name: string }>(
        `SELECT id::text AS room_id, name AS room_name FROM rooms WHERE status = 'ACTIVE'`,
      ),
      this.pool.query<{ distributor_id: string; distributor_name: string }>(
        `SELECT u.id::text AS distributor_id, u.full_name AS distributor_name
           FROM users u
           JOIN distributor_profiles dp ON dp.user_id = u.id
          WHERE u.role = 'DISTRIBUTOR' AND dp.approval_status = 'ACTIVE'`,
      ),
    ]);
    const summary = summarizeCinemaSales(salesResult.rows, criteria);

    const moviesById = new Map(summary.options.movies.map((m) => [m.movieId, m]));
    for (const row of movieOptions.rows) {
      if (!moviesById.has(row.movie_id)) {
        moviesById.set(row.movie_id, { movieId: row.movie_id, title: row.title });
      }
    }

    const roomsById = new Map(summary.options.rooms.map((r) => [r.roomId, r]));
    for (const row of roomOptions.rows) {
      if (!roomsById.has(row.room_id)) {
        roomsById.set(row.room_id, { roomId: row.room_id, roomName: row.room_name });
      }
    }

    const distributorsById = new Map(summary.options.distributors.map((d) => [d.distributorId, d]));
    for (const row of distributorOptions.rows) {
      if (!distributorsById.has(row.distributor_id)) {
        distributorsById.set(row.distributor_id, {
          distributorId: row.distributor_id,
          distributorName: row.distributor_name,
        });
      }
    }

    return {
      ...summary,
      options: {
        ...summary.options,
        movies: [...moviesById.values()].sort((a, b) => a.title.localeCompare(b.title, 'vi')),
        rooms: [...roomsById.values()].sort((a, b) => a.roomName.localeCompare(b.roomName, 'vi')),
        distributors: [...distributorsById.values()].sort((a, b) =>
          a.distributorName.localeCompare(b.distributorName, 'vi'),
        ),
      },
    };
  }

  /** UC25 Read-only ticket audit list: 20 per page, keyword search & filters, VALID/CANCELLED. */
  async listAdminTickets(criteria: AdminTicketsCriteria): Promise<AdminTicketsPage> {
    const params: unknown[] = [];
    const baseWhere: string[] = [];

    if (criteria.keyword) {
      params.push(`%${escapeLike(criteria.keyword)}%`);
      const p = `$${params.length}`;
      baseWhere.push(
        `(b.booking_code ILIKE ${p} ESCAPE '\\'
          OR u.full_name ILIKE ${p} ESCAPE '\\'
          OR u.email ILIKE ${p} ESCAPE '\\'
          OR m.title ILIKE ${p} ESCAPE '\\'
          OR t.qr_code ILIKE ${p} ESCAPE '\\')`,
      );
    }
    if (criteria.movieId) {
      params.push(criteria.movieId);
      baseWhere.push(`m.id = $${params.length}`);
    }
    if (criteria.roomId) {
      params.push(criteria.roomId);
      baseWhere.push(`r.id = $${params.length}`);
    }
    if (criteria.showtimeId) {
      params.push(criteria.showtimeId);
      baseWhere.push(`s.id = $${params.length}`);
    }
    if (criteria.distributorId) {
      params.push(criteria.distributorId);
      baseWhere.push(`m.distributor_id = $${params.length}`);
    }
    if (criteria.ticketType) {
      params.push(criteria.ticketType);
      baseWhere.push(`st.code = $${params.length}`);
    }
    if (criteria.from && criteria.to) {
      params.push(criteria.from);
      const pFrom = `$${params.length}`;
      params.push(criteria.to);
      const pTo = `$${params.length}`;
      baseWhere.push(
        `b.created_at >= (${pFrom}::date)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'
         AND b.created_at < (${pTo}::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'`,
      );
    }

    const baseWhereSql = baseWhere.length > 0 ? `WHERE ${baseWhere.join(' AND ')}` : '';
    const statusFilterSql =
      criteria.status === 'VALID'
        ? `t.status = 'VALID' AND b.status = 'VALID'`
        : criteria.status === 'CANCELLED'
          ? `(t.status = 'CANCELLED' OR b.status = 'CANCELLED')`
          : null;
    const fullWhere = [...baseWhere, ...(statusFilterSql ? [statusFilterSql] : [])];
    const fullWhereSql = fullWhere.length > 0 ? `WHERE ${fullWhere.join(' AND ')}` : '';

    const joins = `
      FROM tickets t
      JOIN bookings b ON b.id = t.booking_id
      JOIN users u ON u.id = b.user_id
      JOIN showtimes s ON s.id = t.showtime_id
      JOIN movies m ON m.id = s.movie_id
      JOIN rooms r ON r.id = s.room_id
      JOIN seats se ON se.id = t.seat_id
      JOIN seat_types st ON st.id = t.seat_type_id`;

    const countResult = await this.pool.query<{ valid_count: number; cancelled_count: number }>(
      `SELECT count(*) FILTER (WHERE t.status = 'VALID' AND b.status = 'VALID')::int AS valid_count,
              count(*) FILTER (WHERE t.status = 'CANCELLED' OR b.status = 'CANCELLED')::int AS cancelled_count
         ${joins}
         ${baseWhereSql}`,
      params,
    );
    const counts = {
      VALID: countResult.rows[0]?.valid_count ?? 0,
      CANCELLED: countResult.rows[0]?.cancelled_count ?? 0,
    };
    const [movieOptions, roomOptions, distributorOptions, showtimeOptions] = await Promise.all([
      this.pool.query<{ movie_id: string; title: string }>(
        `SELECT id::text AS movie_id, title FROM movies ORDER BY title`,
      ),
      this.pool.query<{ room_id: string; room_name: string }>(
        `SELECT id::text AS room_id, name AS room_name FROM rooms ORDER BY name`,
      ),
      this.pool.query<{ distributor_id: string; distributor_name: string }>(
        `SELECT id::text AS distributor_id, full_name AS distributor_name
           FROM users
          WHERE role = 'DISTRIBUTOR'
          ORDER BY full_name`,
      ),
      this.pool.query<{
        showtime_id: string;
        movie_id: string;
        movie_title: string;
        room_name: string;
        start_time: Date;
      }>(
        `SELECT s.id::text AS showtime_id,
                m.id::text AS movie_id,
                m.title AS movie_title,
                r.name AS room_name,
                s.start_time
           FROM showtimes s
           JOIN movies m ON m.id = s.movie_id
           JOIN rooms r ON r.id = s.room_id
          ORDER BY s.start_time DESC
          LIMIT 200`,
      ),
    ]);
    const totalItems =
      criteria.status === 'VALID'
        ? counts.VALID
        : criteria.status === 'CANCELLED'
          ? counts.CANCELLED
          : counts.VALID + counts.CANCELLED;

    const offset = (criteria.page - 1) * criteria.size;
    const dataParams = [...params, criteria.size, offset];
    const limitParam = `$${params.length + 1}`;
    const offsetParam = `$${params.length + 2}`;

    const { rows } = await this.pool.query<AdminTicketSqlRow>(
      `SELECT t.id::text AS ticket_id,
              b.id::text AS booking_id,
              b.booking_code,
              u.full_name AS customer_name,
              m.id::text AS movie_id,
              m.title AS movie_title,
              s.id::text AS showtime_id,
              s.start_time,
              r.id::text AS room_id,
              r.name AS room_name,
              r.screen_type,
              se.row_label || se.seat_number AS seat_label,
              st.code AS seat_type,
              t.unit_price::text AS unit_price,
              t.qr_code,
              t.status AS ticket_status,
              b.status AS booking_status,
              b.created_at AS paid_at,
              b.cancelled_at
         ${joins}
         ${fullWhereSql}
        ORDER BY b.created_at DESC, t.id DESC
        LIMIT ${limitParam} OFFSET ${offsetParam}`,
      dataParams,
    );

    return {
      items: rows.map(mapAdminTicketItem),
      page: criteria.page,
      size: criteria.size,
      totalItems,
      counts,
      options: {
        movies: movieOptions.rows.map((row) => ({ movieId: row.movie_id, title: row.title })),
        rooms: roomOptions.rows.map((row) => ({ roomId: row.room_id, roomName: row.room_name })),
        distributors: distributorOptions.rows.map((row) => ({
          distributorId: row.distributor_id,
          distributorName: row.distributor_name,
        })),
        showtimes: showtimeOptions.rows.map((row) => ({
          showtimeId: row.showtime_id,
          movieId: row.movie_id,
          movieTitle: row.movie_title,
          roomName: row.room_name,
          startTime: row.start_time.toISOString(),
        })),
      },
    };
  }

  /** UC25 Read-only single ticket audit detail. */
  async getAdminTicketById(ticketId: string): Promise<AdminTicketDetail | undefined> {
    const { rows } = await this.pool.query<AdminTicketSqlRow>(
      `SELECT t.id::text AS ticket_id,
              b.id::text AS booking_id,
              b.booking_code,
              u.full_name AS customer_name,
              u.email AS customer_email,
              u.phone AS customer_phone,
              m.id::text AS movie_id,
              m.title AS movie_title,
              s.id::text AS showtime_id,
              s.start_time,
              s.end_time,
              r.id::text AS room_id,
              r.name AS room_name,
              r.screen_type,
              se.row_label || se.seat_number AS seat_label,
              st.code AS seat_type,
              t.unit_price::text AS unit_price,
              t.qr_code,
              t.status AS ticket_status,
              b.status AS booking_status,
              b.total_amount::text AS booking_total_amount,
              b.created_at AS paid_at,
              b.cancelled_at,
              p.method AS payment_method,
              p.status AS payment_status,
              rf.amount::text AS refund_amount,
              rf.status AS refund_status,
              rf.created_at AS refund_created_at
         FROM tickets t
         JOIN bookings b ON b.id = t.booking_id
         JOIN users u ON u.id = b.user_id
         JOIN showtimes s ON s.id = t.showtime_id
         JOIN movies m ON m.id = s.movie_id
         JOIN rooms r ON r.id = s.room_id
         JOIN seats se ON se.id = t.seat_id
         JOIN seat_types st ON st.id = t.seat_type_id
         LEFT JOIN payments p ON p.booking_id = b.id
         LEFT JOIN refunds rf ON rf.booking_id = b.id
        WHERE t.id = $1`,
      [ticketId],
    );
    const row = rows[0];
    if (!row) return undefined;
    return {
      ...mapAdminTicketItem(row),
      customerEmail: row.customer_email ?? '',
      customerPhone: row.customer_phone ?? null,
      bookingTotalAmount: row.booking_total_amount ?? row.unit_price,
      bookingStatus: row.booking_status,
      ticketStatus: row.ticket_status,
      endTime: row.end_time!.toISOString(),
      paymentMethod: row.payment_method ?? null,
      paymentStatus: row.payment_status ?? null,
      refund: row.refund_status
        ? {
            amount: row.refund_amount ?? '0',
            status: row.refund_status,
            createdAt: row.refund_created_at!.toISOString(),
          }
        : null,
    };
  }
}
