import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { SeatHoldingService } from '../booking-ticketing/seat-hold.service.js';
import { PgCatalogRepository } from '../movie-catalog/catalog.repository.js';
import { RoomAdminService } from './room-admin.service.js';
import { RoomAdminError } from './room-admin.types.js';

const { Pool } = pg;
type PoolInstance = InstanceType<typeof Pool>;

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
const SCHEMA_SQL = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'test-fixtures', 'room-admin-schema.sql'),
  'utf8',
);

describe(
  'SCRUM-122 (UC17): RoomAdminService PostgreSQL Integration & Showtime Revision Isolation',
  { skip: !TEST_DB_URL },
  () => {
    let pool: PoolInstance;
    let schemaName = '';
    let roomAdmin: RoomAdminService;
    let seatHolding: SeatHoldingService;
    let catalogRepo: PgCatalogRepository;
    let adminId = '';
    let customerId = '';
    let movieId = '';

    before(async () => {
      schemaName = `test_scrum122_${randomUUID().replace(/-/g, '')}`;
      const bootstrap = new Pool({ connectionString: TEST_DB_URL });
      await bootstrap.query(`CREATE SCHEMA "${schemaName}"`);
      await bootstrap.end();

      pool = new Pool({
        connectionString: TEST_DB_URL,
        options: `-c search_path="${schemaName}",public`,
      });
      await pool.query(SCHEMA_SQL);

      const adminRes = await pool.query<{ id: string }>(
        `INSERT INTO users (role, full_name, email) VALUES ('ADMIN', 'Admin', 'admin@test.local') RETURNING id::text AS id`,
      );
      adminId = adminRes.rows[0]!.id;

      const distRes = await pool.query<{ id: string }>(
        `INSERT INTO users (role, full_name, email) VALUES ('DISTRIBUTOR', 'Dist', 'dist@test.local') RETURNING id::text AS id`,
      );
      const custRes = await pool.query<{ id: string }>(
        `INSERT INTO users (role, full_name, email) VALUES ('CUSTOMER', 'Cust', 'cust@test.local') RETURNING id::text AS id`,
      );
      customerId = custRes.rows[0]!.id;

      await pool.query(
        `INSERT INTO sessions (jti, user_id, expires_at) VALUES ('sess-cust-1', $1, clock_timestamp() + interval '2 hours')`,
        [customerId],
      );

      const movRes = await pool.query<{ id: string }>(
        `INSERT INTO movies (distributor_id, title, duration_min, status)
         VALUES ($1, 'Dune: Phần Hai', 150, 'APPROVED') RETURNING id::text AS id`,
        [distRes.rows[0]!.id],
      );
      movieId = movRes.rows[0]!.id;

      roomAdmin = new RoomAdminService(pool);
      seatHolding = new SeatHoldingService(pool);
      catalogRepo = new PgCatalogRepository(pool);
    });

    after(async () => {
      if (pool) {
        await pool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
        await pool.end();
      }
    });

    test('creates room with Standard/VIP/Couple/Blocked seats, enforces unique room name, and exposes ICinemaSetupQuery', async () => {
      const created = await roomAdmin.createRoom(
        { userId: adminId },
        {
          name: 'Phòng IMAX 01',
          screenType: 'IMAX',
          gridRows: 3,
          gridCols: 4,
          seats: [
            { rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'STANDARD' },
            { rowLabel: 'A', seatNumber: 2, gridRow: 1, gridCol: 2, seatType: 'STANDARD' },
            {
              rowLabel: 'A',
              seatNumber: 3,
              gridRow: 1,
              gridCol: 3,
              seatType: 'STANDARD',
              isBlocked: true,
            },
            { rowLabel: 'B', seatNumber: 1, gridRow: 2, gridCol: 1, seatType: 'VIP' },
            { rowLabel: 'B', seatNumber: 2, gridRow: 2, gridCol: 2, seatType: 'VIP' },
            { rowLabel: 'C', seatNumber: 1, gridRow: 3, gridCol: 1, seatType: 'COUPLE' },
          ],
        },
      );

      assert.equal(created.name, 'Phòng IMAX 01');
      assert.equal(created.screenType, 'IMAX');
      assert.equal(created.layoutVersion, 1);
      assert.equal(created.totalSeats, 5); // 2 Standard + 2 VIP + 1 Couple unit
      assert.equal(created.blockedSeats, 1);
      assert.deepEqual(created.seatTypeCounts, { STANDARD: 2, VIP: 2, COUPLE: 1 });

      // Duplicate name (case-insensitive) -> 409 ROOM_NAME_EXISTS
      await assert.rejects(
        () =>
          roomAdmin.createRoom(
            { userId: adminId },
            {
              name: '  phòng imax 01 ',
              screenType: '2D',
              gridRows: 1,
              gridCols: 2,
              seats: [
                { rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'STANDARD' },
              ],
            },
          ),
        (err) =>
          err instanceof RoomAdminError && err.status === 409 && err.code === 'ROOM_NAME_EXISTS',
      );

      // ICinemaSetupQuery contract check
      const layouts = await roomAdmin.getSeatLayout([created.id]);
      assert.equal(layouts.length, 1);
      assert.equal(layouts[0]!.totalSeats, 5);
      assert.deepEqual(layouts[0]!.seatTypes, ['COUPLE', 'STANDARD', 'VIP']);
    });

    test('new layout revision preserves existing showtimes untouched while new showtimes use the new revision', async () => {
      const room = await roomAdmin.createRoom(
        { userId: adminId },
        {
          name: 'Phòng Revision Test',
          screenType: '2D',
          gridRows: 2,
          gridCols: 3,
          seats: [
            { rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'STANDARD' },
            { rowLabel: 'A', seatNumber: 2, gridRow: 1, gridCol: 2, seatType: 'STANDARD' },
            { rowLabel: 'B', seatNumber: 1, gridRow: 2, gridCol: 1, seatType: 'VIP' },
          ],
        },
      );
      const layoutV1Id = room.layoutId!;

      // Schedule showtime S1 on layout v1 (3 bookable seats)
      const s1Res = await pool.query<{ id: string }>(
        `INSERT INTO showtimes (movie_id, room_id, layout_id, start_time, end_time, status, created_by)
         VALUES ($1, $2, $3, clock_timestamp() + interval '1 day', clock_timestamp() + interval '1 day 2 hours', 'SCHEDULED', $4)
         RETURNING id::text AS id`,
        [movieId, room.id, layoutV1Id, adminId],
      );
      const showtimeV1Id = s1Res.rows[0]!.id;
      await pool.query(
        `INSERT INTO showtime_seat_inventory (showtime_id, seat_id, state)
         SELECT $1, id, 'AVAILABLE' FROM seats WHERE room_id = $2 AND is_active AND NOT is_blocked`,
        [showtimeV1Id, room.id],
      );

      // Metadata-only edit does NOT mint a new layout revision
      const metaUpdated = await roomAdmin.updateRoom({ userId: adminId }, room.id, {
        name: 'Phòng Revision Test (3D)',
        screenType: '3D',
        gridRows: 2,
        gridCols: 3,
        seats: [
          { rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'STANDARD' },
          { rowLabel: 'A', seatNumber: 2, gridRow: 1, gridCol: 2, seatType: 'STANDARD' },
          { rowLabel: 'B', seatNumber: 1, gridRow: 2, gridCol: 1, seatType: 'VIP' },
        ],
      });
      assert.equal(metaUpdated.layoutVersion, 1);
      assert.equal(metaUpdated.layoutRevisionCreated, false);

      // Now edit the seat layout (4x4 with Couple seat and reused A1 label at same/new structure)
      const rev2 = await roomAdmin.updateRoom({ userId: adminId }, room.id, {
        name: 'Phòng Revision Test (3D)',
        screenType: '3D',
        gridRows: 4,
        gridCols: 4,
        seats: [
          { rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'VIP' },
          { rowLabel: 'A', seatNumber: 2, gridRow: 1, gridCol: 2, seatType: 'VIP' },
          { rowLabel: 'B', seatNumber: 1, gridRow: 2, gridCol: 1, seatType: 'STANDARD' },
          { rowLabel: 'C', seatNumber: 1, gridRow: 3, gridCol: 1, seatType: 'COUPLE' },
          { rowLabel: 'D', seatNumber: 1, gridRow: 4, gridCol: 1, seatType: 'COUPLE' },
        ],
      });
      assert.equal(rev2.layoutVersion, 2);
      assert.equal(rev2.layoutRevisionCreated, true);
      assert.equal(rev2.preservedShowtimeCount, 1);
      assert.equal(rev2.totalSeats, 5);

      // Existing showtime S1 MUST still see layout v1 (2x3, 3 seats, A1=STANDARD) and remain bookable!
      const mapS1 = await seatHolding.getSeatMap(
        { userId: customerId, jti: 'sess-cust-1' },
        showtimeV1Id,
      );
      assert.equal(mapS1.room.gridRows, 2);
      assert.equal(mapS1.room.gridCols, 3);
      assert.equal(mapS1.seats.length, 3);
      const a1OnS1 = mapS1.seats.find((s) => s.label === 'A1')!;
      assert.equal(a1OnS1.seatType, 'STANDARD');
      assert.equal(a1OnS1.state, 'AVAILABLE');

      const holdOnS1 = await seatHolding.createHold(
        { userId: customerId, jti: 'sess-cust-1' },
        {
          showtimeId: showtimeV1Id,
          seatIds: [String(a1OnS1.seatId)],
          idempotencyKey: randomUUID(),
        },
      );
      assert.equal(holdOnS1.status, 201);

      // Catalog upcoming showtimes for S1 still counts 2 remaining available seats on S1 (3 - 1 held)
      const now = (await pool.query<{ now: Date }>('SELECT clock_timestamp() AS now')).rows[0]!.now;
      const upcoming = await catalogRepo.listUpcomingShowtimes(movieId, now);
      const s1Row = upcoming.find((u) => u.id === showtimeV1Id)!;
      assert.equal(s1Row.available_seats, '2');

      // Release hold so we can test UC17 A2 Sold Seat protection cleanly next
      const holdData = holdOnS1.data as { holdId: string };
      await seatHolding.releaseHold(
        { userId: customerId, jti: 'sess-cust-1' },
        { holdId: holdData.holdId, idempotencyKey: randomUUID() },
      );
    });

    test('enforces UC17 A2 (blocks removing/moving sold seats on upcoming showtimes) and UC17 A3 (blocks deactivating room with upcoming showtimes)', async () => {
      const room = await roomAdmin.createRoom(
        { userId: adminId },
        {
          name: 'Phòng Guard Test',
          screenType: '2D',
          gridRows: 2,
          gridCols: 3,
          seats: [
            { rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'STANDARD' },
            { rowLabel: 'A', seatNumber: 2, gridRow: 1, gridCol: 2, seatType: 'VIP' },
          ],
        },
      );

      // Schedule upcoming showtime and mark A1 SOLD
      const swRes = await pool.query<{ id: string }>(
        `INSERT INTO showtimes (movie_id, room_id, layout_id, start_time, end_time, status, created_by)
         VALUES ($1, $2, $3, clock_timestamp() + interval '2 days', clock_timestamp() + interval '2 days 2 hours', 'SCHEDULED', $4)
         RETURNING id::text AS id`,
        [movieId, room.id, room.layoutId, adminId],
      );
      const swId = swRes.rows[0]!.id;
      const bkgRes = await pool.query<{ id: string }>(
        `INSERT INTO bookings (showtime_id) VALUES ($1) RETURNING id::text AS id`,
        [swId],
      );
      const a1Seat = room.seats.find((s) => s.label === 'A1')!;
      const a2Seat = room.seats.find((s) => s.label === 'A2')!;
      await pool.query(
        `INSERT INTO showtime_seat_inventory (showtime_id, seat_id, state, booking_id)
         VALUES ($1, $2, 'SOLD', $3), ($1, $4, 'AVAILABLE', NULL)`,
        [swId, a1Seat.id, bkgRes.rows[0]!.id, a2Seat.id],
      );

      // UC17 A2: Trying to remove or block sold seat A1 -> 409 ROOM_HAS_PROTECTED_SEATS with affectedShowtimes
      await assert.rejects(
        () =>
          roomAdmin.updateRoom({ userId: adminId }, room.id, {
            name: 'Phòng Guard Test',
            screenType: '2D',
            gridRows: 2,
            gridCols: 3,
            seats: [{ rowLabel: 'A', seatNumber: 2, gridRow: 1, gridCol: 2, seatType: 'VIP' }],
          }),
        (err) => {
          assert.ok(err instanceof RoomAdminError);
          assert.equal(err.status, 409);
          assert.equal(err.code, 'ROOM_HAS_PROTECTED_SEATS');
          const affected = err.details.affectedShowtimes as Array<{
            id: string;
            startTime: string;
          }>;
          assert.equal(affected.length, 1);
          assert.equal(affected[0]!.id, swId);
          assert.match(affected[0]!.startTime, /\+07:00$/);
          return true;
        },
      );

      // UC17 A3: Deactivating room with upcoming SCHEDULED showtime -> 409 ROOM_HAS_UPCOMING_SHOWTIMES
      await assert.rejects(
        () => roomAdmin.deactivateRoom({ userId: adminId }, room.id),
        (err) =>
          err instanceof RoomAdminError &&
          err.status === 409 &&
          err.code === 'ROOM_HAS_UPCOMING_SHOWTIMES',
      );

      // Once upcoming showtime is CANCELLED, deactivation succeeds and never deletes the room
      await pool.query(
        `UPDATE showtimes SET status = 'CANCELLED', cancel_reason = 'Test cleanup' WHERE id = $1`,
        [swId],
      );
      const deactivated = await roomAdmin.deactivateRoom({ userId: adminId }, room.id);
      assert.equal(deactivated.status, 'INACTIVE');

      const reactivated = await roomAdmin.activateRoom({ userId: adminId }, room.id);
      assert.equal(reactivated.status, 'ACTIVE');
    });

    test('protects unexpired HELD seats, allows expired HELD & unbooked seat edits (UC17 A2), and handles multi-revision v1->v2->v3 without bricking', async () => {
      const room = await roomAdmin.createRoom(
        { userId: adminId },
        {
          name: 'Phòng Multi-Rev & Hold Guard',
          screenType: '2D',
          gridRows: 2,
          gridCols: 3,
          seats: [
            { rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'STANDARD' },
            { rowLabel: 'A', seatNumber: 2, gridRow: 1, gridCol: 2, seatType: 'STANDARD' },
          ],
        },
      );

      // Schedule upcoming S1 on v1 (initially 0 sold/held seats)
      const s1Res = await pool.query<{ id: string }>(
        `INSERT INTO showtimes (movie_id, room_id, layout_id, start_time, end_time, status, created_by)
         VALUES ($1, $2, $3, clock_timestamp() + interval '3 days', clock_timestamp() + interval '3 days 2 hours', 'SCHEDULED', $4)
         RETURNING id::text AS id`,
        [movieId, room.id, room.layoutId, adminId],
      );
      const s1Id = s1Res.rows[0]!.id;
      const v1A1 = room.seats.find((s) => s.label === 'A1')!;
      const v1A2 = room.seats.find((s) => s.label === 'A2')!;
      await pool.query(
        `INSERT INTO showtime_seat_inventory (showtime_id, seat_id, state)
         VALUES ($1, $2, 'AVAILABLE'), ($1, $3, 'AVAILABLE')`,
        [s1Id, v1A1.id, v1A2.id],
      );

      // 1) Active unexpired HELD seat on S1 blocks altering/blocking A1, but ALLOWS editing unbooked A2
      const activeHold = await seatHolding.createHold(
        { userId: customerId, jti: 'sess-cust-1' },
        { showtimeId: s1Id, seatIds: [v1A1.id], idempotencyKey: randomUUID() },
      );
      assert.equal(activeHold.status, 201);

      await assert.rejects(
        () =>
          roomAdmin.updateRoom({ userId: adminId }, room.id, {
            name: 'Phòng Multi-Rev & Hold Guard',
            screenType: '2D',
            gridRows: 2,
            gridCols: 3,
            seats: [
              {
                rowLabel: 'A',
                seatNumber: 1,
                gridRow: 1,
                gridCol: 1,
                seatType: 'STANDARD',
                isBlocked: true,
              },
              { rowLabel: 'A', seatNumber: 2, gridRow: 1, gridCol: 2, seatType: 'STANDARD' },
            ],
          }),
        (err) => err instanceof RoomAdminError && err.code === 'ROOM_HAS_PROTECTED_SEATS',
      );

      // UC17 A3 via PUT: switching ACTIVE -> INACTIVE while S1 is upcoming -> 409 ROOM_HAS_UPCOMING_SHOWTIMES
      await assert.rejects(
        () =>
          roomAdmin.updateRoom({ userId: adminId }, room.id, {
            name: 'Phòng Multi-Rev & Hold Guard',
            screenType: '2D',
            status: 'INACTIVE',
            gridRows: 2,
            gridCols: 3,
            seats: [
              { rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'STANDARD' },
              { rowLabel: 'A', seatNumber: 2, gridRow: 1, gridCol: 2, seatType: 'STANDARD' },
            ],
          }),
        (err) => err instanceof RoomAdminError && err.code === 'ROOM_HAS_UPCOMING_SHOWTIMES',
      );

      // Positive UC17 A2 path: keeping protected A1 intact while retyping unbooked A2 to VIP succeeds (v1 -> v2)
      const v2 = await roomAdmin.updateRoom({ userId: adminId }, room.id, {
        name: 'Phòng Multi-Rev & Hold Guard',
        screenType: '2D',
        gridRows: 2,
        gridCols: 3,
        seats: [
          { rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'STANDARD' },
          { rowLabel: 'A', seatNumber: 2, gridRow: 1, gridCol: 2, seatType: 'VIP' },
        ],
      });
      assert.equal(v2.layoutVersion, 2);

      // Expire the hold -> A1 is no longer protected, so changing A1 to VIP in v3 succeeds
      const holdId = (activeHold.data as { holdId: string }).holdId;
      await pool.query(
        `UPDATE holds SET expires_at = clock_timestamp() - interval '5 seconds' WHERE id = $1`,
        [holdId],
      );
      await pool.query(
        `UPDATE showtime_seat_inventory SET expires_at = clock_timestamp() - interval '5 seconds' WHERE hold_id = $1`,
        [holdId],
      );

      const v3 = await roomAdmin.updateRoom({ userId: adminId }, room.id, {
        name: 'Phòng Multi-Rev & Hold Guard',
        screenType: '2D',
        gridRows: 2,
        gridCols: 3,
        seats: [
          { rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'VIP' },
          { rowLabel: 'A', seatNumber: 2, gridRow: 1, gridCol: 2, seatType: 'VIP' },
        ],
      });
      assert.equal(v3.layoutVersion, 3);

      // Post-hoc ticket sale on historical S1 (pinned to v1 where A1=STANDARD) MUST NOT brick editing v3 -> v4!
      const bkg = await pool.query<{ id: string }>(
        `INSERT INTO bookings (showtime_id) VALUES ($1) RETURNING id::text AS id`,
        [s1Id],
      );
      await pool.query(
        `UPDATE showtime_seat_inventory
            SET state = 'SOLD', hold_id = NULL, expires_at = NULL, booking_id = $3
          WHERE showtime_id = $1 AND seat_id = $2`,
        [s1Id, v1A1.id, bkg.rows[0]!.id],
      );

      const v4 = await roomAdmin.updateRoom({ userId: adminId }, room.id, {
        name: 'Phòng Multi-Rev & Hold Guard',
        screenType: '2D',
        gridRows: 2,
        gridCols: 3,
        seats: [
          { rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'VIP' },
          { rowLabel: 'A', seatNumber: 2, gridRow: 1, gridCol: 2, seatType: 'STANDARD' },
          { rowLabel: 'B', seatNumber: 1, gridRow: 2, gridCol: 1, seatType: 'COUPLE' },
        ],
      });
      assert.equal(v4.layoutVersion, 4);
      assert.equal(v4.totalSeats, 3);
    });

    test('migration 009 preserves soft-deleted legacy seats (never resurrects) and database/seeds/demo.sql runs idempotently twice', async () => {
      const seedSchema = `test_demo_009_${randomUUID().replace(/-/g, '')}`;
      const bootstrap = new Pool({ connectionString: TEST_DB_URL });
      await bootstrap.query('CREATE EXTENSION IF NOT EXISTS btree_gist');
      await bootstrap.query(`CREATE SCHEMA "${seedSchema}"`);
      await bootstrap.end();

      const seedPool = new Pool({
        connectionString: TEST_DB_URL,
        options: `-c search_path="${seedSchema}",public`,
      });
      try {
        const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
        for (const file of [
          'db/migrations/001_extensions_accounts.sql',
          'db/migrations/002_catalog.sql',
          'db/migrations/003_cinema_scheduling.sql',
          'db/migrations/004_booking.sql',
          'db/migrations/006_shared.sql',
          'db/migrations/007_seed_reference_data.sql',
        ]) {
          await seedPool.query(readFileSync(join(rootDir, file), 'utf8'));
        }

        // Insert a pre-009 room with one active seat and one soft-deleted seat (is_active = FALSE)
        const preRoom = await seedPool.query<{ id: string }>(
          `INSERT INTO rooms (name, screen_type, grid_rows, grid_cols, status)
           VALUES ('Legacy Room', '2D', 1, 2, 'ACTIVE') RETURNING id::text AS id`,
        );
        await seedPool.query(
          `INSERT INTO seats (room_id, row_label, seat_number, seat_type_id, grid_row, grid_col, col_span, is_active)
           SELECT $1::bigint, 'A', 1, id, 1, 1, 1, TRUE FROM seat_types WHERE code = 'STANDARD'
           UNION ALL
           SELECT $1::bigint, 'A', 2, id, 1, 2, 1, FALSE FROM seat_types WHERE code = 'STANDARD'`,
          [preRoom.rows[0]!.id],
        );

        // Apply 009 twice (idempotency check) and confirm soft-deleted A2 stays layout_id IS NULL!
        const sql009 = readFileSync(
          join(rootDir, 'db/migrations/009_room_layout_revisions.sql'),
          'utf8',
        );
        await seedPool.query(sql009);
        await seedPool.query(sql009);
        // The demo films carry an age rating (010).
        await seedPool.query(
          readFileSync(join(rootDir, 'db/migrations/010_movie_submission_fields.sql'), 'utf8'),
        );

        const legacySeats = await seedPool.query<{
          seat_number: number;
          is_active: boolean;
          layout_id: string | null;
        }>(
          `SELECT seat_number, is_active, layout_id::text AS layout_id
             FROM seats WHERE room_id = $1 ORDER BY seat_number`,
          [preRoom.rows[0]!.id],
        );
        assert.equal(legacySeats.rows[0]!.is_active, true);
        assert.ok(legacySeats.rows[0]!.layout_id !== null);
        assert.equal(legacySeats.rows[1]!.is_active, false);
        assert.equal(legacySeats.rows[1]!.layout_id, null);

        // Run database/seeds/demo.sql twice after 009 -> must succeed cleanly both times!
        const demoSql = readFileSync(join(rootDir, 'database/seeds/demo.sql'), 'utf8');
        const dummyHashes = JSON.stringify({ '*': 'hash-all' });
        const demoFilms = readFileSync(join(rootDir, 'database/seeds/movies-source.json'), 'utf8');
        const runSeed = async () => {
          const tx = await seedPool.connect();
          try {
            await tx.query('BEGIN');
            await tx.query(`SELECT set_config('cinehub_demo.passwords', $1, true)`, [dummyHashes]);
            await tx.query(`SELECT set_config('cinehub_demo.films', $1, true)`, [demoFilms]);
            await tx.query(demoSql);
            await tx.query('COMMIT');
          } catch (error) {
            await tx.query('ROLLBACK');
            throw error;
          } finally {
            tx.release();
          }
        };
        await runSeed();
        await runSeed();

        const demoCounts = await seedPool.query<{ rooms: string; layouts: string; pinned: string }>(
          `SELECT (SELECT count(*) FROM rooms WHERE name LIKE 'Demo R%')::text AS rooms,
                  (SELECT count(*) FROM room_seat_layouts l JOIN rooms r ON r.id = l.room_id WHERE r.name LIKE 'Demo R%')::text AS layouts,
                  (SELECT count(*) FROM showtimes WHERE layout_id IS NOT NULL)::text AS pinned`,
        );
        assert.equal(demoCounts.rows[0]!.rooms, '2');
        assert.equal(demoCounts.rows[0]!.layouts, '2');
        assert.ok(Number(demoCounts.rows[0]!.pinned) >= 14);

        // The second run adds nothing: every film, showtime and purchase exists once.
        const seeded = await seedPool.query<Record<string, string>>(
          `SELECT (SELECT count(*) FROM movies)::text AS movies,
                  (SELECT count(*) FROM movies WHERE status = 'PENDING')::text AS pending,
                  (SELECT count(*) FROM movies WHERE status = 'REJECTED')::text AS rejected,
                  (SELECT count(*) FROM movies WHERE status = 'DRAFT')::text AS drafts,
                  (SELECT count(*) FROM showtimes)::text AS showtimes,
                  (SELECT count(DISTINCT user_id) FROM bookings)::text AS buyers,
                  (SELECT count(*) FROM bookings WHERE status = 'CANCELLED')::text AS cancelled,
                  (SELECT count(*) FROM refunds)::text AS refunds,
                  (SELECT count(*) FROM payments WHERE status = 'SUCCESS')::text AS payments,
                  (SELECT count(*) FROM bookings)::text AS bookings,
                  (SELECT count(*) FROM tickets t JOIN bookings b ON b.id = t.booking_id
                    WHERE t.status <> b.status)::text AS ticket_mismatch,
                  (SELECT count(*) FROM showtime_seat_inventory i JOIN tickets t
                     ON t.showtime_id = i.showtime_id AND t.seat_id = i.seat_id
                    WHERE t.status = 'VALID' AND i.state <> 'SOLD')::text AS unsold_valid,
                  (SELECT count(DISTINCT s.movie_id) FROM showtimes s JOIN bookings b
                     ON b.showtime_id = s.id AND s.start_time < now())::text AS films_with_past_sales`,
        );
        const c = seeded.rows[0]!;
        assert.deepEqual(
          [c.movies, c.pending, c.rejected, c.drafts, c.showtimes, c.buyers],
          ['12', '2', '1', '1', '30', '6'],
        );
        assert.equal(c.payments, c.bookings);
        assert.equal(c.refunds, c.cancelled);
        assert.ok(Number(c.cancelled) >= 1);
        assert.equal(c.ticket_mismatch, '0');
        assert.equal(c.unsold_valid, '0');
        assert.equal(c.films_with_past_sales, '5');

        // A demo room edited through UC17 stops the seed with a clear message, not P0002.
        await seedPool.query(`UPDATE rooms SET grid_cols = 8 WHERE name = 'Demo R1'`);
        await assert.rejects(runSeed(), /Existing demo room "Demo R1" was changed/);
      } finally {
        await seedPool.query(`DROP SCHEMA IF EXISTS "${seedSchema}" CASCADE`);
        await seedPool.end();
      }
    });
  },
);
