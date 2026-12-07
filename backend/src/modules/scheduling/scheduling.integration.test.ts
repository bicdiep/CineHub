import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { after, before, beforeEach, describe, test } from 'node:test';
import pg from 'pg';
import { SchedulingService } from './scheduling.service.js';
import { SchedulingError } from './scheduling.types.js';

const connectionString = process.env.TEST_DATABASE_URL;
describe(
  'SCRUM-127 real migrations / UC20 & UC27 atomic scheduling',
  { skip: !connectionString },
  () => {
    let pool: pg.Pool, bootstrap: pg.Pool, service: SchedulingService, schema: string;
    let adminId: string, movieId: string, roomId: string, otherRoomId: string, requestId: string;
    const day = '2099-01-31';
    before(async () => {
      schema = `test_scrum127_${randomUUID().replaceAll('-', '')}`;
      bootstrap = new pg.Pool({ connectionString });
      await bootstrap.query('CREATE EXTENSION IF NOT EXISTS btree_gist');
      await bootstrap.query(`CREATE SCHEMA "${schema}"`);
      pool = new pg.Pool({ connectionString, options: `-c search_path=${schema},public`, max: 12 });
      const migrations = fileURLToPath(new URL('../../../../db/migrations/', import.meta.url));
      for (const name of readdirSync(migrations)
        .filter((n) => /^\d{3}_.*\.sql$/.test(n))
        .sort())
        await pool.query(readFileSync(`${migrations}/${name}`, 'utf8'));
      service = new SchedulingService(pool);
    });
    after(async () => {
      await pool?.end();
      if (bootstrap) {
        await bootstrap.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await bootstrap.end();
      }
    });
    beforeEach(async () => {
      await pool.query(
        'TRUNCATE users, rooms, seat_types, system_settings, genres RESTART IDENTITY CASCADE',
      );
      adminId = (
        await pool.query(
          "INSERT INTO users(role,full_name,email,password_hash) VALUES('ADMIN','Test Admin','a@local','hash') RETURNING id::text",
        )
      ).rows[0].id;
      const dist = (
        await pool.query(
          "INSERT INTO users(role,full_name,email,password_hash) VALUES('DISTRIBUTOR','Test Distributor','d@local','hash') RETURNING id::text",
        )
      ).rows[0].id;
      await pool.query(
        "INSERT INTO distributor_profiles(user_id,company_name,representative_name,tax_code,approval_status) VALUES($1,'Demo','Demo','123456','ACTIVE')",
        [dist],
      );
      movieId = (
        await pool.query(
          "INSERT INTO movies(distributor_id,title,synopsis,duration_min,release_date,status) VALUES($1,'Test Film','Test',120,'2099-01-01','APPROVED') RETURNING id::text",
          [dist],
        )
      ).rows[0].id;
      const rooms = (
        await pool.query(
          "INSERT INTO rooms(name,screen_type,grid_rows,grid_cols) VALUES('Room A','2D',1,2),('Room B','IMAX',1,2) RETURNING id::text",
        )
      ).rows;
      roomId = rooms[0].id;
      otherRoomId = rooms[1].id;
      await pool.query("INSERT INTO seat_types(code,name) VALUES('STANDARD','Standard')");
      await pool.query(
        'INSERT INTO room_seat_layouts(room_id,version,grid_rows,grid_cols) SELECT id,1,1,2 FROM rooms',
      );
      await pool.query(
        "INSERT INTO seats(room_id,row_label,seat_number,seat_type_id,grid_row,grid_col,layout_id) SELECT room_id,'A',1,1,1,1,id FROM room_seat_layouts",
      );
      await pool.query("INSERT INTO system_settings(key,value) VALUES('cleaning_minutes','15')");
      requestId = (
        await pool.query(
          "INSERT INTO showtime_requests(movie_id,date_from,date_to,showings_per_day,preferred_times,status) VALUES($1,'2099-01-31','2099-02-01',1,'[\"10:00\"]','ACCEPTED') RETURNING id::text",
          [movieId],
        )
      ).rows[0].id;
    });
    const actor = () => ({ userId: adminId });
    const draft = (time: string, date = day, room = roomId) => ({
      movieId,
      roomId: room,
      startTime: `${date}T${time}:00+07:00`,
    });
    async function counts() {
      return (
        await pool.query(
          'SELECT (SELECT count(*)::int FROM showtimes) showtimes,(SELECT count(*)::int FROM showtime_seat_inventory) inventory,(SELECT count(*)::int FROM audit_log) audits,(SELECT count(*)::int FROM notifications) notifications',
        )
      ).rows[0];
    }
    test('creates approved-film screening with layout snapshot, available inventory and audit; public catalogue can see it', async () => {
      const result = await service.createShowtimeBatch([draft('10:00')], actor());
      assert.equal(result.status, 'CREATED');
      assert.equal(result.showtimes[0]!.occupiedUntil, '2099-01-31T12:15:00.000+07:00');
      assert.deepEqual(await counts(), { showtimes: 1, inventory: 1, audits: 1, notifications: 0 });
      const row = (
        await pool.query(
          'SELECT sh.layout_id = l.id AS matches FROM showtimes sh JOIN room_seat_layouts l ON l.room_id=sh.room_id AND l.is_current',
        )
      ).rows[0];
      assert.equal(row.matches, true);
      const { PgCatalogRepository } = await import('../movie-catalog/catalog.repository.js');
      const repo = new PgCatalogRepository(pool);
      const visible = await repo.listUpcomingShowtimes(movieId, new Date('2099-01-30T00:00:00Z'));
      assert.equal(visible[0]!.id, result.showtimes[0]!.showtimeId);
      assert.equal(visible[0]!.available_seats, '1');
    });
    test('15-minute cleaning boundary allowed; one minute early rejected with persisted clash and safe suggestions', async () => {
      await service.createShowtimeBatch([draft('10:00')], actor());
      const before = await counts();
      const result = await service.createShowtimeBatch([draft('12:14')], actor());
      assert.equal(result.status, 'REJECTED');
      assert.equal(result.failures[0]!.result.conflictingShowtimes.length, 1);
      assert.ok(
        result.failures[0]!.result.nearestAvailableStartTimes.includes(
          '2099-01-31T12:15:00.000+07:00',
        ),
      );
      assert.deepEqual(await counts(), before);
      assert.equal(
        (await service.createShowtimeBatch([draft('12:15')], actor())).status,
        'CREATED',
      );
    });
    test('checks candidate against every sibling, reports both indexes, and saves none', async () => {
      const result = await service.createShowtimeBatch(
        [draft('10:00'), draft('11:00'), draft('18:00')],
        actor(),
      );
      assert.equal(result.status, 'REJECTED');
      assert.equal(result.failures.length, 2);
      assert.deepEqual(
        result.failures.map((f) => f.result.conflictingCandidateIndexes),
        [[1], [0]],
      );
      assert.deepEqual(await counts(), { showtimes: 0, inventory: 0, audits: 0, notifications: 0 });
    });
    test('repeat pattern: one existing clash rejects all dates including otherwise free days', async () => {
      await service.createShowtimeBatch([draft('10:00', '2099-02-01')], actor());
      const before = await counts();
      const result = await service.createShowtimeBatch(
        [draft('10:00'), draft('10:00', '2099-02-01'), draft('10:00', '2099-02-02')],
        actor(),
      );
      assert.equal(result.status, 'REJECTED');
      assert.deepEqual(
        result.failures.map((f) => f.candidateIndex),
        [1],
      );
      assert.deepEqual(await counts(), before);
    });
    test('midnight overlap uses previous day; same times in different rooms do not conflict', async () => {
      await service.createShowtimeBatch([draft('23:00')], actor());
      assert.equal(
        (await service.createShowtimeBatch([draft('01:14', '2099-02-01')], actor())).status,
        'REJECTED',
      );
      assert.equal(
        (await service.createShowtimeBatch([draft('01:15', '2099-02-01')], actor())).status,
        'CREATED',
      );
      assert.equal(
        (await service.createShowtimeBatch([draft('23:00', day, otherRoomId)], actor())).status,
        'CREATED',
      );
    });
    test('cancelled screenings excluded; standalone conflict check writes nothing and excludes edited id', async () => {
      const created = await service.createShowtimeBatch([draft('10:00')], actor());
      const id = created.showtimes[0]!.showtimeId;
      const before = await counts();
      assert.equal(
        (await service.checkRoomConflict(draft('10:00'), id, actor())).status,
        'NO_CONFLICT',
      );
      assert.deepEqual(await counts(), before);
      await pool.query("UPDATE showtimes SET status='CANCELLED',cancel_reason='Test' WHERE id=$1", [
        id,
      ]);
      assert.equal(
        (await service.createShowtimeBatch([draft('10:00')], actor())).status,
        'CREATED',
      );
    });
    test('past start, inactive room and unapproved film rejected without inventory', async () => {
      assert.equal(
        (await service.createShowtimeBatch([draft('10:00', '2000-01-01')], actor())).failures[0]!
          .result.status,
        'INVALID_TIME',
      );
      await pool.query("UPDATE rooms SET status='INACTIVE' WHERE id=$1", [roomId]);
      assert.equal(
        (await service.createShowtimeBatch([draft('10:00')], actor())).failures[0]!.result.status,
        'ROOM_NOT_AVAILABLE',
      );
      await pool.query("UPDATE movies SET status='PENDING'");
      assert.equal(
        (await service.createShowtimeBatch([draft('10:00', day, otherRoomId)], actor()))
          .failures[0]!.result.status,
        'FILM_NOT_AVAILABLE',
      );
      assert.equal((await counts()).showtimes, 0);
    });
    test('concurrent admins requesting same room/time: exactly one commits', async () => {
      const results = await Promise.all([
        service.createShowtimeBatch([draft('10:00')], actor()),
        service.createShowtimeBatch([draft('10:00')], actor()),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), ['CREATED', 'REJECTED']);
      assert.equal((await counts()).showtimes, 1);
    });
    test('rolls back showtimes and audit if a later room has no bookable seats', async () => {
      await pool.query('DELETE FROM seats WHERE room_id=$1', [otherRoomId]);
      await assert.rejects(
        service.createShowtimeBatch([draft('10:00'), draft('10:00', day, otherRoomId)], actor()),
        (e: unknown) => e instanceof SchedulingError && e.code === 'ROOM_HAS_NO_SEATS',
      );
      assert.deepEqual(await counts(), { showtimes: 0, inventory: 0, audits: 0, notifications: 0 });
    });
    test('old screenings keep cleaning/layout snapshots after settings and layout changes', async () => {
      await service.createShowtimeBatch([draft('10:00')], actor());
      await pool.query("UPDATE system_settings SET value='30' WHERE key='cleaning_minutes'");
      const oldLayout = (
        await pool.query('SELECT id::text FROM room_seat_layouts WHERE room_id=$1 AND is_current', [
          roomId,
        ])
      ).rows[0].id;
      await pool.query('UPDATE room_seat_layouts SET is_current=FALSE WHERE room_id=$1', [roomId]);
      await pool.query('UPDATE seats SET is_active=FALSE WHERE room_id=$1', [roomId]);
      const newLayout = (
        await pool.query(
          'INSERT INTO room_seat_layouts(room_id,version,grid_rows,grid_cols) VALUES($1,2,1,2) RETURNING id::text',
          [roomId],
        )
      ).rows[0].id;
      await pool.query(
        "INSERT INTO seats(room_id,row_label,seat_number,seat_type_id,grid_row,grid_col,layout_id) VALUES($1,'A',1,1,1,1,$2)",
        [roomId, newLayout],
      );
      assert.equal(
        (await service.createShowtimeBatch([draft('12:15')], actor())).status,
        'CREATED',
      );
      assert.deepEqual(
        (await pool.query('SELECT layout_id::text FROM showtimes ORDER BY start_time')).rows.map(
          (r) => r.layout_id,
        ),
        [oldLayout, newLayout],
      );
      const schedule = await service.findRoomAvailability(roomId, { dateFrom: day, dateTo: day });
      assert.equal(schedule!.slots[0]!.cleaningMinutes, 15);
      assert.equal(schedule!.slots[1]!.cleaningMinutes, 30);
    });
    test('request stays ACCEPTED until EVERY day is fulfilled; scheduled notification exactly once', async () => {
      const context = await service.handoffAcceptedRequest(requestId, actor());
      assert.equal(context.movieId, movieId);
      await service.createShowtimeBatch(
        [
          { ...draft('10:00'), requestId },
          { ...draft('15:00'), requestId },
        ],
        actor(),
      );
      assert.equal(
        (await pool.query('SELECT status FROM showtime_requests WHERE id=$1', [requestId])).rows[0]
          .status,
        'ACCEPTED',
      );
      assert.equal((await counts()).notifications, 0);
      await service.createShowtimeBatch([{ ...draft('10:00', '2099-02-01'), requestId }], actor());
      assert.equal(
        (await pool.query('SELECT status FROM showtime_requests WHERE id=$1', [requestId])).rows[0]
          .status,
        'SCHEDULED',
      );
      assert.equal((await counts()).notifications, 1);
      await assert.rejects(
        service.createShowtimeBatch([{ ...draft('15:00', '2099-02-01'), requestId }], actor()),
        (e: unknown) => e instanceof SchedulingError && e.code === 'REQUEST_NOT_ACCEPTED',
      );
    });
    test('request date/movie mismatch and non-accepted requests cannot create showtimes', async () => {
      await assert.rejects(
        service.createShowtimeBatch([{ ...draft('10:00', '2099-02-02'), requestId }], actor()),
        (e: unknown) => e instanceof SchedulingError && e.code === 'REQUEST_DRAFT_MISMATCH',
      );
      await pool.query("UPDATE showtime_requests SET status='PENDING'");
      await assert.rejects(
        service.createShowtimeBatch([{ ...draft('10:00'), requestId }], actor()),
        (e: unknown) => e instanceof SchedulingError && e.code === 'REQUEST_NOT_ACCEPTED',
      );
      assert.equal((await counts()).showtimes, 0);
    });
    test('notification write failure rolls back screenings, inventory, audits and request completion', async () => {
      await pool.query(
        "CREATE FUNCTION reject_schedule_notice() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected notification failure'; END $$",
      );
      await pool.query(
        'CREATE TRIGGER reject_schedule_notice BEFORE INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION reject_schedule_notice()',
      );
      try {
        await assert.rejects(
          service.createShowtimeBatch(
            [
              { ...draft('10:00'), requestId },
              { ...draft('10:00', '2099-02-01'), requestId },
            ],
            actor(),
          ),
          /injected notification failure/,
        );
        assert.deepEqual(await counts(), {
          showtimes: 0,
          inventory: 0,
          audits: 0,
          notifications: 0,
        });
        assert.equal(
          (await pool.query('SELECT status FROM showtime_requests WHERE id=$1', [requestId]))
            .rows[0].status,
          'ACCEPTED',
        );
      } finally {
        await pool.query('DROP TRIGGER reject_schedule_notice ON notifications');
        await pool.query('DROP FUNCTION reject_schedule_notice()');
      }
    });
  },
);
