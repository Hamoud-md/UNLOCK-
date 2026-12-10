import { z } from 'zod';
import { exprDepth, exprLeaves, exprSize } from './expr';
import { findCycle } from './graph';
import { LIMITS, type ReqExpr, type ValidationIssue, type WorkspaceSnapshot } from './types';

const id = z.string().trim().min(1, 'Identifier is required').max(64);
const int = (min: number, max: number) => z.number().int('Must be a whole number').min(min).max(max);
const httpUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => /^https?:\/\/[^\s]+$/i.test(v), 'Must be an http(s) URL');

export const reqExprSchema: z.ZodType<ReqExpr> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('leaf'), actionId: id }).strict(),
    z.object({ kind: z.literal('all'), children: z.array(reqExprSchema).min(1).max(16) }).strict(),
    z.object({ kind: z.literal('any'), children: z.array(reqExprSchema).min(1).max(16) }).strict(),
  ]),
);

const documentIdentitySchema = z
  .object({
    type: z.string().trim().min(1).max(80),
    language: z.string().trim().max(40).optional(),
    issuer: z.string().trim().max(120).optional(),
    certified: z.boolean().optional(),
    validity: z.string().trim().max(80).optional(),
    recipient: z.string().trim().max(120).optional(),
  })
  .strict();

export const actionSchema = z
  .object({
    id,
    title: z.string().trim().min(1, 'Title is required').max(120),
    costMru: int(0, LIMITS.maxMoney),
    durationDays: int(0, LIMITS.maxDays),
    state: z.enum(['available', 'completed', 'unavailable']),
    documentIdentity: documentIdentitySchema.nullable(),
    completedAt: z.string().max(40).nullable(),
  })
  .strict();

export const opportunitySchema = z
  .object({
    id,
    title: z.string().trim().min(1, 'Title is required').max(160),
    deadlineDay: int(-LIMITS.maxDays, LIMITS.maxDays),
    weight: int(1, LIMITS.maxWeight),
    eligibility: z.enum(['eligible', 'ineligible', 'unknown']),
    requirementsConfirmed: z.boolean(),
    sourceUrl: httpUrl.nullable(),
  })
  .strict();

export const requirementSchema = z
  .object({
    id,
    opportunityId: id,
    label: z.string().trim().min(1).max(160),
    expression: reqExprSchema,
    status: z.enum(['confirmed', 'draft']),
  })
  .strict();

export const evidenceSchema = z
  .object({
    id,
    opportunityId: id,
    requirementId: id.nullable(),
    sourceUrl: httpUrl.nullable(),
    locator: z.string().trim().max(160),
    excerpt: z.string().trim().max(500, 'Keep excerpts brief (≤ 500 chars)'),
    checkedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
    status: z.enum(['validated', 'unverified', 'disputed']),
  })
  .strict();

export const snapshotSchema = z
  .object({
    workspace: z
      .object({
        id,
        name: z.string().trim().min(1).max(120),
        budgetMru: int(0, LIMITS.maxMoney),
        horizonDays: int(0, LIMITS.maxDays),
        policy: z.enum(['COUNT', 'VALUE']),
        revision: int(1, Number.MAX_SAFE_INTEGER),
        atRiskThresholdDays: int(0, 365),
      })
      .strict(),
    opportunities: z.array(opportunitySchema).max(LIMITS.maxOpportunities),
    actions: z.array(actionSchema).max(LIMITS.maxActions),
    requirements: z.array(requirementSchema),
    dependencies: z.array(z.object({ actionId: id, prerequisiteId: id }).strict()),
    evidence: z.array(evidenceSchema),
  })
  .strict();

export type ValidationResult =
  | { ok: true; data: WorkspaceSnapshot; warnings: ValidationIssue[] }
  | { ok: false; errors: ValidationIssue[]; warnings: ValidationIssue[] };

function dupes(ids: string[]): string[] {
  const seen = new Set<string>();
  const d = new Set<string>();
  for (const i of ids) (seen.has(i) ? d : seen).add(i);
  return [...d];
}

/**
 * validateWorkspace — structural (zod) + semantic validation. No silent coercion:
 * any invalid field is reported and no data is returned.
 */
