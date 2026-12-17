import type { Pool } from 'pg';
import type {
  CachedSummaryRecord,
  FinalizeSummaryParams,
  FinalizeSummaryResult,
  GenerationLease,
  RecentFailureRecord,
  SharedSummaryWaitResult,
} from './ai.coordinator.js';
import {
  SUMMARY_LANGUAGE,
  SUMMARY_PROMPT_VERSION,
  computeSummaryContextHash,
} from './ai.prompts.js';
import {
  AIAssistantError,
  AIProviderError,
  DEFAULT_AI_OUTPUT_POLICY,
  DEFAULT_FAILURE_COOLDOWN_MS,
  aiMovieIdParam,
  type AIOutputPolicy,
  type AIProvider,
  type FallbackReason,
  type GenerationFailureReason,
  type GenerationKind,
  type MovieSummarySource,
  type SummaryView,
} from './ai.types.js';
import type { AIUsagePolicy, QuotaConsumeResult } from './ai.usage.js';
import { AIOutputValidator } from './ai.validator.js';

export interface AICatalogRepository {
  findMovieForSummary(movieId: string): Promise<MovieSummarySource | null>;
}

export interface AISummaryCoordinator {
  getCachedSummary(movieId: string, contextHash: string): Promise<CachedSummaryRecord | null>;
  findRecentFailure?(
    kind: GenerationKind,
    scopeId: string,
    contextHash: string,
    cooldownMs: number,
  ): Promise<RecentFailureRecord | null>;
  claimOrJoin(
    kind: GenerationKind,
    scopeId: string,
    contextHash: string,
    requestTimeoutMs?: number,
    leaseDurationSec?: number,
  ): Promise<GenerationLease>;
  awaitSharedResult(
    generationId: string,
    movieId: string,
    contextHash: string,
    deadlineAtMs: number,
  ): Promise<SharedSummaryWaitResult>;
  finalizeAndSaveSummary(params: FinalizeSummaryParams): Promise<FinalizeSummaryResult>;
  markFailed(
    generationId: string,
    generationToken: string,
    state?: 'FAILED' | 'TIMED_OUT' | 'SUPERSEDED',
    failureReason?: GenerationFailureReason | null,
  ): Promise<void>;
}

interface MovieSummaryRow {
  id: string;
  title: string;
  synopsis: string;
  duration_min: number;
  genres: string[];
}

const PROVIDER_DEADLINE_SAFETY_MARGIN_MS = 250;
const MAX_COORDINATION_ATTEMPTS = 2;

/**
 * Reserves a ~250ms safety buffer before the DB `deadline_at` so a provider response arriving
 * near the deadline still has time to validate and commit in `acceptLease` after burning quota.
 */
export function computeProviderTimeoutBudgetMs(
  remainingDeadlineMs: number,
  maxResponseTimeoutMs: number,
): number {
  const rawBudgetMs = Math.min(maxResponseTimeoutMs, remainingDeadlineMs);
  if (rawBudgetMs > PROVIDER_DEADLINE_SAFETY_MARGIN_MS * 2) {
    return rawBudgetMs - PROVIDER_DEADLINE_SAFETY_MARGIN_MS;
  }
  return Math.max(25, Math.floor(rawBudgetMs * 0.85));
}

export function sanitizeLogReason(message: string): string {
  return message
    .replace(/\bAIza[0-9A-Za-z_-]{10,}\b/g, '[REDACTED_KEY]')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/\b(api[_-]?key|secret|token|password)\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
    .slice(0, 200);
}

export class PgAICatalogRepository implements AICatalogRepository {
  constructor(private readonly pool: Pool) {}

