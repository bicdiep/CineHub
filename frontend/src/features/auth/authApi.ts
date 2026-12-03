import { apiRequest, setCsrfToken } from '../../shared/api/http.js';

export type Role = 'CUSTOMER' | 'DISTRIBUTOR' | 'ADMIN';
export type DistributorStatus = 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED';

export interface Session {
  userId: string;
  email: string | null; // /auth/me does not return the e-mail
  role: Role;
  distributorStatus: DistributorStatus | null;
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

export async function login(
  email: string,
  password: string,
  rememberMe: boolean,
): Promise<Session> {
  const r = await apiRequest<{
    user: { id: string; email: string; role: Role };
    csrfToken: string;
    distributorStatus: DistributorStatus | null;
  }>('/auth/login', { method: 'POST', body: { email, password, rememberMe } });
  setCsrfToken(r.csrfToken);
  return {
    userId: r.user.id,
    email: r.user.email,
    role: r.user.role,
    distributorStatus: r.distributorStatus,
  };
}

/** Restores the session after a page reload; resolves null when there is no valid cookie. */
export async function fetchSession(): Promise<Session | null> {
  try {
    const r = await apiRequest<{
      userId: string;
      role: Role;
      distributorStatus: DistributorStatus | null;
      csrfToken: string;
    }>('/auth/me');
    setCsrfToken(r.csrfToken);
    // /auth/me does not return the e-mail, so read it from the profile (best effort: the header
    // falls back to a generic label if this fails).
    const email = await apiRequest<{ profile: { email: string } }>('/profile').then(
      (p) => p.profile.email,
      () => null,
    );
    return { userId: r.userId, email, role: r.role, distributorStatus: r.distributorStatus };
  } catch {
    return null;
  }
}

export async function logout(): Promise<void> {
  try {
    await apiRequest('/auth/logout', { method: 'POST' });
  } finally {
    setCsrfToken(null);
  }
}