export function validateWorkspace(input: unknown): ValidationResult {
  const parsed = snapshotSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      warnings: [],
      errors: parsed.error.issues.map((i) => ({
        path: i.path.map(String).join('.'),
        code: 'INVALID_FIELD',
        message: i.message,
      })),
    };
  }
  const s = parsed.data as WorkspaceSnapshot;
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  for (const [name, list] of [
    ['actions', s.actions],
    ['opportunities', s.opportunities],
    ['requirements', s.requirements],
    ['evidence', s.evidence],
  ] as const) {
    for (const d of dupes(list.map((x) => x.id)))
      errors.push({ path: name, code: 'DUPLICATE_ID', message: `Duplicate identifier "${d}" in ${name}` });
  }

  const actionIds = new Set(s.actions.map((a) => a.id));
  const oppIds = new Set(s.opportunities.map((o) => o.id));
  const reqById = new Map(s.requirements.map((r) => [r.id, r]));

  const optional = s.actions.filter((a) => a.state === 'available').length;
  if (optional > LIMITS.maxOptionalActions)
    errors.push({
      path: 'actions',
      code: 'LIMIT_EXCEEDED',
      message: `The exact solver supports at most ${LIMITS.maxOptionalActions} pending (available) actions; found ${optional}.`,
    });

  const pairs = new Set<string>();
  s.dependencies.forEach((d, i) => {
    const p = `dependencies.${i}`;
    if (d.actionId === d.prerequisiteId)
      errors.push({ path: p, code: 'SELF_DEPENDENCY', message: 'An action cannot depend on itself' });
    if (!actionIds.has(d.actionId) || !actionIds.has(d.prerequisiteId))
      errors.push({ path: p, code: 'UNKNOWN_REFERENCE', message: 'Dependency references an unknown action' });
    const key = `${d.actionId}→${d.prerequisiteId}`;
    if (pairs.has(key)) errors.push({ path: p, code: 'DUPLICATE_DEPENDENCY', message: 'Duplicate dependency' });
    pairs.add(key);
  });
  if (!errors.some((e) => e.path.startsWith('dependencies'))) {
    const cycle = findCycle(
      s.actions.map((a) => a.id),
      s.dependencies,
    );
    if (cycle)
      errors.push({
        path: 'dependencies',
        code: 'CYCLE',
        message: `Dependency cycle: ${cycle.map((c) => s.actions.find((a) => a.id === c)?.title ?? c).join(' → ')}`,
      });
  }

  const reqCount = new Map<string, number>();
  s.requirements.forEach((r, i) => {
    const p = `requirements.${i}`;
    if (!oppIds.has(r.opportunityId))
      errors.push({ path: p, code: 'UNKNOWN_REFERENCE', message: 'Requirement references an unknown opportunity' });
    reqCount.set(r.opportunityId, (reqCount.get(r.opportunityId) ?? 0) + 1);
    if (exprDepth(r.expression) > LIMITS.maxExprDepth)
      errors.push({ path: p, code: 'EXPR_TOO_DEEP', message: `Expression depth exceeds ${LIMITS.maxExprDepth}` });
    if (exprSize(r.expression) > LIMITS.maxExprNodes)
      errors.push({ path: p, code: 'EXPR_TOO_LARGE', message: `Expression exceeds ${LIMITS.maxExprNodes} nodes` });
    for (const leaf of exprLeaves(r.expression))
      if (!actionIds.has(leaf))
        errors.push({ path: p, code: 'UNKNOWN_REFERENCE', message: `Requirement references unknown action "${leaf}"` });
  });
  for (const [oid, n] of reqCount)
    if (n > LIMITS.maxRequirementsPerOpportunity)
      errors.push({ path: 'requirements', code: 'LIMIT_EXCEEDED', message: `Too many requirements for opportunity ${oid}` });

  s.evidence.forEach((e, i) => {
    const p = `evidence.${i}`;
    // A source still being entered is a draft: it may exist, but it can never be validated or disputed.
    if (e.sourceUrl === null && e.status !== 'unverified')
      errors.push({ path: p, code: 'EVIDENCE_INCOMPLETE', message: 'Evidence without a source URL can only be unverified' });
    if (!oppIds.has(e.opportunityId))
      errors.push({ path: p, code: 'UNKNOWN_REFERENCE', message: 'Evidence references an unknown opportunity' });
    if (e.requirementId !== null) {
      const r = reqById.get(e.requirementId);
      if (!r) errors.push({ path: p, code: 'UNKNOWN_REFERENCE', message: 'Evidence references an unknown requirement' });
      else if (r.opportunityId !== e.opportunityId)
        errors.push({ path: p, code: 'CROSS_REFERENCE', message: 'Evidence requirement belongs to another opportunity' });
    }
  });

  s.actions.forEach((a, i) => {
    if (a.state === 'completed' && !a.completedAt)
      warnings.push({ path: `actions.${i}`, code: 'MISSING_COMPLETION_DATE', message: `"${a.title}" is completed without a completion date` });
  });
  // Same document type with different identity: never merged implicitly, but flag it so the user decides.
  const byType = new Map<string, string[]>();
  for (const a of s.actions) {
    const t = a.documentIdentity?.type.trim().toLowerCase();
    if (t) byType.set(t, [...(byType.get(t) ?? []), a.title]);
  }
  for (const [t, titles] of byType)
    if (titles.length > 1)
      warnings.push({
        path: 'actions',
        code: 'DISTINCT_DOCUMENTS_SAME_TYPE',
        message: `${titles.length} actions produce a "${t}" document (${titles.join(', ')}). They are treated as different documents unless you link the same action.`,
      });

  return errors.length ? { ok: false, errors, warnings } : { ok: true, data: s, warnings };
}
