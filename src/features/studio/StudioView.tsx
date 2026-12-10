import { ChevronDown, ChevronRight, ExternalLink, FileSearch, Plus, ShieldCheck, ShieldQuestion, ShieldX, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNames } from '../../app/names';
import { useWorkspace } from '../../app/workspace';
import { allowedEvidenceStatuses, draftEvidence, withSourceUrl } from '../../domain/evidence';
import { describeExpr, exprLeaves } from '../../domain/expr';
import { findCycle } from '../../domain/graph';
import { LIMITS, type Action, type Evidence, type EvidenceStatus, type Opportunity, type ReqExpr, type Requirement } from '../../domain/types';
import { ConfirmButton, Empty, GenomeRing, Notice, SectionTitle, StatusBadge, cx } from '../../components/ui';
import { genomeSegments } from '../universe/genome';
import { IntField, SelectField, TextField, optionalUrl, required } from './fields';

const uid = () => crypto.randomUUID();

export function StudioView() {
  const ws = useWorkspace();
  const s = ws.snapshot!;
  const pending = s.actions.filter((a) => a.state === 'available').length;

  const addOpp = () =>
    ws.update(
      (x) => ({
        ...x,
        opportunities: [...x.opportunities, { id: uid(), title: 'New opportunity', deadlineDay: 30, weight: 1, eligibility: 'unknown', requirementsConfirmed: false, sourceUrl: null }],
      }),
      'Add opportunity',
    );
  const addAction = () =>
    ws.update(
      (x) => ({ ...x, actions: [...x.actions, { id: uid(), title: 'New action', costMru: 0, durationDays: 1, state: 'available', documentIdentity: null, completedAt: null }] }),
      'Add action',
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Opportunity Studio</p>
          <h1 className="text-2xl font-semibold">Model your opportunities</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            An opportunity counts only once its eligibility, its requirement list and each requirement are confirmed. Link the <em>same</em> action wherever the same document is reused — different documents are never merged.
          </p>
        </div>
        <WorkspaceName />
      </div>
      {pending > LIMITS.maxOptionalActions && (
        <Notice tone="error">
          {pending} pending actions — the exact solver supports at most {LIMITS.maxOptionalActions}. Mark completed or unavailable ones, or split the workspace.
        </Notice>
      )}
      <div className="grid gap-4 xl:grid-cols-[1.25fr_1fr]">
        <section>
          <SectionTitle eyebrow={`${s.opportunities.length} / ${LIMITS.maxOpportunities}`} title="Opportunities">
            <button className="btn-primary btn-sm" onClick={addOpp} disabled={s.opportunities.length >= LIMITS.maxOpportunities}>
              <Plus size={14} aria-hidden="true" /> Add opportunity
            </button>
          </SectionTitle>
          {s.opportunities.length === 0 ? (
            <Empty icon={<Plus size={22} />} title="No opportunity yet">
              Add a scholarship, internship, school or hackathon, then list what it requires.
            </Empty>
          ) : (
            <ul className="space-y-2.5">
              {s.opportunities.map((o) => (
                <OppCard key={o.id} o={o} />
              ))}
            </ul>
          )}
        </section>
        <section>
          <SectionTitle eyebrow={`${pending} pending / ${LIMITS.maxOptionalActions} max`} title="Actions (démarches)">
            <button className="btn-primary btn-sm" onClick={addAction} disabled={s.actions.length >= LIMITS.maxActions}>
              <Plus size={14} aria-hidden="true" /> Add action
            </button>
          </SectionTitle>
          {s.actions.length === 0 ? (
            <Empty icon={<Plus size={22} />} title="No action yet">
              Actions are the steps you take: get a transcript, take a test, write a letter. One action can serve many opportunities.
            </Empty>
          ) : (
            <ul className="space-y-2.5">
              {s.actions.map((a) => (
                <ActionCard key={a.id} a={a} />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function WorkspaceName() {
  const ws = useWorkspace();
  return (
    <TextField
      className="w-full sm:w-72"
      label="Workspace name"
      value={ws.snapshot!.workspace.name}
      validate={required(120)}
      onCommit={(v) => ws.update((x) => ({ ...x, workspace: { ...x.workspace, name: v } }), 'Rename')}
    />
  );
}

/* ----------------------------------------------------------- opportunity -- */

function OppCard({ o }: { o: Opportunity }) {
  const ws = useWorkspace();
  const s = ws.snapshot!;
  const v = ws.analysis?.result.verdicts.find((x) => x.opportunityId === o.id);
  const [open, setOpen] = useState(false);
  const setO = (patch: Partial<Opportunity>, label = 'Edit opportunity') =>
    ws.update((x) => ({ ...x, opportunities: x.opportunities.map((y) => (y.id === o.id ? { ...y, ...patch } : y)) }), label);
  const reqs = s.requirements.filter((r) => r.opportunityId === o.id);
  const ev = s.evidence.filter((e) => e.opportunityId === o.id);
  const segs = genomeSegments(s, o.id, ws.analysis?.result.selectedActionIds ?? []);

  return (
    <li className="card overflow-hidden">
      <button className="flex w-full items-center gap-3 px-4 py-3 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? <ChevronDown size={16} className="shrink-0 text-muted" aria-hidden="true" /> : <ChevronRight size={16} className="shrink-0 text-muted" aria-hidden="true" />}
        <GenomeRing segments={segs} size={38} label={`${reqs.length} requirements`} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{o.title}</span>
          <span className="num text-xs text-muted">
            deadline d{o.deadlineDay} · weight {o.weight} · {reqs.length} req · {ev.length} source{ev.length === 1 ? '' : 's'}
          </span>
        </span>
        {v && <StatusBadge status={v.status} atRisk={v.atRisk} compact />}
      </button>
      {open && (
        <div className="space-y-4 border-t border-line px-4 py-4 animate-fade">
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField className="sm:col-span-2" label="Title" value={o.title} validate={required(160)} onCommit={(t) => setO({ title: t })} />
            <IntField label="Deadline" unit="days from day zero" value={o.deadlineDay} min={-LIMITS.maxDays} max={LIMITS.maxDays} onCommit={(n) => setO({ deadlineDay: n })} />
            <IntField label="Weight" unit="1–100, used by Highest value" value={o.weight} min={1} max={LIMITS.maxWeight} onCommit={(n) => setO({ weight: n })} />
            <TextField className="sm:col-span-2" label="Official source URL" value={o.sourceUrl ?? ''} validate={optionalUrl} onCommit={(u) => setO({ sourceUrl: u.trim() || null })} placeholder="https://…" />
          </div>
          <div className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-2">
            <SelectField
              label="Eligibility (your own confirmation)"
              value={o.eligibility}
              onChange={(e) => setO({ eligibility: e }, 'Eligibility')}
              options={[
                { value: 'unknown', label: 'Unknown — not confirmed' },
                { value: 'eligible', label: 'Eligible — confirmed' },
                { value: 'ineligible', label: 'Ineligible' },
              ]}
            />
            <label className="flex items-start gap-2 self-end pb-2 text-sm">
              <input type="checkbox" checked={o.requirementsConfirmed} onChange={(e) => setO({ requirementsConfirmed: e.target.checked }, 'Confirm requirement list')} className="mt-0.5" />
              <span>
                The requirement list is complete
                <span className="block text-xs text-muted">{reqs.length === 0 ? 'Checking this with no requirement means “nothing is required”.' : 'Confirm separately from eligibility.'}</span>
              </span>
            </label>
          </div>
          <Requirements o={o} reqs={reqs} />
          <EvidenceXRay o={o} reqs={reqs} />
          <div className="flex justify-end">
            <ConfirmButton
              label="Delete opportunity"
              confirmLabel="Delete it and its requirements"
              onConfirm={() =>
                ws.update(
                  (x) => ({
                    ...x,
                    opportunities: x.opportunities.filter((y) => y.id !== o.id),
                    requirements: x.requirements.filter((r) => r.opportunityId !== o.id),
                    evidence: x.evidence.filter((e) => e.opportunityId !== o.id),
                  }),
                  'Delete opportunity',
                )
              }
            >
              <Trash2 size={13} aria-hidden="true" /> Delete opportunity
            </ConfirmButton>
          </div>
        </div>
      )}
    </li>
  );
}

function isFlat(e: ReqExpr): e is { kind: 'all' | 'any'; children: { kind: 'leaf'; actionId: string }[] } {
  return e.kind !== 'leaf' && e.children.every((c) => c.kind === 'leaf');
}

function Requirements({ o, reqs }: { o: Opportunity; reqs: Requirement[] }) {
  const ws = useWorkspace();
  const s = ws.snapshot!;
  const names = useNames(s);
  const setR = (id: string, patch: Partial<Requirement>, label = 'Edit requirement') =>
    ws.update((x) => ({ ...x, requirements: x.requirements.map((r) => (r.id === id ? { ...r, ...patch } : r)) }), label);
  const add = () => {
    const first = s.actions[0];
    if (!first) return;
    ws.update(
      (x) => ({
        ...x,
        requirements: [...x.requirements, { id: uid(), opportunityId: o.id, label: 'New requirement', status: 'draft', expression: { kind: 'all', children: [{ kind: 'leaf', actionId: first.id }] } }],
      }),
      'Add requirement',
    );
  };
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-medium">Requirements</p>
        <button className="btn-ghost btn-sm" onClick={add} disabled={!s.actions.length || reqs.length >= LIMITS.maxRequirementsPerOpportunity} title={!s.actions.length ? 'Add an action first' : undefined}>
          <Plus size={13} aria-hidden="true" /> Requirement
        </button>
      </div>
      {reqs.length === 0 && <p className="text-xs text-muted">No requirement listed.</p>}
      <ul className="space-y-2">
        {reqs.map((r) => {
          const flat = isFlat(r.expression);
          const chosen = new Set(exprLeaves(r.expression));
          const toggle = (actionId: string) => {
            if (!flat) return;
            const next = new Set(chosen);
            if (next.has(actionId)) next.delete(actionId);
            else next.add(actionId);
            if (next.size === 0) return; // an all/any needs at least one child
            setR(r.id, { expression: { kind: r.expression.kind as 'all' | 'any', children: [...next].map((id) => ({ kind: 'leaf' as const, actionId: id })) } });
          };
          return (
            <li key={r.id} className={cx('rounded-xl border p-3', r.status === 'confirmed' ? 'border-line' : 'border-cond/40 border-dashed')}>
              <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                <TextField label="Label" value={r.label} validate={required(160)} onCommit={(t) => setR(r.id, { label: t })} />
                <div className="flex items-end gap-2">
                  {flat && (
                    <SelectField
                      label="Rule"
                      value={r.expression.kind as 'all' | 'any'}
                      onChange={(k) => setR(r.id, { expression: { kind: k, children: (r.expression as { children: ReqExpr[] }).children } }, 'Change rule')}
                      options={[
                        { value: 'all', label: 'All of (AND)' },
                        { value: 'any', label: 'Any of (OR)' },
                      ]}
                    />
                  )}
                  <ConfirmButton label="Remove requirement" confirmLabel="Remove" onConfirm={() => ws.update((x) => ({ ...x, requirements: x.requirements.filter((y) => y.id !== r.id), evidence: x.evidence.map((e) => (e.requirementId === r.id ? { ...e, requirementId: null } : e)) }), 'Remove requirement')}>
                    <Trash2 size={13} aria-hidden="true" />
                  </ConfirmButton>
                </div>
              </div>
              {flat ? (
                <fieldset className="mt-2">
                  <legend className="label">{r.expression.kind === 'any' ? 'Accepted alternatives (any one is enough)' : 'Needed actions (all of them)'}</legend>
                  <div className="flex flex-wrap gap-1.5">
                    {s.actions.map((a) => (
                      <label key={a.id} className={cx('chip cursor-pointer py-1', chosen.has(a.id) ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-muted')}>
                        <input type="checkbox" className="sr-only" checked={chosen.has(a.id)} onChange={() => toggle(a.id)} />
                        {chosen.has(a.id) ? '✓ ' : ''}
                        {a.title}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <p className="mt-2 text-xs text-muted">Nested rule (read-only here): {describeExpr(r.expression, names.action)}</p>
              )}
              <label className="mt-2 flex items-center gap-2 text-xs">
                <input type="checkbox" checked={r.status === 'confirmed'} onChange={(e) => setR(r.id, { status: e.target.checked ? 'confirmed' : 'draft' }, e.target.checked ? 'Confirm requirement' : 'Unconfirm requirement')} />
                {r.expression.kind === 'any' ? 'I confirmed from an official source that these alternatives are accepted' : 'I confirmed this requirement from an official source'}
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* --------------------------------------------------------- evidence x-ray -- */

const EV_META: Record<EvidenceStatus, { label: string; icon: typeof ShieldCheck; tone: string }> = {
  validated: { label: 'Validated by you', icon: ShieldCheck, tone: 'text-proof border-proof/50' },
  unverified: { label: 'Unverified', icon: ShieldQuestion, tone: 'text-muted border-line' },
  disputed: { label: 'Disputed', icon: ShieldX, tone: 'text-block border-block/50' },
};

const STATUS_OPTION: Record<EvidenceStatus, string> = { unverified: 'Unverified', validated: 'Validated by me', disputed: 'Disputed / contradicts' };

function EvidenceXRay({ o, reqs }: { o: Opportunity; reqs: Requirement[] }) {
  const ws = useWorkspace();
  const s = ws.snapshot!;
  const list = s.evidence.filter((e) => e.opportunityId === o.id);
  const [editing, setEditing] = useState<string | null>(null);
  const setE = (id: string, patch: Partial<Evidence>) => ws.update((x) => ({ ...x, evidence: x.evidence.map((e) => (e.id === id ? { ...e, ...patch } : e)) }), 'Edit evidence');
  const add = () => {
    const id = uid();
    ws.update(
      (x) => ({
        ...x,
        evidence: [...x.evidence, draftEvidence(o, id, new Date().toISOString().slice(0, 10))],
      }),
      'Add evidence',
    );
    setEditing(id);
  };
  return (
    <div className="rounded-xl border border-proof/30 bg-proof/[0.03] p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <FileSearch size={15} className="text-proof" aria-hidden="true" /> Evidence X-Ray
        </p>
        <button className="btn-ghost btn-sm" onClick={add}>
          <Plus size={13} aria-hidden="true" /> Source
        </button>
      </div>
      {list.length === 0 && <p className="text-xs text-muted">No source recorded. Add where each requirement comes from: link, page/section, a brief excerpt, and when you checked it.</p>}
      <ul className="space-y-2">
        {list.map((e) => {
          const m = EV_META[e.status];
          const req = reqs.find((r) => r.id === e.requirementId);
          return (
            <li key={e.id} className="rounded-lg border border-line bg-bg/40 p-3 text-sm animate-fade">
              {editing === e.id ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <TextField
                    className="sm:col-span-2"
                    label="Source URL"
                    value={e.sourceUrl ?? ''}
                    placeholder="https://…"
                    validate={optionalUrl}
                    onCommit={(v) => ws.update((x) => ({ ...x, evidence: x.evidence.map((y) => (y.id === e.id ? withSourceUrl(y, v) : y)) }), 'Edit evidence')}
                  />
                  <TextField label="Page / section" value={e.locator} validate={(v) => (v.length > 160 ? 'Too long' : null)} onCommit={(v) => setE(e.id, { locator: v })} />
                  <TextField label="Checked on (YYYY-MM-DD)" value={e.checkedAt} validate={(v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? null : 'Use YYYY-MM-DD')} onCommit={(v) => setE(e.id, { checkedAt: v })} />
                  <TextField className="sm:col-span-2" multiline label="Brief excerpt (≤ 500 chars)" value={e.excerpt} validate={(v) => (v.length > 500 ? 'Keep it brief (≤ 500)' : null)} onCommit={(v) => setE(e.id, { excerpt: v })} />
                  <SelectField
                    label="Supports requirement"
                    value={e.requirementId ?? ''}
                    onChange={(v) => setE(e.id, { requirementId: v || null })}
                    options={[{ value: '', label: '— whole opportunity —' }, ...reqs.map((r) => ({ value: r.id, label: r.label }))]}
                  />
                  <SelectField<EvidenceStatus>
                    label="Validation status"
                    value={e.status}
                    onChange={(v) => setE(e.id, { status: v })}
                    options={allowedEvidenceStatuses(e).map((v) => ({ value: v, label: STATUS_OPTION[v] }))}
                  />
                  {!e.sourceUrl && <p className="text-xs text-muted sm:col-span-2">Draft: add the source URL before marking this evidence validated or disputed.</p>}
                  <div className="flex justify-between gap-2 sm:col-span-2">
                    <ConfirmButton label="Delete source" onConfirm={() => ws.update((x) => ({ ...x, evidence: x.evidence.filter((y) => y.id !== e.id) }), 'Delete evidence')}>
                      <Trash2 size={13} aria-hidden="true" />
                    </ConfirmButton>
                    <button className="btn-ghost btn-sm" onClick={() => setEditing(null)}>
                      Done
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {e.sourceUrl ? (
                      <a className="link inline-flex max-w-full items-center gap-1 truncate text-xs" href={e.sourceUrl} target="_blank" rel="noopener noreferrer">
                        <ExternalLink size={12} aria-hidden="true" /> {e.sourceUrl.replace(/^https?:\/\//, '')}
                      </a>
                    ) : (
                      <span className="text-xs text-cond">Draft — no source URL yet</span>
                    )}
                    <span className={cx('chip', m.tone)}>
                      <m.icon size={11} aria-hidden="true" /> {m.label}
                    </span>
                  </div>
                  {e.excerpt && <blockquote className="mt-2 border-l-2 border-proof/50 pl-2.5 text-xs italic text-ink/90">“{e.excerpt}”</blockquote>}
                  <p className="num mt-2 text-[11px] text-muted">
                    {e.locator || 'no locator'} · checked {e.checkedAt} · {req ? `supports “${req.label}”` : 'whole opportunity'}
                    {req && req.status !== 'confirmed' && <span className="text-cond"> · requirement still draft</span>}
                  </p>
                  <button className="btn-ghost btn-sm mt-2" onClick={() => setEditing(e.id)}>
                    Edit
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[11px] text-muted">A source you found does not confirm a requirement by itself — you confirm the requirement separately.</p>
    </div>
  );
}

/* ---------------------------------------------------------------- action -- */

function ActionCard({ a }: { a: Action }) {
  const ws = useWorkspace();
  const s = ws.snapshot!;
  const names = useNames(s);
  const [open, setOpen] = useState(false);
  const [depErr, setDepErr] = useState<string | null>(null);
  const [delErr, setDelErr] = useState<string | null>(null);
  const setA = (patch: Partial<Action>, label = 'Edit action') => ws.update((x) => ({ ...x, actions: x.actions.map((y) => (y.id === a.id ? { ...y, ...patch } : y)) }), label);
  const prereqs = new Set(s.dependencies.filter((d) => d.actionId === a.id).map((d) => d.prerequisiteId));
  const usedBy = s.requirements.filter((r) => exprLeaves(r.expression).includes(a.id));
  const doc = a.documentIdentity;
  const setDoc = (patch: Partial<NonNullable<Action['documentIdentity']>>) => {
    const next = { type: doc?.type ?? '', ...doc, ...patch };
    setA({ documentIdentity: next.type.trim() ? next : null }, 'Document identity');
  };

  const togglePrereq = (pid: string) => {
    const deps = prereqs.has(pid) ? s.dependencies.filter((d) => !(d.actionId === a.id && d.prerequisiteId === pid)) : [...s.dependencies, { actionId: a.id, prerequisiteId: pid }];
    const cyc = findCycle(s.actions.map((x) => x.id), deps);
    if (cyc) return setDepErr(`Refused: would create a cycle (${cyc.map(names.action).join(' → ')}).`);
    setDepErr(null);
    ws.update((x) => ({ ...x, dependencies: deps }), 'Prerequisite');
  };

  return (
    <li className="card overflow-hidden">
      <button className="flex w-full items-center gap-3 px-4 py-3 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? <ChevronDown size={16} className="text-muted" aria-hidden="true" /> : <ChevronRight size={16} className="text-muted" aria-hidden="true" />}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{a.title}</span>
          <span className="num text-xs text-muted">
            {a.costMru.toLocaleString('en-US')} MRU · {a.durationDays}d · used by {new Set(usedBy.map((r) => r.opportunityId)).size}
            {prereqs.size ? ` · after ${[...prereqs].map(names.action).join(', ')}` : ''}
          </span>
        </span>
        <span className={cx('chip', a.state === 'completed' ? 'border-accent/50 text-accent' : a.state === 'unavailable' ? 'border-block/50 text-block' : 'border-line text-muted')}>{a.state}</span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-line px-4 py-4 animate-fade">
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField className="sm:col-span-2" label="Title" value={a.title} validate={required(120)} onCommit={(t) => setA({ title: t })} />
            <IntField label="Cost estimate" unit="MRU" value={a.costMru} min={0} max={LIMITS.maxMoney} onCommit={(n) => setA({ costMru: n })} />
            <IntField label="Duration estimate" unit="days" value={a.durationDays} min={0} max={LIMITS.maxDays} onCommit={(n) => setA({ durationDays: n })} />
            <SelectField
              className="sm:col-span-2"
              label="State"
              value={a.state}
              onChange={(v) => setA({ state: v, completedAt: v === 'completed' ? (a.completedAt ?? new Date().toISOString()) : null }, `Mark ${v}`)}
              options={[
                { value: 'available', label: 'Available — to do' },
                { value: 'completed', label: 'Completed and valid' },
                { value: 'unavailable', label: 'Unavailable — cannot be done' },
              ]}
            />
          </div>
          <fieldset className="rounded-xl border border-line p-3">
            <legend className="px-1 text-xs font-medium text-muted">Document identity (never merged implicitly)</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              <TextField label="Type" value={doc?.type ?? ''} onCommit={(v) => setDoc({ type: v })} validate={(v) => (v.length > 80 ? 'Too long' : null)} placeholder="e.g. transcript" />
              <TextField label="Language" value={doc?.language ?? ''} onCommit={(v) => setDoc({ language: v || undefined })} validate={(v) => (v.length > 40 ? 'Too long' : null)} />
              <TextField label="Issuer" value={doc?.issuer ?? ''} onCommit={(v) => setDoc({ issuer: v || undefined })} validate={(v) => (v.length > 120 ? 'Too long' : null)} />
              <TextField label="Validity" value={doc?.validity ?? ''} onCommit={(v) => setDoc({ validity: v || undefined })} validate={(v) => (v.length > 80 ? 'Too long' : null)} placeholder="e.g. 2 years" />
              <TextField label="Recipient" value={doc?.recipient ?? ''} onCommit={(v) => setDoc({ recipient: v || undefined })} validate={(v) => (v.length > 120 ? 'Too long' : null)} />
              <label className="flex items-center gap-2 self-end pb-2 text-sm">
                <input type="checkbox" checked={!!doc?.certified} disabled={!doc?.type} onChange={(e) => setDoc({ certified: e.target.checked })} /> Certified
              </label>
            </div>
          </fieldset>
          <fieldset>
            <legend className="label">Must be done after</legend>
            <div className="flex flex-wrap gap-1.5">
              {s.actions
                .filter((x) => x.id !== a.id)
                .map((x) => (
                  <label key={x.id} className={cx('chip cursor-pointer py-1', prereqs.has(x.id) ? 'border-proof/60 bg-proof/10 text-ink' : 'border-line text-muted')}>
                    <input type="checkbox" className="sr-only" checked={prereqs.has(x.id)} onChange={() => togglePrereq(x.id)} />
                    {prereqs.has(x.id) ? '✓ ' : ''}
                    {x.title}
                  </label>
                ))}
            </div>
            {depErr && (
              <p className="mt-1 text-xs text-block" role="alert">
                {depErr}
              </p>
            )}
          </fieldset>
          {delErr && <Notice tone="warn">{delErr}</Notice>}
          <div className="flex justify-end">
            <ConfirmButton
              label="Delete action"
              onConfirm={() => {
                if (usedBy.length) return setDelErr(`Used by requirement(s): ${usedBy.map((r) => r.label).join(', ')}. Remove it there first.`);
                ws.update((x) => ({ ...x, actions: x.actions.filter((y) => y.id !== a.id), dependencies: x.dependencies.filter((d) => d.actionId !== a.id && d.prerequisiteId !== a.id) }), 'Delete action');
              }}
            >
              <Trash2 size={13} aria-hidden="true" /> Delete action
            </ConfirmButton>
          </div>
        </div>
      )}
    </li>
  );
}
