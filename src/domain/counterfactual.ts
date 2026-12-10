import {
  bestWithin,
  compareCandidates,
  popcount,
  scoreOf,
  type PlanCandidate,
  type StateSpace,
} from './engine';
import type { Policy } from './types';

/**
 * Counterfactual analyses, all computed from the same exhaustively explored state space,
 * so every number has a concrete witness plan behind it. Nothing here is estimated.
 */

export interface PlanSummary {
  actionIds: string[];
  cost: number;
  time: number;
  score: number;
  count: number;
  opportunityIds: string[];
}

export function summarize(space: StateSpace, c: PlanCandidate, policy: Policy): PlanSummary {
  const m = space.model;
  return {
    actionIds: c.seq.map((i) => m.optional[i]!.id),
    cost: c.cost,
    time: c.time,
    score: scoreOf(m, c.cov, policy),
    count: popcount(c.cov & m.countableMask),
    opportunityIds: m.opps.filter((_, j) => c.cov & m.countableMask & (1 << j)).map((o) => o.id),
  };
}

export interface DeltaOption {
  deltaMru: number;
  deltaDays: number;
  /** What the solver would actually choose with the increased resources. */
  plan: PlanSummary;
  gained: string[];
  lost: string[];
}

export interface DeltaResult {
  /** Smallest budget increase alone (horizon unchanged) that yields a strictly better score. */
  budgetOnly: DeltaOption | null;
  /** Smallest horizon increase alone (budget unchanged) that yields a strictly better score. */
  timeOnly: DeltaOption | null;
  /** Non-dominated joint increases (+MRU, +days) that yield a strictly better score. */
  joint: DeltaOption[];
  exact: boolean;
  reason: string;
}

function diff(before: string[], after: string[]) {
  return { gained: after.filter((x) => !before.includes(x)), lost: before.filter((x) => !after.includes(x)) };
}

function option(space: StateSpace, B: number, H: number, policy: Policy, dm: number, dt: number, base: PlanSummary): DeltaOption {
  const best = bestWithin(space, B + dm, H + dt, policy)!;
  const plan = summarize(space, best, policy);
  return { deltaMru: dm, deltaDays: dt, plan, ...diff(base.opportunityIds, plan.opportunityIds) };
}

