import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { navigate } from '../../app/router.js';
import * as api from './authApi.js';
import type { HeaderProfile, Session } from './authApi.js';

/** A short message for the whole app (shown as a toast), e.g. "Bạn đã đăng xuất." (UC24). */
export interface Notice {
  variant: 'success' | 'error';
  message: string;
}

interface AuthValue {
  session: Session | null;
  loading: boolean;
  signIn: (email: string, password: string, rememberMe: boolean) => Promise<Session>;
  /**
   * UC24: ends the session on the server, then clears the user data and opens `redirectTo`.
   * Rejects when the session could not be ended (e.g. offline): nothing is cleared then.
   */
  signOut: (redirectTo?: string) => Promise<void>;
  notice: Notice | null;
  showNotice: (variant: Notice['variant'], message: string) => void;
  dismissNotice: () => void;
  clearSession: () => void;
  /** UC03: keeps the name and avatar of the header in step with a saved profile. */
  updateHeaderProfile: (profile: HeaderProfile) => void;
}

const AuthContext = createContext<AuthValue | null>(null);

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice | null>(null);
  const showNotice = useCallback(
    (variant: Notice['variant'], message: string) => setNotice({ variant, message }),
    [],
  );
  const dismissNotice = useCallback(() => setNotice(null), []);

  useEffect(() => {
    let active = true;
    api.fetchSession().then((s) => {
      if (!active) return;
      setSession(s);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string, rememberMe: boolean) => {
    const s = await api.login(email, password, rememberMe);
    setSession(s);
    return s;
  }, []);

  // UC24: the client state is cleared only once the session is really gone (success, or already
  // revoked/expired). A failed request leaves the user signed in so they can try again (A2).
  const signOut = useCallback(async (redirectTo?: string) => {
    await api.logout();
    // Same synchronous block: the page is already `redirectTo` when the guests' view renders, so a
    // protected page cannot bounce the user to /login first.
    if (redirectTo) navigate(redirectTo, true);
    setSession(null);
  }, []);

  const clearSession = useCallback(() => {
    setSession(null);
  }, []);

  const updateHeaderProfile = useCallback((profile: HeaderProfile) => {
    setSession((s) => s && { ...s, ...profile });
  }, []);

  const value = useMemo(
    () => ({
      session,
      loading,
      signIn,
      signOut,
      notice,
      showNotice,
      dismissNotice,
      clearSession,
      updateHeaderProfile,
    }),
    [
      session,
      loading,
      signIn,
      signOut,
      notice,
      showNotice,
      dismissNotice,
      clearSession,
      updateHeaderProfile,
    ],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
