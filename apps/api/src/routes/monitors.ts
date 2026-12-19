import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { withTransaction, type Pool } from '../db/pool.js';
import { uptimePercent, type MonitorStatus } from '../domain/status.js';
import { AppError, notFound } from '../errors.js';
import { parse, parseId } from '../http/validation.js';
import {
  InvalidUrlError,
  UnsafeTargetError,
  assertSafeTarget,
  parseTargetUrl,
  type GuardOptions,
} from '../net/safe-fetch.js';

export const MAX_MONITORS_PER_USER = 20;

const INTERVALS = [60, 300, 600, 1800] as const;

const urlField = z
  .string()
  .trim()
  .min(1, 'Required')
  .max(2048, 'Use at most 2048 characters')
  .superRefine((value, ctx) => {
    try {
      parseTargetUrl(value);
    } catch (err) {
      ctx.addIssue({ code: 'custom', message: err instanceof InvalidUrlError ? err.message : 'Not a valid URL' });
    }
  });
const nameField = z.string().trim().min(1, 'Required').max(80, 'Use at most 80 characters');
const intervalField = z
  .number()
  .refine((v) => (INTERVALS as readonly number[]).includes(v), 'Choose 1, 5, 10 or 30 minutes (in seconds)');

const createSchema = z.object({
  name: nameField,
  url: urlField,
  intervalSeconds: intervalField.default(300),
});
const patchSchema = z.object({
  name: nameField.optional(),
  url: urlField.optional(),
  intervalSeconds: intervalField.optional(),
  paused: z.boolean().optional(),
});

interface MonitorRow {
  id: string;
  name: string;
  url: string;
  interval_seconds: number;
  paused: boolean;
  status: MonitorStatus;
  last_checked_at: Date | null;
  last_response_ms: number | null;
  last_error: string | null;
  created_at: Date;
  checks_24h: number;
  failures_24h: number;
}

const toMonitor = (r: MonitorRow) => ({
  id: r.id,
  name: r.name,
  url: r.url,
  intervalSeconds: r.interval_seconds,
  paused: r.paused,
  status: r.status,
  lastCheckedAt: r.last_checked_at,
  lastResponseMs: r.last_response_ms,
  lastError: r.last_error,
  uptime24h: uptimePercent(r.checks_24h, r.failures_24h),
  createdAt: r.created_at,
});

const SELECT_MONITORS = `
  SELECT m.id, m.name, m.url, m.interval_seconds, m.paused, m.status, m.last_checked_at,
         m.last_response_ms, m.last_error, m.created_at,
         COALESCE(s.checks, 0) AS checks_24h, COALESCE(s.failures, 0) AS failures_24h
    FROM monitors m
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS checks, count(*) FILTER (WHERE NOT c.ok)::int AS failures
        FROM checks c
       WHERE c.monitor_id = m.id AND c.checked_at > now() - interval '24 hours'
    ) s ON true
   WHERE m.user_id = $1`;

