import { evalExpr } from '../../domain/expr';
import type { WorkspaceSnapshot } from '../../domain/types';

export type Segment = 'done' | 'planned' | 'missing' | 'blocked' | 'draft';

/** One segment per requirement: met today, met by the plan, unmet, impossible, or still a draft. */
export function genomeSegments(s: WorkspaceSnapshot, opportunityId: string, planned: string[]): Segment[] {
  const completed = new Set(s.actions.filter((a) => a.state === 'completed').map((a) => a.id));
  const possible = new Set(s.actions.filter((a) => a.state !== 'unavailable').map((a) => a.id));
  const plan = new Set([...completed, ...planned]);
  return s.requirements
    .filter((r) => r.opportunityId === opportunityId)
    .map((r) => {
      if (evalExpr(r.expression, (id) => completed.has(id))) return 'done';
      if (r.status === 'draft') return 'draft';
      if (evalExpr(r.expression, (id) => plan.has(id))) return 'planned';
      if (!evalExpr(r.expression, (id) => possible.has(id))) return 'blocked';
      return 'missing';
    });
}
