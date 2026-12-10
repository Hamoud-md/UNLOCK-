import type { Analysis } from '../../application/analyze';
import { exprLeaves } from '../../domain/expr';
import { goldenScenario, showcaseScenario } from '../../domain/scenarios';
import { LIMITS, type ActionState, type WorkspaceSnapshot } from '../../domain/types';
import { days, money, signed } from '../../components/status';

/**
 * Interactive guided demo — pure model.
 * The tour never reads or writes a repository: its data lives only in this in-memory state,
 * starts from the fictitious built-in scenarios and is analysed by the real engine (`analyze`).
 */

export type TourScenario = 'golden' | 'showcase';
export type PanelId = 'controls' | 'genome' | 'graph' | 'solver' | 'delta' | 'ladder' | 'inclusion' | 'fragility' | 'benchmarks';

export interface TourStep {
  id: 'genome' | 'graph' | 'solver' | 'delta' | 'inclusion' | 'fragility' | 'benchmarks';
  scenario: TourScenario;
  innovations: string[];
  title: string;
  body: string;
  tryIt: string;
  /** Panels highlighted at this step; the first one is scrolled into view. */
  focus: PanelId[];
}

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'genome',
    scenario: 'golden',
    innovations: ['Opportunity Genome'],
    title: 'Every opportunity has a genome',
    body: 'UNLOCK breaks each opportunity into its requirements and the concrete actions behind them. The ring shows how many requirements the optimal plan meets; red means one can no longer be met.',
    tryIt: 'In “Resources & actions”, mark Transcript unavailable and watch the genomes that depend on it turn red.',
    focus: ['genome', 'controls'],
  },
  {
    id: 'graph',
    scenario: 'golden',
    innovations: ['Shared Action Graph'],
    title: 'One action, many doors',
    body: 'Requirements overlap. The Shared Action Graph gives each action a single identity linked to every opportunity it serves, so a transcript is paid for once and counted everywhere.',
    tryIt: 'Select an action in the graph to trace every opportunity it feeds.',
    focus: ['graph'],
  },
  {
    id: 'solver',
    scenario: 'golden',
    innovations: ['Unlock Solver'],
    title: 'The exact optimal plan',
    body: 'The Unlock Solver searches every feasible combination and order of actions under your budget, your horizon and each deadline, and returns a plan proven optimal for this model — not a heuristic guess.',
    tryIt: 'Drag the budget or the time available: the plan is recomputed live by the engine.',
    focus: ['solver', 'controls'],
  },
  {
    id: 'delta',
    scenario: 'golden',
    innovations: ['Unlock Delta', 'Unlock Ladder'],
    title: 'The smallest change that unlocks more',
    body: 'Unlock Delta computes the minimum extra money and days that strictly improve the result. The Unlock Ladder shows the exact best score at every level of one resource.',
    tryIt: 'Press “Try it” on a Delta, or select a step on a ladder to jump to that level.',
    focus: ['delta', 'ladder'],
  },
  {
    id: 'inclusion',
    scenario: 'showcase',
    innovations: ['Price of Inclusion'],
    title: 'What would it cost to also get…?',
    body: 'Now a richer fictitious student file (Showcase): weighted opportunities, OR-alternatives, an expired and a conditional call. Price of Inclusion tells you what you would give up — or need — to add an opportunity the plan left out.',
    tryIt: 'Raise the budget and see which prices change.',
    focus: ['inclusion'],
  },
  {
    id: 'fragility',
    scenario: 'showcase',
    innovations: ['Action Fragility'],
    title: 'Which action can you not afford to lose?',
    body: 'Counting links is misleading. Action Fragility removes each pending action in turn and re-solves exactly: the score you would lose is its real importance.',
    tryIt: 'Press “Simulate losing it” on the most critical action: the engine finds the best rescue plan.',
    focus: ['fragility'],
  },
  {
    id: 'benchmarks',
    scenario: 'showcase',
    innovations: ['Strategy Benchmarks'],
    title: 'Why not follow a simple rule?',
    body: 'The same file, solved by three common rules of thumb under the same constraints. The gap is what exact optimization is worth for this student.',
    tryIt: 'Change the resources and compare again — then explore freely.',
    focus: ['benchmarks'],
  },
] as const;

export const TOUR_LENGTH = TOUR_STEPS.length;

export interface ScenarioOverrides {
  budgetMru: number;
  horizonDays: number;
  /** Availability chosen by the visitor for pending actions (completed actions are fixed). */
  availability: Record<string, Exclude<ActionState, 'completed'>>;
}

export interface TourState {
  step: number;
  mode: 'guided' | 'free';
  scenario: TourScenario;
  overrides: Record<TourScenario, ScenarioOverrides>;
}

export type TourAction =
  | { type: 'next' }
  | { type: 'back' }
  | { type: 'goto'; step: number }
  | { type: 'skip' }
  | { type: 'resume' }
  | { type: 'restart' }
  | { type: 'scenario'; scenario: TourScenario }
  | { type: 'budget'; value: number }
  | { type: 'horizon'; value: number }
  | { type: 'resources'; budgetMru: number; horizonDays: number }
  | { type: 'toggle'; actionId: string }
  | { type: 'reset' };

