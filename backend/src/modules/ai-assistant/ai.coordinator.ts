import type { Pool, PoolClient } from 'pg';
import type { GenerationFailureReason, GenerationKind, GenerationState } from './ai.types.js';

export type CooldownFailureReason = 'PROVIDER_ERROR' | 'TIMED_OUT' | 'INVALID_OUTPUT';

export interface RecentFailureRecord {
  failureReason: CooldownFailureReason;
  finishedAt: Date;
}

export interface CachedSummaryRecord {
  movieId: string;
  contextHash: string;
  summary: string;
  generatedAt: Date;
}

export interface LeaderLease {
  isLeader: true;
  generationId: string;
  generationToken: string;
  deadlineAtMs: number;
  kind: GenerationKind;
  scopeId: string;
  contextHash: string;
}

export interface FollowerLease {
  isLeader: false;
  generationId: string;
  deadlineAtMs: number;
  kind: GenerationKind;
  scopeId: string;
  contextHash: string;
}

export type GenerationLease = LeaderLease | FollowerLease;

export type SharedSummaryWaitResult =
  | { status: 'ACCEPTED'; summary: string }
  | {
      status: 'FAILED';
      reason: 'TIMED_OUT' | 'FAILED' | 'SUPERSEDED' | 'NOT_FOUND';
      failureReason?: GenerationFailureReason | null;
    };

export interface FinalizeSummaryParams {
  generationId: string;
  generationToken: string;
  movieId: string;
  contextHash: string;
  summary: string;
  expectedSynopsis: string;
  expectedTitle?: string;
  expectedDurationMin?: number;
}

export type FinalizeSummaryResult =
  | { accepted: true; saved: true }
  | { accepted: true; saved: false; reason: 'STORAGE_WRITE_ERROR' }
  | {
      accepted: false;
      saved: false;
      reason: 'MOVIE_UNPUBLISHED' | 'LEASE_EXPIRED_OR_SUPERSEDED';
    }
  | {
      accepted: false;
      saved: false;
      reason: 'SOURCE_CHANGED';
      latestSynopsis: string;
    };

interface CachedSummaryRow {
  movie_id: string;
  context_hash: string;
  summary: string;
  generated_at: Date;
}

interface RecentFailureRow {
  failure_reason: CooldownFailureReason;
  finished_at: Date;
}

interface ClaimInsertRow {
  id: string;
  generation_token: string;
  deadline_at: Date;
  db_now: Date;
}

interface RunningLeaseRow {
  id: string;
  deadline_at: Date;
  lease_expires_at: Date;
  db_now: Date;
}

interface GenerationPollRow {
  state: GenerationState;
  failure_reason: GenerationFailureReason | null;
  expired: boolean;
}

interface MovieCheckRow {
  status: string;
  synopsis: string;
  title: string;
  duration_min: number;
}

const POLL_INTERVAL_MS = 200;
const MAX_CLAIM_ATTEMPTS = 5;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  );
}

/**
 * Coordinates single-flight AI generation leases (`ai_generations`) and summary persistence
 * (`ai_summaries`). Never holds a DB transaction or connection open across provider calls.
 */
export class GenerationCoordinator {
  constructor(
    private readonly pool: Pool,
    private readonly defaultRequestTimeoutMs = 10_000,
    private readonly defaultLeaseDurationSec = 30,
  ) {}

  async getCachedSummary(
    movieId: string,
    contextHash: string,
  ): Promise<CachedSummaryRecord | null> {
    const { rows } = await this.pool.query<CachedSummaryRow>(
      `SELECT movie_id::text AS movie_id, context_hash, summary, generated_at
       FROM ai_summaries
       WHERE movie_id = $1 AND context_hash = $2`,
      [movieId, contextHash],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      movieId: row.movie_id,
      contextHash: row.context_hash,
      summary: row.summary,
      generatedAt: row.generated_at,
    };
  }

