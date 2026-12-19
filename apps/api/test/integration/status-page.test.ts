import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { call, createHarness, register, startTarget, type Harness, type Session, type Target } from '../support/harness.js';

describe('status page', () => {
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
    s = await register(h.app);
  });

  const addMonitor = async (name: string, owner: Session = s) =>
    (await call(h.app, owner, 'POST', '/monitors', { name, url: target.url })).json().id as string;
  const publicPage = (slug: string) => h.app.inject({ method: 'GET', url: `/api/public/status/${slug}` });
  const makeDue = () => h.pool.query("UPDATE monitors SET next_check_at = now() - interval '1 second'");

  describe('settings', () => {
    it('answers 404 until a page is created', async () => {
      const res = await call(h.app, s, 'GET', '/status-page');
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    });

    it('creates then replaces the page, keeping the monitor order', async () => {
      const [a, b, c] = [await addMonitor('A'), await addMonitor('B'), await addMonitor('C')];
      const created = await call(h.app, s, 'PUT', '/status-page', {
        slug: 'my-page',
        title: 'My services',
        description: 'Status of everything',
        published: true,
        monitorIds: [c, a],
      });
      expect(created.statusCode).toBe(200);
      expect(created.json()).toEqual({
        id: expect.any(String),
        slug: 'my-page',
        title: 'My services',
        description: 'Status of everything',
        published: true,
        monitorIds: [c, a],
      });

      const replaced = await call(h.app, s, 'PUT', '/status-page', { slug: 'my-page', title: 'Renamed', monitorIds: [b, a, a] });
      expect(replaced.json()).toMatchObject({
        id: created.json().id,
        title: 'Renamed',
        description: '',
        published: false,
        monitorIds: [b, a],
      });
      expect((await call(h.app, s, 'GET', '/status-page')).json()).toEqual(replaced.json());
    });

    it('validates slug, title and description', async () => {
      for (const body of [
        { slug: 'ab', title: 'T' },
        { slug: '-bad', title: 'T' },
        { slug: 'has_underscore', title: 'T' },
        { slug: 'x'.repeat(41), title: 'T' },
        { slug: 'good-slug', title: '' },
        { slug: 'good-slug', title: 'T', description: 'x'.repeat(281) },
        { slug: 'good-slug', title: 'T', monitorIds: ['nope'] },
      ]) {
        const res = await call(h.app, s, 'PUT', '/status-page', body);
        expect(res.statusCode, JSON.stringify(body)).toBe(400);
        expect(res.json().error.code).toBe('validation_error');
      }
    });

    it('answers 409 slug_taken when another user owns the slug, but lets me keep my own', async () => {
      const other = await register(h.app);
      await call(h.app, other, 'PUT', '/status-page', { slug: 'taken-slug', title: 'Theirs' });
      const res = await call(h.app, s, 'PUT', '/status-page', { slug: 'taken-slug', title: 'Mine' });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('slug_taken');
      expect((await call(h.app, s, 'GET', '/status-page')).statusCode).toBe(404);

      expect((await call(h.app, s, 'PUT', '/status-page', { slug: 'my-own', title: 'Mine' })).statusCode).toBe(200);
      expect((await call(h.app, s, 'PUT', '/status-page', { slug: 'my-own', title: 'Mine again' })).statusCode).toBe(200);
    });

    it("refuses another user's monitors and leaves the page unchanged", async () => {
      const other = await register(h.app);
      const foreign = await addMonitor('Foreign', other);
      const res = await call(h.app, s, 'PUT', '/status-page', { slug: 'sneaky', title: 'T', monitorIds: [foreign] });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.fields.monitorIds).toBeDefined();
      expect((await call(h.app, s, 'GET', '/status-page')).statusCode).toBe(404);
    });
  });

  describe('public endpoint', () => {
    it('shows only name, status, uptime, daily and incidents, with no URL or identifier', async () => {
      const id = await addMonitor('Website');
      await call(h.app, s, 'PUT', '/status-page', {
        slug: 'public-one',
        title: 'Acme status',
        description: 'Live status',
        published: true,
        monitorIds: [id],
      });
      await h.worker.tick();

      const res = await publicPage('public-one');
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toContain('max-age');
      const body = res.json();
      expect(body).toMatchObject({ title: 'Acme status', description: 'Live status', overall: 'operational' });
      expect(Object.keys(body).sort()).toEqual(['description', 'generatedAt', 'incidents', 'monitors', 'overall', 'title']);
      expect(body.monitors).toHaveLength(1);
      expect(Object.keys(body.monitors[0]).sort()).toEqual(['daily', 'name', 'status', 'uptime90d']);
      expect(body.monitors[0]).toMatchObject({ name: 'Website', status: 'up', uptime90d: 100 });
      expect(body.monitors[0].daily).toHaveLength(90);
      expect(body.monitors[0].daily[89]).toMatchObject({ checks: 1, severity: 'operational' });

      const raw = res.body;
      expect(raw).not.toContain(target.url);
      expect(raw).not.toContain('127.0.0.1');
      expect(raw).not.toContain(id);
      expect(raw).not.toContain(s.id);
    });

    it('works without authentication and is case-insensitive on the slug', async () => {
      await call(h.app, s, 'PUT', '/status-page', { slug: 'open-page', title: 'T', published: true });
      expect((await publicPage('OPEN-PAGE')).statusCode).toBe(200);
      expect((await publicPage('open-page')).json().monitors).toEqual([]);
    });

    it('answers 404 for unknown and unpublished slugs', async () => {
      await call(h.app, s, 'PUT', '/status-page', { slug: 'draft-page', title: 'T', published: false });
      for (const slug of ['draft-page', 'does-not-exist', 'x']) {
        const res = await publicPage(slug);
        expect(res.statusCode, slug).toBe(404);
        expect(res.json().error.code).toBe('not_found');
      }
    });

    it('never shows a monitor that is not selected for the page', async () => {
      const shown = await addMonitor('Shown');
      await addMonitor('Hidden');
      await call(h.app, s, 'PUT', '/status-page', { slug: 'select-page', title: 'T', published: true, monitorIds: [shown] });
      const body = (await publicPage('select-page')).json();
      expect(body.monitors.map((m: { name: string }) => m.name)).toEqual(['Shown']);
      expect(JSON.stringify(body)).not.toContain('Hidden');
    });

    it('keeps the chosen order and leaves paused monitors off the page', async () => {
      const [a, b, c] = [await addMonitor('A'), await addMonitor('B'), await addMonitor('C')];
      await call(h.app, s, 'PUT', '/status-page', { slug: 'order-page', title: 'T', published: true, monitorIds: [c, a, b] });
      await call(h.app, s, 'PATCH', `/monitors/${a}`, { paused: true });
      const body = (await publicPage('order-page')).json();
      expect(body.monitors.map((m: { name: string }) => m.name)).toEqual(['C', 'B']);
    });

    it('reports outage with incidents when a monitor is down, then recovers', async () => {
      const up = await addMonitor('Up one');
      const flaky = await addMonitor('Flaky');
      await call(h.app, s, 'PUT', '/status-page', {
        slug: 'outage-page',
        title: 'T',
        published: true,
        monitorIds: [up, flaky],
      });
      await h.worker.tick();
      expect((await publicPage('outage-page')).json().overall).toBe('operational');

      target.setStatus(500);
      await h.pool.query('UPDATE monitors SET url = $2 WHERE id = $1', [
        flaky,
        target.url.replace('127.0.0.1', 'localhost'),
      ]);
      await makeDue();
      await h.worker.tick();
      await makeDue();
      await h.worker.tick();

      const down = (await publicPage('outage-page')).json();
      expect(down.overall).toBe('outage');
      expect(down.monitors.map((m: { status: string }) => m.status)).toEqual(['down', 'down']);
      expect(down.incidents).toHaveLength(2);
      expect(down.incidents[0]).toMatchObject({ reason: 'HTTP 500', resolvedAt: null });
      expect(Object.keys(down.incidents[0]).sort()).toEqual(['monitorName', 'reason', 'resolvedAt', 'startedAt']);
      expect(down.monitors[0].daily[89].severity).not.toBe('operational');

      target.setStatus(200);
      await makeDue();
      await h.worker.tick();
      const recovered = (await publicPage('outage-page')).json();
      expect(recovered.overall).toBe('operational');
      expect(recovered.incidents.every((i: { resolvedAt: string | null }) => i.resolvedAt)).toBe(true);
    });

    it('is degraded while a monitor is still pending', async () => {
      const id = await addMonitor('New');
      await call(h.app, s, 'PUT', '/status-page', { slug: 'pending-page', title: 'T', published: true, monitorIds: [id] });
      const body = (await publicPage('pending-page')).json();
      expect(body.overall).toBe('degraded');
      expect(body.monitors[0]).toMatchObject({ status: 'pending', uptime90d: null });
    });

    it('only lists incidents from the last 14 days (open ones always) and at most 20', async () => {
      const id = await addMonitor('Old');
      await call(h.app, s, 'PUT', '/status-page', { slug: 'inc-page', title: 'T', published: true, monitorIds: [id] });
      await h.pool.query(
        `INSERT INTO incidents (monitor_id, started_at, resolved_at, reason)
         VALUES ($1, now() - interval '20 days', now() - interval '19 days', 'too old')`,
        [id],
      );
      for (let i = 0; i < 25; i++) {
        await h.pool.query(
          `INSERT INTO incidents (monitor_id, started_at, resolved_at, reason)
           VALUES ($1, now() - ($2::int || ' hours')::interval, now() - ($2::int || ' hours')::interval + interval '1 minute', 'recent')`,
          [id, i + 1],
        );
      }
      const body = (await publicPage('inc-page')).json();
      expect(body.incidents).toHaveLength(20);
      expect(body.incidents.some((i: { reason: string }) => i.reason === 'too old')).toBe(false);
    });
  });
});
