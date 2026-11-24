import type { Pool, PoolClient } from 'pg';
import type { DistributorAdminRepository } from './distributor-admin.repository.js';
import {
  DistributorAdminError,
  listDistributorsQuerySchema,
  listMoviesQuerySchema,
  reviewDecisionBodySchema,
} from './distributor-admin.types.js';
import type {
  AdminDistributorItem,
  AdminMovieItem,
  DistributorStatusCounts,
  MovieStatusCounts,
  PaginatedResult,
  ReviewAction,
} from './distributor-admin.types.js';

const MAX_BIGINT = 9223372036854775807n;

function parsePositiveId(raw: unknown, fieldName: string): string {
  if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw)) {
    throw new DistributorAdminError(400, 'VALIDATION_ERROR', `ID ${fieldName} không hợp lệ.`);
  }
  if (raw.length > 19 || BigInt(raw) > MAX_BIGINT) {
    throw new DistributorAdminError(400, 'VALIDATION_ERROR', `ID ${fieldName} không hợp lệ.`);
  }
  return raw;
}

function parseReviewPayload(rawBody: unknown): {
  action: ReviewAction;
  rejectionReason: string | null;
} {
  const parsed = reviewDecisionBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new DistributorAdminError(400, 'VALIDATION_ERROR', 'Dữ liệu xét duyệt không hợp lệ.');
  }
  if (parsed.data.action === 'APPROVE') {
    return { action: 'APPROVE', rejectionReason: null };
  }
  const trimmed = (parsed.data.reason ?? '').trim();
  if (!trimmed) {
    throw new DistributorAdminError(
      400,
      'REJECTION_REASON_MANDATORY',
      'Vui lòng nhập lý do từ chối.',
    );
  }
  return { action: 'REJECT', rejectionReason: trimmed };
}

export class DistributorAdminService {
  constructor(
    private readonly pool: Pool,
    private readonly repository: DistributorAdminRepository,
  ) {}

  private async transaction<T>(work: (tx: PoolClient) => Promise<T>): Promise<T> {
    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN');
      await tx.query("SET LOCAL lock_timeout='3s'");
      await tx.query("SET LOCAL statement_timeout='5s'");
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

  /** UC15: list distributor registration profiles with per-status counts. */
  async listDistributors(
    rawQuery: unknown,
  ): Promise<PaginatedResult<AdminDistributorItem, DistributorStatusCounts>> {
    const parsed = listDistributorsQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      throw new DistributorAdminError(400, 'VALIDATION_ERROR', 'Tham số truy vấn không hợp lệ.');
    }
    const { status, page, limit } = parsed.data;
    const offset = (page - 1) * limit;
    const { items, counts } = await this.repository.listDistributors(
      this.pool,
      status,
      limit,
      offset,
    );
    return { data: items, meta: { page, limit, total: counts[status] }, counts };
  }

  /** UC15: fetch one distributor registration profile by userId. */
  async getDistributor(rawId: unknown): Promise<AdminDistributorItem> {
    const userId = parsePositiveId(rawId, 'nhà phát hành');
    const item = await this.repository.findDistributorById(this.pool, userId);
    if (!item) {
      throw new DistributorAdminError(
        404,
        'DISTRIBUTOR_NOT_FOUND',
        'Không tìm thấy hồ sơ Nhà phát hành.',
      );
    }
    return item;
  }

  /**
   * UC15: approve (PENDING_APPROVAL -> ACTIVE) or reject (PENDING_APPROVAL -> REJECTED) a
   * distributor account. Locks the row FOR UPDATE so concurrent reviews are serialized and the
   * second caller receives 409 ALREADY_REVIEWED.
   */
  async reviewDistributor(
    rawAdminId: unknown,
    rawDistributorId: unknown,
    rawInput: unknown,
  ): Promise<AdminDistributorItem> {
    const adminId = parsePositiveId(rawAdminId, 'quản trị viên');
    const distributorId = parsePositiveId(rawDistributorId, 'nhà phát hành');
    const { action, rejectionReason } = parseReviewPayload(rawInput);

    await this.transaction(async (tx) => {
      const locked = await this.repository.lockDistributorForReview(tx, distributorId);
      if (!locked) {
        throw new DistributorAdminError(
          404,
          'DISTRIBUTOR_NOT_FOUND',
          'Không tìm thấy hồ sơ Nhà phát hành.',
        );
      }
      if (locked.approval_status !== 'PENDING_APPROVAL') {
        throw new DistributorAdminError(
          409,
          'ALREADY_REVIEWED',
          'Hồ sơ Nhà phát hành này đã được xử lý trước đó.',
        );
      }

      const nextStatus = action === 'APPROVE' ? 'ACTIVE' : 'REJECTED';
      await this.repository.updateDistributorDecision(
        tx,
        distributorId,
        nextStatus,
        rejectionReason,
        adminId,
      );
      await this.repository.insertAuditLog(tx, {
        actorId: adminId,
        entityType: 'DISTRIBUTOR_PROFILE',
        entityId: distributorId,
        action: action === 'APPROVE' ? 'DISTRIBUTOR_APPROVED' : 'DISTRIBUTOR_REJECTED',
        oldValue: { approvalStatus: locked.approval_status },
        newValue: { approvalStatus: nextStatus, rejectionReason },
        reason: rejectionReason,
      });
      await this.repository.insertNotification(tx, {
        userId: distributorId,
        type: action === 'APPROVE' ? 'DISTRIBUTOR_APPROVED' : 'DISTRIBUTOR_REJECTED',
        message:
          action === 'APPROVE'
            ? `Hồ sơ Nhà phát hành "${locked.company_name}" đã được phê duyệt.`
            : `Hồ sơ Nhà phát hành "${locked.company_name}" đã bị từ chối. Lý do: ${rejectionReason}`,
        entityType: 'DISTRIBUTOR_PROFILE',
        entityId: distributorId,
      });
    });

    const updated = await this.repository.findDistributorById(this.pool, distributorId);
    if (!updated) {
      throw new DistributorAdminError(
        404,
        'DISTRIBUTOR_NOT_FOUND',
        'Không tìm thấy hồ sơ Nhà phát hành.',
      );
    }
    return updated;
  }

