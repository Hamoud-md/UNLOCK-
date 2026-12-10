import type { SolveResult } from '../domain/engine';
import type { Policy, WorkspaceSnapshot } from '../domain/types';

export type RepoError =
  | { kind: 'conflict'; message: string }
  | { kind: 'auth'; message: string }
  | { kind: 'network'; message: string }
  | { kind: 'invalid'; message: string }
  | { kind: 'not-found'; message: string }
  | { kind: 'unknown'; message: string };

export type Res<T> = { ok: true; value: T } | { ok: false; error: RepoError };

export interface WorkspaceListItem {
  id: string;
  name: string;
  revision: number;
  updatedAt: string;
}

export interface RunRecord {
  id: string;
  createdAt: string;
  inputRevision: number;
  engineVersion: string;
  policy: Policy;
  inputHash: string;
  resultHash: string;
  inputSnapshot: WorkspaceSnapshot;
  result: SolveResult;
  /** Results are always computed in the browser and labelled as such. */
  computedBy: 'client_simulation';
}

export interface WorkspaceRepository {
  readonly kind: 'demo' | 'cloud';
  list(): Promise<Res<WorkspaceListItem[]>>;
  load(id: string): Promise<Res<WorkspaceSnapshot>>;
  create(s: WorkspaceSnapshot): Promise<Res<WorkspaceSnapshot>>;
  /** Saves the whole workspace atomically if `s.workspace.revision` is still current; returns the new revision. */
  save(s: WorkspaceSnapshot): Promise<Res<number>>;
  remove(id: string): Promise<Res<void>>;
  listRuns(workspaceId: string): Promise<Res<RunRecord[]>>;
  saveRun(run: Omit<RunRecord, 'id' | 'createdAt' | 'computedBy'>, workspaceId: string): Promise<Res<RunRecord>>;
}