export const monitorRoutes: FastifyPluginAsync<{ pool: Pool; guard: GuardOptions }> = async (app, { pool, guard }) => {
  async function loadOne(userId: string, id: string) {
    const { rows } = await pool.query<MonitorRow>(`${SELECT_MONITORS} AND m.id = $2`, [userId, id]);
    const row = rows[0];
    if (!row) throw notFound('Monitor not found');
    return toMonitor(row);
  }

  async function assertPublicTarget(url: string): Promise<void> {
    try {
      await assertSafeTarget(url, guard);
    } catch (err) {
      if (err instanceof UnsafeTargetError) {
        throw new AppError(
          400,
          'unsafe_target',
          'This URL points to a private or internal address. Only public websites can be monitored.',
          { url: 'Must resolve to a public address' },
        );
      }
      throw err;
    }
  }

  app.get('/monitors', async (request) => {
    const { rows } = await pool.query<MonitorRow>(`${SELECT_MONITORS} ORDER BY m.created_at, m.id`, [
      request.user.sub,
    ]);
    return rows.map(toMonitor);
  });

  app.post('/monitors', async (request, reply) => {
    const userId = request.user.sub;
    const input = parse(createSchema, request.body);
    await assertPublicTarget(input.url);

    const id = await withTransaction(pool, async (db) => {
      // Serialises concurrent creates of the same user so the limit cannot be raced past.
      await db.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
      const { rows: count } = await db.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM monitors WHERE user_id = $1',
        [userId],
      );
      if ((count[0]?.n ?? 0) >= MAX_MONITORS_PER_USER) {
        throw new AppError(
          409,
          'limit_reached',
          `You can monitor up to ${MAX_MONITORS_PER_USER} URLs per account`,
        );
      }
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO monitors (user_id, name, url, interval_seconds) VALUES ($1, $2, $3, $4) RETURNING id`,
        [userId, input.name, input.url, input.intervalSeconds],
      );
      return rows[0]!.id;
    });
    return reply.status(201).send(await loadOne(userId, id));
  });

  app.get('/monitors/:id', async (request) => {
    return loadOne(request.user.sub, parseId((request.params as { id?: string }).id));
  });

  app.patch('/monitors/:id', async (request) => {
    const userId = request.user.sub;
    const id = parseId((request.params as { id?: string }).id);
    const patch = parse(patchSchema, request.body);
    if (patch.url !== undefined) await assertPublicTarget(patch.url);

    await withTransaction(pool, async (db) => {
      const { rows } = await db.query<{
        name: string;
        url: string;
        interval_seconds: number;
        paused: boolean;
        status: MonitorStatus;
      }>('SELECT name, url, interval_seconds, paused, status FROM monitors WHERE id = $1 AND user_id = $2 FOR UPDATE', [
        id,
        userId,
      ]);
      const current = rows[0];
      if (!current) throw notFound('Monitor not found');

      const url = patch.url ?? current.url;
      const paused = patch.paused ?? current.paused;
      const intervalSeconds = patch.intervalSeconds ?? current.interval_seconds;
      const urlChanged = url !== current.url;
      const pauseChanged = paused !== current.paused;
      // A new target, a pause or a resume all start the monitor's history of failures over.
      const reset = urlChanged || pauseChanged;
      const status: MonitorStatus = paused ? 'paused' : reset ? 'pending' : current.status;

      await db.query(
        `UPDATE monitors SET
           name = $3, url = $4, interval_seconds = $5::int, paused = $6::boolean, status = $7,
           consecutive_failures = CASE WHEN $8::boolean THEN 0 ELSE consecutive_failures END,
           last_checked_at = CASE WHEN $9::boolean THEN NULL ELSE last_checked_at END,
           last_response_ms = CASE WHEN $9::boolean THEN NULL ELSE last_response_ms END,
           last_error = CASE WHEN $9::boolean THEN NULL ELSE last_error END,
           next_check_at = CASE
             WHEN $6::boolean THEN next_check_at
             WHEN $8::boolean THEN now()
             ELSE LEAST(next_check_at, now() + make_interval(secs => $5::int))
           END
         WHERE id = $1 AND user_id = $2`,
        [id, userId, patch.name ?? current.name, url, intervalSeconds, paused, status, reset, urlChanged],
      );
      if (reset) {
        await db.query('UPDATE incidents SET resolved_at = now() WHERE monitor_id = $1 AND resolved_at IS NULL', [id]);
      }
    });
    return loadOne(userId, id);
  });

  app.delete('/monitors/:id', async (request, reply) => {
    const id = parseId((request.params as { id?: string }).id);
    const { rowCount } = await pool.query('DELETE FROM monitors WHERE id = $1 AND user_id = $2', [
      id,
      request.user.sub,
    ]);
    if (!rowCount) throw notFound('Monitor not found');
    return reply.status(204).send();
  });
};
