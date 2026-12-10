import { useEffect, useId, useState } from 'react';
import { cx } from '../../components/ui';

/** Text input that commits only valid values; invalid input is shown, never silently coerced. */
export function TextField({
  label,
  value,
  onCommit,
  validate,
  placeholder,
  multiline,
  className,
}: {
  label: string;
  value: string;
  onCommit: (v: string) => void;
  validate?: (v: string) => string | null;
  placeholder?: string;
  multiline?: boolean;
  className?: string;
}) {
  const id = useId();
  const [text, setText] = useState(value);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setText(value), [value]);
  const change = (v: string) => {
    setText(v);
    const e = validate?.(v) ?? null;
    setErr(e);
    if (!e && v !== value) onCommit(v);
  };
  const props = {
    id,
    className: cx('field', err && 'border-block'),
    value: text,
    placeholder,
    'aria-invalid': !!err,
    'aria-describedby': err ? `${id}-e` : undefined,
    onChange: (e: { target: { value: string } }) => change(e.target.value),
  };
  return (
    <div className={className}>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {multiline ? <textarea rows={3} {...props} /> : <input {...props} />}
      {err && (
        <p id={`${id}-e`} className="mt-1 text-xs text-block" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

export function IntField({ label, value, onCommit, min, max, unit, className }: { label: string; value: number; onCommit: (n: number) => void; min: number; max: number; unit?: string; className?: string }) {
  return (
    <TextField
      className={className}
      label={unit ? `${label} (${unit})` : label}
      value={String(value)}
      validate={(v) => (!/^-?\d+$/.test(v.trim()) ? 'Whole number required' : Number(v) < min || Number(v) > max ? `Between ${min} and ${max.toLocaleString('en-US')}` : null)}
      onCommit={(v) => onCommit(Number(v))}
    />
  );
}

export function SelectField<T extends string>({ label, value, options, onChange, className }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="field" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export const required = (max: number) => (v: string) => (!v.trim() ? 'Required' : v.length > max ? `At most ${max} characters` : null);
export const optionalUrl = (v: string) => (!v.trim() || /^https?:\/\/\S+$/i.test(v.trim()) ? null : 'Must start with http:// or https://');
