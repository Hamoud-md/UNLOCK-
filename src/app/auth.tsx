import type { Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from '../infrastructure/supabase/client';

interface AuthState {
  available: boolean;
  loading: boolean;
  session: Session | null;
  email: string | null;
  /** True when a previously valid session ended without an explicit sign-out (expiry / revocation). */
  expired: boolean;
  signIn(email: string, password: string): Promise<string | null>;
  signUp(email: string, password: string): Promise<{ error: string | null; needsConfirmation: boolean }>;
  signOut(): Promise<void>;
  clearExpired(): void;
}

const Ctx = createContext<AuthState | null>(null);

const friendly = (m: string) =>
  /invalid login/i.test(m)
    ? 'Email or password is incorrect.'
    : /already registered/i.test(m)
      ? 'An account already exists for this email. Sign in instead.'
      : /password/i.test(m)
        ? 'Password too weak: use at least 8 characters.'
        : /fetch|network/i.test(m)
          ? 'Network unavailable. Try again when you are back online.'
          : /rate/i.test(m)
            ? 'Too many attempts. Wait a moment and retry.'
            : 'Authentication failed. Please retry.';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(!!supabase);
  const [expired, setExpired] = useState(false);
  const explicitSignOut = useRef(false);

  useEffect(() => {
    if (!supabase) return;
    let alive = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!alive) return;
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      setSession((prev) => {
        if (event === 'SIGNED_OUT' && prev && !explicitSignOut.current) setExpired(true);
        return s;
      });
      if (event === 'SIGNED_IN') setExpired(false);
      explicitSignOut.current = false;
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      available: !!supabase,
      loading,
      session,
      email: session?.user.email ?? null,
      expired,
      async signIn(email, password) {
        if (!supabase) return 'Cloud mode is not configured.';
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        return error ? friendly(error.message) : null;
      },
      async signUp(email, password) {
        if (!supabase) return { error: 'Cloud mode is not configured.', needsConfirmation: false };
        const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } });
        if (error) return { error: friendly(error.message), needsConfirmation: false };
        return { error: null, needsConfirmation: !data.session };
      },
      async signOut() {
        if (!supabase) return;
        explicitSignOut.current = true;
        await supabase.auth.signOut();
      },
      clearExpired: () => setExpired(false),
    }),
    [loading, session, expired],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
