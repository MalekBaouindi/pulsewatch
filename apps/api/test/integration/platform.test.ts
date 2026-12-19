import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../../src/db/migrate.js';
import { startMetricsServer } from '../../src/metrics/worker-metrics.js';
import { createWorkerMetrics } from '../../src/metrics/worker-metrics.js';
import { call, createHarness, register, type Harness } from '../support/harness.js';

describe('platform endpoints', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());

  it('/api/health reports ok with the database up', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', db: 'up', uptimeSeconds: expect.any(Number) });
  });

  it('/api/health answers 503 when the database is unreachable', async () => {
    const broken = await createHarness();
    await broken.pool.end();
    const res = await broken.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('db_unreachable');
    await broken.app.close();
  });

  it('/metrics exposes default metrics and the HTTP duration histogram, outside /api', async () => {
    await h.app.inject({ method: 'GET', url: '/api/health' });
    await call(h.app, null, 'GET', '/auth/me');
    const res = await h.app.inject({ method: 'GET', url: '/metrics' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.body).toContain('process_cpu_user_seconds_total');
    expect(res.body).toMatch(/pulsewatch_http_request_duration_seconds_bucket\{[^}]*method="GET"[^}]*route="\/api\/health"[^}]*status="200"/);
    expect(res.body).toMatch(/route="\/api\/auth\/me"[^}]*status="401"/);
    expect((await h.app.inject({ method: 'GET', url: '/api/metrics' })).statusCode).toBe(404);
  });

  it('sets security headers', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('answers unknown routes with the contract error shape', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'not_found', message: 'Not found' } });
  });

  it('never leaks internals on unexpected errors', async () => {
    const s = await register(h.app);
    // Break the schema under the route so it fails with a raw database error.
    await h.pool.query('ALTER TABLE incidents RENAME TO incidents_tmp');
    const id = (await call(h.app, s, 'POST', '/monitors', { name: 'x', url: 'http://127.0.0.1:9/' })).json().id;
    const res = await call(h.app, s, 'GET', `/monitors/${id}/incidents`);
    await h.pool.query('ALTER TABLE incidents_tmp RENAME TO incidents');
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: { code: 'internal_error', message: 'Something went wrong' } });
    expect(res.body).not.toMatch(/relation|incidents|syntax|stack/i);
  });

  it('limits writes to 60 per minute per user while reads stay free and other users are unaffected', async () => {
    const limited = await createHarness({ rateLimits: { authMax: 10_000, writeMax: 60 } });
    try {
      const a = await register(limited.app);
      const b = await register(limited.app);
      let last = 0;
      for (let i = 0; i < 61; i++) {
        last = (await call(limited.app, a, 'POST', '/monitors', { name: 'x', url: 'not a url' })).statusCode;
        if (i < 60) expect(last).toBe(400);
      }
      expect(last).toBe(429);
      // Another write route shares the same per-user bucket.
      const put = await call(limited.app, a, 'PUT', '/status-page', { slug: 'abc', title: 't' });
      expect(put.statusCode).toBe(429);
      expect(put.json().error.code).toBe('rate_limited');
      expect((await call(limited.app, a, 'GET', '/monitors')).statusCode).toBe(200);
      expect((await call(limited.app, b, 'POST', '/monitors', { name: 'x', url: 'not a url' })).statusCode).toBe(400);
    } finally {
      await limited.close();
    }
  });

  it('CORS only allows the configured origin, with credentials', async () => {
    const withCors = await createHarness({ config: { CORS_ORIGIN: 'http://localhost:5173' } });
    try {
      const allowed = await withCors.app.inject({
        method: 'GET',
        url: '/api/health',
        headers: { origin: 'http://localhost:5173' },
      });
      expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
      expect(allowed.headers['access-control-allow-credentials']).toBe('true');
      const denied = await withCors.app.inject({ method: 'GET', url: '/api/health', headers: { origin: 'https://evil.example' } });
      expect(denied.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      await withCors.close();
    }
  });

  it('migrations are idempotent and tracked', async () => {
    expect(await migrate(h.pool)).toEqual([]);
    const { rows } = await h.pool.query('SELECT name FROM schema_migrations ORDER BY name');
    expect(rows.map((r) => r.name)).toEqual(['001_init.sql']);
  });

  it('the worker metrics listener serves /metrics only', async () => {
    const metrics = createWorkerMetrics(h.pool);
    const server = await startMetricsServer(metrics.registry, 0, '127.0.0.1');
    const { port } = server.address() as import('node:net').AddressInfo;
    try {
      const ok = await fetch(`http://127.0.0.1:${port}/metrics`);
      expect(ok.status).toBe(200);
      expect(await ok.text()).toContain('pulsewatch_checks_total');
      expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(404);
      expect((await fetch(`http://127.0.0.1:${port}/metrics`, { method: 'POST' })).status).toBe(404);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
