import type { Pool, PoolClient } from 'pg';
import {
  DEFAULT_SYSTEM_EDITOR_NAME,
  formatVietnamIso,
  PricingError,
  SEAT_TYPE_CODES,
} from './pricing.types.js';
import type {
  Page,
  PriceEntryStatus,
  PriceHistoryEntry,
  PriceHistoryFilter,
  PricingOverview,
  ScheduledPriceEntry,
  SeatTypeCode,
  SeatTypePriceInfo,
  TicketPriceItem,
} from './pricing.types.js';

export type DbHandle = Pool | PoolClient;

export interface LockedSeatTypeRow {
  id: string;
  code: SeatTypeCode;
  name: string;
  description: string | null;
}

export interface StoredPriceRow {
  id: string;
  seat_type_id: string;
  price: string;
  effective_from: Date;
  created_at: Date;
}

export interface IPricingRepository {
  now(db: DbHandle): Promise<Date>;
  guardAdminActor(tx: PoolClient, userId: string): Promise<void>;
  lockAllSeatTypes(tx: PoolClient): Promise<Map<SeatTypeCode, LockedSeatTypeRow>>;
  lockSeatTypeByCode(tx: PoolClient, code: SeatTypeCode): Promise<LockedSeatTypeRow | null>;
  getCurrentActivePrice(
    tx: PoolClient,
    seatTypeId: string,
    asOf: Date,
  ): Promise<StoredPriceRow | null>;
  updateSeatTypeDescription(
    tx: PoolClient,
    seatTypeId: string,
    description: string | null,
  ): Promise<void>;
  insertSeatTypePrice(
    tx: PoolClient,
    params: {
      seatTypeId: string;
      price: number;
      effectiveFrom: Date | null;
      createdBy: string;
    },
  ): Promise<StoredPriceRow>;
  insertPriceAuditLog(
    tx: PoolClient,
    entry: {
      actorId: string;
      entityId: string;
      oldValue: Record<string, unknown>;
      newValue: Record<string, unknown>;
    },
  ): Promise<void>;
  getPricingOverview(db: DbHandle): Promise<PricingOverview>;
  listPriceHistory(db: DbHandle, filter: PriceHistoryFilter): Promise<Page<PriceHistoryEntry>>;
  listSeatTypePrices(db: DbHandle, asOf: Date): Promise<SeatTypePriceInfo[]>;
}

export class PgPricingRepository implements IPricingRepository {
  async now(db: DbHandle): Promise<Date> {
    const { rows } = await db.query<{ now: Date }>(
      "SELECT date_trunc('milliseconds', clock_timestamp()) AS now",
    );
    return rows[0]!.now;
  }

  async guardAdminActor(tx: PoolClient, userId: string): Promise<void> {
    const { rows } = await tx.query<{ role: string; status: string }>(
      'SELECT role, status FROM users WHERE id = $1 FOR SHARE',
      [userId],
    );
    const actor = rows[0];
    if (!actor || actor.status !== 'ACTIVE') {
      throw new PricingError(401, 'SESSION_INVALID', 'Phiên đăng nhập không còn hợp lệ.');
    }
    if (actor.role !== 'ADMIN') {
      throw new PricingError(403, 'FORBIDDEN', 'Chỉ Quản trị viên mới có quyền cấu hình giá vé.');
    }
  }

  async lockAllSeatTypes(tx: PoolClient): Promise<Map<SeatTypeCode, LockedSeatTypeRow>> {
    const { rows } = await tx.query<LockedSeatTypeRow>(
      `SELECT id::text AS id, code, name, description
         FROM seat_types
        ORDER BY id ASC
        FOR UPDATE`,
    );
    const map = new Map<SeatTypeCode, LockedSeatTypeRow>();
    for (const row of rows) {
      map.set(row.code, row);
    }
    for (const required of SEAT_TYPE_CODES) {
      if (!map.has(required)) {
        throw new PricingError(
          500,
          'SEAT_TYPES_UNINITIALIZED',
          `Danh mục loại ghế/loại vé chưa được khởi tạo (${required}).`,
        );
      }
    }
    return map;
  }

  async lockSeatTypeByCode(tx: PoolClient, code: SeatTypeCode): Promise<LockedSeatTypeRow | null> {
    const { rows } = await tx.query<LockedSeatTypeRow>(
      `SELECT id::text AS id, code, name, description
         FROM seat_types
        WHERE code = $1
        FOR UPDATE`,
      [code],
    );
    return rows[0] ?? null;
  }

