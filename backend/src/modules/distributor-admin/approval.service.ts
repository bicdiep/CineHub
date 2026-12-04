import type { Pool, PoolClient } from 'pg';
import { AccountsError } from '../accounts-permissions/accounts.types.js';
import { ApprovalPolicy, formatIsoDateDdMmYyyy } from './approval.policy.js';
import type { IApprovalRepository } from './approval.repository.js';
import { ApprovalError } from './approval.types.js';
import type {
  AdminDistributorItem,
  AdminMovieItem,
  AdminShowtimeRequestDetail,
  AdminShowtimeRequestItem,
  ApprovalPage,
  DistributorApprovalStatus,
  DistributorStatusCounts,
  IAccountsDistributorAdmin,
  MovieStatusCounts,
  ReviewAction,
  ShowtimeDraftContext,
  ShowtimeRequestStatusCounts,
} from './approval.types.js';
import { PgSchedulingReadGateway } from './scheduling-gateway.js';
import type { IApprovalSchedulingGateway } from './scheduling-gateway.js';

/**
 * SAD v1.1 §4.4.2: Application service for Administrator approvals (UC15, UC16, UC19).
 * Delegates UC15 Distributor status writes to Accounts & Permissions via
 * `IAccountsDistributorAdmin.setDistributorStatus(..., tx)` inside the same transaction,
 * and delegates UC19 room availability & UC20 handoff context reads via
 * `IApprovalSchedulingGateway` (SAD §4.5.4, zero `tx` exposed).
 */
export class ApprovalService {
  private readonly schedulingGateway: IApprovalSchedulingGateway;

  constructor(
    private readonly pool: Pool,
    private readonly repository: IApprovalRepository,
    private readonly accountsGateway: IAccountsDistributorAdmin,
    private readonly policy: ApprovalPolicy = new ApprovalPolicy(),
    schedulingGateway?: IApprovalSchedulingGateway,
  ) {
    this.schedulingGateway =
      schedulingGateway ?? new PgSchedulingReadGateway(pool, repository, policy);
  }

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

  private async persistDistributorStatus(
    distributorId: string,
    decision: ReviewAction,
    reviewerId: string,
    reason: string | null,
    tx: PoolClient,
  ): Promise<{
    approvalStatus: Exclude<DistributorApprovalStatus, 'PENDING_APPROVAL'>;
    reviewedAt: Date;
  }> {
    try {
      return await this.accountsGateway.setDistributorStatus(
        distributorId,
        decision,
        reviewerId,
        reason,
        tx,
      );
    } catch (error) {
      const isAccountsErr =
        error instanceof AccountsError ||
        (error instanceof Error &&
          error.name === 'AccountsError' &&
          typeof (error as { code?: unknown }).code === 'string');
      if (isAccountsErr) {
        const code = (error as { code: string }).code;
        switch (code) {
          case 'REJECTION_REASON_MANDATORY':
            throw new ApprovalError(
              400,
              'REJECTION_REASON_MANDATORY',
              'Vui lòng nhập lý do từ chối.',
            );
          case 'DISTRIBUTOR_NOT_FOUND':
            throw new ApprovalError(
              404,
              'DISTRIBUTOR_NOT_FOUND',
              'Không tìm thấy hồ sơ Nhà phát hành.',
            );
          case 'ALREADY_REVIEWED':
            throw new ApprovalError(
              409,
              'ALREADY_REVIEWED',
              'Hồ sơ Nhà phát hành này đã được xử lý trước đó.',
            );
          case 'VALIDATION_FAILED':
            throw new ApprovalError(400, 'VALIDATION_ERROR', 'Dữ liệu đầu vào không hợp lệ.');
        }
      }
      throw error;
    }
  }

  /** UC15: list distributor registration profiles using SAD §4.0 PageRequest / Page<T>. */
  async listDistributors(
    rawQuery: unknown,
  ): Promise<ApprovalPage<AdminDistributorItem, DistributorStatusCounts>> {
    const { status, page, size } = this.policy.parseListDistributorsQuery(rawQuery);
    const offset = (page - 1) * size;
    const { items, counts } = await this.repository.listDistributors(
      this.pool,
      status,
      size,
      offset,
    );
    return {
      items,
      page,
      size,
      totalItems: counts[status],
      counts,
    };
  }

  /** UC15: fetch one distributor registration profile by userId. */
  async getDistributor(rawId: unknown): Promise<AdminDistributorItem> {
    const userId = this.policy.parseEntityId(rawId, 'nhà phát hành');
    const item = await this.repository.findDistributorById(this.pool, userId);
    if (!item) {
      throw new ApprovalError(404, 'DISTRIBUTOR_NOT_FOUND', 'Không tìm thấy hồ sơ Nhà phát hành.');
    }
    return item;
  }

