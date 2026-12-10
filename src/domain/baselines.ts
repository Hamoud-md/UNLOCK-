import { evaluateSequence, popcount, scoreOf, type PreparedModel } from './engine';
import { cmp } from './graph';
import type { Policy, ReqExpr } from './types';

/**
 * Naive baselines, evaluated under exactly the same constraints, shared costs and deadlines.
 * Each takes opportunities one at a time and adds the cheapest missing actions if the whole plan
 * still fits (budget, horizon, the opportunity's deadline). Ties are broken by opportunity id.
 */

export type BaselineId = 'listed-order' | 'earliest-deadline' | 'cheapest-next';

export const BASELINE_LABELS: Record<BaselineId, string> = {
  'listed-order': 'In the order you listed them',
  'earliest-deadline': 'Earliest deadline first',
  'cheapest-next': 'Cheapest next opportunity first',
};

export interface BaselineResult {
  id: BaselineId;
  label: string;
  actionIds: string[];
  score: number;
  count: number;
  cost: number;
  time: number;
  opportunityIds: string[];
}

/** Cheapest set of missing pending actions meeting `e`, or null if impossible. */
function cheapestCover(m: PreparedModel, e: ReqExpr, done: Set<string>): Set<string> | null {
  if (e.kind === 'leaf') {
    if (done.has(e.actionId) || m.completed.has(e.actionId)) return new Set();
    const i = m.optional.findIndex((a) => a.id === e.actionId);
    if (i < 0 || m.blocked[i]) return null;
    return withPrereqs(m, i, done);
  }
  if (e.kind === 'all') {
    const out = new Set<string>();
    for (const c of e.children) {
      const s = cheapestCover(m, c, done);
      if (!s) return null;
      s.forEach((x) => out.add(x));
    }
    return out;
  }
  let best: Set<string> | null = null;
  let bestKey: [number, number, string] | null = null;
  for (const c of e.children) {
    const s = cheapestCover(m, c, done);
    if (!s) continue;
    const key: [number, number, string] = [costOf(m, s), durOf(m, s), [...s].sort().join(',')];
    if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && (key[1] < bestKey[1] || (key[1] === bestKey[1] && key[2] < bestKey[2])))) {
      best = s;
      bestKey = key;
    }
  }
  return best;
}

function withPrereqs(m: PreparedModel, i: number, done: Set<string>): Set<string> {
  const out = new Set<string>();
  const visit = (k: number) => {
    const id = m.optional[k]!.id;
    if (done.has(id) || out.has(id)) return;
    out.add(id);
    for (let p = 0; p < m.optional.length; p++) if (m.prereqMask[k]! & (1 << p)) visit(p);
  };
  visit(i);
  return out;
}

const costOf = (m: PreparedModel, s: Set<string>) => [...s].reduce((t, id) => t + (m.optional.find((a) => a.id === id)?.costMru ?? 0), 0);
const durOf = (m: PreparedModel, s: Set<string>) => [...s].reduce((t, id) => t + (m.optional.find((a) => a.id === id)?.durationDays ?? 0), 0);

/** Topological order of `ids` (prerequisites first, ties by id). */
function topo(m: PreparedModel, ids: Set<string>): string[] {
  const out: string[] = [];
  const rest = new Set(ids);
  while (rest.size) {
    const ready = [...rest]
      .filter((id) => {
        const i = m.optional.findIndex((a) => a.id === id);
        return m.optional.every((p, k) => !(m.prereqMask[i]! & (1 << k)) || !rest.has(p.id));
      })
      .sort(cmp);
    if (!ready.length) break;
    out.push(ready[0]!);
    rest.delete(ready[0]!);
  }
  return out;
}

export function runBaseline(m: PreparedModel, B: number, H: number, policy: Policy, id: BaselineId): BaselineResult {
  const listedIndex = new Map(m.snapshot.opportunities.map((o, k) => [o.id, k]));
  const pending = m.opps
    .map((o, j) => ({ o, j }))
    .filter(({ j }) => m.countableMask & (1 << j));
  let seq: string[] = [];
  const done = () => new Set(seq);

  const tryAdd = (j: number): boolean => {
    const extra = cheapestCover(m, m.oppExpr[j]!, done());
    if (!extra) return false;
    const trial = [...seq, ...topo(m, extra)];
    const ev = evaluateSequence(m, trial);
    if (!ev.valid || ev.cost > B || ev.time > H || !(ev.cov & (1 << j))) return false;
    seq = trial;
    return true;
  };

  if (id === 'cheapest-next') {
    const left = new Set(pending.map((p) => p.j));
    for (;;) {
      const options = [...left]
        .map((j) => ({ j, s: cheapestCover(m, m.oppExpr[j]!, done()) }))
        .filter((x): x is { j: number; s: Set<string> } => x.s !== null)
        .sort((a, b) => costOf(m, a.s) - costOf(m, b.s) || durOf(m, a.s) - durOf(m, b.s) || cmp(m.opps[a.j]!.id, m.opps[b.j]!.id));
      const pick = options.find((x) => tryAdd(x.j));
      if (!pick) break;
      left.delete(pick.j);
      // Drop opportunities that became met as a side effect.
      const cov = evaluateSequence(m, seq).cov;
      for (const j of [...left]) if (cov & (1 << j)) left.delete(j);
    }
  } else {
    const order =
      id === 'listed-order'
        ? pending.sort((a, b) => (listedIndex.get(a.o.id) ?? 0) - (listedIndex.get(b.o.id) ?? 0))
        : pending.sort((a, b) => a.o.deadlineDay - b.o.deadlineDay || cmp(a.o.id, b.o.id));
    for (const { j } of order) if (!(evaluateSequence(m, seq).cov & (1 << j))) tryAdd(j);
  }

  const ev = evaluateSequence(m, seq);
  return {
    id,
    label: BASELINE_LABELS[id],
    actionIds: seq,
    score: scoreOf(m, ev.cov, policy),
    count: popcount(ev.cov & m.countableMask),
    cost: ev.cost,
    time: ev.time,
    opportunityIds: m.opps.filter((_, j) => ev.cov & m.countableMask & (1 << j)).map((o) => o.id),
  };
}

export function runBaselines(m: PreparedModel, B: number, H: number, policy: Policy): BaselineResult[] {
  return (['listed-order', 'earliest-deadline', 'cheapest-next'] as const).map((id) => runBaseline(m, B, H, policy, id));
}
