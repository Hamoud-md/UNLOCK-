import { conjunction, evalExpr } from './expr';
import { cmp } from './graph';
import { validateWorkspace } from './validate';
import {
  LIMITS,
  type Action,
  type Opportunity,
  type OpportunityStatus,
  type Policy,
  type ReqExpr,
  type ValidationIssue,
  type WorkspaceSnapshot,
} from './types';

export const ENGINE_VERSION = 'unlock-exact-dp/1.0.0';

export const MODEL_ASSUMPTIONS = [
  'Pending actions are executed one after another on a single resource (you), without preemption or administrative calendars.',
  'Each action is indivisible; its cost and duration are your editable estimates.',
  'Actions already completed and valid at day zero cost 0 MRU and 0 days and are never charged again.',
  'Unavailable actions are never chosen; an action whose prerequisite is unavailable cannot be chosen either.',
  'An opportunity counts only if eligibility is confirmed, its requirement list is confirmed, every requirement is confirmed, and its AND/OR expression is met on or before its own deadline.',
  'Extending your personal horizon never moves an official deadline.',
  'Success means the modelled requirements are met — not that an application will be accepted.',
];

/* ------------------------------------------------------------------ model -- */

export interface PreparedModel {
  snapshot: WorkspaceSnapshot;
  /** Pending (available) actions, sorted by id. Bit i of a mask = optional[i] is executed. */
  optional: Action[];
  /** Opportunities sorted by id. Bit j of a coverage = opps[j] is met in time. */
  opps: Opportunity[];
  oppExpr: ReqExpr[];
  prereqMask: number[];
  blocked: boolean[];
  cost: number[];
  dur: number[];
  completed: Set<string>;
  /** Opportunities worth tracking (not ineligible, not expired). */
  trackMask: number;
  /** Opportunities that can enter the confirmed score. */
  countableMask: number;
  satCache: Map<number, number>;
}

export function isCountable(o: Opportunity, reqs: { status: string }[]): boolean {
  return o.eligibility === 'eligible' && o.requirementsConfirmed && reqs.every((r) => r.status === 'confirmed');
}

export function prepareModel(s: WorkspaceSnapshot): PreparedModel {
  const optional = s.actions.filter((a) => a.state === 'available').sort((a, b) => cmp(a.id, b.id));
  const idx = new Map(optional.map((a, i) => [a.id, i]));
  const completed = new Set(s.actions.filter((a) => a.state === 'completed').map((a) => a.id));
  const prereqMask = optional.map(() => 0);
  const blocked = optional.map(() => false);
  for (const d of s.dependencies) {
    const i = idx.get(d.actionId);
    if (i === undefined) continue;
    const p = idx.get(d.prerequisiteId);
    if (p !== undefined) prereqMask[i]! |= 1 << p;
    else if (!completed.has(d.prerequisiteId)) blocked[i] = true; // prerequisite unavailable
  }
  // Propagate blocking through chains of prerequisites.
  let changed = true;
  while (changed) {
    changed = false;
    optional.forEach((_, i) => {
      if (blocked[i]) return;
      for (let p = 0; p < optional.length; p++)
        if (prereqMask[i]! & (1 << p) && blocked[p]) {
          blocked[i] = true;
          changed = true;
        }
    });
  }
  const opps = [...s.opportunities].sort((a, b) => cmp(a.id, b.id));
  let trackMask = 0;
  let countableMask = 0;
  const oppExpr = opps.map((o, j) => {
    const reqs = s.requirements.filter((r) => r.opportunityId === o.id).sort((a, b) => cmp(a.id, b.id));
    if (o.eligibility !== 'ineligible' && o.deadlineDay >= 0) trackMask |= 1 << j;
    if (o.eligibility !== 'ineligible' && o.deadlineDay >= 0 && isCountable(o, reqs)) countableMask |= 1 << j;
    return conjunction(reqs.map((r) => r.expression));
  });
  return {
    snapshot: s,
    optional,
    opps,
    oppExpr,
    prereqMask,
    blocked,
    cost: optional.map((a) => a.costMru),
    dur: optional.map((a) => a.durationDays),
    completed,
    trackMask,
    countableMask,
    satCache: new Map(),
  };
}

