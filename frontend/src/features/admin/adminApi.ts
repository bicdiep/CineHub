import { ApiError, apiRequest } from '../../shared/api/http.js';

export type DistributorApprovalStatus = 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED';
export type FilmApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type ReviewAction = 'APPROVE' | 'REJECT';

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

export interface AdminToastMessage {
  variant: 'error' | 'success' | 'warning' | 'info';
  message: string;
}

export const ADMIN_PAGE_SIZE = 20;

export const ALREADY_REVIEWED_MESSAGE =
  'Hồ sơ này đã được một Quản trị viên khác xử lý. Danh sách đã được làm mới.';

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
