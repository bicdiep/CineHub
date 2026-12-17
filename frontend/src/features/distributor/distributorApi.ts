import { ApiError, apiRequest } from '../../shared/api/http.js';

export type AgeRating = 'P' | 'T13' | 'T16' | 'T18';
export type DistributorMovieStatus = 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED';
export type ShowtimeRequestStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'SCHEDULED';

export interface GenreOption {
  id: string;
  name: string;
}

export interface DistributorMovie {
  id: string;
  distributorId: string;
  title: string;
  durationMin: number;
  ageRating: AgeRating;
  genreIds: string[];
  genres: string[];
  synopsis: string;
  trailerUrl: string | null;
  posterUrl: string | null;
  status: DistributorMovieStatus;
  rejectionReason: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FilmSubmissionPayload {
  title: string;
  durationMin: number;
  ageRating: AgeRating;
  genreIds: string[];
  synopsis: string;
  trailerUrl: string | null;
  posterUrl: string | null;
  isDraft: boolean;
}

export interface ScheduledShowtimeSlot {
  id: string;
  roomId: string;
  roomName: string;
  screenType: string;
  startTime: string;
  endTime: string;
}

export interface ShowtimeRequestItem {
  id: string;
  movieId: string;
  movieTitle: string;
  dateFrom: string;
  dateTo: string;
  preferredTimes: string[];
  showingsPerDay: number;
  notes: string | null;
  status: ShowtimeRequestStatus;
  rejectReason: string | null;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  createdAt: string;
  scheduledShowtimes?: ScheduledShowtimeSlot[];
}

export interface ShowtimeRequestStatusCounts {
  ALL: number;
  PENDING: number;
  ACCEPTED: number;
  REJECTED: number;
  SCHEDULED: number;
}

export interface ShowtimeRequestPage {
  items: ShowtimeRequestItem[];
  page: number;
  size: number;
  totalItems: number;
  counts: ShowtimeRequestStatusCounts;
}

export interface FetchShowtimeRequestsParams {
  page?: number;
  size?: number;
  status?: 'ALL' | ShowtimeRequestStatus;
  dateFrom?: string;
  dateTo?: string;
}

export interface CreateShowtimeRequestPayload {
  movieId: string;
  preferredStartDate: string;
  preferredEndDate: string;
  preferredTimes: string[];
  screeningsPerDay: number;
  notes: string | null;
}

export function fetchOwnShowtimeRequests(
  params: FetchShowtimeRequestsParams = {},
): Promise<ShowtimeRequestPage> {
  const qs = new URLSearchParams();
  if (params.page !== undefined) qs.set('page', String(params.page));
  if (params.size !== undefined) qs.set('size', String(params.size));
  if (params.status && params.status !== 'ALL') qs.set('status', params.status);
  if (params.dateFrom) qs.set('dateFrom', params.dateFrom);
  if (params.dateTo) qs.set('dateTo', params.dateTo);
  const query = qs.toString();
  return apiRequest<ShowtimeRequestPage>(
    `/distributor/showtime-requests${query ? `?${query}` : ''}`,
  );
}

export function createShowtimeRequest(
  payload: CreateShowtimeRequestPayload,
): Promise<{ requestId: string; status: ShowtimeRequestStatus; request: ShowtimeRequestItem }> {
  return apiRequest<{
    data: { requestId: string; status: ShowtimeRequestStatus; request: ShowtimeRequestItem };
  }>('/distributor/showtime-requests', {
    method: 'POST',
    body: payload,
  }).then((res) => res.data);
}

export function fetchDistributorGenres(): Promise<GenreOption[]> {
  return apiRequest<{ items: GenreOption[] }>('/distributor/genres').then((res) => res.items);
}

export function fetchOwnMovies(): Promise<DistributorMovie[]> {
  return apiRequest<{ items: DistributorMovie[] }>('/distributor/movies').then((res) => res.items);
}

export function fetchOwnMovie(movieId: string): Promise<DistributorMovie> {
  return apiRequest<{ data: DistributorMovie }>(
    `/distributor/movies/${encodeURIComponent(movieId)}`,
  ).then((res) => res.data);
}

/** Sends raw JPG/PNG file (up to 5 MB); server validates magic bytes and returns server posterUrl. */
export function uploadPoster(file: File): Promise<{ posterUrl: string }> {
  return apiRequest<{ data: { posterUrl: string } }>('/distributor/posters', {
    method: 'POST',
    body: file,
  }).then((res) => res.data);
}

export function createDistributorMovie(payload: FilmSubmissionPayload): Promise<DistributorMovie> {
  return apiRequest<{ data: DistributorMovie }>('/distributor/movies', {
    method: 'POST',
    body: payload,
  }).then((res) => res.data);
}

export function updateDistributorMovie(
  movieId: string,
  payload: FilmSubmissionPayload,
): Promise<DistributorMovie> {
  return apiRequest<{ data: DistributorMovie }>(
    `/distributor/movies/${encodeURIComponent(movieId)}`,
    {
      method: 'PUT',
      body: payload,
    },
  ).then((res) => res.data);
}

export function isSessionExpiredError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.code === 'CSRF_INVALID');
}

export function extractDistributorErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.code === 'NETWORK_ERROR') {
      return 'Không thể kết nối máy chủ. Vui lòng thử lại.';
    }
    if (error.code === 'DISTRIBUTOR_NOT_ACTIVE') {
      return 'Tài khoản Nhà phát hành của bạn chưa ở trạng thái Đang hoạt động.';
    }
    if (error.code === 'MOVIE_TITLE_DUPLICATE') {
      return 'Bạn đã có một bộ phim với tên này. Vui lòng chọn tên khác.';
    }
    if (error.code === 'CANNOT_EDIT_LOCKED_MOVIE') {
      return 'Không thể chỉnh sửa phim đang ở trạng thái Chờ duyệt hoặc Đã duyệt.';
    }
    if (error.code === 'MOVIE_NOT_APPROVED') {
      return 'Chỉ được gửi yêu cầu suất chiếu cho phim đã được Quản trị viên phê duyệt.';
    }
    if (error.code === 'DUPLICATE_SHOWTIME_REQUEST') {
      return 'Phim này đã có yêu cầu suất chiếu đang chờ duyệt trùng khoảng ngày.';
    }
    if (error.code === 'PAYLOAD_TOO_LARGE') {
      return 'Ảnh poster vượt quá dung lượng tối đa 5 MB.';
    }
    if (error.code === 'UNSUPPORTED_MEDIA_TYPE' || error.code === 'INVALID_POSTER') {
      return 'Ảnh poster không hợp lệ. Chỉ chấp nhận JPG hoặc PNG tối đa 5 MB.';
    }
    if (typeof error.details.message === 'string' && error.details.message.trim()) {
      return error.details.message;
    }
  }
  return fallback;
}
