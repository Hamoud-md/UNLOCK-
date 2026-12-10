/**
 * Regression tests for the R01 remediation: cloud copy identifiers, undo/redo vs persisted revision,
 * evidence drafts. Database-side checks live in supabase/tests/integrity.test.ts (PGlite).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { analyze } from '../application/analyze';
import { asSaved, editorReducer, emptyEditor, toSave, type EditorAction, type EditorState } from '../application/history';
import { solveUnlock } from '../domain/engine';
import { allowedEvidenceStatuses, draftEvidence, withSourceUrl } from '../domain/evidence';
import { exprLeaves } from '../domain/expr';
import { fingerprint } from '../domain/hash';
import { goldenScenario, showcaseScenario } from '../domain/scenarios';
import type { WorkspaceSnapshot } from '../domain/types';
import { validateWorkspace } from '../domain/validate';
import { DemoRepository } from '../infrastructure/local/demoRepository';
import { toUuidSnapshot, withFreshIds } from '../infrastructure/supabase/mapping';

function allIds(s: WorkspaceSnapshot): string[] {
  return [...s.actions.map((a) => a.id), ...s.opportunities.map((o) => o.id), ...s.requirements.map((r) => r.id), ...s.evidence.map((e) => e.id)];
}

describe('R01.1 — copy gets fresh identifiers', () => {
  const original = toUuidSnapshot(showcaseScenario());
  const copy = withFreshIds(original);

  it('no entity identifier of the original survives in the copy', () => {
    const before = new Set(allIds(original));
    for (const id of allIds(copy)) expect(before.has(id)).toBe(false);
    expect(new Set(allIds(copy)).size).toBe(allIds(copy).length);
  });

  it('every internal reference is remapped and the copy validates', () => {
    const v = validateWorkspace(copy);
    expect(v.ok).toBe(true);
    const actions = new Set(copy.actions.map((a) => a.id));
    const opps = new Set(copy.opportunities.map((o) => o.id));
    const reqs = new Set(copy.requirements.map((r) => r.id));
    for (const r of copy.requirements) {
      expect(opps.has(r.opportunityId)).toBe(true);
      for (const l of exprLeaves(r.expression)) expect(actions.has(l)).toBe(true);
    }
    for (const d of copy.dependencies) expect(actions.has(d.actionId) && actions.has(d.prerequisiteId)).toBe(true);
    for (const e of copy.evidence) {
      expect(opps.has(e.opportunityId)).toBe(true);
      if (e.requirementId) expect(reqs.has(e.requirementId)).toBe(true);
    }
  });

  it('preserves content: same counts, same optimal plan by title, same score', () => {
    for (const k of ['actions', 'opportunities', 'requirements', 'dependencies', 'evidence'] as const) expect(copy[k]).toHaveLength(original[k].length);
    const a = solveUnlock(original).result;
    const b = solveUnlock(copy).result;
    const title = (s: WorkspaceSnapshot, ids: string[]) => ids.map((i) => s.actions.find((x) => x.id === i)!.title).sort();
    expect(b.status).toBe('optimal');
    expect(b.score).toBe(a.score);
    expect(title(copy, b.selectedActionIds)).toEqual(title(original, a.selectedActionIds));
  });

  it('is independent of the original object graph', () => {
    const c = withFreshIds(original);
    c.actions[0]!.title = 'changed';
    if (c.actions[0]!.documentIdentity) c.actions[0]!.documentIdentity.type = 'changed';
    expect(original.actions[0]!.title).not.toBe('changed');
    expect(original.actions[0]!.documentIdentity?.type).not.toBe('changed');
  });
});

/* ----------------------------------------------------------- R01.3 history -- */

const run = (st: EditorState, ...actions: EditorAction[]) => actions.reduce(editorReducer, st);
const setBudget = (b: number): EditorAction => ({ type: 'edit', fn: (s) => ({ ...s, workspace: { ...s.workspace, budgetMru: b } }), label: `budget ${b}` });

