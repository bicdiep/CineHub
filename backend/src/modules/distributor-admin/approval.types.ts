import type { PoolClient } from 'pg';
import { z } from 'zod';

export const DISTRIBUTOR_APPROVAL_STATUSES = ['PENDING_APPROVAL', 'ACTIVE', 'REJECTED'] as const;
export type DistributorApprovalStatus = (typeof DISTRIBUTOR_APPROVAL_STATUSES)[number];

export const FILM_APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type FilmApprovalStatus = (typeof FILM_APPROVAL_STATUSES)[number];

export const REVIEW_ACTIONS = ['APPROVE', 'REJECT'] as const;
export type ReviewAction = (typeof REVIEW_ACTIONS)[number];

export const SHOWTIME_REQUEST_STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED', 'SCHEDULED'] as const;
export type ShowtimeRequestStatus = (typeof SHOWTIME_REQUEST_STATUSES)[number];

export const SHOWTIME_REQUEST_REVIEW_ACTIONS = ['ACCEPT', 'REJECT'] as const;
export type ShowtimeRequestReviewAction = (typeof SHOWTIME_REQUEST_REVIEW_ACTIONS)[number];

export const MOVIE_ALL_STATUSES = ['DRAFT', 'PENDING', 'APPROVED', 'REJECTED'] as const;
export type MovieAllStatus = (typeof MOVIE_ALL_STATUSES)[number];

export const USER_ACCOUNT_STATUSES = ['ACTIVE', 'SUSPENDED', 'BANNED'] as const;
export type UserAccountStatus = (typeof USER_ACCOUNT_STATUSES)[number];

export const ROOM_SCREEN_TYPES = ['2D', '3D', 'IMAX'] as const;
export type RoomScreenType = (typeof ROOM_SCREEN_TYPES)[number];

export const LINKED_SHOWTIME_STATUSES = ['SCHEDULED', 'CANCELLED'] as const;
export type LinkedShowtimeStatus = (typeof LINKED_SHOWTIME_STATUSES)[number];

export const DEFAULT_APPROVAL_PAGE_SIZE = 20;

export interface DateRange {
  /** Cinema-local start date (YYYY-MM-DD, inclusive, Asia/Ho_Chi_Minh). */
  dateFrom: string;
  /** Cinema-local end date (YYYY-MM-DD, inclusive, Asia/Ho_Chi_Minh). */
  dateTo: string;
}

export interface AdminActor {
  userId: string;
}

/** SAD v1.1 §4.0 Shared Types: standard pagination input (page >= 1, size = 20 by default). */
export interface PageRequest {
  page: number;
  size: number;
}

/** SAD v1.1 §4.0 Shared Types: standard paged result wrapper. */
export interface Page<T> {
  items: T[];
  page: number;
  size: number;
  totalItems: number;
}

/** Paged approval list carrying per-status tab badges alongside SAD Page<T> fields. */
export interface ApprovalPage<T, C> extends Page<T> {
  counts: C;
}

/**
 * SAD v1.1 §4.0, §4.1, §4.4 D2: Required gateway owned by Accounts & Permissions
 * (`DistributorStatusService`). Persists DistributorApprovalStatus inside caller `tx`.
 */
export interface IAccountsDistributorAdmin {
  setDistributorStatus(
    distributorId: string,
    decision: ReviewAction,
    reviewerId: string,
    reason: string | null,
    tx: PoolClient,
  ): Promise<{
    approvalStatus: Exclude<DistributorApprovalStatus, 'PENDING_APPROVAL'>;
    reviewedAt: Date;
  }>;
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
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
  reviewedAt: string | null;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
  createdAt: string;
}

/**
 * SAD v1.1 §4.4.1: Movie.releaseDate is intentionally omitted from UC16 DTOs and UI.
 */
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
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
  reviewedAt: string | null;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
  createdAt: string;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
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

