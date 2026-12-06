import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, UNAUTHENTICATED_EVENT } from './api/client.ts';
import { browser } from './browser.ts';
import type { AuthStatus, Locale, User } from './api/types.ts';
import { useI18n } from './i18n/index.tsx';

interface Auth {
  status: AuthStatus | null;
  user: User | null;
  sessionExpired: boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  setLocale: (l: Locale) => Promise<void>;
  canManage: boolean;
  isAdmin: boolean;
}

const AuthContext = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const i18n = useI18n();
  const setUiLocale = i18n.setLocale;

  const refresh = useCallback(async () => {
    try {
      const s = await api.get<AuthStatus>('/api/auth/status');
      setStatus(s);
      if (s.user) {
        setSessionExpired(false);
        setUiLocale(s.user.locale);
      }
    } catch {
      setStatus({ setupRequired: false, user: null });
    }
  }, [setUiLocale]);

  useEffect(() => {
    void refresh();
    const onExpired = () => {
      setSessionExpired(true);
      setStatus((s) => (s ? { ...s, user: null } : s));
    };
    window.addEventListener(UNAUTHENTICATED_EVENT, onExpired);
    return () => window.removeEventListener(UNAUTHENTICATED_EVENT, onExpired);
  }, [refresh]);

  const signOut = useCallback(async () => {
    const res = await api.post<{ ok: boolean; logoutUrl?: string }>('/api/auth/logout').catch(() => undefined);
    // A single sign-on session also ends at the provider, which then returns to the app.
    if (res?.logoutUrl) {
      browser.assign(res.logoutUrl);
      return;
    }
    setSessionExpired(false);
    setStatus((s) => (s ? { ...s, user: null, ssoAuto: false, signedOut: true } : s));
  }, []);

  const setLocale = useCallback(
    async (l: Locale) => {
      setUiLocale(l);
      if (status?.user) {
        await api.patch('/api/me', { locale: l }).catch(() => undefined);
        setStatus((s) => (s?.user ? { ...s, user: { ...s.user, locale: l } } : s));
      }
    },
    [status?.user, setUiLocale],
  );

  const user = status?.user ?? null;
  return (
    <AuthContext.Provider
      value={{
        status,
        user,
        sessionExpired,
        refresh,
        signOut,
        setLocale,
        canManage: user?.role === 'admin' || user?.role === 'manager',
        isAdmin: user?.role === 'admin',
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): Auth {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
