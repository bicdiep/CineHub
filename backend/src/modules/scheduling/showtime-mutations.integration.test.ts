import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { after, before, beforeEach, describe, test } from 'node:test';
import pg from 'pg';
import { SchedulingService } from './scheduling.service.js';
import { SchedulingError } from './scheduling.types.js';

const connectionString = process.env.TEST_DATABASE_URL;
describe('SCRUM-146 real migrations / UC26 edit and cancel', { skip: !connectionString }, () => {
  let pool: pg.Pool, bootstrap: pg.Pool, service: SchedulingService, schema: string;
  let adminId: string, movieId: string, roomId: string, otherRoomId: string, requestId: string;
  const day = '2099-01-31';
  before(async () => {
    schema = `test_scrum146_${randomUUID().replaceAll('-', '')}`;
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
  async function create(time = '10:00', linked = false) {
    return (
      await service.createShowtimeBatch(
        [{ ...draft(time), ...(linked ? { requestId } : {}) }],
        actor(),
      )
    ).showtimes[0]!;
  }
  async function edit(id: string, time: string, room = roomId, extra = {}) {
    const detail = await service.getShowtime(id, actor());
    return service.editShowtime(
      id,
      { ...draft(time, day, room), expectedVersion: detail.showtime.version, ...extra },
      actor(),
    );
  }
  async function cancel(id: string, extra = {}) {
    const detail = await service.getShowtime(id, actor());
    return service.cancelShowtime(
      id,
      { reason: 'Bảo trì phòng', expectedVersion: detail.showtime.version, ...extra },
      actor(),
    );
  }
  function rejects(code: string) {
    return (error: unknown) => error instanceof SchedulingError && error.code === code;
  }
  async function addHold(id: string, expired = false) {
    const customer = (
      await pool.query(
        "INSERT INTO users(role,full_name,email,password_hash) VALUES('CUSTOMER','QA','c@local','hash') RETURNING id",
      )
    ).rows[0].id;
    await pool.query(
      "INSERT INTO sessions(jti,user_id,expires_at) VALUES('uc26-test',$1,clock_timestamp()+interval '1 day')",
      [customer],
    );
    const hold = (
      await pool.query(
        `INSERT INTO holds(showtime_id,user_id,session_id,expires_at)
        VALUES($1,$2,'uc26-test',clock_timestamp()+($3::int * interval '1 minute')) RETURNING id`,
        [id, customer, expired ? -1 : 10],
      )
    ).rows[0].id;
    await pool.query(
      "UPDATE showtime_seat_inventory SET state='HELD',hold_id=$2,expires_at=(SELECT expires_at FROM holds WHERE id=$2) WHERE showtime_id=$1",
      [id, hold],
    );
    return { customer, hold };
  }
  test('TC-UC26-01 edit recalculates film end and cleaning, changes public schedule, records actor/time and one audit', async () => {
    const show = await create();
    const result = await edit(show.showtimeId, '10:30');
    assert.equal(result.showtime.filmEndTime, '2099-01-31T12:30:00.000+07:00');
    assert.equal(result.showtime.occupiedUntil, '2099-01-31T12:45:00.000+07:00');
    const row = (
      await pool.query('SELECT updated_by::text,updated_at FROM showtimes WHERE id=$1', [
        show.showtimeId,
      ])
    ).rows[0];
    assert.equal(row.updated_by, adminId);
    assert.ok(row.updated_at);
    const audits = (
      await pool.query(
        "SELECT old_value,new_value FROM audit_log WHERE action='UPDATE' AND entity_type='SHOWTIME'",
      )
    ).rows;
    assert.equal(audits.length, 1);
    assert.equal(audits[0].old_value.startTime, show.startTime);
    const { PgCatalogRepository } = await import('../movie-catalog/catalog.repository.js');
    const visible = await new PgCatalogRepository(pool).listUpcomingShowtimes(
      movieId,
      new Date('2099-01-30'),
    );
    assert.equal(new Date(visible[0]!.start_time).getTime(), Date.parse(result.showtime.startTime));
  });
  test('TC-UC26-02 self excluded; conflict rejected without writes and exact cleaning boundary accepted', async () => {
    const show = await create();
    await create('14:00');
    const before = await counts();
    await assert.rejects(edit(show.showtimeId, '13:00'), (error) => {
      assert.ok(rejects('SHOWTIME_EDIT_REJECTED')(error));
      const check = (error as SchedulingError).details.result as {
        conflictingShowtimes: unknown[];
        nearestAvailableStartTimes: string[];
      };
      assert.equal(check.conflictingShowtimes.length, 1);
      assert.ok(check.nearestAvailableStartTimes.length);
      return true;
    });
    assert.deepEqual(await counts(), before);
    assert.equal(
      (await edit(show.showtimeId, '11:45')).showtime.occupiedUntil,
      '2099-01-31T14:00:00.000+07:00',
    );
  });
  test('TC-UC26-03 cancel retains history, reason, admin/time, hides from customer and releases room interval', async () => {
    const show = await create();
    await cancel(show.showtimeId);
    const row = (
      await pool.query(
        'SELECT status,cancel_reason,cancelled_by::text,cancelled_at FROM showtimes WHERE id=$1',
        [show.showtimeId],
      )
    ).rows[0];
    assert.equal(row.status, 'CANCELLED');
    assert.equal(
      (await service.getShowtime(show.showtimeId, actor())).showtime.status,
      'CANCELLED',
    );
    assert.ok((await service.getShowtime(show.showtimeId, actor())).showtime.version);
    const { SeatHoldingService } = await import('../booking-ticketing/seat-hold.service.js');
    const holds = new SeatHoldingService(pool);
    assert.equal((await holds.getSeatMap(null, show.showtimeId)).bookable, false);
    const customer = (
      await pool.query(
        "INSERT INTO users(role,full_name,email,password_hash) VALUES('CUSTOMER','QA','cancelled@local','hash') RETURNING id::text",
      )
    ).rows[0].id;
    await pool.query(
      "INSERT INTO sessions(jti,user_id,expires_at) VALUES('cancelled-session',$1,clock_timestamp()+interval '1 day')",
      [customer],
    );
    const seat = (
      await pool.query('SELECT seat_id::text FROM showtime_seat_inventory WHERE showtime_id=$1', [
        show.showtimeId,
      ])
    ).rows[0].seat_id;
    const attempted = await holds.createHold(
      { userId: customer, jti: 'cancelled-session' },
      {
        showtimeId: show.showtimeId,
        seatIds: [seat],
        idempotencyKey: 'cancelled-showtime',
      },
    );
    assert.equal(attempted.status, 409);
    assert.deepEqual(attempted.data, { code: 'SHOWTIME_UNAVAILABLE' });
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM holds')).rows[0].n, 0);
    assert.equal(row.cancel_reason, 'Bảo trì phòng');
    assert.equal(row.cancelled_by, adminId);
    assert.ok(row.cancelled_at);
    const { PgCatalogRepository } = await import('../movie-catalog/catalog.repository.js');
    assert.equal(
      (await new PgCatalogRepository(pool).listUpcomingShowtimes(movieId, new Date('2099-01-30')))
        .length,
      0,
    );
    assert.equal(
      (await service.getOverview({ dateFrom: day, dateTo: day })).cancelledShowtimes[0]!.showtimeId,
      show.showtimeId,
    );
    assert.equal((await create()).roomId, roomId);
  });
  test('TC-UC26-04 live HELD seat blocks edit and cancel with counts and no writes', async () => {
    const show = await create();
    await addHold(show.showtimeId);
    assert.equal((await service.getShowtime(show.showtimeId, actor())).canModify, false);
    const before = await counts();
    for (const operation of [() => edit(show.showtimeId, '11:00'), () => cancel(show.showtimeId)])
      await assert.rejects(operation(), (error) => {
        assert.ok(rejects('SHOWTIME_HAS_SEATS')(error));
        assert.equal((error as SchedulingError).details.held, 1);
        return true;
      });
    assert.deepEqual(await counts(), before);
  });
  test('TC-UC26-04 SOLD seat and valid ticket block both actions without touching purchase', async () => {
    const show = await create();
    const { customer, hold } = await addHold(show.showtimeId);
    const booking = (
      await pool.query(
        "INSERT INTO bookings(booking_code,hold_id,user_id,showtime_id,total_amount) VALUES('uc26',$1,$2,$3,100000) RETURNING id",
        [hold, customer, show.showtimeId],
      )
    ).rows[0].id;
    await pool.query(
      "UPDATE showtime_seat_inventory SET state='SOLD',hold_id=NULL,expires_at=NULL,booking_id=$2 WHERE showtime_id=$1",
      [show.showtimeId, booking],
    );
    for (const operation of [() => edit(show.showtimeId, '11:00'), () => cancel(show.showtimeId)])
      await assert.rejects(operation(), rejects('SHOWTIME_HAS_SEATS'));
    assert.equal(
      (await pool.query('SELECT status FROM bookings WHERE id=$1', [booking])).rows[0].status,
      'VALID',
    );
  });
  test('expired holds do not block: expire and release atomically when edit succeeds', async () => {
    const show = await create();
    const { hold } = await addHold(show.showtimeId, true);
    await edit(show.showtimeId, '11:00');
    assert.equal(
      (await pool.query('SELECT status FROM holds WHERE id=$1', [hold])).rows[0].status,
      'EXPIRED',
    );
    assert.equal(
      (
        await pool.query('SELECT state FROM showtime_seat_inventory WHERE showtime_id=$1', [
          show.showtimeId,
        ])
      ).rows[0].state,
      'AVAILABLE',
    );
  });
  test('TC-UC26-05 past proposal, inactive room, unapproved film rejected with no side effects', async () => {
    const show = await create(),
      before = await counts();
    await assert.rejects(
      edit(show.showtimeId, '10:00', roomId, { startTime: '2000-01-01T10:00:00+07:00' }),
      rejects('SHOWTIME_EDIT_REJECTED'),
    );
    await pool.query("UPDATE rooms SET status='INACTIVE' WHERE id=$1", [otherRoomId]);
    await assert.rejects(
      edit(show.showtimeId, '11:00', otherRoomId),
      rejects('SHOWTIME_EDIT_REJECTED'),
    );
    await pool.query("UPDATE movies SET status='PENDING' WHERE id=$1", [movieId]);
    await assert.rejects(edit(show.showtimeId, '11:00'), rejects('SHOWTIME_EDIT_REJECTED'));
    assert.deepEqual(await counts(), before);
  });
  test('started original cannot be moved to future or cancelled', async () => {
    const show = await create();
    await pool.query(
      "UPDATE showtimes SET start_time=clock_timestamp()-interval '1 minute',end_time=clock_timestamp()+interval '2 hours' WHERE id=$1",
      [show.showtimeId],
    );
    await assert.rejects(edit(show.showtimeId, '11:00'), rejects('SHOWTIME_STARTED'));
    await assert.rejects(cancel(show.showtimeId), rejects('SHOWTIME_STARTED'));
  });
  test('TC-UC26-06 stale edit/cancel versions rejected after another admin changes/cancels', async () => {
    const show = await create();
    await edit(show.showtimeId, '11:00');
    await assert.rejects(
      service.editShowtime(
        show.showtimeId,
        { ...draft('12:00'), expectedVersion: show.version },
        actor(),
      ),
      rejects('SHOWTIME_CHANGED'),
    );
    await assert.rejects(
      service.cancelShowtime(
        show.showtimeId,
        { reason: 'stale', expectedVersion: show.version },
        actor(),
      ),
      rejects('SHOWTIME_CHANGED'),
    );
    const latest = await service.getShowtime(show.showtimeId, actor());
    await cancel(show.showtimeId);
    await assert.rejects(
      service.editShowtime(
        show.showtimeId,
        { ...draft('12:00'), expectedVersion: latest.showtime.version },
        actor(),
      ),
      rejects('SHOWTIME_CHANGED'),
    );
  });
  async function requestShowtimes() {
    await pool.query(
      'UPDATE showtime_requests SET date_to=date_from,showings_per_day=2 WHERE id=$1',
      [requestId],
    );
    const first = await create('10:00', true),
      second = await create('14:00', true);
    assert.equal(
      (await pool.query('SELECT status FROM showtime_requests WHERE id=$1', [requestId])).rows[0]
        .status,
      'SCHEDULED',
    );
    return { first, second };
  }
  test('TC-UC26-07 cancel linked showtime returns request ACCEPTED, leaves sibling, notifies exactly once', async () => {
    const { first, second } = await requestShowtimes();
    const before = await counts();
    await cancel(first.showtimeId);
    const cancellation = (
      await pool.query(
        "SELECT reason,new_value FROM audit_log WHERE entity_type='SHOWTIME' AND entity_id=$1 AND action='CANCEL'",
        [first.showtimeId],
      )
    ).rows[0];
    assert.equal(cancellation.reason, 'Bảo trì phòng');
    assert.equal(cancellation.new_value.cancelReason, cancellation.reason);
    const cancelledNotice = (
      await pool.query(
        "SELECT message FROM notifications WHERE type='SHOWTIME_CANCELLED' ORDER BY id DESC LIMIT 1",
      )
    ).rows[0].message;
    assert.match(cancelledNotice, /Test Film.*31\/01\/2099 lúc 10:00.*Room A/);
    assert.match(cancelledNotice, /Bảo trì phòng/);
    assert.equal(
      (await pool.query('SELECT status FROM showtime_requests WHERE id=$1', [requestId])).rows[0]
        .status,
      'ACCEPTED',
    );
    assert.equal(
      (await service.getShowtime(second.showtimeId, actor())).showtime.status,
      'SCHEDULED',
    );
    assert.equal((await counts()).notifications, before.notifications + 1);
    await assert.rejects(cancel(first.showtimeId), rejects('SHOWTIME_CHANGED'));
    assert.equal((await counts()).notifications, before.notifications + 1);
  });
  test('TC-UC26-08 linked edit notifies only on save and keeps fulfilled request SCHEDULED', async () => {
    const { second } = await requestShowtimes();
    const before = await counts();
    await assert.rejects(edit(second.showtimeId, '09:30'), rejects('SHOWTIME_EDIT_REJECTED'));
    assert.deepEqual(await counts(), before);
    await edit(second.showtimeId, '14:30');
    const editNotice = (
      await pool.query(
        "SELECT message FROM notifications WHERE type='SHOWTIME_UPDATED' ORDER BY id DESC LIMIT 1",
      )
    ).rows[0].message;
    assert.match(editNotice, /Test Film.*31\/01\/2099 lúc 14:30.*Room A/);
    assert.equal((await counts()).notifications, before.notifications + 1);
    assert.equal(
      (await pool.query('SELECT status FROM showtime_requests WHERE id=$1', [requestId])).rows[0]
        .status,
      'SCHEDULED',
    );
    const unchanged = await counts();
    await edit(second.showtimeId, '14:30');
    assert.deepEqual(await counts(), unchanged);
  });
  test('room move rebuilds inventory using destination current layout; same-room edit preserves snapshot', async () => {
    const show = await create();
    await edit(show.showtimeId, '10:00', otherRoomId);
    const row = (
      await pool.query(
        'SELECT i.seat_id,s.room_id::text,s.layout_id=sh.layout_id AS matches FROM showtime_seat_inventory i JOIN seats s ON s.id=i.seat_id JOIN showtimes sh ON sh.id=i.showtime_id WHERE sh.id=$1',
        [show.showtimeId],
      )
    ).rows[0];
    assert.equal(row.room_id, otherRoomId);
    assert.equal(row.matches, true);
    assert.equal(
      (
        await pool.query(
          'SELECT count(*)::int AS n FROM showtime_seat_inventory WHERE showtime_id=$1',
          [show.showtimeId],
        )
      ).rows[0].n,
      1,
    );
  });
  test('empty destination layout rolls back showtime and inventory', async () => {
    const show = await create(),
      before = await counts();
    await pool.query('UPDATE seats SET is_blocked=true WHERE room_id=$1', [otherRoomId]);
    await assert.rejects(edit(show.showtimeId, '11:00', otherRoomId), rejects('ROOM_HAS_NO_SEATS'));
    assert.equal((await service.getShowtime(show.showtimeId, actor())).showtime.roomId, roomId);
    assert.deepEqual(await counts(), before);
  });
  test('notification failure rolls back cancellation, request, audit and inventory', async () => {
    const { first } = await requestShowtimes();
    const before = await counts();
    await pool.query(`CREATE FUNCTION deny_notification() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END $$;
        CREATE TRIGGER deny_notification BEFORE INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION deny_notification()`);
    try {
      await assert.rejects(cancel(first.showtimeId), /injected/);
    } finally {
      await pool.query(
        'DROP TRIGGER deny_notification ON notifications; DROP FUNCTION deny_notification()',
      );
    }
    assert.equal(
      (await service.getShowtime(first.showtimeId, actor())).showtime.status,
      'SCHEDULED',
    );
    assert.equal(
      (await pool.query('SELECT status FROM showtime_requests WHERE id=$1', [requestId])).rows[0]
        .status,
      'SCHEDULED',
    );
    assert.deepEqual(await counts(), before);
  });
  test('concurrent admin edits cannot both overwrite the same version', async () => {
    const show = await create();
    const results = await Promise.allSettled(
      ['11:00', '12:00'].map((time) =>
        service.editShowtime(
          show.showtimeId,
          { ...draft(time), expectedVersion: show.version },
          actor(),
        ),
      ),
    );
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(
      results.filter(
        (result) => result.status === 'rejected' && rejects('SHOWTIME_CHANGED')(result.reason),
      ).length,
      1,
    );
  });
  test('concurrent room move and UC20 creation cannot commit clashing intervals', async () => {
    const show = await create();
    const results = await Promise.allSettled([
      service.editShowtime(
        show.showtimeId,
        { ...draft('12:00', day, otherRoomId), expectedVersion: show.version },
        actor(),
      ),
      service.createShowtimeBatch([draft('12:00', day, otherRoomId)], actor()),
    ]);
    const scheduled = await pool.query(
      "SELECT count(*)::int AS n FROM showtimes WHERE room_id=$1 AND status='SCHEDULED'",
      [otherRoomId],
    );
    assert.equal(scheduled.rows[0].n, 1);
    assert.equal(results.length, 2);
  });
  test('showtime exclusive lock waits for booking-side share lock and then sees newly held seat', async () => {
    const show = await create();
    const { hold } = await addHold(show.showtimeId, true);
    const tx = await pool.connect();
    await tx.query('BEGIN');
    await tx.query('SELECT id FROM showtimes WHERE id=$1 FOR SHARE', [show.showtimeId]);
    const saving = service.editShowtime(
      show.showtimeId,
      { ...draft('11:00'), expectedVersion: show.version },
      actor(),
    );
    await tx.query(
      "UPDATE holds SET expires_at=clock_timestamp()+interval '10 minutes' WHERE id=$1",
      [hold],
    );
    await tx.query(
      'UPDATE showtime_seat_inventory SET expires_at=(SELECT expires_at FROM holds WHERE id=$2) WHERE showtime_id=$1',
      [show.showtimeId, hold],
    );
    await tx.query('COMMIT');
    tx.release();
    await assert.rejects(saving, rejects('SHOWTIME_HAS_SEATS'));
    assert.equal(
      (await service.getShowtime(show.showtimeId, actor())).showtime.startTime,
      show.startTime,
    );
  });
  test('changing approved film recalculates duration; linked movie/date constraints remain intact', async () => {
    const show = await create();
    const replacement = (
      await pool.query(
        `INSERT INTO movies(distributor_id,title,synopsis,duration_min,status)
        SELECT distributor_id,'Replacement','Test',90,'APPROVED' FROM movies WHERE id=$1 RETURNING id::text`,
        [movieId],
      )
    ).rows[0].id;
    const result = await edit(show.showtimeId, '10:30', roomId, { movieId: replacement });
    assert.equal(result.showtime.movieId, replacement);
    assert.equal(result.showtime.occupiedUntil, '2099-01-31T12:15:00.000+07:00');
    const linked = await create('14:00', true);
    await assert.rejects(
      edit(linked.showtimeId, '14:30', roomId, { movieId: replacement }),
      rejects('REQUEST_DRAFT_MISMATCH'),
    );
    await assert.rejects(
      edit(linked.showtimeId, '14:30', roomId, { startTime: '2099-02-03T14:30:00+07:00' }),
      rejects('REQUEST_DRAFT_MISMATCH'),
    );
  });
  test('moving a linked screening between days reopens request when a day becomes incomplete', async () => {
    const first = await create('10:00', true);
    await service.createShowtimeBatch([{ ...draft('14:00', '2099-02-01'), requestId }], actor());
    assert.equal(
      (await pool.query('SELECT status FROM showtime_requests WHERE id=$1', [requestId])).rows[0]
        .status,
      'SCHEDULED',
    );
    await edit(first.showtimeId, '10:30', roomId, { startTime: '2099-02-01T10:30:00+07:00' });
    assert.equal(
      (await pool.query('SELECT status FROM showtime_requests WHERE id=$1', [requestId])).rows[0]
        .status,
      'ACCEPTED',
    );
  });
  test('time-only edit preserves old layout after UC17 creates a new revision', async () => {
    const show = await create();
    const old = (
      await pool.query('SELECT layout_id::text FROM showtimes WHERE id=$1', [show.showtimeId])
    ).rows[0].layout_id;
    await pool.query('UPDATE room_seat_layouts SET is_current=false WHERE room_id=$1', [roomId]);
    await pool.query(
      'INSERT INTO room_seat_layouts(room_id,version,grid_rows,grid_cols) VALUES($1,2,2,2)',
      [roomId],
    );
    await edit(show.showtimeId, '11:00');
    assert.equal(
      (await pool.query('SELECT layout_id::text FROM showtimes WHERE id=$1', [show.showtimeId]))
        .rows[0].layout_id,
      old,
    );
    assert.equal(
      (
        await pool.query(
          'SELECT count(*)::int AS n FROM showtime_seat_inventory WHERE showtime_id=$1',
          [show.showtimeId],
        )
      ).rows[0].n,
      1,
    );
  });
  test('strict validation, nonexistent id and inactive admin are rejected', async () => {
    const show = await create();
    await assert.rejects(cancel(show.showtimeId, { reason: '   ' }), rejects('VALIDATION_ERROR'));
    await assert.rejects(
      edit(show.showtimeId, '11:00', roomId, { updatedBy: '999' }),
      rejects('VALIDATION_ERROR'),
    );
    await assert.rejects(service.getShowtime('999999', actor()), rejects('SHOWTIME_NOT_FOUND'));
    await pool.query("UPDATE users SET status='SUSPENDED' WHERE id=$1", [adminId]);
    await assert.rejects(edit(show.showtimeId, '11:00'), rejects('FORBIDDEN'));
  });
});
