import { useState } from 'react';
import type { FrontierPoint, LadderStep } from '../domain/counterfactual';
import { cx } from './ui';

const ACCENT = '#BAFA83';
const LINE = '#303B30';
const MUTED = '#9AA69A';
const INK = '#F4F6F2';

function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = 0; v <= max + 1e-9; v += step) out.push(Math.round(v));
  return out;
}

/**
 * Unlock Ladder — exact best score as one resource grows (step chart, single series).
 * The dashed vertical marks your current level.
 */
export function LadderChart({
  steps,
  current,
  maxScore,
  unit,
  onPick,
  label,
}: {
  steps: LadderStep[];
  current: number;
  maxScore: number;
  unit: 'MRU' | 'days';
  onPick?: (value: number) => void;
  label: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 360;
  const Hh = 150;
  const m = { l: 30, r: 12, t: 12, b: 26 };
  const last = steps.at(-1)?.value ?? 0;
  const xMax = Math.max(1, Math.ceil(Math.max(last, current) * 1.12));
  const yMax = Math.max(1, maxScore);
  const x = (v: number) => m.l + (v / xMax) * (W - m.l - m.r);
  const y = (s: number) => Hh - m.b - (s / yMax) * (Hh - m.t - m.b);
  let d = '';
  steps.forEach((s, i) => {
    const nx = steps[i + 1]?.value ?? xMax;
    d += `${i === 0 ? 'M' : 'L'} ${x(s.value)} ${y(s.score)} L ${x(nx)} ${y(s.score)} `;
  });
  const fmt = (v: number) => (unit === 'MRU' ? v.toLocaleString('en-US') : String(v));
  const h = hover !== null ? steps[hover] : null;
  return (
    <figure className="relative">
      <svg viewBox={`0 0 ${W} ${Hh}`} className="w-full" role="img" aria-label={label}>
        {niceTicks(yMax, Math.min(4, yMax)).map((t) => (
          <g key={`y${t}`}>
            <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke={LINE} strokeWidth={1} opacity={0.6} />
            <text x={m.l - 6} y={y(t) + 3.5} textAnchor="end" fontSize={10} fill={MUTED} className="num">
              {t}
            </text>
          </g>
        ))}
        {niceTicks(xMax).map((t) => (
          <text key={`x${t}`} x={x(t)} y={Hh - 8} textAnchor="middle" fontSize={10} fill={MUTED} className="num">
            {fmt(t)}
          </text>
        ))}
        <line x1={x(current)} x2={x(current)} y1={m.t} y2={Hh - m.b} stroke={INK} strokeDasharray="3 3" strokeWidth={1} opacity={0.7} />
        <path d={d} fill="none" stroke={ACCENT} strokeWidth={2} strokeLinejoin="round" />
        {steps.map((s, i) => (
          <g key={s.value}>
            <circle cx={x(s.value)} cy={y(s.score)} r={4.5} fill={ACCENT} stroke="#181E19" strokeWidth={2} />
            <rect
              x={x(s.value) - 12}
              y={y(s.score) - 12}
              width={24}
              height={24}
              fill="transparent"
              className={onPick ? 'cursor-pointer' : ''}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onPick?.(s.value)}
            >
              <title>{`${fmt(s.value)} ${unit} → score ${s.score}`}</title>
            </rect>
          </g>
        ))}
      </svg>
      {h && (
        <div className="pointer-events-none absolute right-2 top-1 rounded-lg border border-line bg-bg/95 px-2 py-1 text-[11px]">
          <span className="num">
            {fmt(h.value)} {unit}
          </span>{' '}
          → score <span className="num text-accent">{h.score}</span>
          {onPick && <span className="text-muted"> · click to apply</span>}
        </div>
      )}
    </figure>
  );
}

/**
 * Possibility Frontier — non-dominated plans in cost × time; the label is the score.
 * The shaded box is what your current budget and horizon allow.
 */
