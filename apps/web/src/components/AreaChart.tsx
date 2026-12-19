import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { Range, SeriesPoint } from '../api/types';
import { buildGeometry, nearestIndex, tickCount, yTicks } from '../lib/chart';
import type { Box } from '../lib/chart';
import { formatAxisTime, formatDateTime, formatMs } from '../lib/format';

interface Props {
  points: readonly SeriesPoint[];
  range: Range;
  height?: number;
}

export function AreaChart({ points, range, height = 280 }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [active, setActive] = useState<number | null>(null);
  const [kbd, setKbd] = useState(false);
  const gid = useId().replace(/[^a-zA-Z0-9]/g, '');

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const apply = () => setWidth(Math.max(280, Math.floor(el.clientWidth)));
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const h = width < 520 ? Math.min(height, 220) : height;
  const box: Box = { width, height: h, top: 14, right: 12, bottom: 28, left: width < 520 ? 40 : 48 };
  const geo = useMemo(() => buildGeometry(points, box), [points, width, h]); // eslint-disable-line react-hooks/exhaustive-deps

  if (points.length < 2) {
    return (
      <div ref={wrap} className="chart-empty" style={{ height: h }}>
        <p className="muted">Not enough data yet. The first checks will appear here within a minute.</p>
      </div>
    );
  }

  const ticks = yTicks(geo.yMax, tickCount(geo.yMax));
  const nTicks = width < 520 ? 4 : 6;
  const xTickIdx = Array.from({ length: nTicks }, (_, i) => Math.round((i * (points.length - 1)) / (nTicks - 1)));
  const p = active != null ? points[active] : undefined;
  const ax = active != null ? (geo.xs[active] as number) : 0;
  const ay = active != null ? geo.ys[active] : null;

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setKbd(false);
    setActive(nearestIndex(geo.xs, e.clientX - r.left));
  };
  const onKey = (e: KeyboardEvent) => {
    const last = points.length - 1;
    const cur = active ?? last;
    let next: number | null;
    if (e.key === 'ArrowLeft') next = Math.max(0, cur - 1);
    else if (e.key === 'ArrowRight') next = Math.min(last, cur + 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    else if (e.key === 'Escape') next = null;
    else return;
    e.preventDefault();
    setKbd(true);
    setActive(next);
  };

  const tipLeft = ax > width - 190;
  const summary = `Response time chart, ${points.length} points. Use left and right arrow keys to inspect values.`;

  return (
    <div ref={wrap} className="chart" style={{ height: h }}>
      <svg
        width={width}
        height={h}
        viewBox={`0 0 ${width} ${h}`}
        className="chart-svg"
        onPointerMove={onMove}
        onPointerLeave={() => !kbd && setActive(null)}
        tabIndex={0}
        role="group"
        aria-roledescription="chart"
        aria-label={summary}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
      >
        <defs>
          <linearGradient id={`fill-${gid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--chart-line)" stopOpacity="0.38" />
            <stop offset="1" stopColor="var(--chart-line)" stopOpacity="0.02" />
          </linearGradient>
          <linearGradient id={`stroke-${gid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="var(--brand-1)" />
            <stop offset="1" stopColor="var(--brand-2)" />
          </linearGradient>
          <pattern id={`hatch-${gid}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="var(--down-soft)" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--down-line)" strokeWidth="1" />
          </pattern>
        </defs>

        {ticks.map((t) => (
          <g key={t}>
            <line x1={geo.plot.x0} x2={geo.plot.x1} y1={geo.y(t)} y2={geo.y(t)} className="chart-grid" />
            <text x={geo.plot.x0 - 8} y={geo.y(t) + 4} textAnchor="end" className="chart-axis num">
              {t === 0 ? '0' : formatMs(t)}
            </text>
          </g>
        ))}
        {xTickIdx.map((i, k) => (
          <text key={`${i}-${k}`} x={geo.xs[i] as number} y={h - 8} textAnchor={k === 0 ? 'start' : k === xTickIdx.length - 1 ? 'end' : 'middle'} className="chart-axis num">
            {formatAxisTime(new Date((points[i] as SeriesPoint).t).getTime(), range)}
          </text>
        ))}

        {geo.outages.map((o, i) => (
          <rect key={i} x={o.x0} y={geo.plot.y1} width={Math.max(2, o.x1 - o.x0)} height={geo.plot.y0 - geo.plot.y1} fill={`url(#hatch-${gid})`} className="chart-outage" />
        ))}

        <g key={`${range}-${points.length > 0 ? points[0]?.t : ''}`} className="chart-draw">
          <path d={geo.area} fill={`url(#fill-${gid})`} className="chart-area" />
          <path d={geo.line} fill="none" stroke={`url(#stroke-${gid})`} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" pathLength={1} className="chart-line" />
        </g>

        {active != null && (
          <g pointerEvents="none">
            <line x1={ax} x2={ax} y1={geo.plot.y1} y2={geo.plot.y0} className="chart-cross" />
            {ay != null && <circle cx={ax} cy={ay} r="5" className={p?.ok ? 'chart-dot' : 'chart-dot chart-dot-bad'} />}
          </g>
        )}
      </svg>

      {active != null && p && (
        <div className="chart-tip" style={{ left: ax, transform: `translateX(${tipLeft ? 'calc(-100% - 14px)' : '14px'})`, top: 8 }} aria-hidden="true">
          <span className="chart-tip-time">{formatDateTime(p.t)}</span>
          <span className="chart-tip-val num">{p.ms == null ? 'No response' : formatMs(p.ms)}</span>
          <span className={p.ok ? 'chart-tip-st up' : 'chart-tip-st down'}>{p.ok ? 'All checks passed' : 'Failures in this period'}</span>
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {kbd && p ? `${formatDateTime(p.t)}: ${p.ms == null ? 'no response' : formatMs(p.ms)}, ${p.ok ? 'ok' : 'failures'}` : ''}
      </span>
    </div>
  );
}