  async getCurrentActivePrice(
    tx: PoolClient,
    seatTypeId: string,
    asOf: Date,
  ): Promise<StoredPriceRow | null> {
    const { rows } = await tx.query<StoredPriceRow>(
      `SELECT id::text AS id,
              seat_type_id::text AS seat_type_id,
              price::text AS price,
              effective_from,
              created_at
         FROM seat_type_prices
        WHERE seat_type_id = $1 AND effective_from <= $2
        ORDER BY effective_from DESC, id DESC
        LIMIT 1`,
      [seatTypeId, asOf],
    );
    return rows[0] ?? null;
  }

  async updateSeatTypeDescription(
    tx: PoolClient,
    seatTypeId: string,
    description: string | null,
  ): Promise<void> {
    await tx.query('UPDATE seat_types SET description = $2 WHERE id = $1', [
      seatTypeId,
      description,
    ]);
  }

  /**
   * Append-only insert into `seat_type_prices` (UC18 Special Requirement).
   * Existing rows are never updated or deleted so held/sold price snapshots remain intact.
   */
  async insertSeatTypePrice(
    tx: PoolClient,
    params: {
      seatTypeId: string;
      price: number;
      effectiveFrom: Date | null;
      createdBy: string;
    },
  ): Promise<StoredPriceRow> {
    const { rows } = await tx.query<StoredPriceRow>(
      `INSERT INTO seat_type_prices (seat_type_id, price, effective_from, created_by)
       VALUES ($1, $2, COALESCE($3::timestamptz, date_trunc('milliseconds', clock_timestamp())), $4)
       RETURNING id::text AS id,
                 seat_type_id::text AS seat_type_id,
                 price::text AS price,
                 effective_from,
                 created_at`,
      [params.seatTypeId, params.price, params.effectiveFrom, params.createdBy],
    );
    return rows[0]!;
  }

