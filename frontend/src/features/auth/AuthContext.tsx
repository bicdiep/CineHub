import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import * as api from './authApi.js';
import type { HeaderProfile, Session } from './authApi.js';

interface AuthValue {
  session: Session | null;
  loading: boolean;
  signIn: (email: string, password: string, rememberMe: boolean) => Promise<Session>;
  signOut: () => Promise<void>;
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

  // UC24: clear client state even if the request fails (cookie may already be invalid).
  const signOut = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setSession(null);
    }
  }, []);

  const clearSession = useCallback(() => {
    setSession(null);
  }, []);

  const updateHeaderProfile = useCallback((profile: HeaderProfile) => {
    setSession((s) => s && { ...s, ...profile });
  }, []);

  const value = useMemo(
    () => ({ session, loading, signIn, signOut, clearSession, updateHeaderProfile }),
    [session, loading, signIn, signOut, clearSession, updateHeaderProfile],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
