import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { call, createHarness, register, startTarget, type Harness, type Session, type Target } from '../support/harness.js';

describe('monitor history', () => {
  let h: Harness;
  let target: Target;
  let s: Session;
  let id: string;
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
    s = await register(h.app);
    id = (await call(h.app, s, 'POST', '/monitors', { name: 'Site', url: target.url })).json().id;
  });

  const seedCheck = (ago: string, ok: boolean, ms: number | null) =>
    h.pool.query(
      `INSERT INTO checks (monitor_id, checked_at, ok, status_code, response_ms, error)
       VALUES ($1, now() - $2::interval, $3, $4, $5, $6)`,
      [id, ago, ok, ok ? 200 : 500, ms, ok ? null : 'HTTP 500'],
    );

  describe('GET /monitors/:id/checks', () => {
    it('buckets 24h data by 5 minutes, averaging ok checks and flagging failed buckets', async () => {
      // Two checks in the same 5-minute bucket, one failing: ok=false, ms = average of the ok ones.
      await h.pool.query(
        `INSERT INTO checks (monitor_id, checked_at, ok, response_ms) VALUES
           ($1, date_trunc('hour', now()) - interval '2 hours' + interval '1 minute', true, 100),
           ($1, date_trunc('hour', now()) - interval '2 hours' + interval '2 minutes', true, 200),
           ($1, date_trunc('hour', now()) - interval '2 hours' + interval '3 minutes', false, 900),
           ($1, date_trunc('hour', now()) - interval '2 hours' + interval '7 minutes', false, NULL)`,
        [id],
      );
      const res = await call(h.app, s, 'GET', `/monitors/${id}/checks`);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.range).toBe('24h');
      expect(body.points).toHaveLength(2);
      expect(body.points[0]).toMatchObject({ ms: 150, ok: false });
      expect(body.points[1]).toMatchObject({ ms: null, ok: false });
      expect(new Date(body.points[0].t).getUTCMinutes() % 5).toBe(0);
    });

    it('applies the window and bucket size of each range', async () => {
      await seedCheck('2 hours', true, 50);
      await seedCheck('3 days', true, 60);
      await seedCheck('20 days', true, 70);
      await seedCheck('40 days', true, 80);
      const count = async (range: string) =>
        (await call(h.app, s, 'GET', `/monitors/${id}/checks?range=${range}`)).json();
      expect((await count('24h')).points).toHaveLength(1);
      expect((await count('7d')).points).toHaveLength(2);
      const month = await count('30d');
      expect(month.points).toHaveLength(3);
      expect(month.range).toBe('30d');
      expect(new Date(month.points[0].t).getUTCHours() % 6).toBe(0);
    });

    it('returns an empty series without data and rejects unknown ranges', async () => {
      expect((await call(h.app, s, 'GET', `/monitors/${id}/checks`)).json()).toEqual({ range: '24h', points: [] });
      const bad = await call(h.app, s, 'GET', `/monitors/${id}/checks?range=1y`);
      expect(bad.statusCode).toBe(400);
      expect(bad.json().error.code).toBe('validation_error');
    });
  });

  describe('GET /monitors/:id/daily', () => {
    it('always returns 90 entries, oldest first, with severities', async () => {
      await h.pool.query(
        `INSERT INTO daily_stats (monitor_id, day, checks, failures) VALUES
           ($1, (now() AT TIME ZONE 'utc')::date, 100, 0),
           ($1, (now() AT TIME ZONE 'utc')::date - 1, 100, 3),
           ($1, (now() AT TIME ZONE 'utc')::date - 2, 100, 40),
           ($1, (now() AT TIME ZONE 'utc')::date - 89, 10, 0),
           ($1, (now() AT TIME ZONE 'utc')::date - 90, 10, 0)`,
        [id],
      );
      const res = await call(h.app, s, 'GET', `/monitors/${id}/daily`);
      const days = res.json() as Array<{ date: string; checks: number; uptime: number | null; severity: string }>;
      expect(days).toHaveLength(90);
      expect(days.map((d) => d.date)).toEqual([...days.map((d) => d.date)].sort());
      expect(days[89]).toMatchObject({ checks: 100, uptime: 100, severity: 'operational' });
      expect(days[88]).toMatchObject({ uptime: 97, severity: 'degraded' });
      expect(days[87]).toMatchObject({ uptime: 60, severity: 'outage' });
      expect(days[86]).toMatchObject({ checks: 0, uptime: null, severity: 'nodata' });
      expect(days[0]).toMatchObject({ checks: 10, severity: 'operational' }); // day -89, day -90 excluded
      expect(days[0]?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('honours ?days and validates it', async () => {
      expect((await call(h.app, s, 'GET', `/monitors/${id}/daily?days=7`)).json()).toHaveLength(7);
      expect((await call(h.app, s, 'GET', `/monitors/${id}/daily?days=0`)).statusCode).toBe(400);
      expect((await call(h.app, s, 'GET', `/monitors/${id}/daily?days=91`)).statusCode).toBe(400);
      expect((await call(h.app, s, 'GET', `/monitors/${id}/daily?days=abc`)).statusCode).toBe(400);
    });
  });

  describe('GET /monitors/:id/incidents', () => {
    it('lists incidents newest first with durations, capped at 50', async () => {
      await h.pool.query(
        `INSERT INTO incidents (monitor_id, started_at, resolved_at, reason) VALUES
           ($1, now() - interval '3 days', now() - interval '3 days' + interval '90 seconds', 'Timed out after 10 s'),
           ($1, now() - interval '1 day', NULL, 'HTTP 503')`,
        [id],
      );
      const list = (await call(h.app, s, 'GET', `/monitors/${id}/incidents`)).json();
      expect(list).toHaveLength(2);
      expect(list[0]).toMatchObject({ reason: 'HTTP 503', resolvedAt: null, durationSeconds: null });
      expect(list[1]).toMatchObject({ reason: 'Timed out after 10 s', durationSeconds: 90 });
      expect(list[1].id).toEqual(expect.any(String));

      for (let i = 0; i < 60; i++) {
        await h.pool.query(
          `INSERT INTO incidents (monitor_id, started_at, resolved_at, reason)
           VALUES ($1, now() - ($2::int || ' hours')::interval, now() - ($2::int || ' hours')::interval, 'x')`,
          [id, 100 + i],
        );
      }
      expect((await call(h.app, s, 'GET', `/monitors/${id}/incidents`)).json()).toHaveLength(50);
    });
  });
});
