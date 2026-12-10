import { Check, Info, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import type { OpportunityStatus } from '../domain/types';
import { STATUS_META } from './status';

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#181E19" stroke="#303B30" />
      <circle cx="10" cy="16" r="4" fill="none" stroke="#BAFA83" strokeWidth="2.5" />
      <circle cx="22" cy="10" r="3" fill="#BAFA83" />
      <circle cx="22" cy="22" r="3" fill="#BAFA83" />
      <path d="M14 14.5 19.5 11M14 17.5l5.5 3.5" stroke="#BAFA83" strokeWidth="2" />
    </svg>
  );
}

export function StatusBadge({ status, atRisk, compact }: { status: OpportunityStatus; atRisk?: boolean; compact?: boolean }) {
  const m = STATUS_META[status];
  const Icon = m.icon;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cx('chip', m.tone)} title={m.help}>
        <Icon size={12} aria-hidden="true" />
        {m.label}
      </span>
      {atRisk && !compact && (
        <span className="chip border-cond/50 text-cond" title="Margin to deadline at or below your declared threshold">
          <TriangleAlert size={12} aria-hidden="true" /> At risk
        </span>
      )}
    </span>
  );
}

export function Meter({ value, max, label, tone = 'accent' }: { value: number; max: number; label: string; tone?: 'accent' | 'cond' | 'block' }) {
  const pct = max <= 0 ? (value > 0 ? 100 : 0) : Math.min(100, (value / max) * 100);
  const color = tone === 'accent' ? 'bg-accent' : tone === 'cond' ? 'bg-cond' : 'bg-block';
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className="h-1.5 w-full overflow-hidden rounded-full bg-line/70">
      <div className={cx('h-full rounded-full transition-[width] duration-300', color)} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Accessible numeric control: slider + exact number input, integers only, clamped, never silently coerced. */
export function NumberControl({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
  sliderMax,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  min: number;
  max: number;
  step?: number;
  unit: string;
  sliderMax?: number;
}) {
  const id = useId();
  const [text, setText] = useState(String(value));
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setText(String(value)), [value]);
  const commit = (raw: string) => {
    if (!/^\d+$/.test(raw.trim())) return setErr('Whole number required');
    const n = Number(raw);
    if (n < min || n > max) return setErr(`Between ${min} and ${max.toLocaleString('en-US')}`);
    setErr(null);
    onChange(n);
  };
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <div className="flex items-center gap-1.5">
          <input
            id={id}
            inputMode="numeric"
            className={cx('field num w-28 py-1 text-right', err && 'border-block')}
            value={text}
            aria-invalid={!!err}
            aria-describedby={err ? `${id}-err` : undefined}
            onChange={(e) => {
              setText(e.target.value);
              if (/^\d+$/.test(e.target.value.trim())) commit(e.target.value);
            }}
            onBlur={(e) => commit(e.target.value)}
          />
          <span className="num w-9 text-xs text-muted">{unit}</span>
        </div>
      </div>
      <input
        type="range"
        aria-label={`${label} slider`}
        className="w-full"
        min={min}
        max={Math.max(sliderMax ?? max, value)}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {err && (
        <p id={`${id}-err`} className="mt-1 text-xs text-block" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; hint?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-xl border border-line bg-bg p-1">
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          title={o.hint}
          onClick={() => onChange(o.value)}
          className={cx('rounded-lg px-3 py-1.5 text-xs font-medium transition-colors', value === o.value ? 'bg-accent text-bg' : 'text-muted hover:text-ink')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Two-step destructive confirmation, inline (no blocking browser dialog). */
export function ConfirmButton({ onConfirm, children, label = 'Delete', confirmLabel = 'Confirm delete' }: { onConfirm: () => void; children?: ReactNode; label?: string; confirmLabel?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return armed ? (
    <span className="inline-flex items-center gap-1">
      <button className="btn-danger btn-sm" onClick={() => onConfirm()}>
        <Check size={13} aria-hidden="true" /> {confirmLabel}
      </button>
      <button className="btn-ghost btn-sm" onClick={() => setArmed(false)} aria-label="Cancel">
        <X size={13} aria-hidden="true" />
      </button>
    </span>
  ) : (
    <button className="btn-ghost btn-sm" onClick={() => setArmed(true)} aria-label={label}>
      {children ?? label}
    </button>
  );
}

export function Notice({ tone = 'info', children, action }: { tone?: 'info' | 'warn' | 'error' | 'ok'; children: ReactNode; action?: ReactNode }) {
  const map = {
    info: 'border-proof/40 bg-proof/5 text-ink',
    warn: 'border-cond/50 bg-cond/10 text-ink',
    error: 'border-block/50 bg-block/10 text-ink',
    ok: 'border-accent/40 bg-accent/5 text-ink',
  } as const;
  const Icon = tone === 'ok' ? Check : tone === 'info' ? Info : TriangleAlert;
  const color = tone === 'ok' ? 'text-accent' : tone === 'info' ? 'text-proof' : tone === 'warn' ? 'text-cond' : 'text-block';
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm animate-fade', map[tone])}>
      <Icon size={16} className={cx('mt-0.5 shrink-0', color)} aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-muted" role="status">
      <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> {label}
    </span>
  );
}

export function SectionTitle({ eyebrow, title, children }: { eyebrow?: string; title: string; children?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
      <div>
        {eyebrow && <div className="eyebrow mb-1">{eyebrow}</div>}
        <h2 className="text-lg font-semibold">{title}</h2>
      </div>
      {children}
    </div>
  );
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line px-6 py-10 text-center">
      <div className="text-muted">{icon}</div>
      <p className="font-medium">{title}</p>
      {children && <div className="max-w-md text-sm text-muted">{children}</div>}
    </div>
  );
}

/**
 * Genome Ring — one arc per requirement leaf of an opportunity.
 * filled = completed, accent = in the plan, dashed = draft requirement, red = unavailable.
 */
export function GenomeRing({ segments, size = 44, label }: { segments: ('done' | 'planned' | 'missing' | 'blocked' | 'draft')[]; size?: number; label: string }) {
  const r = size / 2 - 4;
  const c = size / 2;
  const n = Math.max(1, segments.length);
  const gap = n > 1 ? 0.16 : 0;
  const color = { done: '#BAFA83', planned: '#BAFA83', missing: '#303B30', blocked: '#EF7474', draft: '#E9B66D' } as const;
  const arcs = segments.map((s, i) => {
    const a0 = (i / n) * Math.PI * 2 - Math.PI / 2 + gap / 2;
    const a1 = ((i + 1) / n) * Math.PI * 2 - Math.PI / 2 - gap / 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const d = n === 1 && !gap
      ? `M ${c} ${c - r} A ${r} ${r} 0 1 1 ${c - 0.01} ${c - r}`
      : `M ${c + r * Math.cos(a0)} ${c + r * Math.sin(a0)} A ${r} ${r} 0 ${large} 1 ${c + r * Math.cos(a1)} ${c + r * Math.sin(a1)}`;
    return <path key={i} d={d} fill="none" stroke={color[s]} strokeWidth={s === 'planned' ? 3 : 4} strokeDasharray={s === 'planned' ? '3 2.5' : s === 'draft' ? '1.5 2.5' : undefined} strokeLinecap="round" opacity={s === 'missing' ? 0.9 : 1} />;
  });
  const done = segments.filter((s) => s === 'done' || s === 'planned').length;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}>
      {segments.length === 0 ? <circle cx={c} cy={c} r={r} fill="none" stroke="#303B30" strokeWidth={2} strokeDasharray="2 3" /> : arcs}
      <text x={c} y={c + 3.5} textAnchor="middle" className="num" fontSize={size * 0.24} fill="#F4F6F2">
        {segments.length ? `${done}/${segments.length}` : '∅'}
      </text>
    </svg>
  );
}