  async findMovieForSummary(movieId: string): Promise<MovieSummarySource | null> {
    const { rows } = await this.pool.query<MovieSummaryRow>(
      `SELECT
         m.id::text AS id,
         m.title,
         m.synopsis,
         m.duration_min,
         COALESCE(
           (SELECT array_agg(g.name ORDER BY g.name)
              FROM movie_genres mg
              JOIN genres g ON g.id = mg.genre_id
             WHERE mg.movie_id = m.id),
           '{}'
         ) AS genres
       FROM movies m
       WHERE m.id = $1 AND m.status = 'APPROVED'`,
      [movieId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      synopsis: row.synopsis,
      genres: row.genres,
      durationMin: row.duration_min,
    };
  }
}

export interface AISummaryServiceDeps {
  catalogRepo: AICatalogRepository;
  coordinator: AISummaryCoordinator;
  usagePolicy: AIUsagePolicy;
  provider: AIProvider;
  validator?: AIOutputValidator;
  outputPolicy?: AIOutputPolicy;
  logger?: Pick<Console, 'warn' | 'error'>;
}

/**
 * Orchestrates UC22 spoiler-free movie summary retrieval, caching, single-flight coordination,
 * Vision NFR7 daily quota checks, failure cooldown, output validation, and graceful fallback.
 */
export class AISummaryService {
  private readonly catalogRepo: AICatalogRepository;
  private readonly coordinator: AISummaryCoordinator;
  private readonly usagePolicy: AIUsagePolicy;
  private readonly provider: AIProvider;
  private readonly validator: AIOutputValidator;
  private readonly outputPolicy: AIOutputPolicy;
  private readonly logger: Pick<Console, 'warn' | 'error'>;

  constructor(deps: AISummaryServiceDeps) {
    this.catalogRepo = deps.catalogRepo;
    this.coordinator = deps.coordinator;
    this.usagePolicy = deps.usagePolicy;
    this.provider = deps.provider;
    this.validator = deps.validator ?? new AIOutputValidator();
    this.outputPolicy = deps.outputPolicy ?? DEFAULT_AI_OUTPUT_POLICY;
    this.logger = deps.logger ?? console;
  }