/** Opportunities (tracked) whose expression is met when exactly `mask` (plus completed) is done. */
export function satisfiedMask(m: PreparedModel, mask: number): number {
  const hit = m.satCache.get(mask);
  if (hit !== undefined) return hit;
  const done = (id: string) => {
    if (m.completed.has(id)) return true;
    const i = m.optional.findIndex((a) => a.id === id);
    return i >= 0 && (mask & (1 << i)) !== 0;
  };
  let out = 0;
  m.opps.forEach((_, j) => {
    if (m.trackMask & (1 << j) && evalExpr(m.oppExpr[j]!, done)) out |= 1 << j;
  });
  m.satCache.set(mask, out);
  return out;
}

function deadlineMask(m: PreparedModel, t: number): number {
  let out = 0;
  m.opps.forEach((o, j) => {
    if (o.deadlineDay >= t) out |= 1 << j;
  });
  return out;
}

export function popcount(x: number): number {
  let c = 0;
  while (x) {
    x &= x - 1;
    c++;
  }
  return c;
}

/* ------------------------------------------------------------ state space -- */

export interface PlanCandidate {
  mask: number;
  cost: number;
  time: number;
  /** Tracked opportunities met on time by this ordered plan (includes conditional ones). */
  cov: number;
  /** Execution order, as indices into model.optional. */
  seq: number[];
}

export interface StateSpace {
  model: PreparedModel;
  candidates: PlanCandidate[];
  /** For each tracked opportunity, the minimum total duration of any executable set meeting its expression. */
  fastestSatisfy: (number | null)[];
  evaluatedStates: number;
  complete: boolean;
}

function seqLess(a: number[], b: number[]): boolean {
  const n = Math.min(a.length, b.length);
  for (let k = 0; k < n; k++) if (a[k] !== b[k]) return a[k]! < b[k]!;
  return a.length < b.length;
}

/**
 * Exact dynamic programme over (mask, coverage) states, layer by layer (|mask| = k).
 * Cost and duration depend only on the mask, and coverage is monotone along any extension,
 * so for a given mask an entry (cov, seq) is dropped only if another entry has cov' ⊇ cov and seq' ≤ seq
 * (lexicographically): every extension of the dropped entry is then matched or beaten — a proof of dominance.
 * The space is independent of budget and horizon, so one exploration answers every resource question.
 */
export function exploreSpace(m: PreparedModel, maxStates: number = LIMITS.maxStates): StateSpace {
  const n = m.optional.length;
  type Rec = { cost: number; time: number; entries: { cov: number; seq: number[] }[] };
  const records = new Map<number, Rec>();
  const cov0 = satisfiedMask(m, 0) & m.trackMask & deadlineMask(m, 0);
  records.set(0, { cost: 0, time: 0, entries: [{ cov: cov0, seq: [] }] });
  let layer = [0];
  let evaluated = 1;
  let complete = true;

  const insert = (rec: Rec, cov: number, seq: number[]) => {
    for (const e of rec.entries) if ((e.cov & cov) === cov && !seqLess(seq, e.seq)) return;
    rec.entries = rec.entries.filter((e) => !((cov & e.cov) === e.cov && !seqLess(e.seq, seq)));
    rec.entries.push({ cov, seq });
  };

  outer: while (layer.length) {
    const next = new Set<number>();
    for (const mask of layer) {
      const rec = records.get(mask)!;
      for (let i = 0; i < n; i++) {
        const bit = 1 << i;
        if (mask & bit || m.blocked[i] || (m.prereqMask[i]! & mask) !== m.prereqMask[i]) continue;
        const nm = mask | bit;
        const t = rec.time + m.dur[i]!;
        const add = satisfiedMask(m, nm) & m.trackMask & deadlineMask(m, t);
        let target = records.get(nm);
        if (!target) {
          target = { cost: rec.cost + m.cost[i]!, time: t, entries: [] };
          records.set(nm, target);
        }
        for (const e of rec.entries) {
          if (++evaluated > maxStates) {
            complete = false;
            break outer;
          }
          insert(target, e.cov | add, [...e.seq, i]);
        }
        next.add(nm);
      }
    }
    layer = [...next].sort((a, b) => a - b);
  }

  const candidates: PlanCandidate[] = [];
  const fastestSatisfy: (number | null)[] = m.opps.map(() => null);
  for (const [mask, rec] of records) {
    const sat = satisfiedMask(m, mask);
    m.opps.forEach((_, j) => {
      if (sat & (1 << j)) fastestSatisfy[j] = Math.min(fastestSatisfy[j] ?? Infinity, rec.time);
    });
    for (const e of rec.entries) candidates.push({ mask, cost: rec.cost, time: rec.time, cov: e.cov, seq: e.seq });
  }
  return { model: m, candidates, fastestSatisfy, evaluatedStates: Math.min(evaluated, maxStates), complete };
}

