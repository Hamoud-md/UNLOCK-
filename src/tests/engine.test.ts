import { describe, expect, it } from 'vitest';
import { analyze, replayRun, runInput } from '../application/analyze';
import { computeDelta, computeFrontier, computeKeystones, priceOfInclusion } from '../domain/counterfactual';
import { exploreSpace, prepareModel, solveUnlock } from '../domain/engine';
import { fingerprint } from '../domain/hash';
import { goldenScenario, showcaseScenario } from '../domain/scenarios';
import type { WorkspaceSnapshot } from '../domain/types';
import { oracleBest, oracleDelta, oracleEnumerate, randomSnapshot } from './oracle';

const solve = (s: WorkspaceSnapshot) => solveUnlock(s).result;
const sorted = (x: string[]) => [...x].sort();

describe('Golden scenario (§10) — COUNT policy', () => {
  it('B=300, H=4 → A+B+C, 4/5, 300 MRU, 4 days', () => {
    const r = solve(goldenScenario(300, 4));
    expect(r.status).toBe('optimal');
    expect(sorted(r.selectedActionIds)).toEqual(['A', 'B', 'C']);
    expect(r.score).toBe(4);
    expect(r.maxScore).toBe(5);
    expect(r.totalCost).toBe(300);
    expect(r.totalDuration).toBe(4);
    expect(r.feasibleOpportunityIds).toEqual(['O1', 'O3', 'O4', 'O5']);
  });

  it('B=450, H=6 → 4/5, 300 MRU, 4 days, Delta budget +250 MRU', () => {
    const s = goldenScenario(450, 6);
    const { result, space } = solveUnlock(s);
    expect(result.score).toBe(4);
    expect(result.totalCost).toBe(300);
    expect(result.totalDuration).toBe(4);
    const d = computeDelta(space!, 450, 6, 'COUNT');
    expect(d.budgetOnly?.deltaMru).toBe(250);
    expect(d.budgetOnly?.plan.score).toBe(5);
    expect(d.budgetOnly?.gained).toEqual(['O2']);
    expect(d.budgetOnly?.lost).toEqual([]);
    expect(d.exact).toBe(true);
  });

  it('B=700, H=6 → A+B+C+D, 5/5, 700 MRU, 6 days', () => {
    const r = solve(goldenScenario(700, 6));
    expect(sorted(r.selectedActionIds)).toEqual(['A', 'B', 'C', 'D']);
    expect(r.score).toBe(5);
    expect(r.totalCost).toBe(700);
    expect(r.totalDuration).toBe(6);
    // topological order: A before D
    expect(r.selectedActionIds.indexOf('A')).toBeLessThan(r.selectedActionIds.indexOf('D'));
  });

  it('B=300, H=4 with the language action unavailable → A+C, 2/5, 200 MRU, 3 days', () => {
    const s = goldenScenario(300, 4);
    s.actions.find((a) => a.id === 'B')!.state = 'unavailable';
    const r = solve(s);
    expect(sorted(r.selectedActionIds)).toEqual(['A', 'C']);
    expect(r.score).toBe(2);
    expect(r.totalCost).toBe(200);
    expect(r.totalDuration).toBe(3);
    const o1 = r.verdicts.find((v) => v.opportunityId === 'O1')!;
    expect(o1.status).toBe('BLOCKED');
    expect(o1.reasons.join(' ')).toMatch(/Language certificate/);
  });

  it('B=0, H=1 → C, 1/5, 0 MRU, 1 day', () => {
    const r = solve(goldenScenario(0, 1));
    expect(r.selectedActionIds).toEqual(['C']);
    expect(r.score).toBe(1);
    expect(r.totalCost).toBe(0);
    expect(r.totalDuration).toBe(1);
  });

  it('B=300, H=6 with O1 ineligible → 3/5 maximum, O1 never counted', () => {
    const s = goldenScenario(300, 6);
    s.opportunities.find((o) => o.id === 'O1')!.eligibility = 'ineligible';
    const r = solve(s);
    expect(r.score).toBe(3);
    expect(r.feasibleOpportunityIds).not.toContain('O1');
    expect(r.verdicts.find((v) => v.opportunityId === 'O1')!.status).toBe('INELIGIBLE');
  });

  it('B=300, H=4 → no single-resource improvement; joint +400 MRU & +2 days reaches 5/5', () => {
    const { space } = solveUnlock(goldenScenario(300, 4));
    const d = computeDelta(space!, 300, 4, 'COUNT');
    expect(d.budgetOnly).toBeNull();
    expect(d.timeOnly).toBeNull();
    expect(d.joint.map((j) => [j.deltaMru, j.deltaDays])).toEqual([[400, 2]]);
    expect(d.joint[0]!.plan.score).toBe(5);
    expect(d.reason).toMatch(/joint/);
  });

  it('O2 deadline moved to day 3: extending the horizon can never bring it back', () => {
    const s = goldenScenario(300, 4);
    s.opportunities.find((o) => o.id === 'O2')!.deadlineDay = 3;
    const { result, space } = solveUnlock(s);
    const v = result.verdicts.find((x) => x.opportunityId === 'O2')!;
    expect(v.status).toBe('BLOCKED');
    expect(v.reasons.join(' ')).toMatch(/after its deadline/);
    expect(priceOfInclusion(space!, 300, 4, 'COUNT', 'O2').kind).toBe('impossible');
    const d = computeDelta(space!, 300, 4, 'COUNT');
    expect(d.joint).toEqual([]); // 4/5 is already the best reachable score
  });

  it('costs and durations equal to the ceilings are valid', () => {
    const r = solve(goldenScenario(700, 6));
    expect(r.totalCost).toBe(700);
    expect(r.totalDuration).toBe(6);
  });

  it('is deterministic across runs and input order', () => {
    const a = solve(goldenScenario(450, 6));
    const s = goldenScenario(450, 6);
    s.actions.reverse();
    s.opportunities.reverse();
    s.requirements.reverse();
    const b = solve(s);
    expect(b.selectedActionIds).toEqual(a.selectedActionIds);
    expect(b.feasibleOpportunityIds).toEqual(a.feasibleOpportunityIds);
  });
});