  async insertPriceAuditLog(
    tx: PoolClient,
    entry: {
      actorId: string;
      entityId: string;
      oldValue: Record<string, unknown>;
      newValue: Record<string, unknown>;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO audit_log (actor_id, entity_type, entity_id, action, old_value, new_value)
       VALUES ($1, 'SEAT_TYPE_PRICE', $2, 'UPDATE_PRICE', $3, $4)`,
      [
        entry.actorId,
        entry.entityId,
        JSON.stringify(entry.oldValue),
        JSON.stringify(entry.newValue),
      ],
    );
  }

  async getPricingOverview(db: DbHandle): Promise<PricingOverview> {
    const asOf = await this.now(db);

    const ticketRes = await db.query<{
      seat_type_id: string;
      code: SeatTypeCode;
      name: string;
      description: string | null;
      price: string | null;
      effective_from: Date | null;
      created_at: Date | null;
      updated_by_name: string | null;
    }>(
      `SELECT st.id::text AS seat_type_id,
              st.code,
              st.name,
              st.description,
              ap.price::text AS price,
              ap.effective_from,
              ap.created_at,
              u.full_name AS updated_by_name
         FROM seat_types st
         LEFT JOIN LATERAL (
           SELECT p.id, p.price, p.effective_from, p.created_at, p.created_by
             FROM seat_type_prices p
            WHERE p.seat_type_id = st.id AND p.effective_from <= $1
            ORDER BY p.effective_from DESC, p.id DESC
            LIMIT 1
         ) ap ON TRUE
         LEFT JOIN users u ON u.id = ap.created_by
        ORDER BY CASE st.code WHEN 'STANDARD' THEN 1 WHEN 'VIP' THEN 2 ELSE 3 END`,
      [asOf],
    );

    const upcomingRes = await db.query<{
      id: string;
      seat_type_id: string;
      code: SeatTypeCode;
      name: string;
      price: string;
      effective_from: Date;
      created_at: Date;
      created_by_name: string;
    }>(
      `SELECT p.id::text AS id,
              st.id::text AS seat_type_id,
              st.code,
              st.name,
              p.price::text AS price,
              p.effective_from,
              p.created_at,
              COALESCE(u.full_name, $2) AS created_by_name
         FROM seat_type_prices p
         JOIN seat_types st ON st.id = p.seat_type_id
         LEFT JOIN users u ON u.id = p.created_by
        WHERE p.effective_from > $1
        ORDER BY p.effective_from ASC, p.id ASC`,
      [asOf, DEFAULT_SYSTEM_EDITOR_NAME],
    );

    const ticketTypes: TicketPriceItem[] = ticketRes.rows.map((r) => ({
      seatTypeId: r.seat_type_id,
      seatType: r.code,
      name: r.name,
      description: r.description,
      price: r.price,
      effectiveFrom: r.effective_from ? formatVietnamIso(r.effective_from) : null,
      updatedAt: r.created_at ? formatVietnamIso(r.created_at) : null,
      updatedByName: r.price !== null ? (r.updated_by_name ?? DEFAULT_SYSTEM_EDITOR_NAME) : null,
    }));

    const upcomingPrices: ScheduledPriceEntry[] = upcomingRes.rows.map((r) => ({
      id: r.id,
      seatTypeId: r.seat_type_id,
      seatType: r.code,
      name: r.name,
      price: r.price,
      effectiveFrom: formatVietnamIso(r.effective_from),
      createdAt: formatVietnamIso(r.created_at),
      createdByName: r.created_by_name,
    }));

    return {
      serverTime: formatVietnamIso(asOf),
      ticketTypes,
      upcomingPrices,
    };
  }

  async listPriceHistory(
    db: DbHandle,
    filter: PriceHistoryFilter,
  ): Promise<Page<PriceHistoryEntry>> {
    const asOf = await this.now(db);
    const offset = (filter.page - 1) * filter.size;

    const listRes = await db.query<{
      id: string;
      seat_type_id: string;
      code: SeatTypeCode;
      name: string;
      price: string;
      effective_from: Date;
      created_at: Date;
      created_by_name: string;
      status: PriceEntryStatus;
    }>(
      `WITH active_ids AS (
         SELECT DISTINCT ON (seat_type_id) id
           FROM seat_type_prices
          WHERE effective_from <= $1
          ORDER BY seat_type_id, effective_from DESC, id DESC
       )
       SELECT p.id::text AS id,
              st.id::text AS seat_type_id,
              st.code,
              st.name,
              p.price::text AS price,
              p.effective_from,
              p.created_at,
              COALESCE(u.full_name, $2) AS created_by_name,
              CASE
                WHEN p.effective_from > $1 THEN 'SCHEDULED'
                WHEN a.id IS NOT NULL THEN 'ACTIVE'
                ELSE 'SUPERSEDED'
              END AS status
         FROM seat_type_prices p
         JOIN seat_types st ON st.id = p.seat_type_id
         LEFT JOIN users u ON u.id = p.created_by
         LEFT JOIN active_ids a ON a.id = p.id
        WHERE ($3::text IS NULL OR st.code = $3)
        ORDER BY p.effective_from DESC, p.id DESC
        LIMIT $4 OFFSET $5`,
      [asOf, DEFAULT_SYSTEM_EDITOR_NAME, filter.seatType ?? null, filter.size, offset],
    );

    const countRes = await db.query<{ total: string }>(
      `SELECT count(*)::text AS total
         FROM seat_type_prices p
         JOIN seat_types st ON st.id = p.seat_type_id
        WHERE ($1::text IS NULL OR st.code = $1)`,
      [filter.seatType ?? null],
    );

    return {
      items: listRes.rows.map((r) => ({
        id: r.id,
        seatTypeId: r.seat_type_id,
        seatType: r.code,
        name: r.name,
        price: r.price,
        effectiveFrom: formatVietnamIso(r.effective_from),
        createdAt: formatVietnamIso(r.created_at),
        createdByName: r.created_by_name,
        status: r.status,
      })),
      page: filter.page,
      size: filter.size,
      totalItems: Number(countRes.rows[0]?.total ?? 0),
    };
  }

  async listSeatTypePrices(db: DbHandle, asOf: Date): Promise<SeatTypePriceInfo[]> {
    const { rows } = await db.query<{
      id: string;
      code: SeatTypeCode;
      name: string;
      description: string | null;
      price: string | null;
    }>(
      `SELECT st.id::text AS id,
              st.code,
              st.name,
              st.description,
              (SELECT p.price::text
                 FROM seat_type_prices p
                WHERE p.seat_type_id = st.id AND p.effective_from <= $1
                ORDER BY p.effective_from DESC, p.id DESC
                LIMIT 1) AS price
         FROM seat_types st
        ORDER BY CASE st.code WHEN 'STANDARD' THEN 1 WHEN 'VIP' THEN 2 ELSE 3 END`,
      [asOf],
    );
    return rows.map((r) => ({
      seatTypeId: r.id,
      seatType: r.code,
      name: r.name,
      description: r.description,
      price: r.price,
    }));
  }
}
