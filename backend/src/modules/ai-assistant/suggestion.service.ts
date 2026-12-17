import type { Pool, PoolClient } from 'pg';
import type { GenerationLease, RecentFailureRecord } from './ai.coordinator.js';
import { computeProviderTimeoutBudgetMs, sanitizeLogReason } from './ai.service.js';
import {
  AIAssistantError,
  AIProviderError,
  DEFAULT_AI_OUTPUT_POLICY,
  DEFAULT_FAILURE_COOLDOWN_MS,
  aiMovieIdParam,
  type AIOutputPolicy,
  type AIProvider,
  type GenerationFailureReason,
  type GenerationKind,
  type GenerationState,
  type SuggestionLabel,
} from './ai.types.js';
import type { AIUsagePolicy, QuotaConsumeResult } from './ai.usage.js';
import {
  SUGGESTION_MAX_OUTPUT_TOKENS,
  buildSuggestionPrompt,
  computeSuggestionInputHash,
} from './suggestion.prompts.js';
import type { SuggestionRepository } from './suggestion.repository.js';
import type {
  CandidateMovie,
  SuggestedMovie,
  SuggestionFallbackReason,
  SuggestionItem,
  SuggestionsView,
  UserSignals,
  ValidSuggestion,
} from './suggestion.types.js';
import { validateSuggestions } from './suggestion.validator.js';

/** How many movies a general list (Popular / Explore) shows. */
export const FALLBACK_LIST_SIZE = 5;

/** The part of `GenerationCoordinator` that UC23 uses (ai-assistant-integration.md, 2.3). */
export interface SuggestionCoordinator {
  findRecentFailure(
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
  awaitCompletion(
    generationId: string,
    deadlineAtMs: number,
  ): Promise<GenerationState | 'NOT_FOUND'>;
  acceptLease(client: PoolClient, generationId: string, generationToken: string): Promise<boolean>;
  markFailed(
    generationId: string,
    generationToken: string,
    state?: 'FAILED' | 'TIMED_OUT' | 'SUPERSEDED',
    failureReason?: GenerationFailureReason | null,
  ): Promise<void>;
}

export interface AISuggestionServiceDeps {
  pool: Pool;
  repository: SuggestionRepository;
  coordinator: SuggestionCoordinator;
  usagePolicy: Pick<
    AIUsagePolicy,
    'getUsageSnapshot' | 'tryConsumeQuota' | 'maxSystemCallsPerDay' | 'maxCustomerCallsPerDay'
  >;
  provider: AIProvider;
  outputPolicy?: AIOutputPolicy;
  logger?: Pick<Console, 'warn' | 'error'>;
}

const TITLES: Record<SuggestionLabel, string> = {
  AI: 'Gợi ý dành cho bạn',
  POPULAR: 'Phim phổ biến',
  EXPLORE: 'Khám phá phim',
};

const MESSAGES: Record<SuggestionFallbackReason, string> = {
  INSUFFICIENT_DATA:
    'Chưa đủ thông tin để cá nhân hóa gợi ý. Hãy chọn thể loại yêu thích trong hồ sơ hoặc đặt vé để nhận gợi ý riêng.',
  AI_UNAVAILABLE: 'Dịch vụ gợi ý AI tạm thời không khả dụng. Đang hiển thị danh sách chung.',
  AI_TIMEOUT: 'Dịch vụ AI phản hồi quá thời gian quy định. Đang hiển thị danh sách chung.',
  INVALID_OUTPUT: 'Kết quả AI chưa đạt tiêu chuẩn. Đang hiển thị danh sách chung.',
  DAILY_LIMIT_REACHED: 'Bạn đã dùng hết lượt gợi ý AI trong ngày. Đang hiển thị danh sách chung.',
  SYSTEM_LIMIT_REACHED: 'Hệ thống AI đã đạt giới hạn trong ngày. Đang hiển thị danh sách chung.',
  INPUTS_CHANGED: 'Thông tin của bạn vừa thay đổi. Đang hiển thị danh sách chung.',
  CATALOGUE_EMPTY: 'Hiện chưa có phim để gợi ý. Vui lòng quay lại sau.',
  INSUFFICIENT_CATALOGUE:
    'Danh mục phim hiện chưa đủ để tạo gợi ý cá nhân hóa. Đang hiển thị danh sách chung.',
  STORAGE_ERROR: 'Không thể truy xuất dữ liệu gợi ý lúc này. Đang hiển thị danh sách chung.',
};

const COOLDOWN_REASONS: Record<RecentFailureRecord['failureReason'], SuggestionFallbackReason> = {
  TIMED_OUT: 'AI_TIMEOUT',
  INVALID_OUTPUT: 'INVALID_OUTPUT',
  PROVIDER_ERROR: 'AI_UNAVAILABLE',
};

/** Everything UC23 reads before deciding whether the AI is needed. */
interface Inputs {
  userId: string;
  signals: UserSignals;
  candidates: CandidateMovie[];
  hash: string;
}

/**
 * UC23 View AI Personalized Suggestions ("Suggested for You").
 *
 * The endpoint never fails because of the AI or the storage: every problem ends in a general list
 * that is clearly labelled Popular or Explore (never "personalized"), so browsing stays usable.
 * Stored lists are reused without calling the AI and without using quota, also when the limits are
 * reached or the AI is down (A2, A7).
 */
export class AISuggestionService {
  private readonly pool: Pool;
  private readonly repo: SuggestionRepository;
  private readonly coordinator: SuggestionCoordinator;
  private readonly usagePolicy: AISuggestionServiceDeps['usagePolicy'];
  private readonly provider: AIProvider;
  private readonly outputPolicy: AIOutputPolicy;
  private readonly logger: Pick<Console, 'warn' | 'error'>;

