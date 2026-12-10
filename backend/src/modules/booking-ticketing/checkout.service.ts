import { createHash, randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  CANCELLATION_CONFLICT_CODE,
  cancellationBlock,
  refundFor,
} from './booking-cancellation.js';
import { PgCheckoutRepository } from './checkout.repository.js';
import { cancelBookingInput, cancelPaymentInput, payInput } from './checkout.types.js';
import type {
  BookingListItem,
  BookingView,
  CancelBookingView,
  CheckoutView,
  PaymentResult,
  PaymentSummary,
} from './checkout.types.js';
import { PgSeatHoldRepository } from './seat-hold.repository.js';
import { databaseId, SeatHoldError } from './seat-hold.types.js';
import type { BusinessConflict, CustomerSession, HoldResult } from './seat-hold.types.js';

interface Outcome<T> {
  status: number;
  data: T | BusinessConflict;
  replayed?: boolean;
}

// 32 symbols, so `byte % 32` is unbiased. No I/O/0/1 to keep the code readable at the counter.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newBookingCode = () =>
  'CH' + Array.from(randomBytes(8), (byte) => CODE_ALPHABET[byte % 32]).join('');

/**
 * UC08 steps 3-9 (SAD 4.3 checkout invariants).
 *
 * Lock order, identical to SeatHoldingService.releaseHold / expireHolds so the two cannot deadlock:
 *   session+user (FOR SHARE) -> request receipt -> showtime (FOR SHARE) -> hold (FOR UPDATE)
 *   -> inventory rows by ascending seat_id (FOR UPDATE) -> read clock_timestamp() AFTER all locks.
 *
 * Success writes payment + booking + tickets + SOLD seats + CONVERTED hold in ONE transaction.
 * Failure and Cancelled end the hold (one attempt ends a hold, see payments.hold_id UNIQUE).
 */
export class CheckoutService {
  constructor(
    private readonly pool: Pool,
    /** Honour `simulate` from the request. Pass false in production. */
    private readonly allowSimulate = false,
    private readonly holds = new PgSeatHoldRepository(),
    private readonly repo = new PgCheckoutRepository(),
  ) {}

