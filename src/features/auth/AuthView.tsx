import { ArrowLeft, LogIn, UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useAuth } from '../../app/auth';
import { go } from '../../app/router';
import { configError } from '../../infrastructure/supabase/client';
import { Logo, Notice, Segmented, Spinner } from '../../components/ui';

export function AuthView() {
  const auth = useAuth();
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  if (!auth.available)
    return (
      <Shell>
        <Notice tone="warn">
          {configError ?? 'Cloud mode is not configured in this build (missing VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY). The demo works fully, with data kept in this browser only.'}
        </Notice>
      </Shell>
    );

  if (auth.session)
    return (
      <Shell>
        <Notice tone="ok">Signed in as {auth.email}.</Notice>
        <div className="mt-4 flex gap-2">
          <a className="btn-primary" href="#/app">
            Open my workspaces
          </a>
          <button className="btn-ghost" onClick={() => void auth.signOut()}>
            Sign out
          </button>
        </div>
      </Shell>
    );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError('Enter a valid email address.');
    if (password.length < 8) return setError('Use at least 8 characters.');
    setPending(true);
    if (mode === 'in') {
      const err = await auth.signIn(email, password);
      setPending(false);
      if (err) return setError(err);
      go({ view: 'home' });
    } else {
      const r = await auth.signUp(email, password);
      setPending(false);
      if (r.error) return setError(r.error);
      if (r.needsConfirmation) setInfo('Check your inbox to confirm your email, then sign in.');
      else go({ view: 'home' });
    }
  };

  return (
    <Shell>
      {auth.expired && (
        <div className="mb-4">
          <Notice tone="warn">Your session expired. Sign in again; unsaved edits are still on the page you left.</Notice>
        </div>
      )}
      <Segmented
        label="Account action"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'in', label: 'Sign in' },
          { value: 'up', label: 'Create account' },
        ]}
      />
      <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
        <div>
          <label className="label" htmlFor="email">
            Email
          </label>
          <input id="email" className="field" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div>
          <label className="label" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            className="field"
            type="password"
            autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
          />
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        {info && <Notice tone="ok">{info}</Notice>}
        <button className="btn-primary w-full" disabled={pending}>
          {pending ? <Spinner label="Please wait" /> : mode === 'in' ? <><LogIn size={16} aria-hidden="true" /> Sign in</> : <><UserPlus size={16} aria-hidden="true" /> Create account</>}
        </button>
      </form>
      <p className="mt-5 text-xs leading-relaxed text-muted">
        Your workspaces are stored in Supabase Postgres and protected by row-level security: only your account can read or change them. Do not upload identity documents — UNLOCK only needs titles, costs and durations.
      </p>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-10">
      <a href="#/" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
        <ArrowLeft size={14} aria-hidden="true" /> Back
      </a>
      <div className="card card-pad animate-rise">
        <div className="mb-5 flex items-center gap-2.5">
          <Logo />
          <h1 className="text-xl font-semibold">Your secure workspace</h1>
        </div>
        {children}
      </div>
    </div>
  );
}
