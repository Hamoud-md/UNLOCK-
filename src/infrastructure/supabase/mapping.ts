import type { ReqExpr, WorkspaceSnapshot } from '../../domain/types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID.test(s);

export function newId(): string {
  return crypto.randomUUID();
}

/** Rewrites identifiers through `m`, consistently across every internal reference. */
function remapIds(s: WorkspaceSnapshot, m: (id: string) => string, workspaceId: string): WorkspaceSnapshot {
  const mapExpr = (e: ReqExpr): ReqExpr =>
    e.kind === 'leaf' ? { kind: 'leaf', actionId: m(e.actionId) } : { kind: e.kind, children: e.children.map(mapExpr) };
  return {
    workspace: { ...s.workspace, id: workspaceId },
    actions: s.actions.map((a) => ({ ...a, id: m(a.id) })),
    opportunities: s.opportunities.map((o) => ({ ...o, id: m(o.id) })),
    requirements: s.requirements.map((r) => ({ ...r, id: m(r.id), opportunityId: m(r.opportunityId), expression: mapExpr(r.expression) })),
    dependencies: s.dependencies.map((d) => ({ actionId: m(d.actionId), prerequisiteId: m(d.prerequisiteId) })),
    evidence: s.evidence.map((e) => ({ ...e, id: m(e.id), opportunityId: m(e.opportunityId), requirementId: e.requirementId ? m(e.requirementId) : null })),
  };
}

function memo(keep: (id: string) => boolean) {
  const map = new Map<string, string>();
  return (id: string) => {
    if (keep(id)) return id;
    let v = map.get(id);
    if (!v) {
      v = newId();
      map.set(id, v);
    }
    return v;
  };
}

/** Give every non-UUID identifier (demo data) a fresh UUID, consistently across references. */
export function toUuidSnapshot(s: WorkspaceSnapshot, workspaceId?: string): WorkspaceSnapshot {
  const m = memo(isUuid);
  return remapIds(s, m, workspaceId ?? m(s.workspace.id));
}

/**
 * Copy semantics for a new workspace: EVERY entity gets a new UUID (existing UUIDs included), all
 * internal references follow, and nothing is shared with the source object. Primary keys are global
 * in the database, so a copy that kept the original UUIDs could never be inserted.
 */
export function withFreshIds(s: WorkspaceSnapshot): WorkspaceSnapshot {
  return remapIds(structuredClone(s), memo(() => false), s.workspace.id);
}

/** Payload for the save_workspace RPC (the domain snapshot itself, camelCase). */
export function toPayload(s: WorkspaceSnapshot) {
  return {
    workspace: {
      name: s.workspace.name,
      budgetMru: s.workspace.budgetMru,
      horizonDays: s.workspace.horizonDays,
      policy: s.workspace.policy,
      atRiskThresholdDays: s.workspace.atRiskThresholdDays,
    },
    actions: s.actions,
    opportunities: s.opportunities,
    requirements: s.requirements,
    dependencies: s.dependencies,
    evidence: s.evidence,
  };
}

/* Row shapes as returned by PostgREST / SQL. */
export interface WorkspaceRow { id: string; name: string; budget_mru: number; horizon_days: number; policy: 'COUNT' | 'VALUE'; revision: number; at_risk_threshold_days: number }
export interface ActionRow { id: string; title: string; cost_mru: number; duration_days: number; state: 'available' | 'completed' | 'unavailable'; document_identity: WorkspaceSnapshot['actions'][number]['documentIdentity']; completed_at: string | null; position: number }
export interface OpportunityRow { id: string; title: string; deadline_day: number; weight: number; eligibility: 'eligible' | 'ineligible' | 'unknown'; requirements_confirmed: boolean; source_url: string | null; position: number }
export interface RequirementRow { id: string; opportunity_id: string; label: string; expression: ReqExpr; verification_status: 'confirmed' | 'draft'; position: number }
export interface DependencyRow { action_id: string; prerequisite_id: string }
export interface EvidenceRow { id: string; opportunity_id: string; requirement_id: string | null; source_url: string | null; locator: string; excerpt: string; checked_at: string; status: 'validated' | 'unverified' | 'disputed' }

const byPos = <T extends { position: number; id: string }>(a: T, b: T) => a.position - b.position || (a.id < b.id ? -1 : 1);

export function rowsToSnapshot(rows: {
  workspace: WorkspaceRow;
  actions: ActionRow[];
  opportunities: OpportunityRow[];
  requirements: RequirementRow[];
  dependencies: DependencyRow[];
  evidence: EvidenceRow[];
}): WorkspaceSnapshot {
  const w = rows.workspace;
  return {
    workspace: { id: w.id, name: w.name, budgetMru: w.budget_mru, horizonDays: w.horizon_days, policy: w.policy, revision: w.revision, atRiskThresholdDays: w.at_risk_threshold_days },
    actions: [...rows.actions].sort(byPos).map((a) => ({
      id: a.id,
      title: a.title,
      costMru: a.cost_mru,
      durationDays: a.duration_days,
      state: a.state,
      documentIdentity: a.document_identity ?? null,
      completedAt: a.completed_at ? new Date(a.completed_at).toISOString() : null,
    })),
    opportunities: [...rows.opportunities].sort(byPos).map((o) => ({
      id: o.id,
      title: o.title,
      deadlineDay: o.deadline_day,
      weight: o.weight,
      eligibility: o.eligibility,
      requirementsConfirmed: o.requirements_confirmed,
      sourceUrl: o.source_url,
    })),
    requirements: [...rows.requirements].sort(byPos).map((r) => ({ id: r.id, opportunityId: r.opportunity_id, label: r.label, expression: r.expression, status: r.verification_status })),
    dependencies: rows.dependencies.map((d) => ({ actionId: d.action_id, prerequisiteId: d.prerequisite_id })).sort((a, b) => (a.actionId + a.prerequisiteId < b.actionId + b.prerequisiteId ? -1 : 1)),
    evidence: rows.evidence
      .map((e) => ({
        id: e.id,
        opportunityId: e.opportunity_id,
        requirementId: e.requirement_id,
        sourceUrl: e.source_url,
        locator: e.locator,
        excerpt: e.excerpt,
        checkedAt: typeof e.checked_at === 'string' ? e.checked_at.slice(0, 10) : new Date(e.checked_at as unknown as Date).toISOString().slice(0, 10),
        status: e.status,
      }))
      .sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
}