  /**
   * Checks whether the same `(kind, scopeId, contextHash)` recently failed due to upstream
   * provider failure, timeout, or invalid model output within `cooldownMs`.
   * Explicitly excludes `QUOTA_REJECTED`, `STORAGE_ERROR`, and `MOVIE_UNPUBLISHED` so a single
   * quota-exhausted customer can never poison cooldown for other customers.
   */
  async findRecentFailure(
    kind: GenerationKind,
    scopeId: string,
    contextHash: string,
    cooldownMs: number,
  ): Promise<RecentFailureRecord | null> {
    if (cooldownMs <= 0) {
      return null;
    }
    const { rows } = await this.pool.query<RecentFailureRow>(
      `SELECT failure_reason, finished_at
       FROM ai_generations
       WHERE kind = $1
         AND scope_id = $2
         AND context_hash = $3
         AND state IN ('FAILED', 'TIMED_OUT')
         AND failure_reason IN ('PROVIDER_ERROR', 'TIMED_OUT', 'INVALID_OUTPUT')
         AND finished_at IS NOT NULL
         AND finished_at > clock_timestamp() - ($4::double precision * interval '1 millisecond')
       ORDER BY finished_at DESC, id DESC
       LIMIT 1`,
      [kind, scopeId, contextHash, cooldownMs],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      failureReason: row.failure_reason,
      finishedAt: row.finished_at,
    };
  }

  async claimOrJoin(
    kind: GenerationKind,
    scopeId: string,
    contextHash: string,
    requestTimeoutMs = this.defaultRequestTimeoutMs,
    leaseDurationSec = this.defaultLeaseDurationSec,
  ): Promise<GenerationLease> {
    const timeoutSeconds = Math.max(0.1, requestTimeoutMs / 1000);
    const leaseSeconds = Math.max(leaseDurationSec, timeoutSeconds);

    for (let attempt = 0; attempt < MAX_CLAIM_ATTEMPTS; attempt += 1) {
      await this.pool.query(
        `UPDATE ai_generations
         SET state = CASE WHEN context_hash = $3 THEN 'TIMED_OUT' ELSE 'SUPERSEDED' END,
             failure_reason = CASE WHEN context_hash = $3 THEN 'TIMED_OUT' ELSE NULL END,
             finished_at = clock_timestamp()
         WHERE kind = $1
           AND scope_id = $2
           AND state = 'RUNNING'
           AND (
             context_hash <> $3
             OR deadline_at <= clock_timestamp()
             OR lease_expires_at <= clock_timestamp()
           )`,
        [kind, scopeId, contextHash],
      );

      let insertedRow: ClaimInsertRow | undefined;
      try {
        const insertRes = await this.pool.query<ClaimInsertRow>(
          `WITH ts AS (SELECT clock_timestamp() AS now)
           INSERT INTO ai_generations (
             kind, scope_id, context_hash, started_at, deadline_at, lease_expires_at
           )
           SELECT
             $1,
             $2,
             $3,
             ts.now,
             ts.now + make_interval(secs => $4),
             ts.now + make_interval(secs => $5)
           FROM ts
           ON CONFLICT (kind, scope_id, context_hash) WHERE state = 'RUNNING' DO NOTHING
           RETURNING
             id::text AS id,
             generation_token::text AS generation_token,
             deadline_at,
             clock_timestamp() AS db_now`,
          [kind, scopeId, contextHash, timeoutSeconds, leaseSeconds],
        );
        insertedRow = insertRes.rows[0];
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }

      if (insertedRow) {
        const remainingMs = Math.max(
          0,
          insertedRow.deadline_at.getTime() - insertedRow.db_now.getTime(),
        );
        return {
          isLeader: true,
          generationId: insertedRow.id,
          generationToken: insertedRow.generation_token,
          deadlineAtMs: Date.now() + remainingMs,
          kind,
          scopeId,
          contextHash,
        };
      }

      const existingRes = await this.pool.query<RunningLeaseRow>(
        `SELECT id::text AS id, deadline_at, lease_expires_at, clock_timestamp() AS db_now
         FROM ai_generations
         WHERE kind = $1 AND scope_id = $2 AND context_hash = $3 AND state = 'RUNNING'
         LIMIT 1`,
        [kind, scopeId, contextHash],
      );
      const running = existingRes.rows[0];
      if (running) {
        const notExpired =
          running.deadline_at.getTime() > running.db_now.getTime() &&
          running.lease_expires_at.getTime() > running.db_now.getTime();
        if (notExpired) {
          const remainingMs = Math.max(0, running.deadline_at.getTime() - running.db_now.getTime());
          return {
            isLeader: false,
            generationId: running.id,
            deadlineAtMs: Date.now() + remainingMs,
            kind,
            scopeId,
            contextHash,
          };
        }
      }
    }

    throw new Error('Failed to claim or join AI generation lease');
  }

