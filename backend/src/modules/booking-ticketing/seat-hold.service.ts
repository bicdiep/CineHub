import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { PgSeatHoldRepository } from './seat-hold.repository.js';
import { createHoldInput, databaseId, releaseHoldInput, SeatHoldError } from './seat-hold.types.js';
import type {
  BusinessConflict,
  CustomerSession,
  HoldItem,
  HoldResult,
  HoldView,
  ReleaseView,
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
        if (seats.length !== sorted.length || seats.some((s) => !s.is_active || s.is_blocked))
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
          items.push({
            seatId: seat.seat_id,
            seatTypeId: seat.seat_type_id,
            seatType: seat.seat_type,
            unitPrice: price,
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
        return {
          status: 200,
          data: {
            holdId: hold.id,
            releasedSeatIds: await this.repo.releaseExpected(tx, hold, 'RELEASED'),
          },
        };
      },
    );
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
        return (await this.repo.releaseExpected(tx, hold, 'EXPIRED')).length;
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

  async getSeatMap(ctx: CustomerSession, showtimeId: string) {
    databaseId.parse(showtimeId);
    return this.transaction(async (tx) => {
      await this.repo.guardSession(tx, ctx);
      const now = await this.repo.now(tx);
      const show = (
        await tx.query<{ start_time: Date; status: string; room_id: string; room_status: string }>(
          'SELECT s.start_time,s.status,s.room_id,r.status AS room_status FROM showtimes s JOIN rooms r ON r.id=s.room_id WHERE s.id=$1',
          [showtimeId],
        )
      ).rows[0];
      if (!show) throw new SeatHoldError(404, 'SHOWTIME_NOT_FOUND');
      const seats = await tx.query<{
        seatId: string;
        seatType: string;
        state: string;
        heldByMe: boolean;
        unitPrice: string | null;
      }>(
        `SELECT s.id AS "seatId",st.code AS "seatType",
         CASE WHEN s.is_blocked THEN 'BLOCKED' WHEN i.seat_id IS NULL THEN 'UNAVAILABLE'
              WHEN i.state='HELD' AND i.expires_at<=$2 THEN 'AVAILABLE' ELSE i.state END AS state,
         COALESCE(i.state='HELD' AND i.expires_at>$2 AND h.user_id=$3,false) AS "heldByMe",
         (SELECT p.price::text FROM seat_type_prices p WHERE p.seat_type_id=s.seat_type_id
          AND p.effective_from<=$2 ORDER BY p.effective_from DESC LIMIT 1) AS "unitPrice"
         FROM seats s JOIN seat_types st ON st.id=s.seat_type_id
         LEFT JOIN showtime_seat_inventory i ON i.seat_id=s.id AND i.showtime_id=$1
         LEFT JOIN holds h ON h.id=i.hold_id WHERE s.room_id=$4 AND s.is_active ORDER BY s.id`,
        [showtimeId, now, ctx.userId, show.room_id],
      );
      return {
        showtimeId,
        serverTime: now.toISOString(),
        bookable:
          show.status === 'SCHEDULED' && show.room_status === 'ACTIVE' && show.start_time > now,
        seats: seats.rows,
      };
    });
  }
}
