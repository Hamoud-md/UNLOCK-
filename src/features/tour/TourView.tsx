import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Crown,
  FlaskConical,
  Lock,
  MousePointerClick,
  RotateCcw,
  SkipForward,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { go } from '../../app/router';
import { useWorkspace } from '../../app/workspace';
import { analyze, type Analysis } from '../../application/analyze';
import { LadderChart } from '../../components/charts';
import { STATUS_META, days, money, signed } from '../../components/status';
import { GenomeRing, Logo, Meter, NumberControl, Segmented, StatusBadge, cx } from '../../components/ui';
import type { DeltaOption } from '../../domain/counterfactual';
import { exprLeaves } from '../../domain/expr';
import type { WorkspaceSnapshot } from '../../domain/types';
import { genomeSegments } from '../universe/genome';
import {
  TOUR_LENGTH,
  TOUR_STEPS,
  baseScenario,
  initialTourState,
  isModified,
  liveFacts,
  lostActions,
  tourReducer,
  tourSnapshot,
  type PanelId,
  type TourAction,
  type TourScenario,
  type TourState,
} from './tour';

type Dispatch = (a: TourAction) => void;

interface Names {
  act: (id: string) => string;
  opp: (id: string) => string;
  list: (ids: string[], kind: 'act' | 'opp') => string;
}

function namesOf(s: WorkspaceSnapshot): Names {
  const a = new Map(s.actions.map((x) => [x.id, x.title]));
  const o = new Map(s.opportunities.map((x) => [x.id, x.title]));
  return {
    act: (id) => a.get(id) ?? id,
    opp: (id) => o.get(id) ?? id,
    list: (ids, kind) => ids.map((id) => (kind === 'act' ? a.get(id) : o.get(id)) ?? id).join(', '),
  };
}

const deltaText = (o: { deltaMru: number; deltaDays: number }) =>
  [o.deltaMru ? signed(o.deltaMru, 'MRU') : '', o.deltaDays ? signed(o.deltaDays, 'd') : ''].filter(Boolean).join(' & ');

const SCENARIO_LABEL: Record<TourScenario, string> = { golden: 'Golden scenario', showcase: 'Showcase' };

/**
 * Interactive guided demo. Self-contained: it keeps its own in-memory state, never reads or writes
 * a workspace repository, and every figure is produced by `analyze` on fictitious scenario data.
 */