  private async pollUntilComplete(
    generationId: string,
    deadlineAtMs: number,
  ): Promise<{
    state: GenerationState | 'NOT_FOUND';
    failureReason: GenerationFailureReason | null;
  }> {
    while (true) {
      const { rows } = await this.pool.query<GenerationPollRow>(
        `SELECT state, failure_reason, deadline_at <= clock_timestamp() AS expired
         FROM ai_generations
         WHERE id = $1`,
        [generationId],
      );
      const row = rows[0];
      if (!row) {
        return { state: 'NOT_FOUND', failureReason: null };
      }
      if (row.state !== 'RUNNING') {
        return { state: row.state, failureReason: row.failure_reason };
      }

      const remainingMs = deadlineAtMs - Date.now();
      if (row.expired || remainingMs <= 0) {
        await this.pool
          .query(
            `UPDATE ai_generations
             SET state = 'TIMED_OUT',
                 failure_reason = 'TIMED_OUT',
                 finished_at = clock_timestamp()
             WHERE id = $1 AND state = 'RUNNING' AND deadline_at <= clock_timestamp()`,
            [generationId],
          )
          .catch(() => undefined);
        return { state: 'TIMED_OUT', failureReason: 'TIMED_OUT' };
      }

      await sleep(Math.min(POLL_INTERVAL_MS, Math.max(10, remainingMs)));
    }
  }

  /**
   * Reusable follower wait primitive (used by UC23 suggestions and UC22 summaries).
   * Polls `ai_generations` every 200ms up to the original leader's deadline without extending TTL.
   */
  async awaitCompletion(
    generationId: string,
    deadlineAtMs: number,
  ): Promise<GenerationState | 'NOT_FOUND'> {
    const outcome = await this.pollUntilComplete(generationId, deadlineAtMs);
    return outcome.state;
  }

  /**
   * UC22 summary-specific follower helper: waits for lease completion and reads `ai_summaries`.
   * UC23 should use `awaitCompletion(...)` and read `ai_suggestions` from its own repository.
   */
  async awaitSharedResult(
    generationId: string,
    movieId: string,
    contextHash: string,
    deadlineAtMs: number,
  ): Promise<SharedSummaryWaitResult> {
    const outcome = await this.pollUntilComplete(generationId, deadlineAtMs);
    if (outcome.state === 'ACCEPTED' || outcome.state === 'SUPERSEDED') {
      const cached = await this.getCachedSummary(movieId, contextHash);
      if (cached) {
        return { status: 'ACCEPTED', summary: cached.summary };
      }
      return {
        status: 'FAILED',
        reason: outcome.state === 'SUPERSEDED' ? 'SUPERSEDED' : 'FAILED',
        failureReason: outcome.failureReason,
      };
    }
    if (outcome.state === 'TIMED_OUT' || outcome.state === 'NOT_FOUND') {
      return {
        status: 'FAILED',
        reason: outcome.state,
        failureReason: outcome.failureReason,
      };
    }
    return {
      status: 'FAILED',
      reason: 'FAILED',
      failureReason: outcome.failureReason,
    };
  }

  /**
   * Reusable transactional lease acceptance primitive for both UC22 (`ai_summaries`)
   * and UC23 (`ai_suggestions`). Verifies token ownership, `RUNNING` state, and DB `deadline_at`
   * inside the caller's open `PoolClient` transaction before writing derived AI results.
   */
  async acceptLease(
    client: PoolClient,
    generationId: string,
    generationToken: string,
  ): Promise<boolean> {
    const updateRes = await client.query(
      `UPDATE ai_generations
       SET state = 'ACCEPTED',
           failure_reason = NULL,
           finished_at = clock_timestamp()
       WHERE id = $1
         AND generation_token = $2::uuid
         AND state = 'RUNNING'
         AND deadline_at >= clock_timestamp()`,
      [generationId, generationToken],
    );
    return (updateRes.rowCount ?? 0) === 1;
  }