  async getMovieSummary(movieId: string, customerId: string): Promise<SummaryView> {
    const parsedMovieId = aiMovieIdParam.safeParse(movieId);
    const parsedCustomerId = aiMovieIdParam.safeParse(customerId);
    if (!parsedMovieId.success || !parsedCustomerId.success) {
      throw new AIAssistantError(400, 'VALIDATION_ERROR', 'Invalid movie or customer identifier');
    }

    const movie = await this.catalogRepo.findMovieForSummary(parsedMovieId.data);
    if (!movie) {
      throw new AIAssistantError(404, 'MOVIE_NOT_FOUND', 'Published movie not found');
    }

    if (!movie.synopsis.trim()) {
      return this.buildFallback(
        movie.id,
        '',
        'MISSING_SYNOPSIS',
        'Phim hiện chưa có mô tả gốc để tạo tóm tắt AI.',
      );
    }

    const contextHash = computeSummaryContextHash({
      synopsis: movie.synopsis,
      title: movie.title,
      genres: movie.genres,
      durationMin: movie.durationMin,
      language: SUMMARY_LANGUAGE,
      maxWords: this.outputPolicy.maxSummaryWords,
      promptVersion: SUMMARY_PROMPT_VERSION,
    });

    try {
      const cached = await this.coordinator.getCachedSummary(movie.id, contextHash);
      if (cached) {
        return this.buildAiView(movie.id, cached.summary);
      }
    } catch (error) {
      this.logger.warn('UC22 A5: failed to read cached AI summary', error);
      return this.buildFallback(
        movie.id,
        movie.synopsis,
        'STORAGE_ERROR',
        'Không thể truy xuất tóm tắt AI đã lưu. Đang hiển thị mô tả gốc của phim.',
      );
    }

    if (!this.provider.isConfigured()) {
      return this.buildFallback(
        movie.id,
        movie.synopsis,
        'AI_UNAVAILABLE',
        'Dịch vụ tóm tắt AI chưa được cấu hình. Đang hiển thị mô tả gốc từ nhà phát hành.',
      );
    }

    // Check daily quota read-only first (UC22 A6) so an exhausted customer deterministically
    // receives DAILY_LIMIT_REACHED / SYSTEM_LIMIT_REACHED (even during a movie cooldown) and
    // never steals a leader lease from another customer who still has daily quota.
    try {
      const usagePreview = await this.usagePolicy.getUsageSnapshot(parsedCustomerId.data);
      if (usagePreview.systemCalls >= this.usagePolicy.maxSystemCallsPerDay) {
        return this.buildFallback(
          movie.id,
          movie.synopsis,
          'SYSTEM_LIMIT_REACHED',
          'Hệ thống AI đã đạt giới hạn lượt gọi trong ngày. Đang hiển thị mô tả gốc.',
        );
      }
      if (usagePreview.customerCalls >= this.usagePolicy.maxCustomerCallsPerDay) {
        return this.buildFallback(
          movie.id,
          movie.synopsis,
          'DAILY_LIMIT_REACHED',
          'Bạn đã sử dụng hết lượt tạo tóm tắt AI trong ngày. Đang hiển thị mô tả gốc.',
        );
      }
    } catch (error) {
      this.logger.warn('UC22 A5: failed to preview AI daily quota', error);
      return this.buildFallback(
        movie.id,
        movie.synopsis,
        'STORAGE_ERROR',
        'Không thể kiểm tra giới hạn AI trong ngày. Đang hiển thị mô tả gốc.',
      );
    }

    // Short-circuit repeated provider/timeout/validator failures within the cooldown window
    // before claiming a lease or deducting daily quota. `QUOTA_REJECTED` rows are ignored so
    // exhausted users never poison the movie for other customers.
    const cooldownMs = this.outputPolicy.failureCooldownMs ?? DEFAULT_FAILURE_COOLDOWN_MS;
    if (cooldownMs > 0 && this.coordinator.findRecentFailure) {
      try {
        const recentFailure = await this.coordinator.findRecentFailure(
          'SUMMARY',
          movie.id,
          contextHash,
          cooldownMs,
        );
        if (recentFailure) {
          return this.buildCooldownFallback(movie.id, movie.synopsis, recentFailure.failureReason);
        }
      } catch (error) {
        this.logger.warn('UC22 A5: failed to query AI generation failure cooldown', error);
        return this.buildFallback(
          movie.id,
          movie.synopsis,
          'STORAGE_ERROR',
          'Không thể kiểm tra trạng thái dịch vụ AI. Đang hiển thị mô tả gốc.',
        );
      }
    }

    for (let attempt = 0; attempt < MAX_COORDINATION_ATTEMPTS; attempt += 1) {
      let lease: GenerationLease;
      try {
        lease = await this.coordinator.claimOrJoin(
          'SUMMARY',
          movie.id,
          contextHash,
          this.outputPolicy.responseTimeoutMs,
          this.outputPolicy.leaseDurationSec,
        );
      } catch (error) {
        this.logger.warn('UC22 A5: failed to claim generation lease', error);
        return this.buildFallback(
          movie.id,
          movie.synopsis,
          'STORAGE_ERROR',
          'Hệ thống tạm thời không thể khởi tạo tóm tắt AI. Đang hiển thị mô tả gốc.',
        );
      }

      if (lease.isLeader) {
        return this.handleLeader(lease, movie, parsedCustomerId.data, contextHash);
      }

      const followerOutcome = await this.handleFollower(
        lease.generationId,
        lease.deadlineAtMs,
        movie,
        contextHash,
        attempt < MAX_COORDINATION_ATTEMPTS - 1,
      );
      if (followerOutcome === 'RETRY_AFTER_LEADER_QUOTA_REJECTED') {
        continue;
      }
      return followerOutcome;
    }

    return this.buildFallback(
      movie.id,
      movie.synopsis,
      'AI_UNAVAILABLE',
      'Dịch vụ AI tạm thời không khả dụng. Đang hiển thị mô tả gốc từ nhà phát hành.',
    );
  }

  private buildCooldownFallback(
    movieId: string,
    synopsis: string,
    failureReason: RecentFailureRecord['failureReason'],
  ): SummaryView {
    if (failureReason === 'TIMED_OUT') {
      return this.buildFallback(
        movieId,
        synopsis,
        'AI_TIMEOUT',
        'Dịch vụ AI phản hồi quá thời gian quy định. Đang hiển thị mô tả gốc từ nhà phát hành.',
      );
    }
    if (failureReason === 'INVALID_OUTPUT') {
      return this.buildFallback(
        movieId,
        synopsis,
        'INVALID_OUTPUT',
        'Kết quả AI tạo chưa đạt tiêu chuẩn an toàn. Đang hiển thị mô tả gốc từ nhà phát hành.',
      );
    }
    return this.buildFallback(
      movieId,
      synopsis,
      'AI_UNAVAILABLE',
      'Dịch vụ AI tạm thời không khả dụng. Đang hiển thị mô tả gốc từ nhà phát hành.',
    );
  }

