/**
 * Runs the real migration on PostgreSQL 17 (PGlite, in-process) with a minimal stand-in for
 * Supabase's auth schema (auth.users + auth.uid() reading the JWT "sub" claim, as Supabase does),
 * then checks RLS isolation between two accounts, the atomic save RPC, conflicts and reload parity.
 * This is NOT a test against a hosted Supabase project.
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { solveUnlock } from '../../src/domain/engine';
import { goldenScenario, showcaseScenario } from '../../src/domain/scenarios';
import { rowsToSnapshot, toPayload, toUuidSnapshot } from '../../src/infrastructure/supabase/mapping';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
let db: PGlite;

async function as<T>(user: string | null, fn: () => Promise<T>): Promise<T> {
  await db.exec(user ? `set role authenticated; select set_config('request.jwt.claim.sub', '${user}', false);` : `set role anon; select set_config('request.jwt.claim.sub', '', false);`);
  try {
    return await fn();
  } finally {
    await db.exec('reset role;');
  }
}

async function load(wsId: string) {
  const one = async <T>(sql: string) => (await db.query<T>(sql, [wsId])).rows;
  const [workspace] = await one<never>('select * from public.workspaces where id = $1');
  return rowsToSnapshot({
    workspace: workspace!,
    actions: await one('select * from public.actions where workspace_id = $1'),
    opportunities: await one('select * from public.opportunities where workspace_id = $1'),
    requirements: await one('select * from public.requirements where workspace_id = $1'),
    dependencies: await one('select * from public.dependencies where workspace_id = $1'),
    evidence: await one("select id, opportunity_id, requirement_id, source_url, locator, excerpt, to_char(checked_at, 'YYYY-MM-DD') as checked_at, status from public.evidence where workspace_id = $1"),
  });
}

beforeAll(async () => {
  db = new PGlite();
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

describe('Supabase schema on PostgreSQL (PGlite)', () => {
  let ws1 = '';
  const snap = toUuidSnapshot(showcaseScenario());

  it('user 1 creates a workspace and saves atomically; reload reproduces the same optimal plan', async () => {
    ws1 = await as(U1, async () => {
      const r = await db.query<{ id: string }>(`insert into public.workspaces (name) values ('Mine') returning id`);
      const id = r.rows[0]!.id;
      const rev = await db.query<{ save_workspace: number }>('select public.save_workspace($1, 1, $2::jsonb)', [id, JSON.stringify(toPayload(snap))]);
      expect(rev.rows[0]!.save_workspace).toBe(2);
      return id;
    });
    const reloaded = await as(U1, () => load(ws1));
    expect(reloaded.workspace.revision).toBe(2);
    expect(reloaded.actions).toHaveLength(snap.actions.length);
    expect(reloaded.evidence).toHaveLength(snap.evidence.length);
    const a = solveUnlock({ ...snap, workspace: { ...snap.workspace, id: ws1, revision: 2 } }).result;
    const b = solveUnlock(reloaded).result;
    expect(b.status).toBe('optimal');
    expect(b.selectedActionIds).toEqual(a.selectedActionIds);
    expect(b.score).toBe(a.score);
  });

  it('user 2 sees nothing of user 1 and cannot write into it', async () => {
    await as(U2, async () => {
      for (const t of ['workspaces', 'actions', 'opportunities', 'requirements', 'dependencies', 'evidence', 'optimization_runs'])
        expect((await db.query(`select * from public.${t}`)).rows).toHaveLength(0);
      const upd = await db.query(`update public.workspaces set name = 'pwned' where id = $1`, [ws1]);
      expect(upd.affectedRows ?? 0).toBe(0);
      const del = await db.query(`delete from public.actions where workspace_id = $1`, [ws1]);
      expect(del.affectedRows ?? 0).toBe(0);
      await expect(
        db.query(`insert into public.actions (workspace_id, title, cost_mru, duration_days) values ($1, 'x', 0, 0)`, [ws1]),
      ).rejects.toThrow(/row-level security/);
      await expect(db.query('select public.save_workspace($1, 2, $2::jsonb)', [ws1, JSON.stringify(toPayload(snap))])).rejects.toThrow(/WORKSPACE_NOT_FOUND/);
      await expect(db.query(`insert into public.workspaces (name, owner_id) values ('spoof', '${U1}')`)).rejects.toThrow(/row-level security/);
    });
    const still = await as(U1, () => load(ws1));
    expect(still.workspace.name).toBe(snap.workspace.name);
    expect(still.actions).toHaveLength(snap.actions.length);
  });

  it('anonymous (not signed in) role has no table access', async () => {
    await as(null, async () => {
      await expect(db.query('select * from public.workspaces')).rejects.toThrow(/permission denied/);
      await expect(db.query('select public.save_workspace($1, 2, $2::jsonb)', [ws1, '{}'])).rejects.toThrow(/permission denied/);
    });
  });

  it('stale revision is refused and nothing changes', async () => {
    await as(U1, async () => {
      const bad = { ...toPayload(snap), workspace: { ...toPayload(snap).workspace, name: 'stale write' } };
      await expect(db.query('select public.save_workspace($1, 1, $2::jsonb)', [ws1, JSON.stringify(bad)])).rejects.toThrow(/REVISION_CONFLICT/);
      expect((await load(ws1)).workspace.name).toBe(snap.workspace.name);
    });
  });

  it('integrity: cycles, dangling leaves, invalid expressions and cross-workspace links are refused atomically', async () => {
    await as(U1, async () => {
      const cyc = toPayload(snap);
      const [x, y] = [snap.actions[1]!.id, snap.actions[2]!.id];
      cyc.dependencies = [...cyc.dependencies, { actionId: x, prerequisiteId: y }, { actionId: y, prerequisiteId: x }];
      await expect(db.query('select public.save_workspace($1, 2, $2::jsonb)', [ws1, JSON.stringify(cyc)])).rejects.toThrow(/DEPENDENCY_CYCLE/);

      const dangling = toPayload(snap);
      dangling.requirements = dangling.requirements.map((r, i) => (i === 0 ? { ...r, expression: { kind: 'leaf', actionId: '99999999-9999-4999-8999-999999999999' } } : r));
      await expect(db.query('select public.save_workspace($1, 2, $2::jsonb)', [ws1, JSON.stringify(dangling)])).rejects.toThrow(/INVALID_REQUIREMENT_REFERENCE/);

      const badExpr = toPayload(snap);
      badExpr.requirements = badExpr.requirements.map((r, i) => (i === 0 ? { ...r, expression: { kind: 'all', children: [] } as never } : r));
      await expect(db.query('select public.save_workspace($1, 2, $2::jsonb)', [ws1, JSON.stringify(badExpr)])).rejects.toThrow(/unlock_valid_expr|check constraint/);

      const neg = toPayload(snap);
      neg.actions = neg.actions.map((a, i) => (i === 0 ? { ...a, costMru: -1 } : a));
      await expect(db.query('select public.save_workspace($1, 2, $2::jsonb)', [ws1, JSON.stringify(neg)])).rejects.toThrow(/check constraint/);

      // After all refusals the workspace is untouched (revision 2, full content).
      const after = await load(ws1);
      expect(after.workspace.revision).toBe(2);
      expect(after.requirements).toHaveLength(snap.requirements.length);
    });

    // Cross-workspace link: user 1 owns two workspaces; a requirement of ws2 may not point to an opportunity of ws1.
    await as(U1, async () => {
      const ws2 = (await db.query<{ id: string }>(`insert into public.workspaces (name) values ('Second') returning id`)).rows[0]!.id;
      const g = toUuidSnapshot(goldenScenario());
      await db.query('select public.save_workspace($1, 1, $2::jsonb)', [ws2, JSON.stringify(toPayload(g))]);
      const foreignOpp = snap.opportunities[0]!.id; // belongs to ws1
      await expect(
        db.query(`insert into public.requirements (workspace_id, opportunity_id, label, expression) values ($1, $2, 'x', '{"kind":"leaf","actionId":"a"}')`, [ws2, foreignOpp]),
      ).rejects.toThrow(/foreign key/);
    });
  });

  it('runs are append-only history, readable only by the owner', async () => {
    const runId = await as(U1, async () => {
      const r = await db.query<{ id: string }>(
        `insert into public.optimization_runs (workspace_id, input_revision, input_snapshot, input_hash, engine_version, policy, result, result_hash)
         values ($1, 2, '{}'::jsonb, '0123456789abcdef', 'unlock-exact-dp/1.0.0', 'VALUE', '{}'::jsonb, 'fedcba9876543210') returning id, computed_by`,
        [ws1],
      );
      await expect(db.query(`update public.optimization_runs set policy = 'COUNT' where id = $1`, [r.rows[0]!.id])).rejects.toThrow(/permission denied/);
      await expect(
        db.query(`insert into public.optimization_runs (workspace_id, input_revision, input_snapshot, input_hash, engine_version, policy, result, result_hash, computed_by)
                  values ($1, 2, '{}', '0123456789abcdef', 'x', 'COUNT', '{}', '0123456789abcdef', 'server_certified')`, [ws1]),
      ).rejects.toThrow(/check constraint/);
      return r.rows[0]!.id;
    });
    await as(U2, async () => {
      expect((await db.query('select * from public.optimization_runs where id = $1', [runId])).rows).toHaveLength(0);
    });
  });
});