  async finalizeAndSaveSummary(params: FinalizeSummaryParams): Promise<FinalizeSummaryResult> {
    const client: PoolClient = await this.pool.connect();
    let acceptedBeforeWrite = false;
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout = '3s'");
      await client.query("SET LOCAL statement_timeout = '5s'");

      const movieRes = await client.query<MovieCheckRow>(
        'SELECT status, synopsis, title, duration_min FROM movies WHERE id = $1 FOR SHARE',
        [params.movieId],
      );
      const movie = movieRes.rows[0];
      if (!movie || movie.status !== 'APPROVED') {
        await client.query(
          `UPDATE ai_generations
           SET state = 'FAILED',
               failure_reason = 'MOVIE_UNPUBLISHED',
               finished_at = clock_timestamp()
           WHERE id = $1 AND generation_token = $2::uuid AND state = 'RUNNING'`,
          [params.generationId, params.generationToken],
        );
        await client.query('COMMIT');
        return { accepted: false, saved: false, reason: 'MOVIE_UNPUBLISHED' };
      }

      const sourceChanged =
        movie.synopsis !== params.expectedSynopsis ||
        (params.expectedTitle !== undefined && movie.title !== params.expectedTitle) ||
        (params.expectedDurationMin !== undefined &&
          movie.duration_min !== params.expectedDurationMin);

      if (sourceChanged) {
        await client.query(
          `UPDATE ai_generations
           SET state = 'SUPERSEDED',
               failure_reason = NULL,
               finished_at = clock_timestamp()
           WHERE id = $1 AND generation_token = $2::uuid AND state = 'RUNNING'`,
          [params.generationId, params.generationToken],
        );
        await client.query('COMMIT');
        return {
          accepted: false,
          saved: false,
          reason: 'SOURCE_CHANGED',
          latestSynopsis: movie.synopsis,
        };
      }

      const accepted = await this.acceptLease(client, params.generationId, params.generationToken);
      if (!accepted) {
        await client.query('ROLLBACK');
        await this.pool
          .query(
            `UPDATE ai_generations
             SET state = 'TIMED_OUT',
                 failure_reason = 'TIMED_OUT',
                 finished_at = clock_timestamp()
             WHERE id = $1
               AND generation_token = $2::uuid
               AND state = 'RUNNING'
               AND deadline_at < clock_timestamp()`,
            [params.generationId, params.generationToken],
          )
          .catch(() => undefined);
        return { accepted: false, saved: false, reason: 'LEASE_EXPIRED_OR_SUPERSEDED' };
      }

      acceptedBeforeWrite = true;
      await client.query(
        `INSERT INTO ai_summaries (movie_id, context_hash, summary, generated_at)
         VALUES ($1, $2, $3, clock_timestamp())
         ON CONFLICT (movie_id)
         DO UPDATE SET
           context_hash = EXCLUDED.context_hash,
           summary = EXCLUDED.summary,
           generated_at = clock_timestamp()`,
        [params.movieId, params.contextHash, params.summary],
      );

      await client.query('COMMIT');
      return { accepted: true, saved: true };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (acceptedBeforeWrite) {
        await this.markFailed(
          params.generationId,
          params.generationToken,
          'FAILED',
          'STORAGE_ERROR',
        ).catch(() => undefined);
        return { accepted: true, saved: false, reason: 'STORAGE_WRITE_ERROR' };
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async markFailed(
    generationId: string,
    generationToken: string,
    state: 'FAILED' | 'TIMED_OUT' | 'SUPERSEDED' = 'FAILED',
    failureReason: GenerationFailureReason | null = null,
  ): Promise<void> {
    const resolvedReason: GenerationFailureReason | null =
      state === 'SUPERSEDED'
        ? null
        : state === 'TIMED_OUT'
          ? (failureReason ?? 'TIMED_OUT')
          : (failureReason ?? 'PROVIDER_ERROR');
    await this.pool.query(
      `UPDATE ai_generations
       SET state = $3,
           failure_reason = $4,
           finished_at = clock_timestamp()
       WHERE id = $1 AND generation_token = $2::uuid AND state = 'RUNNING'`,
      [generationId, generationToken, state, resolvedReason],
    );
  }

  /**
   * Retention maintenance helper for pruning historical finished coordination rows.
   * Never touches `RUNNING` leases.
   */
  async pruneFinishedGenerations(olderThanHours = 24): Promise<number> {
    const safeHours = Math.max(1, Math.floor(olderThanHours));
    const res = await this.pool.query(
      `DELETE FROM ai_generations
       WHERE state <> 'RUNNING'
         AND finished_at IS NOT NULL
         AND finished_at < clock_timestamp() - make_interval(hours => $1)`,
      [safeHours],
    );
    return res.rowCount ?? 0;
  }
}
