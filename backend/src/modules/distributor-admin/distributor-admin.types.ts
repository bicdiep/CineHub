import { z } from 'zod';

export const DISTRIBUTOR_APPROVAL_STATUSES = ['PENDING_APPROVAL', 'ACTIVE', 'REJECTED'] as const;
export type DistributorApprovalStatus = (typeof DISTRIBUTOR_APPROVAL_STATUSES)[number];

export const FILM_APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type FilmApprovalStatus = (typeof FILM_APPROVAL_STATUSES)[number];

export const REVIEW_ACTIONS = ['APPROVE', 'REJECT'] as const;
export type ReviewAction = (typeof REVIEW_ACTIONS)[number];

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

export interface AdminMovieItem {
  id: string;
  distributorId: string;
  distributorName: string;
  distributorEmail: string;
  title: string;
  synopsis: string;
  durationMin: number;
  releaseDate: string;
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

export interface PaginatedResult<T, C> {
  data: T[];
  meta: {
    page: number;
    limit: number;
    total: number;
  };
  counts: C;
}

export interface ReviewDecisionInput {
  action: ReviewAction;
  reason?: string | null;
}

export type DistributorAdminErrorCode =
  | 'VALIDATION_ERROR'
  | 'REJECTION_REASON_MANDATORY'
  | 'DISTRIBUTOR_NOT_ACTIVE'
  | 'DISTRIBUTOR_NOT_FOUND'
  | 'MOVIE_NOT_FOUND'
  | 'ALREADY_REVIEWED';

export class DistributorAdminError extends Error {
  constructor(
    readonly status: number,
    readonly code: DistributorAdminErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DistributorAdminError';
  }
}

export const listDistributorsQuerySchema = z.object({
  status: z.enum(DISTRIBUTOR_APPROVAL_STATUSES).default('PENDING_APPROVAL'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const listMoviesQuerySchema = z.object({
  status: z.enum(FILM_APPROVAL_STATUSES).default('PENDING'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const reviewDecisionBodySchema = z
  .object({ action: z.enum(REVIEW_ACTIONS), reason: z.string().max(2000).nullable().optional() })
  .strict();
