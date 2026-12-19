import { useId } from 'react';
import type { MonitorStatus } from '../api/types';
import { sparklinePath } from '../lib/chart';

interface Props {
  values: readonly (number | null)[];
  status?: MonitorStatus;
  width?: number;
  height?: number;
  label?: string;
}

export function Sparkline({ values, status = 'up', width = 132, height = 38, label }: Props) {
  const gid = `sp-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const { line, area } = sparklinePath(values, width, height);
  const cls = `spark spark-${status}`;
  if (!line) {
    return (
      <svg className={cls} viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={label ?? 'No response time data yet'} preserveAspectRatio="none">
        <line x1="0" x2={width} y1={height / 2} y2={height / 2} className="spark-empty" />
      </svg>
    );
  }
  return (
    <svg className={cls} viewBox={`0 0 ${width} ${height}`} width="100%" height={height} preserveAspectRatio="none" role="img" aria-label={label ?? 'Response time over the last 24 hours'}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.35" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gid})`} />
      <path d={line} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
