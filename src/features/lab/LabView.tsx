import { ArrowRight, Check, Gauge, GitCompare, Info, Pin, PinOff, Scale, ShieldCheck, Sparkles, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useNames } from '../../app/names';
import { useWorkspace } from '../../app/workspace';
import type { Analysis } from '../../application/analyze';
import type { DeltaOption } from '../../domain/counterfactual';
import type { Policy } from '../../domain/types';
import { FrontierChart, LadderChart } from '../../components/charts';
import { days, money, signed } from '../../components/status';
import { Empty, Meter, Notice, NumberControl, SectionTitle, Segmented, StatusBadge, cx } from '../../components/ui';

interface Pinned {
  budget: number;
  horizon: number;
  policy: Policy;
  score: number;
  opps: string[];
  cost: number;
  time: number;
}

export function LabView() {
  const ws = useWorkspace();
  const s = ws.snapshot!;
  const a = ws.analysis;
  const n = useNames(s);
  const [pinned, setPinned] = useState<Pinned | null>(null);
  const setRes = (patch: Partial<{ budgetMru: number; horizonDays: number; policy: Policy; atRiskThresholdDays: number }>, label: string) =>
    ws.update((x) => ({ ...x, workspace: { ...x.workspace, ...patch } }), label);

  const totalCost = s.actions.filter((x) => x.state === 'available').reduce((t, x) => t + x.costMru, 0);
  const totalDays = s.actions.filter((x) => x.state === 'available').reduce((t, x) => t + x.durationDays, 0);
  const maxDeadline = Math.max(0, ...s.opportunities.map((o) => o.deadlineDay));

  if (!a) return null;
  const r = a.result;

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      {/* ------------------------------------------------ controls (sticky) */}
      <aside className="order-2 space-y-4 lg:order-none lg:sticky lg:top-20 lg:self-start">
        <div className="card card-pad space-y-5">
          <div>
            <p className="eyebrow">Possibility Lab</p>
            <h1 className="mt-1 text-xl font-semibold">Your resources</h1>
            <p className="mt-1 text-xs text-muted">Every change re-runs the exact solver. Simulated values only — nothing is spent.</p>
          </div>
          <NumberControl label="Budget left" unit="MRU" value={s.workspace.budgetMru} min={0} max={10_000_000} sliderMax={Math.max(100, Math.ceil(totalCost * 1.1 / 50) * 50)} step={50} onChange={(v) => setRes({ budgetMru: v }, 'Budget')} />
          <NumberControl label="Time available" unit="days" value={s.workspace.horizonDays} min={0} max={3650} sliderMax={Math.max(7, totalDays, maxDeadline)} onChange={(v) => setRes({ horizonDays: v }, 'Horizon')} />
          <div>
            <p className="mb-1.5 text-sm font-medium">Priority</p>
            <Segmented<Policy>
              label="Optimization policy"
              value={s.workspace.policy}
              onChange={(v) => setRes({ policy: v }, 'Policy')}
              options={[
                { value: 'COUNT', label: 'Most opportunities', hint: 'Maximize the number of confirmed opportunities' },
                { value: 'VALUE', label: 'Highest value', hint: 'Maximize the sum of your weights' },
              ]}
            />
          </div>
          <div className="flex gap-2">
            {pinned ? (
              <button className="btn-ghost btn-sm" onClick={() => setPinned(null)}>
                <PinOff size={13} aria-hidden="true" /> Unpin comparison
              </button>
            ) : (
              <button
                className="btn-ghost btn-sm"
                onClick={() =>
                  setPinned({ budget: s.workspace.budgetMru, horizon: s.workspace.horizonDays, policy: s.workspace.policy, score: r.score, opps: r.feasibleOpportunityIds, cost: r.totalCost, time: r.totalDuration })
                }
                disabled={r.status === 'invalid'}
              >
                <Pin size={13} aria-hidden="true" /> Pin as “before”
              </button>
            )}
          </div>
        </div>
        <Assumptions a={a} />
      </aside>

      {/* ------------------------------------------------ results */}
      <div className="order-1 min-w-0 space-y-4 lg:order-none">
        {r.status === 'invalid' ? (
          <Notice tone="error">
            <p className="font-medium">The workspace cannot be solved until these are fixed:</p>
            <ul className="mt-1 list-disc pl-5">
              {r.errors.slice(0, 6).map((e, i) => (
                <li key={i}>{e.message}</li>
              ))}
            </ul>
            <a className="link mt-2 inline-block" href="#/app/studio">
              Open Studio
            </a>
          </Notice>
        ) : s.opportunities.length === 0 ? (
          <Empty icon={<Sparkles size={22} />} title="No opportunities yet">
            Add opportunities and the actions they require in <a className="link" href="#/app/studio">Studio</a>; the Lab then computes your optimal plan.
          </Empty>
        ) : (
          <>
            <Hero a={a} computing={ws.computing} names={n} />
            {pinned && <Compare pinned={pinned} a={a} names={n} />}
            <DeltaPanel a={a} names={n} onApply={(o) => setRes({ budgetMru: s.workspace.budgetMru + o.deltaMru, horizonDays: s.workspace.horizonDays + o.deltaDays }, 'Apply Delta')} />
            <div className="grid gap-4 xl:grid-cols-2">
              <div className="card card-pad">
                <SectionTitle eyebrow="Unlock ladder · budget" title="Score as money grows" />
                <LadderChart steps={a.ladderBudget} current={s.workspace.budgetMru} maxScore={r.maxScore} unit="MRU" label="Best score as budget grows, horizon fixed" onPick={(v) => setRes({ budgetMru: v }, 'Ladder')} />
                <p className="mt-1 text-[11px] text-muted">Horizon fixed at {days(s.workspace.horizonDays)}. Dashed line = your budget. Click a step to apply.</p>
              </div>
              <div className="card card-pad">
                <SectionTitle eyebrow="Unlock ladder · time" title="Score as days grow" />
                <LadderChart steps={a.ladderTime} current={s.workspace.horizonDays} maxScore={r.maxScore} unit="days" label="Best score as horizon grows, budget fixed" onPick={(v) => setRes({ horizonDays: v }, 'Ladder')} />
                <p className="mt-1 text-[11px] text-muted">Budget fixed at {money(s.workspace.budgetMru)}. Official deadlines never move.</p>
              </div>
            </div>
            <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
              <div className="card card-pad">
                <SectionTitle eyebrow="Possibility frontier" title="Every efficient trade-off" />
                <FrontierChart points={a.frontier} budget={s.workspace.budgetMru} horizon={s.workspace.horizonDays} onPick={(p) => setRes({ budgetMru: Math.max(p.cost, 0), horizonDays: Math.max(p.time, 0) }, 'Frontier')} />
              </div>
              <Baselines a={a} />
            </div>
            <Inclusion a={a} names={n} />
          </>
        )}
      </div>
    </div>
  );
}

