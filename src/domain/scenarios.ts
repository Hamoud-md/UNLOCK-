import type { Action, Opportunity, ReqExpr, Requirement, WorkspaceSnapshot } from './types';

/** ALL DATA IN THIS FILE IS FICTITIOUS. Example sources use the reserved example.org domain. */

const leaf = (actionId: string): ReqExpr => ({ kind: 'leaf', actionId });
const all = (...ids: (string | ReqExpr)[]): ReqExpr => ({
  kind: 'all',
  children: ids.map((x) => (typeof x === 'string' ? leaf(x) : x)),
});
const any = (...ids: (string | ReqExpr)[]): ReqExpr => ({
  kind: 'any',
  children: ids.map((x) => (typeof x === 'string' ? leaf(x) : x)),
});

const act = (id: string, title: string, costMru: number, durationDays: number, docType: string | null, state: Action['state'] = 'available'): Action => ({
  id,
  title,
  costMru,
  durationDays,
  state,
  documentIdentity: docType ? { type: docType } : null,
  completedAt: state === 'completed' ? '2026-12-01T00:00:00.000Z' : null,
});

const opp = (id: string, title: string, deadlineDay: number, weight = 1, extra: Partial<Opportunity> = {}): Opportunity => ({
  id,
  title,
  deadlineDay,
  weight,
  eligibility: 'eligible',
  requirementsConfirmed: true,
  sourceUrl: null,
  ...extra,
});

const req = (id: string, opportunityId: string, label: string, expression: ReqExpr, status: Requirement['status'] = 'confirmed'): Requirement => ({
  id,
  opportunityId,
  label,
  expression,
  status,
});

/** Golden scenario (cahier des charges §10). Oracle values are asserted in tests. */
export function goldenScenario(budgetMru = 300, horizonDays = 4): WorkspaceSnapshot {
  return {
    workspace: { id: 'demo-golden', name: 'Golden scenario (fictitious)', budgetMru, horizonDays, policy: 'COUNT', revision: 1, atRiskThresholdDays: 1 },
    actions: [
      act('A', 'Transcript', 200, 2, 'transcript'),
      act('B', 'Language certificate', 100, 1, 'language-certificate'),
      act('C', 'CV', 0, 1, 'cv'),
      act('D', 'Transcript translation', 400, 2, 'translation'),
    ],
    dependencies: [{ actionId: 'D', prerequisiteId: 'A' }],
    opportunities: [
      opp('O1', 'O1 · Exchange semester', 6, 1, { sourceUrl: 'https://example.org/o1' }),
      opp('O2', 'O2 · International scholarship', 6, 1, { sourceUrl: 'https://example.org/o2' }),
      opp('O3', 'O3 · Research internship', 6),
      opp('O4', 'O4 · Hackathon', 6),
      opp('O5', 'O5 · Summer school', 6),
    ],
    requirements: [
      req('R1', 'O1', 'Transcript + language certificate', all('A', 'B')),
      req('R2', 'O2', 'Transcript, language certificate and translation', all('A', 'B', 'D')),
      req('R3', 'O3', 'Transcript + CV', all('A', 'C')),
      req('R4', 'O4', 'CV', all('C')),
      req('R5', 'O5', 'Language certificate + CV', all('B', 'C')),
    ],
    evidence: [
      {
        id: 'E1',
        opportunityId: 'O2',
        requirementId: 'R2',
        sourceUrl: 'https://example.org/o2/call',
        locator: 'Call for applications, §3 "Documents"',
        excerpt: 'Applicants must provide an official transcript, a language certificate and a certified translation. (fictitious)',
        checkedAt: '2026-12-09',
        status: 'validated',
      },
    ],
  };
}

/**
 * Showcase: a richer fictitious student plan with OR alternatives, distinct deadlines,
 * a completed action, an unavailable action, a conditional and an expired opportunity.
 */