  private async resolveFallbackView(
    originalMovie: MovieSummarySource,
    reason: FallbackReason,
    message: string,
  ): Promise<SummaryView> {
    let latest: MovieSummarySource | null;
    try {
      latest = await this.catalogRepo.findMovieForSummary(originalMovie.id);
    } catch (error) {
      this.logger.warn('UC22 A5: failed to reload movie for fallback', error);
      return this.buildFallback(
        originalMovie.id,
        originalMovie.synopsis,
        'STORAGE_ERROR',
        'Không thể đọc trạng thái phim mới nhất. Đang hiển thị mô tả gốc.',
      );
    }

    if (!latest) {
      throw new AIAssistantError(404, 'MOVIE_NOT_FOUND', 'Published movie not found');
    }
    if (!latest.synopsis.trim()) {
      return this.buildFallback(
        originalMovie.id,
        '',
        'MISSING_SYNOPSIS',
        'Nội dung phim vừa được cập nhật và hiện chưa có mô tả gốc.',
      );
    }
    if (latest.synopsis !== originalMovie.synopsis) {
      return this.buildFallback(
        originalMovie.id,
        latest.synopsis,
        reason === 'SYSTEM_LIMIT_REACHED' || reason === 'DAILY_LIMIT_REACHED'
          ? reason
          : 'AI_UNAVAILABLE',
        'Nội dung phim vừa được cập nhật. Đang hiển thị mô tả gốc mới nhất.',
      );
    }
    return this.buildFallback(originalMovie.id, latest.synopsis, reason, message);
  }

  private async handleFollower(
    generationId: string,
    deadlineAtMs: number,
    movie: MovieSummarySource,
    contextHash: string,
    allowRetryOnQuotaReject: boolean,
  ): Promise<SummaryView | 'RETRY_AFTER_LEADER_QUOTA_REJECTED'> {
    let waitResult: SharedSummaryWaitResult;
    try {
      waitResult = await this.coordinator.awaitSharedResult(
        generationId,
        movie.id,
        contextHash,
        deadlineAtMs,
      );
    } catch (error) {
      this.logger.warn('UC22 A5: failed while awaiting shared AI summary', error);
      return this.buildFallback(
        movie.id,
        movie.synopsis,
        'STORAGE_ERROR',
        'Không thể đọc kết quả tóm tắt AI. Đang hiển thị mô tả gốc từ nhà phát hành.',
      );
    }

    if (
      allowRetryOnQuotaReject &&
      waitResult.status === 'FAILED' &&
      waitResult.failureReason === 'QUOTA_REJECTED'
    ) {
      return 'RETRY_AFTER_LEADER_QUOTA_REJECTED';
    }

    let latestMovie: MovieSummarySource | null;
    try {
      latestMovie = await this.catalogRepo.findMovieForSummary(movie.id);
    } catch (error) {
      this.logger.warn('UC22 A5: failed to verify published movie after shared wait', error);
      return this.buildFallback(
        movie.id,
        movie.synopsis,
        'STORAGE_ERROR',
        'Không thể xác minh trạng thái phim. Đang hiển thị mô tả gốc từ nhà phát hành.',
      );
    }

    if (!latestMovie) {
      throw new AIAssistantError(404, 'MOVIE_NOT_FOUND', 'Published movie not found');
    }

    if (latestMovie.synopsis !== movie.synopsis) {
      if (!latestMovie.synopsis.trim()) {
        return this.buildFallback(
          movie.id,
          '',
          'MISSING_SYNOPSIS',
          'Nội dung phim vừa được cập nhật và hiện chưa có mô tả gốc.',
        );
      }
      return this.buildFallback(
        movie.id,
        latestMovie.synopsis,
        'AI_UNAVAILABLE',
        'Nội dung phim vừa được cập nhật. Đang hiển thị mô tả gốc mới nhất.',
      );
    }

    if (waitResult.status === 'ACCEPTED') {
      return this.buildAiView(movie.id, waitResult.summary);
    }

    if (waitResult.failureReason === 'INVALID_OUTPUT') {
      return this.buildFallback(
        movie.id,
        latestMovie.synopsis,
        'INVALID_OUTPUT',
        'Kết quả AI tạo chưa đạt tiêu chuẩn an toàn. Đang hiển thị mô tả gốc từ nhà phát hành.',
      );
    }

    const reason: FallbackReason =
      waitResult.reason === 'TIMED_OUT' ? 'AI_TIMEOUT' : 'AI_UNAVAILABLE';
    const message =
      reason === 'AI_TIMEOUT'
        ? 'Dịch vụ AI phản hồi quá thời gian quy định. Đang hiển thị mô tả gốc từ nhà phát hành.'
        : 'Dịch vụ AI tạm thời không khả dụng. Đang hiển thị mô tả gốc từ nhà phát hành.';
    return this.buildFallback(movie.id, latestMovie.synopsis, reason, message);
  }

