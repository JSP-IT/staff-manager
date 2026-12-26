import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, browser, UNAUTHENTICATED_EVENT } from './api/client.ts';
import type { AuthStatus, Locale, User } from './api/types.ts';
import { useI18n } from './i18n/index.tsx';

interface Auth {
  status: AuthStatus | null;
  user: User | null;
  /** The server could not be reached, so nobody knows whether there is a session. */
  failed: boolean;
  sessionExpired: boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Changes the language and saves it. `fromSuite`: it comes from the suite bar, so the dashboard is not told. */
  setLocale: (l: Locale, fromSuite?: boolean) => Promise<void>;
  /** Settles when the last chosen language is saved; another promise after every change. */
  localeSaved: () => Promise<void>;
  isAdmin: boolean;
}

const AuthContext = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const { setLocale: setUiLocale } = useI18n();
  const ssoOnly = status?.localLogin === false;

  const refresh = useCallback(async () => {
    try {
      const s = await api.get<AuthStatus>('/api/auth/status');
      setStatus(s);
      setFailed(false);
      if (s.user) {
        setSessionExpired(false);
        setUiLocale(s.user.locale);
      }
    } catch {
      setFailed(true);
    }
  }, [setUiLocale]);

  useEffect(() => void refresh(), [refresh]);

  useEffect(() => {
    const onExpired = () => {
      setSessionExpired(true);
      // With single sign-on only, the server tells whether the page goes there by itself.
      if (ssoOnly) void refresh();
      else setStatus((s) => (s ? { ...s, user: null } : s));
    };
    window.addEventListener(UNAUTHENTICATED_EVENT, onExpired);
    return () => window.removeEventListener(UNAUTHENTICATED_EVENT, onExpired);
  }, [refresh, ssoOnly]);

  /** Leaves the pages only when the server has ended the session, so that nobody walks away from an open one. */
  const signOut = useCallback(async () => {
    const { logoutUrl } = await api.post<{ logoutUrl: string | null }>('/api/auth/logout');
    setSessionExpired(false);
    setStatus((s) => (s ? { ...s, user: null, ssoAuto: false, signedOut: ssoOnly } : s));
    if (logoutUrl) browser.go(logoutUrl);
  }, [ssoOnly]);

  const user = status?.user ?? null;
  const signedIn = user !== null;
  const saved = useRef<Promise<void>>(Promise.resolve());
  const localeSaved = useCallback(() => saved.current, []);
  const setLocale = useCallback(
    async (l: Locale, fromSuite = false) => {
      setUiLocale(l);
      if (!signedIn) return;
      setStatus((s) => (s?.user ? { ...s, user: { ...s.user, locale: l } } : s));
      // One at a time, so that the last choice is saved last.
      const save = saved.current.then(() => api.patch('/api/me', { locale: l, ...(fromSuite ? { fromSuite } : {}) })).then(
        () => undefined,
        () => undefined,
      );
      saved.current = save;
      await save;
    },
    [signedIn, setUiLocale],
  );

  return (
    <AuthContext.Provider value={{ status, user, failed, sessionExpired, refresh, signOut, setLocale, localeSaved, isAdmin: user?.role === 'admin' }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): Auth {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
