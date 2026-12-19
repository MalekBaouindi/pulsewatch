import { useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { Day } from '../api/types';
import { formatDay, formatPercent } from '../lib/format';
import { severityLabel } from '../lib/status';

interface Props {
  days: readonly Day[];
  /** shorter bars, used in lists */
  compact?: boolean;
  label?: string;
}

export function UptimeStrip({ days, compact = false, label = 'Daily uptime' }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const [kbd, setKbd] = useState(false);
  const n = days.length;
  const d = active != null ? days[active] : undefined;
  const incidentDays = days.filter((x) => x.severity === 'outage' || x.severity === 'degraded').length;

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * n)));
    setKbd(false);
    setActive(i);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const cur = active ?? n - 1;
    let next: number | null;
    if (e.key === 'ArrowLeft') next = Math.max(0, cur - 1);
    else if (e.key === 'ArrowRight') next = Math.min(n - 1, cur + 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = n - 1;
    else if (e.key === 'Escape') next = null;
    else return;
    e.preventDefault();
    setKbd(true);
    setActive(next);
  };

  // keep the tooltip inside the strip: anchor to the bar centre but clamp to 0..100%
  const pct = active != null && n > 0 ? ((active + 0.5) / n) * 100 : 0;
  const text = d ? `${formatDay(d.date)}: ${d.uptime == null ? 'no data' : `${formatPercent(d.uptime)} uptime`}, ${d.checks} checks, ${severityLabel[d.severity]}` : '';

  return (
    <div className={compact ? 'strip strip-compact' : 'strip'}>
      <div
        ref={box}
        className="strip-bars"
        role="group"
        aria-label={`${label}, last ${n} days. ${incidentDays} ${incidentDays === 1 ? 'day' : 'days'} with incidents. Use arrow keys to inspect each day.`}
        tabIndex={0}
        onPointerMove={onMove}
        onPointerLeave={() => !kbd && setActive(null)}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
      >
        {days.map((x, i) => (
          <span key={x.date} data-severity={x.severity} className={`strip-bar sev-${x.severity}${i === active ? ' is-active' : ''}`} />
        ))}
      </div>
      {d && (
        <div className="strip-tip" style={{ left: `${pct}%` }} aria-hidden="true" data-edge={pct < 18 ? 'l' : pct > 82 ? 'r' : 'm'}>
          <strong>{formatDay(d.date)}</strong>
          <span className={`strip-tip-sev sev-${d.severity}`}>
            <i /> {d.uptime == null ? 'No data' : `${formatPercent(d.uptime)} uptime`}
          </span>
          <span className="faint">{d.checks.toLocaleString('en')} checks</span>
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {kbd ? text : ''}
      </span>
    </div>
  );
}
