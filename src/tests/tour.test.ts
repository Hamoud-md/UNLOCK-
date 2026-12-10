import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { analyze } from '../application/analyze';
import { href, parse } from '../app/router';
import { goldenScenario, showcaseScenario } from '../domain/scenarios';
import { validateWorkspace } from '../domain/validate';
import landingSource from '../features/landing/Landing.tsx?raw';
import viewSource from '../features/tour/TourView.tsx?raw';
import modelSource from '../features/tour/tour.ts?raw';
import { Tour } from '../features/tour/TourView';
import {
  TOUR_LENGTH,
  TOUR_STEPS,
  initialTourState,
  isModified,
  liveFacts,
  lostActions,
  tourReducer,
  tourSnapshot,
  type TourAction,
  type TourState,
} from '../features/tour/tour';

const run = (...actions: TourAction[]) => actions.reduce(tourReducer, initialTourState());
const render = (state: TourState) => renderToString(createElement(Tour, { initial: state, onExit: () => {} }));
const factsFor = (s: TourState) => {
  const snap = tourSnapshot(s);
  return liveFacts(TOUR_STEPS[s.step]!.id, snap, analyze(snap));
};

describe('guided demo — step model', () => {
  it('has seven steps covering every headline innovation, Golden first then Showcase', () => {
    expect(TOUR_LENGTH).toBe(7);
    const covered = TOUR_STEPS.flatMap((s) => s.innovations);
    for (const x of ['Opportunity Genome', 'Shared Action Graph', 'Unlock Solver', 'Unlock Delta', 'Unlock Ladder', 'Price of Inclusion', 'Action Fragility', 'Strategy Benchmarks'])
      expect(covered).toContain(x);
    expect(TOUR_STEPS[0]!.scenario).toBe('golden');
    expect(TOUR_STEPS.some((s) => s.scenario === 'showcase')).toBe(true);
    const firstShowcase = TOUR_STEPS.findIndex((s) => s.scenario === 'showcase');
    expect(TOUR_STEPS.slice(firstShowcase).every((s) => s.scenario === 'showcase')).toBe(true);
    for (const s of TOUR_STEPS) expect(s.focus.length).toBeGreaterThan(0);
  });

  it('Next / Back stay within bounds and the scenario follows the step', () => {
    expect(run({ type: 'back' }).step).toBe(0);
    const s4 = run({ type: 'next' }, { type: 'next' }, { type: 'next' }, { type: 'next' });
    expect(s4.step).toBe(4);
    expect(s4.scenario).toBe(TOUR_STEPS[4]!.scenario);
    expect(tourReducer(s4, { type: 'back' }).scenario).toBe(TOUR_STEPS[3]!.scenario);
    expect(run({ type: 'goto', step: 99 }).step).toBe(TOUR_LENGTH - 1);
    expect(run({ type: 'goto', step: -3 }).step).toBe(0);
  });

  it('Next on the last step finishes the guide into free exploration; Skip does the same at any step', () => {
    const last = run({ type: 'goto', step: TOUR_LENGTH - 1 });
    const done = tourReducer(last, { type: 'next' });
    expect(done.mode).toBe('free');
    expect(done.step).toBe(TOUR_LENGTH - 1);
    const skipped = run({ type: 'next' }, { type: 'skip' });
    expect(skipped).toMatchObject({ mode: 'free', step: 1 });
  });

  it('free mode allows switching scenario; Resume returns to the same step with its scenario; Restart resets everything', () => {
    let s = run({ type: 'next' }, { type: 'skip' }, { type: 'scenario', scenario: 'showcase' }, { type: 'budget', value: 42 });
    expect(s.scenario).toBe('showcase');
    s = tourReducer(s, { type: 'resume' });
    expect(s).toMatchObject({ mode: 'guided', step: 1, scenario: 'golden' });
    expect(s.overrides.showcase.budgetMru).toBe(42);
    expect(tourReducer(s, { type: 'restart' })).toEqual(initialTourState());
  });

  it('resource inputs are clamped to whole, non-negative values within engine limits', () => {
    expect(run({ type: 'budget', value: -5 }).overrides.golden.budgetMru).toBe(0);
    expect(run({ type: 'budget', value: Number.NaN }).overrides.golden.budgetMru).toBe(0);
    expect(run({ type: 'budget', value: 1e12 }).overrides.golden.budgetMru).toBe(10_000_000);
    expect(run({ type: 'horizon', value: 2.6 }).overrides.golden.horizonDays).toBe(3);
    expect(run({ type: 'horizon', value: 99_999 }).overrides.golden.horizonDays).toBe(3650);
  });

  it('availability toggles affect only pending actions of the current scenario and can be reset', () => {
    const s = run({ type: 'toggle', actionId: 'A' });
    expect(s.overrides.golden.availability.A).toBe('unavailable');
    expect(lostActions(s)).toEqual(['A']);
    expect(isModified(s)).toBe(true);
    expect(isModified(s, 'showcase')).toBe(false);
    expect(tourReducer(s, { type: 'toggle', actionId: 'A' }).overrides.golden.availability.A).toBe('available');
    expect(tourReducer(s, { type: 'reset' })).toEqual(initialTourState());
    // Completed or unknown actions are not toggleable.
    const sc = run({ type: 'goto', step: 4 });
    expect(tourReducer(sc, { type: 'toggle', actionId: 'a-id' })).toBe(sc);
    expect(tourReducer(sc, { type: 'toggle', actionId: 'nope' })).toBe(sc);
  });
});