/**
 * SAD v1.1 §4.0 & §4.4: Administrator view of a distributor showtime request (UC19).
 * Movie.releaseDate is intentionally omitted per SAD §4.4.1.
 */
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
  distributorAccountStatus: UserAccountStatus;
  distributorActive: boolean;
  /** Cinema-local start date (YYYY-MM-DD, DATE column without TZ shift). */
  dateFrom: string;
  /** Cinema-local end date (YYYY-MM-DD, DATE column without TZ shift). */
  dateTo: string;
  preferredTimes: string[];
  screeningsPerDay: number;
  notes: string | null;
  status: ShowtimeRequestStatus;
  rejectionReason: string | null;
  reviewedBy: string | null;
  reviewedByName: string | null;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
  reviewedAt: string | null;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
  createdAt: string;
  scheduledShowtimeCount: number;
}

export interface OccupiedSlotView {
  showtimeId: string;
  movieId: string;
  movieTitle: string;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
  startTime: string;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh), excluding cleaning buffer. */
  filmEndTime: string;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh), including cleaning buffer. */
  occupiedUntil: string;
  cleaningMinutes: number;
}

export interface RoomAvailabilityView {
  roomId: string;
  roomName: string;
  screenType: RoomScreenType;
  slots: OccupiedSlotView[];
  totalSlotsInRange: number;
  truncated: boolean;
}

export interface LinkedShowtimeItem {
  id: string;
  roomId: string;
  roomName: string;
  screenType: RoomScreenType;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
  startTime: string;
  /** ISO 8601 timestamp with +07:00 offset (Asia/Ho_Chi_Minh). */
  endTime: string;
  cleaningMinutes: number;
  status: LinkedShowtimeStatus;
}

export interface AdminShowtimeRequestDetail extends AdminShowtimeRequestItem {
  cleaningMinutesDefault: number;
  roomAvailability: RoomAvailabilityView[];
  scheduledShowtimes: LinkedShowtimeItem[];
}

/**
 * SAD v1.1 §4.5.4: Read-only draft context returned when handing off an ACCEPTED UC19
 * showtime request into UC20 scheduling (without persisting any showtime rows).
 */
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

export interface ReviewDecisionInput {
  action: ReviewAction;
  reason?: string | null;
}

export interface ValidatedReviewDecision {
  action: ReviewAction;
  rejectionReason: string | null;
}

export interface ShowtimeRequestDecisionInput {
  action: ShowtimeRequestReviewAction;
  reason?: string | null;
}

export interface ValidatedShowtimeRequestDecision {
  action: ShowtimeRequestReviewAction;
  rejectionReason: string | null;
}

export type ApprovalErrorCode =
  | 'VALIDATION_ERROR'
  | 'REJECTION_REASON_MANDATORY'
  | 'DISTRIBUTOR_NOT_ACTIVE'
  | 'DISTRIBUTOR_NOT_FOUND'
  | 'MOVIE_NOT_FOUND'
  | 'ALREADY_REVIEWED'
  | 'SHOWTIME_REQUEST_NOT_FOUND'
  | 'MOVIE_NOT_APPROVED'
  | 'REQUEST_NOT_ACCEPTED';

export class ApprovalError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApprovalErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ApprovalError';
  }
}

export const listDistributorsQuerySchema = z
  .object({
    status: z.enum(DISTRIBUTOR_APPROVAL_STATUSES).default('PENDING_APPROVAL'),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    size: z.coerce.number().int().min(1).max(100).default(DEFAULT_APPROVAL_PAGE_SIZE),
  })
  .strict();

export const listMoviesQuerySchema = z
  .object({
    status: z.enum(FILM_APPROVAL_STATUSES).default('PENDING'),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    size: z.coerce.number().int().min(1).max(100).default(DEFAULT_APPROVAL_PAGE_SIZE),
  })
  .strict();

export const listShowtimeRequestsQuerySchema = z
  .object({
    status: z.enum(SHOWTIME_REQUEST_STATUSES).default('PENDING'),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    size: z.coerce.number().int().min(1).max(100).default(DEFAULT_APPROVAL_PAGE_SIZE),
  })
  .strict();

export const reviewDecisionBodySchema = z
  .object({
    action: z.enum(REVIEW_ACTIONS),
    reason: z.string().max(2000).nullable().optional(),
  })
  .strict();

export const showtimeRequestDecisionBodySchema = z
  .object({
    action: z.enum(SHOWTIME_REQUEST_REVIEW_ACTIONS),
    reason: z.string().max(2000).nullable().optional(),
  })
  .strict();
