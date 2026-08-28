'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type {
  AuthSessionResponse,
  CurrentUserResponse,
  LoginRequest,
  PendingVerificationResponse,
  PublicUser,
  RegisterRequest,
  StorageUsage,
} from '@sfs/contracts';
import {
  apiRequest,
  restoreSession,
  setAccessToken,
  setSessionExpiredHandler,
} from './api-client';

/**
 * Session state for the whole app.
 *
 * On mount it tries to restore a session from the refresh cookie before
 * rendering anything that depends on being signed in — otherwise a reload of
 * the dashboard would flash the sign-in page for anyone who is already
 * authenticated.
 */

interface AuthState {
  status: 'loading' | 'authenticated' | 'anonymous';
  user: PublicUser | null;
  storage: StorageUsage | null;
  signIn: (credentials: LoginRequest) => Promise<void>;
  /**
   * Creates the account. Deliberately does not sign anyone in: the API answers
   * with what to do next, which is to go and read an email.
   */
  signUp: (details: RegisterRequest) => Promise<PendingVerificationResponse>;
  /** Exchanges the emailed code for a session. */
  verifyEmail: (email: string, code: string) => Promise<void>;
  resendCode: (email: string) => Promise<PendingVerificationResponse>;
  signOut: () => Promise<void>;
  /** Adopts a profile the API has just returned, without a second round trip. */
  replaceUser: (user: PublicUser) => void;
  /** Re-reads quota after files are added or removed. */
  refreshUsage: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [status, setStatus] = useState<AuthState['status']>('loading');
  const [user, setUser] = useState<PublicUser | null>(null);
  const [storage, setStorage] = useState<StorageUsage | null>(null);

  const loadCurrentUser = useCallback(async () => {
    const current = await apiRequest<CurrentUserResponse>('/api/v1/auth/me');
    setUser(current.user);
    setStorage(current.storage);
  }, []);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const restored = await restoreSession();
      if (cancelled) return;

      if (!restored) {
        setStatus('anonymous');
        return;
      }

      try {
        await loadCurrentUser();
        if (!cancelled) setStatus('authenticated');
      } catch {
        if (!cancelled) setStatus('anonymous');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [loadCurrentUser]);

  /**
   * Reacts to a session that has expired while the app was open.
   *
   * Distinct from `signOut`: the server has already stopped honouring this
   * session, so there is nothing to revoke — only local state to clear and a
   * person to send somewhere useful.
   */
  useEffect(() => {
    setSessionExpiredHandler(() => {
      setAccessToken(null);
      setUser(null);
      setStorage(null);
      setStatus('anonymous');
      router.replace('/login?reason=session-expired');
    });

    return () => setSessionExpiredHandler(null);
  }, [router]);

  const adoptSession = useCallback(
    async (session: AuthSessionResponse) => {
      setAccessToken(session.accessToken);
      setUser(session.user);
      setStatus('authenticated');
      await loadCurrentUser();
    },
    [loadCurrentUser],
  );

  const signIn = useCallback(
    async (credentials: LoginRequest) => {
      const session = await apiRequest<AuthSessionResponse>('/api/v1/auth/login', {
        method: 'POST',
        body: credentials,
        authenticated: false,
      });
      await adoptSession(session);
    },
    [adoptSession],
  );

  const signUp = useCallback(
    (details: RegisterRequest) =>
      apiRequest<PendingVerificationResponse>('/api/v1/auth/register', {
        method: 'POST',
        body: details,
        authenticated: false,
      }),
    [],
  );

  const verifyEmail = useCallback(
    async (email: string, code: string) => {
      const session = await apiRequest<AuthSessionResponse>('/api/v1/auth/verify-email', {
        method: 'POST',
        body: { email, code },
        authenticated: false,
      });
      await adoptSession(session);
    },
    [adoptSession],
  );

  const resendCode = useCallback(
    (email: string) =>
      apiRequest<PendingVerificationResponse>('/api/v1/auth/verify-email/resend', {
        method: 'POST',
        body: { email },
        authenticated: false,
      }),
    [],
  );

  const signOut = useCallback(async () => {
    try {
      await apiRequest<void>('/api/v1/auth/logout', { method: 'POST' });
    } finally {
      // Local state is cleared even if the network call failed: the user asked
      // to be signed out, and leaving them looking signed in is the worse
      // outcome. The server-side session expires on its own regardless.
      setAccessToken(null);
      setUser(null);
      setStorage(null);
      setStatus('anonymous');
      router.push('/login');
    }
  }, [router]);

  const refreshUsage = useCallback(async () => {
    try {
      await loadCurrentUser();
    } catch {
      // Quota is informational; a failure to refresh it must not interrupt
      // whatever the user was doing.
    }
  }, [loadCurrentUser]);

  const value = useMemo<AuthState>(
    () => ({
      status,
      user,
      storage,
      signIn,
      signUp,
      verifyEmail,
      resendCode,
      signOut,
      replaceUser: setUser,
      refreshUsage,
    }),
    [status, user, storage, signIn, signUp, verifyEmail, resendCode, signOut, refreshUsage],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
