import { z } from 'zod';
import {
  databaseId,
  fullName,
  password,
  phoneSchema,
  representativeName,
} from './accounts.types.js';
import type { DistributorApprovalStatus, UserRole } from './accounts.types.js';

/** Upper bound on one request; the catalogue is far smaller. */
const MAX_PREFERRED_GENRES = 50;

const nonEmptyBody = (value: object) => Object.keys(value).length > 0;
const EMPTY_BODY = { message: 'at least one field is required' };

// One schema per role, all .strict(), following UC03 step 2 exactly: anything outside the list of a
// role (`email`, `role`, `status`, `taxCode`, `companyName`, `avatarPath`, a field of another role)
// is rejected instead of silently ignored. E-mail and tax code are identity fields (UC03 special
// requirement "Data Integrity").
export const customerProfileInput = z
  .object({
    fullName: fullName.optional(),
    phone: phoneSchema.optional(),
    preferredGenreIds: z.array(databaseId).max(MAX_PREFERRED_GENRES).optional(),
  })
  .strict()
  .refine(nonEmptyBody, EMPTY_BODY);

// UC03: Distributor edits Rep Name and Company Phone (and the avatar).
export const distributorProfileInput = z
  .object({ representativeName: representativeName.optional(), phone: phoneSchema.optional() })
  .strict()
  .refine(nonEmptyBody, EMPTY_BODY);

// UC03: Administrator edits the Display Name (and the avatar).
export const adminProfileInput = z
  .object({ fullName: fullName.optional() })
  .strict()
  .refine(nonEmptyBody, EMPTY_BODY);

// UC03 A2 "validates New Password strength" with the rule of UC01 A2: at least 8 characters, 1
// uppercase letter, 1 number and 1 special character.
export const strongPassword = password.refine(
  (v) => /\p{Lu}/u.test(v) && /[0-9]/.test(v) && /[^\p{L}\p{N}\s]/u.test(v),
  'password too weak',
);

export const changePasswordInput = z
  .object({
    currentPassword: z.string().min(1).max(1024),
    newPassword: strongPassword,
    confirmPassword: z.string(),
  })
  .strict()
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Mật khẩu xác nhận không khớp',
    path: ['confirmPassword'],
  });

export type CustomerProfileInput = z.infer<typeof customerProfileInput>;
export type DistributorProfileUpdate = z.infer<typeof distributorProfileInput>;
export type AdminProfileInput = z.infer<typeof adminProfileInput>;

export interface GenreOption {
  id: string;
  name: string;
}

export interface DistributorProfileView {
  companyName: string;
  representativeName: string;
  taxCode: string;
  approvalStatus: DistributorApprovalStatus;
  /** Only set while REJECTED, so the Distributor can see why. */
  rejectionReason: string | null;
}

/** Everything UC03 shows. Never contains the password hash or the avatar's file path. */
export interface ProfileView {
  id: string;
  role: UserRole;
  email: string;
  fullName: string;
  phone: string | null;
  /** Changes with every upload; null when there is no avatar. Fetch the image from GET /avatar. */
  avatarVersion: string | null;
  createdAt: string;
  distributor: DistributorProfileView | null;
  /** Customer only (input of UC23). */
  preferredGenreIds: string[];
  /** Customer only: the genres a Customer can choose from. */
  genreOptions: GenreOption[];
}
