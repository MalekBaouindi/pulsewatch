import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Pool } from '../db/pool.js';
import { DAILY_WINDOW_DAYS, buildDailySeries } from '../domain/status.js';
import { notFound } from '../errors.js';
import { parse, parseId } from '../http/validation.js';

const RANGES = {
  '24h': { bucketSeconds: 300, windowSeconds: 24 * 3600 },
  '7d': { bucketSeconds: 3600, windowSeconds: 7 * 24 * 3600 },
  '30d': { bucketSeconds: 6 * 3600, windowSeconds: 30 * 24 * 3600 },
} as const;

const checksQuery = z.object({ range: z.enum(['24h', '7d', '30d']).default('24h') });
const dailyQuery = z.object({
  days: z.coerce.number().int().min(1).max(DAILY_WINDOW_DAYS).default(DAILY_WINDOW_DAYS),
});

export const historyRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  async function assertOwned(request: { user: { sub: string }; params: unknown }): Promise<string> {
    const id = parseId((request.params as { id?: string }).id);
    const { rowCount } = await pool.query('SELECT 1 FROM monitors WHERE id = $1 AND user_id = $2', [
      id,
      request.user.sub,
    ]);
    if (!rowCount) throw notFound('Monitor not found');
    return id;
  }

  app.get('/monitors/:id/checks', async (request) => {
    const id = await assertOwned(request);
    const { range } = parse(checksQuery, request.query);
    const { bucketSeconds, windowSeconds } = RANGES[range];
    const { rows } = await pool.query<{ t: Date; ms: number | null; ok: boolean }>(
      `SELECT to_timestamp(floor(extract(epoch FROM checked_at) / $2::int) * $2::int) AS t,
              round(avg(response_ms) FILTER (WHERE ok))::int AS ms,
              bool_and(ok) AS ok
         FROM checks
        WHERE monitor_id = $1 AND checked_at >= now() - make_interval(secs => $3::int)
        GROUP BY 1
        ORDER BY 1`,
      [id, bucketSeconds, windowSeconds],
    );
    return { range, points: rows.map((r) => ({ t: r.t, ms: r.ms, ok: r.ok })) };
  });

  app.get('/monitors/:id/daily', async (request) => {
    const id = await assertOwned(request);
    const { days } = parse(dailyQuery, request.query);
    const today = new Date();
    const { rows } = await pool.query<{ day: string; checks: number; failures: number }>(
      `SELECT to_char(day, 'YYYY-MM-DD') AS day, checks, failures
         FROM daily_stats
        WHERE monitor_id = $1 AND day > (now() AT TIME ZONE 'utc')::date - $2::int`,
      [id, days],
    );
    return buildDailySeries(rows, days, today);
  });

  app.get('/monitors/:id/incidents', async (request) => {
    const id = await assertOwned(request);
    const { rows } = await pool.query<{
      id: string;
      started_at: Date;
      resolved_at: Date | null;
      reason: string;
      duration: number | null;
    }>(
      `SELECT id, started_at, resolved_at, reason,
              round(extract(epoch FROM resolved_at - started_at))::int AS duration
         FROM incidents
        WHERE monitor_id = $1
        ORDER BY started_at DESC
        LIMIT 50`,
      [id],
    );
    return rows.map((r) => ({
      id: r.id,
      startedAt: r.started_at,
      resolvedAt: r.resolved_at,
      durationSeconds: r.duration,
      reason: r.reason,
    }));
  });
};
