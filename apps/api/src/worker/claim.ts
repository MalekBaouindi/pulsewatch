import type { Pool } from '../db/pool.js';

export interface ClaimedMonitor {
  id: string;
  url: string;
  intervalSeconds: number;
}

/** How long a claimed monitor is hidden from other workers. If this worker dies, the check is retried after it. */
export const LEASE_SECONDS = 60;

/**
 * Atomically claims up to `limit` due monitors. FOR UPDATE SKIP LOCKED lets several workers
 * poll the same table without ever picking the same row; pushing next_check_at forward is the
 * lease that survives after the claiming transaction commits.
 */
export async function claimDueMonitors(pool: Pool, limit: number): Promise<ClaimedMonitor[]> {
  if (limit <= 0) return [];
  const { rows } = await pool.query<{ id: string; url: string; interval_seconds: number }>(
    `UPDATE monitors
        SET next_check_at = now() + make_interval(secs => $2)
      WHERE id IN (
        SELECT id FROM monitors
         WHERE NOT paused AND next_check_at <= now()
         ORDER BY next_check_at
         LIMIT $1
         FOR UPDATE SKIP LOCKED
      )
      RETURNING id, url, interval_seconds`,
    [limit, LEASE_SECONDS],
  );
  return rows.map((r) => ({ id: r.id, url: r.url, intervalSeconds: r.interval_seconds }));
}
