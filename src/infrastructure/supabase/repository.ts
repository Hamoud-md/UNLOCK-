import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import type { RepoError, Res, RunRecord, WorkspaceListItem, WorkspaceRepository } from '../../application/ports';
import type { WorkspaceSnapshot } from '../../domain/types';
import { validateWorkspace } from '../../domain/validate';
import {
  rowsToSnapshot,
  toPayload,
  withFreshIds,
  type ActionRow,
  type DependencyRow,
  type EvidenceRow,
  type OpportunityRow,
  type RequirementRow,
  type WorkspaceRow,
} from './mapping';

/** Maps database / network failures to user-safe messages (no SQL, no keys, no internals). */
function toError(e: PostgrestError | Error | null | undefined): RepoError {
  const msg = e?.message ?? '';
  if (/REVISION_CONFLICT/.test(msg)) return { kind: 'conflict', message: 'This workspace was changed elsewhere since you opened it.' };
  if (/WORKSPACE_NOT_FOUND/.test(msg)) return { kind: 'not-found', message: 'Workspace not found or not yours.' };
  if (/DEPENDENCY_CYCLE/.test(msg)) return { kind: 'invalid', message: 'The database refused a dependency cycle.' };
  if (/INVALID_REQUIREMENT_REFERENCE/.test(msg)) return { kind: 'invalid', message: 'A requirement references an action that does not exist.' };
  if (/LIMIT_EXCEEDED/.test(msg)) return { kind: 'invalid', message: 'The database refused a workspace beyond the model limits.' };
  if (/JWT|session|not authenticated|permission denied|row-level security/i.test(msg))
    return { kind: 'auth', message: 'Your session is missing or expired. Sign in again — your edits are kept on this page.' };
  if (/Failed to fetch|NetworkError|network|fetch/i.test(msg)) return { kind: 'network', message: 'Network unavailable. Nothing was lost; retry when you are back online.' };
  if (/check constraint|violates|invalid input/i.test(msg)) return { kind: 'invalid', message: 'The database refused invalid data.' };
  return { kind: 'unknown', message: 'Unexpected error while talking to the database.' };
}

const ok = <T>(value: T): Res<T> => ({ ok: true, value });
const fail = <T>(e: PostgrestError | Error | null | undefined): Res<T> => ({ ok: false, error: toError(e) });

export class SupabaseRepository implements WorkspaceRepository {
  readonly kind = 'cloud' as const;
  constructor(private readonly sb: SupabaseClient) {}

  async list(): Promise<Res<WorkspaceListItem[]>> {
    try {
      const { data, error } = await this.sb.from('workspaces').select('id,name,revision,updated_at').order('updated_at', { ascending: false });
      if (error) return fail(error);
      return ok((data ?? []).map((w) => ({ id: w.id as string, name: w.name as string, revision: w.revision as number, updatedAt: w.updated_at as string })));
    } catch (e) {
      return fail(e as Error);
    }
  }

  async load(id: string): Promise<Res<WorkspaceSnapshot>> {
    try {
      const q = <T>(table: string, cols = '*') => this.sb.from(table).select(cols).eq('workspace_id', id).returns<T[]>();
      const [w, a, o, r, d, e] = await Promise.all([
        this.sb.from('workspaces').select('*').eq('id', id).maybeSingle<WorkspaceRow>(),
        q<ActionRow>('actions'),
        q<OpportunityRow>('opportunities'),
        q<RequirementRow>('requirements'),
        q<DependencyRow>('dependencies'),
        q<EvidenceRow>('evidence'),
      ]);
      const err = w.error ?? a.error ?? o.error ?? r.error ?? d.error ?? e.error;
      if (err) return fail(err);
      if (!w.data) return { ok: false, error: { kind: 'not-found', message: 'Workspace not found or not yours.' } };
      const snap = rowsToSnapshot({
        workspace: w.data,
        actions: a.data ?? [],
        opportunities: o.data ?? [],
        requirements: r.data ?? [],
        dependencies: d.data ?? [],
        evidence: e.data ?? [],
      });
      const v = validateWorkspace(snap);
      if (!v.ok) return { ok: false, error: { kind: 'invalid', message: `Stored data failed validation: ${v.errors[0]?.message ?? ''}` } };
      return ok(v.data);
    } catch (e) {
      return fail(e as Error);
    }
  }

  /**
   * Creates a workspace (new or copy) in ONE transaction (create_workspace RPC): either the workspace
   * and all its content exist, or nothing does. Every entity receives a fresh UUID, so a copy never
   * collides with — nor stays linked to — its original.
   */
  async create(s: WorkspaceSnapshot): Promise<Res<WorkspaceSnapshot>> {
    const fresh = withFreshIds({ ...s, workspace: { ...s.workspace, revision: 1 } });
    const v = validateWorkspace(fresh);
    if (!v.ok) return { ok: false, error: { kind: 'invalid', message: v.errors[0]?.message ?? 'Invalid workspace' } };
    try {
      const { data, error } = await this.sb.rpc('create_workspace', { p_payload: toPayload(fresh) });
      if (error || typeof data !== 'string') return fail(error);
      return this.load(data);
    } catch (e) {
      return fail(e as Error);
    }
  }

  async save(s: WorkspaceSnapshot): Promise<Res<number>> {
    const v = validateWorkspace(s);
    if (!v.ok) return { ok: false, error: { kind: 'invalid', message: v.errors[0]?.message ?? 'Invalid workspace' } };
    try {
      const { data, error } = await this.sb.rpc('save_workspace', {
        p_workspace_id: s.workspace.id,
        p_expected_revision: s.workspace.revision,
        p_payload: toPayload(s),
      });
      if (error) return fail(error);
      return ok(data as number);
    } catch (e) {
      return fail(e as Error);
    }
  }

  async remove(id: string): Promise<Res<void>> {
    try {
      const { error } = await this.sb.from('workspaces').delete().eq('id', id);
      return error ? fail(error) : ok(undefined);
    } catch (e) {
      return fail(e as Error);
    }
  }

  async listRuns(workspaceId: string): Promise<Res<RunRecord[]>> {
    try {
      const { data, error } = await this.sb
        .from('optimization_runs')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('created_at', { ascending: false })
        .limit(20);
      if (error) return fail(error);
      return ok((data ?? []).map(rowToRun));
    } catch (e) {
      return fail(e as Error);
    }
  }

  async saveRun(run: Omit<RunRecord, 'id' | 'createdAt' | 'computedBy'>, workspaceId: string): Promise<Res<RunRecord>> {
    try {
      const { data, error } = await this.sb
        .from('optimization_runs')
        .insert({
          workspace_id: workspaceId,
          input_revision: run.inputRevision,
          input_snapshot: run.inputSnapshot,
          input_hash: run.inputHash,
          engine_version: run.engineVersion,
          policy: run.policy,
          result: run.result,
          result_hash: run.resultHash,
        })
        .select('*')
        .single();
      if (error || !data) return fail(error);
      return ok(rowToRun(data));
    } catch (e) {
      return fail(e as Error);
    }
  }
}

function rowToRun(r: Record<string, unknown>): RunRecord {
  return {
    id: r.id as string,
    createdAt: r.created_at as string,
    inputRevision: r.input_revision as number,
    engineVersion: r.engine_version as string,
    policy: r.policy as RunRecord['policy'],
    inputHash: r.input_hash as string,
    resultHash: r.result_hash as string,
    inputSnapshot: r.input_snapshot as WorkspaceSnapshot,
    result: r.result as RunRecord['result'],
    computedBy: 'client_simulation',
  };
}