export function showcaseScenario(): WorkspaceSnapshot {
  return {
    workspace: { id: 'demo-showcase', name: 'Showcase · 3 weeks to apply (fictitious)', budgetMru: 1500, horizonDays: 21, policy: 'VALUE', revision: 1, atRiskThresholdDays: 1 },
    actions: [
      act('a-id', 'National ID copy', 0, 0, 'identity-copy', 'completed'),
      act('a-cv', 'CV in English', 0, 1, 'cv'),
      act('a-video', 'One-minute pitch video', 0, 1, 'video'),
      act('a-deposit', 'Hackathon travel deposit', 800, 1, null),
      act('a-motiv', 'Motivation letter', 0, 2, 'motivation-letter'),
      act('a-port', 'Project portfolio', 0, 3, 'portfolio'),
      act('a-rec', 'Recommendation letter', 0, 4, 'recommendation'),
      act('a-moi', 'Medium-of-instruction letter', 100, 2, 'language-proof'),
      act('a-tr', 'Certified transcript', 300, 3, 'transcript'),
      act('a-trans', 'Sworn translation of transcript', 600, 2, 'translation'),
      act('a-ielts', 'Academic English test', 3000, 10, 'language-test'),
      act('a-police', 'Police record extract', 200, 5, 'police-record', 'unavailable'),
    ],
    dependencies: [{ actionId: 'a-trans', prerequisiteId: 'a-tr' }],
    opportunities: [
      opp('o-exchange', 'Nordlys Exchange Scholarship', 20, 5, { sourceUrl: 'https://example.org/nordlys' }),
      opp('o-summer', 'Atlas Summer AI School', 8, 3, { sourceUrl: 'https://example.org/atlas' }),
      opp('o-hack', 'Sahel Code Hackathon (travel)', 4, 1),
      opp('o-intern', 'Green Futures Internship', 13, 3),
      opp('o-masters', 'Meridian Masters Fellowship', 25, 4),
      opp('o-lead', 'Regional Leadership Programme', 15, 2, { eligibility: 'unknown' }),
      opp('o-boot', 'Winter Data Bootcamp', -2, 1),
      opp('o-gov', 'Public Sector Internship', 18, 2),
    ],
    requirements: [
      req('r-ex-1', 'o-exchange', 'Transcript with sworn translation', all('a-tr', 'a-trans')),
      req('r-ex-2', 'o-exchange', 'English proof: test OR medium-of-instruction letter', any('a-ielts', 'a-moi')),
      req('r-ex-3', 'o-exchange', 'Motivation + recommendation', all('a-motiv', 'a-rec')),
      req('r-su-1', 'o-summer', 'CV, motivation letter and portfolio', all('a-cv', 'a-motiv', 'a-port')),
      req('r-ha-1', 'o-hack', 'CV, pitch video and travel deposit', all('a-cv', 'a-video', 'a-deposit')),
      req('r-in-1', 'o-intern', 'CV, recommendation and English proof (letter accepted)', all('a-cv', 'a-rec', 'a-moi')),
      req('r-ma-1', 'o-masters', 'Translated transcript', all('a-tr', 'a-trans')),
      req('r-ma-2', 'o-masters', 'English test only (letter NOT accepted)', leaf('a-ielts')),
      req('r-ma-3', 'o-masters', 'Recommendation + motivation', all('a-rec', 'a-motiv')),
      req('r-le-1', 'o-lead', 'CV + motivation letter', all('a-cv', 'a-motiv')),
      req('r-bo-1', 'o-boot', 'CV', leaf('a-cv')),
      req('r-go-1', 'o-gov', 'ID copy + police record + CV', all('a-id', 'a-police', 'a-cv')),
    ],
    evidence: [
      {
        id: 'e-ex-2',
        opportunityId: 'o-exchange',
        requirementId: 'r-ex-2',
        sourceUrl: 'https://example.org/nordlys/faq',
        locator: 'FAQ, question 7',
        excerpt: 'A letter from your university confirming English as the medium of instruction is accepted instead of a test. (fictitious)',
        checkedAt: '2026-12-08',
        status: 'validated',
      },
      {
        id: 'e-ma-2',
        opportunityId: 'o-masters',
        requirementId: 'r-ma-2',
        sourceUrl: 'https://example.org/meridian/eligibility',
        locator: 'Eligibility, p. 2',
        excerpt: 'Only standardized English tests are accepted. (fictitious)',
        checkedAt: '2026-12-08',
        status: 'validated',
      },
      {
        id: 'e-le-1',
        opportunityId: 'o-lead',
        requirementId: 'r-le-1',
        sourceUrl: 'https://example.org/leadership',
        locator: 'Call text, "Who can apply"',
        excerpt: 'Open to residents of participating countries — list not yet published. (fictitious)',
        checkedAt: '2026-12-09',
        status: 'unverified',
      },
    ],
  };
}

export const DEMO_SCENARIOS = [
  { id: 'golden', label: 'Golden scenario — 4 actions, 5 opportunities', build: () => goldenScenario() },
  { id: 'showcase', label: 'Showcase — 3 weeks, deadlines & alternatives', build: () => showcaseScenario() },
] as const;