  constructor(deps: AISuggestionServiceDeps) {
    this.pool = deps.pool;
    this.repo = deps.repository;
    this.coordinator = deps.coordinator;
    this.usagePolicy = deps.usagePolicy;
    this.provider = deps.provider;
    this.outputPolicy = deps.outputPolicy ?? DEFAULT_AI_OUTPUT_POLICY;
    this.logger = deps.logger ?? console;
  }

  async getSuggestions(customerId: string): Promise<SuggestionsView> {
    const parsedId = aiMovieIdParam.safeParse(customerId);
    if (!parsedId.success) {
      throw new AIAssistantError(400, 'VALIDATION_ERROR', 'Invalid customer identifier');
    }
    const userId = parsedId.data;

    // Step 2 (A1): preferred genres and history signals.
    let signals: UserSignals;
    try {
      signals = await this.repo.getSignals(this.pool, userId);
    } catch (error) {
      this.logger.warn('UC23 A1: failed to read preferences and history', error);
      return this.fallbackList('STORAGE_ERROR');
    }
    if (signals.preferredGenres.length === 0 && signals.historyGenres.length === 0) {
      // Never send an empty profile to the AI.
      return this.fallbackList('INSUFFICIENT_DATA');
    }

    // Step 3 (A4, A6): published movies and the stored list.
    let candidates: CandidateMovie[];
    try {
      candidates = await this.repo.listCandidates(this.pool, signals);
    } catch (error) {
      this.logger.warn('UC23 A6: failed to read the catalogue', error);
      return this.fallbackList('STORAGE_ERROR');
    }
    if (candidates.length === 0) return this.emptyView('CATALOGUE_EMPTY');
    // A list needs at least `minSuggestions` different movies. With fewer candidates the answer
    // could never be accepted, so the AI is not asked: no lease, no quota, no cooldown.
    if (candidates.length < this.outputPolicy.minSuggestions) {
      return this.fallbackList('INSUFFICIENT_CATALOGUE');
    }

    const inputs: Inputs = { userId, signals, candidates, hash: this.hashOf(signals, candidates) };

    try {
      const stored = await this.repo.findStoredList(this.pool, userId, inputs.hash);
      if (stored && stored.items.length >= this.outputPolicy.minSuggestions) {
        return this.aiView(stored);
      }
      // A5: the inputs changed since the stored list was made. Do not regenerate right away.
      if (await this.repo.discardOutdatedList(this.pool, userId, inputs.hash)) {
        return this.fallbackList('INPUTS_CHANGED');
      }
    } catch (error) {
      this.logger.warn('UC23 A6: failed to read the stored suggestion list', error);
      return this.fallbackList('STORAGE_ERROR'); // no AI call because of a read failure
    }

    // Step 4: gates that never touch the AI (A2, A7).
    if (!this.provider.isConfigured()) return this.fallbackList('AI_UNAVAILABLE');

    try {
      const usage = await this.usagePolicy.getUsageSnapshot(userId);
      if (usage.systemCalls >= this.usagePolicy.maxSystemCallsPerDay) {
        return this.fallbackList('SYSTEM_LIMIT_REACHED');
      }
      if (usage.customerCalls >= this.usagePolicy.maxCustomerCallsPerDay) {
        return this.fallbackList('DAILY_LIMIT_REACHED');
      }
    } catch (error) {
      this.logger.warn('UC23 A6: failed to read the AI daily usage', error);
      return this.fallbackList('STORAGE_ERROR');
    }

    // The same failing input is not sent again during the cooldown (no quota burn, no AI call).
    const cooldownMs = this.outputPolicy.failureCooldownMs ?? DEFAULT_FAILURE_COOLDOWN_MS;
    if (cooldownMs > 0) {
      try {
        const failure = await this.coordinator.findRecentFailure(
          'SUGGESTIONS',
          userId,
          inputs.hash,
          cooldownMs,
        );
        if (failure) return this.fallbackList(COOLDOWN_REASONS[failure.failureReason]);
      } catch (error) {
        this.logger.warn('UC23 A6: failed to read the AI failure cooldown', error);
        return this.fallbackList('STORAGE_ERROR');
      }
    }

    // Concurrent requests of the same customer and inputs share one generation and one deadline.
    let lease: GenerationLease;
    try {
      lease = await this.coordinator.claimOrJoin(
        'SUGGESTIONS',
        userId,
        inputs.hash,
        this.outputPolicy.responseTimeoutMs,
        this.outputPolicy.leaseDurationSec,
      );
    } catch (error) {
      this.logger.warn('UC23 A6: failed to claim the generation lease', error);
      return this.fallbackList('STORAGE_ERROR');
    }
    return lease.isLeader ? this.handleLeader(lease, inputs) : this.handleFollower(lease, inputs);
  }

