import { CloudOff, Cloud, FlaskConical, LayoutGrid, ListChecks, LogOut, Network, PenLine, Redo2, RotateCcw, Save, Undo2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { useAuth } from './auth';
import { href, type Route } from './router';
import { useWorkspace } from './workspace';
import { Logo, Notice, Spinner, cx } from '../components/ui';

const TABS = [
  { view: 'studio', label: 'Studio', icon: PenLine, hint: 'Opportunities, requirements, evidence' },
  { view: 'universe', label: 'Universe', icon: Network, hint: 'Shared action graph' },
  { view: 'lab', label: 'Lab', icon: FlaskConical, hint: 'Resources, optimal plan, Delta' },
  { view: 'plan', label: 'Plan', icon: ListChecks, hint: 'Ordered actions, rescue, history' },
] as const;

export function AppShell({ route, children }: { route: Route; children: ReactNode }) {
  const auth = useAuth();
  const ws = useWorkspace();
  const snap = ws.snapshot;

  return (
    <div className="min-h-dvh pb-20 md:pb-8">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-3 py-2.5 sm:px-5">
          <a href="#/" aria-label="UNLOCK home" className="flex items-center gap-2">
            <Logo size={26} />
            <span className="hidden font-display font-semibold sm:inline">UNLOCK</span>
          </a>
          {snap && (
            <a href="#/app" className="group flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 hover:bg-surface-2" title="Switch workspace">
              <LayoutGrid size={14} className="shrink-0 text-muted" aria-hidden="true" />
              <span className="truncate text-sm font-medium">{snap.workspace.name}</span>
              <span
                className={cx('chip shrink-0', ws.source === 'cloud' ? 'border-proof/50 text-proof' : 'border-cond/50 text-cond')}
                title={ws.source === 'cloud' ? 'Saved in Supabase, protected by row-level security' : 'Fictitious demo data kept in this browser only'}
              >
                {ws.source === 'cloud' ? <Cloud size={11} aria-hidden="true" /> : <CloudOff size={11} aria-hidden="true" />}
                {ws.source === 'cloud' ? 'Cloud' : 'Demo · local'}
              </span>
            </a>
          )}
          <nav aria-label="Workspace views" className="ml-2 hidden items-center gap-1 md:flex">
            {snap &&
              TABS.map((t) => (
                <a
                  key={t.view}
                  href={href({ view: t.view })}
                  title={t.hint}
                  aria-current={route.view === t.view ? 'page' : undefined}
                  className={cx('flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors', route.view === t.view ? 'bg-surface-2 text-ink' : 'text-muted hover:text-ink')}
                >
                  <t.icon size={15} aria-hidden="true" className={route.view === t.view ? 'text-accent' : ''} />
                  {t.label}
                </a>
              ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {snap && (
              <>
                <button className="btn-ghost btn-sm" onClick={ws.undo} disabled={!ws.canUndo} aria-label="Undo last change" title="Undo last change">
                  <Undo2 size={14} aria-hidden="true" />
                </button>
                <button className="btn-ghost btn-sm" onClick={ws.redo} disabled={!ws.canRedo} aria-label="Redo last undone change" title="Redo">
                  <Redo2 size={14} aria-hidden="true" />
                </button>
                <span className="hidden text-xs text-muted lg:inline" aria-live="polite">
                  {ws.busy === 'saving' ? 'Saving…' : ws.dirty ? 'Unsaved changes' : `Saved · rev ${snap.workspace.revision}`}
                </span>
                <button className="btn-primary btn-sm" onClick={() => void ws.save()} disabled={!ws.dirty || ws.busy !== 'idle'}>
                  {ws.busy === 'saving' ? <Spinner label="" /> : <Save size={14} aria-hidden="true" />}
                  <span className="hidden sm:inline">Save</span>
                </button>
              </>
            )}
            {auth.session ? (
              <button className="btn-ghost btn-sm" onClick={() => void auth.signOut()} title={`Signed in as ${auth.email}`} aria-label="Sign out">
                <LogOut size={14} aria-hidden="true" />
              </button>
            ) : auth.available ? (
              <a href="#/auth" className="btn-ghost btn-sm">
                Sign in
              </a>
            ) : null}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-3 pt-4 sm:px-5">
        <ErrorBanner />
        {ws.busy === 'loading' ? (
          <div className="py-20 text-center">
            <Spinner label="Loading workspace" />
          </div>
        ) : (
          children
        )}
      </main>

      {snap && (
        <nav aria-label="Workspace views" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-line bg-bg/95 backdrop-blur md:hidden">
          {TABS.map((t) => (
            <a
              key={t.view}
              href={href({ view: t.view })}
              aria-current={route.view === t.view ? 'page' : undefined}
              className={cx('flex flex-col items-center gap-0.5 py-2 text-[11px]', route.view === t.view ? 'text-accent' : 'text-muted')}
            >
              <t.icon size={18} aria-hidden="true" />
              {t.label}
            </a>
          ))}
        </nav>
      )}
    </div>
  );
}

function ErrorBanner() {
  const ws = useWorkspace();
  const e = ws.error;
  if (!e) return null;
  return (
    <div className="mb-4">
      <Notice
        tone={e.kind === 'conflict' || e.kind === 'auth' ? 'warn' : 'error'}
        action={
          <button className="btn-ghost btn-sm" onClick={ws.clearError} aria-label="Dismiss">
            Dismiss
          </button>
        }
      >
        <p>{e.message}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {e.kind === 'conflict' && (
            <>
              <button className="btn-ghost btn-sm" onClick={() => void ws.reloadLatest()}>
                <RotateCcw size={13} aria-hidden="true" /> Load latest (discard mine)
              </button>
              <button className="btn-ghost btn-sm" onClick={() => void ws.saveAsCopy()}>
                <Save size={13} aria-hidden="true" /> Keep mine as a copy
              </button>
            </>
          )}
          {e.kind === 'auth' && (
            <a className="btn-ghost btn-sm" href="#/auth">
              Sign in again
            </a>
          )}
          {e.kind === 'network' && (
            <button className="btn-ghost btn-sm" onClick={() => void ws.save()}>
              <RotateCcw size={13} aria-hidden="true" /> Retry save
            </button>
          )}
        </div>
      </Notice>
    </div>
  );
}
