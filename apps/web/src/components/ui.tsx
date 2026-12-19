import { forwardRef, useId } from 'react';
import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';
import type { MonitorStatus } from '../api/types';
import { statusLabel } from '../lib/status';
import { Icon } from './Icon';
import type { IconName } from './Icon';

/* ---------- Button ------------------------------------------------------------------------ */
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'sm' | 'md' | 'lg';
  icon?: IconName;
  loading?: boolean;
}
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, loading, children, className = '', disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button ref={ref} type={type} className={`btn btn-${variant} btn-${size} ${className}`} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <span className="spinner" aria-hidden="true" /> : icon ? <Icon name={icon} size={size === 'sm' ? 15 : 17} /> : null}
      {children}
    </button>
  );
});

export function IconButton({ icon, label, className = '', ...rest }: { icon: IconName; label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`icon-btn ${className}`} aria-label={label} title={label} {...rest}>
      <Icon name={icon} />
    </button>
  );
}

/* ---------- Form fields ------------------------------------------------------------------- */
interface FieldProps {
  label: string;
  error?: string | null;
  hint?: ReactNode;
  children: (a: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
  action?: ReactNode;
}
export function Field({ label, error, hint, children, action }: FieldProps) {
  const id = useId();
  const msgId = `${id}-msg`;
  const hasMsg = !!error || !!hint;
  return (
    <div className="field">
      <div className="field-head">
        <label htmlFor={id}>{label}</label>
        {action}
      </div>
      {children({ id, describedBy: hasMsg ? msgId : undefined, invalid: !!error })}
      {hasMsg && (
        <p id={msgId} className={error ? 'field-msg field-error' : 'field-msg'} role={error ? 'alert' : undefined}>
          {error && <Icon name="alert" size={14} />}
          <span>{error ?? hint}</span>
        </p>
      )}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(function Input({ invalid, className = '', ...rest }, ref) {
  return <input ref={ref} className={`input ${className}`} aria-invalid={invalid || undefined} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(function Textarea({ invalid, className = '', ...rest }, ref) {
  return <textarea ref={ref} className={`input textarea ${className}`} aria-invalid={invalid || undefined} {...rest} />;
});

/* ---------- Switch ------------------------------------------------------------------------ */
export function Switch({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string }) {
  const id = useId();
  return (
    <div className="switch-row">
      <div>
        <label htmlFor={id} className="switch-label">
          {label}
        </label>
        {description && <p className="faint small">{description}</p>}
      </div>
      <button id={id} type="button" role="switch" aria-checked={checked} className="switch" onClick={() => onChange(!checked)}>
        <span className="switch-thumb" />
      </button>
    </div>
  );
}

/* ---------- Segmented control (radio group semantics, arrow keys) ------------------------- */
export function Segmented<T extends string | number>({ value, onChange, options, label, size = 'md' }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string; size?: 'sm' | 'md' }) {
  const move = (dir: 1 | -1) => {
    const i = options.findIndex((o) => o.value === value);
    const next = options[(i + dir + options.length) % options.length];
    if (next) onChange(next.value);
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`seg seg-${size}`}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          e.preventDefault();
          move(1);
          requestAnimationFrame(() => (e.currentTarget.querySelector('[aria-checked="true"]') as HTMLElement | null)?.focus());
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          e.preventDefault();
          move(-1);
          requestAnimationFrame(() => (e.currentTarget.querySelector('[aria-checked="true"]') as HTMLElement | null)?.focus());
        }
      }}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={String(o.value)} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} className={on ? 'seg-btn on' : 'seg-btn'} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------- Status primitives ------------------------------------------------------------- */
export function StatusDot({ status, size = 10 }: { status: MonitorStatus; size?: number }) {
  return (
    <span className={`dot dot-${status}`} style={{ width: size, height: size }} aria-hidden="true">
      {(status === 'up' || status === 'down') && <span className="dot-ring" />}
    </span>
  );
}

export function StatusBadge({ status }: { status: MonitorStatus }) {
  return (
    <span className={`badge badge-${status}`}>
      <StatusDot status={status} size={7} />
      {statusLabel[status]}
    </span>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <span className="spinner spinner-lg" role="status" aria-label={label} />;
}

export function Skeleton({ w, h = 14, r = 6, className = '' }: { w?: number | string; h?: number | string; r?: number; className?: string }) {
  return <span className={`skeleton ${className}`} style={{ width: w ?? '100%', height: h, borderRadius: r }} aria-hidden="true" />;
}

export function Card({ children, className = '', as: Tag = 'section', ...rest }: { children: ReactNode; className?: string; as?: 'section' | 'div' | 'article' } & HTMLAttributes<HTMLElement>) {
  return (
    <Tag className={`card ${className}`} {...rest}>
      {children}
    </Tag>
  );
}

export function ErrorState({ title = 'Something went wrong', message, onRetry }: { title?: string; message?: string; onRetry?: () => void }) {
  return (
    <div className="state-box" role="alert">
      <div className="state-icon state-icon-down">
        <Icon name="alert" size={22} />
      </div>
      <h2>{title}</h2>
      {message && <p className="muted">{message}</p>}
      {onRetry && (
        <Button onClick={onRetry} variant="secondary">
          Try again
        </Button>
      )}
    </div>
  );
}
