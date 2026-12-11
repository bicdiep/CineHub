import process from 'node:process';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';
import bcrypt from 'bcrypt';

const execute = promisify(execFile);
const database = process.env.TEST_DATABASE_URL;
const seedPath = fileURLToPath(new URL('./demo.mjs', import.meta.url));
const migrations = new URL('../../db/migrations/', import.meta.url);

describe(
  'SCRUM-152 build-2 seed on actual migrations',
  { skip: !database, concurrency: false },
  () => {
    let bootstrap, pool, schema, seedUrl;
    beforeEach(async () => {
      schema = `test_scrum152_${randomUUID().replaceAll('-', '')}`;
      bootstrap = new pg.Pool({ connectionString: database });
      await bootstrap.query('CREATE EXTENSION IF NOT EXISTS btree_gist');
      await bootstrap.query(`CREATE SCHEMA "${schema}"`);
      const scoped = new URL(database);
      scoped.searchParams.set('options', `-c search_path=${schema},public`);
      seedUrl = scoped.href;
      pool = new pg.Pool({ connectionString: seedUrl });
      for (const name of (await readdir(migrations))
        .filter((n) => /^\d{3}_.*\.sql$/.test(n))
        .sort())
        await pool.query(await readFile(new URL(name, migrations), 'utf8'));
    });
    afterEach(async () => {
      await pool?.end();
      if (bootstrap) {
        assert.match(schema, /^test_scrum152_[a-f0-9]+$/);
        await bootstrap.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await bootstrap.end();
      }
    });
    const seed = (args = ['--build-2'], extra = {}) =>
      execute(process.execPath, [seedPath, ...args], {
        timeout: 30000,
        env: {
          ...process.env,
          DATABASE_URL: seedUrl,
          NODE_ENV: 'test',
          CINEHUB_ALLOW_DEMO_SEED: '1',
          CINEHUB_DEMO_PASSWORD: `Qa-${randomUUID()}`,
          CINEHUB_DEMO_CUSTOMER_PASSWORD: 'FixtureCustomer-152',
          CINEHUB_DEMO_ADMIN_PASSWORD: 'FixtureAdmin-152',
          CINEHUB_DEMO_DISTRIBUTOR_PASSWORD: 'FixtureDistributor-152',
          SUPABASE_URL: '',
          SUPABASE_SERVICE_ROLE_KEY: '',
          ...extra,
        },
      });
    const rows = async (sql, values = []) => (await pool.query(sql, values)).rows;
    const snapshot = async () => {
      const names = [
        'users',
        'distributor_profiles',
        'movies',
        'rooms',
        'room_seat_layouts',
        'seats',
        'showtime_requests',
        'showtimes',
        'showtime_seat_inventory',
        'holds',
        'hold_items',
        'bookings',
        'tickets',
        'payments',
        'refunds',
        'notifications',
        'audit_log',
        'sessions',
      ];
      const counts = {};
      for (const table of names)
        counts[table] = (await rows(`SELECT count(*)::int n FROM ${table}`))[0].n;
      return counts;
    };
    test('fresh build-2 covers distributor/movie/request states, three layouts and next 14 days', async () => {
      assert.match((await seed()).stdout, /SCRUM-152/);
      assert.deepEqual(
        (await rows('SELECT DISTINCT approval_status FROM distributor_profiles ORDER BY 1')).map(
          (r) => r.approval_status,
        ),
        ['ACTIVE', 'PENDING_APPROVAL', 'REJECTED'],
      );
      assert.deepEqual(
        (await rows('SELECT DISTINCT status FROM movies ORDER BY 1')).map((r) => r.status),
        ['APPROVED', 'DRAFT', 'PENDING', 'REJECTED'],
      );
      assert.deepEqual(
        (await rows('SELECT DISTINCT status FROM showtime_requests ORDER BY 1')).map(
          (r) => r.status,
        ),
        ['ACCEPTED', 'PENDING', 'REJECTED', 'SCHEDULED'],
      );
      assert.equal((await rows('SELECT count(*)::int n FROM rooms'))[0].n, 3);
      assert.equal(
        (await rows('SELECT count(*)::int n FROM room_seat_layouts WHERE is_current'))[0].n,
        3,
      );
      assert.equal((await rows('SELECT count(*)::int n FROM seats WHERE is_blocked'))[0].n, 1);
      const coverage =
        await rows(`SELECT r.name,count(DISTINCT (sh.start_time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)::int n
      FROM rooms r JOIN showtimes sh ON sh.room_id=r.id AND sh.status='SCHEDULED'
      WHERE (sh.start_time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN
      (clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date+1 AND (clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date+14
      GROUP BY r.name ORDER BY r.name`);
      assert.deepEqual(coverage, [
        { name: 'Demo R1', n: 14 },
        { name: 'Demo R2', n: 14 },
      ]);
      assert.equal(
        (await rows("SELECT count(*)::int n FROM showtimes WHERE status='CANCELLED'"))[0].n,
        1,
      );
    });
    test('every Build-2 film has its own sourced metadata and poster, with consistent scheduled runtimes', async () => {
      await seed();
      const source = JSON.parse(
        await readFile(new URL('./build2-movies-source.json', import.meta.url), 'utf8'),
      );
      const films = await rows(`SELECT m.*,a.new_value->>'seedKey' seed_key,
        ARRAY(SELECT g.name FROM genres g JOIN movie_genres mg ON mg.genre_id=g.id WHERE mg.movie_id=m.id ORDER BY g.name) genres
        FROM movies m JOIN audit_log a ON a.entity_type='MOVIE' AND a.entity_id=m.id
        WHERE a.new_value->>'seedKey' ~ '^SCRUM-152/movie/owner/[0-9]+$'`);
      assert.equal(films.length, 13);
      assert.equal(new Set(films.map((f) => f.poster_path)).size, 13);
      for (const film of films) {
        const n = Number(film.seed_key.split('/').at(-1)),
          expected = source[n - 1];
        assert.equal(film.title, expected.title);
        assert.equal(film.synopsis, expected.synopsis);
        assert.equal(film.duration_min, expected.duration_minutes);
        assert.equal(film.age_rating, expected.age_rating);
        assert.equal(film.trailer_url, expected.trailer_url);
        assert.deepEqual([...film.genres].sort(), [...expected.genres].sort());
        assert.equal(film.poster_path, expected.poster_local);
        const bytes = await readFile(
          new URL('../../frontend/public' + film.poster_path, import.meta.url),
        );
        assert.ok(bytes.length > 5000);
        assert.equal(bytes[0], 0xff);
        assert.equal(bytes[1], 0xd8);
      }
      assert.equal(
        (
          await rows(`SELECT count(*)::int n FROM showtimes s JOIN movies m ON m.id=s.movie_id
        WHERE s.end_time<>s.start_time+make_interval(mins=>m.duration_min+s.cleaning_minutes)`)
        )[0].n,
        0,
      );
      assert.equal(
        (
          await rows(`SELECT count(*)::int n FROM movies m
        WHERE m.status='APPROVED' AND m.release_date<=current_date
        AND NOT EXISTS(SELECT 1 FROM showtimes s WHERE s.movie_id=m.id AND s.status='SCHEDULED'
          AND s.start_time>clock_timestamp())`)
        )[0].n,
        0,
      );
    });
    test('all 25 source works have complete verified mandatory metadata and available unique poster files', async () => {
      await seed();
      const base = JSON.parse(
        await readFile(new URL('./movies-source.json', import.meta.url), 'utf8'),
      );
      const extra = JSON.parse(
        await readFile(new URL('./build2-movies-source.json', import.meta.url), 'utf8'),
      );
      const all = [...base, ...extra];
      assert.equal(all.length, 25);
      assert.equal(new Set(all.map((f) => f.title)).size, 25);
      const hashes = new Set();
      for (const f of all) {
        assert.ok(
          f.title && f.synopsis.length > 50 && f.genres.length > 0 && f.duration_minutes > 0,
        );
        assert.match(f.source_release_date, /^\d{4}-\d{2}-\d{2}$/);
        assert.match(f.trailer_url, /^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/);
        assert.match(f.trailer_verified.title, /trailer|teaser/i);
        assert.ok(f.trailer_verified.author && f.metadata_sources.length && f.source_checked_on);
        const bytes = await readFile(
          new URL('../../frontend/public' + f.poster_local, import.meta.url),
        );
        hashes.add(bytes.toString('base64'));
        assert.ok(bytes.length > 5000);
      }
      assert.equal(hashes.size, 25);
      assert.equal(
        (await rows("SELECT count(*)::int n FROM movies WHERE title='Kỷ Băng Hà: Điểm Bùng Nổ'"))[0]
          .n,
        0,
      );
      assert.equal(
        (
          await rows(
            "SELECT count(*)::int n FROM movies WHERE title='Lô Tô' AND status='DRAFT' AND duration_min=100 AND age_rating='T16'",
          )
        )[0].n,
        1,
      );
    });
    test('an unmodified legacy future draft upgrades in place, while an edited draft aborts atomically', async () => {
      await seed();
      const film = JSON.parse(
        await readFile(new URL('./movies-source.json', import.meta.url), 'utf8'),
      ).find((f) => f.legacy_title);
      const id = (await rows('SELECT id FROM movies WHERE title=$1', [film.title]))[0].id;
      await pool.query(
        "UPDATE movies SET title=$2,synopsis=$3,duration_min=94,age_rating='P' WHERE id=$1",
        [id, film.legacy_title, film.legacy_synopsis],
      );
      await seed();
      assert.equal((await rows('SELECT title FROM movies WHERE id=$1', [id]))[0].title, film.title);
      const before = await snapshot();
      await pool.query("UPDATE movies SET title=$2,synopsis='Nội dung do tester sửa' WHERE id=$1", [
        id,
        film.legacy_title,
      ]);
      await assert.rejects(seed(), /Legacy draft has user changes/);
      assert.deepEqual(await snapshot(), before);
      assert.equal(
        (await rows('SELECT synopsis FROM movies WHERE id=$1', [id]))[0].synopsis,
        'Nội dung do tester sửa',
      );
    });
    test('legacy placeholders upgrade in place without losing bookings or overriding tester edits', async () => {
      await seed();
      const legacy =
        await rows(`SELECT m.id,a.new_value->>'seedKey' seed_key FROM movies m JOIN audit_log a ON a.entity_id=m.id
        WHERE a.entity_type='MOVIE' AND a.new_value->>'seedKey' ~ '^SCRUM-152/movie/owner/[0-9]+$'`);
      for (const m of legacy.filter((m) => /\/(1|13)$/.test(m.seed_key))) {
        const n = Number(m.seed_key.split('/').at(-1));
        await pool.query(
          `UPDATE movies SET title=$2,synopsis='Dữ liệu kiểm thử phân trang và cô lập nhà phát hành.',duration_min=90 WHERE id=$1`,
          [m.id, n === 13 ? 'Build-2 Dist-B Approved' : 'Build-2 Dist-A Film ' + n],
        );
        await pool.query(
          `UPDATE showtimes SET end_time=start_time+make_interval(mins=>90+cleaning_minutes) WHERE movie_id=$1`,
          [m.id],
        );
      }
      const edited = legacy.find((m) => m.seed_key.endsWith('/1'));
      await pool.query("UPDATE movies SET title='Tên do nhà phát hành chỉnh sửa' WHERE id=$1", [
        edited.id,
      ]);
      const bookings = await rows('SELECT id,showtime_id,total_amount FROM bookings ORDER BY id');
      await seed();
      assert.equal(
        (await rows("SELECT count(*)::int n FROM movies WHERE title LIKE 'Build-2 Dist-%'"))[0].n,
        0,
      );
      assert.equal(
        (await rows('SELECT title FROM movies WHERE id=$1', [edited.id]))[0].title,
        'Tên do nhà phát hành chỉnh sửa',
      );
      assert.deepEqual(
        await rows('SELECT id,showtime_id,total_amount FROM bookings ORDER BY id'),
        bookings,
      );
      const before = await snapshot();
      await seed();
      assert.deepEqual(await snapshot(), before);
    });
    test('Used is derived PAST; valid future, past and cancelled bookings preserve complete payment chain', async () => {
      await seed();
      const categories = await rows(`SELECT DISTINCT CASE WHEN b.status='CANCELLED' THEN 'CANCELLED'
      WHEN sh.end_time<=clock_timestamp() THEN 'PAST' ELSE 'VALID' END status
      FROM bookings b JOIN showtimes sh ON sh.id=b.showtime_id ORDER BY 1`);
      assert.deepEqual(
        categories.map((r) => r.status),
        ['CANCELLED', 'PAST', 'VALID'],
      );
      assert.equal(
        (
          await rows(`SELECT count(*)::int n FROM bookings b WHERE b.total_amount <>
      (SELECT COALESCE(sum(t.unit_price),0) FROM tickets t WHERE t.booking_id=b.id)
      OR NOT EXISTS(SELECT 1 FROM payments p WHERE p.booking_id=b.id AND p.amount=b.total_amount AND p.status='SUCCESS')`)
        )[0].n,
        0,
      );
      assert.equal(
        (
          await rows(`SELECT count(*)::int n FROM bookings b WHERE b.status='CANCELLED' AND
      (EXISTS(SELECT 1 FROM tickets t WHERE t.booking_id=b.id AND t.status<>'CANCELLED') OR
       NOT EXISTS(SELECT 1 FROM refunds rf WHERE rf.booking_id=b.id AND rf.amount=b.total_amount AND rf.status='COMPLETED'))`)
        )[0].n,
        0,
      );
    });
    test('same-day rerun does not duplicate data or replace password hashes', async () => {
      await seed();
      const counts = await snapshot();
      const hashes = await rows('SELECT id,password_hash FROM users ORDER BY id');
      await seed();
      assert.deepEqual(await snapshot(), counts);
      assert.deepEqual(await rows('SELECT id,password_hash FROM users ORDER BY id'), hashes);
    });
    test('upgrades existing SCRUM-84 seed while preserving bookings and purchased inventory', async () => {
      await seed([]);
      const purchases = await rows('SELECT * FROM bookings ORDER BY id');
      const inventory = await rows(
        "SELECT * FROM showtime_seat_inventory WHERE state='SOLD' ORDER BY showtime_id,seat_id",
      );
      await seed();
      const ids = purchases.map((r) => r.id);
      assert.deepEqual(
        await rows('SELECT * FROM bookings WHERE id=ANY($1::bigint[]) ORDER BY id', [ids]),
        purchases,
      );
      const showing = [...new Set(inventory.map((r) => r.showtime_id))];
      assert.deepEqual(
        await rows(
          "SELECT * FROM showtime_seat_inventory WHERE state='SOLD' AND showtime_id=ANY($1::bigint[]) ORDER BY showtime_id,seat_id",
          [showing],
        ),
        inventory,
      );
    });
    test('all scheduled request dates are fulfilled; the other requests have no linked screenings', async () => {
      await seed();
      assert.equal(
        (
          await rows(`SELECT count(*)::int n FROM showtime_requests sr
      CROSS JOIN LATERAL generate_series(sr.date_from::timestamp,sr.date_to::timestamp,interval '1 day') d
      WHERE sr.status='SCHEDULED' AND (SELECT count(*) FROM showtimes sh WHERE sh.request_id=sr.id AND sh.status='SCHEDULED'
      AND (sh.start_time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date=d::date)<sr.showings_per_day`)
        )[0].n,
        0,
      );
      assert.equal(
        (
          await rows(
            "SELECT count(*)::int n FROM showtimes sh JOIN showtime_requests sr ON sr.id=sh.request_id WHERE sr.status<>'SCHEDULED'",
          )
        )[0].n,
        0,
      );
    });
    test('empty, held and sold screening fixtures support UC26 without changing schema', async () => {
      await seed();
      assert.equal(
        (
          await rows(`SELECT count(*)::int n FROM showtimes sh JOIN audit_log a ON a.entity_id=sh.id AND a.entity_type='SHOWTIME'
      WHERE a.new_value->>'seedKey' LIKE 'SCRUM-152/showtime/empty/%' AND NOT EXISTS
      (SELECT 1 FROM showtime_seat_inventory i WHERE i.showtime_id=sh.id AND i.state<>'AVAILABLE')`)
        )[0].n,
        14,
      );
      const hold = (
        await rows(
          "SELECT h.id,h.expires_at,s.revoked_at FROM holds h JOIN sessions s ON s.jti=h.session_id WHERE h.status='ACTIVE'",
        )
      )[0];
      assert.ok(hold);
      assert.equal(hold.revoked_at, null);
      assert.ok(hold.expires_at > new Date());
      await seed();
      assert.equal(
        (await rows('SELECT expires_at FROM holds WHERE id=$1', [hold.id]))[0].expires_at.getTime(),
        hold.expires_at.getTime(),
      );
      assert.ok(
        (await rows("SELECT count(*)::int n FROM showtime_seat_inventory WHERE state='SOLD'"))[0]
          .n > 0,
      );
    });
    test('tester changes to fixture time, request notes/status and cancelled screening survive rerun', async () => {
      await seed();
      const id = (
        await rows(
          "SELECT entity_id FROM audit_log WHERE new_value->>'seedKey' LIKE 'SCRUM-152/showtime/empty/%' ORDER BY id LIMIT 1",
        )
      )[0].entity_id;
      await pool.query(
        "UPDATE showtimes SET start_time=start_time+interval '30 minutes',end_time=end_time+interval '30 minutes',updated_at=clock_timestamp() WHERE id=$1",
        [id],
      );
      const request = (
        await rows(
          "SELECT entity_id FROM audit_log WHERE new_value->>'seedKey'='SCRUM-152/request/accepted'",
        )
      )[0].entity_id;
      await pool.query(
        "UPDATE showtime_requests SET notes='Tester changed notes',status='REJECTED',reject_reason='Tester decision' WHERE id=$1",
        [request],
      );
      const show = await rows('SELECT * FROM showtimes WHERE id=$1', [id]);
      const before = await snapshot();
      await seed();
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(await rows('SELECT * FROM showtimes WHERE id=$1', [id]), show);
      assert.deepEqual(
        await rows('SELECT status,notes FROM showtime_requests WHERE id=$1', [request]),
        [{ status: 'REJECTED', notes: 'Tester changed notes' }],
      );
    });
    test('R3 activation, screen type and resized current layout v2 survive a rerun exactly', async () => {
      await seed();
      const room = (await rows("SELECT id FROM rooms WHERE name='Demo R3'"))[0].id;
      await pool.query(
        "UPDATE rooms SET status='ACTIVE',screen_type='IMAX',grid_rows=4,grid_cols=8 WHERE id=$1",
        [room],
      );
      await pool.query('UPDATE room_seat_layouts SET is_current=false WHERE room_id=$1', [room]);
      const layout = (
        await rows(
          `INSERT INTO room_seat_layouts(room_id,version,grid_rows,grid_cols,is_current,created_by)
        SELECT $1,2,4,8,true,id FROM users WHERE email='admin@scrum84.example.test' RETURNING id`,
          [room],
        )
      )[0].id;
      await pool.query('UPDATE seats SET is_active=false WHERE room_id=$1', [room]);
      await pool.query(
        `INSERT INTO seats(room_id,layout_id,row_label,seat_number,seat_type_id,grid_row,grid_col)
        SELECT $1,$2,'D',1,id,4,1 FROM seat_types WHERE code='VIP'`,
        [room, layout],
      );
      const details = async () => ({
        room: await rows('SELECT * FROM rooms WHERE id=$1', [room]),
        layouts: await rows('SELECT * FROM room_seat_layouts WHERE room_id=$1 ORDER BY id', [room]),
        seats: await rows('SELECT * FROM seats WHERE room_id=$1 ORDER BY id', [room]),
      });
      const before = await snapshot(),
        changed = await details();
      await seed();
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(await details(), changed);
    });
    test('a pre-existing nonstandard R3 is not adopted or populated with seed seats', async () => {
      await pool.query(
        "INSERT INTO rooms(name,screen_type,grid_rows,grid_cols,status) VALUES('Demo R3','IMAX',4,8,'ACTIVE')",
      );
      await seed();
      assert.deepEqual(
        await rows("SELECT screen_type,grid_rows,grid_cols,status FROM rooms WHERE name='Demo R3'"),
        [{ screen_type: 'IMAX', grid_rows: 4, grid_cols: 8, status: 'ACTIVE' }],
      );
      assert.equal(
        (
          await rows(
            "SELECT count(*)::int n FROM room_seat_layouts l JOIN rooms r ON r.id=l.room_id WHERE r.name='Demo R3'",
          )
        )[0].n,
        0,
      );
    });
    test('separate active owners have films, requests and paid sales; Dist-Empty stays empty', async () => {
      await seed();
      const owners = await rows(`SELECT u.email,dp.approval_status,
        (SELECT count(*)::int FROM movies WHERE distributor_id=u.id) films,
        (SELECT count(*)::int FROM showtime_requests sr JOIN movies m ON m.id=sr.movie_id WHERE m.distributor_id=u.id) requests,
        (SELECT count(*)::int FROM bookings b JOIN showtimes sh ON sh.id=b.showtime_id JOIN movies m ON m.id=sh.movie_id
          JOIN payments p ON p.booking_id=b.id AND p.status='SUCCESS' WHERE m.distributor_id=u.id) paid
        FROM users u JOIN distributor_profiles dp ON dp.user_id=u.id
        WHERE u.email IN('distributor@scrum84.example.test','distributor-b@scrum84.example.test','distributor-empty@scrum84.example.test')`);
      const a = owners.find((x) => x.email === 'distributor@scrum84.example.test');
      const b = owners.find((x) => x.email.startsWith('distributor-b@'));
      const empty = owners.find((x) => x.email.startsWith('distributor-empty@'));
      assert.equal(a.films, 24);
      assert.equal(a.requests, 4);
      assert.ok(a.paid > 0);
      assert.equal(b.approval_status, 'ACTIVE');
      assert.equal(b.films, 1);
      assert.equal(b.requests, 1);
      assert.equal(b.paid, 2);
      assert.equal(empty.approval_status, 'ACTIVE');
      assert.equal(empty.films, 0);
      assert.equal(empty.requests, 0);
      assert.equal(empty.paid, 0);
      const before = await snapshot();
      await pool.query(`UPDATE movies SET title='Tester renamed B film',status='DRAFT' WHERE distributor_id=
        (SELECT id FROM users WHERE email='distributor-b@scrum84.example.test')`);
      await seed();
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(
        await rows("SELECT title,status FROM movies WHERE title='Tester renamed B film'"),
        [{ title: 'Tester renamed B film', status: 'DRAFT' }],
      );
    });
    test('master login fixtures use configured role passwords and retain hashes on rerun', async () => {
      await seed();
      for (const [email, role, password, status] of [
        ['customer@cinehub.vn', 'CUSTOMER', 'FixtureCustomer-152', null],
        ['admin@cinehub.vn', 'ADMIN', 'FixtureAdmin-152', null],
        ['distributor@cinehub.vn', 'DISTRIBUTOR', 'FixtureDistributor-152', 'ACTIVE'],
        ['pending_dist@cinehub.vn', 'DISTRIBUTOR', 'FixtureDistributor-152', 'PENDING_APPROVAL'],
        ['rejected_dist@cinehub.vn', 'DISTRIBUTOR', 'FixtureDistributor-152', 'REJECTED'],
      ]) {
        const account = (
          await rows(
            `SELECT u.role,u.password_hash,dp.approval_status FROM users u
          LEFT JOIN distributor_profiles dp ON dp.user_id=u.id WHERE u.email=$1`,
            [email],
          )
        )[0];
        assert.equal(account.role, role);
        assert.equal(account.approval_status, status);
        assert.equal(await bcrypt.compare(password, account.password_hash), true);
      }
      const hashes = await rows(
        "SELECT email,password_hash FROM users WHERE email LIKE '%@cinehub.vn' ORDER BY email",
      );
      await seed(undefined, { CINEHUB_DEMO_ADMIN_PASSWORD: 'DifferentAdmin-152' });
      assert.deepEqual(
        await rows(
          "SELECT email,password_hash FROM users WHERE email LIKE '%@cinehub.vn' ORDER BY email",
        ),
        hashes,
      );
    });

    test('existing clash fails explicitly and rolls back the entire build-2 extension', async () => {
      await seed([]);
      await pool.query(`INSERT INTO showtimes(movie_id,room_id,layout_id,start_time,end_time,cleaning_minutes,created_by)
      SELECT m.id,r.id,l.id,((clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date+1+time '10:00') AT TIME ZONE 'Asia/Ho_Chi_Minh',
      ((clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date+1+time '12:00') AT TIME ZONE 'Asia/Ho_Chi_Minh',15,u.id
      FROM rooms r JOIN room_seat_layouts l ON l.room_id=r.id AND l.is_current
      CROSS JOIN LATERAL (SELECT id FROM movies WHERE status='APPROVED' ORDER BY id LIMIT 1) m
      CROSS JOIN users u WHERE r.name='Demo R2' AND u.role='ADMIN'`);
      const before = await snapshot();
      await assert.rejects(seed(), /conflicts with existing data/);
      assert.deepEqual(await snapshot(), before);
    });
    test('two concurrent seed runners serialize without duplicate requests or showtime fixture keys', async () => {
      await Promise.all([seed(), seed()]);
      assert.equal((await rows('SELECT count(*)::int n FROM showtime_requests'))[0].n, 5);
      assert.equal(
        (
          await rows(`SELECT count(*)::int n FROM (SELECT new_value->>'seedKey' FROM audit_log
      WHERE new_value ? 'seedKey' GROUP BY new_value->>'seedKey' HAVING count(*)>1) duplicates`)
        )[0].n,
        0,
      );
      const before = await snapshot();
      await seed();
      assert.deepEqual(await snapshot(), before);
    });
    test('production, missing opt-in and contradictory modes are rejected before writes', async () => {
      for (const [args, extra, pattern] of [
        [['--build-2'], { NODE_ENV: 'production' }, /non-production/],
        [['--build-2'], { CINEHUB_ALLOW_DEMO_SEED: '0' }, /CINEHUB_ALLOW_DEMO_SEED/],
        [['--build-2', '--admin-only'], {}, /not both/],
        [['--build-2'], { CINEHUB_DEMO_ADMIN_PASSWORD: 'short' }, /at least 8/],
      ])
        await assert.rejects(seed(args, extra), pattern);
      assert.equal((await rows('SELECT count(*)::int n FROM users'))[0].n, 0);
    });
  },
);
