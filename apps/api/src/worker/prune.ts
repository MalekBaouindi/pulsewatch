import type { Pool } from '../db/pool.js';

export const CHECK_RETENTION_DAYS = 30;
export const DAILY_RETENTION_DAYS = 90;

export interface PruneResult {
  checks: number;
  dailyStats: number;
}

/** Deletes raw checks older than 30 days and daily aggregates older than 90 days. */
export async function prune(pool: Pool): Promise<PruneResult> {
  const checks = await pool.query(`DELETE FROM checks WHERE checked_at < now() - make_interval(days => $1)`, [
    CHECK_RETENTION_DAYS,
  ]);
  const daily = await pool.query(
    `DELETE FROM daily_stats WHERE day < (now() AT TIME ZONE 'utc')::date - $1::int`,
    [DAILY_RETENTION_DAYS],
  );
  return { checks: checks.rowCount ?? 0, dailyStats: daily.rowCount ?? 0 };
}