  /** UC16: list submitted films (non-DRAFT, ACTIVE distributors only) with per-status counts. */
  async listMovies(rawQuery: unknown): Promise<PaginatedResult<AdminMovieItem, MovieStatusCounts>> {
    const parsed = listMoviesQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      throw new DistributorAdminError(400, 'VALIDATION_ERROR', 'Tham số truy vấn không hợp lệ.');
    }
    const { status, page, limit } = parsed.data;
    const offset = (page - 1) * limit;
    const { items, counts } = await this.repository.listMoviesForReview(
      this.pool,
      status,
      limit,
      offset,
    );
    return { data: items, meta: { page, limit, total: counts[status] }, counts };
  }

  /** UC16: fetch one reviewable film submission by movieId. */
  async getMovie(rawId: unknown): Promise<AdminMovieItem> {
    const movieId = parsePositiveId(rawId, 'phim');
    const item = await this.repository.findMovieForReviewById(this.pool, movieId);
    if (!item) {
      throw new DistributorAdminError(404, 'MOVIE_NOT_FOUND', 'Không tìm thấy hồ sơ phim.');
    }
    return item;
  }

  /**
   * UC16: approve (PENDING -> APPROVED) or reject (PENDING -> REJECTED) a film submission.
   * Rejects DRAFT movies with 404, inactive distributors with 403, and already-reviewed films
   * (including concurrent duplicates under FOR UPDATE) with 409 ALREADY_REVIEWED.
   */
  async reviewMovie(
    rawAdminId: unknown,
    rawMovieId: unknown,
    rawInput: unknown,
  ): Promise<AdminMovieItem> {
    const adminId = parsePositiveId(rawAdminId, 'quản trị viên');
    const movieId = parsePositiveId(rawMovieId, 'phim');
    const { action, rejectionReason } = parseReviewPayload(rawInput);

    await this.transaction(async (tx) => {
      const locked = await this.repository.lockMovieForReview(tx, movieId);
      if (!locked || locked.status === 'DRAFT') {
        throw new DistributorAdminError(404, 'MOVIE_NOT_FOUND', 'Không tìm thấy hồ sơ phim.');
      }
      if (locked.distributor_status !== 'ACTIVE') {
        throw new DistributorAdminError(
          403,
          'DISTRIBUTOR_NOT_ACTIVE',
          'Nhà phát hành của phim này chưa được kích hoạt.',
        );
      }
      if (locked.status !== 'PENDING') {
        throw new DistributorAdminError(
          409,
          'ALREADY_REVIEWED',
          'Hồ sơ phim này đã được xử lý trước đó.',
        );
      }

      const nextStatus = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      await this.repository.updateMovieDecision(tx, movieId, nextStatus, rejectionReason, adminId);
      await this.repository.insertAuditLog(tx, {
        actorId: adminId,
        entityType: 'MOVIE',
        entityId: movieId,
        action: action === 'APPROVE' ? 'MOVIE_APPROVED' : 'MOVIE_REJECTED',
        oldValue: { status: locked.status },
        newValue: { status: nextStatus, rejectionReason },
        reason: rejectionReason,
      });
      await this.repository.insertNotification(tx, {
        userId: locked.distributor_id,
        type: action === 'APPROVE' ? 'MOVIE_APPROVED' : 'MOVIE_REJECTED',
        message:
          action === 'APPROVE'
            ? `Hồ sơ phim "${locked.title}" đã được phê duyệt và xuất bản.`
            : `Hồ sơ phim "${locked.title}" đã bị từ chối. Lý do: ${rejectionReason}`,
        entityType: 'MOVIE',
        entityId: movieId,
      });
    });

    const updated = await this.repository.findMovieForReviewById(this.pool, movieId);
    if (!updated) {
      throw new DistributorAdminError(404, 'MOVIE_NOT_FOUND', 'Không tìm thấy hồ sơ phim.');
    }
    return updated;
  }
}