type Names = ReturnType<typeof useNames>;

function Hero({ a, computing, names }: { a: Analysis; computing: boolean; names: Names }) {
  const r = a.result;
  const s = useWorkspace().snapshot!;
  const conditional = r.verdicts.filter((v) => v.status === 'CONDITIONAL' && v.metByPlanIfConfirmed);
  return (
    <section className={cx('card card-pad transition-opacity', computing && 'opacity-70')} aria-busy={computing} aria-live="polite">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="eyebrow">Optimal plan</p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="num text-5xl font-semibold text-accent">{r.score}</span>
            <span className="num text-2xl text-muted">/ {r.maxScore}</span>
            <span className="ml-1 text-sm text-muted">{r.policy === 'COUNT' ? 'confirmed opportunities' : 'value points'}</span>
          </div>
          {r.policy === 'VALUE' && <p className="text-xs text-muted">{r.count} of {r.countableCount} confirmed opportunities</p>}
        </div>
        <div className="text-right text-xs">
          {r.status === 'optimal' ? (
            <span className="chip border-accent/50 text-accent" title="Exhaustive search over all states — optimality is proven within the model">
              <ShieldCheck size={12} aria-hidden="true" /> Proven optimal
            </span>
          ) : (
            <span className="chip border-cond/50 text-cond" title="The search hit its state limit">
              <TriangleAlert size={12} aria-hidden="true" /> Best found · not proven optimal
            </span>
          )}
          <p className="num mt-1.5 text-muted">
            {r.evaluatedStates.toLocaleString('en-US')} states · {a.computeMs.toFixed(0)} ms · {r.engineVersion}
          </p>
        </div>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <div className="mb-1 flex justify-between text-xs">
            <span className="text-muted">Cost</span>
            <span className="num">
              {money(r.totalCost)} <span className="text-muted">/ {money(r.budgetMru)}</span>
            </span>
          </div>
          <Meter value={r.totalCost} max={r.budgetMru} label="Cost used of budget" />
        </div>
        <div>
          <div className="mb-1 flex justify-between text-xs">
            <span className="text-muted">Duration</span>
            <span className="num">
              {days(r.totalDuration)} <span className="text-muted">/ {days(r.horizonDays)}</span>
            </span>
          </div>
          <Meter value={r.totalDuration} max={r.horizonDays} label="Days used of horizon" />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-muted">Do, in order:</span>
        {r.orderedSchedule.length === 0 && <span className="text-muted">nothing — {r.score > 0 ? 'already ready' : 'no plan improves the score'}</span>}
        {r.orderedSchedule.map((st, i) => (
          <span key={st.actionId} className="inline-flex items-center gap-1">
            {i > 0 && <ArrowRight size={11} className="text-muted" aria-hidden="true" />}
            <span className="chip border-accent/40 text-ink">
              <span className="num text-muted">d{st.endDay}</span> {names.action(st.actionId)}
            </span>
          </span>
        ))}
      </div>

      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {r.verdicts.map((v) => (
          <li key={v.opportunityId} className="rounded-xl border border-line bg-bg/40 px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-medium">{names.opp(v.opportunityId)}</span>
              <StatusBadge status={v.status} atRisk={v.atRisk} />
            </div>
            <p className="mt-1 text-xs text-muted">{v.reasons[0]}</p>
          </li>
        ))}
      </ul>
      {conditional.length > 0 && (
        <p className="mt-3 text-xs text-cond">
          <Info size={12} className="mr-1 inline" aria-hidden="true" />
          This plan would also meet {conditional.map((v) => names.opp(v.opportunityId)).join(', ')} once confirmed — not counted until then.
        </p>
      )}
      {r.warnings.length > 0 && (
        <details className="mt-3 text-xs text-muted">
          <summary className="cursor-pointer">{r.warnings.length} data note(s)</summary>
          <ul className="mt-1 list-disc pl-5">
            {r.warnings.map((w, i) => (
              <li key={i}>{w.message}</li>
            ))}
          </ul>
        </details>
      )}
      <p className="sr-only">Workspace revision {s.workspace.revision}</p>
    </section>
  );
}