export function baseScenario(id: TourScenario): WorkspaceSnapshot {
  return id === 'golden' ? goldenScenario() : showcaseScenario();
}

function baseOverrides(id: TourScenario): ScenarioOverrides {
  const s = baseScenario(id);
  const availability: ScenarioOverrides['availability'] = {};
  for (const a of s.actions) if (a.state !== 'completed') availability[a.id] = a.state;
  return { budgetMru: s.workspace.budgetMru, horizonDays: s.workspace.horizonDays, availability };
}

export function initialTourState(): TourState {
  return { step: 0, mode: 'guided', scenario: TOUR_STEPS[0]!.scenario, overrides: { golden: baseOverrides('golden'), showcase: baseOverrides('showcase') } };
}

const clampInt = (v: number, max: number) => (Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0);

function setOverrides(s: TourState, patch: Partial<ScenarioOverrides>): TourState {
  return { ...s, overrides: { ...s.overrides, [s.scenario]: { ...s.overrides[s.scenario], ...patch } } };
}

function atStep(s: TourState, step: number): TourState {
  const i = Math.min(TOUR_LENGTH - 1, Math.max(0, Math.trunc(step)));
  return { ...s, step: i, mode: 'guided', scenario: TOUR_STEPS[i]!.scenario };
}

export function tourReducer(s: TourState, a: TourAction): TourState {
  switch (a.type) {
    case 'next':
      // Past the last step the guide closes and the sandbox stays open for free exploration.
      return s.step >= TOUR_LENGTH - 1 ? { ...s, mode: 'free' } : atStep(s, s.step + 1);
    case 'back':
      return atStep(s, s.step - 1);
    case 'goto':
      return atStep(s, a.step);
    case 'skip':
      return { ...s, mode: 'free' };
    case 'resume':
      return atStep(s, s.step);
    case 'restart':
      return initialTourState();
    case 'scenario':
      return { ...s, scenario: a.scenario };
    case 'budget':
      return setOverrides(s, { budgetMru: clampInt(a.value, LIMITS.maxMoney) });
    case 'horizon':
      return setOverrides(s, { horizonDays: clampInt(a.value, LIMITS.maxDays) });
    case 'resources':
      return setOverrides(s, { budgetMru: clampInt(a.budgetMru, LIMITS.maxMoney), horizonDays: clampInt(a.horizonDays, LIMITS.maxDays) });
    case 'toggle': {
      const cur = s.overrides[s.scenario].availability[a.actionId];
      if (!cur) return s; // unknown or completed action: not toggleable
      return setOverrides(s, { availability: { ...s.overrides[s.scenario].availability, [a.actionId]: cur === 'available' ? 'unavailable' : 'available' } });
    }
    case 'reset':
      return { ...s, overrides: { ...s.overrides, [s.scenario]: baseOverrides(s.scenario) } };
  }
}

/** The snapshot the engine analyses: a fresh fictitious scenario with the visitor's overrides. */
export function tourSnapshot(s: TourState, scenario: TourScenario = s.scenario): WorkspaceSnapshot {
  const base = baseScenario(scenario);
  const o = s.overrides[scenario];
  return {
    ...base,
    workspace: { ...base.workspace, budgetMru: o.budgetMru, horizonDays: o.horizonDays },
    actions: base.actions.map((x) => (x.state === 'completed' ? x : { ...x, state: o.availability[x.id] ?? x.state })),
  };
}

/** Pending actions the visitor made unavailable (available in the original scenario). */
export function lostActions(s: TourState, scenario: TourScenario = s.scenario): string[] {
  const b = baseOverrides(scenario).availability;
  const o = s.overrides[scenario].availability;
  return Object.keys(o).filter((id) => o[id] === 'unavailable' && b[id] === 'available');
}

export function isModified(s: TourState, scenario: TourScenario = s.scenario): boolean {
  const b = baseOverrides(scenario);
  const o = s.overrides[scenario];
  return b.budgetMru !== o.budgetMru || b.horizonDays !== o.horizonDays || Object.keys(b.availability).some((k) => b.availability[k] !== o.availability[k]);
}

/* -------------------------------------------------------------- live facts -- */

const unitOf = (a: Analysis) => (a.result.policy === 'COUNT' ? 'opportunities' : 'points');

/**
 * Plain-language readout for a step, derived only from the engine's analysis of the current
 * snapshot. Nothing here is precomputed: every number comes from `a`.
 */
