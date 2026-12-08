import type {
  LockedDistributorRow,
  LockedMovieRow,
  LockedShowtimeRequestRow,
} from './approval.repository.js';
import {
  ApprovalError,
  listDistributorsQuerySchema,
  listMoviesQuerySchema,
  listShowtimeRequestsQuerySchema,
  reviewDecisionBodySchema,
  showtimeRequestDecisionBodySchema,
} from './approval.types.js';
import type {
  AdminShowtimeRequestItem,
  DistributorApprovalStatus,
  FilmApprovalStatus,
  PageRequest,
  ShowtimeRequestReviewAction,
  ShowtimeRequestStatus,
  ValidatedReviewDecision,
  ValidatedShowtimeRequestDecision,
} from './approval.types.js';

const MAX_BIGINT = 9223372036854775807n;

function dedupeTrimmed(entries: readonly string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const value = entry.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

function splitPreferredTimeText(value: string): string[] {
  return dedupeTrimmed(value.split(/[,;\r\n]+/));
}

/**
 * Defensive parser for `showtime_requests.preferred_times` (TEXT, nullable; SCRUM-133 CMT 10184).
 * Handles null/blank, JSON arrays (including dirty elements or `[]`), JSON strings, non-array
 * JSON objects/primitives (`{}` / `null` -> `[]`), delimiter-separated lists, and plain text.
 * Preserves first-seen order with exact deduplication.
 */
export function parsePreferredTimes(raw: string | null | undefined): string[] {
  if (raw === null || raw === undefined) return [];
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null') return [];

  if (trimmed.startsWith('[') || trimmed.startsWith('{') || trimmed.startsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const stringItems = parsed.filter((item): item is string => typeof item === 'string');
        return dedupeTrimmed(stringItems);
      }
      if (typeof parsed === 'string') {
        return splitPreferredTimeText(parsed);
      }
      return [];
    } catch {
      return splitPreferredTimeText(trimmed);
    }
  }

  return splitPreferredTimeText(trimmed);
}

/**
 * Pure string-based YYYY-MM-DD -> DD/MM/YYYY formatter (never constructs `new Date(isoDate)`
 * so DATE values cannot drift across host time zones).
 */
export function formatIsoDateDdMmYyyy(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * SAD v1.1 §4.4.2: Policy rules for Administrator review workflows (UC15, UC16, UC19).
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

  parseListShowtimeRequestsQuery(
    rawQuery: unknown,
  ): { status: ShowtimeRequestStatus } & PageRequest {
    const parsed = listShowtimeRequestsQuerySchema.safeParse(rawQuery);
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

  validateShowtimeRequestDecision(rawBody: unknown): ValidatedShowtimeRequestDecision {
    const parsed = showtimeRequestDecisionBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ApprovalError(
        400,
        'VALIDATION_ERROR',
        'Dữ liệu xét duyệt yêu cầu suất chiếu không hợp lệ.',
      );
    }
    if (parsed.data.action === 'ACCEPT') {
      return { action: 'ACCEPT', rejectionReason: null };
    }
    const trimmed = (parsed.data.reason ?? '').trim();
    if (!trimmed) {
      throw new ApprovalError(400, 'REJECTION_REASON_MANDATORY', 'Vui lòng nhập lý do từ chối.');
    }
    return { action: 'REJECT', rejectionReason: trimmed };
  }

  parsePreferredTimes(raw: string | null | undefined): string[] {
    return parsePreferredTimes(raw);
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

  /**
   * UC19 & SAD §4.1.2 / §4.4:
   * - Missing -> 404 SHOWTIME_REQUEST_NOT_FOUND
   * - Non-PENDING -> 409 ALREADY_REVIEWED
   * - ACCEPT requires movie_status === 'APPROVED' (UC19 A3 -> 422 MOVIE_NOT_APPROVED) and
   *   both users.status === 'ACTIVE' and distributor_profiles.approval_status === 'ACTIVE'
   *   (SAD §4.1.2 -> 403 DISTRIBUTOR_NOT_ACTIVE).
   * - REJECT on PENDING is allowed even if movie or distributor status changed so Admin can
   *   clear stuck requests cleanly with a recorded reason.
   */
  assertShowtimeRequestReviewable(
    locked: LockedShowtimeRequestRow | null,
    action: ShowtimeRequestReviewAction,
  ): asserts locked is LockedShowtimeRequestRow {
    if (!locked) {
      throw new ApprovalError(
        404,
        'SHOWTIME_REQUEST_NOT_FOUND',
        'Không tìm thấy yêu cầu suất chiếu.',
      );
    }
    if (locked.status !== 'PENDING') {
      throw new ApprovalError(
        409,
        'ALREADY_REVIEWED',
        'Yêu cầu suất chiếu này đã được xử lý trước đó.',
      );
    }
    if (action === 'ACCEPT') {
      if (locked.movie_status !== 'APPROVED') {
        throw new ApprovalError(
          422,
          'MOVIE_NOT_APPROVED',
          'Phim của yêu cầu này không còn ở trạng thái đã duyệt nên không thể chấp nhận.',
        );
      }
      if (
        locked.distributor_account_status !== 'ACTIVE' ||
        locked.distributor_status !== 'ACTIVE'
      ) {
        throw new ApprovalError(
          403,
          'DISTRIBUTOR_NOT_ACTIVE',
          'Nhà phát hành của yêu cầu này không còn hoạt động.',
        );
      }
    }
  }

  /**
   * UC19 -> UC20 handoff preconditions (SAD §4.5.4 `handoffAcceptedRequest`).
   */
  assertShowtimeRequestHandoffable(
    item: AdminShowtimeRequestItem | null,
  ): asserts item is AdminShowtimeRequestItem {
    if (!item) {
      throw new ApprovalError(
        404,
        'SHOWTIME_REQUEST_NOT_FOUND',
        'Không tìm thấy yêu cầu suất chiếu.',
      );
    }
    if (item.status !== 'ACCEPTED') {
      throw new ApprovalError(
        409,
        'REQUEST_NOT_ACCEPTED',
        'Chỉ có thể chuyển sang lập lịch đối với yêu cầu ở trạng thái Đã chấp nhận.',
      );
    }
    if (item.movieStatus !== 'APPROVED') {
      throw new ApprovalError(
        422,
        'MOVIE_NOT_APPROVED',
        'Phim của yêu cầu này không còn ở trạng thái đã duyệt nên không thể lập lịch.',
      );
    }
    if (!item.distributorActive) {
      throw new ApprovalError(
        403,
        'DISTRIBUTOR_NOT_ACTIVE',
        'Nhà phát hành của yêu cầu này không còn hoạt động.',
      );
    }
  }
}