describe('Semantics', () => {
  it('an OR alternative counts only once confirmed', () => {
    const s = goldenScenario(100, 6);
    // O4 accepts CV OR language certificate, but the alternative is still a draft
    s.requirements = s.requirements.filter((r) => r.opportunityId !== 'O4');
    s.requirements.push({ id: 'R4', opportunityId: 'O4', label: 'CV or certificate', status: 'draft', expression: { kind: 'any', children: [{ kind: 'leaf', actionId: 'C' }, { kind: 'leaf', actionId: 'B' }] } });
    let r = solve(s);
    expect(r.verdicts.find((v) => v.opportunityId === 'O4')!.status).toBe('CONDITIONAL');
    expect(r.feasibleOpportunityIds).not.toContain('O4');
    s.requirements.find((x) => x.id === 'R4')!.status = 'confirmed';
    r = solve(s);
    expect(r.feasibleOpportunityIds).toContain('O4');
  });

  it('distinct documents of the same type are not merged', () => {
    const s = goldenScenario(300, 4);
    s.actions.push({ id: 'B2', title: 'Medium-of-instruction letter', costMru: 0, durationDays: 1, state: 'available', documentIdentity: { type: 'language-certificate' }, completedAt: null });
    const v = solveUnlock(s).result;
    expect(v.warnings.some((w) => w.code === 'DISTINCT_DOCUMENTS_SAME_TYPE')).toBe(true);
    // B2 does not satisfy requirements that reference B
    expect(v.feasibleOpportunityIds).toEqual(['O1', 'O3', 'O4', 'O5']);
  });

  it('completed actions are free and never charged again', () => {
    const s = goldenScenario(100, 2);
    s.actions.find((a) => a.id === 'A')!.state = 'completed';
    s.actions.find((a) => a.id === 'A')!.completedAt = '2026-12-01';
    const r = solve(s);
    expect(r.selectedActionIds).not.toContain('A');
    expect(r.totalCost).toBeLessThanOrEqual(100);
  });

  it('READY vs FEASIBLE are distinct', () => {
    const s = goldenScenario(300, 4);
    s.actions.find((a) => a.id === 'C')!.state = 'completed';
    s.actions.find((a) => a.id === 'C')!.completedAt = '2026-12-01';
    const r = solve(s);
    expect(r.verdicts.find((v) => v.opportunityId === 'O4')!.status).toBe('READY');
    expect(r.verdicts.find((v) => v.opportunityId === 'O1')!.status).toBe('FEASIBLE');
  });

  it('expired deadline vs deadline at day zero', () => {
    const s = goldenScenario(300, 4);
    s.opportunities.find((o) => o.id === 'O4')!.deadlineDay = -1;
    s.opportunities.find((o) => o.id === 'O5')!.deadlineDay = 0;
    const r = solve(s);
    expect(r.verdicts.find((v) => v.opportunityId === 'O4')!.status).toBe('EXPIRED');
    expect(r.verdicts.find((v) => v.opportunityId === 'O5')!.status).toBe('BLOCKED');
  });

  it('opportunity without requirements counts only if "no requirement" is validated', () => {
    const s = goldenScenario(0, 0);
    s.opportunities.push({ id: 'O6', title: 'Open call', deadlineDay: 5, weight: 1, eligibility: 'eligible', requirementsConfirmed: false, sourceUrl: null });
    expect(solve(s).verdicts.find((v) => v.opportunityId === 'O6')!.status).toBe('CONDITIONAL');
    s.opportunities.find((o) => o.id === 'O6')!.requirementsConfirmed = true;
    expect(solve(s).verdicts.find((v) => v.opportunityId === 'O6')!.status).toBe('READY');
  });

  it('VALUE policy maximizes weights, not counts', () => {
    const s = goldenScenario(300, 6);
    s.workspace.policy = 'VALUE';
    s.opportunities.find((o) => o.id === 'O4')!.weight = 1;
    s.opportunities.find((o) => o.id === 'O3')!.weight = 10;
    const r = solve(s);
    expect(r.feasibleOpportunityIds).toContain('O3');
    expect(r.score).toBe(10 + 1 + 1 + 1);
  });

  it('state limit yields a bounded (not optimal) result, never a false optimality claim', () => {
    const r = solveUnlock(showcaseScenario(), undefined, { maxStates: 20 }).result;
    expect(r.status).toBe('bounded');
    expect(r.verdicts.some((v) => v.status === 'UNKNOWN' || v.status === 'FEASIBLE' || v.status === 'CONDITIONAL')).toBe(true);
    expect(r.verdicts.every((v) => v.status !== 'NOT_SELECTED')).toBe(true);
  });
});

