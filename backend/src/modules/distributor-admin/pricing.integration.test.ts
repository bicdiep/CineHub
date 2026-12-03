import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { SeatHoldingService } from '../booking-ticketing/seat-hold.service.js';
import { PgCatalogRepository } from '../movie-catalog/catalog.repository.js';
import { CatalogService } from '../movie-catalog/catalog.service.js';
import { PricingService } from './pricing.service.js';
import { PricingError } from './pricing.types.js';
import { RoomAdminService } from './room-admin.service.js';

const { Pool } = pg;
type PoolInstance = InstanceType<typeof Pool>;

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
const ROOT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

const MIGRATION_FILES = [
  'db/migrations/001_extensions_accounts.sql',
  'db/migrations/002_catalog.sql',
  'db/migrations/003_cinema_scheduling.sql',
  'db/migrations/004_booking.sql',
  'db/migrations/005_ai.sql',
  'db/migrations/006_shared.sql',
  'db/migrations/007_seed_reference_data.sql',
  'db/migrations/008_ai_usage_daily.sql',
  'db/migrations/009_room_layout_revisions.sql',
  'db/migrations/010_movie_submission_fields.sql',
];

function loadMigrationSql(relPath: string): string {
  const raw = readFileSync(join(ROOT_DIR, relPath), 'utf8');
  return raw.replace(/^\s*CREATE\s+EXTENSION\b[^;]*;\s*$/gim, '');
}

