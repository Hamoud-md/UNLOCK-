import type { ReqExpr, WorkspaceSnapshot } from '../domain/types';

/**
 * INDEPENDENT ORACLE — deliberately shares no code with the production engine.
 * Brute force: enumerate every ordered sequence of pending actions that respects prerequisites,
 * replay it day by day, and rank with the declared total order.
 * Only usable for small n (≤ 7).
 */

export interface OraclePlan {
  seq: string[];
  cost: number;
  time: number;
  covered: string[];
  score: number;
  count: number;
}

function holds(e: ReqExpr, done: Set<string>): boolean {
  if (e.kind === 'leaf') return done.has(e.actionId);
  if (e.kind === 'all') {
    for (const c of e.children) if (!holds(c, done)) return false;
    return true;
  }
  for (const c of e.children) if (holds(c, done)) return true;
  return false;
}

export function oracleEnumerate(s: WorkspaceSnapshot): OraclePlan[] {
  const policy = s.workspace.policy;
  const pending = s.actions.filter((a) => a.state === 'available').map((a) => a.id);
  const completed = new Set(s.actions.filter((a) => a.state === 'completed').map((a) => a.id));
  const unavailable = new Set(s.actions.filter((a) => a.state === 'unavailable').map((a) => a.id));
  const byId = new Map(s.actions.map((a) => [a.id, a]));

  const counts = s.opportunities.filter((o) => {
    if (o.eligibility !== 'eligible' || !o.requirementsConfirmed || o.deadlineDay < 0) return false;
    return s.requirements.filter((r) => r.opportunityId === o.id).every((r) => r.status === 'confirmed');
  });

  const coveredBy = (seq: string[]): Set<string> => {
    const done = new Set(completed);
    const got = new Set<string>();
    const check = (day: number) => {
      for (const o of counts) {
        if (got.has(o.id) || day > o.deadlineDay) continue;
        const reqs = s.requirements.filter((r) => r.opportunityId === o.id);
        if (reqs.every((r) => holds(r.expression, done))) got.add(o.id);
      }
    };
    check(0);
    let day = 0;
    for (const id of seq) {
      day += byId.get(id)!.durationDays;
      done.add(id);
      check(day);
    }
    return got;
  };

  const out: OraclePlan[] = [];
  const rec = (seq: string[]) => {
    const cost = seq.reduce((t, id) => t + byId.get(id)!.costMru, 0);
    const time = seq.reduce((t, id) => t + byId.get(id)!.durationDays, 0);
    const covered = [...coveredBy(seq)].sort();
    const score = policy === 'COUNT' ? covered.length : covered.reduce((t, id) => t + s.opportunities.find((o) => o.id === id)!.weight, 0);
    out.push({ seq, cost, time, covered, score, count: covered.length });
    for (const id of pending) {
      if (seq.includes(id)) continue;
      const pre = s.dependencies.filter((d) => d.actionId === id).map((d) => d.prerequisiteId);
      if (pre.some((p) => unavailable.has(p) || (!completed.has(p) && !seq.includes(p)))) continue;
      rec([...seq, id]);
    }
  };
  rec([]);
  return out;
}

function lexLess(a: string[], b: string[]): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! < b[i]!;
  return a.length < b.length;
}

export function oracleBetter(a: OraclePlan, b: OraclePlan): boolean {
  if (a.score !== b.score) return a.score > b.score;
  if (a.count !== b.count) return a.count > b.count;
  if (a.cost !== b.cost) return a.cost < b.cost;
  if (a.time !== b.time) return a.time < b.time;
  return lexLess(a.seq, b.seq);
}

export function oracleBest(plans: OraclePlan[], B: number, H: number): OraclePlan {
  let best: OraclePlan | null = null;
  for (const p of plans) if (p.cost <= B && p.time <= H && (!best || oracleBetter(p, best))) best = p;
  return best!;
}

export function oracleDelta(plans: OraclePlan[], B: number, H: number) {
  const best = oracleBest(plans, B, H);
  let budget: number | null = null;
  let time: number | null = null;
  for (const p of plans) {
    if (p.score <= best.score) continue;
    if (p.time <= H) budget = Math.min(budget ?? Infinity, p.cost - B);
    if (p.cost <= B) time = Math.min(time ?? Infinity, p.time - H);
  }
  return { budget, time };
}

/** Deterministic PRNG (mulberry32) so failing random cases can be replayed from their seed. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomSnapshot(seed: number): WorkspaceSnapshot {
  const r = rng(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const n = int(1, 6);
  const ids = Array.from({ length: n }, (_, i) => `a${i}`);
  const actions = ids.map((id) => {
    const x = r();
    const state = x < 0.12 ? ('completed' as const) : x < 0.2 ? ('unavailable' as const) : ('available' as const);
    return { id, title: id, costMru: int(0, 5) * 50, durationDays: int(0, 3), state, documentIdentity: null, completedAt: state === 'completed' ? '2026-12-01' : null };
  });
  const dependencies = [];
  for (let i = 1; i < n; i++) for (let j = 0; j < i; j++) if (r() < 0.2) dependencies.push({ actionId: ids[i]!, prerequisiteId: ids[j]! });
  const m = int(1, 5);
  const expr = (depth: number): ReqExpr => {
    if (depth >= 2 || r() < 0.45) return { kind: 'leaf', actionId: ids[int(0, n - 1)]! };
    const k = int(1, 3);
    return { kind: r() < 0.5 ? 'all' : 'any', children: Array.from({ length: k }, () => expr(depth + 1)) };
  };
  const opportunities = Array.from({ length: m }, (_, j) => ({
    id: `o${j}`,
    title: `o${j}`,
    deadlineDay: r() < 0.08 ? -1 : int(0, 9),
    weight: int(1, 5),
    eligibility: r() < 0.85 ? ('eligible' as const) : r() < 0.5 ? ('unknown' as const) : ('ineligible' as const),
    requirementsConfirmed: r() < 0.92,
    sourceUrl: null,
  }));
  const requirements = opportunities.flatMap((o) =>
    Array.from({ length: int(0, 2) }, (_, k) => ({
      id: `${o.id}-r${k}`,
      opportunityId: o.id,
      label: `${o.id}-r${k}`,
      expression: expr(0),
      status: r() < 0.9 ? ('confirmed' as const) : ('draft' as const),
    })),
  );
  return {
    workspace: { id: `rnd-${seed}`, name: 'random', budgetMru: int(0, 12) * 50, horizonDays: int(0, 10), policy: r() < 0.5 ? 'COUNT' : 'VALUE', revision: 1, atRiskThresholdDays: 1 },
    actions,
    dependencies,
    opportunities,
    requirements,
    evidence: [],
  };
}
