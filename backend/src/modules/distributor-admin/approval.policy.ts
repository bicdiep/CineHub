import type { LockedDistributorRow, LockedMovieRow } from './approval.repository.js';
import {
  ApprovalError,
  listDistributorsQuerySchema,
  listMoviesQuerySchema,
  reviewDecisionBodySchema,
} from './approval.types.js';
import type {
  DistributorApprovalStatus,
  FilmApprovalStatus,
  PageRequest,
  ValidatedReviewDecision,
} from './approval.types.js';

const MAX_BIGINT = 9223372036854775807n;

/**
 * SAD v1.1 §4.4.2: Policy rules for Administrator review workflows (UC15, UC16).
 */
export class ApprovalPolicy {
  parseEntityId(raw: unknown, fieldName: string): string {
    if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw)) {
      throw new ApprovalError(400, 'VALIDATION_ERROR', `ID ${fieldName} không hợp lệ.`);
    }
    if (raw.length > 19 || BigInt(raw) > MAX_BIGINT) {
      throw new ApprovalError(400, 'VALIDATION_ERROR', `ID ${fieldName} không hợp lệ.`);
    }
    return raw;
  }

  parseListDistributorsQuery(
    rawQuery: unknown,
  ): { status: DistributorApprovalStatus } & PageRequest {
    const parsed = listDistributorsQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      throw new ApprovalError(400, 'VALIDATION_ERROR', 'Tham số truy vấn không hợp lệ.');
    }
    return parsed.data;
  }

  parseListMoviesQuery(rawQuery: unknown): { status: FilmApprovalStatus } & PageRequest {
    const parsed = listMoviesQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      throw new ApprovalError(400, 'VALIDATION_ERROR', 'Tham số truy vấn không hợp lệ.');
    }
    return parsed.data;
  }

  validateReviewDecision(rawBody: unknown): ValidatedReviewDecision {
    const parsed = reviewDecisionBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ApprovalError(400, 'VALIDATION_ERROR', 'Dữ liệu xét duyệt không hợp lệ.');
    }
    if (parsed.data.action === 'APPROVE') {
      return { action: 'APPROVE', rejectionReason: null };
    }
    const trimmed = (parsed.data.reason ?? '').trim();
    if (!trimmed) {
      throw new ApprovalError(400, 'REJECTION_REASON_MANDATORY', 'Vui lòng nhập lý do từ chối.');
    }
    return { action: 'REJECT', rejectionReason: trimmed };
  }

  assertDistributorReviewable(
    locked: LockedDistributorRow | null,
  ): asserts locked is LockedDistributorRow {
    if (!locked) {
      throw new ApprovalError(404, 'DISTRIBUTOR_NOT_FOUND', 'Không tìm thấy hồ sơ Nhà phát hành.');
    }
    if (locked.approval_status !== 'PENDING_APPROVAL') {
      throw new ApprovalError(
        409,
        'ALREADY_REVIEWED',
        'Hồ sơ Nhà phát hành này đã được xử lý trước đó.',
      );
    }
  }

  assertMovieReviewable(locked: LockedMovieRow | null): asserts locked is LockedMovieRow {
    if (!locked || locked.status === 'DRAFT') {
      throw new ApprovalError(404, 'MOVIE_NOT_FOUND', 'Không tìm thấy hồ sơ phim.');
    }
    if (locked.distributor_status !== 'ACTIVE') {
      throw new ApprovalError(
        403,
        'DISTRIBUTOR_NOT_ACTIVE',
        'Nhà phát hành của phim này chưa được kích hoạt.',
      );
    }
    if (locked.status !== 'PENDING') {
      throw new ApprovalError(409, 'ALREADY_REVIEWED', 'Hồ sơ phim này đã được xử lý trước đó.');
    }
  }
}
