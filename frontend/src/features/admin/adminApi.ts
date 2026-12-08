import { ApiError, apiRequest } from '../../shared/api/http.js';
import { formatDate } from '../../shared/utils/format.js';

export type DistributorApprovalStatus = 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED';
export type DistributorAccountStatus = 'ACTIVE' | 'SUSPENDED' | 'BANNED';
export type FilmApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type MovieAllStatus = 'DRAFT' | FilmApprovalStatus;
export type ReviewAction = 'APPROVE' | 'REJECT';
export type ShowtimeRequestStatus = 'PENDING' | 'ACCEPTED' | 'SCHEDULED' | 'REJECTED';
export type ShowtimeRequestReviewAction = 'ACCEPT' | 'REJECT';
export type ScreenType = '2D' | '3D' | 'IMAX';
export type ShowtimeStatus = 'SCHEDULED' | 'CANCELLED';

/** SAD v1.1 §4.0 Shared Types: standard pagination input (page >= 1, size = 20 by default). */
export interface PageRequest {
  page?: number;
  size?: number;
}

/** SAD v1.1 §4.0 Shared Types: standard paged result wrapper. */
export interface Page<T> {
  items: T[];
  page: number;
  size: number;
  totalItems: number;
}

export interface ApprovalPage<T, C> extends Page<T> {
  counts: C;
}