/** Pareto-minimal (Δmoney, Δdays) pairs over candidates satisfying `keep`. */
function paretoDeltas(space: StateSpace, B: number, H: number, keep: (c: PlanCandidate) => boolean): [number, number][] {
  const pts = new Map<string, [number, number]>();
  for (const c of space.candidates) {
    if (!keep(c)) continue;
    const p: [number, number] = [Math.max(0, c.cost - B), Math.max(0, c.time - H)];
    pts.set(`${p[0]}:${p[1]}`, p);
  }
  const list = [...pts.values()];
  return list
    .filter((p) => !list.some((q) => q !== p && q[0] <= p[0] && q[1] <= p[1] && (q[0] < p[0] || q[1] < p[1])))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

export function computeDelta(space: StateSpace, B: number, H: number, policy: Policy): DeltaResult {
  const cur = bestWithin(space, B, H, policy)!;
  const base = summarize(space, cur, policy);
  const target = base.score;
  const better = (c: PlanCandidate) => scoreOf(space.model, c.cov, policy) > target;
  const pairs = paretoDeltas(space, B, H, better);
  const joint = pairs.map(([dm, dt]) => option(space, B, H, policy, dm, dt, base));
  const b = pairs.find(([, dt]) => dt === 0);
  const t = pairs.find(([dm]) => dm === 0);
  const budgetOnly = b ? option(space, B, H, policy, b[0], 0, base) : null;
  const timeOnly = t ? option(space, B, H, policy, 0, t[1], base) : null;
  let reason: string;
  if (!pairs.length) reason = 'No improvement is possible in this model, whatever the added resources: the current plan is already the best reachable score.';
  else if (!budgetOnly && !timeOnly)
    reason = 'No improvement by budget alone or by time alone in this model; only a joint increase helps.';
  else if (!budgetOnly) reason = 'No improvement by budget alone in this model.';
  else if (!timeOnly) reason = 'No improvement by time alone in this model.';
  else reason = 'Both single-resource increases exist.';
  return { budgetOnly, timeOnly, joint, exact: space.complete, reason };
}

export interface LadderStep {
  value: number;
  score: number;
  plan: PlanSummary;
}

/**
 * Unlock Ladder: the exact best score as one resource grows while the other stays fixed.
 * Each step is the smallest resource level at which the optimal score increases.
 */
export function computeLadder(space: StateSpace, B: number, H: number, policy: Policy, axis: 'budget' | 'time'): LadderStep[] {
  const fixedOk = (c: PlanCandidate) => (axis === 'budget' ? c.time <= H : c.cost <= B);
  const level = (c: PlanCandidate) => (axis === 'budget' ? c.cost : c.time);
  const levels = [...new Set(space.candidates.filter(fixedOk).map(level))].sort((a, b) => a - b);
  const steps: LadderStep[] = [];
  let last = -1;
  for (const v of levels) {
    const best = axis === 'budget' ? bestWithin(space, v, H, policy) : bestWithin(space, B, v, policy);
    if (!best) continue;
    const sc = scoreOf(space.model, best.cov, policy);
    if (sc > last) {
      steps.push({ value: v, score: sc, plan: summarize(space, best, policy) });
      last = sc;
    }
  }
  return steps;
}

export interface FrontierPoint {
  cost: number;
  time: number;
  score: number;
  plan: PlanSummary;
}

/** Possibility Frontier: plans not dominated on (cost ↓, time ↓, score ↑). Deadlines are already enforced. */
export function computeFrontier(space: StateSpace, policy: Policy): FrontierPoint[] {
  const byKey = new Map<string, PlanCandidate>();
  for (const c of space.candidates) {
    const k = `${c.cost}:${c.time}`;
    const prev = byKey.get(k);
    if (!prev || compareCandidates(space.model, policy, c, prev) < 0) byKey.set(k, c);
  }
  const pts = [...byKey.values()].map((c) => ({ c, score: scoreOf(space.model, c.cov, policy) }));
  return pts
    .filter(
      (p) =>
        !pts.some(
          (q) =>
            q !== p &&
            q.c.cost <= p.c.cost &&
            q.c.time <= p.c.time &&
            q.score >= p.score &&
            (q.c.cost < p.c.cost || q.c.time < p.c.time || q.score > p.score),
        ),
    )
    .sort((a, b) => a.c.cost - b.c.cost || a.c.time - b.c.time)
    .map((p) => ({ cost: p.c.cost, time: p.c.time, score: p.score, plan: summarize(space, p.c, policy) }));
}

export type InclusionPrice =
  | { kind: 'tradeoff'; opportunityId: string; plan: PlanSummary; scoreChange: number; gained: string[]; lost: string[] }
  | { kind: 'needs-resources'; opportunityId: string; options: { deltaMru: number; deltaDays: number; plan: PlanSummary }[] }
  | { kind: 'impossible'; opportunityId: string };

/**
 * Price of Inclusion: "what would it take to also get X?"
 * Either the best plan that forces X within current resources (and what it costs you elsewhere),
 * or the minimal extra resources needed to reach X at all.
 */
export function priceOfInclusion(space: StateSpace, B: number, H: number, policy: Policy, opportunityId: string): InclusionPrice {
  const m = space.model;
  const j = m.opps.findIndex((o) => o.id === opportunityId);
  const bit = 1 << j;
  const cur = summarize(space, bestWithin(space, B, H, policy)!, policy);
  const forced = j >= 0 ? bestWithin(space, B, H, policy, (c) => (c.cov & bit) !== 0) : null;
  if (forced) {
    const plan = summarize(space, forced, policy);
    return { kind: 'tradeoff', opportunityId, plan, scoreChange: plan.score - cur.score, ...diff(cur.opportunityIds, plan.opportunityIds) };
  }
  if (j < 0) return { kind: 'impossible', opportunityId };
  const pairs = paretoDeltas(space, B, H, (c) => (c.cov & bit) !== 0);
  if (!pairs.length) return { kind: 'impossible', opportunityId };
  return {
    kind: 'needs-resources',
    opportunityId,
    options: pairs.map(([dm, dt]) => ({
      deltaMru: dm,
      deltaDays: dt,
      plan: summarize(space, bestWithin(space, B + dm, H + dt, policy, (c) => (c.cov & bit) !== 0)!, policy),
    })),
  };
}

export interface KeystoneInfo {
  actionId: string;
  /** Score lost by the optimal plan if this pending action became unavailable (global, counterfactual). */
  scoreLoss: number;
  inCurrentPlan: boolean;
  rescuePlan: PlanSummary;
}

/** Keystone actions — exact counterfactual removal of each pending action (Adaptive Rescue preview). */
export function computeKeystones(space: StateSpace, B: number, H: number, policy: Policy): KeystoneInfo[] {
  const m = space.model;
  const cur = bestWithin(space, B, H, policy)!;
  const curScore = scoreOf(m, cur.cov, policy);
  return m.optional
    .map((a, i) => {
      const without = bestWithin(space, B, H, policy, (c) => (c.mask & (1 << i)) === 0)!;
      return {
        actionId: a.id,
        scoreLoss: curScore - scoreOf(m, without.cov, policy),
        inCurrentPlan: (cur.mask & (1 << i)) !== 0,
        rescuePlan: summarize(space, without, policy),
      };
    })
    .sort((a, b) => b.scoreLoss - a.scoreLoss || (a.actionId < b.actionId ? -1 : 1));
}
