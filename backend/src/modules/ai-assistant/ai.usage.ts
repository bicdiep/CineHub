import type { Pool, PoolClient } from 'pg';
import { CINEMA_TIME_ZONE } from './ai.types.js';

export type QuotaRejectReason = 'DAILY_LIMIT_REACHED' | 'SYSTEM_LIMIT_REACHED';

export interface DailyUsageSnapshot {
  usageDate: string;
  systemCalls: number;
  customerCalls: number;
}

export type QuotaConsumeResult =
  | {
      allowed: true;
      usageDate: string;
      systemCalls: number;
      customerCalls: number;
    }
  | {
      allowed: false;
      reason: QuotaRejectReason;
      usageDate: string;
      systemCalls: number;
      customerCalls: number;
    };

export interface AIUsageRepository {
  getDailyUsage(customerId: string, now?: Date): Promise<DailyUsageSnapshot>;
  tryConsumeDailyQuota(
    customerId: string,
    maxSystemCallsPerDay: number,
    maxCustomerCallsPerDay: number,
    now?: Date,
  ): Promise<QuotaConsumeResult>;
}

interface UsageQueryRow {
  usage_date: string;
  system_calls: number;
  customer_calls: number;
}

interface CountsQueryRow {
  system_calls: number;
  customer_calls: number;
}

export class PgAIUsageRepository implements AIUsageRepository {
  constructor(private readonly pool: Pool) {}

  async getDailyUsage(customerId: string, now?: Date): Promise<DailyUsageSnapshot> {
    const { rows } = await this.pool.query<UsageQueryRow>(
      `WITH target_day AS (
         SELECT (
           COALESCE($2::timestamptz, clock_timestamp()) AT TIME ZONE '${CINEMA_TIME_ZONE}'
         )::date AS usage_date
       )
       SELECT
         to_char(td.usage_date, 'YYYY-MM-DD') AS usage_date,
         COALESCE(SUM(u.call_count), 0)::int AS system_calls,
         COALESCE(SUM(u.call_count) FILTER (WHERE u.user_id = $1), 0)::int AS customer_calls
       FROM target_day td
       LEFT JOIN ai_usage_daily u ON u.usage_date = td.usage_date
       GROUP BY td.usage_date`,
      [customerId, now ?? null],
    );
    const row = rows[0];
    return {
      usageDate: row?.usage_date ?? '',
      systemCalls: row?.system_calls ?? 0,
      customerCalls: row?.customer_calls ?? 0,
    };
  }

  async tryConsumeDailyQuota(
    customerId: string,
    maxSystemCallsPerDay: number,
    maxCustomerCallsPerDay: number,
    now?: Date,
  ): Promise<QuotaConsumeResult> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout = '3s'");
      await client.query("SET LOCAL statement_timeout = '5s'");

      const dayResult = await client.query<{ usage_date: string }>(
        `SELECT to_char(
           (COALESCE($1::timestamptz, clock_timestamp()) AT TIME ZONE '${CINEMA_TIME_ZONE}')::date,
           'YYYY-MM-DD'
         ) AS usage_date`,
        [now ?? null],
      );
      const usageDate = dayResult.rows[0]!.usage_date;

      // Serialize daily quota checks across concurrent workers for the same cinema date.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('ai_usage_daily:' || $1))", [
        usageDate,
      ]);

      const countsResult = await client.query<CountsQueryRow>(
        `SELECT
           COALESCE(SUM(call_count), 0)::int AS system_calls,
           COALESCE(SUM(call_count) FILTER (WHERE user_id = $2), 0)::int AS customer_calls
         FROM ai_usage_daily
         WHERE usage_date = $1::date`,
        [usageDate, customerId],
      );
      const systemCalls = countsResult.rows[0]?.system_calls ?? 0;
      const customerCalls = countsResult.rows[0]?.customer_calls ?? 0;

      if (systemCalls >= maxSystemCallsPerDay) {
        await client.query('COMMIT');
        return {
          allowed: false,
          reason: 'SYSTEM_LIMIT_REACHED',
          usageDate,
          systemCalls,
          customerCalls,
        };
      }

      if (customerCalls >= maxCustomerCallsPerDay) {
        await client.query('COMMIT');
        return {
          allowed: false,
          reason: 'DAILY_LIMIT_REACHED',
          usageDate,
          systemCalls,
          customerCalls,
        };
      }

      const upsertResult = await client.query<{ call_count: number }>(
        `INSERT INTO ai_usage_daily (usage_date, user_id, call_count, updated_at)
         VALUES ($1::date, $2, 1, clock_timestamp())
         ON CONFLICT (usage_date, user_id)
         DO UPDATE SET
           call_count = ai_usage_daily.call_count + 1,
           updated_at = clock_timestamp()
         RETURNING call_count`,
        [usageDate, customerId],
      );

      await client.query('COMMIT');
      return {
        allowed: true,
        usageDate,
        systemCalls: systemCalls + 1,
        customerCalls: upsertResult.rows[0]!.call_count,
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}

export interface AIUsagePolicyOptions {
  maxSystemCallsPerDay?: number;
  maxCustomerCallsPerDay?: number;
}

/**
 * Vision NFR7 & UCS v1.2 dual quota policy for both UC22 and UC23 cache misses.
 * Reading already-cached results never consumes quota (`cacheHitConsumesQuota = false`).
 */
export class AIUsagePolicy {
  readonly maxSystemCallsPerDay: number;
  readonly maxCustomerCallsPerDay: number;
  readonly cacheHitConsumesQuota = false;

  constructor(
    private readonly repository: AIUsageRepository,
    options: AIUsagePolicyOptions = {},
  ) {
    this.maxSystemCallsPerDay = options.maxSystemCallsPerDay ?? 1000;
    this.maxCustomerCallsPerDay = options.maxCustomerCallsPerDay ?? 5;
  }

  async getUsageSnapshot(customerId: string, now?: Date): Promise<DailyUsageSnapshot> {
    return this.repository.getDailyUsage(customerId, now);
  }

  async canInvokeProvider(customerId: string, now?: Date): Promise<boolean> {
    const usage = await this.repository.getDailyUsage(customerId, now);
    return (
      usage.systemCalls < this.maxSystemCallsPerDay &&
      usage.customerCalls < this.maxCustomerCallsPerDay
    );
  }

  async tryConsumeQuota(customerId: string, now?: Date): Promise<QuotaConsumeResult> {
    return this.repository.tryConsumeDailyQuota(
      customerId,
      this.maxSystemCallsPerDay,
      this.maxCustomerCallsPerDay,
      now,
    );
  }

  async recordProviderCall(customerId: string, now?: Date): Promise<void> {
    const result = await this.tryConsumeQuota(customerId, now);
    if (!result.allowed) {
      throw new Error(`AI quota exceeded: ${result.reason}`);
    }
  }
}
