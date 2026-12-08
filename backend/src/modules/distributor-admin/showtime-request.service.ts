import type { Pool } from 'pg';
import type { AuthContext } from '../accounts-permissions/accounts.types.js';
import { formatVietnamIso } from './approval.repository.js';
import type { IShowtimeRequestRepository } from './showtime-request.repository.js';
import {
  parseCreateShowtimeRequestInput,
  parseListShowtimeRequestsQuery,
  parseSubmissionTypeFilter,
  serializePreferredTimes,
  ShowtimeRequestError,
} from './showtime-request.types.js';
import type {
  DistributorSubmissionItem,
  ShowtimeRequestItem,
  ShowtimeRequestPage,
} from './showtime-request.types.js';

function formatViDateFromIso(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return d && m && y ? `${d}/${m}/${y}` : isoDate;
}

export class ShowtimeRequestService {
  constructor(
    private readonly pool: Pool,
    private readonly repo: IShowtimeRequestRepository,
  ) {}

  private assertActiveDistributor(actor: AuthContext): void {
    if (actor.role !== 'DISTRIBUTOR' || actor.distributorStatus !== 'ACTIVE') {
      throw new ShowtimeRequestError(
        403,
        'DISTRIBUTOR_NOT_ACTIVE',
        'Tài khoản Nhà phát hành cần được quản trị viên phê duyệt (Active) trước khi sử dụng chức năng này.',
      );
    }
  }

  /**
   * UC12: Create a showtime slot request for an APPROVED film owned by the active distributor.
   * Notifies active Administrators with `type = 'SHOWTIME_REQUEST_SUBMITTED'`.
   */
  async createShowtimeRequest(
    actor: AuthContext,
    rawBody: unknown,
  ): Promise<{ requestId: string; status: 'PENDING'; request: ShowtimeRequestItem }> {
    this.assertActiveDistributor(actor);
    const input = parseCreateShowtimeRequestInput(rawBody);

    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN');

      const movie = await this.repo.findOwnMovieForRequest(tx, actor.userId, input.movieId, true);
      if (!movie) {
        throw new ShowtimeRequestError(
          404,
          'MOVIE_NOT_FOUND',
          'Không tìm thấy hồ sơ phim thuộc quyền sở hữu của bạn.',
          ['movieId'],
        );
      }

      if (movie.status !== 'APPROVED') {
        throw new ShowtimeRequestError(
          422,
          'MOVIE_NOT_APPROVED',
          'Chỉ được gửi yêu cầu suất chiếu cho phim đã được Quản trị viên phê duyệt.',
          ['movieId'],
        );
      }

      const hasOverlap = await this.repo.hasOverlappingPendingRequest(
        tx,
        input.movieId,
        input.preferredStartDate,
        input.preferredEndDate,
      );
      if (hasOverlap) {
        throw new ShowtimeRequestError(
          409,
          'DUPLICATE_SHOWTIME_REQUEST',
          'Phim này đã có yêu cầu suất chiếu đang chờ duyệt trùng khoảng ngày.',
          ['preferredStartDate', 'preferredEndDate'],
        );
      }

      const preferredTimesJson = serializePreferredTimes(input.preferredTimes);
      const requestId = await this.repo.insertShowtimeRequest(tx, {
        movieId: input.movieId,
        dateFrom: input.preferredStartDate,
        dateTo: input.preferredEndDate,
        preferredTimesJson,
        showingsPerDay: input.screeningsPerDay,
        notes: input.notes,
      });

      await this.repo.insertAuditLog(tx, {
        actorId: actor.userId,
        entityId: requestId,
        action: 'SHOWTIME_REQUEST_SUBMITTED',
        newValue: {
          movieId: input.movieId,
          dateFrom: input.preferredStartDate,
          dateTo: input.preferredEndDate,
          preferredTimes: input.preferredTimes,
          showingsPerDay: input.screeningsPerDay,
          status: 'PENDING',
        },
      });

      const adminIds = await this.repo.listActiveAdminIds(tx);
      await this.repo.insertAdminNotifications(
        tx,
        adminIds,
        requestId,
        'SHOWTIME_REQUEST_SUBMITTED',
        `Nhà phát hành vừa gửi yêu cầu suất chiếu cho phim "${movie.title}" (${formatViDateFromIso(input.preferredStartDate)} đến ${formatViDateFromIso(input.preferredEndDate)}).`,
      );

      const created = await this.repo.findShowtimeRequestById(tx, actor.userId, requestId);
      await tx.query('COMMIT');

      const requestItem: ShowtimeRequestItem = created ?? {
        id: requestId,
        movieId: input.movieId,
        movieTitle: movie.title,
        dateFrom: input.preferredStartDate,
        dateTo: input.preferredEndDate,
        preferredTimes: input.preferredTimes,
        showingsPerDay: input.screeningsPerDay,
        notes: input.notes,
        status: 'PENDING',
        rejectReason: null,
        reviewedBy: null,
        reviewedByName: null,
        reviewedAt: null,
        createdAt: formatVietnamIso(new Date()),
      };

      return {
        requestId,
        status: 'PENDING',
        request: requestItem,
      };
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      tx.release();
    }
  }

  /** UC13: List showtime requests created by the active distributor with Page<T> & filters. */
  async listOwnShowtimeRequests(
    actor: AuthContext,
    rawQuery?: unknown,
  ): Promise<ShowtimeRequestPage> {
    this.assertActiveDistributor(actor);
    const query = parseListShowtimeRequestsQuery(rawQuery);
    return this.repo.listDistributorShowtimeRequests(this.pool, actor.userId, query);
  }

  /** UC13 (F5.4): Unified list of distributor movies and showtime requests. */
  async listOwnSubmissions(
    actor: AuthContext,
    rawType?: unknown,
  ): Promise<DistributorSubmissionItem[]> {
    this.assertActiveDistributor(actor);
    const type = parseSubmissionTypeFilter(rawType);
    return this.repo.listDistributorSubmissions(this.pool, actor.userId, type);
  }
}
