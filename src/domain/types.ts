/**
 * Opportunity Genome — normalized, framework-free domain types.
 * Units: money in integer MRU, durations and deadlines in integer days relative to day zero.
 */

export type Eligibility = 'eligible' | 'ineligible' | 'unknown';
export type ActionState = 'available' | 'completed' | 'unavailable';
export type VerificationStatus = 'confirmed' | 'draft';
export type EvidenceStatus = 'validated' | 'unverified' | 'disputed';
export type Policy = 'COUNT' | 'VALUE';

/** Requirement expression: AND / OR tree whose leaves reference a confirmed action (démarche). */
export type ReqExpr =
  | { kind: 'leaf'; actionId: string }
  | { kind: 'all'; children: ReqExpr[] }
  | { kind: 'any'; children: ReqExpr[] };

/** Identity of the document produced by an action. Two documents are never merged implicitly. */
export interface DocumentIdentity {
  type: string;
  language?: string | undefined;
  issuer?: string | undefined;
  certified?: boolean | undefined;
  validity?: string | undefined;
  recipient?: string | undefined;
}

export interface Action {
  id: string;
  title: string;
  costMru: number;
  durationDays: number;
  state: ActionState;
  documentIdentity: DocumentIdentity | null;
  completedAt: string | null;
}

export interface Opportunity {
  id: string;
  title: string;
  /** Official deadline, in days from day zero. Negative = already expired. */
  deadlineDay: number;
  weight: number;
  eligibility: Eligibility;
  /** The user explicitly validated that the requirement list is complete (also covers "no requirement"). */
  requirementsConfirmed: boolean;
  sourceUrl: string | null;
}

export interface Requirement {
  id: string;
  opportunityId: string;
  label: string;
  expression: ReqExpr;
  status: VerificationStatus;
}

export interface Dependency {
  actionId: string;
  prerequisiteId: string;
}

export interface Evidence {
  id: string;
  opportunityId: string;
  requirementId: string | null;
  /** null = draft being entered: no source yet. A draft can only be 'unverified'. */
  sourceUrl: string | null;
  locator: string;
  excerpt: string;
  checkedAt: string;
  status: EvidenceStatus;
}

export interface WorkspaceSettings {
  id: string;
  name: string;
  budgetMru: number;
  horizonDays: number;
  policy: Policy;
  revision: number;
  atRiskThresholdDays: number;
}

export interface WorkspaceSnapshot {
  workspace: WorkspaceSettings;
  opportunities: Opportunity[];
  actions: Action[];
  requirements: Requirement[];
  dependencies: Dependency[];
  evidence: Evidence[];
}

export const LIMITS = {
  maxOptionalActions: 12,
  maxActions: 40,
  maxOpportunities: 24,
  maxRequirementsPerOpportunity: 12,
  maxExprDepth: 4,
  maxExprNodes: 32,
  maxMoney: 10_000_000,
  maxDays: 3650,
  maxWeight: 100,
  maxStates: 400_000,
} as const;

export type OpportunityStatus =
  | 'READY'
  | 'FEASIBLE'
  | 'CONDITIONAL'
  | 'INELIGIBLE'
  | 'EXPIRED'
  | 'BLOCKED'
  | 'NOT_SELECTED'
  | 'UNKNOWN';

export interface ValidationIssue {
  path: string;
  code: string;
  message: string;
}
