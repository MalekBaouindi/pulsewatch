import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PASSWORD,
  call,
  createHarness,
  register,
  startTarget,
  type Harness,
  type Session,
  type Target,
} from '../support/harness.js';
import { conformance, schemaErrors } from './openapi.js';

const UUID = '00000000-0000-4000-8000-000000000000';

/** Asserts status, then that the body conforms to the contract for `method specPath`. */
function expectContract(res: LightMyRequestResponse, status: number, specPath: string, method: string) {
  expect(res.statusCode, `${method} ${specPath} -> ${res.statusCode} ${res.body.slice(0, 200)}`).toBe(status);
  const result = conformance(res, specPath, method);
  expect(result.problems, `${method} ${specPath} (${status}) does not match the contract`).toEqual([]);
}

function expectError(res: LightMyRequestResponse, status: number, code: string) {
  expect(res.statusCode, res.body.slice(0, 200)).toBe(status);
  const body = res.json();
  expect(Object.keys(body)).toEqual(['error']);
  expect(body.error.code).toBe(code);
  expect(typeof body.error.message).toBe('string');
  expect(body.error.message.length).toBeGreaterThan(0);
  expect(conformance(res, '/health', 'get').problems).toEqual([]); // error envelope check only
}

describe('contract: schemas load', () => {
  it('rejects a value that violates a component schema (sanity check of the validator)', () => {
    expect(schemaErrors('User', { id: 'not-a-uuid', email: 'a@b.c' })).toMatch(/format/);
    expect(schemaErrors('Monitor', { id: UUID })).toMatch(/required/);
    expect(schemaErrors('Day', { date: '2026-01-01', checks: 1, uptime: null, severity: 'operational' })).toBeNull();
  });

  it('conformance() flags undocumented statuses, bad bodies and malformed error envelopes', () => {
    const fake = (statusCode: number, body: unknown) =>
      ({
        statusCode,
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json; charset=utf-8' },
        json: () => body,
      }) as unknown as LightMyRequestResponse;
    expect(conformance(fake(200, { status: 'ok', db: 'up', uptimeSeconds: 3 }), '/health', 'get').ok).toBe(true);
    expect(conformance(fake(200, { status: 'ok', db: 'up' }), '/health', 'get').ok).toBe(false);
    expect(conformance(fake(201, {}), '/health', 'get').ok).toBe(false);
    expect(conformance(fake(404, { error: { code: 'not_found', message: 'x' } }), '/health', 'get').ok).toBe(true);
    expect(conformance(fake(404, { message: 'x' }), '/health', 'get').ok).toBe(false);
    expect(conformance(fake(404, { error: { code: 'not_found' } }), '/health', 'get').ok).toBe(false);
  });
});