  // ------------------------------------------------------------------ follower

  private async handleFollower(
    lease: Extract<GenerationLease, { isLeader: false }>,
    inputs: Inputs,
  ): Promise<SuggestionsView> {
    let state: GenerationState | 'NOT_FOUND';
    try {
      state = await this.coordinator.awaitCompletion(lease.generationId, lease.deadlineAtMs);
    } catch (error) {
      this.logger.warn('UC23 A6: failed while waiting for a shared generation', error);
      return this.fallbackList('STORAGE_ERROR');
    }
    if (state === 'ACCEPTED' || state === 'SUPERSEDED') {
      try {
        const stored = await this.repo.findStoredList(this.pool, inputs.userId, inputs.hash);
        if (stored && stored.items.length >= this.outputPolicy.minSuggestions) {
          return this.aiView(stored);
        }
      } catch (error) {
        this.logger.warn('UC23 A6: failed to read the shared suggestion list', error);
        return this.fallbackList('STORAGE_ERROR');
      }
      return this.fallbackList(state === 'SUPERSEDED' ? 'INPUTS_CHANGED' : 'AI_UNAVAILABLE');
    }
    return this.fallbackList(state === 'TIMED_OUT' ? 'AI_TIMEOUT' : 'AI_UNAVAILABLE');
  }

  // ------------------------------------------------------------------ leader

