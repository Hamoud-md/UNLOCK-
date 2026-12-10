import { Ban, Check, CircleCheck, Crown, History, LifeBuoy, Play, Save, ShieldCheck, TriangleAlert, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useNames } from '../../app/names';
import { useWorkspace } from '../../app/workspace';
import type { RunRecord } from '../../application/ports';
import { days, money } from '../../components/status';
import { Empty, Notice, SectionTitle, StatusBadge, cx } from '../../components/ui';

export function PlanView() {
  const ws = useWorkspace();
  const s = ws.snapshot!;
  const a = ws.analysis;
  const names = useNames(s);
  if (!a) return null;
  const r = a.result;
  if (r.status === 'invalid')
    return (
      <Notice tone="error">
        Fix the workspace in <a className="link" href="#/app/studio">Studio</a> first: {r.errors[0]?.message}
      </Notice>
    );

  /** Completing an action moves day zero forward: spent money and elapsed days are never counted twice. */
  const markDone = (id: string) => {
    const act = s.actions.find((x) => x.id === id)!;
    ws.update(
      (x) => ({
        ...x,
        workspace: { ...x.workspace, budgetMru: Math.max(0, x.workspace.budgetMru - act.costMru), horizonDays: Math.max(0, x.workspace.horizonDays - act.durationDays) },
        opportunities: x.opportunities.map((o) => ({ ...o, deadlineDay: o.deadlineDay - act.durationDays })),
        actions: x.actions.map((y) => (y.id === id ? { ...y, state: 'completed', completedAt: new Date().toISOString() } : y)),
      }),
      `Done: ${act.title}`,
    );
  };
  const markUnavailable = (id: string) =>
    ws.update((x) => ({ ...x, actions: x.actions.map((y) => (y.id === id ? { ...y, state: 'unavailable', completedAt: null } : y)) }), `Rescue: ${names.action(id)} unavailable`);

  const unlocksAt = (day: number) => r.verdicts.filter((v) => v.status === 'FEASIBLE' && v.completionDay === day).map((v) => v.opportunityId);
  const excluded = r.verdicts.filter((v) => v.status !== 'FEASIBLE' && v.status !== 'READY');

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
      <div className="min-w-0 space-y-4">
        <RescueBanner />
        <section className="card card-pad">
          <SectionTitle eyebrow="Action Workspace" title="Your ordered plan">
            <span className="num text-xs text-muted">
              {money(r.totalCost)} · {days(r.totalDuration)} · score {r.score}/{r.maxScore}
            </span>
          </SectionTitle>
          {r.orderedSchedule.length === 0 ? (
            <Empty icon={<CircleCheck size={22} />} title={r.score > 0 ? 'Nothing left to do' : 'No plan improves your score'}>
              {r.score > 0 ? 'Every unlocked opportunity is already ready.' : 'Try more resources in the Lab, or confirm requirements in Studio.'}
            </Empty>
          ) : (
            <>
              <Timeline />
              <ol className="mt-4 space-y-2">
                {r.orderedSchedule.map((st, i) => {
                  const act = s.actions.find((x) => x.id === st.actionId)!;
                  const unl = unlocksAt(st.endDay);
                  return (
                    <li key={st.actionId} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-bg/40 px-3 py-2.5">
                      <span className="num flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-sm font-semibold text-bg">{i + 1}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{act.title}</p>
                        <p className="num text-xs text-muted">
                          day {st.startDay} → {st.endDay} · {money(st.costMru)}
                          {unl.length > 0 && <span className="font-sans text-accent"> · unlocks {names.list(unl, 'opp')}</span>}
                        </p>
                      </div>
                      <div className="flex gap-1.5">
                        <button className="btn-ghost btn-sm" onClick={() => markDone(st.actionId)} disabled={i !== 0} title={i !== 0 ? 'Complete the earlier steps first' : 'Mark done: deducts its cost and days from your remaining resources'}>
                          <Check size={13} aria-hidden="true" /> Done
                        </button>
                        <button className="btn-ghost btn-sm" onClick={() => markUnavailable(st.actionId)} title="Adaptive Rescue: recompute without this action">
                          <Ban size={13} aria-hidden="true" /> Can’t do it
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ol>
              <p className="mt-3 text-[11px] text-muted">
                “Done” moves day zero forward: its cost leaves your budget, its days leave your horizon and every deadline, so nothing is counted twice. Completed actions stay acquired.
              </p>
            </>
          )}
        </section>

        <section className="card card-pad">
          <SectionTitle eyebrow="Why not?" title="Excluded opportunities and their reasons" />
          {excluded.length === 0 ? (
            <p className="text-sm text-muted">Every opportunity is unlocked or ready.</p>
          ) : (
            <ul className="divide-y divide-line">
              {excluded.map((v) => (
                <li key={v.opportunityId} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{names.opp(v.opportunityId)}</p>
                    <ul className="mt-0.5 text-xs text-muted">
                      {v.reasons.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  </div>
                  <StatusBadge status={v.status} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <aside className="space-y-4">
        <Fragility />
        <RunsPanel />
      </aside>
    </div>
  );
}

function Timeline() {
  const ws = useWorkspace();
  const s = ws.snapshot!;
  const r = ws.analysis!.result;
  const names = useNames(s);
  const marks = r.verdicts.filter((v) => v.status === 'FEASIBLE');
  const end = Math.max(1, r.horizonDays, r.totalDuration, ...marks.map((v) => s.opportunities.find((o) => o.id === v.opportunityId)!.deadlineDay));
  const pct = (d: number) => `${(Math.min(d, end) / end) * 100}%`;
  return (
    <div className="relative mt-2" role="img" aria-label={`Timeline of ${r.orderedSchedule.length} steps over ${end} days`}>
      <div className="relative h-auto space-y-1 rounded-xl border border-line bg-bg/40 p-2 pt-6">
        <div className="pointer-events-none absolute inset-x-2 top-1 flex justify-between text-[10px] text-muted">
          <span className="num">d0</span>
          <span className="num">d{end}</span>
        </div>
        {r.orderedSchedule.map((st) => (
          <div key={st.actionId} className="relative h-5">
            <div
              className="absolute top-0 flex h-5 items-center overflow-hidden rounded-md bg-accent/85 px-1.5 text-[10px] font-medium whitespace-nowrap text-bg"
              style={{ left: pct(st.startDay), width: `max(${pct(st.endDay - st.startDay)}, 6px)` }}
              title={`${names.action(st.actionId)}: day ${st.startDay}–${st.endDay}`}
            >
              {names.action(st.actionId)}
            </div>
          </div>
        ))}
        <div className="pointer-events-none absolute inset-y-0" style={{ left: `calc(0.5rem + (100% - 1rem) * ${Math.min(r.horizonDays, end) / end})` }}>
          <div className="h-full border-l border-dashed border-ink/60" />
        </div>
        {marks.map((v) => {
          const o = s.opportunities.find((x) => x.id === v.opportunityId)!;
          return (
            <div key={o.id} className="pointer-events-none absolute inset-y-0" style={{ left: `calc(0.5rem + (100% - 1rem) * ${Math.min(o.deadlineDay, end) / end})` }} title={`${o.title} deadline`}>
              <div className={cx('h-full border-l', v.atRisk ? 'border-cond' : 'border-proof/60')} />
            </div>
          );
        })}
      </div>
      <p className="mt-1.5 text-[11px] text-muted">
        Dashed white = your horizon. Blue lines = deadlines of unlocked opportunities{marks.some((m) => m.atRisk) ? '; amber = at risk' : ''}.
      </p>
    </div>
  );
}

function RescueBanner() {
  const ws = useWorkspace();
  const names = useNames(ws.snapshot);
  const cur = ws.analysis?.result;
  const prev = ws.previous?.result;
  if (!cur || !prev || prev.status === 'invalid' || !ws.lastChange || !/^(Rescue|Done)/.test(ws.lastChange)) return null;
  const before = new Set(prev.feasibleOpportunityIds);
  const after = new Set(cur.feasibleOpportunityIds);
  const lost = [...before].filter((x) => !after.has(x));
  const gained = [...after].filter((x) => !before.has(x));
  const kept = [...after].filter((x) => before.has(x));
  return (
    <Notice
      tone={lost.length ? 'warn' : 'ok'}
      action={
        <button className="btn-ghost btn-sm" onClick={ws.undo}>
          <Undo2 size={13} aria-hidden="true" /> Undo
        </button>
      }
    >
      <p className="flex items-center gap-1.5 font-medium">
        <LifeBuoy size={15} aria-hidden="true" /> {ws.lastChange} — plan recomputed
      </p>
      <p className="mt-1 text-sm">
        Score {prev.score} → <span className="num">{cur.score}</span>.{' '}
        {kept.length > 0 && <>Kept: {names.list(kept, 'opp')}. </>}
        {lost.length > 0 && <span className="text-block">Lost: {names.list(lost, 'opp')}. </span>}
        {gained.length > 0 && <span className="text-accent">Gained: {names.list(gained, 'opp')}. </span>}
      </p>
      <p className="mt-0.5 text-xs text-muted">New order: {names.list(cur.selectedActionIds, 'action') || 'nothing to do'}</p>
    </Notice>
  );
}

function Fragility() {
  const ws = useWorkspace();
  const a = ws.analysis!;
  const names = useNames(ws.snapshot);
  const top = a.keystones.filter((k) => k.inCurrentPlan);
  return (
    <section className="card card-pad">
      <SectionTitle eyebrow="Adaptive Rescue preview" title="Plan fragility">
        <Crown size={16} className="text-cond" aria-hidden="true" />
      </SectionTitle>
      {top.length === 0 ? (
        <p className="text-sm text-muted">No pending action in the plan.</p>
      ) : (
        <ul className="space-y-2">
          {top.map((k) => (
            <li key={k.actionId} className="rounded-lg border border-line px-3 py-2 text-sm">
              <div className="flex justify-between gap-2">
                <span className="truncate">{names.action(k.actionId)}</span>
                <span className={cx('num shrink-0', k.scoreLoss ? 'text-cond' : 'text-accent')}>{k.scoreLoss ? `−${k.scoreLoss}` : 'replaceable'}</span>
              </div>
              <p className="text-xs text-muted">If lost, best fallback: {names.list(k.rescuePlan.actionIds, 'action') || 'nothing'} → {k.rescuePlan.score}</p>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[11px] text-muted">Exact counterfactual: the optimal plan recomputed without each action.</p>
    </section>
  );
}

function RunsPanel() {
  const ws = useWorkspace();
  const [replays, setReplays] = useState<Record<string, { ok: boolean; hash: string }>>({});
  const [saving, setSaving] = useState(false);
  const canSave = ws.analysis?.result.status !== 'invalid';
  const replay = (run: RunRecord) => {
    const res = ws.replay(run);
    setReplays((x) => ({ ...x, [run.id]: { ok: res.reproduced, hash: res.resultHash } }));
  };
  return (
    <section className="card card-pad">
      <SectionTitle eyebrow="Decision Replay" title="Calculation history">
        <History size={16} className="text-muted" aria-hidden="true" />
      </SectionTitle>
      <button
        className="btn-primary btn-sm w-full"
        disabled={!canSave || saving}
        onClick={async () => {
          setSaving(true);
          await ws.saveRun();
          setSaving(false);
        }}
      >
        <Save size={13} aria-hidden="true" /> Record this calculation
      </button>
      <p className="mt-2 text-[11px] text-muted">
        Stores the exact input, engine version and result {ws.source === 'cloud' ? 'in Supabase' : 'in this browser'}, labelled “client simulation”. Replay re-runs it and compares fingerprints.
      </p>
      {ws.runs.length === 0 ? (
        <p className="mt-3 text-xs text-muted">No recorded calculation yet.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {ws.runs.map((run) => {
            const rep = replays[run.id];
            return (
              <li key={run.id} className="rounded-lg border border-line px-3 py-2 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="num">{new Date(run.createdAt).toLocaleString()}</span>
                  <span className="num text-accent">
                    {run.result.score}/{run.result.maxScore}
                  </span>
                </div>
                <p className="num mt-0.5 text-muted">
                  rev {run.inputRevision} · {run.policy} · {run.inputSnapshot.workspace.budgetMru} MRU / {run.inputSnapshot.workspace.horizonDays}d · #{run.resultHash.slice(0, 8)}
                </p>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <span className="chip border-line text-muted">client simulation</span>
                  {rep ? (
                    rep.ok ? (
                      <span className="chip border-accent/50 text-accent">
                        <ShieldCheck size={11} aria-hidden="true" /> Reproduced
                      </span>
                    ) : (
                      <span className="chip border-block/50 text-block" title={`Now #${rep.hash.slice(0, 8)}`}>
                        <TriangleAlert size={11} aria-hidden="true" /> Differs ({run.engineVersion})
                      </span>
                    )
                  ) : (
                    <button className="btn-ghost btn-sm" onClick={() => replay(run)}>
                      <Play size={12} aria-hidden="true" /> Replay
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
