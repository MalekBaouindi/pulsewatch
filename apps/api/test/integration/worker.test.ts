import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import { createWorker } from '../../src/worker/runner.js';
import { claimDueMonitors } from '../../src/worker/claim.js';
import { prune } from '../../src/worker/prune.js';
import { createWorkerMetrics } from '../../src/metrics/worker-metrics.js';
import { safeFetch } from '../../src/net/safe-fetch.js';
import { call, createHarness, register, startTarget, type Harness, type Session, type Target } from '../support/harness.js';

describe('worker', () => {
  let h: Harness;
  let target: Target;
  let s: Session;
  beforeAll(async () => {
    h = await createHarness();
    target = await startTarget();
  });
  afterAll(async () => {
    await target.close();
    await h.close();
  });
  beforeEach(async () => {
    await h.reset();
    target.setStatus(200);
    target.setHang(false);
    s = await register(h.app);
  });

  async function addMonitor(extra: object = {}): Promise<string> {
    const res = await call(h.app, s, 'POST', '/monitors', { name: 'Site', url: target.url, ...extra });
    return res.json().id;
  }
  const getMonitor = async (id: string) => (await call(h.app, s, 'GET', `/monitors/${id}`)).json();
  const makeDue = (id: string) =>
    h.pool.query("UPDATE monitors SET next_check_at = now() - interval '1 second' WHERE id = $1", [id]);
  const incidents = async (id: string) => (await call(h.app, s, 'GET', `/monitors/${id}/incidents`)).json();

  it('runs the first check right after creation and stores everything', async () => {
    const id = await addMonitor({ intervalSeconds: 60 });
    expect(await h.worker.tick()).toBe(1);

    const m = await getMonitor(id);
    expect(m).toMatchObject({ status: 'up', lastError: null, uptime24h: 100 });
    expect(m.lastResponseMs).toBeGreaterThan(0);
    expect(m.lastCheckedAt).toEqual(expect.any(String));

    const { rows: checks } = await h.pool.query('SELECT ok, status_code, response_ms, error FROM checks');
    expect(checks).toEqual([{ ok: true, status_code: 200, response_ms: m.lastResponseMs, error: null }]);
    const { rows: daily } = await h.pool.query('SELECT checks, failures, avg_response_ms FROM daily_stats');
    expect(daily).toEqual([{ checks: 1, failures: 0, avg_response_ms: m.lastResponseMs }]);

    // The next check is one interval away, so an immediate second tick finds nothing.
    expect(await h.worker.tick()).toBe(0);
    const { rows } = await h.pool.query(
      "SELECT next_check_at > now() + interval '50 seconds' AS later FROM monitors WHERE id = $1",
      [id],
    );
    expect(rows[0].later).toBe(true);
  });

  it('opens an incident after 2 consecutive failures and closes it on the first success', async () => {
    const id = await addMonitor();
    await h.worker.tick();
    expect((await getMonitor(id)).status).toBe('up');

    target.setStatus(503);
    await makeDue(id);
    await h.worker.tick();
    // One failure is not enough: still up, no incident, and a confirmation check is scheduled soon.
    expect(await getMonitor(id)).toMatchObject({ status: 'up', lastError: 'HTTP 503' });
    expect(await incidents(id)).toHaveLength(0);
    const { rows } = await h.pool.query(
      "SELECT next_check_at <= now() + interval '31 seconds' AS soon FROM monitors WHERE id = $1",
      [id],
    );
    expect(rows[0].soon).toBe(true);

    await makeDue(id);
    await h.worker.tick();
    expect(await getMonitor(id)).toMatchObject({ status: 'down', lastError: 'HTTP 503' });
    let list = await incidents(id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ reason: 'HTTP 503', resolvedAt: null, durationSeconds: null });

    // More failures do not open more incidents.
    await makeDue(id);
    await h.worker.tick();
    expect(await incidents(id)).toHaveLength(1);

    target.setStatus(200);
    await makeDue(id);
    await h.worker.tick();
    expect(await getMonitor(id)).toMatchObject({ status: 'up', lastError: null });
    list = await incidents(id);
    expect(list).toHaveLength(1);
    expect(list[0].resolvedAt).toEqual(expect.any(String));
    expect(list[0].durationSeconds).toBeGreaterThanOrEqual(0);
  });

  it('marks a new monitor down with the reason when its target never answers', async () => {
    target.setHang(true);
    const id = await addMonitor();
    await h.worker.tick(); // first failure (timeout)
    await makeDue(id);
    await h.worker.tick();
    const m = await getMonitor(id);
    expect(m).toMatchObject({ status: 'down', lastResponseMs: null });
    expect(m.lastError).toMatch(/Timed out/);
    expect((await incidents(id))[0].reason).toMatch(/Timed out/);
  }, 20_000);

  it('records DNS and connection failures with their reason', async () => {
    const dead = await startTarget();
    const deadUrl = dead.url;
    await dead.close();
    const id = await addMonitor({ url: deadUrl });
    await h.worker.tick();
    expect((await getMonitor(id)).lastError).toBe('Connection refused');
  });

  it('accumulates daily_stats with an exact running average', async () => {
    const id = await addMonitor();
    await h.worker.tick();
    await h.pool.query(
      `UPDATE daily_stats SET checks = 9, failures = 1, avg_response_ms = 100, response_ms_sum = 900, timed_checks = 9`,
    );
    await makeDue(id);
    target.setStatus(500);
    await h.worker.tick();
    const { rows } = await h.pool.query('SELECT checks, failures, avg_response_ms, timed_checks FROM daily_stats');
    expect(rows[0]).toMatchObject({ checks: 10, failures: 2, timed_checks: 10 });
    expect(rows[0].avg_response_ms).toBeGreaterThanOrEqual(90);
    expect(rows[0].avg_response_ms).toBeLessThan(110);
  });

  it('claims each due monitor once, even from concurrent claimers (SKIP LOCKED)', async () => {
    for (let i = 0; i < 12; i++) await addMonitor({ name: `m${i}` });
    const batches = await Promise.all([1, 2, 3, 4].map(() => claimDueMonitors(h.pool, 5)));
    const ids = batches.flat().map((m) => m.id);
    expect(ids).toHaveLength(12);
    expect(new Set(ids).size).toBe(12);
    expect(await claimDueMonitors(h.pool, 5)).toHaveLength(0);
  });

  it('leases claimed monitors so a crashed worker does not lose them', async () => {
    const id = await addMonitor();
    await claimDueMonitors(h.pool, 5); // claimed, then the worker "dies" before recording
    expect(await h.worker.tick()).toBe(0);
    await makeDue(id); // lease expires
    expect(await h.worker.tick()).toBe(1);
  });

  it('bounds concurrency', async () => {
    for (let i = 0; i < 6; i++) await addMonitor({ name: `m${i}` });
    let active = 0;
    let peak = 0;
    const worker = createWorker({
      pool: h.pool,
      concurrency: 2,
      logger: pino({ level: 'silent' }),
      check: async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 30));
        active--;
        return { ok: true, statusCode: 200, responseMs: 30, reason: null, error: null };
      },
    });
    expect(await worker.tick()).toBe(2);
    expect(peak).toBe(2);
  });

  it('the background loop picks up due monitors and stops cleanly', async () => {
    const id = await addMonitor();
    const worker = createWorker({
      pool: h.pool,
      concurrency: 5,
      logger: pino({ level: 'silent' }),
      pollIntervalMs: 20,
      pruneIntervalMs: 60_000,
      check: (url) => safeFetch(url, { allowPrivate: true }),
    });
    worker.start();
    try {
      await expect
        .poll(async () => (await getMonitor(id)).status, { timeout: 5000, interval: 50 })
        .toBe('up');
    } finally {
      await worker.stop();
    }
  });

  it('discards the result when the monitor was paused or retargeted while checking', async () => {
    const id = await addMonitor();
    const worker = createWorker({
      pool: h.pool,
      concurrency: 5,
      logger: pino({ level: 'silent' }),
      check: async () => {
        await call(h.app, s, 'PATCH', `/monitors/${id}`, { paused: true });
        return { ok: false, statusCode: 500, responseMs: 5, reason: 'bad_status', error: 'HTTP 500' };
      },
    });
    await worker.tick();
    expect(await getMonitor(id)).toMatchObject({ status: 'paused', lastError: null });
    const { rows } = await h.pool.query('SELECT count(*)::int AS n FROM checks');
    expect(rows[0].n).toBe(0);
  });

  it('prunes checks older than 30 days and daily stats older than 90 days only', async () => {
    const id = await addMonitor();
    await h.worker.tick();
    await h.pool.query(
      `INSERT INTO checks (monitor_id, checked_at, ok) VALUES
         ($1, now() - interval '31 days', true), ($1, now() - interval '29 days', true)`,
      [id],
    );
    await h.pool.query(
      `INSERT INTO daily_stats (monitor_id, day, checks, failures) VALUES
         ($1, (now() AT TIME ZONE 'utc')::date - 91, 5, 0),
         ($1, (now() AT TIME ZONE 'utc')::date - 89, 5, 0)`,
      [id],
    );
    const result = await prune(h.pool);
    expect(result).toEqual({ checks: 1, dailyStats: 1 });
    expect((await h.pool.query('SELECT count(*)::int AS n FROM checks')).rows[0].n).toBe(2);
    expect((await h.pool.query('SELECT count(*)::int AS n FROM daily_stats')).rows[0].n).toBe(2);
  });

  it('exports check metrics and the monitor gauge', async () => {
    const metrics = createWorkerMetrics(h.pool);
    const worker = createWorker({
      pool: h.pool,
      concurrency: 5,
      logger: pino({ level: 'silent' }),
      metrics,
      check: (url) => safeFetch(url, { allowPrivate: true }),
    });
    await addMonitor();
    await worker.tick();
    target.setStatus(500);
    const id = await addMonitor({ name: 'second' });
    await worker.tick();
    expect(id).toBeTruthy();

    const text = await metrics.registry.metrics();
    expect(text).toMatch(/pulsewatch_checks_total\{result="ok"\} 1/);
    expect(text).toMatch(/pulsewatch_checks_total\{result="fail"\} 1/);
    expect(text).toMatch(/pulsewatch_check_failures_total\{reason="bad_status"\} 1/);
    expect(text).toMatch(/pulsewatch_check_duration_seconds_count 2/);
    expect(text).toMatch(/pulsewatch_monitors\{status="up"\} 1/);
    expect(text).toMatch(/pulsewatch_monitors\{status="pending"\} 1/);
    expect(text).toMatch(/process_cpu_user_seconds_total/);
  });
});
