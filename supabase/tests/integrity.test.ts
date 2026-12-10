/**
 * R01 — database integrity, cloud copy and revision handling, on PostgreSQL 17 (PGlite, in-process)
 * with the real migrations and a minimal stand-in for Supabase's auth schema.
 * This is NOT a test against a hosted Supabase project.
 */
import { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { editorReducer, emptyEditor, toSave, type EditorAction, type EditorState } from '../../src/application/history';
import { solveUnlock } from '../../src/domain/engine';
import { goldenScenario, showcaseScenario } from '../../src/domain/scenarios';
import type { WorkspaceSnapshot } from '../../src/domain/types';
import { toPayload, toUuidSnapshot } from '../../src/infrastructure/supabase/mapping';
import { SupabaseRepository } from '../../src/infrastructure/supabase/repository';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
let db: PGlite;

// One query at a time, each under the caller's role and JWT subject (so RLS always applies).
let chain: Promise<unknown> = Promise.resolve();
function sql<T = Record<string, unknown>>(user: string, text: string, params: unknown[] = []): Promise<T[]> {
  const p = chain.then(async () => {
    await db.exec(user === 'anon' ? `set role anon; select set_config('request.jwt.claim.sub', '', false);` : `set role authenticated; select set_config('request.jwt.claim.sub', '${user}', false);`);
    try {
      return (await db.query<T>(text, params)).rows;
    } finally {
      await db.exec('reset role;');
    }
  });
  chain = p.catch(() => undefined);
  return p;
}

/** The subset of supabase-js used by SupabaseRepository (rpc, select/eq/maybeSingle), executed on PGlite as `user`. */
function pgliteClient(user: string): SupabaseClient {
  const err = (e: unknown) => ({ message: (e as Error).message });
  return {
    rpc: async (fn: string, a: Record<string, unknown>) => {
      try {
        if (fn === 'create_workspace') return { data: (await sql<{ v: string }>(user, 'select public.create_workspace($1::jsonb) as v', [JSON.stringify(a.p_payload)]))[0]!.v, error: null };
        if (fn === 'save_workspace')
          return { data: (await sql<{ v: number }>(user, 'select public.save_workspace($1, $2, $3::jsonb) as v', [a.p_workspace_id, a.p_expected_revision, JSON.stringify(a.p_payload)]))[0]!.v, error: null };
        throw new Error(`unknown rpc ${fn}`);
      } catch (e) {
        return { data: null, error: err(e) };
      }
    },
    from: (table: string) => ({
      select: () => {
        const filters: [string, unknown][] = [];
        const rows = () => sql(user, `select * from public.${table}${filters.length ? ' where ' + filters.map(([c], i) => `${c} = $${i + 1}`).join(' and ') : ''}`, filters.map((f) => f[1]));
        const q = {
          eq(c: string, v: unknown) {
            filters.push([c, v]);
            return q;
          },
          returns: () => q,
          maybeSingle: () => rows().then((r) => ({ data: r[0] ?? null, error: null }), (e) => ({ data: null, error: err(e) })),
          then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => rows().then((r) => ({ data: r, error: null }), (e) => ({ data: null, error: err(e) })).then(ok, ko),
        };
        return q;
      },
    }),
  } as unknown as SupabaseClient;
}

const count = async (user: string, table: string, ws?: string) =>
  Number((await sql<{ n: string }>(user, `select count(*) as n from public.${table}${ws ? ' where workspace_id = $1' : ''}`, ws ? [ws] : []))[0]!.n);
const revisionOf = async (user: string, ws: string) => (await sql<{ revision: number }>(user, 'select revision from public.workspaces where id = $1', [ws]))[0]!.revision;
const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

beforeAll(async () => {
  db = new PGlite({ parsers: { 1082: (v: string) => v } }); // DATE as 'YYYY-MM-DD', like PostgREST
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role anon nologin;
    create role authenticated nologin;
    grant usage on schema public, auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    insert into auth.users values ('${U1}'), ('${U2}');
  `);
  const dir = join(__dirname, '..', 'migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) await db.exec(readFileSync(join(dir, f), 'utf8'));
}, 60000);

/* ------------------------------------------------------------- R01.1 copy -- */

describe('R01.1 — cloud copy (repository on PGlite)', () => {
  const repo1 = () => new SupabaseRepository(pgliteClient(U1));

  it('"Keep mine as a copy" creates an independent, equivalent workspace', async () => {
    const original = unwrap(await repo1().create(showcaseScenario()));
    expect(original.workspace.revision).toBe(1);
    // Exactly what saveAsCopy sends: the loaded snapshot (real UUIDs) under a new name.
    const copy = unwrap(await repo1().create({ ...original, workspace: { ...original.workspace, id: crypto.randomUUID(), name: `${original.workspace.name} (copy)` } }));

    expect(copy.workspace.id).not.toBe(original.workspace.id);
    const ids = (s: WorkspaceSnapshot) => [...s.actions, ...s.opportunities, ...s.requirements, ...s.evidence].map((x) => x.id);
    const shared = ids(copy).filter((i) => ids(original).includes(i));
    expect(shared).toEqual([]);
    for (const k of ['actions', 'opportunities', 'requirements', 'dependencies', 'evidence'] as const) expect(copy[k]).toHaveLength(original[k].length);
    const a = solveUnlock(original).result;
    const b = solveUnlock(copy).result;
    expect(b.score).toBe(a.score);
    expect(b.feasibleOpportunityIds.map((i) => copy.opportunities.find((o) => o.id === i)!.title).sort()).toEqual(
      a.feasibleOpportunityIds.map((i) => original.opportunities.find((o) => o.id === i)!.title).sort(),
    );

    // Independence: editing the copy leaves the original untouched; deleting the original keeps the copy.
    unwrap(await repo1().save({ ...copy, workspace: { ...copy.workspace, budgetMru: 1 }, actions: copy.actions.map((x, i) => (i === 0 ? { ...x, title: 'edited in copy' } : x)) }));
    const orig2 = unwrap(await repo1().load(original.workspace.id));
    expect(orig2.workspace.budgetMru).toBe(original.workspace.budgetMru);
    expect(orig2.actions[0]!.title).toBe(original.actions[0]!.title);
    await sql(U1, 'delete from public.workspaces where id = $1', [original.workspace.id]);
    const copy2 = unwrap(await repo1().load(copy.workspace.id));
    expect(copy2.actions).toHaveLength(copy.actions.length);
    expect(await count(U1, 'actions', original.workspace.id)).toBe(0);
  });

  it('creation is atomic: a refused payload leaves no workspace behind', async () => {
    const before = await count(U1, 'workspaces');
    const g = toUuidSnapshot(goldenScenario());
    const [x, y] = [g.actions[0]!.id, g.actions[1]!.id];
    const cyclic = toPayload(g);
    cyclic.dependencies = [...cyclic.dependencies, { actionId: x, prerequisiteId: y }, { actionId: y, prerequisiteId: x }];
    await expect(sql(U1, 'select public.create_workspace($1::jsonb)', [JSON.stringify(cyclic)])).rejects.toThrow(/DEPENDENCY_CYCLE/);
    expect(await count(U1, 'workspaces')).toBe(before);
  });

  it('the primary-key guard itself is intact: reusing UUIDs (the old copy path) is still refused (P6 root cause)', async () => {
    const src = toUuidSnapshot(goldenScenario());
    await sql(U1, 'select public.create_workspace($1::jsonb)', [JSON.stringify(toPayload(src))]);
    await expect(sql(U1, 'select public.create_workspace($1::jsonb)', [JSON.stringify(toPayload(src))])).rejects.toThrow(/duplicate key/);
  });

  it('isolation: the copy is invisible to another user and the RPC refuses anonymous callers', async () => {
    expect(await count(U2, 'workspaces')).toBe(0);
    await expect(sql('anon', 'select public.create_workspace($1::jsonb)', ['{}'])).rejects.toThrow(/permission denied/);
  });
});

/* ------------------------------------------------- R01.2 database integrity -- */

describe('R01.2 — invariants hold for direct table writes (audit probes P1–P5)', () => {
  let ws = '';
  let g: WorkspaceSnapshot;
  beforeAll(async () => {
    g = toUuidSnapshot(goldenScenario());
    ws = (await sql<{ v: string }>(U1, 'select public.create_workspace($1::jsonb) as v', [JSON.stringify(toPayload(g))]))[0]!.v;
  });
  const A = () => g.actions[0]!.id;
  const B = () => g.actions[1]!.id;

  it('P1: a dependency cycle written directly is refused', async () => {
    await sql(U1, 'insert into public.dependencies (workspace_id, action_id, prerequisite_id) values ($1, $2, $3)', [ws, A(), B()]);
    await expect(sql(U1, 'insert into public.dependencies (workspace_id, action_id, prerequisite_id) values ($1, $2, $3)', [ws, B(), A()])).rejects.toThrow(/DEPENDENCY_CYCLE/);
    // An UPDATE can close a cycle too: A→B, B→C, then rewrite B→C into B→A.
    const C = g.actions[2]!.id;
    await sql(U1, 'insert into public.dependencies (workspace_id, action_id, prerequisite_id) values ($1, $2, $3)', [ws, B(), C]);
    await expect(sql(U1, 'update public.dependencies set prerequisite_id = $2 where workspace_id = $1 and action_id = $3 and prerequisite_id = $4', [ws, A(), B(), C])).rejects.toThrow(/DEPENDENCY_CYCLE/);
    await sql(U1, 'delete from public.dependencies where workspace_id = $1 and action_id in ($2, $3) and prerequisite_id in ($3, $4)', [ws, A(), B(), C]);
  });

  it('P2: dangling requirement leaves are refused, on insert, update and action deletion', async () => {
    const opp = g.opportunities[0]!.id;
    await expect(
      sql(U1, `insert into public.requirements (workspace_id, opportunity_id, label, expression, verification_status) values ($1, $2, 'x', '{"kind":"leaf","actionId":"nope"}', 'confirmed')`, [ws, opp]),
    ).rejects.toThrow(/INVALID_REQUIREMENT_REFERENCE/);
    await expect(sql(U1, `update public.requirements set expression = '{"kind":"leaf","actionId":"nope"}' where id = $1`, [g.requirements[0]!.id])).rejects.toThrow(/INVALID_REQUIREMENT_REFERENCE/);
    await expect(sql(U1, 'delete from public.actions where id = $1', [A()])).rejects.toThrow(/INVALID_REQUIREMENT_REFERENCE/);
    expect(await count(U1, 'actions', ws)).toBe(g.actions.length);
  });

  it('P2b: requirement expressions beyond 32 nodes are refused', async () => {
    const leaf = { kind: 'leaf', actionId: A() };
    const big = { kind: 'all', children: Array.from({ length: 3 }, () => ({ kind: 'any', children: Array.from({ length: 11 }, () => leaf) })) }; // 37 nodes
    await expect(sql(U1, 'update public.requirements set expression = $2::jsonb where id = $1', [g.requirements[0]!.id, JSON.stringify(big)])).rejects.toThrow(/requirements_expression_size/);
  });

  it('P3: any direct content write bumps the revision once, so a stale RPC save is a conflict', async () => {
    const r0 = await revisionOf(U1, ws);
    await sql(U1, 'update public.actions set cost_mru = 1 where id = $1', [A()]);
    expect(await revisionOf(U1, ws)).toBe(r0 + 1);
    await expect(sql(U1, 'select public.save_workspace($1, $2, $3::jsonb)', [ws, r0, JSON.stringify(toPayload(g))])).rejects.toThrow(/REVISION_CONFLICT/);
    // One revision per transaction, however many rows it touches.
    const r1 = await revisionOf(U1, ws);
    await sql(U1, 'update public.actions set cost_mru = cost_mru + 1 where workspace_id = $1', [ws]);
    expect(await revisionOf(U1, ws)).toBe(r1 + 1);
  });

  it('P3b: the revision is server-managed; ids, owner and workspace links are immutable', async () => {
    const r0 = await revisionOf(U1, ws);
    const [row] = await sql<{ revision: number }>(U1, 'update public.workspaces set revision = 99 where id = $1 returning revision', [ws]);
    expect(row!.revision).toBe(r0 + 1);
    await expect(sql(U1, `update public.workspaces set owner_id = '${U2}' where id = $1`, [ws])).rejects.toThrow(/IMMUTABLE_COLUMN|row-level security/);
    const other = (await sql<{ v: string }>(U1, 'select public.create_workspace($1::jsonb) as v', [JSON.stringify(toPayload(toUuidSnapshot(goldenScenario())))]))[0]!.v;
    await expect(sql(U1, 'update public.evidence set workspace_id = $2 where workspace_id = $1', [ws, other])).rejects.toThrow(/IMMUTABLE_COLUMN|foreign key/);
  });

  it('P4: evidence must support a requirement of its own opportunity', async () => {
    const r = g.requirements.find((x) => x.opportunityId !== g.opportunities[0]!.id)!;
    await expect(
      sql(U1, `insert into public.evidence (workspace_id, opportunity_id, requirement_id, source_url, checked_at) values ($1, $2, $3, 'https://example.org', '2026-12-09')`, [ws, g.opportunities[0]!.id, r.id]),
    ).rejects.toThrow(/evidence_requirement_same_opportunity_fkey/);
    const own = g.requirements.find((x) => x.opportunityId === g.opportunities[0]!.id)!;
    await sql(U1, `insert into public.evidence (workspace_id, opportunity_id, requirement_id, source_url, checked_at) values ($1, $2, $3, 'https://example.org', '2026-12-09')`, [ws, g.opportunities[0]!.id, own.id]);
  });

  it('P5: model limits are enforced by the database (RPC and direct writes)', async () => {
    const many = toUuidSnapshot(goldenScenario());
    for (let i = 0; i < 14; i++) many.actions.push({ id: crypto.randomUUID(), title: `X${i}`, costMru: 1, durationDays: 1, state: 'available', documentIdentity: null, completedAt: null });
    await expect(sql(U1, 'select public.create_workspace($1::jsonb)', [JSON.stringify(toPayload(many))])).rejects.toThrow(/LIMIT_EXCEEDED/);
    const avail = await count(U1, 'actions', ws);
    const rows = Array.from({ length: 13 - avail }, (_, i) => `($1, 'Y${i}', 0, 0)`).join(',');
    await expect(sql(U1, `insert into public.actions (workspace_id, title, cost_mru, duration_days) values ${rows}`, [ws])).rejects.toThrow(/LIMIT_EXCEEDED/);
    const opps = Array.from({ length: 25 - g.opportunities.length }, (_, i) => `($1, 'Z${i}', 1)`).join(',');
    await expect(sql(U1, `insert into public.opportunities (workspace_id, title, deadline_day) values ${opps}`, [ws])).rejects.toThrow(/LIMIT_EXCEEDED/);
    const leaf = `'{"kind":"leaf","actionId":"${A()}"}'`;
    const reqs = Array.from({ length: 12 }, (_, i) => `($1, $2, 'L${i}', ${leaf})`).join(',');
    await expect(sql(U1, `insert into public.requirements (workspace_id, opportunity_id, label, expression) values ${reqs}`, [ws, g.opportunities[0]!.id])).rejects.toThrow(/LIMIT_EXCEEDED/);
  });

  it('evidence drafts: no URL is allowed only while unverified', async () => {
    const opp = g.opportunities[1]!.id;
    await sql(U1, `insert into public.evidence (workspace_id, opportunity_id, source_url, checked_at) values ($1, $2, null, '2026-12-09')`, [ws, opp]);
    await expect(sql(U1, `insert into public.evidence (workspace_id, opportunity_id, source_url, checked_at, status) values ($1, $2, null, '2026-12-09', 'validated')`, [ws, opp])).rejects.toThrow(/evidence_unsourced_is_unverified/);
    await expect(sql(U1, `insert into public.evidence (workspace_id, opportunity_id, source_url, checked_at) values ($1, $2, 'https://', '2026-12-09')`, [ws, opp])).rejects.toThrow(/check constraint/);
  });

  it('the save RPC still works on a valid workspace, and deleting a workspace cascades cleanly', async () => {
    const loaded = unwrap(await new SupabaseRepository(pgliteClient(U1)).load(ws));
    const r = await revisionOf(U1, ws);
    expect(unwrap(await new SupabaseRepository(pgliteClient(U1)).save(loaded))).toBe(r + 1);
    await sql(U1, 'delete from public.workspaces where id = $1', [ws]);
    for (const t of ['actions', 'opportunities', 'requirements', 'dependencies', 'evidence']) expect(await count(U1, t, ws)).toBe(0);
  });

  it('isolation still holds: user 2 cannot read, write or save into user 1 workspaces', async () => {
    const mine = (await sql<{ v: string }>(U1, 'select public.create_workspace($1::jsonb) as v', [JSON.stringify(toPayload(toUuidSnapshot(goldenScenario())))]))[0]!.v;
    for (const t of ['workspaces', 'actions', 'opportunities', 'requirements', 'dependencies', 'evidence']) expect(await count(U2, t)).toBe(0);
    expect((await sql(U2, `update public.workspaces set name = 'x' where id = $1 returning id`, [mine])).length).toBe(0);
    await expect(sql(U2, 'insert into public.actions (workspace_id, title, cost_mru, duration_days) values ($1, $2, 0, 0)', [mine, 'x'])).rejects.toThrow(/row-level security/);
    await expect(sql(U2, 'select public.save_workspace($1, 1, $2::jsonb)', [mine, '{}'])).rejects.toThrow(/WORKSPACE_NOT_FOUND/);
    expect(await revisionOf(U1, mine)).toBe(1);
  });
});

/* -------------------------------------------- R01.3 undo / save over the RPC -- */

describe('R01.3 — undo then save against the real RPC', () => {
  const run = (st: EditorState, ...a: EditorAction[]) => a.reduce(editorReducer, st);
  const budget = (b: number): EditorAction => ({ type: 'edit', fn: (s) => ({ ...s, workspace: { ...s.workspace, budgetMru: b } }) });

  it('edit → save → undo → save succeeds; redo → save succeeds; a concurrent writer still causes a conflict', async () => {
    const repo = new SupabaseRepository(pgliteClient(U1));
    const created = unwrap(await repo.create(goldenScenario()));
    let st = run(emptyEditor, { type: 'load', snapshot: created }, budget(400));
    st = run(st, { type: 'saved', revision: unwrap(await repo.save(toSave(st)!)) });
    st = run(st, { type: 'undo' });
    const r3 = await repo.save(toSave(st)!);
    expect(r3).toEqual({ ok: true, value: 3 });
    st = run(st, { type: 'saved', revision: 3 }, { type: 'redo' });
    expect(unwrap(await repo.save(toSave(st)!))).toBe(4);
    st = run(st, { type: 'saved', revision: 4 });

    const other = unwrap(await repo.load(created.workspace.id)); // second tab
    unwrap(await repo.save({ ...other, workspace: { ...other.workspace, budgetMru: 999 } }));
    st = run(st, budget(123), { type: 'undo' });
    const conflict = await repo.save(toSave(st)!);
    expect(conflict.ok).toBe(false);
    expect(!conflict.ok && conflict.error.kind).toBe('conflict');
    expect(unwrap(await repo.load(created.workspace.id)).workspace.budgetMru).toBe(999);
  });
});
