import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from '../db/pool.js';
import {
  DAILY_WINDOW_DAYS,
  buildDailySeries,
  overallStatus,
  uptimePercent,
  type DailyRow,
} from '../domain/status.js';
import { notFound } from '../errors.js';

const INCIDENT_WINDOW_DAYS = 14;
const MAX_INCIDENTS = 20;

interface MonitorRow {
  id: string;
  name: string;
  status: 'up' | 'down' | 'pending';
  open_incident: boolean;
}

export const publicRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  app.get('/public/status/:slug', async (request, reply) => {
    const slug = String((request.params as { slug?: string }).slug ?? '').toLowerCase();
    const { rows: pages } = await pool.query<{ id: string; title: string; description: string }>(
      'SELECT id, title, description FROM status_pages WHERE slug = $1 AND published',
      [slug],
    );
    const page = pages[0];
    if (!page) throw notFound('Status page not found');

    // Paused monitors are deliberately not watched, so they are left off the page.
    const { rows: monitors } = await pool.query<MonitorRow>(
      `SELECT m.id, m.name, m.status,
              EXISTS (SELECT 1 FROM incidents i WHERE i.monitor_id = m.id AND i.resolved_at IS NULL) AS open_incident
         FROM status_page_monitors spm
         JOIN monitors m ON m.id = spm.monitor_id
        WHERE spm.status_page_id = $1 AND NOT m.paused
        ORDER BY spm.position`,
      [page.id],
    );
    const ids = monitors.map((m) => m.id);

    const [{ rows: daily }, { rows: incidents }] = await Promise.all([
      pool.query<DailyRow & { monitor_id: string }>(
        `SELECT monitor_id, to_char(day, 'YYYY-MM-DD') AS day, checks, failures
           FROM daily_stats
          WHERE monitor_id = ANY($1::uuid[]) AND day > (now() AT TIME ZONE 'utc')::date - $2::int`,
        [ids, DAILY_WINDOW_DAYS],
      ),
      pool.query<{ monitor_name: string; started_at: Date; resolved_at: Date | null; reason: string }>(
        `SELECT m.name AS monitor_name, i.started_at, i.resolved_at, i.reason
           FROM incidents i
           JOIN monitors m ON m.id = i.monitor_id
          WHERE i.monitor_id = ANY($1::uuid[])
            AND (i.started_at >= now() - make_interval(days => $2::int) OR i.resolved_at IS NULL)
          ORDER BY i.started_at DESC
          LIMIT $3`,
        [ids, INCIDENT_WINDOW_DAYS, MAX_INCIDENTS],
      ),
    ]);

    const today = new Date();
    const rowsByMonitor = new Map<string, DailyRow[]>();
    for (const row of daily) {
      const list = rowsByMonitor.get(row.monitor_id) ?? [];
      list.push(row);
      rowsByMonitor.set(row.monitor_id, list);
    }

    reply.header('cache-control', 'public, max-age=15');
    return {
      title: page.title,
      description: page.description,
      overall: overallStatus(monitors.map((m) => ({ status: m.status, hasOpenIncident: m.open_incident }))),
      generatedAt: today,
      monitors: monitors.map((m) => {
        const rows = rowsByMonitor.get(m.id) ?? [];
        return {
          name: m.name,
          status: m.status,
          uptime90d: uptimePercent(
            rows.reduce((sum, r) => sum + r.checks, 0),
            rows.reduce((sum, r) => sum + r.failures, 0),
          ),
          daily: buildDailySeries(rows, DAILY_WINDOW_DAYS, today),
        };
      }),
      incidents: incidents.map((i) => ({
        monitorName: i.monitor_name,
        startedAt: i.started_at,
        resolvedAt: i.resolved_at,
        reason: i.reason,
      })),
    };
  });
};
