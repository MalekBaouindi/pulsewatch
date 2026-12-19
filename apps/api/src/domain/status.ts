export type MonitorStatus = 'up' | 'down' | 'pending' | 'paused';
export type Severity = 'operational' | 'degraded' | 'outage' | 'nodata';
export type OverallStatus = 'operational' | 'degraded' | 'outage';

export const FAILURES_TO_OPEN_INCIDENT = 2;
/** After a first failure the next check comes sooner, so an outage is confirmed quickly. */
export const CONFIRMATION_DELAY_SECONDS = 30;
export const DAILY_WINDOW_DAYS = 90;

/** Uptime as a percentage 0-100 rounded to two decimals, or null when nothing was checked. */
export function uptimePercent(checks: number, failures: number): number | null {
  if (checks <= 0) return null;
  const pct = (1 - failures / checks) * 100;
  return Math.round(pct * 100) / 100;
}

/** Colours a day of the 90-day strip: >= 99.9% operational, >= 95% degraded, otherwise outage. */
export function daySeverity(checks: number, failures: number): Severity {
  if (checks <= 0) return 'nodata';
  const ratio = 1 - failures / checks;
  if (ratio >= 0.999) return 'operational';
  if (ratio >= 0.95) return 'degraded';
  return 'outage';
}

export interface Day {
  date: string;
  checks: number;
  uptime: number | null;
  severity: Severity;
}

export interface DailyRow {
  day: string;
  checks: number;
  failures: number;
}

const dayMs = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Always returns `days` entries ending at `today` (UTC), oldest first, with gaps marked `nodata`. */
export function buildDailySeries(rows: readonly DailyRow[], days: number, today: Date): Day[] {
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const end = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const out: Day[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = isoDay(new Date(end - i * dayMs));
    const row = byDay.get(date);
    const checks = row?.checks ?? 0;
    const failures = row?.failures ?? 0;
    out.push({ date, checks, uptime: uptimePercent(checks, failures), severity: daySeverity(checks, failures) });
  }
  return out;
}

export interface MonitorState {
  status: MonitorStatus;
  consecutiveFailures: number;
}

export interface Transition extends MonitorState {
  incident: 'open' | 'close' | null;
}

/**
 * State machine for one finished check. A single failure keeps the previous status; the second
 * consecutive failure marks the monitor down and opens an incident; the first success closes it.
 */
export function applyCheckResult(prev: MonitorState, ok: boolean): Transition {
  if (ok) {
    return {
      status: 'up',
      consecutiveFailures: 0,
      incident: prev.consecutiveFailures >= FAILURES_TO_OPEN_INCIDENT ? 'close' : null,
    };
  }
  const consecutiveFailures = prev.consecutiveFailures + 1;
  const confirmed = consecutiveFailures >= FAILURES_TO_OPEN_INCIDENT;
  return {
    status: confirmed ? 'down' : prev.status,
    consecutiveFailures,
    incident: consecutiveFailures === FAILURES_TO_OPEN_INCIDENT ? 'open' : null,
  };
}

/** Seconds until the next check of a monitor after a result. */
export function nextCheckDelaySeconds(intervalSeconds: number, ok: boolean, consecutiveFailures: number): number {
  if (!ok && consecutiveFailures < FAILURES_TO_OPEN_INCIDENT) {
    return Math.min(intervalSeconds, CONFIRMATION_DELAY_SECONDS);
  }
  return intervalSeconds;
}

export interface PageMonitorState {
  status: 'up' | 'down' | 'pending';
  hasOpenIncident: boolean;
}

/** outage if anything is down, degraded if anything is pending or has an open incident. */
export function overallStatus(monitors: readonly PageMonitorState[]): OverallStatus {
  if (monitors.some((m) => m.status === 'down')) return 'outage';
  if (monitors.some((m) => m.status === 'pending' || m.hasOpenIncident)) return 'degraded';
  return 'operational';
}
