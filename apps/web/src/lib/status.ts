import type { Day, MonitorStatus, Overall, Severity } from '../api/types';

/**
 * Overall banner state from the individual monitor statuses.
 * Paused and pending monitors are ignored. Nothing down: operational.
 * Everything down: major outage. Otherwise a partial outage ("degraded").
 */
export function computeOverall(statuses: readonly MonitorStatus[]): Overall {
  const live = statuses.filter((s) => s === 'up' || s === 'down');
  const down = live.filter((s) => s === 'down').length;
  if (down === 0) return 'operational';
  if (down === live.length) return 'outage';
  return 'degraded';
}

export interface Banner {
  label: string;
  detail: string;
  tone: 'up' | 'warn' | 'down';
}

export function bannerFor(overall: Overall): Banner {
  switch (overall) {
    case 'operational':
      return { label: 'All systems operational', detail: 'Every service is responding normally.', tone: 'up' };
    case 'degraded':
      return { label: 'Partial outage', detail: 'Some services are currently unavailable.', tone: 'warn' };
    case 'outage':
      return { label: 'Major outage', detail: 'Services are currently unavailable.', tone: 'down' };
  }
}

/** Severity of a day from its uptime percentage. */
export function severityFromUptime(uptime: number | null | undefined, checks: number): Severity {
  if (uptime == null || checks <= 0) return 'nodata';
  if (uptime >= 99.5) return 'operational';
  if (uptime >= 95) return 'degraded';
  return 'outage';
}

export const severityLabel: Record<Severity, string> = {
  operational: 'Operational',
  degraded: 'Degraded',
  outage: 'Outage',
  nodata: 'No data',
};

/** CSS custom property that colours a severity (defined in tokens.css). */
export function severityVar(sev: Severity): string {
  switch (sev) {
    case 'operational':
      return 'var(--up)';
    case 'degraded':
      return 'var(--warn)';
    case 'outage':
      return 'var(--down)';
    default:
      return 'var(--nodata)';
  }
}

/** Weighted (by number of checks) uptime over a list of days; null when there is no data. */
export function averageUptime(days: readonly Day[]): number | null {
  let checks = 0;
  let weighted = 0;
  for (const d of days) {
    if (d.uptime == null || d.checks <= 0) continue;
    checks += d.checks;
    weighted += d.uptime * d.checks;
  }
  return checks === 0 ? null : weighted / checks;
}

export const statusLabel: Record<MonitorStatus, string> = {
  up: 'Up',
  down: 'Down',
  pending: 'Pending',
  paused: 'Paused',
};

export function overallTone(overall: Overall): 'up' | 'warn' | 'down' {
  return bannerFor(overall).tone;
}