describe('guided demo — isolation of demo data', () => {
  it('builds snapshots from fresh fictitious scenarios without mutating them', () => {
    const s = run({ type: 'toggle', actionId: 'A' }, { type: 'budget', value: 0 });
    const snap = tourSnapshot(s);
    expect(snap.actions.find((x) => x.id === 'A')!.state).toBe('unavailable');
    expect(snap.workspace.budgetMru).toBe(0);
    expect(goldenScenario()).toEqual(goldenScenario());
    expect(goldenScenario().actions.find((x) => x.id === 'A')!.state).toBe('available');
    expect(tourSnapshot(initialTourState(), 'golden')).toEqual(goldenScenario());
    expect(tourSnapshot(initialTourState(), 'showcase')).toEqual(showcaseScenario());
    for (const name of [snap.workspace.name, tourSnapshot(s, 'showcase').workspace.name]) expect(name).toMatch(/fictitious/i);
    expect(validateWorkspace(snap).ok).toBe(true);
  });

  it('tour sources never persist anything or reach a repository', () => {
    const model = modelSource;
    const view = viewSource;
    for (const src of [model, view]) {
      expect(src).not.toMatch(/localStorage|sessionStorage|indexedDB|supabase|infrastructure|fetch\(/);
      expect(src).not.toMatch(/\.(update|save|saveRun|saveAsCopy|remove)\(/);
    }
    expect(model).not.toMatch(/useWorkspace|from '\.\.\/\.\.\/app\//);
    // The only workspace use is the explicit hand-off to the local demo workspace in the route wrapper.
    const tourBody = view.slice(view.indexOf('export function Tour('), view.indexOf('export default function TourView'));
    expect(tourBody.length).toBeGreaterThan(10_000);
    expect(tourBody).toContain('rows.map'); // sanity: the slice spans every panel
    expect(tourBody).not.toMatch(/useWorkspace|\bws\./);
  });
});

describe('guided demo — every readout comes from the real engine', () => {
  it('solver facts track the engine across budgets and horizons', () => {
    for (const B of [0, 100, 200, 300, 500, 700])
      for (const H of [0, 1, 2, 4, 6]) {
        const s = run({ type: 'goto', step: 2 }, { type: 'resources', budgetMru: B, horizonDays: H });
        const a = analyze(tourSnapshot(s));
        const facts = factsFor(s).join(' ');
        expect(facts).toContain(`${a.result.score} / ${a.result.maxScore} opportunities`);
        expect(facts).toContain(a.result.evaluatedStates.toLocaleString('en-US'));
        expect(facts).toContain('proven optimal');
      }
  });

  it('Golden defaults: Delta → +400 MRU & +2 days gains O2; applying it reaches the engine’s new optimum', () => {
    const s = run({ type: 'goto', step: 3 });
    const a = analyze(tourSnapshot(s));
    expect(a.result.score).toBe(4);
    const facts = factsFor(s).join(' ');
    expect(facts).toContain('+400 MRU & +2 days');
    expect(facts).toContain('O2 · International scholarship');
    const d = a.delta!.joint[0]!;
    const after = tourReducer(s, { type: 'resources', budgetMru: 300 + d.deltaMru, horizonDays: 4 + d.deltaDays });
    expect(analyze(tourSnapshot(after)).result.score).toBe(d.plan.score);
    expect(factsFor(after).join(' ')).toContain('Nothing can improve this score');
  });

  it('genome facts reflect unavailable actions exactly as the engine blocks them', () => {
    const s = run({ type: 'toggle', actionId: 'A' });
    const a = analyze(tourSnapshot(s));
    const blocked = a.result.verdicts.filter((v) => v.status === 'BLOCKED').map((v) => v.opportunityId);
    expect(blocked.sort()).toEqual(['O1', 'O2', 'O3']);
    const facts = factsFor(s).join(' ');
    for (const id of blocked) expect(facts).toContain(tourSnapshot(s).opportunities.find((o) => o.id === id)!.title);
  });

  it('Showcase: inclusion, fragility and benchmark facts are the engine’s values', () => {
    const inc = run({ type: 'goto', step: 4 });
    const a = analyze(tourSnapshot(inc));
    const incFacts = factsFor(inc).join(' ');
    for (const p of a.inclusion) expect(incFacts).toContain(tourSnapshot(inc).opportunities.find((o) => o.id === p.opportunityId)!.title);

    const frag = run({ type: 'goto', step: 5 });
    const key = a.keystones[0]!;
    const title = (id: string) => tourSnapshot(frag).actions.find((x) => x.id === id)!.title;
    expect(factsFor(frag).join(' ')).toContain(`Most critical: ${title(key.actionId)} — losing it costs ${key.scoreLoss} points`);
    // Simulating the loss changes the engine result, and the facts follow.
    const lost = tourReducer(frag, { type: 'toggle', actionId: key.actionId });
    const b = analyze(tourSnapshot(lost));
    expect(b.result.score).toBe(a.result.score - key.scoreLoss);
    expect(b.result.score).toBe(key.rescuePlan.score);

    const bench = run({ type: 'goto', step: 6 });
    const benchFacts = factsFor(bench).join(' ');
    expect(benchFacts).toContain(`Optimal plan: ${a.result.score} points`);
    for (const x of a.baselines) expect(benchFacts).toContain(`${x.label}: ${x.score}`);
  });
});

describe('guided demo — rendering', () => {
  it('each step highlights its own panels, dims the others and labels the data as fictitious', () => {
    for (let i = 0; i < TOUR_LENGTH; i++) {
      const html = render(run({ type: 'goto', step: i }));
      expect(html).toMatch(new RegExp(`Step <span class="num text-ink">${i + 1}</span> of (<!-- -->)?${TOUR_LENGTH}`));
      expect(html).toMatch(/Fictitious data/);
      for (const id of TOUR_STEPS[i]!.focus) expect(html).toMatch(new RegExp(`data-tour-panel="${id}" data-tour-active="true"`));
      const active = [...html.matchAll(/data-tour-panel="(\w+)" data-tour-active="true"/g)].map((m) => m[1]);
      expect(active.sort()).toEqual([...TOUR_STEPS[i]!.focus].sort());
      for (const label of ['Back', 'Restart', 'Skip tour', 'Exit demo']) expect(html).toContain(label);
      expect(html).toContain(i === TOUR_LENGTH - 1 ? 'Finish &amp; explore' : 'Next');
    }
  });

  it('Back is disabled on the first step; progress buttons are labelled and mark the current step', () => {
    const html = render(initialTourState());
    expect(html).toMatch(/<button class="[^"]*" disabled="">(?:(?!<\/button>).)*Back<\/button>/);
    expect(render(run({ type: 'next' }))).not.toMatch(/<button class="[^"]*" disabled="">(?:(?!<\/button>).)*Back<\/button>/);
    expect(html).toContain('aria-current="step"');
    for (const s of TOUR_STEPS) expect(html).toContain(`aria-label="Step ${TOUR_STEPS.indexOf(s) + 1}: ${s.title}"`);
  });

  it('Delta lists each distinct option once (Golden at 200 MRU: budget-alone and joint are both +100 MRU)', () => {
    const s = run({ type: 'goto', step: 3 }, { type: 'budget', value: 200 });
    const d = analyze(tourSnapshot(s)).delta!;
    expect(d.budgetOnly).toMatchObject({ deltaMru: 100, deltaDays: 0 });
    expect(d.joint.some((o) => o.deltaMru === 100 && o.deltaDays === 0)).toBe(true);
    const html = render(s);
    const panel = html.slice(html.indexOf('data-tour-panel="delta"'), html.indexOf('data-tour-panel="ladder"'));
    expect(panel.match(/<li class="rounded-xl border border-accent\/40/g)).toHaveLength(1);
  });

  it('free exploration shows every panel undimmed with resume / restart / exit', () => {
    const html = render(run({ type: 'skip' }));
    expect(html).not.toContain('data-tour-active');
    expect(html).not.toContain('opacity-45');
    for (const label of ['Free exploration', 'Resume guided tour', 'Restart tour', 'Exit demo']) expect(html).toContain(label);
    for (const id of ['controls', 'genome', 'graph', 'solver', 'delta', 'ladder', 'inclusion', 'fragility', 'benchmarks']) expect(html).toContain(`data-tour-panel="${id}"`);
  });
});

describe('guided demo — entry points', () => {
  it('has its own route and a Landing call to action', () => {
    expect(parse('#/tour')).toEqual({ view: 'tour' });
    expect(href({ view: 'tour' })).toBe('#/tour');
    expect(parse(href({ view: 'tour' }))).toEqual({ view: 'tour' });
    const landing = landingSource;
    expect(landing).toMatch(/href="#\/tour"[\s\S]{0,120}Try interactive demo/);
  });
});