  private async handleLeader(
    lease: Extract<GenerationLease, { isLeader: true }>,
    inputs: Inputs,
  ): Promise<SuggestionsView> {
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
      // A concurrent leader may have committed just before this one claimed the lease.
      try {
        const justStored = await this.repo.findStoredList(this.pool, inputs.userId, inputs.hash);
        if (justStored && justStored.items.length >= this.outputPolicy.minSuggestions) {
          await closeLease('SUPERSEDED');
          return this.aiView(justStored);
        }
      } catch (error) {
        this.logger.warn('UC23 A6: cache recheck failed before quota consumption', error);
        await closeLease('FAILED', 'STORAGE_ERROR');
        return this.fallbackList('STORAGE_ERROR');
      }

      // An expired lease must not cost a quota unit.
      const remainingMs = lease.deadlineAtMs - Date.now();
      if (remainingMs <= 0) {
        await closeLease('TIMED_OUT', 'TIMED_OUT');
        return this.fallbackList('AI_TIMEOUT');
      }

      // The quota is spent only here, by the leader, right before the outbound AI call.
      let quota: QuotaConsumeResult;
      try {
        quota = await this.usagePolicy.tryConsumeQuota(inputs.userId);
      } catch (error) {
        this.logger.warn('UC23 A6: failed to consume the AI daily quota', error);
        await closeLease('FAILED', 'STORAGE_ERROR');
        return this.fallbackList('STORAGE_ERROR');
      }
      if (!quota.allowed) {
        await closeLease('FAILED', 'QUOTA_REJECTED');
        return this.fallbackList(quota.reason);
      }

      // Step 4: no PoolClient or transaction is open while waiting for the AI.
      const prompt = buildSuggestionPrompt({
        signals: inputs.signals,
        candidates: inputs.candidates,
        minSuggestions: this.outputPolicy.minSuggestions,
        maxSuggestions: this.outputPolicy.maxSuggestions,
      });
      let raw: string;
      try {
        raw = await this.provider.generateText(
          {
            ...prompt,
            maxOutputTokens: SUGGESTION_MAX_OUTPUT_TOKENS,
            responseMimeType: 'application/json',
            temperature: 0.4,
          },
          computeProviderTimeoutBudgetMs(remainingMs, this.outputPolicy.responseTimeoutMs),
        );
      } catch (error) {
        const code = error instanceof AIProviderError ? error.code : 'AI_UNEXPECTED_ERROR';
        this.logger.warn('UC23 A2: AI provider call failed', {
          model: this.provider.modelName,
          code,
          httpStatus: error instanceof AIProviderError ? (error.httpStatus ?? null) : null,
          reason: error instanceof Error ? sanitizeLogReason(error.message) : 'Unknown error',
        });
        if (error instanceof AIProviderError && error.code === 'AI_TIMEOUT') {
          await closeLease('TIMED_OUT', 'TIMED_OUT');
          return this.fallbackList('AI_TIMEOUT');
        }
        await closeLease('FAILED', 'PROVIDER_ERROR');
        return this.fallbackList('AI_UNAVAILABLE');
      }

      // Step 6 (A3): keep the valid suggestions; fewer than the minimum rejects the answer.
      const validation = validateSuggestions(raw, new Set(inputs.candidates.map((m) => m.id)), {
        min: this.outputPolicy.minSuggestions,
        max: this.outputPolicy.maxSuggestions,
      });
      if (!validation.valid) {
        this.logger.warn('UC23 A3: AI suggestions rejected by the output validator', {
          model: this.provider.modelName,
          code: 'INVALID_OUTPUT',
          httpStatus: null,
          reason: validation.reason,
        });
        await closeLease('FAILED', 'INVALID_OUTPUT');
        return this.fallbackList('INVALID_OUTPUT');
      }

      return await this.saveAndView(lease, inputs, validation.items, closeLease, () => {
        leaseClosed = true;
      });
    } finally {
      if (!leaseClosed) await closeLease('FAILED', 'STORAGE_ERROR');
    }
  }

