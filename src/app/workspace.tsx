import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { analyze, replayRun, runInput, type Analysis } from '../application/analyze';
import { asSaved, editorReducer, emptyEditor, toSave } from '../application/history';
import type { RepoError, RunRecord, WorkspaceListItem, WorkspaceRepository } from '../application/ports';
import { fingerprint } from '../domain/hash';
import { goldenScenario, showcaseScenario } from '../domain/scenarios';
import type { WorkspaceSnapshot } from '../domain/types';
import { DemoRepository } from '../infrastructure/local/demoRepository';
import { SupabaseRepository } from '../infrastructure/supabase/repository';
import { supabase } from '../infrastructure/supabase/client';
import { useAuth } from './auth';

export type Source = 'demo' | 'cloud';
export type ScenarioId = 'golden' | 'showcase' | 'blank';

export function blankScenario(): WorkspaceSnapshot {
  return {
    workspace: { id: 'blank', name: 'My opportunities', budgetMru: 0, horizonDays: 30, policy: 'COUNT', revision: 1, atRiskThresholdDays: 1 },
    actions: [],
    opportunities: [],
    requirements: [],
    dependencies: [],
    evidence: [],
  };
}

export function buildScenario(id: ScenarioId): WorkspaceSnapshot {
  return id === 'golden' ? goldenScenario() : id === 'showcase' ? showcaseScenario() : blankScenario();
}

interface WorkspaceState {
  source: Source | null;
  snapshot: WorkspaceSnapshot | null;
  analysis: Analysis | null;
  /** Analysis of the previous distinct input — used for Ripple and before/after diffs. */
  previous: Analysis | null;
  computing: boolean;
  dirty: boolean;
  busy: 'idle' | 'loading' | 'saving';
  error: RepoError | null;
  runs: RunRecord[];
  list: { demo: WorkspaceListItem[]; cloud: WorkspaceListItem[] };
  canUndo: boolean;
  canRedo: boolean;
  lastChange: string | null;
  open(source: Source, id: string): Promise<boolean>;
  create(source: Source, scenario: ScenarioId): Promise<boolean>;
  remove(source: Source, id: string): Promise<void>;
  update(fn: (s: WorkspaceSnapshot) => WorkspaceSnapshot, label?: string): void;
  undo(): void;
  redo(): void;
  save(): Promise<boolean>;
  reloadLatest(): Promise<void>;
  saveAsCopy(): Promise<void>;
  saveRun(): Promise<boolean>;
  replay(run: RunRecord): ReturnType<typeof replayRun>;
  refreshList(): Promise<void>;
  clearError(): void;
  close(): void;
}

