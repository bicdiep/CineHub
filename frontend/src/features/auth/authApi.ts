import { ApiError, apiRequest, setCsrfToken } from '../../shared/api/http.js';

export type Role = 'CUSTOMER' | 'DISTRIBUTOR' | 'ADMIN';
export type DistributorStatus = 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED';

export interface Session {
  userId: string;
  email: string | null; // /auth/me does not return the e-mail
  /** Shown in the header; null when the profile could not be read. */
  displayName: string | null;
  avatarVersion: string | null;
  role: Role;
  distributorStatus: DistributorStatus | null;
  /** UC02 A2: why a REJECTED Distributor was rejected; null otherwise. */
  distributorRejectionReason: string | null;
}

export interface CustomerForm {
  fullName: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
}
export interface DistributorForm extends CustomerForm {
  companyName: string;
  representativeName: string;
  taxCode: string;
}

export const registerCustomer = (form: CustomerForm) =>
  apiRequest('/auth/register/customer', { method: 'POST', body: form });

export const registerDistributor = (form: DistributorForm) =>
  apiRequest('/auth/register/distributor', { method: 'POST', body: form });

export type HeaderProfile = Pick<Session, 'displayName' | 'avatarVersion'>;

interface ProfileSummary {
  email: string;
  fullName: string;
  avatarVersion: string | null;
  distributor: { representativeName: string } | null;
}

/** What the header shows of a profile. A Distributor is known by the representative's name. */
export const headerProfile = (p: Omit<ProfileSummary, 'email'>): HeaderProfile => ({
  displayName: p.distributor?.representativeName || p.fullName,
  avatarVersion: p.avatarVersion,
});

/** Best effort: the header falls back to the e-mail or a generic label if this fails. */
const readOwnProfile = () =>
  apiRequest<{ profile: ProfileSummary }>('/profile').then(
    (r) => ({ email: r.profile.email, ...headerProfile(r.profile) }),
    () => null,
  );

export async function login(
  email: string,
  password: string,
  rememberMe: boolean,
): Promise<Session> {
  const r = await apiRequest<{
    user: { id: string; email: string; role: Role };
    csrfToken: string;
    distributorStatus: DistributorStatus | null;
    distributorRejectionReason?: string | null;
  }>('/auth/login', { method: 'POST', body: { email, password, rememberMe } });
  setCsrfToken(r.csrfToken);
  const own = await readOwnProfile();
  return {
    userId: r.user.id,
    email: r.user.email,
    displayName: own?.displayName ?? null,
    avatarVersion: own?.avatarVersion ?? null,
    role: r.user.role,
    distributorStatus: r.distributorStatus,
    distributorRejectionReason: r.distributorRejectionReason ?? null,
  };
}

/** Restores the session after a page reload; resolves null when there is no valid cookie. */
export async function fetchSession(): Promise<Session | null> {
  try {
    const r = await apiRequest<{
      userId: string;
      role: Role;
      distributorStatus: DistributorStatus | null;
      distributorRejectionReason?: string | null;
      csrfToken: string;
    }>('/auth/me');
    setCsrfToken(r.csrfToken);
    // /auth/me returns neither the e-mail nor the avatar, so read them from the profile.
    const own = await readOwnProfile();
    return {
      userId: r.userId,
      email: own?.email ?? null,
      displayName: own?.displayName ?? null,
      avatarVersion: own?.avatarVersion ?? null,
      role: r.role,
      distributorStatus: r.distributorStatus,
      distributorRejectionReason: r.distributorRejectionReason ?? null,
    };
  } catch {
    return null;
  }
}

/**
 * UC24. Resolves when the session is gone: revoked now, or already revoked/expired (A1: the API
 * answers 401 before it checks CSRF, so a 401 means there is no live session any more). Any other
 * failure rejects and the user stays signed in (A2): offline, server error, and also 403
 * CSRF_INVALID, which only happens while the session is still alive in the database.
 */
export async function logout(): Promise<void> {
  try {
    await apiRequest('/auth/logout', { method: 'POST' });
  } catch (error) {
    const alreadyEnded = error instanceof ApiError && error.status === 401;
    if (!alreadyEnded) throw error;
  }
  setCsrfToken(null);
}
