import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import { PgBookingSalesRead } from '../booking-ticketing/booking-sales.read.js';

/** UC14 on real PostgreSQL, built from the REAL migrations so the ticket states are the shipped ones. */
const url = process.env.TEST_DATABASE_URL;
const migration = (name: string) =>
  readFile(new URL(`../../../../db/migrations/${name}`, import.meta.url), 'utf8');

describe('UC14 revenue on real PostgreSQL', { skip: !url, concurrency: false }, () => {
  const schema = 'revenue_' + randomUUID().replaceAll('-', '');
  let admin: pg.Pool;
  let pool: pg.Pool;
  let sales: PgBookingSalesRead;

  const period = (from: string, to: string, movieId: string | null = null) => ({
    from,
    to,
    movieId,
    showtimeId: null,
  });

  /** One hold and its booking with one ticket; `booking`/`ticket` control the final state. */
  async function sell(
    n: number,
    sale: {
      showtime: number;
      seat: number;
      price: number;
      paidAt: string;
      booking?: 'VALID' | 'CANCELLED';
    },
  ) {
    const status = sale.booking ?? 'VALID';
    await pool.query(
      `INSERT INTO holds(id,showtime_id,user_id,session_id,status,expires_at)
         OVERRIDING SYSTEM VALUE VALUES ($1,$2,1,'s','CONVERTED',now())`,
      [n, sale.showtime],
    );
    await pool.query(
      `INSERT INTO bookings(id,booking_code,hold_id,user_id,showtime_id,status,total_amount,
                            created_at,cancelled_at)
         OVERRIDING SYSTEM VALUE
         VALUES ($1,$6,$1,1,$2,$3,$4,$5,CASE WHEN $7::boolean THEN now() END)`,
      [n, sale.showtime, status, sale.price, sale.paidAt, `B${n}`, status === 'CANCELLED'],
    );
    await pool.query(
      `INSERT INTO tickets(booking_id,showtime_id,seat_id,seat_type_id,unit_price,qr_code,status)
         SELECT $1,$2,id,seat_type_id,$4,$6,$5 FROM seats WHERE id=$3`,
      [n, sale.showtime, sale.seat, sale.price, status, `Q${n}`],
    );
  }

  before(async () => {
    if (!url || !/test/i.test(new URL(url).pathname))
      throw new Error('Use an explicitly named test database');
    admin = new pg.Pool({ connectionString: url, max: 1 });
    await admin.query('CREATE EXTENSION IF NOT EXISTS btree_gist'); // needed by 003's EXCLUDE
    await admin.query('CREATE SCHEMA ' + schema);
    pool = new pg.Pool({
      connectionString: url,
      options: '-c search_path=' + schema + ',public',
      max: 1,
    });
    for (const file of [
      '001_extensions_accounts.sql',
      '002_catalog.sql',
      '003_cinema_scheduling.sql',
      '004_booking.sql',
      '007_seed_reference_data.sql',
    ])
      await pool.query(await migration(file));
    await pool.query(`
      INSERT INTO users(id,role,full_name,email,password_hash) OVERRIDING SYSTEM VALUE VALUES
        (1,'CUSTOMER','C','c@example.test','x'),(2,'ADMIN','A','a@example.test','x'),
        (3,'DISTRIBUTOR','D1','d1@example.test','x'),(4,'DISTRIBUTOR','D2','d2@example.test','x');
      INSERT INTO sessions(jti,user_id,expires_at) VALUES ('s',1,now()+interval '1 day');
      INSERT INTO rooms(name,screen_type,grid_rows,grid_cols) VALUES ('R1','2D',1,10);
      INSERT INTO seats(room_id,row_label,seat_number,seat_type_id,grid_row,grid_col)
        SELECT 1,'A',n,(SELECT id FROM seat_types WHERE code=CASE WHEN n=2 THEN 'VIP' ELSE 'STANDARD' END),1,n
        FROM generate_series(1,6) n ORDER BY n;
      INSERT INTO movies(distributor_id,title,synopsis,duration_min,release_date) VALUES
        (3,'Own film','x',100,'2026-01-01'),(4,'Other film','x',100,'2026-01-01');
      INSERT INTO showtimes(movie_id,room_id,start_time,cleaning_minutes,end_time,created_by) VALUES
        (1,1,'2026-12-10 10:00+07',15,'2026-12-10 12:00+07',2),
        (2,1,'2026-12-10 14:00+07',15,'2026-12-10 16:00+07',2);`);

    // 00:30 on 01/12 in Vietnam is still 30/11 in UTC.
    await sell(1, { showtime: 1, seat: 1, price: 80000, paidAt: '2026-12-01 00:30+07' });
    await sell(2, { showtime: 1, seat: 2, price: 120000, paidAt: '2026-12-02 23:59+07' });
    await sell(3, {
      showtime: 1,
      seat: 3,
      price: 80000,
      paidAt: '2026-12-02 09:00+07',
      booking: 'CANCELLED',
    });
    await sell(4, { showtime: 1, seat: 4, price: 80000, paidAt: '2026-11-30 23:59+07' });
    await sell(5, { showtime: 1, seat: 5, price: 80000, paidAt: '2026-12-03 00:00+07' });
    await sell(6, { showtime: 2, seat: 6, price: 500000, paidAt: '2026-12-02 10:00+07' });
    // A seat that is only held has no ticket at all.
    await pool.query(`INSERT INTO holds(id,showtime_id,user_id,session_id,expires_at)
                      OVERRIDING SYSTEM VALUE VALUES (99,1,1,'s',now()+interval '10 minutes')`);
    sales = new PgBookingSalesRead(pool);
  });

  after(async () => {
    if (pool) await pool.end();
    if (admin) {
      await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await admin.end();
    }
  });

  test('counts only paid, uncancelled tickets of own films, by Vietnam sale day', async () => {
    const summary = await sales.getOwnedRevenue('3', period('2026-12-01', '2026-12-02'));
    assert.deepEqual(summary.totals, { tickets: 2, revenue: '200000' });
    assert.deepEqual(summary.byDate, [
      { date: '2026-12-01', tickets: 1, revenue: '80000' },
      { date: '2026-12-02', tickets: 1, revenue: '120000' },
    ]);
    assert.deepEqual(
      summary.byMovie.map((m) => m.title),
      ['Own film'],
    );
    assert.equal(summary.byShowtime[0]!.roomName, 'R1');
    assert.deepEqual(
      summary.byTicketType.map((t) => t.tickets),
      [1, 1, 0],
    );
  });

  test('asking for another distributor film returns nothing', async () => {
    const summary = await sales.getOwnedRevenue('3', period('2026-12-01', '2026-12-31', '2'));
    assert.deepEqual(summary.totals, { tickets: 0, revenue: '0' });
    assert.deepEqual(
      summary.options.movies.map((m) => m.title),
      ['Own film'],
    );
  });
});