export function Tour({ initial, onExit, onOpenFull }: { initial?: TourState; onExit: () => void; onOpenFull?: (s: TourScenario) => void }) {
  const [state, dispatch] = useReducer(tourReducer, initial ?? initialTourState());
  const snap = useMemo(() => tourSnapshot(state), [state]);
  const a = useMemo(() => analyze(snap), [snap]);
  const names = useMemo(() => namesOf(snap), [snap]);
  const step = TOUR_STEPS[state.step]!;
  const guided = state.mode === 'guided';
  const [graphPick, setGraphPick] = useState<string | null>(null);
  const [sheetH, setSheetH] = useState(0);
  const sheetRef = useRef<HTMLElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const freeRef = useRef<HTMLHeadingElement | null>(null);
  const mounted = useRef(false);

  useEffect(() => setGraphPick(null), [state.scenario]);

  // Keyboard: ← / → move through the guide, Esc closes it (the sandbox stays open).
  useEffect(() => {
    if (!guided) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t?.closest('input, textarea, select, [contenteditable="true"], [role="radiogroup"], [role="slider"]')) return;
      if (e.key === 'ArrowRight') dispatch({ type: 'next' });
      else if (e.key === 'ArrowLeft') dispatch({ type: 'back' });
      else if (e.key === 'Escape') dispatch({ type: 'skip' });
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [guided]);

  // Bring the highlighted panel into view on each step (not on first load), honouring reduced motion.
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      headingRef.current?.focus({ preventScroll: true });
      return;
    }
    if (!guided) {
      freeRef.current?.focus({ preventScroll: true });
      return;
    }
    // A control that had focus may have been replaced by the new step's content: never leave focus on <body>.
    if (!document.activeElement || document.activeElement === document.body) headingRef.current?.focus({ preventScroll: true });
    const el = document.querySelector<HTMLElement>(`[data-tour-panel="${step.focus[0]}"]`);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }, [state.step, guided, step.focus]);

  // When the guide becomes active again (resume / restart), move focus back to it.
  const prevGuided = useRef(guided);
  useEffect(() => {
    if (guided && !prevGuided.current) headingRef.current?.focus({ preventScroll: true });
    prevGuided.current = guided;
  }, [guided]);

  // Mobile: the guide is a bottom sheet; reserve its height so the last panel stays reachable.
  useEffect(() => {
    const el = sheetRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setSheetH(el.getBoundingClientRect().height));
    ro.observe(el);
    return () => ro.disconnect();
  }, [guided]);

  const panel = (id: PanelId) => ({ active: guided && step.focus.includes(id), dim: guided && !step.focus.includes(id) });

  return (
    <div className="mx-auto max-w-7xl px-3 pb-[calc(var(--sheet-h,0px)+1.5rem)] sm:px-5 lg:pb-12" style={{ '--sheet-h': guided ? `${Math.round(sheetH)}px` : '0px' } as CSSProperties}>
      <header className="flex flex-wrap items-center gap-2 py-3 sm:gap-3 sm:py-4">
        <a href="#/" aria-label="UNLOCK home" className="flex items-center gap-2">
          <Logo size={26} />
          <span className="hidden font-display font-semibold sm:inline">UNLOCK</span>
        </a>
        <span className="chip border-proof/50 text-proof">
          <Compass size={12} aria-hidden="true" /> Interactive demo
        </span>
        <span className="chip border-cond/50 bg-cond/10 text-cond" title="Example data invented for the demonstration">
          Fictitious data
        </span>
        <button className="btn-ghost btn-sm ml-auto" onClick={onExit}>
          <X size={14} aria-hidden="true" /> Exit demo
        </button>
      </header>

      <p className="mb-4 rounded-xl border border-line bg-surface/70 px-3.5 py-2.5 text-xs leading-relaxed text-muted sm:text-sm">
        Every opportunity, action and source here is <strong className="text-ink">fictitious example data</strong>. Every number is computed live by the real UNLOCK engine
        in your browser. Nothing is saved and your workspaces are not touched.
      </p>

      <p className="sr-only" aria-live="polite">
        {guided ? `Step ${state.step + 1} of ${TOUR_LENGTH}: ${step.title}` : 'Guided tour closed. Free exploration.'}
      </p>

      <div className="grid items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        <aside className="space-y-4 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:pb-1" aria-label="Demo guide and controls">
          {guided ? (
            <Coach state={state} a={a} snap={snap} names={names} dispatch={dispatch} headingRef={headingRef} sheetRef={sheetRef} />
          ) : (
            <FreeCard state={state} dispatch={dispatch} headingRef={freeRef} onExit={onExit} onOpenFull={onOpenFull} />
          )}
          <Controls state={state} snap={snap} dispatch={dispatch} {...panel('controls')} />
        </aside>

        <main className="min-w-0 space-y-4" aria-label={`${SCENARIO_LABEL[state.scenario]} — live analysis`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="eyebrow">Scenario · fictitious</p>
              <p className="truncate font-display text-lg font-semibold">{snap.workspace.name}</p>
            </div>
            {!guided && (
              <Segmented<TourScenario>
                label="Demo scenario"
                value={state.scenario}
                onChange={(v) => dispatch({ type: 'scenario', scenario: v })}
                options={[
                  { value: 'golden', label: 'Golden', hint: '4 actions, 5 opportunities' },
                  { value: 'showcase', label: 'Showcase', hint: 'Richer student file, weighted' },
                ]}
              />
            )}
          </div>
          {a.result.status === 'invalid' ? (
            <p role="alert" className="rounded-xl border border-block/50 bg-block/10 px-3.5 py-2.5 text-sm">
              {a.result.errors[0]?.message ?? 'Invalid input'}
            </p>
          ) : (
            <>
              <GenomePanel snap={snap} a={a} names={names} {...panel('genome')} />
              <GraphPanel snap={snap} a={a} names={names} pick={graphPick} onPick={setGraphPick} spot={guided && step.id === 'graph'} {...panel('graph')} />
              <SolverPanel snap={snap} a={a} names={names} spot={guided && step.id === 'solver'} {...panel('solver')} />
              <DeltaPanel snap={snap} a={a} names={names} dispatch={dispatch} spot={guided && step.id === 'delta'} {...panel('delta')} />
              <LadderPanel snap={snap} a={a} dispatch={dispatch} {...panel('ladder')} />
              <InclusionPanel a={a} names={names} {...panel('inclusion')} />
              <FragilityPanel state={state} a={a} names={names} dispatch={dispatch} spot={guided && step.id === 'fragility'} {...panel('fragility')} />
              <BenchmarkPanel a={a} names={names} spot={guided && step.id === 'benchmarks'} {...panel('benchmarks')} />
            </>
          )}
          <p className="text-xs text-muted">
            Engine {a.result.engineVersion} · input fingerprint <span className="num">{a.inputHash.slice(0, 10)}</span> · computed in{' '}
            <span className="num">{a.computeMs.toFixed(1)}</span> ms on this device.
          </p>
        </main>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------- guide -- */

function Coach({
  state,
  a,
  snap,
  names,
  dispatch,
  headingRef,
  sheetRef,
}: {
  state: TourState;
  a: Analysis;
  snap: WorkspaceSnapshot;
  names: Names;
  dispatch: Dispatch;
  headingRef: RefObject<HTMLHeadingElement | null>;
  sheetRef: RefObject<HTMLElement | null>;
}) {
  const [explain, setExplain] = useState(false);
  const step = TOUR_STEPS[state.step]!;
  const last = state.step === TOUR_LENGTH - 1;
  const facts = liveFacts(step.id, snap, a);
  return (
    <section
      ref={sheetRef}
      aria-labelledby="tour-step-title"
      className="fixed inset-x-0 bottom-0 z-40 max-h-[62dvh] overflow-y-auto rounded-t-2xl border-t border-accent/40 bg-surface/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-16px_40px_rgb(0_0_0/0.5)] backdrop-blur-md lg:static lg:z-auto lg:max-h-none lg:overflow-visible lg:rounded-2xl lg:border lg:p-5 lg:shadow-none"
    >
      <div className="flex items-center gap-2">
        <p className="eyebrow">
          Step <span className="num text-ink">{state.step + 1}</span> of {TOUR_LENGTH}
        </p>
        <span className="text-[11px] text-muted">· {SCENARIO_LABEL[step.scenario]}</span>
        <button className="btn-ghost btn-sm ml-auto px-2 lg:hidden" onClick={() => setExplain((c) => !c)} aria-expanded={explain} aria-controls="tour-step-explain">
          {explain ? 'Less' : 'Explain'} {explain ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronUp size={14} aria-hidden="true" />}
        </button>
      </div>

      <ol className="mt-2 flex gap-1" aria-label="Tour steps">
        {TOUR_STEPS.map((s, i) => (
          <li key={s.id} className="flex-1">
            <button
              onClick={() => dispatch({ type: 'goto', step: i })}
              aria-label={`Step ${i + 1}: ${s.title}`}
              aria-current={i === state.step ? 'step' : undefined}
              className="group block w-full py-1.5"
            >
              <span className={cx('block h-1.5 rounded-full transition-colors duration-300', i < state.step ? 'bg-accent/60' : i === state.step ? 'bg-accent' : 'bg-line group-hover:bg-muted')} />
            </button>
          </li>
        ))}
      </ol>

      <div key={state.step} className="animate-rise">
        <div className="mt-1 flex flex-wrap gap-1.5">
          {step.innovations.map((x) => (
            <span key={x} className="chip border-accent/50 bg-accent/10 text-accent">
              <Sparkles size={11} aria-hidden="true" /> {x}
            </span>
          ))}
        </div>
        <h2 id="tour-step-title" ref={headingRef} tabIndex={-1} className="mt-2 text-lg font-semibold leading-tight focus:outline-none lg:text-xl">
          {step.title}
        </h2>
        <div id="tour-step-body">
          <div id="tour-step-explain" className={cx(!explain && 'hidden lg:block')}>
            <p className="mt-2 text-sm leading-relaxed text-muted">{step.body}</p>
          </div>
          <div className="mt-2.5 rounded-xl border border-line bg-bg/60 p-2.5 lg:p-3">
            <p className="eyebrow mb-1.5 flex items-center gap-1.5">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" /> Live from the engine
            </p>
            <ul className="space-y-1 text-xs leading-relaxed sm:text-[13px]" data-tour-facts>
              {facts.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>
          <div className="mt-2.5">
            <p className={cx('items-start gap-1.5 text-xs text-ink/90 sm:text-[13px]', explain ? 'flex' : 'hidden lg:flex')}>
              <MousePointerClick size={14} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
              <span>{step.tryIt}</span>
            </p>
            <QuickActions stepId={step.id} state={state} a={a} snap={snap} names={names} dispatch={dispatch} />
          </div>
        </div>
      </div>

      {/* Visual order = DOM order = keyboard order. */}
      <div className="mt-3 flex items-center gap-2">
        <button className="btn-ghost btn-sm" onClick={() => dispatch({ type: 'back' })} disabled={state.step === 0}>
          <ArrowLeft size={14} aria-hidden="true" /> Back
        </button>
        <button className="btn-primary btn-sm ml-auto" onClick={() => dispatch({ type: 'next' })}>
          {last ? (
            <>
              <Check size={14} aria-hidden="true" /> Finish &amp; explore
            </>
          ) : (
            <>
              Next <ArrowRight size={14} aria-hidden="true" />
            </>
          )}
        </button>
      </div>
      <div className="mt-1.5 flex items-center gap-1 text-xs">
        <button className="btn btn-sm px-2 text-muted hover:text-ink" onClick={() => dispatch({ type: 'restart' })}>
          <RotateCcw size={12} aria-hidden="true" /> Restart
        </button>
        <button className="btn btn-sm px-2 text-muted hover:text-ink" onClick={() => dispatch({ type: 'skip' })}>
          <SkipForward size={12} aria-hidden="true" /> Skip tour
        </button>
        <span className="ml-auto hidden text-[11px] text-muted lg:inline">
          <kbd className="num">←</kbd> <kbd className="num">→</kbd> move · <kbd className="num">Esc</kbd> skip
        </span>
      </div>
    </section>
  );
}

/** One-tap experiments for the current step. Each dispatches a real input change; the engine recomputes. */
function QuickActions({ stepId, state, a, snap, names, dispatch }: { stepId: string; state: TourState; a: Analysis; snap: WorkspaceSnapshot; names: Names; dispatch: Dispatch }) {
  const o = state.overrides[state.scenario];
  const btn = 'btn-ghost btn-sm';
  const toggle = (id: string, verb: string) => {
    const off = o.availability[id] === 'unavailable';
    return (
      <button className={btn} onClick={() => dispatch({ type: 'toggle', actionId: id })} aria-pressed={off}>
        {off ? <Undo2 size={13} aria-hidden="true" /> : <Lock size={13} aria-hidden="true" />}
        {off ? `Restore “${names.act(id)}”` : `${verb} “${names.act(id)}”`}
      </button>
    );
  };
  const stepper = (kind: 'budget' | 'horizon', by: number) => {
    const cur = kind === 'budget' ? o.budgetMru : o.horizonDays;
    const label = kind === 'budget' ? `${by > 0 ? '+' : '−'}${Math.abs(by).toLocaleString('en-US')} MRU` : `${by > 0 ? '+' : '−'}${Math.abs(by)} day${Math.abs(by) === 1 ? '' : 's'}`;
    return (
      <button className={btn} disabled={cur + by < 0} onClick={() => dispatch({ type: kind, value: cur + by })} aria-label={`${kind === 'budget' ? 'Budget' : 'Time available'} ${label}`}>
        <span className="num">{label}</span>
      </button>
    );
  };
  let content: ReactNode = null;
  if (stepId === 'genome') {
    const hub = [...a.local].filter((x) => o.availability[x.actionId]).sort((x, y) => y.degree - x.degree || (x.actionId < y.actionId ? -1 : 1))[0];
    content = hub ? toggle(hub.actionId, 'Make unavailable:') : null;
  } else if (stepId === 'solver') {
    content = (
      <>
        {stepper('budget', -100)}
        {stepper('budget', 100)}
        {stepper('horizon', -1)}
        {stepper('horizon', 1)}
      </>
    );
  } else if (stepId === 'delta') {
    const d: DeltaOption | null = a.delta?.budgetOnly ?? a.delta?.timeOnly ?? a.delta?.joint[0] ?? null;
    content = d ? (
      <button className="btn-primary btn-sm" onClick={() => dispatch({ type: 'resources', budgetMru: snap.workspace.budgetMru + d.deltaMru, horizonDays: snap.workspace.horizonDays + d.deltaDays })}>
        <Sparkles size={13} aria-hidden="true" /> Apply Delta {deltaText(d)}
      </button>
    ) : null;
  } else if (stepId === 'inclusion') {
    content = (
      <>
        {stepper('budget', -500)}
        {stepper('budget', 500)}
      </>
    );
  } else if (stepId === 'fragility') {
    const lost = lostActions(state)[0];
    const key = a.keystones.find((k) => k.scoreLoss > 0);
    content = lost ? toggle(lost, 'Simulate losing') : key ? toggle(key.actionId, 'Simulate losing') : null;
  } else if (stepId === 'benchmarks') {
    content = (
      <>
        {stepper('horizon', -3)}
        {stepper('horizon', 3)}
      </>
    );
  }
  const modified = isModified(state);
  if (!content && !modified) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {content}
      {modified && (
        <button className="btn btn-sm px-2 text-muted hover:text-ink" onClick={() => dispatch({ type: 'reset' })}>
          <RotateCcw size={12} aria-hidden="true" /> Reset values
        </button>
      )}
    </div>
  );
}

function FreeCard({
  state,
  dispatch,
  headingRef,
  onExit,
  onOpenFull,
}: {
  state: TourState;
  dispatch: Dispatch;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onExit: () => void;
  onOpenFull?: (s: TourScenario) => void;
}) {
  return (
    <section className="card card-pad animate-rise" aria-labelledby="tour-free-title">
      <p className="eyebrow">Guide closed</p>
      <h2 id="tour-free-title" ref={headingRef} tabIndex={-1} className="mt-1 text-xl font-semibold focus:outline-none">
        Free exploration
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Every panel is live. Switch between the Golden and Showcase scenarios, change resources, make actions unavailable and watch the engine re-solve.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn-primary btn-sm" onClick={() => dispatch({ type: 'resume' })}>
          <Compass size={14} aria-hidden="true" /> Resume guided tour
        </button>
        <button className="btn-ghost btn-sm" onClick={() => dispatch({ type: 'restart' })}>
          <RotateCcw size={14} aria-hidden="true" /> Restart tour
        </button>
      </div>
      {onOpenFull && (
        <div className="mt-4 border-t border-line pt-3">
          <button className="btn-ghost btn-sm" onClick={() => onOpenFull(state.scenario)}>
            <FlaskConical size={14} aria-hidden="true" /> Open {SCENARIO_LABEL[state.scenario]} in the full app
          </button>
          <p className="mt-1.5 text-xs text-muted">Opens a demo workspace stored only in this browser (fictitious data, separate from any account). Values changed here are not carried over.</p>
        </div>
      )}
      <button className="btn btn-sm mt-3 px-2 text-muted hover:text-ink" onClick={onExit}>
        <X size={12} aria-hidden="true" /> Exit demo
      </button>
    </section>
  );
}

/* -------------------------------------------------------------------- panels -- */

interface PanelProps {
  active: boolean;
  dim: boolean;
}

function Panel({ id, eyebrow, title, active, dim, aside, children }: PanelProps & { id: PanelId; eyebrow: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section
      data-tour-panel={id}
      data-tour-active={active ? 'true' : undefined}
      aria-labelledby={`tp-${id}`}
      className={cx(
        'card card-pad scroll-mt-4 transition-[opacity,box-shadow,border-color,filter] duration-300',
        active && 'border-accent/70 shadow-[0_0_0_3px_rgb(186_250_131/0.22),0_0_40px_rgb(186_250_131/0.07)]',
        dim && 'opacity-45 saturate-50 hover:opacity-90 focus-within:opacity-100 focus-within:saturate-100',
      )}
    >
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="eyebrow mb-1">
            {eyebrow}
            {active && <span className="ml-2 text-accent">· in focus</span>}
          </p>
          <h2 id={`tp-${id}`} className="text-lg font-semibold">
            {title}
          </h2>
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Controls({ state, snap, dispatch, active, dim }: PanelProps & { state: TourState; snap: WorkspaceSnapshot; dispatch: Dispatch }) {
  const o = state.overrides[state.scenario];
  const totalCost = snap.actions.reduce((n, x) => n + x.costMru, 0);
  const totalDays = snap.actions.reduce((n, x) => n + x.durationDays, 0);
  const maxDeadline = Math.max(0, ...snap.opportunities.map((x) => x.deadlineDay));
  return (
    <Panel id="controls" eyebrow="Try it" title="Resources & actions" active={active} dim={dim}>
      <div className="space-y-4">
        <NumberControl
          label="Budget left"
          unit="MRU"
          value={o.budgetMru}
          min={0}
          max={10_000_000}
          step={50}
          sliderMax={Math.max(100, Math.ceil((totalCost * 1.1) / 50) * 50)}
          onChange={(v) => dispatch({ type: 'budget', value: v })}
        />
        <NumberControl label="Time available" unit="days" value={o.horizonDays} min={0} max={3650} sliderMax={Math.max(7, totalDays, maxDeadline)} onChange={(v) => dispatch({ type: 'horizon', value: v })} />
        <div>
          <p className="mb-1.5 text-sm font-medium">Action availability</p>
          <ul className="flex flex-wrap gap-1.5">
            {snap.actions.map((x) => {
              if (x.state === 'completed')
                return (
                  <li key={x.id}>
                    <span className="chip border-accent/40 bg-accent/5 py-1 text-accent" title="Already completed — fixed in this scenario">
                      <Check size={11} aria-hidden="true" /> {x.title}
                    </span>
                  </li>
                );
              const on = o.availability[x.id] !== 'unavailable';
              return (
                <li key={x.id}>
                  <button
                    role="switch"
                    aria-checked={on}
                    onClick={() => dispatch({ type: 'toggle', actionId: x.id })}
                    title={`${money(x.costMru)} · ${days(x.durationDays)}`}
                    className={cx(
                      'chip py-1 transition-colors',
                      on ? 'border-line bg-surface-2 text-ink hover:border-accent/60' : 'border-block/50 bg-block/10 text-block line-through decoration-block/60',
                    )}
                  >
                    {on ? <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" /> : <Lock size={11} aria-hidden="true" />}
                    {x.title}
                    <span className="sr-only">{on ? ' (available)' : ' (unavailable)'}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-1.5 text-xs text-muted">Tap an action to make it unavailable (refused, out of stock, office closed…). The engine re-solves instantly.</p>
        </div>
        {isModified(state) && (
          <button className="btn-ghost btn-sm" onClick={() => dispatch({ type: 'reset' })}>
            <RotateCcw size={13} aria-hidden="true" /> Reset {SCENARIO_LABEL[state.scenario]} values
          </button>
        )}
      </div>
    </Panel>
  );
}

function GenomePanel({ snap, a, names, active, dim }: PanelProps & { snap: WorkspaceSnapshot; a: Analysis; names: Names }) {
  const r = a.result;
  const plan = new Set(r.selectedActionIds);
  const state = new Map(snap.actions.map((x) => [x.id, x.state]));
  return (
    <Panel id="genome" eyebrow="Opportunity Genome" title="What each opportunity is made of" active={active} dim={dim}>
      <ul className="grid gap-2.5 md:grid-cols-2">
        {r.verdicts.map((v) => {
          const segs = genomeSegments(snap, v.opportunityId, r.selectedActionIds);
          const reqs = snap.requirements.filter((q) => q.opportunityId === v.opportunityId);
          const met = segs.filter((x) => x === 'done' || x === 'planned').length;
          return (
            <li key={v.opportunityId} className="flex gap-3 rounded-xl border border-line bg-bg/40 p-3">
              <GenomeRing segments={segs} label={`${names.opp(v.opportunityId)}: ${met} of ${segs.length} requirements met by the plan`} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium" title={names.opp(v.opportunityId)}>
                  {names.opp(v.opportunityId)}
                </p>
                <div className="mt-1">
                  <StatusBadge status={v.status} atRisk={v.atRisk} />
                </div>
                <ul className="mt-2 flex flex-wrap gap-1">
                  {[...new Set(reqs.flatMap((q) => exprLeaves(q.expression)))].map((id) => {
                    const st = state.get(id);
                    const tone =
                      st === 'completed'
                        ? 'border-accent/50 bg-accent/10 text-accent'
                        : st === 'unavailable'
                          ? 'border-block/50 bg-block/10 text-block line-through decoration-block/60'
                          : plan.has(id)
                            ? 'border-accent/40 text-ink'
                            : 'border-line text-muted';
                    const word = st === 'completed' ? 'done' : st === 'unavailable' ? 'unavailable' : plan.has(id) ? 'in plan' : 'not planned';
                    return (
                      <li key={id} className={cx('chip', tone)} title={word}>
                        {names.act(id)}
                        <span className="sr-only"> ({word})</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-muted">Ring: one arc per requirement — solid = done, dashed green = met by the plan, red = can no longer be met, grey = missing.</p>
    </Panel>
  );
}

function GraphPanel({
  snap,
  a,
  names,
  pick,
  onPick,
  spot,
  active,
  dim,
}: PanelProps & { snap: WorkspaceSnapshot; a: Analysis; names: Names; pick: string | null; onPick: (id: string | null) => void; spot: boolean }) {
  const r = a.result;
  const acts = snap.actions;
  const opps = r.verdicts;
  const edges = useMemo(() => {
    const out: { from: string; to: string }[] = [];
    for (const q of snap.requirements) for (const id of exprLeaves(q.expression)) if (!out.some((e) => e.from === id && e.to === q.opportunityId)) out.push({ from: id, to: q.opportunityId });
    return out;
  }, [snap]);
  const ROW = 36;
  const GAP = 8;
  const pitch = ROW + GAP;
  const rows = Math.max(acts.length, opps.length);
  const H = rows * pitch - GAP;
  const offA = ((rows - acts.length) * pitch) / 2;
  const offO = ((rows - opps.length) * pitch) / 2;
  const yA = (i: number) => offA + i * pitch + ROW / 2;
  const yO = (i: number) => offO + i * pitch + ROW / 2;
  const stepOf = new Map(r.orderedSchedule.map((x, i) => [x.actionId, i + 1]));
  const hub = [...a.local].sort((x, y) => y.degree - x.degree || (x.actionId < y.actionId ? -1 : 1))[0]?.actionId;
  const linked = (e: { from: string; to: string }) => pick !== null && (e.from === pick || e.to === pick);
  const isLinkedNode = (id: string) => pick === id || edges.some((e) => linked(e) && (e.from === id || e.to === id));
  const deps = snap.dependencies;
  const loss = new Map(a.keystones.map((k) => [k.actionId, k.scoreLoss]));
  const pickedAct = pick ? acts.find((x) => x.id === pick) : undefined;
  return (
    <Panel id="graph" eyebrow="Shared Action Graph" title="One action, counted once, feeding every door" active={active} dim={dim}>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(40px,0.6fr)_minmax(0,1fr)] items-start">
        <ul className="space-y-2" aria-label="Actions">
          {acts.map((x, i) => {
            const on = x.state !== 'unavailable';
            return (
              <li key={x.id} style={{ marginTop: i === 0 ? offA : undefined }}>
                <button
                  onClick={() => onPick(pick === x.id ? null : x.id)}
                  aria-pressed={pick === x.id}
                  title={`${x.title} · ${money(x.costMru)} · ${days(x.durationDays)}`}
                  className={cx(
                    'flex h-9 w-full items-center gap-1.5 rounded-lg border px-2 text-left text-xs transition-colors',
                    pick === x.id ? 'border-accent bg-accent/15' : stepOf.has(x.id) ? 'border-accent/50 bg-surface-2' : 'border-line bg-bg/50',
                    !on && 'border-block/50 text-block line-through decoration-block/60',
                    pick && !isLinkedNode(x.id) && 'opacity-40',
                    spot && x.id === hub && 'ring-2 ring-accent ring-offset-2 ring-offset-surface',
                  )}
                >
                  {stepOf.has(x.id) ? (
                    <span className="num grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent text-[10px] font-semibold text-bg" aria-label={`plan step ${stepOf.get(x.id)}`}>
                      {stepOf.get(x.id)}
                    </span>
                  ) : x.state === 'completed' ? (
                    <Check size={12} className="shrink-0 text-accent" aria-label="done" />
                  ) : !on ? (
                    <Lock size={11} className="shrink-0" aria-label="unavailable" />
                  ) : null}
                  <span className="truncate">{x.title}</span>
                  {(loss.get(x.id) ?? 0) > 0 && <Crown size={11} className="ml-auto shrink-0 text-cond" aria-label="keystone" />}
                </button>
              </li>
            );
          })}
        </ul>
        <svg className="w-full" style={{ height: H }} viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" aria-hidden="true">
          {edges.map((e) => {
            const i = acts.findIndex((x) => x.id === e.from);
            const j = opps.findIndex((v) => v.opportunityId === e.to);
            if (i < 0 || j < 0) return null;
            const hot = linked(e);
            const planned = stepOf.has(e.from) || acts[i]!.state === 'completed';
            return (
              <path
                key={`${e.from}-${e.to}`}
                d={`M 0 ${yA(i)} C 50 ${yA(i)}, 50 ${yO(j)}, 100 ${yO(j)}`}
                fill="none"
                vectorEffect="non-scaling-stroke"
                stroke={hot ? '#BAFA83' : acts[i]!.state === 'unavailable' ? '#EF7474' : planned ? '#7FB85A' : '#303B30'}
                strokeWidth={hot ? 2.5 : 1.5}
                strokeDasharray={acts[i]!.state === 'unavailable' ? '3 3' : undefined}
                opacity={pick && !hot ? 0.25 : 1}
              />
            );
          })}
        </svg>
        <ul className="space-y-2" aria-label="Opportunities">
          {opps.map((v, i) => {
            const m = STATUS_META[v.status];
            const Icon = m.icon;
            return (
              <li key={v.opportunityId} style={{ marginTop: i === 0 ? offO : undefined }}>
                <button
                  onClick={() => onPick(pick === v.opportunityId ? null : v.opportunityId)}
                  aria-pressed={pick === v.opportunityId}
                  title={`${names.opp(v.opportunityId)} — ${m.label}`}
                  className={cx(
                    'flex h-9 w-full items-center gap-1.5 rounded-lg border px-2 text-left text-xs transition-colors',
                    pick === v.opportunityId ? 'border-accent bg-accent/15' : 'border-line bg-bg/50',
                    pick && !isLinkedNode(v.opportunityId) && 'opacity-40',
                  )}
                >
                  <Icon size={12} className={cx('shrink-0', m.tone.split(' ')[0])} aria-hidden="true" />
                  <span className="truncate">{names.opp(v.opportunityId)}</span>
                  <span className="sr-only"> — {m.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <p className="mt-3 min-h-[2.5rem] text-sm text-muted" aria-live="polite">
        {pickedAct ? (
          <>
            <span className="text-ink">{pickedAct.title}</span> feeds {names.list(edges.filter((e) => e.from === pickedAct.id).map((e) => e.to), 'opp') || 'no opportunity'}
            {stepOf.has(pickedAct.id) ? ` · plan step ${stepOf.get(pickedAct.id)}` : pickedAct.state === 'completed' ? ' · already done' : pickedAct.state === 'unavailable' ? ' · unavailable' : ' · not in the plan'}
            {deps.filter((d) => d.actionId === pickedAct.id).map((d) => ` · after ${names.act(d.prerequisiteId)}`)}.
          </>
        ) : pick ? (
          <>
            <span className="text-ink">{names.opp(pick)}</span> needs {names.list(edges.filter((e) => e.to === pick).map((e) => e.from), 'act')}.
          </>
        ) : (
          'Select an action or an opportunity to trace its links. Numbers are plan steps; a crown marks an action whose loss would cost score.'
        )}
      </p>
    </Panel>
  );
}

function SolverPanel({ snap, a, names, spot, active, dim }: PanelProps & { snap: WorkspaceSnapshot; a: Analysis; names: Names; spot: boolean }) {
  const r = a.result;
  const unit = r.policy === 'COUNT' ? 'opportunities' : 'points';
  return (
    <Panel
      id="solver"
      eyebrow="Unlock Solver"
      title="The optimal plan for these resources"
      active={active}
      dim={dim}
      aside={
        r.status === 'optimal' ? (
          <span className="chip border-proof/50 bg-proof/10 text-proof" title="Exhaustive exact search over the model">
            <Check size={12} aria-hidden="true" /> Proven optimal
          </span>
        ) : (
          <span className="chip border-cond/50 text-cond">Search bounded</span>
        )
      }
    >
      <div className={cx('flex flex-wrap items-end gap-x-6 gap-y-2 rounded-xl p-2', spot && 'ring-2 ring-accent ring-offset-2 ring-offset-surface')}>
        <p>
          <span className="num text-4xl font-semibold text-accent">{r.score}</span>
          <span className="num text-lg text-muted"> / {r.maxScore}</span>
          <span className="ml-1.5 text-sm text-muted">{unit}</span>
        </p>
        <dl className="grid grid-cols-3 gap-x-5 text-sm">
          {(
            [
              ['Cost', money(r.totalCost)],
              ['Time', days(r.totalDuration)],
              ['States', r.evaluatedStates.toLocaleString('en-US')],
            ] as const
          ).map(([k, v]) => (
            <div key={k}>
              <dt className="eyebrow">{k}</dt>
              <dd className="num">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="mt-2 text-xs text-muted">
        Within {money(snap.workspace.budgetMru)} and {days(snap.workspace.horizonDays)}, respecting every deadline and prerequisite.
      </p>
      <ol className="mt-3 flex flex-wrap gap-1.5" aria-label="Ordered plan">
        {r.orderedSchedule.length === 0 && <li className="text-sm text-muted">No pending action is worth doing with these resources.</li>}
        {r.orderedSchedule.map((x, i) => (
          <li key={x.actionId} className="chip border-accent/40 bg-accent/5 py-1 text-ink">
            <span className="num text-accent">{i + 1}</span> {names.act(x.actionId)}
            <span className="num text-muted">
              d{x.startDay}→{x.endDay} · {x.costMru.toLocaleString('en-US')}
            </span>
          </li>
        ))}
      </ol>
      <ul className="mt-3 divide-y divide-line text-sm">
        {r.verdicts.map((v) => (
          <li key={v.opportunityId} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
            <span className="min-w-0 truncate">{names.opp(v.opportunityId)}</span>
            <StatusBadge status={v.status} atRisk={v.atRisk} />
            {v.status !== 'FEASIBLE' && v.status !== 'READY' && v.reasons[0] && <span className="w-full text-xs text-muted">{v.reasons[0]}</span>}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function DeltaPanel({ snap, a, names, dispatch, spot, active, dim }: PanelProps & { snap: WorkspaceSnapshot; a: Analysis; names: Names; dispatch: Dispatch; spot: boolean }) {
  const d = a.delta;
  const unit = a.result.policy === 'COUNT' ? 'opportunities' : 'points';
  const apply = (o: DeltaOption) => dispatch({ type: 'resources', budgetMru: snap.workspace.budgetMru + o.deltaMru, horizonDays: snap.workspace.horizonDays + o.deltaDays });
  const options: { title: string; o: DeltaOption }[] = [];
  if (d?.budgetOnly) options.push({ title: 'Budget alone', o: d.budgetOnly });
  if (d?.timeOnly) options.push({ title: 'Time alone', o: d.timeOnly });
  // A joint option equal to a single-resource one is listed once (also keeps React keys unique).
  for (const o of d?.joint ?? [])
    if (options.length < 4 && !options.some((x) => x.o.deltaMru === o.deltaMru && x.o.deltaDays === o.deltaDays)) options.push({ title: 'Money & time together', o });
  return (
    <Panel id="delta" eyebrow="Unlock Delta" title="The smallest change that unlocks strictly more" active={active} dim={dim}>
      {options.length === 0 ? (
        <p className="text-sm text-muted">Nothing beats the current score whatever you add: it is the best reachable in this model.</p>
      ) : (
        <ul className="grid gap-2.5 sm:grid-cols-2">
          {options.map(({ title, o }, i) => (
            <li key={`${title}:${o.deltaMru}:${o.deltaDays}`} className="rounded-xl border border-accent/40 bg-accent/[0.04] p-3.5">
              <p className="eyebrow">{title}</p>
              <p className="num mt-1 text-2xl font-semibold text-accent">{deltaText(o)}</p>
              <p className="mt-1 text-sm">
                → <span className="num">{o.plan.score}</span> {unit}
                {o.gained.length > 0 && (
                  <>
                    {' '}
                    · gains <span className="text-accent">{names.list(o.gained, 'opp')}</span>
                  </>
                )}
                {o.lost.length > 0 && (
                  <>
                    {' '}
                    · drops <span className="text-block">{names.list(o.lost, 'opp')}</span>
                  </>
                )}
              </p>
              <button className={cx('btn-ghost btn-sm mt-2', spot && i === 0 && 'ring-2 ring-accent ring-offset-2 ring-offset-surface')} onClick={() => apply(o)}>
                <Check size={13} aria-hidden="true" /> Try it
              </button>
            </li>
          ))}
        </ul>
      )}
      {d && <p className="mt-3 text-xs text-muted">{d.reason}</p>}
    </Panel>
  );
}

function LadderPanel({ snap, a, dispatch, active, dim }: PanelProps & { snap: WorkspaceSnapshot; a: Analysis; dispatch: Dispatch }) {
  const r = a.result;
  return (
    <Panel id="ladder" eyebrow="Unlock Ladder" title="Exact best score at every resource level" active={active} dim={dim}>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <p className="mb-1 text-sm font-medium">Budget grows · time fixed at {days(snap.workspace.horizonDays)}</p>
          <LadderChart steps={a.ladderBudget} current={snap.workspace.budgetMru} maxScore={r.maxScore} unit="MRU" label="Best score as budget grows, horizon fixed" onPick={(v) => dispatch({ type: 'budget', value: v })} />
        </div>
        <div>
          <p className="mb-1 text-sm font-medium">Time grows · budget fixed at {money(snap.workspace.budgetMru)}</p>
          <LadderChart steps={a.ladderTime} current={snap.workspace.horizonDays} maxScore={r.maxScore} unit="days" label="Best score as horizon grows, budget fixed" onPick={(v) => dispatch({ type: 'horizon', value: v })} />
        </div>
      </div>
      <p className="mt-2 text-xs text-muted">Each step is the smallest level at which the optimal score increases. Select a step to move there.</p>
    </Panel>
  );
}

function InclusionPanel({ a, names, active, dim }: PanelProps & { a: Analysis; names: Names }) {
  return (
    <Panel id="inclusion" eyebrow="Price of Inclusion" title="What would it take to also get…?" active={active} dim={dim}>
      {a.inclusion.length === 0 ? (
        <p className="text-sm text-muted">Every reachable opportunity is already in the plan.</p>
      ) : (
        <ul className="divide-y divide-line">
          {a.inclusion.map((p) => (
            <li key={p.opportunityId} className="py-2.5 text-sm">
              <p className="font-medium">{names.opp(p.opportunityId)}</p>
              {p.kind === 'tradeoff' && (
                <p className="mt-0.5 text-muted">
                  Reachable now, but forcing it gives a score of <span className="num text-ink">{p.plan.score}</span> ({p.scoreChange >= 0 ? '+' : ''}
                  {p.scoreChange})
                  {p.lost.length > 0 && (
                    <>
                      {' '}
                      and gives up <span className="text-block">{names.list(p.lost, 'opp')}</span>
                    </>
                  )}
                  .
                </p>
              )}
              {p.kind === 'needs-resources' && (
                <p className="mt-0.5 text-muted">
                  Needs at least <span className="num text-ink">{p.options.slice(0, 3).map(deltaText).join(', or ')}</span>. With that, the best plan including it scores{' '}
                  <span className="num text-ink">{p.options[0]!.plan.score}</span>.
                </p>
              )}
              {p.kind === 'impossible' && <p className="mt-0.5 text-block">Impossible in this model whatever the resources (deadline or unavailable action).</p>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function FragilityPanel({ state, a, names, dispatch, spot, active, dim }: PanelProps & { state: TourState; a: Analysis; names: Names; dispatch: Dispatch; spot: boolean }) {
  const unit = a.result.policy === 'COUNT' ? 'opportunities' : 'points';
  const local = new Map(a.local.map((x) => [x.actionId, x]));
  const o = state.overrides[state.scenario];
  const lost = Object.keys(o.availability).filter((id) => o.availability[id] === 'unavailable');
  const top = a.keystones[0];
  return (
    <Panel id="fragility" eyebrow="Action Fragility" title="Local links vs. real importance" active={active} dim={dim}>
      <div className="-mx-1 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left">
              <th scope="col" className="eyebrow px-1 py-1.5 font-normal">Pending action</th>
              <th scope="col" className="eyebrow px-1 py-1.5 text-right font-normal">Links</th>
              <th scope="col" className="eyebrow px-1 py-1.5 text-right font-normal">Loss</th>
              <th scope="col" className="px-1 py-1.5">
                <span className="sr-only">Simulate</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {a.keystones.map((k, i) => (
              <tr key={k.actionId} className={cx(spot && i === 0 && k.scoreLoss > 0 && 'bg-accent/[0.06] outline outline-2 -outline-offset-2 outline-accent/70')}>
                <th scope="row" className="px-1 py-1.5 text-left font-normal">
                  <span className="flex items-center gap-1.5">
                    {k.scoreLoss > 0 && <Crown size={12} className="shrink-0 text-cond" aria-hidden="true" />}
                    {names.act(k.actionId)}
                    {k.inCurrentPlan && <span className="chip shrink-0 whitespace-nowrap border-accent/40 text-accent">in plan</span>}
                  </span>
                </th>
                <td className="num px-1 py-1.5 text-right text-muted">{local.get(k.actionId)?.degree ?? 0}</td>
                <td className={cx('num px-1 py-1.5 text-right', k.scoreLoss > 0 ? 'text-cond' : 'text-muted')}>{k.scoreLoss > 0 ? `−${k.scoreLoss}` : '0'}</td>
                <td className="px-1 py-1.5 text-right">
                  <button
                    className="btn-ghost btn-sm whitespace-nowrap"
                    onClick={() => dispatch({ type: 'toggle', actionId: k.actionId })}
                    aria-label={`Simulate losing ${names.act(k.actionId)}`}
                    title="Simulate losing it"
                  >
                    <Lock size={12} aria-hidden="true" />
                    <span className="hidden sm:inline">Simulate losing it</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {top && top.scoreLoss > 0 && (
        <p className="mt-3 text-sm text-muted">
          Rescue plan without <span className="text-ink">{names.act(top.actionId)}</span>: {names.list(top.rescuePlan.actionIds, 'act') || 'nothing'} →{' '}
          <span className="num text-ink">{top.rescuePlan.score}</span> {unit}.
        </p>
      )}
      {lost.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-sm">
          <span className="text-muted">Unavailable now:</span>
          {lost.map((id) => (
            <button key={id} className="chip border-block/50 bg-block/10 py-1 text-block" onClick={() => dispatch({ type: 'toggle', actionId: id })} aria-label={`Restore ${names.act(id)}`}>
              <Undo2 size={11} aria-hidden="true" /> {names.act(id)}
            </button>
          ))}
        </div>
      )}
      <p className="mt-2 text-xs text-muted">Links = how many opportunities mention the action (local). Loss = exact score lost by the optimal plan if it disappeared (global, re-solved).</p>
    </Panel>
  );
}

function BenchmarkPanel({ a, names, spot, active, dim }: PanelProps & { a: Analysis; names: Names; spot: boolean }) {
  const r = a.result;
  const unit = r.policy === 'COUNT' ? 'opportunities' : 'points';
  const rows = [{ id: 'optimal', label: 'UNLOCK optimal plan', score: r.score, cost: r.totalCost, time: r.totalDuration, opps: r.feasibleOpportunityIds }].concat(
    a.baselines.map((b) => ({ id: b.id, label: b.label, score: b.score, cost: b.cost, time: b.time, opps: b.opportunityIds })),
  );
  return (
    <Panel id="benchmarks" eyebrow="Strategy Benchmarks" title="Optimizer vs. rules of thumb" active={active} dim={dim}>
      <ul className="space-y-3">
        {rows.map((x, i) => (
          <li key={x.id} className={cx('rounded-xl p-2', i === 0 && spot && 'ring-2 ring-accent ring-offset-2 ring-offset-surface')}>
            <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
              <span className={cx(i === 0 ? 'font-medium text-ink' : 'text-ink/90')}>{x.label}</span>
              <span className="num">
                {x.score} <span className="text-muted">/ {r.maxScore}</span>
              </span>
            </div>
            <Meter value={x.score} max={r.maxScore} label={`${x.label}: ${x.score} of ${r.maxScore} ${unit}`} tone={i === 0 ? 'accent' : x.score < r.score ? 'cond' : 'accent'} />
            <p className="mt-1 text-xs text-muted">
              {names.list(x.opps, 'opp') || 'nothing unlocked'} · {money(x.cost)} · {days(x.time)}
            </p>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted">Same budget, horizon, deadlines and shared actions for every strategy. No figure here is a market statistic.</p>
    </Panel>
  );
}

/** Route entry: the tour itself never touches workspaces; only the explicit hand-off below opens the local demo workspace. */
export default function TourView() {
  const ws = useWorkspace();
  const openFull = async (sc: TourScenario) => {
    const name = baseScenario(sc).workspace.name;
    const existing = ws.list.demo.find((x) => x.name === name);
    if (existing ? await ws.open('demo', existing.id) : await ws.create('demo', sc)) go({ view: 'lab' });
  };
  return <Tour onExit={() => go({ view: 'landing' })} onOpenFull={(sc) => void openFull(sc)} />;
}
