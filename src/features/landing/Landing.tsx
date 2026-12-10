import { ArrowRight, Compass, FlaskConical, LogIn, Route as RouteIcon, ShieldCheck, Sparkles, Waypoints } from 'lucide-react';
import { useMemo, useState } from 'react';
import { analyze } from '../../application/analyze';
import { goldenScenario } from '../../domain/scenarios';
import { useAuth } from '../../app/auth';
import { go } from '../../app/router';
import { useWorkspace } from '../../app/workspace';
import { STATUS_META, days, money, signed } from '../../components/status';
import { Logo, NumberControl, StatusBadge, cx } from '../../components/ui';

export function Landing() {
  const auth = useAuth();
  const ws = useWorkspace();
  const [B, setB] = useState(300);
  const [H, setH] = useState(4);
  const a = useMemo(() => analyze(goldenScenario(B, H)), [B, H]);
  const s = goldenScenario();
  const title = (id: string) => s.actions.find((x) => x.id === id)?.title ?? id;

  const openDemo = async () => {
    const existing = ws.list.demo[0];
    if (existing ? await ws.open('demo', existing.id) : await ws.create('demo', 'golden')) go({ view: 'lab' });
  };

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
      <header className="flex items-center justify-between py-5">
        <a href="#/" className="flex items-center gap-2.5" aria-label="UNLOCK home">
          <Logo />
          <span className="font-display text-lg font-semibold tracking-tight">UNLOCK</span>
        </a>
        <nav className="flex items-center gap-2">
          <button className="btn-ghost btn-sm" onClick={openDemo}>
            <FlaskConical size={14} aria-hidden="true" /> Demo
          </button>
          {auth.available &&
            (auth.session ? (
              <a className="btn-primary btn-sm" href="#/app">
                Workspaces <ArrowRight size={14} aria-hidden="true" />
              </a>
            ) : (
              <a className="btn-primary btn-sm" href="#/auth">
                <LogIn size={14} aria-hidden="true" /> Sign in
              </a>
            ))}
        </nav>
      </header>

      <section className="grid items-start gap-8 pt-6 lg:grid-cols-[1.05fr_1fr] lg:pt-14">
        <div className="animate-rise">
          <p className="eyebrow mb-4">Opportunity Optimization Engine</p>
          <h1 className="text-4xl font-semibold leading-[1.05] sm:text-6xl">
            Small actions.
            <br />
            <span className="text-accent">Bigger futures.</span>
          </h1>
          <p className="mt-5 max-w-xl text-base leading-relaxed text-muted sm:text-lg">
            Most platforms help you <em>find</em> opportunities. UNLOCK helps you decide which ones you can <strong className="text-ink">actually pursue</strong> with
            your limited time and money — it links shared requirements, computes the optimal action plan, and shows the smallest change that unlocks more.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <a className="btn-primary" href="#/tour">
              <Compass size={16} aria-hidden="true" /> Try interactive demo
            </a>
            <button className="btn-ghost" onClick={openDemo}>
              Open the demo workspace <ArrowRight size={16} aria-hidden="true" />
            </button>
            {auth.available ? (
              <a className="btn-ghost" href={auth.session ? '#/app' : '#/auth'}>
                <ShieldCheck size={16} aria-hidden="true" /> {auth.session ? 'My saved workspaces' : 'Sign in to save securely'}
              </a>
            ) : (
              <span className="self-center text-xs text-muted">Cloud saving not configured in this build — demo data stays in this browser.</span>
            )}
          </div>
          <ul className="mt-10 grid gap-4 sm:grid-cols-3">
            {[
              { icon: Waypoints, t: 'Shared Action Graph', d: 'One transcript, counted once, feeding every application that needs it.' },
              { icon: RouteIcon, t: 'Exact Unlock Solver', d: 'Proven-optimal plan under budget, horizon and each deadline.' },
              { icon: Sparkles, t: 'Unlock Delta', d: 'The minimal extra money or days that would unlock strictly more.' },
            ].map(({ icon: I, t, d }) => (
              <li key={t} className="border-l border-line pl-3">
                <I size={18} className="mb-2 text-accent" aria-hidden="true" />
                <p className="text-sm font-medium">{t}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">{d}</p>
              </li>
            ))}
          </ul>
        </div>

        <div className="card card-pad animate-rise" aria-labelledby="live-title">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <p className="eyebrow">Live · exact solver in your browser</p>
              <h2 id="live-title" className="mt-1 text-base font-semibold">
                Golden scenario <span className="font-normal text-muted">(fictitious data)</span>
              </h2>
            </div>
            <div className="text-right">
              <div className="num text-4xl font-semibold leading-none text-accent" aria-live="polite">
                {a.result.score}
                <span className="text-xl text-muted">/{a.result.maxScore}</span>
              </div>
              <div className="eyebrow mt-1">unlocked</div>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <NumberControl label="Budget" unit="MRU" value={B} onChange={setB} min={0} max={10000} sliderMax={800} step={50} />
            <NumberControl label="Time available" unit="days" value={H} onChange={setH} min={0} max={60} sliderMax={8} />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-muted">Plan:</span>
            {a.result.orderedSchedule.length === 0 && <span className="text-muted">nothing to do</span>}
            {a.result.orderedSchedule.map((st, i) => (
              <span key={st.actionId} className="inline-flex items-center gap-1">
                {i > 0 && <ArrowRight size={11} className="text-muted" aria-hidden="true" />}
                <span className="chip border-accent/40 text-accent">{title(st.actionId)}</span>
              </span>
            ))}
            <span className="num ml-auto text-muted">
              {money(a.result.totalCost)} · {days(a.result.totalDuration)}
            </span>
          </div>
          <ul className="mt-4 divide-y divide-line/70 rounded-xl border border-line">
            {a.result.verdicts.map((v) => (
              <li key={v.opportunityId} className={cx('flex items-center justify-between gap-2 px-3 py-2 text-sm', v.status === 'FEASIBLE' && 'bg-accent/[0.03]')}>
                <span className="truncate">{s.opportunities.find((o) => o.id === v.opportunityId)?.title}</span>
                <StatusBadge status={v.status} compact />
              </li>
            ))}
          </ul>
          <p className="mt-3 min-h-10 text-sm" aria-live="polite">
            {a.delta?.budgetOnly ? (
              <>
                <span className="text-accent">Unlock Delta:</span> {signed(a.delta.budgetOnly.deltaMru, 'MRU')} alone →{' '}
                <span className="num">{a.delta.budgetOnly.plan.score}/{a.result.maxScore}</span>.
              </>
            ) : a.delta?.timeOnly ? (
              <>
                <span className="text-accent">Unlock Delta:</span> {signed(a.delta.timeOnly.deltaDays, 'd')} alone →{' '}
                <span className="num">{a.delta.timeOnly.plan.score}/{a.result.maxScore}</span>.
              </>
            ) : a.delta?.joint.length ? (
              <>
                <span className="text-cond">No single resource helps.</span> Jointly: {signed(a.delta.joint[0]!.deltaMru, 'MRU')} and {signed(a.delta.joint[0]!.deltaDays, 'd')}.
              </>
            ) : (
              <span className="text-muted">Already the best reachable score in this model.</span>
            )}
          </p>
          <p className="mt-2 border-t border-line pt-3 text-[11px] leading-relaxed text-muted">
            {STATUS_META.FEASIBLE.label} = requirements met before the deadline in this model — not an admission prediction.
          </p>
        </div>
      </section>
    </div>
  );
}