  /**
   * UC15: approve (PENDING_APPROVAL -> ACTIVE) or reject (PENDING_APPROVAL -> REJECTED) a
   * distributor account. Locks the row FOR UPDATE, persists status via Accounts & Permissions
   * (`IAccountsDistributorAdmin.setDistributorStatus`), and writes `audit_log` + `notifications`
   * in one atomic transaction.
   */
  async reviewDistributor(
    rawAdminId: unknown,
    rawDistributorId: unknown,
    rawInput: unknown,
  ): Promise<AdminDistributorItem> {
    const adminId = this.policy.parseEntityId(rawAdminId, 'quản trị viên');
    const distributorId = this.policy.parseEntityId(rawDistributorId, 'nhà phát hành');
    const { action, rejectionReason } = this.policy.validateReviewDecision(rawInput);

    await this.transaction(async (tx) => {
      const locked = await this.repository.lockDistributorForReview(tx, distributorId);
      this.policy.assertDistributorReviewable(locked);

      const { approvalStatus: nextStatus } = await this.persistDistributorStatus(
        distributorId,
        action,
        adminId,
        rejectionReason,
        tx,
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
      throw new ApprovalError(404, 'DISTRIBUTOR_NOT_FOUND', 'Không tìm thấy hồ sơ Nhà phát hành.');
    }
    return updated;
  }

  /** UC16: list submitted films (non-DRAFT, ACTIVE distributors only) using SAD Page<T>. */
  async listMovies(rawQuery: unknown): Promise<ApprovalPage<AdminMovieItem, MovieStatusCounts>> {
    const { status, page, size } = this.policy.parseListMoviesQuery(rawQuery);
    const offset = (page - 1) * size;
    const { items, counts } = await this.repository.listMoviesForReview(
      this.pool,
      status,
      size,
      offset,
    );
    return {
      items,
      page,
      size,
      totalItems: counts[status],
      counts,
    };
  }

  /** UC16: fetch one reviewable film submission by movieId. */
  async getMovie(rawId: unknown): Promise<AdminMovieItem> {
    const movieId = this.policy.parseEntityId(rawId, 'phim');
    const item = await this.repository.findMovieForReviewById(this.pool, movieId);
    if (!item) {
      throw new ApprovalError(404, 'MOVIE_NOT_FOUND', 'Không tìm thấy hồ sơ phim.');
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
    const adminId = this.policy.parseEntityId(rawAdminId, 'quản trị viên');
    const movieId = this.policy.parseEntityId(rawMovieId, 'phim');
    const { action, rejectionReason } = this.policy.validateReviewDecision(rawInput);

    await this.transaction(async (tx) => {
      const locked = await this.repository.lockMovieForReview(tx, movieId);
      this.policy.assertMovieReviewable(locked);

      const nextStatus = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      const decisionRow = await this.repository.updateMovieDecision(
        tx,
        movieId,
        nextStatus,
        rejectionReason,
        adminId,
      );
      if (!decisionRow) {
        throw new ApprovalError(409, 'ALREADY_REVIEWED', 'Hồ sơ phim này đã được xử lý trước đó.');
      }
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
      throw new ApprovalError(404, 'MOVIE_NOT_FOUND', 'Không tìm thấy hồ sơ phim.');
    }
    return updated;
  }

  /**
   * UC19: list distributor showtime requests using SAD §4.0 PageRequest / Page<T>.
   * Includes requests even when the linked movie is no longer APPROVED or the distributor is
   * inactive so Admin can see the A3 warning and cleanly reject stuck PENDING requests.
   */
  async listShowtimeRequests(
    rawQuery: unknown,
  ): Promise<ApprovalPage<AdminShowtimeRequestItem, ShowtimeRequestStatusCounts>> {
    const { status, page, size } = this.policy.parseListShowtimeRequestsQuery(rawQuery);
    const offset = (page - 1) * size;
    const { items, counts } = await this.repository.listShowtimeRequests(
      this.pool,
      status,
      size,
      offset,
    );
    return {
      items,
      page,
      size,
      totalItems: counts[status],
      counts,
    };
  }

  /**
   * UC19 Steps 3–5: fetch one showtime request together with active-room availability for its
   * `[dateFrom, dateTo]` window (via `IApprovalSchedulingGateway`) and linked showtimes.
   */
  async getShowtimeRequest(rawId: unknown): Promise<AdminShowtimeRequestDetail> {
    const requestId = this.policy.parseEntityId(rawId, 'yêu cầu suất chiếu');
    const item = await this.repository.findShowtimeRequestById(this.pool, requestId);
    if (!item) {
      throw new ApprovalError(
        404,
        'SHOWTIME_REQUEST_NOT_FOUND',
        'Không tìm thấy yêu cầu suất chiếu.',
      );
    }

    const [availability, scheduledShowtimes] = await Promise.all([
      this.schedulingGateway.findAllActiveRoomsAvailability({
        dateFrom: item.dateFrom,
        dateTo: item.dateTo,
      }),
      this.repository.findLinkedShowtimesByRequestId(this.pool, requestId),
    ]);

    return {
      ...item,
      cleaningMinutesDefault: availability.cleaningMinutesDefault,
      roomAvailability: availability.rooms,
      scheduledShowtimes,
    };
  }

  /**
   * UC19 Steps 6–7 & A1/A3: accept (`PENDING -> ACCEPTED`) or reject (`PENDING -> REJECTED`)
   * a showtime request atomically under `FOR UPDATE OF sr FOR SHARE OF m, u`, recording both
   * `audit_log` and a Vietnamese `notifications` entry in the same transaction. Never creates
   * `showtimes` rows and never transitions `ACCEPTED -> SCHEDULED` (owned by UC20).
   */
  async reviewShowtimeRequest(
    rawAdminId: unknown,
    rawRequestId: unknown,
    rawInput: unknown,
  ): Promise<AdminShowtimeRequestItem> {
    const adminId = this.policy.parseEntityId(rawAdminId, 'quản trị viên');
    const requestId = this.policy.parseEntityId(rawRequestId, 'yêu cầu suất chiếu');
    const { action, rejectionReason } = this.policy.validateShowtimeRequestDecision(rawInput);

    await this.transaction(async (tx) => {
      const locked = await this.repository.lockShowtimeRequestForReview(tx, requestId);
      this.policy.assertShowtimeRequestReviewable(locked, action);

      const nextStatus = action === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED';
      const decisionRow = await this.repository.updateShowtimeRequestDecision(
        tx,
        requestId,
        nextStatus,
        rejectionReason,
        adminId,
      );
      if (!decisionRow) {
        throw new ApprovalError(
          409,
          'ALREADY_REVIEWED',
          'Yêu cầu suất chiếu này đã được xử lý trước đó.',
        );
      }

      const auditAction =
        action === 'ACCEPT' ? 'SHOWTIME_REQUEST_ACCEPTED' : 'SHOWTIME_REQUEST_REJECTED';
      await this.repository.insertAuditLog(tx, {
        actorId: adminId,
        entityType: 'SHOWTIME_REQUEST',
        entityId: requestId,
        action: auditAction,
        oldValue: { status: locked.status },
        newValue: { status: nextStatus, rejectionReason },
        reason: rejectionReason,
      });

      const fromText = formatIsoDateDdMmYyyy(locked.date_from);
      const toText = formatIsoDateDdMmYyyy(locked.date_to);
      const dateRangeText =
        locked.date_from === locked.date_to ? `ngày ${fromText}` : `từ ${fromText} đến ${toText}`;

      await this.repository.insertNotification(tx, {
        userId: locked.distributor_id,
        type: auditAction,
        message:
          action === 'ACCEPT'
            ? `Yêu cầu suất chiếu cho phim "${locked.movie_title}" (${dateRangeText}) đã được chấp nhận.`
            : `Yêu cầu suất chiếu cho phim "${locked.movie_title}" (${dateRangeText}) đã bị từ chối. Lý do: ${rejectionReason}`,
        entityType: 'SHOWTIME_REQUEST',
        entityId: requestId,
      });
    });

    const updated = await this.repository.findShowtimeRequestById(this.pool, requestId);
    if (!updated) {
      throw new ApprovalError(
        404,
        'SHOWTIME_REQUEST_NOT_FOUND',
        'Không tìm thấy yêu cầu suất chiếu.',
      );
    }
    return updated;
  }

  /**
   * UC19 Step 8 & A4 (`SAD v1.1` Fig 4.4-2 & §4.5.4): prepare read-only `ShowtimeDraftContext`
   * for handing off an `ACCEPTED` showtime request into UC20 scheduling without writing showtimes.
   */
  async handoffAcceptedRequest(
    rawAdminId: unknown,
    rawRequestId: unknown,
  ): Promise<ShowtimeDraftContext> {
    const adminId = this.policy.parseEntityId(rawAdminId, 'quản trị viên');
    const requestId = this.policy.parseEntityId(rawRequestId, 'yêu cầu suất chiếu');
    return this.schedulingGateway.handoffAcceptedRequest(requestId, { userId: adminId });
  }
}
