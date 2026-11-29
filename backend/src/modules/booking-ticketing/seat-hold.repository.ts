import type { PoolClient } from 'pg';
import { SeatHoldError, type CustomerSession } from './seat-hold.types.js';

export interface LockedShowtime {
  id: string;
  room_id: string;
  layout_id?: string | null;
  start_time: Date;
  status: string;
  room_status: string;
}
export interface LockedInventory {
  seat_id: string;
  state: string;
  expires_at: Date | null;
  hold_id: string | null;
  seat_type_id: string;
  seat_type: string;
  layout_id?: string | null;
  is_active: boolean;
  is_blocked: boolean;
  row_label?: string;
  seat_number?: number;
}
export interface StoredHold {
  id: string;
  showtime_id: string;
  status: string;
  expires_at: Date;
}

export interface ReleaseOutcome {
  releasedSeatIds: string[];
  status: string;
}

/** SQL only: transaction ownership remains in SeatHoldingService. */
export class PgSeatHoldRepository {
  async guardSession(tx: PoolClient, ctx: CustomerSession): Promise<void> {
    const result = await tx.query<{
      role: string;
      status: string;
      expires_at: Date;
      revoked_at: Date | null;
    }>(
      `SELECT u.role,u.status,s.expires_at,s.revoked_at FROM sessions s JOIN users u ON u.id=s.user_id
       WHERE s.jti=$1 AND s.user_id=$2 FOR SHARE OF s,u`,
      [ctx.jti, ctx.userId],
    );
    const session = result.rows[0];
    const now = await this.now(tx);
    if (!session || session.revoked_at || session.expires_at <= now || session.status !== 'ACTIVE')
      throw new SeatHoldError(401, 'SESSION_INVALID');
    if (session.role !== 'CUSTOMER') throw new SeatHoldError(403, 'CUSTOMER_REQUIRED');
  }

  async now(tx: PoolClient): Promise<Date> {
    return (
      await tx.query<{ now: Date }>("SELECT date_trunc('milliseconds',clock_timestamp()) AS now")
    ).rows[0].now;
  }

  async showtime(tx: PoolClient, id: string): Promise<LockedShowtime | undefined> {
    return (
      await tx.query<LockedShowtime>(
        `SELECT s.id,s.room_id,s.layout_id,s.start_time,s.status,r.status AS room_status FROM showtimes s
         JOIN rooms r ON r.id=s.room_id WHERE s.id=$1 FOR SHARE OF s`,
        [id],
      )
    ).rows[0];
  }

  async selection(
    tx: PoolClient,
    showtime: LockedShowtime,
    ids: string[],
  ): Promise<LockedInventory[]> {
    return (
      await tx.query<LockedInventory>(
        `SELECT i.seat_id,i.state,i.hold_id,i.expires_at,s.seat_type_id,st.code AS seat_type,s.layout_id,s.is_active,s.is_blocked,
                s.row_label,s.seat_number
       FROM showtime_seat_inventory i JOIN seats s ON s.id=i.seat_id JOIN seat_types st ON st.id=s.seat_type_id
       WHERE i.showtime_id=$1 AND s.room_id=$2 AND i.seat_id=ANY($3::bigint[])
       ORDER BY i.seat_id FOR UPDATE OF i FOR SHARE OF s`,
        [showtime.id, showtime.room_id, ids],
      )
    ).rows;
  }

  async ownedHold(tx: PoolClient, id: string, userId?: string): Promise<StoredHold | undefined> {
    return (
      await tx.query<StoredHold>(
        `SELECT id,showtime_id,status,expires_at FROM holds WHERE id=$1
       AND ($2::bigint IS NULL OR user_id=$2) FOR UPDATE`,
        [id, userId ?? null],
      )
    ).rows[0];
  }

  async releaseExpected(
    tx: PoolClient,
    hold: StoredHold,
    reason: 'RELEASED' | 'EXPIRED',
  ): Promise<ReleaseOutcome> {
    if (hold.status !== 'ACTIVE') return { releasedSeatIds: [], status: hold.status };
    await tx.query(
      'SELECT seat_id FROM showtime_seat_inventory WHERE showtime_id=$1 AND hold_id=$2 ORDER BY seat_id FOR UPDATE',
      [hold.showtime_id, hold.id],
    );
    const now = await this.now(tx);
    const rows = await tx.query<{ seat_id: string }>(
      `UPDATE showtime_seat_inventory SET state='AVAILABLE',hold_id=NULL,expires_at=NULL
       WHERE showtime_id=$1 AND hold_id=$2 AND state='HELD' RETURNING seat_id`,
      [hold.showtime_id, hold.id],
    );
    const updated = await tx.query<{ status: string }>(
      'UPDATE holds SET status=$2,closed_at=$3 WHERE id=$1 RETURNING status',
      [hold.id, hold.expires_at <= now ? 'EXPIRED' : reason, now],
    );
    return {
      releasedSeatIds: rows.rows.map((row) => row.seat_id),
      status: updated.rows[0].status,
    };
  }
}