describe('contract: API conformance', () => {
  let h: Harness;
  let target: Target;
  beforeAll(async () => {
    h = await createHarness();
    target = await startTarget();
  });
  afterAll(async () => {
    await target.close();
    await h.close();
  });
  beforeEach(() => h.reset());

  const createMonitor = async (s: Session, name = 'Site', extra: Record<string, unknown> = {}) => {
    const res = await call(h.app, s, 'POST', '/monitors', { name, url: target.url, ...extra });
    expectContract(res, 201, '/monitors', 'post');
    return res.json() as { id: string };
  };

  describe('health', () => {
    it('GET /health conforms', async () => {
      expectContract(await call(h.app, null, 'GET', '/health'), 200, '/health', 'get');
    });
  });

  describe('auth', () => {
    it('register, me, logout, login conform and the cookie is cleared on logout', async () => {
      const email = `contract-${Date.now()}@example.com`;
      const reg = await h.app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password: PASSWORD } });
      expectContract(reg, 201, '/auth/register', 'post');
      expect(reg.json().email).toBe(email);
      const cookie = reg.cookies.find((c) => c.name === 'pw_session');
      expect(cookie?.httpOnly).toBe(true);
      const session: Session = { cookie: `pw_session=${cookie!.value}`, id: reg.json().id, email };

      expectContract(await call(h.app, session, 'GET', '/auth/me'), 200, '/auth/me', 'get');

      const out = await call(h.app, session, 'POST', '/auth/logout');
      expectContract(out, 204, '/auth/logout', 'post');
      const cleared = out.cookies.find((c) => c.name === 'pw_session');
      expect(cleared, 'logout must clear pw_session').toBeDefined();
      expect(cleared!.value).toBe('');

      const login = await h.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: PASSWORD } });
      expectContract(login, 200, '/auth/login', 'post');
      expect(login.cookies.some((c) => c.name === 'pw_session' && c.value !== '')).toBe(true);
    });

    it('error shapes: 400 validation, 401 bad credentials / no session, 409 duplicate', async () => {
      const weak = await h.app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { email: 'weak@example.com', password: 'short' },
      });
      expectError(weak, 400, 'validation_error');
      expect(weak.json().error.fields).toHaveProperty('password');

      const badEmail = await h.app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { email: 'not-an-email', password: PASSWORD },
      });
      expectError(badEmail, 400, 'validation_error');
      expect(badEmail.json().error.fields).toHaveProperty('email');

      const s = await register(h.app, 'dup@example.com');
      const dup = await h.app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { email: 'dup@example.com', password: PASSWORD },
      });
      expectError(dup, 409, 'email_taken');

      const wrong = await h.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: s.email, password: 'wrong password!!' },
      });
      expectError(wrong, 401, 'unauthorized');
      const unknown = await h.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'nobody@example.com', password: PASSWORD },
      });
      expectError(unknown, 401, 'unauthorized');
      expect(unknown.json().error.message).toBe(wrong.json().error.message); // no account enumeration

      expectError(await call(h.app, null, 'GET', '/auth/me'), 401, 'unauthorized');
      expectError(await call(h.app, null, 'GET', '/monitors'), 401, 'unauthorized');
      expectError(await call(h.app, null, 'GET', '/status-page'), 401, 'unauthorized');
    });
  });

  describe('monitors', () => {
    it('create, list, get, patch, delete conform', async () => {
      const s = await register(h.app);
      const created = await createMonitor(s, 'My site', { intervalSeconds: 60 });
      const body = created as unknown as Record<string, unknown>;
      expect(body).toMatchObject({ name: 'My site', url: target.url, intervalSeconds: 60, paused: false, status: 'pending' });
      expect(body.lastCheckedAt).toBeNull();
      expect(body.uptime24h).toBeNull();

      const defaulted = await call(h.app, s, 'POST', '/monitors', { name: 'Default', url: target.url });
      expectContract(defaulted, 201, '/monitors', 'post');
      expect(defaulted.json().intervalSeconds).toBe(300); // contract default

      const list = await call(h.app, s, 'GET', '/monitors');
      expectContract(list, 200, '/monitors', 'get');
      expect(list.json()).toHaveLength(2);

      expectContract(await call(h.app, s, 'GET', `/monitors/${created.id}`, undefined), 200, '/monitors/{id}', 'get');

      const patched = await call(h.app, s, 'PATCH', `/monitors/${created.id}`, { name: 'Renamed', paused: true });
      expectContract(patched, 200, '/monitors/{id}', 'patch');
      expect(patched.json()).toMatchObject({ name: 'Renamed', paused: true, status: 'paused' });

      const resumed = await call(h.app, s, 'PATCH', `/monitors/${created.id}`, { paused: false, intervalSeconds: 600 });
      expectContract(resumed, 200, '/monitors/{id}', 'patch');
      expect(resumed.json()).toMatchObject({ paused: false, intervalSeconds: 600 });
      expect(resumed.json().status).not.toBe('paused');

      expectContract(await call(h.app, s, 'DELETE', `/monitors/${created.id}`), 204, '/monitors/{id}', 'delete');
      expectError(await call(h.app, s, 'GET', `/monitors/${created.id}`), 404, 'not_found');
    });

    it('a checked monitor reports lastCheckedAt, lastResponseMs and uptime24h in contract types', async () => {
      const s = await register(h.app);
      const { id } = await createMonitor(s);
      expect(await h.worker.tick()).toBe(1);
      const res = await call(h.app, s, 'GET', `/monitors/${id}`);
      expectContract(res, 200, '/monitors/{id}', 'get');
      const m = res.json();
      expect(m.status).toBe('up');
      expect(typeof m.lastCheckedAt).toBe('string');
      expect(Number.isInteger(m.lastResponseMs)).toBe(true);
      expect(m.uptime24h).toBe(100);
      expect(m.lastError).toBeNull();

      target.setStatus(500);
      try {
        await h.pool.query('UPDATE monitors SET next_check_at = now() WHERE id = $1', [id]);
        await h.worker.tick();
        const failing = await call(h.app, s, 'GET', `/monitors/${id}`);
        expectContract(failing, 200, '/monitors/{id}', 'get');
        expect(failing.json().lastError).toEqual(expect.any(String));
      } finally {
        target.setStatus(200);
      }
    });

    it('rejects invalid input with 400 validation_error and field messages', async () => {
      const s = await register(h.app);
      const cases: Array<[Record<string, unknown>, string]> = [
        [{ name: '', url: target.url }, 'name'],
        [{ name: 'x'.repeat(81), url: target.url }, 'name'],
        [{ name: 'ok', url: 'ftp://example.com/' }, 'url'],
        [{ name: 'ok', url: 'not a url' }, 'url'],
        [{ name: 'ok', url: target.url, intervalSeconds: 5 }, 'intervalSeconds'],
        [{ url: target.url }, 'name'],
      ];
      for (const [payload, field] of cases) {
        const res = await call(h.app, s, 'POST', '/monitors', payload);
        expectError(res, 400, 'validation_error');
        expect(res.json().error.fields, JSON.stringify(payload)).toHaveProperty(field);
      }
      expectError(await call(h.app, s, 'PATCH', `/monitors/${UUID}`, { intervalSeconds: 7 }), 400, 'validation_error');
    });

    it('enforces the limit of 20 monitors with 409 limit_reached', async () => {
      const s = await register(h.app);
      for (let i = 0; i < 20; i++) {
        const res = await call(h.app, s, 'POST', '/monitors', { name: `m${i}`, url: target.url });
        expect(res.statusCode, `monitor #${i + 1}`).toBe(201);
      }
      const over = await call(h.app, s, 'POST', '/monitors', { name: 'one too many', url: target.url });
      expectError(over, 409, 'limit_reached');
      const list = await call(h.app, s, 'GET', '/monitors');
      expect(list.json()).toHaveLength(20);
      for (const m of list.json()) expect(schemaErrors('Monitor', m)).toBeNull();
      // deleting one frees a slot, and another account is unaffected
      await call(h.app, s, 'DELETE', `/monitors/${list.json()[0].id}`);
      expect((await call(h.app, s, 'POST', '/monitors', { name: 'again', url: target.url })).statusCode).toBe(201);
      const other = await register(h.app);
      expect((await call(h.app, other, 'POST', '/monitors', { name: 'free', url: target.url })).statusCode).toBe(201);
    });

    it('unknown and malformed ids are 404 not_found', async () => {
      const s = await register(h.app);
      for (const id of [UUID, 'not-a-uuid']) {
        for (const [method, suffix] of [
          ['GET', ''],
          ['PATCH', ''],
          ['DELETE', ''],
          ['GET', '/checks'],
          ['GET', '/daily'],
          ['GET', '/incidents'],
        ] as const) {
          const res = await call(h.app, s, method, `/monitors/${id}${suffix}`, method === 'PATCH' ? { name: 'x' } : undefined);
          expectError(res, 404, 'not_found');
        }
      }
      expectError(await call(h.app, s, 'GET', '/does-not-exist'), 404, 'not_found');
    });
  });

  describe('SSRF protection', () => {
    it('rejects private and internal targets with 400 unsafe_target (create and patch)', async () => {
      const strict = await createHarness({ config: { ALLOW_PRIVATE_TARGETS: 'false' } });
      try {
        const s = await register(strict.app);
        const unsafe = [
          'http://127.0.0.1/',
          'http://127.0.0.1:8080/health',
          'http://localhost/',
          'http://10.0.0.5/',
          'http://192.168.1.1/',
          'http://169.254.169.254/latest/meta-data/',
          'http://[::1]/',
          'http://0.0.0.0/',
        ];
        for (const url of unsafe) {
          const res = await call(strict.app, s, 'POST', '/monitors', { name: 'x', url });
          expectError(res, 400, 'unsafe_target');
          expect(res.json().error.fields, url).toHaveProperty('url');
        }
        expect((await call(strict.app, s, 'GET', '/monitors')).json()).toEqual([]);

        // a monitor created while private targets were allowed cannot be re-pointed at an internal address
        await strict.pool.query(
          `INSERT INTO monitors (user_id, name, url, interval_seconds) VALUES ($1, 'seed', 'https://example.com/', 300)`,
          [s.id],
        );
        const [{ id }] = (await call(strict.app, s, 'GET', '/monitors')).json();
        expectError(await call(strict.app, s, 'PATCH', `/monitors/${id}`, { url: 'http://127.0.0.1/' }), 400, 'unsafe_target');
      } finally {
        await strict.close();
      }
    });
  });

  describe('history endpoints', () => {
    it('checks, daily and incidents conform for a monitor with data', async () => {
      const s = await register(h.app);
      const { id } = await createMonitor(s);
      await h.worker.tick(); // a real check lands in `checks`
      await h.pool.query(
        `INSERT INTO daily_stats (monitor_id, day, checks, failures) VALUES
           ($1, (now() AT TIME ZONE 'utc')::date - 1, 100, 3),
           ($1, (now() AT TIME ZONE 'utc')::date - 2, 100, 40)
         ON CONFLICT DO NOTHING`,
        [id],
      );
      await h.pool.query(
        `INSERT INTO incidents (monitor_id, started_at, resolved_at, reason) VALUES
           ($1, now() - interval '3 days', now() - interval '3 days' + interval '90 seconds', 'Timed out after 10 s'),
           ($1, now() - interval '1 hour', NULL, 'HTTP 503')`,
        [id],
      );
      await h.pool.query(
        `INSERT INTO checks (monitor_id, checked_at, ok, status_code, response_ms, error) VALUES
           ($1, now() - interval '3 hours', false, 500, NULL, 'HTTP 500')`,
        [id],
      );

      for (const range of ['24h', '7d', '30d']) {
        const res = await call(h.app, s, 'GET', `/monitors/${id}/checks?range=${range}`);
        expectContract(res, 200, '/monitors/{id}/checks', 'get');
        expect(res.json().range).toBe(range);
      }
      const series = (await call(h.app, s, 'GET', `/monitors/${id}/checks`)).json();
      expect(series.range).toBe('24h');
      expect(series.points.length).toBeGreaterThanOrEqual(2);
      expect(series.points.some((p: { ok: boolean; ms: number | null }) => !p.ok && p.ms === null)).toBe(true);

      const daily = await call(h.app, s, 'GET', `/monitors/${id}/daily`);
      expectContract(daily, 200, '/monitors/{id}/daily', 'get');
      const days = daily.json() as Array<{ date: string }>;
      expect(days).toHaveLength(90);
      expect(days.map((d) => d.date)).toEqual([...days.map((d) => d.date)].sort());
      const seven = await call(h.app, s, 'GET', `/monitors/${id}/daily?days=7`);
      expectContract(seven, 200, '/monitors/{id}/daily', 'get');
      expect(seven.json()).toHaveLength(7);
      expectError(await call(h.app, s, 'GET', `/monitors/${id}/daily?days=91`), 400, 'validation_error');
      expectError(await call(h.app, s, 'GET', `/monitors/${id}/checks?range=1y`), 400, 'validation_error');

      const incidents = await call(h.app, s, 'GET', `/monitors/${id}/incidents`);
      expectContract(incidents, 200, '/monitors/{id}/incidents', 'get');
      const list = incidents.json();
      expect(list).toHaveLength(2);
      expect(list[0].reason).toBe('HTTP 503'); // newest first
      expect(list[0]).toMatchObject({ resolvedAt: null, durationSeconds: null });
      expect(list[1].durationSeconds).toBe(90);
    });

    it('an empty history is still a valid response', async () => {
      const s = await register(h.app);
      const { id } = await createMonitor(s);
      expectContract(await call(h.app, s, 'GET', `/monitors/${id}/checks`), 200, '/monitors/{id}/checks', 'get');
      const daily = await call(h.app, s, 'GET', `/monitors/${id}/daily`);
      expectContract(daily, 200, '/monitors/{id}/daily', 'get');
      expect(daily.json().every((d: { severity: string }) => d.severity === 'nodata')).toBe(true);
      const inc = await call(h.app, s, 'GET', `/monitors/${id}/incidents`);
      expectContract(inc, 200, '/monitors/{id}/incidents', 'get');
      expect(inc.json()).toEqual([]);
    });
  });

  describe('status page', () => {
    it('GET is 404 before creation; PUT creates, replaces and orders monitors; GET conforms', async () => {
      const s = await register(h.app);
      expectError(await call(h.app, s, 'GET', '/status-page'), 404, 'not_found');

      const a = await createMonitor(s, 'A');
      const b = await createMonitor(s, 'B');
      const put = await call(h.app, s, 'PUT', '/status-page', {
        slug: 'contract-demo',
        title: 'Contract demo',
        description: 'All my services',
        published: true,
        monitorIds: [b.id, a.id],
      });
      expectContract(put, 200, '/status-page', 'put');
      expect(put.json()).toMatchObject({
        slug: 'contract-demo',
        title: 'Contract demo',
        description: 'All my services',
        published: true,
        monitorIds: [b.id, a.id],
      });

      const get = await call(h.app, s, 'GET', '/status-page');
      expectContract(get, 200, '/status-page', 'get');
      expect(get.json()).toEqual(put.json());

      const minimal = await call(h.app, s, 'PUT', '/status-page', { slug: 'contract-demo', title: 'Only title' });
      expectContract(minimal, 200, '/status-page', 'put');
      expect(minimal.json()).toMatchObject({ description: '', published: false, monitorIds: [] }); // contract defaults
      expect(minimal.json().id).toBe(put.json().id); // replaced, not duplicated
    });

    it('validates input (400), rejects foreign monitors (400) and duplicate slugs (409 slug_taken)', async () => {
      const s = await register(h.app);
      const other = await register(h.app);
      const theirs = await createMonitor(other, 'theirs');

      for (const slug of ['ab', 'Has Space', '-leading', 'x'.repeat(41), 'under_score']) {
        const res = await call(h.app, s, 'PUT', '/status-page', { slug, title: 'T' });
        expectError(res, 400, 'validation_error');
        expect(res.json().error.fields, slug).toHaveProperty('slug');
      }
      expectError(await call(h.app, s, 'PUT', '/status-page', { slug: 'valid-slug', title: '' }), 400, 'validation_error');
      expectError(
        await call(h.app, s, 'PUT', '/status-page', { slug: 'valid-slug', title: 'T', description: 'x'.repeat(281) }),
        400,
        'validation_error',
      );
      const foreign = await call(h.app, s, 'PUT', '/status-page', { slug: 'valid-slug', title: 'T', monitorIds: [theirs.id] });
      expectError(foreign, 400, 'validation_error');
      expect(foreign.json().error.fields).toHaveProperty('monitorIds');
      expectError(await call(h.app, s, 'GET', '/status-page'), 404, 'not_found'); // nothing was saved

      expectContract(await call(h.app, other, 'PUT', '/status-page', { slug: 'taken-slug', title: 'Mine' }), 200, '/status-page', 'put');
      const clash = await call(h.app, s, 'PUT', '/status-page', { slug: 'taken-slug', title: 'Also mine' });
      expectError(clash, 409, 'slug_taken');
    });

    it('public endpoint: 404 when unknown or unpublished, 200 conforming when published, without leaking monitor URLs', async () => {
      const s = await register(h.app);
      const a = await createMonitor(s, 'Marketing site');
      const b = await createMonitor(s, 'API');
      await h.worker.tick();
      await h.pool.query(
        `INSERT INTO daily_stats (monitor_id, day, checks, failures) VALUES ($1, (now() AT TIME ZONE 'utc')::date - 1, 100, 2)
         ON CONFLICT DO NOTHING`,
        [a.id],
      );
      await h.pool.query(
        `INSERT INTO incidents (monitor_id, started_at, resolved_at, reason) VALUES ($1, now() - interval '2 days', now() - interval '2 days' + interval '5 minutes', 'HTTP 503')`,
        [b.id],
      );

      expectError(await call(h.app, null, 'GET', '/public/status/nothing-here'), 404, 'not_found');

      const draft = await call(h.app, s, 'PUT', '/status-page', {
        slug: 'public-demo',
        title: 'Public demo',
        description: 'Status of my stuff',
        published: false,
        monitorIds: [a.id, b.id],
      });
      expect(draft.statusCode).toBe(200);
      expectError(await call(h.app, null, 'GET', '/public/status/public-demo'), 404, 'not_found');

      const published = await call(h.app, s, 'PUT', '/status-page', {
        slug: 'public-demo',
        title: 'Public demo',
        description: 'Status of my stuff',
        published: true,
        monitorIds: [a.id, b.id],
      });
      expect(published.statusCode).toBe(200);

      const pub = await call(h.app, null, 'GET', '/public/status/public-demo');
      expectContract(pub, 200, '/public/status/{slug}', 'get');
      const body = pub.json();
      expect(body.title).toBe('Public demo');
      expect(body.description).toBe('Status of my stuff');
      expect(['operational', 'degraded', 'outage']).toContain(body.overall);
      expect(body.monitors.map((m: { name: string }) => m.name)).toEqual(['Marketing site', 'API']);
      for (const m of body.monitors) {
        expect(Object.keys(m).sort()).toEqual(['daily', 'name', 'status', 'uptime90d']);
        expect(m.daily).toHaveLength(90);
        expect(m.daily.map((d: { date: string }) => d.date)).toEqual(m.daily.map((d: { date: string }) => d.date).sort());
      }
      expect(body.incidents).toHaveLength(1);
      expect(Object.keys(body.incidents[0]).sort()).toEqual(['monitorName', 'reason', 'resolvedAt', 'startedAt']);
      expect(Object.keys(body).sort()).toEqual(['description', 'generatedAt', 'incidents', 'monitors', 'overall', 'title']);

      const raw = pub.body;
      expect(raw).not.toContain(target.url);
      expect(raw).not.toContain('127.0.0.1');
      expect(raw).not.toContain(a.id);
      expect(raw).not.toContain(b.id);
      expect(raw).not.toContain(s.id);
      expect(raw).not.toContain(s.email);

      // slugs are case-insensitive for lookup; unpublishing takes the page down again
      expect((await call(h.app, null, 'GET', '/public/status/PUBLIC-DEMO')).statusCode).toBe(200);
      await call(h.app, s, 'PUT', '/status-page', { slug: 'public-demo', title: 'Public demo', published: false });
      expectError(await call(h.app, null, 'GET', '/public/status/public-demo'), 404, 'not_found');
    });

    it('a published page with no monitors is valid and operational', async () => {
      const s = await register(h.app);
      await call(h.app, s, 'PUT', '/status-page', { slug: 'empty-page', title: 'Empty', published: true });
      const res = await call(h.app, null, 'GET', '/public/status/empty-page');
      expectContract(res, 200, '/public/status/{slug}', 'get');
      expect(res.json()).toMatchObject({ overall: 'operational', monitors: [], incidents: [] });
    });

    it('paused monitors are left off the public page', async () => {
      const s = await register(h.app);
      const a = await createMonitor(s, 'Live');
      const b = await createMonitor(s, 'Paused one');
      await call(h.app, s, 'PATCH', `/monitors/${b.id}`, { paused: true });
      await call(h.app, s, 'PUT', '/status-page', { slug: 'paused-test', title: 'T', published: true, monitorIds: [a.id, b.id] });
      const res = await call(h.app, null, 'GET', '/public/status/paused-test');
      expectContract(res, 200, '/public/status/{slug}', 'get');
      expect(res.json().monitors.map((m: { name: string }) => m.name)).toEqual(['Live']);
    });
  });

  describe('ownership isolation', () => {
    it('user B cannot read, change, delete or publish user A resources', async () => {
      const alice = await register(h.app);
      const bob = await register(h.app);
      const { id } = await createMonitor(alice, 'Alice private');
      await call(h.app, alice, 'PUT', '/status-page', { slug: 'alice-page', title: 'Alice', published: true, monitorIds: [id] });

      expect((await call(h.app, bob, 'GET', '/monitors')).json()).toEqual([]);
      for (const [method, suffix] of [
        ['GET', ''],
        ['PATCH', ''],
        ['DELETE', ''],
        ['GET', '/checks'],
        ['GET', '/daily'],
        ['GET', '/incidents'],
      ] as const) {
        const res = await call(h.app, bob, method, `/monitors/${id}${suffix}`, method === 'PATCH' ? { name: 'pwned' } : undefined);
        expectError(res, 404, 'not_found'); // indistinguishable from a missing monitor
      }
      expectError(await call(h.app, bob, 'GET', '/status-page'), 404, 'not_found');
      const hijack = await call(h.app, bob, 'PUT', '/status-page', { slug: 'bob-page', title: 'Bob', monitorIds: [id] });
      expectError(hijack, 400, 'validation_error');

      // Alice's data is untouched
      const mine = await call(h.app, alice, 'GET', `/monitors/${id}`);
      expectContract(mine, 200, '/monitors/{id}', 'get');
      expect(mine.json().name).toBe('Alice private');
      expect((await call(h.app, alice, 'GET', '/status-page')).json().slug).toBe('alice-page');
    });

    it('a session for a deleted user is rejected', async () => {
      const s = await register(h.app);
      await h.pool.query('DELETE FROM users WHERE id = $1', [s.id]);
      expectError(await call(h.app, s, 'GET', '/auth/me'), 401, 'unauthorized');
    });
  });
});