  private async handleLeader(
    lease: Extract<GenerationLease, { isLeader: true }>,
    movie: MovieSummarySource,
    customerId: string,
    contextHash: string,
  ): Promise<SummaryView> {
    let leaseClosed = false;
    const closeLease = async (
      state: 'FAILED' | 'TIMED_OUT' | 'SUPERSEDED',
      failureReason: GenerationFailureReason | null = null,
    ) => {
      if (leaseClosed) return;
      leaseClosed = true;
      await this.coordinator
        .markFailed(lease.generationId, lease.generationToken, state, failureReason)
        .catch((err: unknown) => this.logger.warn('Failed to update AI generation state', err));
    };

    try {
      // Recheck cache once after claiming leader in case a concurrent leader just committed.
      try {
        const justCached = await this.coordinator.getCachedSummary(movie.id, contextHash);
        if (justCached) {
          await closeLease('SUPERSEDED', null);
          return this.buildAiView(movie.id, justCached.summary);
        }
      } catch (error) {
        this.logger.warn('UC22 A5: cache recheck failed before quota consumption', error);
        await closeLease('FAILED', 'STORAGE_ERROR');
        return this.buildFallback(
          movie.id,
          movie.synopsis,
          'STORAGE_ERROR',
          'Không thể truy xuất bộ nhớ đệm tóm tắt AI. Đang hiển thị mô tả gốc.',
        );
      }

      // An expired lease must not consume a daily quota unit (matching UC23).
      const remainingTimeoutMs = lease.deadlineAtMs - Date.now();
      if (remainingTimeoutMs <= 0) {
        this.logger.warn('UC22 A1: AI generation deadline expired before provider call', {
          movieId: movie.id,
          model: this.provider.modelName,
          code: 'AI_TIMEOUT',
          httpStatus: null,
          reason: 'DEADLINE_EXPIRED_BEFORE_CALL',
        });
        await closeLease('TIMED_OUT', 'TIMED_OUT');
        return this.resolveFallbackView(
          movie,
          'AI_TIMEOUT',
          'Dịch vụ AI phản hồi quá thời gian quy định. Đang hiển thị mô tả gốc từ nhà phát hành.',
        );
      }

      let quotaResult: QuotaConsumeResult;
      try {
        quotaResult = await this.usagePolicy.tryConsumeQuota(customerId);
      } catch (error) {
        this.logger.warn('UC22 A5: failed to verify AI daily quota', error);
        await closeLease('FAILED', 'STORAGE_ERROR');
        return this.buildFallback(
          movie.id,
          movie.synopsis,
          'STORAGE_ERROR',
          'Không thể kiểm tra giới hạn AI trong ngày. Đang hiển thị mô tả gốc.',
        );
      }

      if (!quotaResult.allowed) {
        await closeLease('FAILED', 'QUOTA_REJECTED');
        if (quotaResult.reason === 'SYSTEM_LIMIT_REACHED') {
          return this.resolveFallbackView(
            movie,
            'SYSTEM_LIMIT_REACHED',
            'Hệ thống AI đã đạt giới hạn lượt gọi trong ngày. Đang hiển thị mô tả gốc.',
          );
        }
        return this.resolveFallbackView(
          movie,
          'DAILY_LIMIT_REACHED',
          'Bạn đã sử dụng hết lượt tạo tóm tắt AI trong ngày. Đang hiển thị mô tả gốc.',
        );
      }

      const timeoutBudgetMs = computeProviderTimeoutBudgetMs(
        Math.max(1, lease.deadlineAtMs - Date.now()),
        this.outputPolicy.responseTimeoutMs,
      );

      let rawSummary: string;
      try {
        rawSummary = await this.provider.generateMovieSummary(
          {
            movieId: movie.id,
            title: movie.title,
            synopsis: movie.synopsis,
            genres: movie.genres,
            durationMin: movie.durationMin,
            maxWords: this.outputPolicy.maxSummaryWords,
          },
          timeoutBudgetMs,
        );
      } catch (error) {
        const code = error instanceof AIProviderError ? error.code : 'AI_UNEXPECTED_ERROR';
        const httpStatus = error instanceof AIProviderError ? (error.httpStatus ?? null) : null;
        const reason =
          error instanceof Error ? sanitizeLogReason(error.message) : 'Unknown provider error';

        this.logger.warn('UC22 A1: AI provider call failed', {
          movieId: movie.id,
          model: this.provider.modelName,
          code,
          httpStatus,
          reason,
        });

        if (error instanceof AIProviderError && error.code === 'AI_TIMEOUT') {
          await closeLease('TIMED_OUT', 'TIMED_OUT');
          return this.resolveFallbackView(
            movie,
            'AI_TIMEOUT',
            'Dịch vụ AI phản hồi quá thời gian quy định. Đang hiển thị mô tả gốc.',
          );
        }
        await closeLease('FAILED', 'PROVIDER_ERROR');
        return this.resolveFallbackView(
          movie,
          'AI_UNAVAILABLE',
          'Dịch vụ AI tạm thời không khả dụng. Đang hiển thị mô tả gốc từ nhà phát hành.',
        );
      }

      const validation = this.validator.validateSummary(
        rawSummary,
        movie.title,
        movie.synopsis,
        this.outputPolicy.maxSummaryWords,
      );
      if (!validation.valid) {
        this.logger.warn('UC22 A2: AI summary rejected by output validator', {
          movieId: movie.id,
          model: this.provider.modelName,
          code: 'INVALID_OUTPUT',
          httpStatus: null,
          reason: validation.reason,
        });
        await closeLease('FAILED', 'INVALID_OUTPUT');
        return this.resolveFallbackView(
          movie,
          'INVALID_OUTPUT',
          'Kết quả AI tạo chưa đạt tiêu chuẩn an toàn. Đang hiển thị mô tả gốc từ nhà phát hành.',
        );
      }

      let finalized: FinalizeSummaryResult;
      try {
        finalized = await this.coordinator.finalizeAndSaveSummary({
          generationId: lease.generationId,
          generationToken: lease.generationToken,
          movieId: movie.id,
          contextHash,
          summary: validation.summary,
          expectedSynopsis: movie.synopsis,
          expectedTitle: movie.title,
          expectedDurationMin: movie.durationMin,
        });
        leaseClosed = true;
      } catch (error) {
        this.logger.warn('UC22 A5: unexpected error finalizing AI summary', error);
        await closeLease('FAILED', 'STORAGE_ERROR');
        return this.resolveFallbackView(
          movie,
          'STORAGE_ERROR',
          'Không thể lưu tóm tắt AI vào hệ thống. Đang hiển thị mô tả gốc từ nhà phát hành.',
        );
      }

      if (!finalized.accepted) {
        if (finalized.reason === 'MOVIE_UNPUBLISHED') {
          throw new AIAssistantError(404, 'MOVIE_NOT_FOUND', 'Published movie not found');
        }
        if (finalized.reason === 'SOURCE_CHANGED') {
          if (!finalized.latestSynopsis.trim()) {
            return this.buildFallback(
              movie.id,
              '',
              'MISSING_SYNOPSIS',
              'Nội dung phim vừa được cập nhật và hiện chưa có mô tả gốc.',
            );
          }
          return this.buildFallback(
            movie.id,
            finalized.latestSynopsis,
            'AI_UNAVAILABLE',
            'Nội dung phim vừa thay đổi trong lúc xử lý. Đang hiển thị mô tả gốc mới nhất.',
          );
        }
        return this.resolveFallbackView(
          movie,
          'AI_TIMEOUT',
          'Yêu cầu tóm tắt AI đã quá hạn xử lý. Đang hiển thị mô tả gốc từ nhà phát hành.',
        );
      }

      if (!finalized.saved) {
        this.logger.warn(`UC22 A5: summary for movie ${movie.id} not persisted to cache`);
      }

      return this.buildAiView(movie.id, validation.summary);
    } finally {
      if (!leaseClosed) {
        await closeLease('FAILED', 'STORAGE_ERROR');
      }
    }
  }

  private buildAiView(movieId: string, summary: string): SummaryView {
    return {
      movieId,
      summary,
      label: 'AI',
      isFallback: false,
      fallbackReason: null,
      message: null,
    };
  }

  private buildFallback(
    movieId: string,
    summary: string,
    fallbackReason: FallbackReason,
    message: string,
  ): SummaryView {
    return {
      movieId,
      summary,
      label: 'ORIGINAL_SYNOPSIS',
      isFallback: true,
      fallbackReason,
      message,
    };
  }
}