describe('Validation (G1)', () => {
  it('refuses cycles, negative costs, unknown references and too many actions', () => {
    const cyc = goldenScenario();
    cyc.dependencies.push({ actionId: 'A', prerequisiteId: 'D' });
    expect(solve(cyc).errors.map((e) => e.code)).toContain('CYCLE');

    const neg = goldenScenario();
    neg.actions[0]!.costMru = -5;
    const r = solve(neg);
    expect(r.status).toBe('invalid');
    expect(r.selectedActionIds).toEqual([]);

    const ref = goldenScenario();
    ref.requirements[0]!.expression = { kind: 'leaf', actionId: 'ZZZ' };
    expect(solve(ref).errors.map((e) => e.code)).toContain('UNKNOWN_REFERENCE');

    const big = goldenScenario();
    for (let i = 0; i < 10; i++) big.actions.push({ id: `X${i}`, title: `X${i}`, costMru: 1, durationDays: 1, state: 'available', documentIdentity: null, completedAt: null });
    expect(solve(big).errors.map((e) => e.code)).toContain('LIMIT_EXCEEDED');

    const self = goldenScenario();
    self.dependencies.push({ actionId: 'C', prerequisiteId: 'C' });
    expect(solve(self).errors.map((e) => e.code)).toContain('SELF_DEPENDENCY');

    const empty = goldenScenario();
    empty.requirements[0]!.expression = { kind: 'all', children: [] };
    expect(solve(empty).status).toBe('invalid');

    const frac = goldenScenario();
    frac.actions[0]!.durationDays = 1.5;
    expect(solve(frac).status).toBe('invalid');
  });
});

