import type { Pool, PoolClient } from 'pg';
import { bookingDisplayStatus } from './booking-status.js';
import type { BookingListItem, BookingView, PaymentSummary } from './checkout.types.js';

export interface LockedHoldItem {
  seat_id: string;
  state: string;
  hold_id: string | null;
  unit_price: string;
}

/** SQL only: transaction ownership remains in CheckoutService. */
export class PgCheckoutRepository {
  async holdShowtimeId(
    tx: PoolClient,
    holdId: string,
    userId: string,
  ): Promise<string | undefined> {
    return (
      await tx.query<{ showtime_id: string }>(
        'SELECT showtime_id FROM holds WHERE id=$1 AND user_id=$2',
        [holdId, userId],
      )
    ).rows[0]?.showtime_id;
  }

  /** Locks this hold's inventory rows in ascending seat_id (same order as createHold/release). */
  async lockHoldInventory(
    tx: PoolClient,
    showtimeId: string,
    holdId: string,
  ): Promise<LockedHoldItem[]> {
    return (
      await tx.query<LockedHoldItem>(
        `SELECT i.seat_id,i.state,i.hold_id,hi.unit_price::text AS unit_price
         FROM hold_items hi
         JOIN showtime_seat_inventory i ON i.showtime_id=$1 AND i.seat_id=hi.seat_id
         WHERE hi.hold_id=$2 ORDER BY i.seat_id FOR UPDATE OF i`,
        [showtimeId, holdId],
      )
    ).rows;
  }

  /** total_amount is summed in SQL from the hold-time price snapshot, never taken from a client. */
  async insertBooking(
    tx: PoolClient,
    p: { code: string; holdId: string; userId: string; showtimeId: string },
  ): Promise<{ id: string; total: string }> {
    return (
      await tx.query<{ id: string; total: string }>(
        `INSERT INTO bookings(booking_code,hold_id,user_id,showtime_id,total_amount)
         SELECT $1,$2,$3,$4,COALESCE(SUM(unit_price),0) FROM hold_items WHERE hold_id=$2
         RETURNING id,total_amount::text AS total`,
        [p.code, p.holdId, p.userId, p.showtimeId],
      )
    ).rows[0];
  }

  /** One ticket and one random QR token (122 bits, no personal data) per held seat unit. */
  async insertTickets(
    tx: PoolClient,
    bookingId: string,
    showtimeId: string,
    holdId: string,
  ): Promise<{ id: string }[]> {
    return (
      await tx.query<{ id: string }>(
        `INSERT INTO tickets(booking_id,showtime_id,seat_id,seat_type_id,unit_price,qr_code)
         SELECT $1,$2,seat_id,seat_type_id,unit_price,
                'CH1-'||replace(gen_random_uuid()::text,'-','')
         FROM hold_items WHERE hold_id=$3 ORDER BY seat_id RETURNING id`,
        [bookingId, showtimeId, holdId],
      )
    ).rows;
  }

  async markSold(
    tx: PoolClient,
    showtimeId: string,
    holdId: string,
    bookingId: string,
  ): Promise<number> {
    const result = await tx.query(
      `UPDATE showtime_seat_inventory SET state='SOLD',booking_id=$3,hold_id=NULL,expires_at=NULL
       WHERE showtime_id=$1 AND hold_id=$2 AND state='HELD'`,
      [showtimeId, holdId, bookingId],
    );
    return result.rowCount ?? 0;
  }

  async convertHold(tx: PoolClient, holdId: string, closedAt: Date): Promise<void> {
    await tx.query(
      "UPDATE holds SET status='CONVERTED',closed_at=$2 WHERE id=$1 AND status='ACTIVE'",
      [holdId, closedAt],
    );
  }