/* ---------------------------------------------------------------- ranking -- */

export function scoreOf(m: PreparedModel, cov: number, policy: Policy): number {
  const c = cov & m.countableMask;
  if (policy === 'COUNT') return popcount(c);
  let s = 0;
  m.opps.forEach((o, j) => {
    if (c & (1 << j)) s += o.weight;
  });
  return s;
}

/** Total order: score ↓, confirmed count ↓, cost ↑, duration ↑, action ids (execution order) lexicographic ↑. */
export function compareCandidates(m: PreparedModel, policy: Policy, a: PlanCandidate, b: PlanCandidate): number {
  const d1 = scoreOf(m, b.cov, policy) - scoreOf(m, a.cov, policy);
  if (d1) return d1;
  const d2 = popcount(b.cov & m.countableMask) - popcount(a.cov & m.countableMask);
  if (d2) return d2;
  if (a.cost !== b.cost) return a.cost - b.cost;
  if (a.time !== b.time) return a.time - b.time;
  return seqLess(a.seq, b.seq) ? -1 : seqLess(b.seq, a.seq) ? 1 : 0;
}

export function bestWithin(
  space: StateSpace,
  budget: number,
  horizon: number,
  policy: Policy,
  filter?: (c: PlanCandidate) => boolean,
): PlanCandidate | null {
  let best: PlanCandidate | null = null;
  for (const c of space.candidates) {
    if (c.cost > budget || c.time > horizon || (filter && !filter(c))) continue;
    if (!best || compareCandidates(space.model, policy, c, best) < 0) best = c;
  }
  return best;
}

/* ------------------------------------------------------- sequence replay -- */

export interface SequenceEvaluation {
  valid: boolean;
  invalidReason: string | null;
  cost: number;
  time: number;
  cov: number;
  completionDay: (number | null)[];
  steps: { actionId: string; startDay: number; endDay: number; costMru: number }[];
}

/** Replays an ordered list of pending action ids and reports what it meets, and when. */
export function evaluateSequence(m: PreparedModel, actionIds: string[]): SequenceEvaluation {
  const completionDay: (number | null)[] = m.opps.map(() => null);
  let mask = 0;
  let cost = 0;
  let time = 0;
  let cov = 0;
  const steps: SequenceEvaluation['steps'] = [];
  const mark = (t: number) => {
    const add = satisfiedMask(m, mask) & m.trackMask & deadlineMask(m, t) & ~cov;
    m.opps.forEach((_, j) => {
      if (add & (1 << j)) completionDay[j] = t;
    });
    cov |= add;
  };
  mark(0);
  for (const id of actionIds) {
    const i = m.optional.findIndex((a) => a.id === id);
    const fail = (r: string): SequenceEvaluation => ({ valid: false, invalidReason: r, cost, time, cov, completionDay, steps });
    if (i < 0) return fail(`Action ${id} is not pending (completed or unavailable)`);
    if (mask & (1 << i)) return fail(`Action ${id} appears twice`);
    if (m.blocked[i]) return fail(`Action ${id} has an unavailable prerequisite`);
    if ((m.prereqMask[i]! & mask) !== m.prereqMask[i]) return fail(`Action ${id} is scheduled before its prerequisites`);
    steps.push({ actionId: id, startDay: time, endDay: time + m.dur[i]!, costMru: m.cost[i]! });
    mask |= 1 << i;
    cost += m.cost[i]!;
    time += m.dur[i]!;
    mark(time);
  }
  return { valid: true, invalidReason: null, cost, time, cov, completionDay, steps };
}

/* ----------------------------------------------------------------- result -- */

export interface OpportunityVerdict {
  opportunityId: string;
  status: OpportunityStatus;
  reasons: string[];
  completionDay: number | null;
  slackDays: number | null;
  atRisk: boolean;
  /** For CONDITIONAL opportunities: the chosen plan would also meet it if it were confirmed. */
  metByPlanIfConfirmed: boolean;
}

