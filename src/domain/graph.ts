import { conjunction, evalExpr, exprLeaves } from './expr';
import type { Dependency, WorkspaceSnapshot } from './types';

/** Returns one dependency cycle (as a list of action ids, first repeated at the end) or null. */
export function findCycle(ids: string[], deps: Dependency[]): string[] | null {
  const prereqs = new Map<string, string[]>(ids.map((i) => [i, []]));
  for (const d of deps) prereqs.get(d.actionId)?.push(d.prerequisiteId);
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const visit = (n: string): string[] | null => {
    color.set(n, 1);
    stack.push(n);
    for (const p of [...(prereqs.get(n) ?? [])].sort()) {
      const c = color.get(p) ?? 0;
      if (c === 1) return [...stack.slice(stack.indexOf(p)), p];
      if (c === 0) {
        const r = visit(p);
        if (r) return r;
      }
    }
    stack.pop();
    color.set(n, 2);
    return null;
  };
  for (const i of [...ids].sort()) if ((color.get(i) ?? 0) === 0) {
    const r = visit(i);
    if (r) return r;
  }
  return null;
}

export type GraphNodeKind = 'action' | 'opportunity';

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: 'requires' | 'precedes';
  /** Why this link exists (requirement label + status, or declared dependency). */
  reason: string;
  confirmed: boolean;
}

/**
 * Shared Action Graph: bipartite actions → opportunities (via confirmed or draft requirements)
 * plus the precedence DAG between actions. Each reusable action has a single identity.
 */
export function buildSharedGraph(s: WorkspaceSnapshot): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const ws = new Set([...s.actions.map((a) => a.id), ...s.opportunities.map((o) => o.id)]);
  const nodes: GraphNode[] = [
    ...[...s.actions].sort((a, b) => cmp(a.id, b.id)).map((a) => ({ id: a.id, kind: 'action' as const, label: a.title })),
    ...[...s.opportunities].sort((a, b) => cmp(a.id, b.id)).map((o) => ({ id: o.id, kind: 'opportunity' as const, label: o.title })),
  ];
  const edgeMap = new Map<string, GraphEdge>();
  for (const r of [...s.requirements].sort((a, b) => cmp(a.id, b.id))) {
    for (const leaf of exprLeaves(r.expression)) {
      if (!ws.has(leaf) || !ws.has(r.opportunityId)) continue; // never link outside the workspace
      const eid = `req:${leaf}->${r.opportunityId}`;
      const prev = edgeMap.get(eid);
      const reason = `${r.label} (${r.status === 'confirmed' ? 'confirmed' : 'draft — not counted'})`;
      if (prev) {
        prev.reason += `; ${reason}`;
        prev.confirmed = prev.confirmed && r.status === 'confirmed';
      } else
        edgeMap.set(eid, {
          id: eid,
          source: leaf,
          target: r.opportunityId,
          kind: 'requires',
          reason,
          confirmed: r.status === 'confirmed',
        });
    }
  }
  for (const d of s.dependencies) {
    if (!ws.has(d.actionId) || !ws.has(d.prerequisiteId)) continue;
    const eid = `dep:${d.prerequisiteId}->${d.actionId}`;
    edgeMap.set(eid, { id: eid, source: d.prerequisiteId, target: d.actionId, kind: 'precedes', reason: 'Declared prerequisite', confirmed: true });
  }
  return { nodes, edges: [...edgeMap.values()].sort((a, b) => cmp(a.id, b.id)) };
}

export interface LocalActionMetrics {
  actionId: string;
  /** Number of opportunities whose requirements mention this action (node degree). */
  degree: number;
  /** Opportunities that would become fully met immediately if only this action were completed now. */
  immediateUnlocks: string[];
}

/** Local bottleneck indicators. These are NOT the global optimum; see keystone analysis for that. */
export function localActionMetrics(s: WorkspaceSnapshot): LocalActionMetrics[] {
  const completed = new Set(s.actions.filter((a) => a.state === 'completed').map((a) => a.id));
  return [...s.actions]
    .sort((a, b) => cmp(a.id, b.id))
    .map((a) => {
      const touching = new Set<string>();
      const unlocks: string[] = [];
      for (const o of s.opportunities) {
        const reqs = s.requirements.filter((r) => r.opportunityId === o.id);
        if (reqs.some((r) => exprLeaves(r.expression).includes(a.id))) touching.add(o.id);
        if (!touching.has(o.id) || a.state === 'completed') continue;
        const expr = conjunction(reqs.map((r) => r.expression));
        const before = evalExpr(expr, (x) => completed.has(x));
        const after = evalExpr(expr, (x) => completed.has(x) || x === a.id);
        if (!before && after) unlocks.push(o.id);
      }
      return { actionId: a.id, degree: touching.size, immediateUnlocks: unlocks };
    });
}

/** Plain code-unit comparison: deterministic across locales. */
export function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