function installMemoryStorage() {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe('R01.3 — undo / redo never restore a stale revision', () => {
  beforeEach(installMemoryStorage);

  it('reducer: undo and redo restore content at the confirmed revision', () => {
    let st = run(emptyEditor, { type: 'load', snapshot: goldenScenario() }, setBudget(400));
    st = editorReducer(st, { type: 'saved', revision: 2 });
    st = run(st, setBudget(500), { type: 'undo' }, { type: 'undo' });
    expect(st.snapshot!.workspace.budgetMru).toBe(300); // original content…
    expect(st.snapshot!.workspace.revision).toBe(2); // …at the persisted revision, not the captured 1
    st = run(st, { type: 'redo' });
    expect(st.snapshot!.workspace.budgetMru).toBe(400);
    expect(st.snapshot!.workspace.revision).toBe(2);
    st = run(st, { type: 'redo' });
    expect(st.snapshot!.workspace.budgetMru).toBe(500);
    expect(st.future).toHaveLength(0);
  });

  it('reducer: a new edit clears redo; undo/redo at the ends are no-ops; history is bounded', () => {
    let st = run(emptyEditor, { type: 'load', snapshot: goldenScenario() }, setBudget(1), { type: 'undo' });
    expect(st.future).toHaveLength(1);
    st = run(st, setBudget(2));
    expect(st.future).toHaveLength(0);
    const same = run(st, { type: 'redo' });
    expect(same).toBe(st);
    st = run(emptyEditor, { type: 'load', snapshot: goldenScenario() }, ...Array.from({ length: 50 }, (_, i) => setBudget(i + 1)));
    expect(st.past.length).toBeLessThanOrEqual(30);
  });

  it('reducer: edits made while a save is in flight are kept', () => {
    let st = run(emptyEditor, { type: 'load', snapshot: goldenScenario() }, setBudget(400));
    const sent = toSave(st)!;
    st = run(st, setBudget(450), { type: 'saved', revision: 2 });
    expect(st.snapshot!.workspace.budgetMru).toBe(450);
    expect(st.snapshot!.workspace.revision).toBe(2);
    expect(fingerprint(st.snapshot!)).not.toBe(fingerprint(asSaved(sent, 2))); // still dirty
  });

  it('demo store: edit → save → undo → save succeeds (previously a false conflict)', async () => {
    const repo = new DemoRepository();
    const created = await repo.create(goldenScenario());
    expect(created.ok).toBe(true);
    let st = run(emptyEditor, { type: 'load', snapshot: (created as { value: WorkspaceSnapshot }).value }, setBudget(400));
    const r1 = await repo.save(toSave(st)!);
    expect(r1).toEqual({ ok: true, value: 2 });
    st = run(st, { type: 'saved', revision: 2 }, { type: 'undo' });
    const r2 = await repo.save(toSave(st)!);
    expect(r2).toEqual({ ok: true, value: 3 });
    st = run(st, { type: 'saved', revision: 3 }, { type: 'redo' });
    expect(await repo.save(toSave(st)!)).toEqual({ ok: true, value: 4 });
    const stored = await repo.load('demo-golden');
    expect(stored.ok && stored.value.workspace.budgetMru).toBe(400);
  });

  it('demo store: a genuine concurrent write is still detected after undo / redo', async () => {
    const repo = new DemoRepository();
    await repo.create(goldenScenario());
    const opened = (await repo.load('demo-golden')) as { ok: true; value: WorkspaceSnapshot };
    let tabA = run(emptyEditor, { type: 'load', snapshot: opened.value });
    let tabB = run(emptyEditor, { type: 'load', snapshot: opened.value });
    tabA = run(tabA, setBudget(111));
    expect((await repo.save(toSave(tabA)!)).ok).toBe(true);
    tabB = run(tabB, setBudget(222), { type: 'undo' }, { type: 'redo' });
    const r = await repo.save(toSave(tabB)!);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.kind).toBe('conflict');
    const stored = (await repo.load('demo-golden')) as { ok: true; value: WorkspaceSnapshot };
    expect(stored.value.workspace.budgetMru).toBe(111);
  });
});

/* ---------------------------------------------------------- R01.4 evidence -- */

describe('R01.4 — evidence drafts', () => {
  const base = goldenScenario();
  const noUrlOpp = { ...base.opportunities[0]!, sourceUrl: null };
  const withDraft = (s: WorkspaceSnapshot) => ({ ...s, opportunities: s.opportunities.map((o, i) => (i === 0 ? noUrlOpp : o)), evidence: [...s.evidence, draftEvidence(noUrlOpp, 'draft-1', '2026-12-09')] });

  it('a new source has no placeholder URL and is unverified', () => {
    const d = draftEvidence(noUrlOpp, 'x', '2026-12-09');
    expect(d.sourceUrl).toBeNull();
    expect(d.status).toBe('unverified');
    expect(draftEvidence({ ...noUrlOpp, sourceUrl: 'https://example.org/call' }, 'y', '2026-12-09').sourceUrl).toBe('https://example.org/call');
  });

  it('a draft does not block the workspace: it validates and the analysis runs', () => {
    const s = withDraft(base);
    expect(validateWorkspace(s).ok).toBe(true);
    const a = analyze(s);
    expect(a.result.status).toBe('optimal');
    expect(a.result.score).toBe(solveUnlock(base).result.score);
  });

  it('entered URLs are still validated: the old placeholder and non-http values are refused', () => {
    for (const bad of ['https://', 'ftp://x.org/a', 'not a url', 'https://has space.org']) {
      const s = withDraft(base);
      s.evidence = s.evidence.map((e) => (e.id === 'draft-1' ? { ...e, sourceUrl: bad } : e));
      expect(validateWorkspace(s).ok, bad).toBe(false);
    }
  });

  it('an incomplete source can never be validated or disputed', () => {
    for (const status of ['validated', 'disputed'] as const) {
      const s = withDraft(base);
      s.evidence = s.evidence.map((e) => (e.id === 'draft-1' ? { ...e, status } : e));
      const v = validateWorkspace(s);
      expect(v.ok).toBe(false);
      expect(!v.ok && v.errors.some((x) => x.code === 'EVIDENCE_INCOMPLETE')).toBe(true);
    }
    expect(allowedEvidenceStatuses({ sourceUrl: null })).toEqual(['unverified']);
    expect(allowedEvidenceStatuses({ sourceUrl: 'https://example.org' })).toContain('validated');
  });

  it('clearing the URL of a validated source turns it back into an unverified draft', () => {
    const e = { ...draftEvidence(noUrlOpp, 'z', '2026-12-09'), sourceUrl: 'https://example.org', status: 'validated' as const };
    expect(withSourceUrl(e, '  ')).toMatchObject({ sourceUrl: null, status: 'unverified' });
    expect(withSourceUrl(e, ' https://example.org/b ')).toMatchObject({ sourceUrl: 'https://example.org/b', status: 'validated' });
  });
});
