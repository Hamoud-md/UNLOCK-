import type { Evidence, EvidenceStatus, Opportunity } from './types';

/**
 * A new evidence entry starts as a draft: it reuses the opportunity's official URL when there is one,
 * otherwise it has no URL at all (never a placeholder), and it is always 'unverified'.
 */
export function draftEvidence(o: Opportunity, id: string, today: string): Evidence {
  return { id, opportunityId: o.id, requirementId: null, sourceUrl: o.sourceUrl, locator: '', excerpt: '', checkedAt: today, status: 'unverified' };
}

/** Statuses a user may pick: without a source, only 'unverified'. */
export function allowedEvidenceStatuses(e: Pick<Evidence, 'sourceUrl'>): EvidenceStatus[] {
  return e.sourceUrl ? ['unverified', 'validated', 'disputed'] : ['unverified'];
}

/** Applies a source URL edit; clearing the URL turns the entry back into an unverified draft. */
export function withSourceUrl(e: Evidence, raw: string): Evidence {
  const sourceUrl = raw.trim() || null;
  return { ...e, sourceUrl, status: sourceUrl ? e.status : 'unverified' };
}
