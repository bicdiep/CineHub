import { apiRequest, apiUrl } from '../../shared/api/http.js';
import type { DistributorStatus, Role } from './authApi.js';

export interface GenreOption {
  id: string;
  name: string;
}

export interface Profile {
  id: string;
  role: Role;
  email: string;
  fullName: string;
  phone: string | null;
  /** Changes with every upload; null when the user has no avatar. */
  avatarVersion: string | null;
  createdAt: string;
  distributor: {
    companyName: string;
    representativeName: string;
    taxCode: string;
    approvalStatus: DistributorStatus;
    rejectionReason: string | null;
  } | null;
  /** Customer only (input of UC23). */
  preferredGenreIds: string[];
  genreOptions: GenreOption[];
}

/** The fields the API accepts for PATCH /profile; which ones depends on the role. */
export interface ProfileChanges {
  fullName?: string;
  phone?: string;
  representativeName?: string;
  preferredGenreIds?: string[];
}

export interface PasswordForm {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export const getProfile = () => apiRequest<{ profile: Profile }>('/profile').then((r) => r.profile);

export const updateProfile = (changes: ProfileChanges) =>
  apiRequest<{ profile: Profile }>('/profile', { method: 'PATCH', body: changes }).then(
    (r) => r.profile,
  );

/** Sends the file itself (JPG, PNG or WEBP); the server checks the real content, not the name. */
export const uploadAvatar = (file: File) =>
  apiRequest<{ avatarVersion: string }>('/profile/avatar', { method: 'PUT', body: file });

export const removeAvatar = () => apiRequest<void>('/profile/avatar', { method: 'DELETE' });

export const changePassword = (form: PasswordForm) =>
  apiRequest<void>('/profile/password', { method: 'POST', body: form });

/**
 * Public URL of any user's avatar, so other people can see it too (not only the owner).
 * `version` busts the browser cache: it changes whenever a new image is uploaded.
 */
export const avatarSrc = (userId: string, version: string) =>
  `${apiUrl(`/profile/avatar/${encodeURIComponent(userId)}`)}?v=${encodeURIComponent(version)}`;
