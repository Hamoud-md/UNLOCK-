import { runBaselines, type BaselineResult } from '../domain/baselines';
import {
  computeDelta,
  computeFrontier,
  computeKeystones,
  computeLadder,
  priceOfInclusion,
  type DeltaResult,
  type FrontierPoint,
  type InclusionPrice,
  type KeystoneInfo,
  type LadderStep,
} from '../domain/counterfactual';
import { exploreSpace, invalidResult, prepareModel, resultFromSpace, type SolveResult, type StateSpace } from '../domain/engine';
import { localActionMetrics, type LocalActionMetrics } from '../domain/graph';
import { fingerprint } from '../domain/hash';
import type { Policy, ValidationIssue, WorkspaceSnapshot } from '../domain/types';
import { validateWorkspace } from '../domain/validate';

export interface Analysis {
  result: SolveResult;
  delta: DeltaResult | null;
  ladderBudget: LadderStep[];
  ladderTime: LadderStep[];
  frontier: FrontierPoint[];
  inclusion: InclusionPrice[];
  keystones: KeystoneInfo[];
  local: LocalActionMetrics[];
  baselines: BaselineResult[];
  inputHash: string;
  resultHash: string;
  computeMs: number;
}

/** Structural part of the snapshot: resources and policy excluded, so the state space can be reused. */
export function structuralKey(s: WorkspaceSnapshot): string {
  const { budgetMru: _b, horizonDays: _h, policy: _p, name: _n, ...rest } = s.workspace;
  void _b; void _h; void _p; void _n;
  return fingerprint({ ...s, workspace: rest, evidence: [] });
}

/** Reproducibility fingerprint input: everything that can change the result. */
export function runInput(s: WorkspaceSnapshot) {
  return { snapshot: { ...s, evidence: [] }, budgetMru: s.workspace.budgetMru, horizonDays: s.workspace.horizonDays, policy: s.workspace.policy };
}

export function resultFingerprint(r: SolveResult): string {
  return fingerprint({
    engineVersion: r.engineVersion,
    status: r.status,
    selectedActionIds: r.selectedActionIds,
    feasibleOpportunityIds: r.feasibleOpportunityIds,
    score: r.score,
    totalCost: r.totalCost,
    totalDuration: r.totalDuration,
    verdicts: r.verdicts.map((v) => [v.opportunityId, v.status, v.completionDay]),
  });
}

const spaceCache = new Map<string, StateSpace>();

export function getSpace(s: WorkspaceSnapshot): StateSpace {
  const key = structuralKey(s);
  let space = spaceCache.get(key);
  if (!space) {
    space = exploreSpace(prepareModel(s));
    if (spaceCache.size > 8) spaceCache.clear();
    spaceCache.set(key, space);
  }
  return space;
}

export function analyze(input: WorkspaceSnapshot): Analysis {
  const t0 = performance.now();
  const v = validateWorkspace(input);
  if (!v.ok) {
    const result = invalidResult(input, v.errors, v.warnings);
    return emptyAnalysis(result, input, performance.now() - t0);
  }
  const s = v.data;
  const { budgetMru: B, horizonDays: H, policy } = s.workspace;
  const space = getSpace(s);
  const result = resultFromSpace(space, B, H, policy, v.warnings);
  const inclusion = result.verdicts
    .filter((x) => x.status === 'NOT_SELECTED' || x.status === 'BLOCKED')
    .map((x) => priceOfInclusion(space, B, H, policy, x.opportunityId));
  return {
    result,
    delta: computeDelta(space, B, H, policy),
    ladderBudget: computeLadder(space, B, H, policy, 'budget'),
    ladderTime: computeLadder(space, B, H, policy, 'time'),
    frontier: computeFrontier(space, policy),
    inclusion,
    keystones: computeKeystones(space, B, H, policy),
    local: localActionMetrics(s),
    baselines: runBaselines(space.model, B, H, policy),
    inputHash: fingerprint(runInput(s)),
    resultHash: resultFingerprint(result),
    computeMs: performance.now() - t0,
  };
}

function emptyAnalysis(result: SolveResult, s: WorkspaceSnapshot, ms: number): Analysis {
  return {
    result,
    delta: null,
    ladderBudget: [],
    ladderTime: [],
    frontier: [],
    inclusion: [],
    keystones: [],
    local: [],
    baselines: [],
    inputHash: fingerprint(s),
    resultHash: resultFingerprint(result),
    computeMs: ms,
  };
}

/** Decision Replay: re-run a stored input with the current engine and compare fingerprints. */
export function replayRun(stored: { inputSnapshot: WorkspaceSnapshot; resultHash: string; engineVersion: string; policy: Policy }) {
  const s = { ...stored.inputSnapshot, workspace: { ...stored.inputSnapshot.workspace, policy: stored.policy } };
  const a = analyze(s);
  return {
    reproduced: a.resultHash === stored.resultHash,
    sameEngine: a.result.engineVersion === stored.engineVersion,
    result: a.result,
    resultHash: a.resultHash,
  };
}

export type { ValidationIssue };