export interface AdminDistributorItem {
  userId: string;
  email: string;
  fullName: string;
  phone: string | null;
  companyName: string;
  representativeName: string;
  taxCode: string;
  approvalStatus: DistributorApprovalStatus;
  rejectionReason: string | null;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

/** SAD v1.1 §4.4.1: Movie.releaseDate is intentionally omitted from UC16 DTOs and UI. */
export interface AdminMovieItem {
  id: string;
  distributorId: string;
  distributorName: string;
  distributorEmail: string;
  title: string;
  synopsis: string;
  durationMin: number;
  posterUrl: string | null;
  trailerUrl: string | null;
  genres: string[];
  status: FilmApprovalStatus;
  rejectionReason: string | null;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DistributorStatusCounts {
  PENDING_APPROVAL: number;
  ACTIVE: number;
  REJECTED: number;
}

export interface MovieStatusCounts {
  PENDING: number;
  APPROVED: number;
  REJECTED: number;
}

export interface ShowtimeRequestStatusCounts {
  PENDING: number;
  ACCEPTED: number;
  SCHEDULED: number;
  REJECTED: number;
}

export interface AdminShowtimeRequestItem {
  id: string;
  movieId: string;
  movieTitle: string;
  movieDurationMin: number;
  moviePosterUrl: string | null;
  movieStatus: MovieAllStatus;
  distributorId: string;
  distributorName: string;
  distributorEmail: string;
  distributorStatus: DistributorApprovalStatus | null;
  distributorAccountStatus: DistributorAccountStatus;
  distributorActive: boolean;
  dateFrom: string;
  dateTo: string;
  preferredTimes: string[];
  screeningsPerDay: number;
  notes: string | null;
  status: ShowtimeRequestStatus;
  rejectionReason: string | null;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  createdAt: string;
  scheduledShowtimeCount: number;
}

export interface OccupiedSlotView {
  showtimeId: string;
  movieId: string;
  movieTitle: string;
  startTime: string;
  filmEndTime: string;
  occupiedUntil: string;
  cleaningMinutes: number;
}

export interface RoomAvailabilityView {
  roomId: string;
  roomName: string;
  screenType: ScreenType;
  slots: OccupiedSlotView[];
  totalSlotsInRange: number;
  truncated: boolean;
}

export interface LinkedShowtimeItem {
  id: string;
  roomId: string;
  roomName: string;
  screenType: ScreenType;
  startTime: string;
  endTime: string;
  cleaningMinutes: number;
  status: ShowtimeStatus;
}

export interface AdminShowtimeRequestDetail extends AdminShowtimeRequestItem {
  cleaningMinutesDefault: number;
  roomAvailability: RoomAvailabilityView[];
  scheduledShowtimes: LinkedShowtimeItem[];
}

export interface ShowtimeDraftContext {
  requestId: string;
  movieId: string;
  movieTitle: string;
  movieDurationMin: number;
  moviePosterUrl: string | null;
  distributorId: string;
  distributorName: string;
  dateFrom: string;
  dateTo: string;
  preferredTimes: string[];
  screeningsPerDay: number;
  notes: string | null;
  status: 'ACCEPTED';
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  cleaningMinutesDefault: number;
  roomAvailability: RoomAvailabilityView[];
  scheduledShowtimes: LinkedShowtimeItem[];
}

export interface AdminToastMessage {
  variant: 'error' | 'success' | 'warning' | 'info';
  message: string;
}

export const ADMIN_PAGE_SIZE = 20;

/** UC20 scheduling handoff route aligned with SCRUM-127 (/api/v1/admin/showtimes). */
export const ADMIN_SCHEDULE_PATH = '/admin/showtimes';

export const ALREADY_REVIEWED_MESSAGE =
  'Hồ sơ này đã được một Quản trị viên khác xử lý. Danh sách đã được làm mới.';

export const SHOWTIME_REQUEST_ALREADY_REVIEWED_MESSAGE =
  'Yêu cầu suất chiếu này đã được một Quản trị viên khác xử lý. Danh sách đã được làm mới.';

export function buildAdminScheduleUrl(requestId: string): string {
  return `${ADMIN_SCHEDULE_PATH}?requestId=${encodeURIComponent(requestId)}`;
}

export function fetchAdminDistributors(
  status: DistributorApprovalStatus,
  page = 1,
  size = ADMIN_PAGE_SIZE,
): Promise<ApprovalPage<AdminDistributorItem, DistributorStatusCounts>> {
  const query = new URLSearchParams({ status, page: String(page), size: String(size) });
  return apiRequest<ApprovalPage<AdminDistributorItem, DistributorStatusCounts>>(
    `/admin/distributors?${query.toString()}`,
  );
}

export async function reviewDistributor(
  userId: string,
  body: { action: ReviewAction; reason?: string },
): Promise<AdminDistributorItem> {
  const res = await apiRequest<{ data: AdminDistributorItem }>(
    `/admin/distributors/${encodeURIComponent(userId)}/review`,
    { method: 'PATCH', body },
  );
  return res.data;
}

export function fetchAdminMovies(
  status: FilmApprovalStatus,
  page = 1,
  size = ADMIN_PAGE_SIZE,
): Promise<ApprovalPage<AdminMovieItem, MovieStatusCounts>> {
  const query = new URLSearchParams({ status, page: String(page), size: String(size) });
  return apiRequest<ApprovalPage<AdminMovieItem, MovieStatusCounts>>(
    `/admin/movies?${query.toString()}`,
  );
}

export async function reviewMovie(
  movieId: string,
  body: { action: ReviewAction; reason?: string },
): Promise<AdminMovieItem> {
  const res = await apiRequest<{ data: AdminMovieItem }>(
    `/admin/movies/${encodeURIComponent(movieId)}/review`,
    { method: 'PATCH', body },
  );
  return res.data;
}

export function fetchAdminShowtimeRequests(
  status: ShowtimeRequestStatus,
  page = 1,
  size = ADMIN_PAGE_SIZE,
): Promise<ApprovalPage<AdminShowtimeRequestItem, ShowtimeRequestStatusCounts>> {
  const query = new URLSearchParams({ status, page: String(page), size: String(size) });
  return apiRequest<ApprovalPage<AdminShowtimeRequestItem, ShowtimeRequestStatusCounts>>(
    `/admin/showtime-requests?${query.toString()}`,
  );
}

export async function fetchAdminShowtimeRequestDetail(
  requestId: string,
): Promise<AdminShowtimeRequestDetail> {
  const res = await apiRequest<{ data: AdminShowtimeRequestDetail }>(
    `/admin/showtime-requests/${encodeURIComponent(requestId)}`,
  );
  return res.data;
}

export async function reviewShowtimeRequest(
  requestId: string,
  body: { action: ShowtimeRequestReviewAction; reason?: string },
): Promise<AdminShowtimeRequestItem> {
  const res = await apiRequest<{ data: AdminShowtimeRequestItem }>(
    `/admin/showtime-requests/${encodeURIComponent(requestId)}/review`,
    { method: 'PATCH', body },
  );
  return res.data;
}

export async function fetchShowtimeRequestHandoff(
  requestId: string,
): Promise<ShowtimeDraftContext> {
  const res = await apiRequest<{ data: ShowtimeDraftContext }>(
    `/admin/showtime-requests/${encodeURIComponent(requestId)}/handoff`,
  );
  return res.data;
}

export function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function isSafePosterUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  if (hasControlChar(url)) return false;
  if (url.startsWith('/') && !url.startsWith('//') && !url.includes('\\')) return true;
  return isSafeHttpUrl(url);
}

export function formatIsoDateVi(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')}/${get('month')}/${get('year')}`;
}

export function isSessionExpiredError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.code === 'CSRF_INVALID');
}

export function extractAdminErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.code === 'NETWORK_ERROR') {
      return 'Không thể kết nối máy chủ. Vui lòng thử lại.';
    }
    if (error.code === 'FORBIDDEN') {
      return 'Tài khoản không có quyền thực hiện thao tác quản trị.';
    }
    if (typeof error.details.message === 'string' && error.details.message.trim()) {
      return error.details.message;
    }
  }
  return fallback;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Strict string-based YYYY-MM-DD -> DD/MM/YYYY formatting (never calls `new Date(isoDate)`). */
export function formatCalendarDateVi(isoDate: string): string {
  if (!ISO_DATE_RE.test(isoDate)) return isoDate || '—';
  return formatDate(isoDate);
}

export function formatDateRangeVi(dateFrom: string, dateTo: string): string {
  const start = formatCalendarDateVi(dateFrom);
  const end = formatCalendarDateVi(dateTo);
  return dateFrom === dateTo ? start : `${start} – ${end}`;
}

interface VietnamDateTimeParts {
  date: string;
  time: string;
}

