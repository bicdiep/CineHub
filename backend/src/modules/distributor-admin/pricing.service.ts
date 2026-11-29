import type { Pool, PoolClient } from 'pg';
import { PricingPolicy } from './pricing.policy.js';
import { PgPricingRepository } from './pricing.repository.js';
import type { IPricingRepository, LockedSeatTypeRow } from './pricing.repository.js';
import { formatVietnamIso, PricingError } from './pricing.types.js';
import type {
  AdminActor,
  Page,
  PriceHistoryEntry,
  PricingOverview,
  SeatTypePriceInfo,
  TicketPriceItem,
} from './pricing.types.js';

export class PricingService {
  constructor(
    private readonly pool: Pool,
    private readonly repo: IPricingRepository = new PgPricingRepository(),
    private readonly policy: PricingPolicy = new PricingPolicy(),
  ) {}

  private async transaction<T>(work: (tx: PoolClient) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      const tx = await this.pool.connect();
      try {
        await tx.query('BEGIN');
        await tx.query("SET LOCAL lock_timeout = '3s'");
        await tx.query("SET LOCAL statement_timeout = '5s'");
        const result = await work(tx);
        await tx.query('COMMIT');
        return result;
      } catch (error) {
        await tx.query('ROLLBACK').catch(() => undefined);
        const pgCode = (error as { code?: string }).code;
        if (attempt < 2 && (pgCode === '40001' || pgCode === '40P01')) continue;
        if (pgCode === '23505') {
          throw new PricingError(
            409,
            'PRICE_EFFECTIVE_CONFLICT',
            'Đã tồn tại cấu hình giá cho loại vé này tại cùng thời điểm áp dụng.',
            ['effectiveFrom'],
          );
        }
        throw error;
      } finally {
        tx.release();
      }
    }
  }

  private async readOnlyTransaction<T>(work: (tx: PoolClient) => Promise<T>): Promise<T> {
    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await tx.query("SET LOCAL statement_timeout = '5s'");
      const result = await work(tx);
      await tx.query('COMMIT');
      return result;
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      tx.release();
    }
  }

  async getPricingOverview(): Promise<PricingOverview> {
    return this.readOnlyTransaction((tx) => this.repo.getPricingOverview(tx));
  }

  async listPriceHistory(rawQuery: unknown = {}): Promise<Page<PriceHistoryEntry>> {
    const filter = this.policy.parseHistoryQuery(rawQuery);
    return this.readOnlyTransaction((tx) => this.repo.listPriceHistory(tx, filter));
  }

  async updateSeatTypePrice(
    actor: AdminActor,
    seatTypeRaw: unknown,
    rawBody: unknown,
  ): Promise<TicketPriceItem> {
    const actorId = this.policy.parseActorId(actor.userId, 'actorId');
    const input = this.policy.validateSingleUpdate(seatTypeRaw, rawBody, new Date());

    await this.transaction(async (tx) => {
      await this.repo.guardAdminActor(tx, actorId);
      const seatTypeRow = await this.repo.lockSeatTypeByCode(tx, input.seatType);
      if (!seatTypeRow) {
        throw new PricingError(
          404,
          'SEAT_TYPE_NOT_FOUND',
          `Không tìm thấy loại vé ${input.seatType} trong hệ thống.`,
          ['seatType'],
        );
      }

      const dbNow = await this.repo.now(tx);
      this.policy.assertEffectiveFromNotPast(input.effectiveFrom, dbNow, 'effectiveFrom');

      await this.persistSinglePriceChange(tx, {
        actorId,
        seatTypeRow,
        price: input.price,
        description: input.description,
        effectiveFrom: input.effectiveFrom,
        dbNow,
      });
    });

    const overview = await this.getPricingOverview();
    const updated = overview.ticketTypes.find((item) => item.seatType === input.seatType);
    if (!updated) {
      throw new PricingError(
        500,
        'SEAT_TYPES_UNINITIALIZED',
        `Danh mục loại vé chưa có ${input.seatType}.`,
      );
    }
    return updated;
  }

  async updatePrices(actor: AdminActor, rawBody: unknown): Promise<PricingOverview> {
    const actorId = this.policy.parseActorId(actor.userId, 'actorId');
    const input = this.policy.validateBatchUpdate(rawBody, new Date());

    await this.transaction(async (tx) => {
      await this.repo.guardAdminActor(tx, actorId);
      const seatTypesMap = await this.repo.lockAllSeatTypes(tx);
      const dbNow = await this.repo.now(tx);

      for (let idx = 0; idx < input.items.length; idx += 1) {
        const item = input.items[idx]!;
        this.policy.assertEffectiveFromNotPast(
          item.effectiveFrom,
          dbNow,
          `prices[${idx}].effectiveFrom`,
        );

        const seatTypeRow = seatTypesMap.get(item.seatType);
        if (!seatTypeRow) {
          throw new PricingError(
            500,
            'SEAT_TYPES_UNINITIALIZED',
            `Danh mục loại vé chưa có ${item.seatType}.`,
          );
        }

        await this.persistSinglePriceChange(tx, {
          actorId,
          seatTypeRow,
          price: item.price,
          description: item.description,
          effectiveFrom: item.effectiveFrom,
          dbNow,
        });
      }
    });

    return this.getPricingOverview();
  }

  /** SAD §4.2 ICinemaSetupQuery.getSeatTypePrices(at?: Date). */
  async getSeatTypePrices(at?: Date): Promise<SeatTypePriceInfo[]> {
    const asOf = at ?? (await this.repo.now(this.pool));
    return this.repo.listSeatTypePrices(this.pool, asOf);
  }

  private async persistSinglePriceChange(
    tx: PoolClient,
    params: {
      actorId: string;
      seatTypeRow: LockedSeatTypeRow;
      price: number;
      description?: string | null;
      effectiveFrom: Date | null;
      dbNow: Date;
    },
  ): Promise<void> {
    const { actorId, seatTypeRow, price, description, effectiveFrom, dbNow } = params;
    const prevActive = await this.repo.getCurrentActivePrice(tx, seatTypeRow.id, dbNow);

    const nextDescription = description === undefined ? seatTypeRow.description : description;
    if (description !== undefined && description !== seatTypeRow.description) {
      await this.repo.updateSeatTypeDescription(tx, seatTypeRow.id, description);
    }

    const inserted = await this.repo.insertSeatTypePrice(tx, {
      seatTypeId: seatTypeRow.id,
      price,
      effectiveFrom,
      createdBy: actorId,
    });

    await this.repo.insertPriceAuditLog(tx, {
      actorId,
      entityId: inserted.id,
      oldValue: {
        seatType: seatTypeRow.code,
        seatTypeId: seatTypeRow.id,
        price: prevActive?.price ?? null,
        effectiveFrom: prevActive ? formatVietnamIso(prevActive.effective_from) : null,
        description: seatTypeRow.description,
      },
      newValue: {
        seatType: seatTypeRow.code,
        seatTypeId: seatTypeRow.id,
        price: inserted.price,
        effectiveFrom: formatVietnamIso(inserted.effective_from),
        description: nextDescription,
      },
    });
  }
}
