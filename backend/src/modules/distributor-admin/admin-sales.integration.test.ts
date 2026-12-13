import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import { PgBookingSalesRead } from '../booking-ticketing/booking-sales.read.js';

const url = process.env.TEST_DATABASE_URL;
const migration = (name: string) =>
  readFile(new URL(`../../../../db/migrations/${name}`, import.meta.url), 'utf8');

describe(
  'UC21 & UC25 admin sales and tickets on real PostgreSQL',
  { skip: !url, concurrency: false },
  () => {
    const schema = 'admin_sales_' + randomUUID().replaceAll('-', '');
    let admin: pg.Pool;
    let pool: pg.Pool;
    let sales: PgBookingSalesRead;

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
        [n, sale.showtime, status, sale.price, sale.paidAt, `CH-BKG-${n}`, status === 'CANCELLED'],
      );
      await pool.query(
        `INSERT INTO tickets(id,booking_id,showtime_id,seat_id,seat_type_id,unit_price,qr_code,status)
         OVERRIDING SYSTEM VALUE
         SELECT $1,$1,$2,id,seat_type_id,$4,$6,$5 FROM seats WHERE id=$3`,
        [n, sale.showtime, sale.seat, sale.price, status, `CH1-Q${n}`],
      );
    }

    before(async () => {
      if (!url || !/test/i.test(new URL(url).pathname))
        throw new Error('Use an explicitly named test database');
      admin = new pg.Pool({ connectionString: url, max: 1 });
      await admin.query('CREATE EXTENSION IF NOT EXISTS btree_gist');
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
        (1,'CUSTOMER','Nguyen Van A','a@example.test','x'),
        (2,'ADMIN','Admin','admin@example.test','x'),
        (3,'DISTRIBUTOR','D1','d1@example.test','x'),
        (4,'DISTRIBUTOR','D2','d2@example.test','x');
      INSERT INTO sessions(jti,user_id,expires_at) VALUES ('s',1,now()+interval '1 day');
      INSERT INTO rooms(name,screen_type,grid_rows,grid_cols) VALUES ('R1','2D',1,10),('R2','IMAX',1,10);
      INSERT INTO seats(room_id,row_label,seat_number,seat_type_id,grid_row,grid_col)
        SELECT 1,'A',n,(SELECT id FROM seat_types WHERE code='STANDARD'),1,n FROM generate_series(1,4) n
        UNION ALL
        SELECT 2,'B',n,(SELECT id FROM seat_types WHERE code='VIP'),1,n FROM generate_series(1,4) n;
      INSERT INTO movies(distributor_id,title,synopsis,duration_min,release_date) VALUES
        (3,'Phim Mot','x',100,'2026-01-01'),(4,'Phim Hai','x',120,'2026-01-01');
      INSERT INTO showtimes(movie_id,room_id,start_time,cleaning_minutes,end_time,created_by) VALUES
        (1,1,'2026-12-10 10:00+07',15,'2026-12-10 12:00+07',2),
        (2,2,'2026-12-10 14:00+07',15,'2026-12-10 16:00+07',2);`);

      await sell(1, { showtime: 1, seat: 1, price: 80000, paidAt: '2026-12-01 00:30+07' });
      await sell(2, { showtime: 2, seat: 5, price: 150000, paidAt: '2026-12-02 10:00+07' });
      await sell(3, {
        showtime: 1,
        seat: 2,
        price: 80000,
        paidAt: '2026-12-02 09:00+07',
        booking: 'CANCELLED',
      });
      const payment = await pool.query<{ id: string }>(
        `INSERT INTO payments(user_id,showtime_id,hold_id,booking_id,amount,method,status)
         VALUES (1,1,3,3,80000,'SIMULATED','SUCCESS') RETURNING id`,
      );
      await pool.query(
        `INSERT INTO refunds(payment_id,booking_id,amount,status,created_at)
         VALUES ($1,3,80000,'COMPLETED','2026-12-02 10:00+07')`,
        [payment.rows[0]!.id],
      );
      sales = new PgBookingSalesRead(pool);
    });

    after(async () => {
      if (pool) await pool.end();
      if (admin) {
        await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
        await admin.end();
      }
    });

    test('UC21 aggregates all distributors and rooms using UC14 rules', async () => {
      const summary = await sales.getCinemaSales({
        from: '2026-12-01',
        to: '2026-12-02',
        movieId: null,
        roomId: null,
        showtimeId: null,
        distributorId: null,
        ticketType: null,
      });
      assert.deepEqual(summary.totals, { tickets: 3 - 1, revenue: '230000' });
      assert.deepEqual(
        summary.byRoom.map((r) => [r.roomName, r.revenue]),
        [
          ['R2', '150000'],
          ['R1', '80000'],
        ],
      );
    });

    test('UC25 lists VALID and CANCELLED tickets with search, filter, and detail', async () => {
      const all = await sales.listAdminTickets({
        keyword: null,
        status: null,
        movieId: null,
        roomId: null,
        showtimeId: null,
        distributorId: null,
        ticketType: null,
        from: null,
        to: null,
        page: 1,
        size: 20,
      });
      assert.equal(all.totalItems, 3);
      assert.deepEqual(all.counts, { VALID: 2, CANCELLED: 1 });

      const cancelled = await sales.listAdminTickets({
        keyword: 'CH-BKG-3',
        status: 'CANCELLED',
        movieId: null,
        roomId: null,
        showtimeId: null,
        distributorId: null,
        ticketType: null,
        from: null,
        to: null,
        page: 1,
        size: 20,
      });
      assert.equal(cancelled.items.length, 1);
      assert.equal(cancelled.items[0]!.status, 'CANCELLED');

      const byEmailAndMovie = await sales.listAdminTickets({
        keyword: 'a@example.test',
        status: null,
        movieId: '1',
        roomId: '1',
        showtimeId: null,
        distributorId: null,
        ticketType: null,
        from: null,
        to: null,
        page: 1,
        size: 20,
      });
      assert.equal(byEmailAndMovie.totalItems, 2);
      assert.equal(
        byEmailAndMovie.items.every((item) => item.movieId === '1' && item.roomId === '1'),
        true,
      );

      const secondPage = await sales.listAdminTickets({
        keyword: null,
        status: null,
        movieId: null,
        roomId: null,
        showtimeId: null,
        distributorId: null,
        ticketType: null,
        from: null,
        to: null,
        page: 2,
        size: 2,
      });
      assert.equal(secondPage.items.length, 1);

      const detail = await sales.getAdminTicketById('2');
      assert.equal(detail?.seatLabel, 'B1');
      assert.equal(detail?.roomName, 'R2');
      assert.equal(detail?.paymentStatus, null);

      const cancelledDetail = await sales.getAdminTicketById('3');
      assert.equal(cancelledDetail?.paymentStatus, 'SUCCESS');
      assert.deepEqual(
        cancelledDetail?.refund && {
          amount: cancelledDetail.refund.amount,
          status: cancelledDetail.refund.status,
        },
        { amount: '80000', status: 'COMPLETED' },
      );
    });
  },
);
