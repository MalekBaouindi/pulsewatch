import http from 'node:http';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import type { Pool } from '../db/pool.js';

export interface WorkerMetrics {
  registry: Registry;
  checksTotal: Counter<'result'>;
  checkFailures: Counter<'reason'>;
  checkDuration: Histogram;
  incidentsOpened: Counter;
}

const MONITOR_STATUSES = ['up', 'down', 'pending', 'paused'] as const;

export function createWorkerMetrics(pool: Pool): WorkerMetrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });

  const checksTotal = new Counter({
    name: 'pulsewatch_checks_total',
    help: 'Checks executed, by result (ok or fail)',
    labelNames: ['result'] as const,
    registers: [registry],
  });
  // Seed label values so rate() works from the first scrape.
  checksTotal.inc({ result: 'ok' }, 0);
  checksTotal.inc({ result: 'fail' }, 0);

  const checkFailures = new Counter({
    name: 'pulsewatch_check_failures_total',
    help: 'Failed checks, by failure reason',
    labelNames: ['reason'] as const,
    registers: [registry],
  });
  const checkDuration = new Histogram({
    name: 'pulsewatch_check_duration_seconds',
    help: 'Wall-clock duration of a check in seconds',
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });
  const incidentsOpened = new Counter({
    name: 'pulsewatch_incidents_opened_total',
    help: 'Incidents opened',
    registers: [registry],
  });

  // Read from the database at scrape time so it is correct across several workers.
  new Gauge({
    name: 'pulsewatch_monitors',
    help: 'Monitors by status',
    labelNames: ['status'] as const,
    registers: [registry],
    async collect() {
      const { rows } = await pool.query<{ status: string; n: number }>(
        'SELECT status, count(*)::int AS n FROM monitors GROUP BY status',
      );
      const counts = new Map(rows.map((r) => [r.status, r.n]));
      this.reset();
      for (const status of MONITOR_STATUSES) this.set({ status }, counts.get(status) ?? 0);
    },
  });

  return { registry, checksTotal, checkFailures, checkDuration, incidentsOpened };
}

/** Minimal listener that serves only GET /metrics. */
export function startMetricsServer(registry: Registry, port: number, host = '0.0.0.0'): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url?.split('?')[0] === '/metrics') {
      registry
        .metrics()
        .then((text) => {
          res.writeHead(200, { 'content-type': registry.contentType });
          res.end(text);
        })
        .catch(() => {
          res.writeHead(500).end();
        });
      return;
    }
    res.writeHead(404).end();
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}