export function FrontierChart({
  points,
  budget,
  horizon,
  onPick,
}: {
  points: FrontierPoint[];
  budget: number;
  horizon: number;
  onPick: (p: FrontierPoint) => void;
}) {
  const [hover, setHover] = useState<FrontierPoint | null>(null);
  const [table, setTable] = useState(false);
  const W = 420;
  const Hh = 230;
  const m = { l: 34, r: 14, t: 14, b: 30 };
  const xMax = Math.max(1, Math.ceil(Math.max(budget, ...points.map((p) => p.cost)) * 1.1));
  const yMax = Math.max(1, Math.ceil(Math.max(horizon, ...points.map((p) => p.time)) * 1.15));
  const pad = 12; // keep marks off the axes
  const x = (v: number) => m.l + pad + (v / xMax) * (W - m.l - m.r - pad);
  const y = (v: number) => Hh - m.b - pad - (v / yMax) * (Hh - m.t - m.b - pad);
  const sMax = Math.max(1, ...points.map((p) => p.score));
  return (
    <div>
      <div className="mb-2 flex justify-end">
        <button className="btn-ghost btn-sm" onClick={() => setTable((t) => !t)} aria-pressed={table}>
          {table ? 'Show chart' : 'Show as table'}
        </button>
      </div>
      {table ? (
        <table className="w-full text-left text-xs">
          <thead className="text-muted">
            <tr>
              <th className="py-1 font-medium">Cost</th>
              <th className="font-medium">Days</th>
              <th className="font-medium">Score</th>
              <th />
            </tr>
          </thead>
          <tbody className="num">
            {points.map((p) => (
              <tr key={`${p.cost}:${p.time}`} className="border-t border-line">
                <td className="py-1.5">{p.cost.toLocaleString('en-US')} MRU</td>
                <td>{p.time}</td>
                <td className="text-accent">{p.score}</td>
                <td className="text-right">
                  <button className="btn-ghost btn-sm" onClick={() => onPick(p)}>
                    Apply
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <figure className="relative">
          <svg viewBox={`0 0 ${W} ${Hh}`} className="w-full" role="img" aria-label="Possibility frontier: non-dominated plans by cost and duration">
            <rect x={m.l} y={y(Math.min(horizon, yMax))} width={x(Math.min(budget, xMax)) - m.l} height={Hh - m.b - y(Math.min(horizon, yMax))} fill={ACCENT} opacity={0.06} stroke={ACCENT} strokeOpacity={0.35} strokeDasharray="4 3" />
            {niceTicks(yMax).map((t) => (
              <g key={`y${t}`}>
                <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke={LINE} opacity={0.5} />
                <text x={m.l - 6} y={y(t) + 3.5} textAnchor="end" fontSize={10} fill={MUTED} className="num">
                  {t}
                </text>
              </g>
            ))}
            {niceTicks(xMax).map((t) => (
              <text key={`x${t}`} x={x(t)} y={Hh - 12} textAnchor="middle" fontSize={10} fill={MUTED} className="num">
                {t.toLocaleString('en-US')}
              </text>
            ))}
            <text x={W - m.r} y={Hh - 1} textAnchor="end" fontSize={10} fill={MUTED}>
              cost (MRU) →
            </text>
            <text x={4} y={m.t - 3} fontSize={10} fill={MUTED}>
              days ↑
            </text>
            {points.map((p) => {
              const inside = p.cost <= budget && p.time <= horizon;
              const r = 5 + (p.score / sMax) * 7;
              return (
                <g
                  key={`${p.cost}:${p.time}`}
                  className="cursor-pointer"
                  onMouseEnter={() => setHover(p)}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => onPick(p)}
                  tabIndex={0}
                  role="button"
                  aria-label={`Plan: ${p.cost} MRU, ${p.time} days, score ${p.score}. Apply these resources.`}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onPick(p)}
                >
                  <circle cx={x(p.cost)} cy={y(p.time)} r={r + 8} fill="transparent" />
                  <circle cx={x(p.cost)} cy={y(p.time)} r={r} fill={inside ? ACCENT : '#181E19'} stroke={ACCENT} strokeWidth={2} />
                  <text x={x(p.cost)} y={y(p.time) + 3.5} textAnchor="middle" fontSize={10} fontWeight={600} fill={inside ? '#0C0F0D' : INK} className="num pointer-events-none">
                    {p.score}
                  </text>
                </g>
              );
            })}
          </svg>
          {hover && (
            <div className="pointer-events-none absolute left-10 top-2 max-w-[70%] rounded-lg border border-line bg-bg/95 px-2.5 py-1.5 text-[11px]">
              <span className="num">
                {hover.cost.toLocaleString('en-US')} MRU · {hover.time} d
              </span>{' '}
              → score <span className="num text-accent">{hover.score}</span>
              <div className={cx('text-muted')}>{hover.cost <= budget && hover.time <= horizon ? 'Within your resources' : 'Needs more resources'} · click to apply</div>
            </div>
          )}
        </figure>
      )}
      <p className="mt-1 text-[11px] text-muted">Filled = reachable now (inside the dashed box). Number = score. Every point is a real plan found by the solver.</p>
    </div>
  );
}