function DeltaPanel({ a, names, onApply }: { a: Analysis; names: Names; onApply: (o: DeltaOption) => void }) {
  const d = a.delta;
  if (!d) return null;
  const card = (title: string, o: DeltaOption | null, none: string) => (
    <div className={cx('rounded-xl border p-3.5', o ? 'border-accent/40 bg-accent/[0.04]' : 'border-line')}>
      <p className="eyebrow">{title}</p>
      {o ? (
        <>
          <p className="num mt-1 text-2xl font-semibold text-accent">
            {o.deltaMru ? signed(o.deltaMru, 'MRU') : ''}
            {o.deltaMru && o.deltaDays ? ' & ' : ''}
            {o.deltaDays ? signed(o.deltaDays, 'd') : ''}
          </p>
          <p className="mt-1 text-sm">
            → <span className="num">{o.plan.score}</span> {a.result.policy === 'COUNT' ? 'opportunities' : 'points'}
            {o.gained.length > 0 && <> · gains <span className="text-accent">{names.list(o.gained, 'opp')}</span></>}
            {o.lost.length > 0 && <> · drops <span className="text-block">{names.list(o.lost, 'opp')}</span></>}
          </p>
          <p className="mt-1 text-xs text-muted">Witness plan: {names.list(o.plan.actionIds, 'action') || '—'} ({money(o.plan.cost)}, {days(o.plan.time)})</p>
          <button className="btn-ghost btn-sm mt-2" onClick={() => onApply(o)}>
            <Check size={13} aria-hidden="true" /> Try it
          </button>
        </>
      ) : (
        <p className="mt-1 text-sm text-muted">{none}</p>
      )}
    </div>
  );
  return (
    <section className="card card-pad">
      <SectionTitle eyebrow="Unlock Delta" title="The smallest change that unlocks strictly more">
        {!d.exact && <span className="chip border-cond/50 text-cond">Search bounded — minimal values not proven</span>}
      </SectionTitle>
      <div className="grid gap-3 md:grid-cols-3">
        {card('Budget alone', d.budgetOnly, 'No improvement by budget alone in this model.')}
        {card('Time alone', d.timeOnly, 'No improvement by time alone in this model.')}
        <div className={cx('rounded-xl border p-3.5', d.joint.length ? 'border-proof/40' : 'border-line')}>
          <p className="eyebrow">Joint options (non-dominated)</p>
          {d.joint.length === 0 ? (
            <p className="mt-1 text-sm text-muted">Nothing beats the current score whatever you add: it is the best reachable in this model.</p>
          ) : (
            <ul className="mt-1 space-y-1.5">
              {d.joint.slice(0, 4).map((o) => (
                <li key={`${o.deltaMru}:${o.deltaDays}`} className="flex items-center justify-between gap-2 text-sm">
                  <span className="num">
                    {[o.deltaMru ? signed(o.deltaMru, 'MRU') : '', o.deltaDays ? signed(o.deltaDays, 'd') : ''].filter(Boolean).join(' · ')} → {o.plan.score}
                  </span>
                  <button className="btn-ghost btn-sm" onClick={() => onApply(o)} aria-label={`Apply plus ${o.deltaMru} MRU and ${o.deltaDays} days`}>
                    Try
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <p className="mt-3 text-xs text-muted">{d.reason}</p>
    </section>
  );
}

function Compare({ pinned, a, names }: { pinned: Pinned; a: Analysis; names: Names }) {
  const r = a.result;
  const gained = r.feasibleOpportunityIds.filter((x) => !pinned.opps.includes(x));
  const lost = pinned.opps.filter((x) => !r.feasibleOpportunityIds.includes(x));
  const row = (label: string, before: string, after: string, changed: boolean) => (
    <div className="flex items-center justify-between gap-3 py-1 text-sm">
      <span className="text-muted">{label}</span>
      <span className="num">
        {before} <ArrowRight size={12} className="inline text-muted" aria-hidden="true" /> <span className={changed ? 'text-accent' : ''}>{after}</span>
      </span>
    </div>
  );
  return (
    <section className="card card-pad animate-fade">
      <SectionTitle eyebrow="Before / after" title="Compared with your pinned scenario">
        <GitCompare size={16} className="text-muted" aria-hidden="true" />
      </SectionTitle>
      <div className="grid gap-x-8 sm:grid-cols-2">
        <div>
          {row('Budget', money(pinned.budget), money(r.budgetMru), pinned.budget !== r.budgetMru)}
          {row('Horizon', days(pinned.horizon), days(r.horizonDays), pinned.horizon !== r.horizonDays)}
          {row('Policy', pinned.policy, r.policy, pinned.policy !== r.policy)}
        </div>
        <div>
          {row('Score', String(pinned.score), String(r.score), pinned.score !== r.score)}
          {row('Plan cost', money(pinned.cost), money(r.totalCost), pinned.cost !== r.totalCost)}
          {row('Plan duration', days(pinned.time), days(r.totalDuration), pinned.time !== r.totalDuration)}
        </div>
      </div>
      <p className="mt-2 text-sm">
        {gained.length > 0 && <span className="text-accent">+ {names.list(gained, 'opp')} </span>}
        {lost.length > 0 && <span className="text-block">− {names.list(lost, 'opp')}</span>}
        {!gained.length && !lost.length && <span className="text-muted">Same opportunities unlocked.</span>}
      </p>
    </section>
  );
}

function Baselines({ a }: { a: Analysis }) {
  const r = a.result;
  const rows = [{ id: 'unlock', label: 'UNLOCK exact optimizer', score: r.score, opt: true }, ...a.baselines.map((b) => ({ id: b.id, label: b.label, score: b.score, opt: false }))];
  const max = Math.max(1, r.maxScore);
  return (
    <section className="card card-pad">
      <SectionTitle eyebrow="Measured on this workspace" title="Optimizer vs naive strategies">
        <Scale size={16} className="text-muted" aria-hidden="true" />
      </SectionTitle>
      <ul className="space-y-3">
        {rows.map((x) => (
          <li key={x.id}>
            <div className="mb-1 flex justify-between gap-2 text-xs">
              <span className={x.opt ? 'font-medium text-ink' : 'text-muted'}>{x.label}</span>
              <span className="num">{x.score}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-line/60">
              <div className={cx('h-full rounded-full', x.opt ? 'bg-accent' : 'bg-muted/60')} style={{ width: `${(x.score / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[11px] leading-relaxed text-muted">
        Same budget, horizon, deadlines and shared actions. Baselines add one opportunity at a time with its cheapest missing actions if everything still fits. Ties are broken by id. No figure here is a market statistic.
      </p>
    </section>
  );
}

function Inclusion({ a, names }: { a: Analysis; names: Names }) {
  if (!a.inclusion.length) return null;
  return (
    <section className="card card-pad">
      <SectionTitle eyebrow="Price of inclusion" title="What would it take to also get…?">
        <Gauge size={16} className="text-muted" aria-hidden="true" />
      </SectionTitle>
      <ul className="divide-y divide-line">
        {a.inclusion.map((p) => (
          <li key={p.opportunityId} className="py-3 text-sm">
            <p className="font-medium">{names.opp(p.opportunityId)}</p>
            {p.kind === 'tradeoff' && (
              <p className="mt-0.5 text-muted">
                Reachable now, but forcing it gives a score of <span className="num text-ink">{p.plan.score}</span> ({p.scoreChange >= 0 ? '+' : ''}
                {p.scoreChange}): gains {names.list(p.gained, 'opp') || '—'}
                {p.lost.length > 0 && (
                  <>
                    , gives up <span className="text-block">{names.list(p.lost, 'opp')}</span>
                  </>
                )}
                .
              </p>
            )}
            {p.kind === 'needs-resources' && (
              <p className="mt-0.5 text-muted">
                Needs at least{' '}
                {p.options
                  .slice(0, 3)
                  .map((o) => [o.deltaMru ? signed(o.deltaMru, 'MRU') : '', o.deltaDays ? signed(o.deltaDays, 'd') : ''].filter(Boolean).join(' & '))
                  .join(', or ')}
                . With that, the best plan including it scores <span className="num text-ink">{p.options[0]!.plan.score}</span>.
              </p>
            )}
            {p.kind === 'impossible' && <p className="mt-0.5 text-block">Impossible in this model whatever the resources (deadline or unavailable action).</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Assumptions({ a }: { a: Analysis }) {
  return (
    <details className="card card-pad text-xs text-muted">
      <summary className="cursor-pointer font-medium text-ink">Model assumptions & limits</summary>
      <ul className="mt-2 list-disc space-y-1 pl-4">
        {a.result.modelAssumptions.map((x) => (
          <li key={x}>{x}</li>
        ))}
        <li>At most 12 pending actions per workspace (exact search).</li>
        <li>At-risk = margin to deadline ≤ {a.result.atRiskThresholdDays} day(s) (your threshold).</li>
      </ul>
    </details>
  );
}