export function liveFacts(step: TourStep['id'], snap: WorkspaceSnapshot, a: Analysis): string[] {
  const r = a.result;
  if (r.status === 'invalid') return ['The engine rejected this input: ' + (r.errors[0]?.message ?? 'invalid workspace') + '.'];
  const act = (id: string) => snap.actions.find((x) => x.id === id)?.title ?? id;
  const opp = (id: string) => snap.opportunities.find((x) => x.id === id)?.title ?? id;
  const list = (ids: string[], f: (id: string) => string) => ids.map(f).join(', ');
  const unit = unitOf(a);
  switch (step) {
    case 'genome': {
      const blocked = r.verdicts.filter((v) => v.status === 'BLOCKED').map((v) => opp(v.opportunityId));
      return [
        `${snap.opportunities.length} opportunities, ${snap.requirements.length} requirements — built from only ${snap.actions.length} distinct actions.`,
        blocked.length ? `Out of reach right now: ${blocked.join(', ')}.` : 'No opportunity is out of reach with these resources.',
      ];
    }
    case 'graph': {
      const top = [...a.local].sort((x, y) => y.degree - x.degree || (x.actionId < y.actionId ? -1 : 1))[0];
      const links = snap.requirements.reduce((n, q) => n + exprLeaves(q.expression).length, 0);
      return [
        top ? `${act(top.actionId)} is shared by ${top.degree} opportunities: one effort, ${top.degree} doors.` : 'No shared action yet.',
        `${links} requirement links, ${snap.actions.length} action nodes — each action counted once.`,
      ];
    }
    case 'solver':
      return [
        `With ${money(snap.workspace.budgetMru)} and ${days(snap.workspace.horizonDays)}: ${r.selectedActionIds.length ? list(r.orderedSchedule.map((x) => x.actionId), act) : 'no action needed'}.`,
        `${r.score} / ${r.maxScore} ${unit} for ${money(r.totalCost)} in ${days(r.totalDuration)} — ${r.status === 'optimal' ? 'proven optimal' : 'best found (search bounded)'}, ${r.evaluatedStates.toLocaleString('en-US')} states explored.`,
      ];
    case 'delta': {
      const d = a.delta;
      const best = d?.budgetOnly ?? d?.timeOnly ?? d?.joint[0] ?? null;
      const nextB = a.ladderBudget.find((x) => x.value > snap.workspace.budgetMru);
      return [
        best
          ? `${[best.deltaMru ? signed(best.deltaMru, 'MRU') : '', best.deltaDays ? signed(best.deltaDays, 'd') : ''].filter(Boolean).join(' & ')} → ${best.plan.score} ${unit}${best.gained.length ? `, gaining ${list(best.gained, opp)}` : ''}.`
          : 'Nothing can improve this score whatever you add: it is the best reachable in this model.',
        nextB ? `Next budget step on the ladder: ${money(nextB.value)} → ${nextB.score} ${unit}.` : 'You are at the top of the budget ladder for this horizon.',
      ];
    }
    case 'inclusion': {
      if (!a.inclusion.length) return ['Every reachable opportunity is already in the plan: nothing left to price.'];
      return a.inclusion.slice(0, 3).map((p) =>
        p.kind === 'tradeoff'
          ? `${opp(p.opportunityId)}: possible now, but forcing it changes the score by ${p.scoreChange}${p.lost.length ? ` (gives up ${list(p.lost, opp)})` : ''}.`
          : p.kind === 'needs-resources'
            ? `${opp(p.opportunityId)}: needs at least ${[p.options[0]!.deltaMru ? signed(p.options[0]!.deltaMru, 'MRU') : '', p.options[0]!.deltaDays ? signed(p.options[0]!.deltaDays, 'd') : ''].filter(Boolean).join(' & ')}.`
            : `${opp(p.opportunityId)}: impossible in this model whatever the resources.`,
      );
    }
    case 'fragility': {
      const key = a.keystones[0];
      const pending = new Set(a.keystones.map((k) => k.actionId));
      const hub = [...a.local].filter((x) => pending.has(x.actionId)).sort((x, y) => y.degree - x.degree || (x.actionId < y.actionId ? -1 : 1))[0];
      if (!key || key.scoreLoss <= 0) return ['No single pending action is critical: losing any one of them costs nothing.'];
      const loss = (id: string) => a.keystones.find((k) => k.actionId === id)?.scoreLoss ?? 0;
      const deg = (id: string) => a.local.find((x) => x.actionId === id)?.degree ?? 0;
      return [
        `Most critical: ${act(key.actionId)} — losing it costs ${key.scoreLoss} ${unit} (linked to ${deg(key.actionId)} opportunities).`,
        hub && hub.actionId !== key.actionId
          ? `Most connected: ${act(hub.actionId)} (${hub.degree} links) — but losing it costs ${loss(hub.actionId)}.`
          : 'Here the most connected action is also the most critical.',
      ];
    }
    case 'benchmarks': {
      const best = Math.max(0, ...a.baselines.map((b) => b.score));
      return [
        `Optimal plan: ${r.score} ${unit}. ${a.baselines.map((b) => `${b.label}: ${b.score}`).join(' · ')}.`,
        r.score > 0 ? `The best rule of thumb reaches ${Math.round((best / r.score) * 100)}% of the optimum here.` : 'Nothing is reachable with these resources.',
      ];
    }
  }
}