const Ctx = createContext<WorkspaceState | null>(null);
const demoRepo = new DemoRepository();
const LAST_KEY = 'unlock.last';

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const cloudRepo = useMemo(() => (supabase && auth.session ? new SupabaseRepository(supabase) : null), [auth.session]);
  const repoFor = useCallback((s: Source): WorkspaceRepository | null => (s === 'demo' ? demoRepo : cloudRepo), [cloudRepo]);

  const [source, setSource] = useState<Source | null>(null);
  // Edit history and persisted revision live in one pure reducer (see application/history.ts).
  const [editor, dispatch] = useReducer(editorReducer, emptyEditor);
  const snapshot = editor.snapshot;
  const [persistedHash, setPersistedHash] = useState<string>('');
  const [busy, setBusy] = useState<'idle' | 'loading' | 'saving'>('idle');
  const [error, setError] = useState<RepoError | null>(null);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [list, setList] = useState<{ demo: WorkspaceListItem[]; cloud: WorkspaceListItem[] }>({ demo: [], cloud: [] });

  // Debounced analysis: the solver runs synchronously (~ms) on the settled input only.
  const settled = useDebounced(snapshot, 140);
  const analysis = useMemo(() => (settled ? analyze(settled) : null), [settled]);
  const prevRef = useRef<{ hash: string; a: Analysis | null; prev: Analysis | null }>({ hash: '', a: null, prev: null });
  if (analysis && analysis.inputHash !== prevRef.current.hash) {
    prevRef.current = { hash: analysis.inputHash, a: analysis, prev: prevRef.current.a };
  }
  const previous = prevRef.current.prev;

  const refreshList = useCallback(async () => {
    const d = await demoRepo.list();
    const c = cloudRepo ? await cloudRepo.list() : null;
    setList({ demo: d.ok ? d.value : [], cloud: c?.ok ? c.value : [] });
    if (c && !c.ok) setError(c.error);
  }, [cloudRepo]);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  const loadRuns = useCallback(
    async (src: Source, id: string) => {
      const r = await repoFor(src)?.listRuns(id);
      setRuns(r?.ok ? r.value : []);
    },
    [repoFor],
  );

  const adopt = useCallback(
    (src: Source, s: WorkspaceSnapshot) => {
      setSource(src);
      dispatch({ type: 'load', snapshot: s });
      setPersistedHash(fingerprint(s));
      setError(null);
      try {
        localStorage.setItem(LAST_KEY, JSON.stringify({ source: src, id: s.workspace.id }));
      } catch {
        /* ignore */
      }
      void loadRuns(src, s.workspace.id);
    },
    [loadRuns],
  );

  const open = useCallback(
    async (src: Source, id: string) => {
      const repo = repoFor(src);
      if (!repo) {
        setError({ kind: 'auth', message: 'Sign in to open cloud workspaces.' });
        return false;
      }
      setBusy('loading');
      const r = await repo.load(id);
      setBusy('idle');
      if (!r.ok) {
        setError(r.error);
        return false;
      }
      adopt(src, r.value);
      return true;
    },
    [repoFor, adopt],
  );

  const create = useCallback(
    async (src: Source, scenario: ScenarioId) => {
      const repo = repoFor(src);
      if (!repo) {
        setError({ kind: 'auth', message: 'Sign in to create a cloud workspace.' });
        return false;
      }
      setBusy('loading');
      const base = buildScenario(scenario);
      const id = src === 'demo' ? `demo-${scenario}-${Math.random().toString(36).slice(2, 8)}` : base.workspace.id;
      const r = await repo.create({ ...base, workspace: { ...base.workspace, id } });
      setBusy('idle');
      if (!r.ok) {
        setError(r.error);
        return false;
      }
      adopt(src, r.value);
      void refreshList();
      return true;
    },
    [repoFor, adopt, refreshList],
  );

  const remove = useCallback(
    async (src: Source, id: string) => {
      const r = await repoFor(src)?.remove(id);
      if (r && !r.ok) setError(r.error);
      if (snapshot?.workspace.id === id) {
        dispatch({ type: 'close' });
        setSource(null);
      }
      void refreshList();
    },
    [repoFor, snapshot, refreshList],
  );

  const update = useCallback((fn: (s: WorkspaceSnapshot) => WorkspaceSnapshot, label?: string) => dispatch({ type: 'edit', fn, label }), []);
  const undo = useCallback(() => dispatch({ type: 'undo' }), []);
  const redo = useCallback(() => dispatch({ type: 'redo' }), []);

  const save = useCallback(async () => {
    const sent = toSave(editor);
    if (!sent || !source) return false;
    const repo = repoFor(source);
    if (!repo) {
      setError({ kind: 'auth', message: 'Your session is missing or expired. Sign in again — your edits are kept on this page.' });
      return false;
    }
    setBusy('saving');
    const r = await repo.save(sent);
    setBusy('idle');
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    dispatch({ type: 'saved', revision: r.value });
    setPersistedHash(fingerprint(asSaved(sent, r.value)));
    setError(null);
    void refreshList();
    return true;
  }, [editor, source, repoFor, refreshList]);

  const reloadLatest = useCallback(async () => {
    if (snapshot && source) await open(source, snapshot.workspace.id);
  }, [snapshot, source, open]);

  const saveAsCopy = useCallback(async () => {
    if (!snapshot || !source) return;
    const repo = repoFor(source);
    if (!repo) return;
    setBusy('saving');
    const copy = {
      ...snapshot,
      workspace: { ...snapshot.workspace, id: source === 'demo' ? `demo-copy-${Math.random().toString(36).slice(2, 8)}` : crypto.randomUUID(), name: `${snapshot.workspace.name} (copy)`.slice(0, 120) },
    };
    const r = await repo.create(copy);
    setBusy('idle');
    if (!r.ok) return setError(r.error);
    adopt(source, r.value);
    void refreshList();
  }, [snapshot, source, repoFor, adopt, refreshList]);

  const saveRun = useCallback(async () => {
    if (!snapshot || !source || !analysis || analysis.result.status === 'invalid') return false;
    const repo = repoFor(source);
    if (!repo) {
      setError({ kind: 'auth', message: 'Sign in again to record runs in the cloud.' });
      return false;
    }
    const input = runInput(snapshot);
    const r = await repo.saveRun(
      {
        inputRevision: snapshot.workspace.revision,
        engineVersion: analysis.result.engineVersion,
        policy: snapshot.workspace.policy,
        inputHash: analysis.inputHash,
        resultHash: analysis.resultHash,
        inputSnapshot: input.snapshot,
        result: analysis.result,
      },
      snapshot.workspace.id,
    );
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    setRuns((x) => [r.value, ...x].slice(0, 20));
    return true;
  }, [snapshot, source, analysis, repoFor]);

  // Restore the last opened demo workspace on first load (cloud ones need a session first).
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || auth.loading) return;
    restored.current = true;
    try {
      const last = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') as { source: Source; id: string } | null;
      if (last && (last.source === 'demo' || cloudRepo)) void open(last.source, last.id);
    } catch {
      /* ignore */
    }
  }, [auth.loading, cloudRepo, open]);

  // If the session disappears while a cloud workspace is open, keep the edits on screen and flag it.
  useEffect(() => {
    if (source === 'cloud' && !auth.session && !auth.loading)
      setError({ kind: 'auth', message: 'Your session ended. Your edits are kept on this page — sign in again to save them.' });
  }, [source, auth.session, auth.loading]);

  const value: WorkspaceState = {
    source,
    snapshot,
    analysis,
    previous,
    computing: snapshot !== settled,
    dirty: !!snapshot && fingerprint(snapshot) !== persistedHash,
    busy,
    error,
    runs,
    list,
    canUndo: editor.past.length > 0,
    canRedo: editor.future.length > 0,
    lastChange: editor.lastChange,
    open,
    create,
    remove,
    update,
    undo,
    redo,
    save,
    reloadLatest,
    saveAsCopy,
    saveRun,
    replay: (run) => replayRun(run),
    refreshList,
    clearError: () => setError(null),
    close: () => {
      dispatch({ type: 'close' });
      setSource(null);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorkspace(): WorkspaceState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useWorkspace outside WorkspaceProvider');
  return v;
}
