import type { PoolClient } from 'pg';
import { mapShowtime, showtimeSelect } from './scheduling.repository.js';
import type { ScheduledShowtime } from './scheduling.types.js';

export interface StoredShowtime {
  id: string;
  movie_id: string;
  room_id: string;
  request_id: string | null;
  layout_id: string | null;
  start_time: Date;
  end_time: Date;
  cleaning_minutes: number;
  status: string;
  version: string;
}

export async function storedShowtime(tx: PoolClient, id: string, lock = false) {
  return (
    await tx.query<StoredShowtime>(
      `SELECT sh.id::text, sh.movie_id::text,
    sh.room_id::text, sh.request_id::text, sh.layout_id::text, sh.start_time, sh.end_time,
    sh.cleaning_minutes, sh.status,
    md5(concat_ws('|',sh.movie_id,sh.room_id,sh.request_id,sh.start_time,sh.end_time,
      sh.cleaning_minutes,sh.layout_id,sh.status,sh.updated_at,sh.cancelled_at)) AS version
    FROM showtimes sh WHERE sh.id=$1 ${lock ? 'FOR UPDATE' : ''}`,
      [id],
    )
  ).rows[0];
}

export async function showtimeView(tx: PoolClient, id: string) {
  return mapShowtime(
    (await tx.query<ScheduledShowtime>(`${showtimeSelect} WHERE sh.id=$1`, [id])).rows[0]!,
  );
}

export async function seatCounts(tx: PoolClient, id: string, now: Date) {
  // Union seats rather than counting a purchase twice when both inventory and ticket exist.
  const counts = (
    await tx.query<{ held: number; sold: number }>(
      `SELECT
    count(*) FILTER (WHERE state='HELD' AND expires_at > $2)::int AS held,
    (SELECT count(*)::int FROM (
      SELECT seat_id FROM showtime_seat_inventory WHERE showtime_id=$1 AND state='SOLD'
      UNION SELECT seat_id FROM tickets WHERE showtime_id=$1 AND status='VALID'
    ) sold_seats) AS sold
    FROM showtime_seat_inventory WHERE showtime_id=$1`,
      [id, now],
    )
  ).rows[0]!;
  return counts;
}

export async function lockSeats(tx: PoolClient, id: string) {
  // Same order as checkout: showtime -> holds -> inventory. The exclusive showtime lock
  // blocks new UC07 holds and checkout (which both acquire FOR SHARE on this showtime).
  await tx.query('SELECT id FROM holds WHERE showtime_id=$1 ORDER BY id FOR UPDATE', [id]);
  await tx.query(
    'SELECT seat_id FROM showtime_seat_inventory WHERE showtime_id=$1 ORDER BY seat_id FOR UPDATE',
    [id],
  );
}

export async function expireSeats(tx: PoolClient, id: string, now: Date) {
  await tx.query(
    `UPDATE holds SET status='EXPIRED',closed_at=$2
    WHERE showtime_id=$1 AND status='ACTIVE' AND expires_at <= $2`,
    [id, now],
  );
  await tx.query(
    `UPDATE showtime_seat_inventory SET state='AVAILABLE',hold_id=NULL,expires_at=NULL
    WHERE showtime_id=$1 AND state='HELD' AND expires_at <= $2`,
    [id, now],
  );
}

export async function recordChange(
  tx: PoolClient,
  id: string,
  actorId: string,
  action: 'UPDATE' | 'CANCEL',
  oldValue: unknown,
  newValue: unknown,
  reason: string | null = null,
) {
  await tx.query(
    `INSERT INTO audit_log(actor_id,entity_type,entity_id,action,old_value,new_value,reason)
    VALUES($1,'SHOWTIME',$2,$3,$4::jsonb,$5::jsonb,$6)`,
    [actorId, id, action, JSON.stringify(oldValue), JSON.stringify(newValue), reason],
  );
}
