import type { WorkspaceSnapshot } from '../domain/types';

/**
 * Editor state: the local edit history (undo / redo) is kept apart from the revision persisted by the
 * store. History entries carry content only; whatever revision they were captured with, the snapshot
 * on screen always carries `baseRevision` — the last revision the store confirmed (load or save).
 * Undoing therefore restores data, never a stale server revision, while a genuine concurrent write
 * still raises a conflict because `baseRevision` only moves on load or on a successful save.
 */
export interface EditorState {
  snapshot: WorkspaceSnapshot | null;
  baseRevision: number;
  past: WorkspaceSnapshot[];
  future: WorkspaceSnapshot[];
  lastChange: string | null;
}

export type EditorAction =
  | { type: 'load'; snapshot: WorkspaceSnapshot }
  | { type: 'edit'; fn: (s: WorkspaceSnapshot) => WorkspaceSnapshot; label?: string | undefined }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'saved'; revision: number }
  | { type: 'close' };

export const HISTORY_LIMIT = 30;

export const emptyEditor: EditorState = { snapshot: null, baseRevision: 0, past: [], future: [], lastChange: null };

function atRevision(s: WorkspaceSnapshot, revision: number): WorkspaceSnapshot {
  return s.workspace.revision === revision ? s : { ...s, workspace: { ...s.workspace, revision } };
}

export function editorReducer(st: EditorState, a: EditorAction): EditorState {
  switch (a.type) {
    case 'load':
      return { snapshot: a.snapshot, baseRevision: a.snapshot.workspace.revision, past: [], future: [], lastChange: null };
    case 'close':
      return emptyEditor;
    case 'edit': {
      if (!st.snapshot) return st;
      const next = a.fn(st.snapshot);
      if (next === st.snapshot) return st;
      return {
        ...st,
        snapshot: atRevision(next, st.baseRevision),
        past: [...st.past, st.snapshot].slice(-HISTORY_LIMIT),
        future: [],
        lastChange: a.label ?? null,
      };
    }
    case 'undo': {
      const prev = st.past.at(-1);
      if (!st.snapshot || !prev) return st;
      return {
        ...st,
        snapshot: atRevision(prev, st.baseRevision),
        past: st.past.slice(0, -1),
        future: [st.snapshot, ...st.future].slice(0, HISTORY_LIMIT),
        lastChange: 'Undo',
      };
    }
    case 'redo': {
      const next = st.future[0];
      if (!st.snapshot || !next) return st;
      return {
        ...st,
        snapshot: atRevision(next, st.baseRevision),
        past: [...st.past, st.snapshot].slice(-HISTORY_LIMIT),
        future: st.future.slice(1),
        lastChange: 'Redo',
      };
    }
    case 'saved':
      // Edits made while the save was in flight are kept; only the confirmed revision moves.
      return st.snapshot ? { ...st, baseRevision: a.revision, snapshot: atRevision(st.snapshot, a.revision) } : st;
  }
}

/** The snapshot to send to the store: current content at the last confirmed revision. */
export function toSave(st: EditorState): WorkspaceSnapshot | null {
  return st.snapshot && atRevision(st.snapshot, st.baseRevision);
}

/** The same content as it is stored after a successful save at `revision` (used for the dirty check). */
export function asSaved(sent: WorkspaceSnapshot, revision: number): WorkspaceSnapshot {
  return atRevision(sent, revision);
}
