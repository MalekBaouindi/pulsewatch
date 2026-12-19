import { withTransaction, type Pool } from '../db/pool.js';
import { applyCheckResult, nextCheckDelaySeconds, type MonitorStatus } from '../domain/status.js';
import type { CheckResult } from '../net/safe-fetch.js';
import type { ClaimedMonitor } from './claim.js';

export interface RecordOutcome {
  status: MonitorStatus;
  incidentOpened: boolean;
  incidentClosed: boolean;
}

/**
 * Stores one finished check and everything derived from it (monitor state, daily aggregate,
 * incident) in a single transaction. Returns null when the result is stale: the monitor was
 * deleted, paused or pointed at another URL while the check was running.
 */
export async function recordCheck(
  pool: Pool,
  monitor: ClaimedMonitor,
  result: CheckResult,
): Promise<RecordOutcome | null> {
  return withTransaction(pool, async (db) => {
    const { rows } = await db.query<{
      status: MonitorStatus;
      consecutive_failures: number;
      paused: boolean;
      url: string;
    }>('SELECT status, consecutive_failures, paused, url FROM monitors WHERE id = $1 FOR UPDATE', [monitor.id]);
    const current = rows[0];
    if (!current || current.paused || current.url !== monitor.url) return null;

    const next = applyCheckResult(
      { status: current.status, consecutiveFailures: current.consecutive_failures },
      result.ok,
    );
    const delay = nextCheckDelaySeconds(monitor.intervalSeconds, result.ok, next.consecutiveFailures);

    await db.query(
      `INSERT INTO checks (monitor_id, ok, status_code, response_ms, error) VALUES ($1, $2, $3, $4, $5)`,
      [monitor.id, result.ok, result.statusCode, result.responseMs, result.error],
    );
    await db.query(
      `UPDATE monitors
          SET status = $2, consecutive_failures = $3, last_checked_at = now(),
              last_response_ms = $4, last_error = $5,
              next_check_at = now() + make_interval(secs => $6)
        WHERE id = $1`,
      [monitor.id, next.status, next.consecutiveFailures, result.responseMs, result.error, delay],
    );
    await db.query(
      `INSERT INTO daily_stats (monitor_id, day, checks, failures, avg_response_ms, response_ms_sum, timed_checks)
       VALUES ($1, (now() AT TIME ZONE 'utc')::date, 1, $2::int, $3::int, COALESCE($3::int, 0), CASE WHEN $3::int IS NULL THEN 0 ELSE 1 END)
       ON CONFLICT (monitor_id, day) DO UPDATE SET
         checks = daily_stats.checks + 1,
         failures = daily_stats.failures + EXCLUDED.failures,
         response_ms_sum = daily_stats.response_ms_sum + EXCLUDED.response_ms_sum,
         timed_checks = daily_stats.timed_checks + EXCLUDED.timed_checks,
         avg_response_ms = CASE
           WHEN daily_stats.timed_checks + EXCLUDED.timed_checks = 0 THEN NULL
           ELSE round((daily_stats.response_ms_sum + EXCLUDED.response_ms_sum)::numeric
                      / (daily_stats.timed_checks + EXCLUDED.timed_checks))::int
         END`,
      [monitor.id, result.ok ? 0 : 1, result.responseMs],
    );

    let incidentOpened = false;
    if (next.incident === 'open') {
      const inserted = await db.query(
        `INSERT INTO incidents (monitor_id, reason) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [monitor.id, result.error ?? 'Check failed'],
      );
      incidentOpened = (inserted.rowCount ?? 0) > 0;
    } else if (next.incident === 'close') {
      await db.query('UPDATE incidents SET resolved_at = now() WHERE monitor_id = $1 AND resolved_at IS NULL', [
        monitor.id,
      ]);
    }
    return { status: next.status, incidentOpened, incidentClosed: next.incident === 'close' };
  });
}