export interface SolveResult {
  engineVersion: string;
  inputRevision: number;
  policy: Policy;
  budgetMru: number;
  horizonDays: number;
  atRiskThresholdDays: number;
  modelAssumptions: string[];
  status: 'optimal' | 'bounded' | 'invalid';
  selectedActionIds: string[];
  orderedSchedule: { actionId: string; startDay: number; endDay: number; costMru: number }[];
  feasibleOpportunityIds: string[];
  score: number;
  count: number;
  /** Score if every countable opportunity were met (upper bound shown as "x / max"). */
  maxScore: number;
  countableCount: number;
  totalCost: number;
  totalDuration: number;
  verdicts: OpportunityVerdict[];
  reasonsByOpportunity: Record<string, string[]>;
  evaluatedStates: number;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export function invalidResult(s: Partial<WorkspaceSnapshot> | null, errors: ValidationIssue[], warnings: ValidationIssue[] = []): SolveResult {
  const ws = s?.workspace;
  return {
    engineVersion: ENGINE_VERSION,
    inputRevision: ws?.revision ?? 0,
    policy: ws?.policy ?? 'COUNT',
    budgetMru: ws?.budgetMru ?? 0,
    horizonDays: ws?.horizonDays ?? 0,
    atRiskThresholdDays: ws?.atRiskThresholdDays ?? 0,
    modelAssumptions: MODEL_ASSUMPTIONS,
    status: 'invalid',
    selectedActionIds: [],
    orderedSchedule: [],
    feasibleOpportunityIds: [],
    score: 0,
    count: 0,
    maxScore: 0,
    countableCount: 0,
    totalCost: 0,
    totalDuration: 0,
    verdicts: [],
    reasonsByOpportunity: {},
    evaluatedStates: 0,
    errors,
    warnings,
  };
}

const money = (n: number) => `${n.toLocaleString('en-US')} MRU`;
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/** Builds the full result for given resources from an explored space. */
export function resultFromSpace(
  space: StateSpace,
  budget: number,
  horizon: number,
  policy: Policy,
  warnings: ValidationIssue[] = [],
  filter?: (c: PlanCandidate) => boolean,
): SolveResult {
  const m = space.model;
  const s = m.snapshot;
  const best = bestWithin(space, budget, horizon, policy, filter)!; // the empty plan always qualifies
  const ev = evaluateSequence(m, best.seq.map((i) => m.optional[i]!.id));
  let anyWithin = 0;
  let anyAtAll = 0;
  for (const c of space.candidates) {
    if (filter && !filter(c)) continue;
    anyAtAll |= c.cov;
    if (c.cost <= budget && c.time <= horizon) anyWithin |= c.cov;
  }
  const sat0 = satisfiedMask(m, 0);
  const title = (id: string) => s.actions.find((a) => a.id === id)?.title ?? id;
  const verdicts: OpportunityVerdict[] = m.opps.map((o, j) => {
    const bit = 1 << j;
    const reqs = s.requirements.filter((r) => r.opportunityId === o.id);
    const reasons: string[] = [];
    const base = { opportunityId: o.id, completionDay: null, slackDays: null, atRisk: false, metByPlanIfConfirmed: false };
    if (o.eligibility === 'ineligible') return { ...base, status: 'INELIGIBLE', reasons: ['Marked ineligible — never counted.'] };
    if (o.deadlineDay < 0) return { ...base, status: 'EXPIRED', reasons: [`Deadline passed ${days(-o.deadlineDay)} ago.`] };
    if (!(m.countableMask & bit)) {
      if (o.eligibility === 'unknown') reasons.push('Eligibility not yet confirmed.');
      if (!o.requirementsConfirmed)
        reasons.push(reqs.length ? 'Requirement list not confirmed as complete.' : 'No requirements entered and "no requirement" not validated.');
      const drafts = reqs.filter((r) => r.status !== 'confirmed');
      if (drafts.length) reasons.push(`Draft requirement(s): ${drafts.map((r) => r.label).join(', ')}.`);
      reasons.push('Excluded from the confirmed score.');
      return { ...base, status: 'CONDITIONAL', reasons, metByPlanIfConfirmed: (ev.cov & bit) !== 0 };
    }
    const done = ev.completionDay[j] ?? null;
    if (ev.cov & bit) {
      const slack = done === null ? null : o.deadlineDay - done;
      const atRisk = slack !== null && slack <= s.workspace.atRiskThresholdDays && !(sat0 & bit);
      if (sat0 & bit) return { ...base, status: 'READY', reasons: ['All requirements are already met by completed actions.'], completionDay: 0, slackDays: o.deadlineDay };
      return {
        ...base,
        status: 'FEASIBLE',
        reasons: [`Met on day ${done} — deadline day ${o.deadlineDay} (${days(slack ?? 0)} of margin).`],
        completionDay: done,
        slackDays: slack,
        atRisk,
      };
    }
    if (!space.complete) return { ...base, status: 'UNKNOWN', reasons: ['Search stopped at its state limit: feasibility not proven either way.'] };
    if (anyWithin & bit)
      return {
        ...base,
        status: 'NOT_SELECTED',
        reasons: ['Achievable on its own within your resources, but the optimal joint plan reaches a better score without it.'],
      };
    if (anyAtAll & bit)
      return { ...base, status: 'BLOCKED', reasons: [`Not reachable within ${money(budget)} and ${days(horizon)} in this model (more resources can unlock it).`] };
    const fastest = space.fastestSatisfy[j] ?? null;
    if (fastest === null) {
      const missing = s.requirements
        .filter((r) => r.opportunityId === o.id)
        .flatMap((r) => leafIdsOf(r.expression))
        .filter((id) => !m.completed.has(id) && !m.optional.some((a, i) => a.id === id && !m.blocked[i]));
      reasons.push(
        missing.length
          ? `Requires unavailable action(s): ${[...new Set(missing)].map(title).join(', ')}.`
          : 'Its requirements cannot be met by the available actions.',
      );
    } else reasons.push(`Fastest way to meet it takes ${days(fastest)}, after its deadline (day ${o.deadlineDay}).`);
    return { ...base, status: 'BLOCKED', reasons: [...reasons, 'Impossible in this model whatever the budget or horizon.'] };
  });

  let maxScore = 0;
  m.opps.forEach((o, j) => {
    if (m.countableMask & (1 << j)) maxScore += policy === 'COUNT' ? 1 : o.weight;
  });
  return {
    engineVersion: ENGINE_VERSION,
    inputRevision: s.workspace.revision,
    policy,
    budgetMru: budget,
    horizonDays: horizon,
    atRiskThresholdDays: s.workspace.atRiskThresholdDays,
    modelAssumptions: MODEL_ASSUMPTIONS,
    status: space.complete ? 'optimal' : 'bounded',
    selectedActionIds: best.seq.map((i) => m.optional[i]!.id),
    orderedSchedule: ev.steps,
    feasibleOpportunityIds: m.opps.filter((_, j) => ev.cov & m.countableMask & (1 << j)).map((o) => o.id),
    score: scoreOf(m, best.cov, policy),
    count: popcount(best.cov & m.countableMask),
    maxScore,
    countableCount: popcount(m.countableMask),
    totalCost: best.cost,
    totalDuration: best.time,
    verdicts,
    reasonsByOpportunity: Object.fromEntries(verdicts.map((v) => [v.opportunityId, v.reasons])),
    evaluatedStates: space.evaluatedStates,
    errors: [],
    warnings,
  };
}

function leafIdsOf(e: ReqExpr): string[] {
  return e.kind === 'leaf' ? [e.actionId] : e.children.flatMap(leafIdsOf);
}

/**
 * solveUnlock — validated, exact (or explicitly bounded) solve for the workspace's own resources.
 * `limits.maxStates` caps exploration; a capped search is reported as status "bounded".
 */
export function solveUnlock(
  input: unknown,
  policy?: Policy,
  limits: { maxStates?: number } = {},
): { result: SolveResult; space: StateSpace | null } {
  const v = validateWorkspace(input);
  if (!v.ok) return { result: invalidResult(input as WorkspaceSnapshot, v.errors, v.warnings), space: null };
  const s = v.data;
  const space = exploreSpace(prepareModel(s), limits.maxStates);
  return {
    result: resultFromSpace(space, s.workspace.budgetMru, s.workspace.horizonDays, policy ?? s.workspace.policy, v.warnings),
    space,
  };
}
