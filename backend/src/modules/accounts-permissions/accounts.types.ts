import type { PoolClient } from 'pg';
import { z } from 'zod';

export const USER_ROLES = ['CUSTOMER', 'DISTRIBUTOR', 'ADMIN'] as const;
export type UserRole = (typeof USER_ROLES)[number];
// Mirrors distributor_profiles.approval_status (db/migrations/001).
export type DistributorApprovalStatus = 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED';

// PostgreSQL BIGINT identifiers cross JSON boundaries as decimal strings.
// The refinement also runs when the regex has already failed, so it must not call BigInt() on
// input that is not a number: that would throw (a 500) instead of a validation error (a 400).
const DATABASE_ID = /^[1-9]\d{0,18}$/;
export const databaseId = z
  .string()
  .regex(DATABASE_ID)
  .refine((v) => !DATABASE_ID.test(v) || BigInt(v) <= 9223372036854775807n);

export const email = z.string().trim().toLowerCase().max(254).email();

// bcrypt only hashes the first 72 BYTES; longer input is silently truncated, so reject it.
export const password = z
  .string()
  .min(8)
  .refine((v) => Buffer.byteLength(v, 'utf8') <= 72, 'password exceeds 72 bytes');

// UC01 A2 / UC03 A2: at least 8 characters, 1 uppercase letter, 1 number and 1 special character.
// Used by registration AND change password, so the two can never drift apart (bug B001).
export const strongPassword = password.refine(
  (v) => /\p{Lu}/u.test(v) && /[0-9]/.test(v) && /[^\p{L}\p{N}\s]/u.test(v),
  'password too weak',
);

export const fullName = z.string().trim().min(1).max(255);
export const companyName = z.string().trim().min(1).max(255);
export const representativeName = z.string().trim().min(1).max(255);
// distributor_profiles.tax_code CHECK (tax_code ~ '^[0-9-]+$'); the length cap is an API-side limit.
const taxCode = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .regex(/^[0-9-]+$/);

// Mirrors users.phone CHECK (phone ~ '^0[0-9]{9}$') in db/migrations/001, so a value that passes
// validation can never violate the constraint (that would surface as a 500).
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^0[0-9]{9}$/, 'Số điện thoại không hợp lệ');

// .strict(): a body carrying `role`, `status`, ... is rejected rather than silently ignored.

export const registerCustomerInput = z
  .object({
    email,
    password: strongPassword,
    confirmPassword: z.string(),
    fullName,
    phone: phoneSchema, // Bổ sung theo Vision F1.1
  })
  .strict()
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Mật khẩu xác nhận không khớp',
    path: ['confirmPassword'],
  });

export const registerDistributorInput = z
  .object({
    email,
    password: strongPassword,
    confirmPassword: z.string(),
    fullName,
    phone: phoneSchema, // Bổ sung theo Vision F1.1
    companyName,
    representativeName,
    taxCode,
  })
  .strict()
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Mật khẩu xác nhận không khớp',
    path: ['confirmPassword'],
  });
export const loginInput = z
  .object({ email, password: z.string().min(1).max(1024), rememberMe: z.boolean().optional() })
  .strict();

/** Verified identity. Structurally compatible with booking-ticketing's CustomerSession. */
export interface AuthContext {
  userId: string;
  jti: string;
  role: UserRole;
  distributorStatus: DistributorApprovalStatus | null;
  /** The reviewer's reason; only set while distributorStatus is REJECTED (UC02 A2). Optional so other modules' fixtures need no change. */
  distributorRejectionReason?: string | null;
}

/** UC02 A2: the reason is shown to a rejected Distributor only, never kept for other states. */
export const rejectionReasonFor = (
  status: DistributorApprovalStatus | null | undefined,
  reason: string | null | undefined,
): string | null => (status === 'REJECTED' ? (reason ?? null) : null);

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
  /** Only set while distributorStatus is REJECTED (UC02 A2). */
  distributorRejectionReason: string | null;
}

export interface AccountsConfig {
  jwtSecret: string;
  jwtIssuer: string;
  jwtAudience: string;
  csrfSecret: string;
  sessionTtlSeconds: number;
  /** Remember Me session length (UC02); falls back to 30 days when unset. */
  rememberMeTtlSeconds?: number;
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