  /**
   * Steps 6-7: inside one short transaction, check that the inputs are still the ones the AI saw
   * (A5), accept the lease (a late answer is ignored, A2) and replace the customer's stored list.
   *
   * Everything up to and including `acceptLease` (connection, BEGIN, timeouts, the A5 check) is
   * "before the answer is accepted": any failure there, or an expired deadline, ends in a general
   * list and the AI answer is dropped. Only a failure to WRITE after the lease was accepted (A6)
   * still shows the accepted list, without claiming it was saved; the AI is not called again.
   */
  private async saveAndView(
    lease: Extract<GenerationLease, { isLeader: true }>,
    inputs: Inputs,
    items: ValidSuggestion[],
    closeLease: (
      state: 'FAILED' | 'TIMED_OUT' | 'SUPERSEDED',
      failureReason?: GenerationFailureReason | null,
    ) => Promise<void>,
    markCommitted: () => void,
  ): Promise<SuggestionsView> {
    const byId = new Map(inputs.candidates.map((m) => [m.id, m]));
    const toStored = (generatedAt: Date, expiresAt: Date | null) => ({
      generatedAt,
      expiresAt,
      items: items.map((item, index) => ({
        rank: index + 1,
        movie: toSuggestedMovie(byId.get(item.movieId)!),
        reason: item.reason,
      })),
    });

    let client: PoolClient | undefined;
    let acceptedBeforeWrite = false;
    try {
      client = await this.pool.connect();
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout = '3s'");
      await client.query("SET LOCAL statement_timeout = '5s'");

      // A5: preferences, history or catalogue changed while the AI was working.
      const signals = await this.repo.getSignals(client, inputs.userId);
      const candidates = await this.repo.listCandidates(client, signals);
      if (this.hashOf(signals, candidates) !== inputs.hash) {
        await client.query('ROLLBACK');
        await closeLease('SUPERSEDED');
        return this.fallbackList('INPUTS_CHANGED');
      }

      const accepted = await this.coordinator.acceptLease(
        client,
        lease.generationId,
        lease.generationToken,
      );
      if (!accepted) {
        // Late answer: ignored. The row is still RUNNING after the rollback, so close it.
        await client.query('ROLLBACK');
        await closeLease('TIMED_OUT', 'TIMED_OUT');
        return this.fallbackList('AI_TIMEOUT');
      }
      acceptedBeforeWrite = true;

      const saved = await this.repo.saveSuggestions(client, {
        userId: inputs.userId,
        inputHash: inputs.hash,
        items,
        ttlHours: this.outputPolicy.suggestionTtlHours,
      });
      if (!saved) {
        await client.query('ROLLBACK');
        await closeLease('SUPERSEDED');
        return this.fallbackList('INPUTS_CHANGED');
      }
      await client.query('COMMIT');
      markCommitted();
      return this.aiView(toStored(saved.generatedAt, saved.expiresAt));
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => undefined);
      if (acceptedBeforeWrite) {
        // A6: the list was accepted but could not be written. Show it, do not say it was saved.
        this.logger.warn('UC23 A6: failed to save the AI suggestions', error);
        await closeLease('FAILED', 'STORAGE_ERROR');
        return this.aiView(toStored(new Date(), null));
      }
      // The answer was never accepted: it is not shown. A deadline that has passed is a timeout.
      this.logger.warn('UC23 A6: failed before the AI answer could be accepted', error);
      const late = Date.now() >= lease.deadlineAtMs;
      await closeLease(late ? 'TIMED_OUT' : 'FAILED', late ? 'TIMED_OUT' : 'STORAGE_ERROR');
      return this.fallbackList(late ? 'AI_TIMEOUT' : 'STORAGE_ERROR');
    } finally {
      client?.release();
    }
  }

  // ------------------------------------------------------------------ views

  private hashOf(signals: UserSignals, candidates: readonly CandidateMovie[]): string {
    return computeSuggestionInputHash({
      signals,
      candidates,
      minSuggestions: this.outputPolicy.minSuggestions,
      maxSuggestions: this.outputPolicy.maxSuggestions,
    });
  }

  private aiView(list: {
    generatedAt: Date;
    expiresAt: Date | null;
    items: { rank: number; movie: SuggestedMovie; reason: string }[];
  }): SuggestionsView {
    return {
      label: 'AI',
      title: TITLES.AI,
      isFallback: false,
      fallbackReason: null,
      message: null,
      generatedAt: list.generatedAt.toISOString(),
      expiresAt: list.expiresAt ? list.expiresAt.toISOString() : null,
      // Ranks are renumbered 1..n so a movie unpublished meanwhile leaves no gap.
      items: list.items.map((item, index): SuggestionItem => ({
        rank: index + 1,
        movie: item.movie,
        reason: item.reason,
      })),
    };
  }

  private generalView(
    label: 'POPULAR' | 'EXPLORE',
    reason: SuggestionFallbackReason,
    movies: SuggestedMovie[],
  ): SuggestionsView {
    return {
      label,
      title: TITLES[label],
      isFallback: true,
      fallbackReason: reason,
      message: MESSAGES[reason],
      generatedAt: null,
      expiresAt: null,
      items: movies.map((movie, index) => ({ rank: index + 1, movie, reason: null })),
    };
  }

  /** No movie to show at all (A4), or not even the general list could be read. */
  private emptyView(reason: 'CATALOGUE_EMPTY' | 'STORAGE_ERROR'): SuggestionsView {
    return this.generalView('EXPLORE', reason, []);
  }

  /**
   * The general list: "Popular Movies" from paid-ticket statistics, or, when there are none or
   * they cannot be read, the catalogue in its normal order as "Explore Movies". It is never
   * labelled as personalized.
   */
  private async fallbackList(reason: SuggestionFallbackReason): Promise<SuggestionsView> {
    try {
      const popular = await this.repo.listPopular(this.pool, FALLBACK_LIST_SIZE);
      if (popular.length > 0) return this.generalView('POPULAR', reason, popular);
    } catch (error) {
      this.logger.warn('UC23 fallback: paid-ticket statistics unavailable', error);
    }
    try {
      const explore = await this.repo.listExplore(this.pool, FALLBACK_LIST_SIZE);
      if (explore.length === 0) return this.emptyView('CATALOGUE_EMPTY');
      return this.generalView('EXPLORE', reason, explore);
    } catch (error) {
      this.logger.warn('UC23 fallback: catalogue unavailable', error);
      return this.emptyView('STORAGE_ERROR');
    }
  }
}

/** `CandidateMovie` without the internal genre ids, as the customer sees it. */
function toSuggestedMovie(movie: CandidateMovie): SuggestedMovie {
  return {
    id: movie.id,
    title: movie.title,
    durationMin: movie.durationMin,
    releaseDate: movie.releaseDate,
    posterUrl: movie.posterUrl,
    genres: movie.genres,
    group: movie.group,
  };
}