function getVietnamDateTimeParts(iso: string): VietnamDateTimeParts | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    date: `${get('day')}/${get('month')}/${get('year')}`,
    time: `${get('hour')}:${get('minute')}`,
  };
}

/** Formats an ISO timestamp in Asia/Ho_Chi_Minh as `HH:mm, DD/MM/YYYY` (no middle dot). */
export function formatAdminDateTimeVi(iso: string): string {
  const parts = getVietnamDateTimeParts(iso);
  if (!parts) return '—';
  return `${parts.time}, ${parts.date}`;
}

/**
 * Formats an occupied room interval in Asia/Ho_Chi_Minh (+07:00).
 * Overnight slots crossing midnight display both start and end dates.
 */
export function formatOccupiedSlotInterval(slot: {
  startTime: string;
  occupiedUntil: string;
  cleaningMinutes: number;
}): string {
  const start = getVietnamDateTimeParts(slot.startTime);
  const end = getVietnamDateTimeParts(slot.occupiedUntil);
  if (!start || !end) return '—';
  const cleaningLabel = `(gồm ${slot.cleaningMinutes}p dọn)`;
  if (start.date === end.date) {
    return `${start.time} – ${end.time} ${cleaningLabel}, ${start.date}`;
  }
  return `${start.time} (${start.date}) – ${end.time} (${end.date}) ${cleaningLabel}`;
}

export function getShowtimeRequestWarningPill(
  item: Pick<AdminShowtimeRequestItem, 'status' | 'movieStatus' | 'distributorActive'>,
): string | null {
  if (item.status !== 'PENDING' && item.status !== 'ACCEPTED') return null;
  if (item.movieStatus !== 'APPROVED') return 'Phim chưa duyệt';
  if (!item.distributorActive) return 'NPH ngừng hoạt động';
  return null;
}

export function getShowtimeRequestBlockReason(
  item: Pick<
    AdminShowtimeRequestItem,
    'movieStatus' | 'distributorActive' | 'distributorAccountStatus'
  >,
  context: 'REVIEW' | 'SCHEDULE',
): string | null {
  const movieBlocked = item.movieStatus !== 'APPROVED';
  const distributorBlocked = !item.distributorActive;
  if (!movieBlocked && !distributorBlocked) return null;

  const suffix =
    context === 'REVIEW'
      ? 'Không thể chấp nhận yêu cầu này. Bạn vẫn có thể từ chối yêu cầu kèm lý do.'
      : 'Không thể lập lịch suất chiếu cho yêu cầu này cho đến khi phim được duyệt và Nhà phát hành hoạt động trở lại.';

  if (movieBlocked && distributorBlocked) {
    return `Phim không còn ở trạng thái Đã duyệt và Nhà phát hành hiện không còn hoạt động. ${suffix}`;
  }
  if (movieBlocked) {
    const movieNote =
      item.movieStatus === 'REJECTED'
        ? 'Phim đã bị từ chối và không còn ở trạng thái Đã duyệt.'
        : item.movieStatus === 'DRAFT'
          ? 'Phim đang ở trạng thái Bản nháp và chưa được phê duyệt.'
          : 'Phim hiện chưa ở trạng thái Đã duyệt.';
    return `${movieNote} ${suffix}`;
  }
  const distNote =
    item.distributorAccountStatus !== 'ACTIVE'
      ? 'Tài khoản Nhà phát hành hiện đang bị tạm khóa hoặc cấm.'
      : 'Hồ sơ Nhà phát hành hiện không ở trạng thái hoạt động.';
  return `${distNote} ${suffix}`;
}

export function extractShowtimeRequestErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.code === 'NETWORK_ERROR') {
      return 'Không thể kết nối máy chủ. Vui lòng thử lại.';
    }
    if (error.code === 'FORBIDDEN') {
      return 'Tài khoản không có quyền thực hiện thao tác quản trị.';
    }
    if (error.code === 'SHOWTIME_REQUEST_NOT_FOUND' || error.status === 404) {
      return 'Không tìm thấy yêu cầu suất chiếu được chọn.';
    }
    if (error.code === 'ALREADY_REVIEWED') {
      return SHOWTIME_REQUEST_ALREADY_REVIEWED_MESSAGE;
    }
    if (error.code === 'REJECTION_REASON_MANDATORY') {
      return 'Vui lòng nhập lý do từ chối.';
    }
    if (error.code === 'MOVIE_NOT_APPROVED' || error.status === 422) {
      return 'Phim của yêu cầu này hiện không còn ở trạng thái Đã duyệt.';
    }
    if (error.code === 'DISTRIBUTOR_NOT_ACTIVE') {
      return 'Nhà phát hành của phim này hiện không ở trạng thái hoạt động.';
    }
    if (error.code === 'REQUEST_NOT_ACCEPTED') {
      return 'Yêu cầu suất chiếu này hiện không ở trạng thái Đã chấp nhận.';
    }
    if (error.code === 'VALIDATION_ERROR') {
      return 'Dữ liệu gửi lên không hợp lệ. Vui lòng kiểm tra lại.';
    }
  }
  return fallback;
}