  async insertPayment(
    tx: PoolClient,
    p: {
      userId: string;
      showtimeId: string;
      holdId: string;
      bookingId: string | null;
      amount: string;
      method: string;
      status: string;
    },
  ): Promise<string> {
    return (
      await tx.query<{ id: string }>(
        `INSERT INTO payments(user_id,showtime_id,hold_id,booking_id,amount,method,status)
         VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [p.userId, p.showtimeId, p.holdId, p.bookingId, p.amount, p.method, p.status],
      )
    ).rows[0].id;
  }

  // ---- read side (no locks): payment page and e-ticket page ----

  async paymentSummary(
    pool: Pool,
    holdId: string,
    userId: string,
  ): Promise<(PaymentSummary & { status: string; expired: boolean }) | undefined> {
    const head = (
      await pool.query<{
        id: string;
        showtime_id: string;
        status: string;
        expires_at: Date;
        server_now: Date;
        title: string;
        room_name: string;
        screen_type: string;
        start_time: Date;
      }>(
        `SELECT h.id,h.showtime_id,h.status,h.expires_at,clock_timestamp() AS server_now,
                m.title,r.name AS room_name,r.screen_type,s.start_time
         FROM holds h JOIN showtimes s ON s.id=h.showtime_id
         JOIN movies m ON m.id=s.movie_id JOIN rooms r ON r.id=s.room_id
         WHERE h.id=$1 AND h.user_id=$2`,
        [holdId, userId],
      )
    ).rows[0];
    if (!head) return undefined;
    const items = (
      await pool.query<{
        seat_id: string;
        seat_label: string;
        seat_type: string;
        unit_price: string;
      }>(
        `SELECT hi.seat_id,se.row_label||se.seat_number AS seat_label,
                st.code AS seat_type,hi.unit_price::text AS unit_price
         FROM hold_items hi JOIN seats se ON se.id=hi.seat_id
         JOIN seat_types st ON st.id=hi.seat_type_id
         WHERE hi.hold_id=$1 ORDER BY se.grid_row,se.grid_col`,
        [holdId],
      )
    ).rows;
    return {
      holdId: head.id,
      showtimeId: head.showtime_id,
      status: head.status,
      expired: head.expires_at <= head.server_now,
      expiresAt: head.expires_at.toISOString(),
      serverTime: head.server_now.toISOString(),
      movieTitle: head.title,
      roomName: head.room_name,
      screenType: head.screen_type,
      startTime: head.start_time.toISOString(),
      items: items.map((i) => ({
        seatId: i.seat_id,
        seatLabel: i.seat_label,
        seatType: i.seat_type,
        unitPrice: i.unit_price,
      })),
      totalAmount: items.reduce((sum, i) => sum + BigInt(i.unit_price), 0n).toString(),
    };
  }

  /** UC09 step 2: only the caller's bookings, newest first (the user comes from the session). */
  async bookingsForUser(pool: Pool, userId: string): Promise<BookingListItem[]> {
    const rows = (
      await pool.query<{
        id: string;
        booking_code: string;
        status: string;
        total: string;
        created_at: Date;
        title: string;
        room_name: string;
        screen_type: string;
        start_time: Date;
        end_time: Date;
        server_now: Date;
        seats: string[] | null;
      }>(
        `SELECT b.id,b.booking_code,b.status,b.total_amount::text AS total,b.created_at,
                m.title,r.name AS room_name,r.screen_type,s.start_time,s.end_time,
                now() AS server_now,
                (SELECT array_agg(se.row_label||se.seat_number ORDER BY se.grid_row,se.grid_col)
                 FROM tickets t JOIN seats se ON se.id=t.seat_id
                 WHERE t.booking_id=b.id) AS seats
         FROM bookings b JOIN showtimes s ON s.id=b.showtime_id
         JOIN movies m ON m.id=s.movie_id JOIN rooms r ON r.id=s.room_id
         WHERE b.user_id=$1
         ORDER BY b.created_at DESC,b.id DESC`,
        [userId],
      )
    ).rows;
    return rows.map((r) => ({
      bookingId: r.id,
      bookingCode: r.booking_code,
      status: r.status,
      displayStatus: bookingDisplayStatus(r.status, r.end_time, r.server_now),
      totalAmount: r.total,
      createdAt: r.created_at.toISOString(),
      movieTitle: r.title,
      roomName: r.room_name,
      screenType: r.screen_type,
      startTime: r.start_time.toISOString(),
      seats: r.seats ?? [],
      ticketCount: (r.seats ?? []).length,
    }));
  }

  /** UC09 step 5: a booking with its tickets; `undefined` too when it is someone else's. */
  async bookingView(
    pool: Pool,
    bookingId: string,
    userId: string,
  ): Promise<BookingView | undefined> {
    const head = (
      await pool.query<{
        id: string;
        booking_code: string;
        status: string;
        total: string;
        created_at: Date;
        cancelled_at: Date | null;
        title: string;
        room_name: string;
        screen_type: string;
        start_time: Date;
        end_time: Date;
        server_now: Date;
      }>(
        `SELECT b.id,b.booking_code,b.status,b.total_amount::text AS total,b.created_at,
                b.cancelled_at,m.title,r.name AS room_name,r.screen_type,s.start_time,
                s.end_time,now() AS server_now
         FROM bookings b JOIN showtimes s ON s.id=b.showtime_id
         JOIN movies m ON m.id=s.movie_id JOIN rooms r ON r.id=s.room_id
         WHERE b.id=$1 AND b.user_id=$2`,
        [bookingId, userId],
      )
    ).rows[0];
    if (!head) return undefined;
    const tickets = (
      await pool.query<{
        id: string;
        seat_label: string;
        seat_type: string;
        unit_price: string;
        qr_code: string;
        status: string;
      }>(
        `SELECT t.id,se.row_label||se.seat_number AS seat_label,st.code AS seat_type,
                t.unit_price::text AS unit_price,t.qr_code,t.status
         FROM tickets t JOIN seats se ON se.id=t.seat_id
         JOIN seat_types st ON st.id=t.seat_type_id
         WHERE t.booking_id=$1 ORDER BY se.grid_row,se.grid_col`,
        [bookingId],
      )
    ).rows;
    return {
      bookingId: head.id,
      bookingCode: head.booking_code,
      status: head.status,
      displayStatus: bookingDisplayStatus(head.status, head.end_time, head.server_now),
      totalAmount: head.total,
      createdAt: head.created_at.toISOString(),
      cancelledAt: head.cancelled_at ? head.cancelled_at.toISOString() : null,
      movieTitle: head.title,
      roomName: head.room_name,
      screenType: head.screen_type,
      startTime: head.start_time.toISOString(),
      tickets: tickets.map((t) => ({
        ticketId: t.id,
        seatLabel: t.seat_label,
        seatType: t.seat_type,
        unitPrice: t.unit_price,
        qrCode: t.qr_code,
        status: t.status,
      })),
    };
  }
}
