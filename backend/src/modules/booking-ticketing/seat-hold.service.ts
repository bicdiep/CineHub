import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { CINEMA_TIME_ZONE } from '../movie-catalog/catalog.types.js';
import { PgSeatHoldRepository } from './seat-hold.repository.js';
import { createHoldInput, databaseId, releaseHoldInput, SeatHoldError } from './seat-hold.types.js';
import type {
  BusinessConflict,
  CheckoutHoldView,
  CustomerSession,
  HoldItem,
  HoldResult,
  HoldStatusView,
  HoldView,
  ReleaseView,
  SeatMapSeat,
  SeatMapView,
} from './seat-hold.types.js';

interface Outcome<T> {
  status: number;
  data: T | BusinessConflict;
  replayed?: boolean;
}
export class SeatHoldingService {
  constructor(
    private readonly pool: Pool,
    private readonly repo = new PgSeatHoldRepository(),
  ) {}

  private async transaction<T>(work: (tx: PoolClient) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const tx = await this.pool.connect();
      try {
        await tx.query('BEGIN');
        await tx.query("SET LOCAL lock_timeout='3s'");
        await tx.query("SET LOCAL statement_timeout='5s'");
        const result = await work(tx);
        await tx.query('COMMIT');
        return result;
      } catch (error) {
        await tx.query('ROLLBACK').catch(() => undefined);
        const code = (error as { code?: string }).code;
        if (attempt < 2 && (code === '40001' || code === '40P01')) continue;
        throw error;
      } finally {
        tx.release();
      }
    }
  }

  private async receipt<T>(
    ctx: CustomerSession,
    operation: string,
    key: string,
    payload: unknown,
    work: (tx: PoolClient) => Promise<Outcome<T>>,
  ): Promise<HoldResult<T>> {
    databaseId.parse(ctx.userId);
    if (!ctx.jti) throw new SeatHoldError(401, 'SESSION_INVALID');
    const hash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const outcome = await this.transaction(async (tx) => {
      await this.repo.guardSession(tx, ctx);
      const claim = await tx.query<{ id: string }>(
        `INSERT INTO request_receipts(user_id,operation,idempotency_key,payload_hash)
         VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`,
        [ctx.userId, operation, key, hash],
      );
      let result: Outcome<T>;
      if (!claim.rowCount) {
        const prior = (
          await tx.query<{
            payload_hash: string;
            status_code: number;
            response: T | BusinessConflict;
          }>(
            `SELECT payload_hash,status_code,response FROM request_receipts
           WHERE user_id=$1 AND operation=$2 AND idempotency_key=$3 FOR UPDATE`,
            [ctx.userId, operation, key],
          )
        ).rows[0];
        if (prior.payload_hash !== hash) throw new SeatHoldError(409, 'IDEMPOTENCY_KEY_REUSED');
        if (!prior.status_code) throw new SeatHoldError(503, 'REQUEST_PENDING');
        result = { status: prior.status_code, data: prior.response, replayed: true };
      } else {
        result = await work(tx);
        await tx.query(
          'UPDATE request_receipts SET status_code=$2,response=$3,completed_at=clock_timestamp() WHERE id=$1',
          [claim.rows[0].id, result.status, JSON.stringify(result.data)],
        );
      }
      await this.repo.guardSession(tx, ctx);
      return result;
    });
    const serverTime = (
      await this.pool.query<{ now: Date }>('SELECT clock_timestamp() AS now')
    ).rows[0].now.toISOString();
    return { ...outcome, serverTime, replayed: outcome.replayed ?? false };
  }

  async createHold(ctx: CustomerSession, input: unknown): Promise<HoldResult<HoldView>> {
    const req = createHoldInput.parse(input);
    const sorted = [...req.seatIds].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
    return this.receipt<HoldView>(
      ctx,
      'CREATE_HOLD',
      req.idempotencyKey,
      { showtimeId: req.showtimeId, seatIds: sorted },
      async (tx) => {
        const show = await this.repo.showtime(tx, req.showtimeId);
        if (!show) return { status: 404, data: { code: 'SHOWTIME_NOT_FOUND' } };
        const seats = await this.repo.selection(tx, show, sorted);
        const now = await this.repo.now(tx); // Must be sampled after every resource lock/wait.
        if (show.status !== 'SCHEDULED' || show.room_status !== 'ACTIVE' || show.start_time <= now)
          return { status: 409, data: { code: 'SHOWTIME_UNAVAILABLE' } };
        const inShowtimeLayout = (s: { is_active: boolean; layout_id?: string | null }) =>
          show.layout_id ? s.layout_id === show.layout_id : s.is_active;
        if (
          seats.length !== sorted.length ||
          seats.some((s) => !inShowtimeLayout(s) || s.is_blocked)
        )
          return { status: 400, data: { code: 'INVALID_SEATS' } };
        const unavailable = seats.filter(
          (s) => s.state === 'SOLD' || (s.state === 'HELD' && s.expires_at && s.expires_at > now),
        );
        if (unavailable.length)
          return {
            status: 409,
            data: { code: 'SEAT_CONFLICT', unavailableSeatIds: unavailable.map((s) => s.seat_id) },
          };
        const prices = await tx.query<{ seat_type_id: string; price: string }>(
          `SELECT DISTINCT ON(seat_type_id) seat_type_id,price FROM seat_type_prices
         WHERE effective_from<=$1 ORDER BY seat_type_id,effective_from DESC`,
          [now],
        );
        const amounts = new Map(prices.rows.map((p) => [p.seat_type_id, p.price]));
        if (seats.some((s) => !amounts.has(s.seat_type_id)))
          return { status: 409, data: { code: 'PRICE_UNAVAILABLE' } };
        const expiry = new Date(now.getTime() + 600_000);
        const remainingSeconds = Math.max(0, Math.floor((expiry.getTime() - now.getTime()) / 1000));
        const hold = (
          await tx.query<{ id: string }>(
            'INSERT INTO holds(showtime_id,user_id,session_id,expires_at,created_at) VALUES($1,$2,$3,$4,$5) RETURNING id',
            [show.id, ctx.userId, ctx.jti, expiry, now],
          )
        ).rows[0];
        const items: HoldItem[] = [];
        for (const seat of seats) {
          const price = amounts.get(seat.seat_type_id)!;
          await tx.query(
            'INSERT INTO hold_items(hold_id,seat_id,seat_type_id,unit_price) VALUES($1,$2,$3,$4)',
            [hold.id, seat.seat_id, seat.seat_type_id, price],
          );
          const rowCode = seat.row_label ?? 'A';
          const seatNum = seat.seat_number ?? Number(seat.seat_id);
          items.push({
            seatId: seat.seat_id,
            seatTypeId: seat.seat_type_id,
            seatType: seat.seat_type,
            unitPrice: price,
            rowCode,
            row_code: rowCode,
            seatNumber: seatNum,
            seat_number: seatNum,
            label: `${rowCode}${seatNum}`,
          });
        }
        await tx.query(
          "UPDATE showtime_seat_inventory SET state='HELD',hold_id=$3,expires_at=$4 WHERE showtime_id=$1 AND seat_id=ANY($2::bigint[])",
          [show.id, sorted, hold.id, expiry],
        );
        return {
          status: 201,
          data: {
            holdId: hold.id,
            showtimeId: show.id,
            expiresAt: expiry.toISOString(),
            serverTime: now.toISOString(),
            remainingSeconds,
            items,
            totalAmount: items.reduce((sum, item) => sum + BigInt(item.unitPrice), 0n).toString(),
          },
        };
      },
    );
  }

  async releaseHold(ctx: CustomerSession, input: unknown): Promise<HoldResult<ReleaseView>> {
    const req = releaseHoldInput.parse(input);
    return this.receipt<ReleaseView>(
      ctx,
      'RELEASE_HOLD',
      req.idempotencyKey,
      { holdId: req.holdId },
      async (tx) => {
        const ref = (
          await tx.query<{ showtime_id: string }>(
            'SELECT showtime_id FROM holds WHERE id=$1 AND user_id=$2',
            [req.holdId, ctx.userId],
          )
        ).rows[0];
        if (!ref) return { status: 404, data: { code: 'HOLD_NOT_FOUND' } };
        await this.repo.showtime(tx, ref.showtime_id);
        const hold = await this.repo.ownedHold(tx, req.holdId, ctx.userId);
        if (!hold) return { status: 404, data: { code: 'HOLD_NOT_FOUND' } };
        if (hold.status === 'CONVERTED') {
          return { status: 409, data: { code: 'HOLD_NOT_ACTIVE' } };
        }
        const released = await this.repo.releaseExpected(tx, hold, 'RELEASED');
        return {
          status: 200,
          data: {
            holdId: hold.id,
            releasedSeatIds: released.releasedSeatIds,
            status: released.status,
          },
        };
      },
    );
  }

  async getHold(ctx: CustomerSession, holdId: string): Promise<HoldStatusView> {
    databaseId.parse(holdId);
    databaseId.parse(ctx.userId);
    return this.transaction(async (tx) => {
      await this.repo.guardSession(tx, ctx);
      const now = await this.repo.now(tx);
      const hold = (
        await tx.query<{
          id: string;
          showtime_id: string;
          user_id: string;
          status: string;
          expires_at: Date;
          created_at: Date;
          closed_at: Date | null;
        }>(
          'SELECT id, showtime_id, user_id, status, expires_at, created_at, closed_at FROM holds WHERE id=$1 AND user_id=$2',
          [holdId, ctx.userId],
        )
      ).rows[0];
      if (!hold) throw new SeatHoldError(404, 'HOLD_NOT_FOUND');

      const items = (
        await tx.query<{
          seat_id: string;
          seat_type_id: string;
          seat_type: string;
          unit_price: string;
          row_label?: string;
          seat_number?: number;
        }>(
          `SELECT hi.seat_id, hi.seat_type_id, st.code AS seat_type, hi.unit_price::text,
                  s.row_label, s.seat_number
           FROM hold_items hi
           JOIN seats s ON s.id=hi.seat_id
           JOIN seat_types st ON st.id=hi.seat_type_id
           WHERE hi.hold_id=$1 ORDER BY hi.seat_id`,
          [holdId],
        )
      ).rows;

      const effectiveStatus =
        hold.status === 'ACTIVE' && hold.expires_at <= now ? 'EXPIRED' : hold.status;
      const remainingSeconds =
        effectiveStatus === 'ACTIVE'
          ? Math.max(0, Math.floor((hold.expires_at.getTime() - now.getTime()) / 1000))
          : 0;

      return {
        holdId: hold.id,
        showtimeId: hold.showtime_id,
        status: effectiveStatus,
        expiresAt: hold.expires_at.toISOString(),
        serverTime: now.toISOString(),
        remainingSeconds,
        items: items.map((i) => {
          const rowCode = i.row_label ?? 'A';
          const seatNum = i.seat_number ?? Number(i.seat_id);
          return {
            seatId: i.seat_id,
            seatTypeId: i.seat_type_id,
            seatType: i.seat_type,
            unitPrice: i.unit_price,
            rowCode,
            row_code: rowCode,
            seatNumber: seatNum,
            seat_number: seatNum,
            label: `${rowCode}${seatNum}`,
          };
        }),
        totalAmount: items.reduce((sum, item) => sum + BigInt(item.unit_price), 0n).toString(),
      };
    });
  }

  /** Alias for `getHold` to provide explicit naming for countdown & checkout status checks. */
  async getHoldStatus(ctx: CustomerSession, holdId: string): Promise<HoldStatusView> {
    return this.getHold(ctx, holdId);
  }

  /**
   * For SCRUM-89 (Khang - Payment Checkout).
   * Validates and locks hold within the checkout transaction `tx`.
   * Lock order matches all other booking operations: showtime (FOR SHARE) -> hold (FOR UPDATE) -> inventory (ORDER BY seat_id FOR UPDATE).
   * Guarantees that hold is ACTIVE, not expired, and all seats are still HELD for this hold.
   */
  async validateAndLockForCheckout(
    holdId: string,
    tx: PoolClient,
    customerId?: string,
  ): Promise<CheckoutHoldView> {
    databaseId.parse(holdId);
    if (customerId) databaseId.parse(customerId);

    const ref = (
      await tx.query<{ showtime_id: string }>(
        `SELECT showtime_id FROM holds WHERE id=$1 ${customerId ? 'AND user_id=$2' : ''}`,
        customerId ? [holdId, customerId] : [holdId],
      )
    ).rows[0];
    if (!ref) throw new SeatHoldError(404, 'HOLD_NOT_FOUND');

    // 1. Lock showtime FOR SHARE before locking hold/inventory (consistent deadlock-free lock order)
    const show = await this.repo.showtime(tx, ref.showtime_id);
    if (!show || show.status !== 'SCHEDULED' || show.room_status !== 'ACTIVE') {
      throw new SeatHoldError(409, 'SHOWTIME_UNAVAILABLE');
    }

    // 2. Lock hold FOR UPDATE
    const hold = (
      await tx.query<{
        id: string;
        showtime_id: string;
        user_id: string;
        status: string;
        expires_at: Date;
      }>(
        `SELECT id, showtime_id, user_id, status, expires_at FROM holds
         WHERE id=$1 ${customerId ? 'AND user_id=$2' : ''} FOR UPDATE`,
        customerId ? [holdId, customerId] : [holdId],
      )
    ).rows[0];

    if (!hold) throw new SeatHoldError(404, 'HOLD_NOT_FOUND');

    // 3. Lock inventory seats FOR UPDATE in ascending seat_id order
    const inventory = (
      await tx.query<{
        seat_id: string;
        state: string;
        hold_id: string;
      }>(
        `SELECT seat_id, state, hold_id FROM showtime_seat_inventory
         WHERE showtime_id=$1 AND hold_id=$2 ORDER BY seat_id FOR UPDATE`,
        [hold.showtime_id, hold.id],
      )
    ).rows;

    // 4. Sample database clock AFTER acquiring all row locks
    const now = await this.repo.now(tx);
    if (show.start_time <= now) {
      throw new SeatHoldError(409, 'SHOWTIME_UNAVAILABLE');
    }
    if (hold.status !== 'ACTIVE' || hold.expires_at <= now) {
      throw new SeatHoldError(409, 'HOLD_EXPIRED');
    }

    const items = (
      await tx.query<{
        seat_id: string;
        seat_type_id: string;
        seat_type: string;
        unit_price: string;
        row_label?: string;
        seat_number?: number;
      }>(
        `SELECT hi.seat_id, hi.seat_type_id, st.code AS seat_type, hi.unit_price::text,
                s.row_label, s.seat_number
         FROM hold_items hi
         JOIN seats s ON s.id=hi.seat_id
         JOIN seat_types st ON st.id=hi.seat_type_id
         WHERE hi.hold_id=$1 ORDER BY hi.seat_id`,
        [holdId],
      )
    ).rows;

    if (
      inventory.length !== items.length ||
      inventory.some((i) => i.state !== 'HELD' || i.hold_id !== hold.id)
    ) {
      throw new SeatHoldError(409, 'SEAT_INVENTORY_MISMATCH');
    }

    const remainingSeconds = Math.max(
      0,
      Math.floor((hold.expires_at.getTime() - now.getTime()) / 1000),
    );

    return {
      holdId: hold.id,
      showtimeId: hold.showtime_id,
      userId: hold.user_id,
      expiresAt: hold.expires_at.toISOString(),
      remainingSeconds,
      items: items.map((i) => {
        const rowCode = i.row_label ?? 'A';
        const seatNum = i.seat_number ?? Number(i.seat_id);
        return {
          seatId: i.seat_id,
          seatTypeId: i.seat_type_id,
          seatType: i.seat_type,
          unitPrice: i.unit_price,
          rowCode,
          row_code: rowCode,
          seatNumber: seatNum,
          seat_number: seatNum,
          label: `${rowCode}${seatNum}`,
        };
      }),
      totalAmount: items.reduce((sum, item) => sum + BigInt(item.unit_price), 0n).toString(),
    };
  }

  /**
   * For SCRUM-89 (Khang - Payment Checkout).
   * Commits the hold conversion into permanent booking within checkout transaction `tx`.
   * Enforces the same deadlock-free lock order (showtime -> hold -> inventory) and post-lock clock check.
   */
  async convertHoldToBooking(holdId: string, bookingId: string, tx: PoolClient): Promise<void> {
    databaseId.parse(holdId);
    databaseId.parse(bookingId);

    // 1. Read showtime_id from holds
    const ref = (
      await tx.query<{ showtime_id: string }>('SELECT showtime_id FROM holds WHERE id=$1', [holdId])
    ).rows[0];
    if (!ref) throw new SeatHoldError(404, 'HOLD_NOT_FOUND');

    // 2. Lock showtime FOR SHARE & verify showtime/room status
    const show = await this.repo.showtime(tx, ref.showtime_id);
    if (!show || show.status !== 'SCHEDULED' || show.room_status !== 'ACTIVE') {
      throw new SeatHoldError(409, 'SHOWTIME_UNAVAILABLE');
    }

    // 3. Lock hold FOR UPDATE & verify ACTIVE status
    const hold = (
      await tx.query<{ id: string; showtime_id: string; status: string; expires_at: Date }>(
        'SELECT id, showtime_id, status, expires_at FROM holds WHERE id=$1 FOR UPDATE',
        [holdId],
      )
    ).rows[0];

    if (!hold) throw new SeatHoldError(404, 'HOLD_NOT_FOUND');
    if (hold.status !== 'ACTIVE') throw new SeatHoldError(409, 'HOLD_NOT_ACTIVE');

    // 4. Lock inventory rows FOR UPDATE in ascending seat_id order
    await tx.query(
      `SELECT seat_id FROM showtime_seat_inventory
       WHERE showtime_id=$1 AND hold_id=$2 ORDER BY seat_id FOR UPDATE`,
      [hold.showtime_id, hold.id],
    );

    // 5. Sample database clock AFTER acquiring all locks & verify hold has not expired and show has not started
    const now = await this.repo.now(tx);
    if (show.start_time <= now) {
      throw new SeatHoldError(409, 'SHOWTIME_UNAVAILABLE');
    }
    if (hold.expires_at <= now) {
      throw new SeatHoldError(409, 'HOLD_EXPIRED');
    }

    // 6. Verify expected seat count, convert HELD -> SOLD, and mark hold CONVERTED
    const expectedCount = Number(
      (
        await tx.query<{ count: string }>(
          'SELECT count(*)::text AS count FROM hold_items WHERE hold_id=$1',
          [hold.id],
        )
      ).rows[0].count,
    );

    const updateResult = await tx.query(
      `UPDATE showtime_seat_inventory
       SET state='SOLD', booking_id=$3, hold_id=NULL, expires_at=NULL
       WHERE showtime_id=$1 AND hold_id=$2 AND state='HELD'`,
      [hold.showtime_id, hold.id, bookingId],
    );
    if ((updateResult.rowCount ?? 0) === 0 || updateResult.rowCount !== expectedCount) {
      throw new SeatHoldError(500, 'SEAT_CONVERSION_FAILED');
    }

    await tx.query("UPDATE holds SET status='CONVERTED', closed_at=$2 WHERE id=$1", [hold.id, now]);
  }

  async expireHolds(limit = 100): Promise<number> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
      throw new RangeError('Sweep limit must be 1-1000');
    const candidates = await this.pool.query<{ id: string; showtime_id: string }>(
      "SELECT id,showtime_id FROM holds WHERE status='ACTIVE' AND expires_at<=clock_timestamp() ORDER BY expires_at,id LIMIT $1",
      [limit],
    );
    let released = 0;
    for (const candidate of candidates.rows)
      released += await this.transaction(async (tx) => {
        await this.repo.showtime(tx, candidate.showtime_id);
        const hold = await this.repo.ownedHold(tx, candidate.id);
        const now = await this.repo.now(tx);
        if (!hold || hold.status !== 'ACTIVE' || hold.expires_at > now) return 0;
        return (await this.repo.releaseExpected(tx, hold, 'EXPIRED')).releasedSeatIds.length;
      });
    return released;
  }

  /** Accounts calls this after locking sessions(jti) FOR UPDATE and before revocation/commit. */
  async releaseHoldsOfSession(jti: string, tx: PoolClient): Promise<void> {
    const candidates = await tx.query<{ id: string; showtime_id: string }>(
      "SELECT id,showtime_id FROM holds WHERE session_id=$1 AND status='ACTIVE' ORDER BY showtime_id,id",
      [jti],
    );
    for (const id of [...new Set(candidates.rows.map((h) => h.showtime_id))])
      await this.repo.showtime(tx, id);
    for (const candidate of candidates.rows) {
      const hold = await this.repo.ownedHold(tx, candidate.id);
      if (hold) await this.repo.releaseExpected(tx, hold, 'RELEASED');
    }
  }

  async storageReady(): Promise<boolean> {
    return (
      await this.pool.query<{ ready: boolean }>(
        "SELECT to_regclass('holds') IS NOT NULL AND to_regclass('showtime_seat_inventory') IS NOT NULL AS ready",
      )
    ).rows[0].ready;
  }

  async getSeatMap(
    ctx: CustomerSession | null | undefined,
    showtimeId: string,
  ): Promise<SeatMapView> {
    databaseId.parse(showtimeId);
    return this.transaction(async (tx) => {
      if (ctx) {
        await this.repo.guardSession(tx, ctx);
      }
      const now = await this.repo.now(tx);
      const show = (
        await tx.query<{
          start_time: Date;
          status: string;
          room_id: string;
          layout_id: string | null;
          room_status: string;
          movie_id: string | null;
          movie_title: string | null;
          room_name: string;
          screen_type: string;
          grid_rows: number;
          grid_cols: number;
          local_date: string;
          local_time: string;
        }>(
          `SELECT s.start_time,s.status,s.room_id,s.layout_id,r.status AS room_status,
             s.movie_id,m.title AS movie_title,r.name AS room_name,r.screen_type,
             COALESCE(l.grid_rows,r.grid_rows) AS grid_rows,
             COALESCE(l.grid_cols,r.grid_cols) AS grid_cols,
             to_char(s.start_time AT TIME ZONE '${CINEMA_TIME_ZONE}','YYYY-MM-DD') AS local_date,
             to_char(s.start_time AT TIME ZONE '${CINEMA_TIME_ZONE}','HH24:MI') AS local_time
           FROM showtimes s JOIN rooms r ON r.id=s.room_id
           LEFT JOIN room_seat_layouts l ON l.id=s.layout_id
           LEFT JOIN movies m ON m.id=s.movie_id WHERE s.id=$1`,
          [showtimeId],
        )
      ).rows[0];
      if (!show) throw new SeatHoldError(404, 'SHOWTIME_NOT_FOUND');
      const seats = await tx.query<SeatMapSeat>(
        `SELECT
           s.id AS "seatId",
           st.code AS "seatType",
           CASE WHEN s.is_blocked THEN 'BLOCKED' WHEN i.seat_id IS NULL THEN 'UNAVAILABLE'
                WHEN i.state='HELD' AND i.expires_at<=$2 THEN 'AVAILABLE' ELSE i.state END AS state,
           COALESCE(i.state='HELD' AND i.expires_at>$2 AND h.user_id=$3,false) AS "heldByMe",
           (SELECT p.price::text FROM seat_type_prices p WHERE p.seat_type_id=s.seat_type_id
            AND p.effective_from<=$2 ORDER BY p.effective_from DESC LIMIT 1) AS "unitPrice",
           COALESCE(s.row_label, 'A') AS "rowLabel",
           COALESCE(s.row_label, 'A') AS "rowCode",
           COALESCE(s.row_label, 'A') AS "row_code",
           COALESCE(s.seat_number, s.id::integer) AS "seatNumber",
           COALESCE(s.seat_number, s.id::integer) AS "seat_number",
           COALESCE(s.row_label || s.seat_number::text, 'A' || s.id::text) AS "label",
           COALESCE(s.grid_row, 1) AS "gridRow",
           COALESCE(s.grid_col, s.id::integer) AS "gridCol",
           COALESCE(s.col_span, 1) AS "colSpan"
           FROM seats s JOIN seat_types st ON st.id=s.seat_type_id
           LEFT JOIN showtime_seat_inventory i ON i.seat_id=s.id AND i.showtime_id=$1
           LEFT JOIN holds h ON h.id=i.hold_id
           WHERE s.room_id=$4
             AND (($5::bigint IS NOT NULL AND s.layout_id=$5) OR ($5::bigint IS NULL AND s.is_active))
           ORDER BY COALESCE(s.grid_row, 1), COALESCE(s.grid_col, s.id::integer), s.id`,
        [showtimeId, now, ctx ? ctx.userId : null, show.room_id, show.layout_id ?? null],
      );
      return {
        showtimeId,
        serverTime: now.toISOString(),
        bookable:
          show.status === 'SCHEDULED' && show.room_status === 'ACTIVE' && show.start_time > now,
        showtime: {
          movieId: show.movie_id,
          movieTitle: show.movie_title,
          roomName: show.room_name,
          screenType: show.screen_type,
          startTime: show.start_time.toISOString(),
          date: show.local_date,
          time: show.local_time,
          gridRows: show.grid_rows,
          gridCols: show.grid_cols,
        },
        room: {
          id: show.room_id,
          name: show.room_name,
          screenType: show.screen_type,
          gridRows: show.grid_rows,
          gridCols: show.grid_cols,
        },
        seats: seats.rows,
      };
    });
  }
}