  // TODO: transaction() and receipt() duplicate SeatHoldingService; extract a shared helper after CH-72.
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
      await this.holds.guardSession(tx, ctx);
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
      await this.holds.guardSession(tx, ctx);
      return result;
    });
    const serverTime = (
      await this.pool.query<{ now: Date }>('SELECT clock_timestamp() AS now')
    ).rows[0].now.toISOString();
    return { ...outcome, serverTime, replayed: outcome.replayed ?? false };
  }

  /** UC08 step 5-8: "Xác nhận thanh toán". */
  async pay(ctx: CustomerSession, input: unknown): Promise<HoldResult<CheckoutView>> {
    const req = payInput.parse(input);
    const result: PaymentResult = this.allowSimulate && req.simulate ? req.simulate : 'SUCCESS';
    return this.receipt<CheckoutView>(
      ctx,
      'PAY',
      req.idempotencyKey,
      { holdId: req.holdId, method: req.method, simulate: req.simulate ?? null },
      (tx) => this.settle(tx, ctx, req.holdId, req.method, result),
    );
  }

  /** UC08 alternative flow: the customer leaves the payment page with "Hủy". */
  async cancel(ctx: CustomerSession, input: unknown): Promise<HoldResult<CheckoutView>> {
    const req = cancelPaymentInput.parse(input);
    return this.receipt<CheckoutView>(
      ctx,
      'CANCEL_PAYMENT',
      req.idempotencyKey,
      { holdId: req.holdId },
      (tx) => this.settle(tx, ctx, req.holdId, 'SIMULATED', 'CANCELLED'),
    );
  }

  /**
   * UC10 Cancel Ticket (steps 2, 4-6, A1, A2, A4): cancels a WHOLE booking of the signed-in
   * customer in one transaction, behind the same idempotency receipt as payment, so a retry after
   * a lost answer returns the stored result and never cancels or refunds twice.
   */
  async cancelBooking(
    ctx: CustomerSession,
    bookingId: string,
    input: unknown,
  ): Promise<HoldResult<CancelBookingView>> {
    const id = databaseId.parse(bookingId);
    const req = cancelBookingInput.parse(input);
    return this.receipt<CancelBookingView>(
      ctx,
      'CANCEL_BOOKING',
      req.idempotencyKey,
      { bookingId: id },
      (tx) => this.cancelTx(tx, ctx, id),
    );
  }

  /**
   * SAD 4.3 lock order, the same as hold, release and pay: session (receipt) -> showtime FOR SHARE
   * -> booking FOR UPDATE -> the booking's seats FOR UPDATE in ascending seat_id -> the clock.
   * The clock is read only after every lock, so the cut-off is judged on the moment the work
   * really starts, never before a wait. Any broken invariant throws: the transaction rolls back,
   * the booking is unchanged and the customer sees the "cancellation failed" message (A4).
   */
  private async cancelTx(
    tx: PoolClient,
    ctx: CustomerSession,
    bookingId: string,
  ): Promise<Outcome<CancelBookingView>> {
    const showtimeId = await this.repo.bookingShowtimeId(tx, bookingId, ctx.userId);
    if (!showtimeId) return { status: 404, data: { code: 'BOOKING_NOT_FOUND' } };

    const show = await this.holds.showtime(tx, showtimeId); // 1) showtime FOR SHARE
    const booking = await this.repo.lockBooking(tx, bookingId, ctx.userId); // 2) booking FOR UPDATE
    if (!show || !booking) return { status: 404, data: { code: 'BOOKING_NOT_FOUND' } };
    const seats = await this.repo.lockBookingInventory(tx, showtimeId, bookingId); // 3) seats
    const now = await this.holds.now(tx); // 4) the clock, after every lock
    const cutoffHours = await this.repo.cancelBeforeHours(tx);

    const block = cancellationBlock({
      status: booking.status,
      showtimeStart: show.start_time,
      now,
      cutoffHours,
    });
    if (block) return { status: 409, data: { code: CANCELLATION_CONFLICT_CODE[block] } };

    // One transaction: tickets, seats, booking and refund change together or not at all.
    const tickets = await this.repo.cancelTickets(tx, bookingId);
    const released = await this.repo.releaseSoldSeats(tx, showtimeId, bookingId);
    if (tickets === 0 || tickets !== released || seats.some((s) => s.state !== 'SOLD')) {
      throw new Error('CANCEL_INVARIANT_VIOLATED: tickets and sold seats of the booking differ');
    }
    if ((await this.repo.markBookingCancelled(tx, bookingId, now)) !== 1) {
      throw new Error('CANCEL_INVARIANT_VIOLATED: booking was not VALID');
    }
    const payment = await this.repo.successfulPayment(tx, bookingId);
    if (!payment) throw new Error('CANCEL_INVARIANT_VIOLATED: booking has no successful payment');
    const refund = refundFor(payment.amount);
    await this.repo.insertRefund(tx, { paymentId: payment.id, bookingId, refund });

    return {
      status: 200,
      data: {
        bookingId,
        bookingCode: booking.code,
        status: 'CANCELLED',
        displayStatus: 'CANCELLED',
        cancelledAt: now.toISOString(),
        ticketsCancelled: tickets,
        refund,
      },
    };
  }

  private async settle(
    tx: PoolClient,
    ctx: CustomerSession,
    holdId: string,
    method: string,
    result: PaymentResult,
  ): Promise<Outcome<CheckoutView>> {
    const showtimeId = await this.repo.holdShowtimeId(tx, holdId, ctx.userId);
    if (!showtimeId) return { status: 404, data: { code: 'HOLD_NOT_FOUND' } };

    const show = await this.holds.showtime(tx, showtimeId); // 1) showtime FOR SHARE
    const hold = await this.holds.ownedHold(tx, holdId, ctx.userId); // 2) hold FOR UPDATE
    if (!show || !hold) return { status: 404, data: { code: 'HOLD_NOT_FOUND' } };
    if (hold.status !== 'ACTIVE') return { status: 409, data: { code: 'HOLD_NOT_ACTIVE' } };

    const items = await this.repo.lockHoldInventory(tx, showtimeId, holdId); // 3) inventory
    const now = await this.holds.now(tx); // 4) the clock is read only after every lock/wait

    if (hold.expires_at <= now) {
      await this.holds.releaseExpected(tx, hold, 'EXPIRED');
      return { status: 409, data: { code: 'HOLD_EXPIRED' } };
    }
    if (result === 'SUCCESS' && (show.status !== 'SCHEDULED' || show.start_time <= now)) {
      await this.holds.releaseExpected(tx, hold, 'RELEASED');
      return { status: 409, data: { code: 'SHOWTIME_UNAVAILABLE' } };
    }

    if (result !== 'SUCCESS') {
      await this.holds.releaseExpected(tx, hold, 'RELEASED');
      const amount = items.reduce((sum, i) => sum + BigInt(i.unit_price), 0n).toString();
      const paymentId = await this.repo.insertPayment(tx, {
        userId: ctx.userId,
        showtimeId,
        holdId,
        bookingId: null,
        amount,
        method,
        status: result,
      });
      return { status: 200, data: { result, holdId, paymentId, totalAmount: amount } };
    }

    // ---- SUCCESS: payment + booking + tickets + SOLD seats in this one transaction ----
    const code = newBookingCode();
    const booking = await this.repo.insertBooking(tx, {
      code,
      holdId,
      userId: ctx.userId,
      showtimeId,
    });
    const tickets = await this.repo.insertTickets(tx, booking.id, showtimeId, holdId);
    const sold = await this.repo.markSold(tx, showtimeId, holdId, booking.id);
    // Invariant: tickets == seats turned SOLD == seats locked for this hold. Any drift rolls back.
    if (tickets.length === 0 || sold !== tickets.length || sold !== items.length)
      throw new Error('CHECKOUT_INVARIANT_VIOLATED');
    await this.repo.convertHold(tx, holdId, now);
    const paymentId = await this.repo.insertPayment(tx, {
      userId: ctx.userId,
      showtimeId,
      holdId,
      bookingId: booking.id,
      amount: booking.total,
      method,
      status: 'SUCCESS',
    });
    return {
      status: 201,
      data: {
        result: 'SUCCESS',
        holdId,
        paymentId,
        totalAmount: booking.total,
        bookingId: booking.id,
        bookingCode: code,
      },
    };
  }

  /** UC08 step 3: summary for the payment page. Only the owner's ACTIVE, unexpired hold. */
  async paymentSummary(ctx: CustomerSession, holdId: string): Promise<PaymentSummary> {
    databaseId.parse(holdId);
    const found = await this.repo.paymentSummary(this.pool, holdId, ctx.userId);
    if (!found) throw new SeatHoldError(404, 'HOLD_NOT_FOUND');
    if (found.status !== 'ACTIVE') throw new SeatHoldError(409, 'HOLD_NOT_ACTIVE');
    if (found.expired) throw new SeatHoldError(409, 'HOLD_EXPIRED');
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { status, expired, ...summary } = found;
    return summary;
  }

  /** UC09 steps 2-3: the caller's own bookings, newest first. The id comes from the session. */
  async myBookings(ctx: CustomerSession): Promise<BookingListItem[]> {
    return this.repo.bookingsForUser(this.pool, ctx.userId);
  }

  /**
   * UC08 step 9 (e-ticket) and UC09 step 5 (booking details). The owner is checked in the SQL
   * (`b.user_id=$2`): anyone but the owner gets 404, never a hint that the booking exists.
   */
  async booking(ctx: CustomerSession, bookingId: string): Promise<BookingView> {
    databaseId.parse(bookingId);
    const view = await this.repo.bookingView(this.pool, bookingId, ctx.userId);
    if (!view) throw new SeatHoldError(404, 'BOOKING_NOT_FOUND');
    return view;
  }
}