describe('Independent oracle (G2)', () => {
  it('matches brute force on the golden scenario for every budget/horizon pair', () => {
    for (const B of [0, 100, 200, 250, 300, 450, 600, 700, 800])
      for (const H of [0, 1, 2, 3, 4, 5, 6, 7]) {
        const s = goldenScenario(B, H);
        const o = oracleBest(oracleEnumerate(s), B, H);
        const r = solve(s);
        expect([r.selectedActionIds, r.score, r.totalCost, r.totalDuration]).toEqual([o.seq, o.score, o.cost, o.time]);
      }
  });

  it('matches brute force on 600 seeded random workspaces (plan, score, Delta)', () => {
    const failures: unknown[] = [];
    for (let seed = 1; seed <= 600; seed++) {
      const s = randomSnapshot(seed);
      const { result, space } = solveUnlock(s);
      if (result.status === 'invalid') {
        failures.push({ seed, errors: result.errors });
        continue;
      }
      const plans = oracleEnumerate(s);
      const B = s.workspace.budgetMru;
      const H = s.workspace.horizonDays;
      const o = oracleBest(plans, B, H);
      const od = oracleDelta(plans, B, H);
      const d = computeDelta(space!, B, H, s.workspace.policy);
      const got = [result.selectedActionIds, result.score, result.totalCost, result.totalDuration, d.budgetOnly?.deltaMru ?? null, d.timeOnly?.deltaDays ?? null];
      const want = [o.seq, o.score, o.cost, o.time, od.budget, od.time];
      if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ seed, got, want });
    }
    expect(failures).toEqual([]);
  });
});

describe('Counterfactuals', () => {
  it('frontier points are non-dominated and each has a witness', () => {
    const { space } = solveUnlock(goldenScenario(300, 4));
    const f = computeFrontier(space!, 'COUNT');
    expect(f.length).toBeGreaterThan(1);
    for (const p of f) for (const q of f) if (p !== q) expect(q.cost <= p.cost && q.time <= p.time && q.score >= p.score).toBe(false);
    expect(f.at(-1)!.score).toBe(5);
  });

  it('keystones measure global loss, not degree', () => {
    const { space } = solveUnlock(goldenScenario(300, 4));
    const k = computeKeystones(space!, 300, 4, 'COUNT');
    const byId = Object.fromEntries(k.map((x) => [x.actionId, x.scoreLoss]));
    expect(byId['B']).toBe(2); // 4 → 2 (the demo "disable language" scenario)
    expect(byId['D']).toBe(0);
  });

  it('price of inclusion: O2 alone needs A+B+D (700 MRU, 5 days) → +400 MRU & +1 day at 300/4', () => {
    const { space } = solveUnlock(goldenScenario(300, 4));
    const p = priceOfInclusion(space!, 300, 4, 'COUNT', 'O2');
    expect(p.kind).toBe('needs-resources');
    if (p.kind === 'needs-resources') {
      expect(p.options.map((o) => [o.deltaMru, o.deltaDays])).toEqual([[400, 1]]);
      // with +400/+1 the best plan forcing O2 is A,B,D (+C does not fit in 5 days)
      expect(p.options[0]!.plan.opportunityIds).toEqual(['O1', 'O2']);
    }
  });

  it('price of inclusion: tradeoff when O2 is reachable but not optimal', () => {
    const s = goldenScenario(700, 5);
    const { result, space } = solveUnlock(s);
    expect(result.score).toBe(4); // A,B,C = 4/5 beats A,B,D = 2/5
    const p = priceOfInclusion(space!, 700, 5, 'COUNT', 'O2');
    expect(p.kind).toBe('tradeoff');
    if (p.kind === 'tradeoff') {
      expect(p.scoreChange).toBe(-2);
      expect(p.gained).toEqual(['O2']);
      expect(p.lost).toEqual(['O3', 'O4', 'O5']);
    }
  });

  it('decision replay reproduces the stored fingerprint', () => {
    const s = showcaseScenario();
    const a = analyze(s);
    const rep = replayRun({ inputSnapshot: s, resultHash: a.resultHash, engineVersion: a.result.engineVersion, policy: s.workspace.policy });
    expect(rep.reproduced).toBe(true);
    expect(fingerprint(runInput(s))).toBe(a.inputHash);
  });

  it('showcase scenario is valid and fully explored', () => {
    const a = analyze(showcaseScenario());
    expect(a.result.status).toBe('optimal');
    const st = Object.fromEntries(a.result.verdicts.map((v) => [v.opportunityId, v.status]));
    expect(st['o-lead']).toBe('CONDITIONAL');
    expect(st['o-boot']).toBe('EXPIRED');
    expect(st['o-gov']).toBe('BLOCKED');
    expect(exploreSpace(prepareModel(showcaseScenario())).complete).toBe(true);
  });
});
