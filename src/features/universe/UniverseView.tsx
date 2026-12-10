import { CircleCheck, Crown, List, Lock, Network, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNames } from '../../app/names';
import { useWorkspace } from '../../app/workspace';
import { describeExpr } from '../../domain/expr';
import { buildSharedGraph } from '../../domain/graph';
import type { OpportunityStatus } from '../../domain/types';
import { STATUS_META, days, money } from '../../components/status';
import { Empty, GenomeRing, SectionTitle, Segmented, StatusBadge, cx } from '../../components/ui';
import { genomeSegments } from './genome';

const ORDER: OpportunityStatus[] = ['READY', 'FEASIBLE', 'NOT_SELECTED', 'CONDITIONAL', 'BLOCKED', 'UNKNOWN', 'INELIGIBLE', 'EXPIRED'];
const AW = 230; // action node width
const OW = 250; // opportunity node width
const GAP = 230;
const AH = 58;
const OH = 64;

export function UniverseView() {
  const ws = useWorkspace();
  const s = ws.snapshot!;
  const a = ws.analysis;
  const names = useNames(s);
  const [mode, setMode] = useState<'graph' | 'list'>(() => (window.matchMedia('(max-width: 767px)').matches ? 'list' : 'graph'));
  const [zoom, setZoom] = useState(1);
  const [sel, setSel] = useState<string | null>(null);

  const graph = useMemo(() => buildSharedGraph(s), [s]);
  const r = a?.result;
  const verdict = useMemo(() => new Map(r?.verdicts.map((v) => [v.opportunityId, v]) ?? []), [r]);
  const planIndex = useMemo(() => new Map(r?.selectedActionIds.map((id, i) => [id, i + 1]) ?? []), [r]);
  const keystone = useMemo(() => new Map(a?.keystones.map((k) => [k.actionId, k]) ?? []), [a]);
  const local = useMemo(() => new Map(a?.local.map((k) => [k.actionId, k]) ?? []), [a]);

  // Opportunity Ripple: nodes whose status (or plan membership) really changed since the previous input.
  const changed = useMemo(() => {
    const prev = ws.previous?.result;
    const out = new Set<string>();
    if (!prev || !r || prev.status === 'invalid') return out;
    const pv = new Map(prev.verdicts.map((v) => [v.opportunityId, v.status]));
    r.verdicts.forEach((v) => pv.has(v.opportunityId) && pv.get(v.opportunityId) !== v.status && out.add(v.opportunityId));
    const before = new Set(prev.selectedActionIds);
    const after = new Set(r.selectedActionIds);
    s.actions.forEach((x) => before.has(x.id) !== after.has(x.id) && out.add(x.id));
    return out;
  }, [ws.previous, r, s.actions]);
  const [rippleKey, setRippleKey] = useState(0);
  useEffect(() => setRippleKey((k) => k + 1), [changed]);

  if (!a || !r) return null;
  if (!s.actions.length && !s.opportunities.length)
    return (
      <Empty icon={<Network size={22} />} title="The universe is empty">
        Add opportunities and actions in <a className="link" href="#/app/studio">Studio</a>.
      </Empty>
    );

  const actions = [...s.actions].sort((x, y) => {
    const rank = (id: string, st: string) => (planIndex.has(id) ? planIndex.get(id)! : st === 'completed' ? 100 : st === 'available' ? 200 : 300);
    return rank(x.id, x.state) - rank(y.id, y.state) || x.title.localeCompare(y.title);
  });
  const opps = [...s.opportunities].sort(
    (x, y) => ORDER.indexOf(verdict.get(x.id)?.status ?? 'UNKNOWN') - ORDER.indexOf(verdict.get(y.id)?.status ?? 'UNKNOWN') || x.deadlineDay - y.deadlineDay,
  );
  const H = Math.max(actions.length * AH, opps.length * OH) + 20;
  const aY = new Map(actions.map((x, i) => [x.id, 10 + i * AH + (H - 20 - actions.length * AH) / 2 + AH / 2]));
  const oY = new Map(opps.map((x, i) => [x.id, 10 + i * OH + (H - 20 - opps.length * OH) / 2 + OH / 2]));
  const W = AW + GAP + OW;

  const isActive = (actionId: string) => planIndex.has(actionId) || s.actions.find((x) => x.id === actionId)?.state === 'completed';
  const neighbours = new Set<string>();
  if (sel) graph.edges.forEach((e) => (e.source === sel || e.target === sel) && (neighbours.add(e.source), neighbours.add(e.target)));

  const selected = sel ? (s.actions.find((x) => x.id === sel) ?? s.opportunities.find((x) => x.id === sel)) : null;

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
      <section className="card card-pad min-w-0">
        <SectionTitle eyebrow="Opportunity Universe" title="Shared Action Graph">
          <div className="flex items-center gap-2">
            {mode === 'graph' && (
              <>
                <button className="btn-ghost btn-sm" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)))} aria-label="Zoom out">
                  <ZoomOut size={14} />
                </button>
                <span className="num w-10 text-center text-xs text-muted">{Math.round(zoom * 100)}%</span>
                <button className="btn-ghost btn-sm" onClick={() => setZoom((z) => Math.min(1.6, +(z + 0.15).toFixed(2)))} aria-label="Zoom in">
                  <ZoomIn size={14} />
                </button>
              </>
            )}
            <Segmented
              label="Display"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'graph', label: 'Graph' },
                { value: 'list', label: 'List' },
              ]}
            />
          </div>
        </SectionTitle>
        <Legend />
        {mode === 'graph' ? (
          <div className="mt-3 overflow-auto rounded-xl border border-line bg-bg/50" style={{ maxHeight: '70vh' }}>
            <div className="relative origin-top-left" style={{ width: (W + 70) * zoom, height: H * zoom + 20 }}>
              <div className="absolute top-2.5 origin-top-left" style={{ left: 56 * zoom, width: W, height: H, transform: `scale(${zoom})` }}>
                <svg width={W} height={H} className="absolute inset-0 overflow-visible" aria-hidden="true">
                  {graph.edges
                    .filter((e) => e.kind === 'requires')
                    .map((e) => {
                      const y1 = aY.get(e.source);
                      const y2 = oY.get(e.target);
                      if (y1 === undefined || y2 === undefined) return null;
                      const st = verdict.get(e.target)?.status;
                      const act = s.actions.find((x) => x.id === e.source);
                      const live = isActive(e.source) && (st === 'FEASIBLE' || st === 'READY');
                      const dim = sel && !(e.source === sel || e.target === sel);
                      const stroke = !e.confirmed ? '#E9B66D' : act?.state === 'unavailable' ? '#EF7474' : live ? '#BAFA83' : '#3d4a3d';
                      return (
                        <path
                          key={e.id}
                          d={`M ${AW} ${y1} C ${AW + GAP / 2} ${y1}, ${AW + GAP / 2} ${y2}, ${AW + GAP} ${y2}`}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={live ? 2 : 1.25}
                          strokeDasharray={!e.confirmed ? '2 4' : act?.state === 'unavailable' ? '6 4' : undefined}
                          opacity={dim ? 0.12 : live ? 0.95 : 0.7}
                          className="transition-opacity duration-200"
                        />
                      );
                    })}
                  {graph.edges
                    .filter((e) => e.kind === 'precedes')
                    .map((e) => {
                      const y1 = aY.get(e.source);
                      const y2 = aY.get(e.target);
                      if (y1 === undefined || y2 === undefined) return null;
                      const bend = 26 + Math.abs(y2 - y1) * 0.12;
                      return <path key={e.id} d={`M 2 ${y1} C ${-bend} ${y1}, ${-bend} ${y2}, 2 ${y2}`} fill="none" stroke="#7CA9FF" strokeWidth={1.5} markerEnd="url(#arrow)" opacity={sel && !(e.source === sel || e.target === sel) ? 0.15 : 0.85} />;
                    })}
                  <defs>
                    <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                      <path d="M0 0 L8 4 L0 8 z" fill="#7CA9FF" />
                    </marker>
                  </defs>
                </svg>
                {actions.map((x) => {
                  const idx = planIndex.get(x.id);
                  const k = keystone.get(x.id);
                  return (
                    <button
                      key={`${x.id}-${changed.has(x.id) ? rippleKey : 0}`}
                      onClick={() => setSel(sel === x.id ? null : x.id)}
                      aria-pressed={sel === x.id}
                      aria-label={`Action ${x.title}, ${x.state}${idx ? `, step ${idx} of the plan` : ''}`}
                      className={cx(
                        'absolute flex items-center gap-2 rounded-xl border px-2.5 text-left transition-[opacity,border-color] duration-200',
                        idx ? 'border-accent/70 bg-surface' : x.state === 'completed' ? 'border-accent/30 bg-accent/10' : x.state === 'unavailable' ? 'border-block/50 border-dashed bg-surface' : 'border-line bg-surface',
                        sel && sel !== x.id && !neighbours.has(x.id) && 'opacity-30',
                        sel === x.id && 'ring-2 ring-accent',
                        changed.has(x.id) && 'animate-ripple',
                      )}
                      style={{ left: 0, top: aY.get(x.id)! - (AH - 12) / 2, width: AW, height: AH - 12 }}
                    >
                      <span className={cx('num flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px]', idx ? 'bg-accent text-bg' : 'bg-surface-2 text-muted')}>
                        {idx ?? (x.state === 'completed' ? <CircleCheck size={13} aria-hidden="true" /> : x.state === 'unavailable' ? <Lock size={12} aria-hidden="true" /> : '·')}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium">{x.title}</span>
                        <span className="num block text-[10px] text-muted">
                          {x.state === 'completed' ? 'done' : `${x.costMru.toLocaleString('en-US')} MRU · ${x.durationDays}d`}
                        </span>
                      </span>
                      {k && k.scoreLoss > 0 && (
                        <span className="chip border-cond/40 text-cond" title={`Keystone: losing it costs ${k.scoreLoss} from the optimal score`}>
                          <Crown size={10} aria-hidden="true" />−{k.scoreLoss}
                        </span>
                      )}
                    </button>
                  );
                })}
                {opps.map((o) => {
                  const v = verdict.get(o.id);
                  const st = v?.status ?? 'UNKNOWN';
                  const segs = genomeSegments(s, o.id, r.selectedActionIds);
                  return (
                    <button
                      key={`${o.id}-${changed.has(o.id) ? rippleKey : 0}`}
                      onClick={() => setSel(sel === o.id ? null : o.id)}
                      aria-pressed={sel === o.id}
                      aria-label={`Opportunity ${o.title}: ${STATUS_META[st].label}`}
                      className={cx(
                        'absolute flex items-center gap-2.5 rounded-xl border bg-surface px-2.5 text-left transition-opacity duration-200',
                        st === 'FEASIBLE' || st === 'READY' ? 'border-accent/50' : st === 'CONDITIONAL' ? 'border-cond/50' : st === 'BLOCKED' ? 'border-block/40' : 'border-line',
                        sel && sel !== o.id && !neighbours.has(o.id) && 'opacity-30',
                        sel === o.id && 'ring-2 ring-accent',
                        changed.has(o.id) && 'animate-ripple',
                      )}
                      style={{ left: AW + GAP, top: oY.get(o.id)! - (OH - 10) / 2, width: OW, height: OH - 10 }}
                    >
                      <GenomeRing segments={segs} size={40} label={`${segs.filter((x) => x === 'done' || x === 'planned').length} of ${segs.length} requirements met or planned`} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium">{o.title}</span>
                        <span className="mt-0.5 flex items-center gap-1.5">
                          <StatusBadge status={st} atRisk={v?.atRisk} compact />
                          <span className="num text-[10px] text-muted">d{o.deadlineDay}</span>
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <ListView onSelect={setSel} selected={sel} />
        )}
      </section>

      <aside className="card card-pad h-fit xl:sticky xl:top-20" aria-live="polite">
        {!selected ? (
          <div className="text-sm text-muted">
            <p className="eyebrow mb-2">Details</p>
            Select an action or an opportunity to see why links exist, what it unlocks, and how critical it is.
            <BottleneckTable />
          </div>
        ) : 'costMru' in selected ? (
          <div className="space-y-3 text-sm">
            <p className="eyebrow">Action</p>
            <h3 className="text-lg font-semibold">{selected.title}</h3>
            <div className="num grid grid-cols-2 gap-2 text-xs">
              <Stat k="Cost" v={money(selected.costMru)} />
              <Stat k="Duration" v={days(selected.durationDays)} />
              <Stat k="State" v={selected.state} />
              <Stat k="Plan step" v={planIndex.get(selected.id) ? `#${planIndex.get(selected.id)}` : '—'} />
            </div>
            {selected.documentIdentity && (
              <p className="text-xs text-muted">
                Document: {Object.entries(selected.documentIdentity).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}
              </p>
            )}
            <div className="rounded-xl border border-line p-3 text-xs">
              <p className="mb-1 font-medium">Bottleneck intelligence</p>
              <p>
                Degree (local): <span className="num">{local.get(selected.id)?.degree ?? 0}</span> opportunities mention it.
              </p>
              <p>
                Unlocks immediately (local): <span className="num">{local.get(selected.id)?.immediateUnlocks.length ?? 0}</span>
                {local.get(selected.id)?.immediateUnlocks.length ? ` — ${names.list(local.get(selected.id)!.immediateUnlocks, 'opp')}` : ''}
              </p>
              <p>
                Keystone loss (global optimum):{' '}
                <span className="num text-cond">{keystone.get(selected.id) ? keystone.get(selected.id)!.scoreLoss : 'n/a (not pending)'}</span>
              </p>
              <p className="mt-1 text-muted">Local counts describe the node; only the keystone value accounts for the whole optimal plan.</p>
            </div>
            <p className="text-xs text-muted">
              Used by: {names.list(graph.edges.filter((e) => e.source === selected.id && e.kind === 'requires').map((e) => e.target), 'opp') || '—'}
            </p>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <p className="eyebrow">Opportunity</p>
            <h3 className="text-lg font-semibold">{selected.title}</h3>
            <StatusBadge status={verdict.get(selected.id)?.status ?? 'UNKNOWN'} atRisk={verdict.get(selected.id)?.atRisk} />
            <ul className="list-disc space-y-1 pl-4 text-xs text-muted">
              {(verdict.get(selected.id)?.reasons ?? []).map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            <div className="space-y-1.5 text-xs">
              {s.requirements
                .filter((q) => q.opportunityId === selected.id)
                .map((q) => (
                  <div key={q.id} className="rounded-lg border border-line px-2.5 py-1.5">
                    <span className={q.status === 'confirmed' ? 'text-accent' : 'text-cond'}>{q.status === 'confirmed' ? '✓ confirmed' : '◌ draft'}</span> · {q.label}
                    <div className="text-muted">{describeExpr(q.expression, names.action)}</div>
                  </div>
                ))}
            </div>
            <p className="text-xs text-muted">
              Evidence: {s.evidence.filter((e) => e.opportunityId === selected.id).length} source(s) — <a className="link" href="#/app/studio">open Evidence X-Ray</a>
            </p>
          </div>
        )}
      </aside>
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-lg border border-line px-2 py-1.5">
      <div className="text-[10px] uppercase text-muted">{k}</div>
      <div>{v}</div>
    </div>
  );
}

function Legend() {
  const item = (el: React.ReactNode, t: string) => (
    <span className="inline-flex items-center gap-1.5">
      {el}
      {t}
    </span>
  );
  const line = (color: string, dash?: string) => (
    <svg width="22" height="6" aria-hidden="true">
      <line x1="0" y1="3" x2="22" y2="3" stroke={color} strokeWidth="2" strokeDasharray={dash} />
    </svg>
  );
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
      {item(line('#BAFA83'), 'Requirement met by the plan')}
      {item(line('#3d4a3d'), 'Requirement not used')}
      {item(line('#E9B66D', '2 4'), 'Draft (not counted)')}
      {item(line('#EF7474', '6 4'), 'Unavailable action')}
      {item(line('#7CA9FF'), 'Prerequisite')}
      {item(<span className="num rounded bg-accent px-1 text-[10px] text-bg">1</span>, 'Plan step')}
      {item(<Crown size={11} className="text-cond" />, 'Keystone (score lost if missing)')}
      {item(<span className="inline-block h-3 w-3 rounded-full border-2 border-accent" />, 'Genome ring: requirements met/planned')}
    </div>
  );
}

function ListView({ onSelect, selected }: { onSelect: (id: string) => void; selected: string | null }) {
  const ws = useWorkspace();
  const s = ws.snapshot!;
  const r = ws.analysis!.result;
  const names = useNames(s);
  return (
    <div className="mt-3 grid gap-4 md:grid-cols-2">
      <div>
        <p className="eyebrow mb-2">Opportunities</p>
        <ul className="space-y-2">
          {r.verdicts.map((v) => {
            const segs = genomeSegments(s, v.opportunityId, r.selectedActionIds);
            return (
              <li key={v.opportunityId}>
                <button onClick={() => onSelect(v.opportunityId)} aria-pressed={selected === v.opportunityId} className="flex w-full items-center gap-3 rounded-xl border border-line px-3 py-2 text-left hover:border-accent/50">
                  <GenomeRing segments={segs} size={36} label={`${segs.length} requirements`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{names.opp(v.opportunityId)}</span>
                    <StatusBadge status={v.status} atRisk={v.atRisk} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <div>
        <p className="eyebrow mb-2">Actions</p>
        <ul className="space-y-2">
          {s.actions.map((x) => {
            const step = r.selectedActionIds.indexOf(x.id);
            return (
              <li key={x.id}>
                <button onClick={() => onSelect(x.id)} aria-pressed={selected === x.id} className="flex w-full items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-left text-sm hover:border-accent/50">
                  <span className="truncate">
                    {step >= 0 && <span className="num mr-1.5 rounded bg-accent px-1 text-[11px] text-bg">{step + 1}</span>}
                    {x.title}
                  </span>
                  <span className="num shrink-0 text-xs text-muted">{x.state === 'completed' ? 'done' : x.state === 'unavailable' ? 'unavailable' : `${x.costMru} MRU · ${x.durationDays}d`}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

function BottleneckTable() {
  const ws = useWorkspace();
  const a = ws.analysis!;
  const names = useNames(ws.snapshot);
  const loc = new Map(a.local.map((l) => [l.actionId, l]));
  if (!a.keystones.length) return null;
  return (
    <div className="mt-4">
      <p className="mb-2 flex items-center gap-1.5 font-medium text-ink">
        <List size={14} aria-hidden="true" /> Bottlenecks: local vs global
      </p>
      <table className="w-full text-left text-xs">
        <thead className="text-muted">
          <tr>
            <th className="py-1 font-medium">Action</th>
            <th className="font-medium" title="Opportunities mentioning it">Deg.</th>
            <th className="font-medium" title="Opportunities unlocked immediately">Now</th>
            <th className="font-medium" title="Score lost by the optimal plan without it">Loss</th>
          </tr>
        </thead>
        <tbody className="num">
          {a.keystones.map((k) => (
            <tr key={k.actionId} className="border-t border-line">
              <td className="max-w-[140px] truncate py-1.5 font-sans">{names.action(k.actionId)}</td>
              <td>{loc.get(k.actionId)?.degree ?? 0}</td>
              <td>{loc.get(k.actionId)?.immediateUnlocks.length ?? 0}</td>
              <td className={k.scoreLoss ? 'text-cond' : ''}>{k.scoreLoss}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
