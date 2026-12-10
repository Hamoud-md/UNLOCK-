import type { Res, RunRecord, WorkspaceListItem, WorkspaceRepository } from '../../application/ports';
import type { WorkspaceSnapshot } from '../../domain/types';
import { validateWorkspace } from '../../domain/validate';

/**
 * Demo storage: this browser only (localStorage), fictitious data, no account.
 * Never presented as cloud persistence.
 */
const KEY = 'unlock.demo.v1';

interface Store {
  workspaces: Record<string, { snapshot: WorkspaceSnapshot; updatedAt: string }>;
  runs: Record<string, RunRecord[]>;
}

function read(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as Store;
  } catch {
    /* corrupted or unavailable storage: start fresh */
  }
  return { workspaces: {}, runs: {} };
}

function write(s: Store): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

const storageError = { ok: false as const, error: { kind: 'unknown' as const, message: 'Browser storage is unavailable or full.' } };

export class DemoRepository implements WorkspaceRepository {
  readonly kind = 'demo' as const;

  async list(): Promise<Res<WorkspaceListItem[]>> {
    const s = read();
    return {
      ok: true,
      value: Object.values(s.workspaces)
        .map((w) => ({ id: w.snapshot.workspace.id, name: w.snapshot.workspace.name, revision: w.snapshot.workspace.revision, updatedAt: w.updatedAt }))
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)),
    };
  }

  async load(id: string): Promise<Res<WorkspaceSnapshot>> {
    const w = read().workspaces[id];
    if (!w) return { ok: false, error: { kind: 'not-found', message: 'Demo workspace not found in this browser.' } };
    const v = validateWorkspace(w.snapshot);
    return v.ok ? { ok: true, value: v.data } : { ok: false, error: { kind: 'invalid', message: 'Stored demo data is invalid.' } };
  }

  async create(snap: WorkspaceSnapshot): Promise<Res<WorkspaceSnapshot>> {
    const s = read();
    const value = { ...snap, workspace: { ...snap.workspace, revision: 1 } };
    s.workspaces[value.workspace.id] = { snapshot: value, updatedAt: new Date().toISOString() };
    return write(s) ? { ok: true, value } : storageError;
  }

  async save(snap: WorkspaceSnapshot): Promise<Res<number>> {
    const v = validateWorkspace(snap);
    if (!v.ok) return { ok: false, error: { kind: 'invalid', message: v.errors[0]?.message ?? 'Invalid workspace' } };
    const s = read();
    const cur = s.workspaces[snap.workspace.id];
    if (cur && cur.snapshot.workspace.revision !== snap.workspace.revision)
      return { ok: false, error: { kind: 'conflict', message: 'This demo workspace was changed in another tab.' } };
    const revision = snap.workspace.revision + 1;
    s.workspaces[snap.workspace.id] = { snapshot: { ...snap, workspace: { ...snap.workspace, revision } }, updatedAt: new Date().toISOString() };
    return write(s) ? { ok: true, value: revision } : storageError;
  }

  async remove(id: string): Promise<Res<void>> {
    const s = read();
    delete s.workspaces[id];
    delete s.runs[id];
    return write(s) ? { ok: true, value: undefined } : storageError;
  }

  async listRuns(workspaceId: string): Promise<Res<RunRecord[]>> {
    return { ok: true, value: read().runs[workspaceId] ?? [] };
  }

  async saveRun(run: Omit<RunRecord, 'id' | 'createdAt' | 'computedBy'>, workspaceId: string): Promise<Res<RunRecord>> {
    const s = read();
    const rec: RunRecord = { ...run, id: crypto.randomUUID(), createdAt: new Date().toISOString(), computedBy: 'client_simulation' };
    s.runs[workspaceId] = [rec, ...(s.runs[workspaceId] ?? [])].slice(0, 20);
    return write(s) ? { ok: true, value: rec } : storageError;
  }
}