describe(
  'SCRUM-136 (UC18): PricingService PostgreSQL Integration, Snapshot Isolation & Audit Tests',
  { skip: !TEST_DB_URL },
  () => {
    let pool: PoolInstance;
    let schemaName = '';
    let pricingService: PricingService;
    let roomAdmin: RoomAdminService;
    let seatHolding: SeatHoldingService;
    let catalogService: CatalogService;

    let adminId = '';
    let customerAId = '';
    let customerBId = '';
    let movieId = '';
    let showtimeId = '';
    let stdSeat1Id = '';
    let stdSeat2Id = '';
    let vipSeatId = '';

    before(async () => {
      schemaName = `test_scrum136_${randomUUID().replace(/-/g, '')}`;
      const bootstrap = new Pool({ connectionString: TEST_DB_URL });
      await bootstrap.query('CREATE EXTENSION IF NOT EXISTS btree_gist');
      await bootstrap.query(`CREATE SCHEMA "${schemaName}"`);
      await bootstrap.end();

      pool = new Pool({
        connectionString: TEST_DB_URL,
        options: `-c search_path="${schemaName}",public`,
      });
      for (const file of MIGRATION_FILES) {
        await pool.query(loadMigrationSql(file));
      }

      const adminRes = await pool.query<{ id: string }>(
        `INSERT INTO users (role, full_name, email, phone, password_hash)
         VALUES ('ADMIN', 'Nguyễn Quản Trị', 'admin.uc18@test.local', '0901000001', 'hash')
         RETURNING id::text AS id`,
      );
      adminId = adminRes.rows[0]!.id;

      const distRes = await pool.query<{ id: string }>(
        `INSERT INTO users (role, full_name, email, phone, password_hash)
         VALUES ('DISTRIBUTOR', 'Galaxy NPH', 'dist.uc18@test.local', '0901000002', 'hash')
         RETURNING id::text AS id`,
      );
      await pool.query(
        `INSERT INTO distributor_profiles (user_id, company_name, representative_name, tax_code, approval_status)
         VALUES ($1, 'Galaxy Studio', 'Đại Diện NPH', '0301234567', 'ACTIVE')`,
        [distRes.rows[0]!.id],
      );

      const custARes = await pool.query<{ id: string }>(
        `INSERT INTO users (role, full_name, email, phone, password_hash)
         VALUES ('CUSTOMER', 'Khách Hàng A', 'custa.uc18@test.local', '0901000003', 'hash')
         RETURNING id::text AS id`,
      );
      customerAId = custARes.rows[0]!.id;

      const custBRes = await pool.query<{ id: string }>(
        `INSERT INTO users (role, full_name, email, phone, password_hash)
         VALUES ('CUSTOMER', 'Khách Hàng B', 'custb.uc18@test.local', '0901000004', 'hash')
         RETURNING id::text AS id`,
      );
      customerBId = custBRes.rows[0]!.id;

      await pool.query(
        `INSERT INTO sessions (jti, user_id, expires_at)
         VALUES ('sess-uc18-a', $1, clock_timestamp() + interval '4 hours'),
                ('sess-uc18-b', $2, clock_timestamp() + interval '4 hours')`,
        [customerAId, customerBId],
      );

      const movRes = await pool.query<{ id: string }>(
        `INSERT INTO movies (distributor_id, title, synopsis, duration_min, release_date, status)
         VALUES ($1, 'Mai 2026', 'Phim tâm lý gia đình.', 120, '2026-01-01', 'APPROVED')
         RETURNING id::text AS id`,
        [distRes.rows[0]!.id],
      );
      movieId = movRes.rows[0]!.id;

      pricingService = new PricingService(pool);
      roomAdmin = new RoomAdminService(pool);
      seatHolding = new SeatHoldingService(pool);
      catalogService = new CatalogService(new PgCatalogRepository(pool));

      const room = await roomAdmin.createRoom(
        { userId: adminId },
        {
          name: 'Phòng UC18 Test',
          screenType: '2D',
          gridRows: 2,
          gridCols: 4,
          seats: [
            { rowLabel: 'A', seatNumber: 1, gridRow: 1, gridCol: 1, seatType: 'STANDARD' },
            { rowLabel: 'A', seatNumber: 2, gridRow: 1, gridCol: 2, seatType: 'STANDARD' },
            { rowLabel: 'B', seatNumber: 1, gridRow: 2, gridCol: 1, seatType: 'VIP' },
            { rowLabel: 'B', seatNumber: 2, gridRow: 2, gridCol: 2, seatType: 'COUPLE' },
          ],
        },
      );

      stdSeat1Id = room.seats.find((s) => s.label === 'A1')!.id;
      stdSeat2Id = room.seats.find((s) => s.label === 'A2')!.id;
      vipSeatId = room.seats.find((s) => s.label === 'B1')!.id;

      const swRes = await pool.query<{ id: string }>(
        `INSERT INTO showtimes (movie_id, room_id, layout_id, start_time, cleaning_minutes, end_time, status, created_by)
         VALUES ($1, $2, $3, clock_timestamp() + interval '1 day', 15, clock_timestamp() + interval '1 day 2 hours 15 minutes', 'SCHEDULED', $4)
         RETURNING id::text AS id`,
        [movieId, room.id, room.layoutId, adminId],
      );
      showtimeId = swRes.rows[0]!.id;

      await pool.query(
        `INSERT INTO showtime_seat_inventory (showtime_id, seat_id, state)
         SELECT $1, id, 'AVAILABLE' FROM seats WHERE layout_id = $2 AND NOT is_blocked`,
        [showtimeId, room.layoutId],
      );
    });

    after(async () => {
      if (pool) {
        await pool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
        await pool.end();
      }
    });

    test('append-only update preserves existing hold snapshot (90000) while new hold & catalog receive 115000, and records audit_log', async () => {
      // 1) Initial seeded price for STANDARD is 90000
      const initialOverview = await pricingService.getPricingOverview();
      const initStd = initialOverview.ticketTypes.find((t) => t.seatType === 'STANDARD')!;
      assert.equal(initStd.price, '90000');
      assert.equal(initStd.updatedByName, 'Hệ thống');

      // 2) Customer A holds A1 at 90000
      const holdARes = await seatHolding.createHold(
        { userId: customerAId, jti: 'sess-uc18-a' },
        { showtimeId, seatIds: [stdSeat1Id], idempotencyKey: randomUUID() },
      );
      assert.equal(holdARes.status, 201);
      const holdA = holdARes.data as {
        holdId: string;
        totalAmount: string;
        items: Array<{ unitPrice: string }>;
      };
      assert.equal(holdA.totalAmount, '90000');
      assert.equal(holdA.items[0]!.unitPrice, '90000');

      // 3) Admin updates STANDARD price to 115000 immediately
      const updatedStd = await pricingService.updateSeatTypePrice({ userId: adminId }, 'STANDARD', {
        price: 115000,
        description: 'Ghế thường tiêu chuẩn mới',
      });
      assert.equal(updatedStd.price, '115000');
      assert.equal(updatedStd.description, 'Ghế thường tiêu chuẩn mới');
      assert.equal(updatedStd.updatedByName, 'Nguyễn Quản Trị');
      assert.match(updatedStd.effectiveFrom!, /\+07:00$/);

      // Verify seat_type_prices kept BOTH rows (append-only, never overwritten)
      const priceRows = await pool.query<{ id: string; price: string }>(
        `SELECT p.id::text AS id, p.price::text AS price
           FROM seat_type_prices p
           JOIN seat_types st ON st.id = p.seat_type_id
          WHERE st.code = 'STANDARD'
          ORDER BY p.effective_from ASC, p.id ASC`,
      );
      assert.equal(priceRows.rows.length, 2);
      assert.equal(priceRows.rows[0]!.price, '90000');
      assert.equal(priceRows.rows[1]!.price, '115000');

      // Verify audit_log written in same transaction
      const auditRes = await pool.query<{
        actor_id: string;
        entity_type: string;
        entity_id: string;
        action: string;
        old_value: { price: string | null };
        new_value: { price: string };
      }>(
        `SELECT actor_id::text AS actor_id, entity_type, entity_id::text AS entity_id, action, old_value, new_value
           FROM audit_log
          WHERE entity_type = 'SEAT_TYPE_PRICE' AND entity_id = $1`,
        [priceRows.rows[1]!.id],
      );
      assert.equal(auditRes.rows.length, 1);
      assert.equal(auditRes.rows[0]!.actor_id, adminId);
      assert.equal(auditRes.rows[0]!.action, 'UPDATE_PRICE');
      assert.equal(auditRes.rows[0]!.old_value.price, '90000');
      assert.equal(auditRes.rows[0]!.new_value.price, '115000');

      // 4) Customer A's existing hold MUST retain 90000!
      const holdAStatus = await seatHolding.getHoldStatus(
        { userId: customerAId, jti: 'sess-uc18-a' },
        holdA.holdId,
      );
      assert.equal(holdAStatus.totalAmount, '90000');
      assert.equal(holdAStatus.items[0]!.unitPrice, '90000');

      // 5) Customer B holds A2 -> receives new price 115000!
      const holdBRes = await seatHolding.createHold(
        { userId: customerBId, jti: 'sess-uc18-b' },
        { showtimeId, seatIds: [stdSeat2Id], idempotencyKey: randomUUID() },
      );
      assert.equal(holdBRes.status, 201);
      const holdB = holdBRes.data as {
        holdId: string;
        totalAmount: string;
        items: Array<{ unitPrice: string }>;
      };
      assert.equal(holdB.totalAmount, '115000');
      assert.equal(holdB.items[0]!.unitPrice, '115000');

      // 6) CatalogService.listShowtimes reflects 115000 for STANDARD!
      const showtimes = await catalogService.listShowtimes(movieId);
      const sw = showtimes.find((s) => s.id === showtimeId)!;
      assert.ok(sw);
      const catStd = sw.prices.find((p) => p.seatType === 'STANDARD')!;
      assert.equal(catStd.price, 115000);
    });

    test('schedules future price without altering current active price, and computes ACTIVE/SCHEDULED/SUPERSEDED history', async () => {
      const futureIso = '2028-01-01T00:00:00+07:00';
      await pricingService.updateSeatTypePrice({ userId: adminId }, 'VIP', {
        price: 155000,
        effectiveFrom: futureIso,
      });

      const overview = await pricingService.getPricingOverview();
      const activeVip = overview.ticketTypes.find((t) => t.seatType === 'VIP')!;
      // Current active VIP price remains 120000 until 2028-01-01
      assert.equal(activeVip.price, '120000');
      assert.equal(overview.upcomingPrices.length, 1);
      assert.equal(overview.upcomingPrices[0]!.seatType, 'VIP');
      assert.equal(overview.upcomingPrices[0]!.price, '155000');
      assert.equal(overview.upcomingPrices[0]!.effectiveFrom, futureIso);

      // Customer B holding VIP right now still gets 120000
      const holdVipRes = await seatHolding.createHold(
        { userId: customerBId, jti: 'sess-uc18-b' },
        { showtimeId, seatIds: [vipSeatId], idempotencyKey: randomUUID() },
      );
      assert.equal(holdVipRes.status, 201);
      assert.equal((holdVipRes.data as { totalAmount: string }).totalAmount, '120000');

      // ICinemaSetupQuery.getSeatTypePrices(futureDate) sees 155000
      const futurePrices = await pricingService.getSeatTypePrices(
        new Date('2028-01-02T00:00:00+07:00'),
      );
      assert.equal(futurePrices.find((p) => p.seatType === 'VIP')!.price, '155000');

      // Price history statuses: STANDARD has ACTIVE (115000) & SUPERSEDED (90000); VIP has SCHEDULED (155000) & ACTIVE (120000)
      const stdHistory = await pricingService.listPriceHistory({
        seatType: 'STANDARD',
        page: 1,
        size: 20,
      });
      assert.equal(stdHistory.totalItems, 2);
      assert.equal(stdHistory.items[0]!.status, 'ACTIVE');
      assert.equal(stdHistory.items[0]!.price, '115000');
      assert.equal(stdHistory.items[1]!.status, 'SUPERSEDED');
      assert.equal(stdHistory.items[1]!.price, '90000');

      const vipHistory = await pricingService.listPriceHistory({
        seatType: 'VIP',
        page: 1,
        size: 20,
      });
      assert.equal(vipHistory.totalItems, 2);
      assert.equal(vipHistory.items[0]!.status, 'SCHEDULED');
      assert.equal(vipHistory.items[0]!.price, '155000');
      assert.equal(vipHistory.items[1]!.status, 'ACTIVE');
      assert.equal(vipHistory.items[1]!.price, '120000');
    });

    test('enforces 409 PRICE_EFFECTIVE_CONFLICT on duplicate (seat_type_id, effective_from) and atomic batch rollback', async () => {
      const futureConflictIso = '2028-01-01T00:00:00+07:00'; // already used for VIP above

      await assert.rejects(
        () =>
          pricingService.updateSeatTypePrice({ userId: adminId }, 'VIP', {
            price: 160000,
            effectiveFrom: futureConflictIso,
          }),
        (err) =>
          err instanceof PricingError &&
          err.status === 409 &&
          err.code === 'PRICE_EFFECTIVE_CONFLICT',
      );

      // Batch update where STANDARD is valid (99000) but VIP collides on 2028-01-01 -> entire tx must rollback!
      await assert.rejects(
        () =>
          pricingService.updatePrices(
            { userId: adminId },
            {
              prices: [
                { seatType: 'STANDARD', price: 99000 },
                { seatType: 'VIP', price: 165000 },
              ],
              effectiveFrom: futureConflictIso,
            },
          ),
        (err) =>
          err instanceof PricingError &&
          err.status === 409 &&
          err.code === 'PRICE_EFFECTIVE_CONFLICT',
      );

      // Confirm STANDARD 99000 was NOT persisted due to atomic rollback
      const overview = await pricingService.getPricingOverview();
      assert.equal(
        overview.upcomingPrices.some((u) => u.price === '99000'),
        false,
      );
    });
  },
);
