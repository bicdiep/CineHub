import type { PoolClient } from 'pg';
import { z } from 'zod';

export const USER_ROLES = ['CUSTOMER', 'DISTRIBUTOR', 'ADMIN'] as const;
export type UserRole = (typeof USER_ROLES)[number];
// Mirrors distributor_profiles.approval_status (db/migrations/001).
export type DistributorApprovalStatus = 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED';

// PostgreSQL BIGINT identifiers cross JSON boundaries as decimal strings.
export const databaseId = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine((v) => BigInt(v) <= 9223372036854775807n);

const email = z.string().trim().toLowerCase().max(254).email();

// bcrypt only hashes the first 72 BYTES; longer input is silently truncated, so reject it.
const password = z
  .string()
  .min(8)
  .refine((v) => Buffer.byteLength(v, 'utf8') <= 72, 'password exceeds 72 bytes');

const fullName = z.string().trim().min(1).max(255);
const companyName = z.string().trim().min(1).max(255);
const representativeName = z.string().trim().min(1).max(255);
// distributor_profiles.tax_code CHECK (tax_code ~ '^[0-9-]+$'); the length cap is an API-side limit.
const taxCode = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .regex(/^[0-9-]+$/);

// .strict(): a body carrying `role`, `status`, ... is rejected rather than silently ignored.
export const registerCustomerInput = z.object({ email, password, fullName }).strict();
export const registerDistributorInput = z
  .object({ email, password, fullName, companyName, representativeName, taxCode })
  .strict();
export const loginInput = z.object({ email, password: z.string().min(1).max(1024) }).strict();

/** Verified identity. Structurally compatible with booking-ticketing's CustomerSession. */
export interface AuthContext {
  userId: string;
  jti: string;
  role: UserRole;
  distributorStatus: DistributorApprovalStatus | null;
}

export interface PublicUser {
  id: string;
  email: string;
  role: UserRole;
}

export interface LoginResult {
  token: string;
  expiresAt: Date;
  csrfToken: string;
  user: PublicUser;
  /** Only set for DISTRIBUTOR accounts. Anything other than ACTIVE means restricted features. */
  distributorStatus: DistributorApprovalStatus | null;
}

export interface AccountsConfig {
  jwtSecret: string;
  jwtIssuer: string;
  jwtAudience: string;
  csrfSecret: string;
  sessionTtlSeconds: number;
  bcryptCost: number;
}

/**
 * Implemented by SeatHoldingService (booking-ticketing). Logout calls it on the SAME client,
 * after locking sessions(jti) FOR UPDATE and before revoking; it never begins or commits.
 */
export interface SessionRevocationHook {
  releaseHoldsOfSession(jti: string, tx: PoolClient): Promise<void>;
}

export class AccountsError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}
