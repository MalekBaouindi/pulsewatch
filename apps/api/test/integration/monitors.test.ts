import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { call, createHarness, register, startTarget, type Harness, type Target } from '../support/harness.js';

describe('monitors', () => {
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

  const create = (s: Awaited<ReturnType<typeof register>>, extra: object = {}) =>
    call(h.app, s, 'POST', '/monitors', { name: 'Site', url: target.url, ...extra });

  it('requires a session on every monitor route', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    for (const [method, url] of [
      ['GET', '/monitors'],
      ['POST', '/monitors'],
      ['GET', `/monitors/${id}`],
      ['PATCH', `/monitors/${id}`],
      ['DELETE', `/monitors/${id}`],
      ['GET', `/monitors/${id}/checks`],
      ['GET', `/monitors/${id}/daily`],
      ['GET', `/monitors/${id}/incidents`],
      ['GET', '/status-page'],
      ['PUT', '/status-page'],
    ] as const) {
      const res = await call(h.app, null, method, url, method === 'GET' || method === 'DELETE' ? undefined : {});
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('creates a pending monitor that is due immediately, with the default interval', async () => {
    const s = await register(h.app);
    const res = await create(s);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      name: 'Site',
      url: target.url,
      intervalSeconds: 300,
      paused: false,
      status: 'pending',
      lastCheckedAt: null,
      lastResponseMs: null,
      lastError: null,
      uptime24h: null,
    });
    const { rows } = await h.pool.query('SELECT next_check_at <= now() AS due FROM monitors WHERE id = $1', [
      res.json().id,
    ]);
    expect(rows[0].due).toBe(true);
  });

  it('lists only my monitors', async () => {
    const a = await register(h.app);
    const b = await register(h.app);
    await create(a, { name: 'A1' });
    await create(a, { name: 'A2' });
    await create(b, { name: 'B1' });
    const list = (await call(h.app, a, 'GET', '/monitors')).json();
    expect(list.map((m: { name: string }) => m.name)).toEqual(['A1', 'A2']);
  });

  it('validates input with field errors', async () => {
    const s = await register(h.app);
    const res = await call(h.app, s, 'POST', '/monitors', {
      name: '',
      url: 'ftp://example.com',
      intervalSeconds: 7,
    });
    expect(res.statusCode).toBe(400);
    const { error } = res.json();
    expect(error.code).toBe('validation_error');
    expect(Object.keys(error.fields).sort()).toEqual(['intervalSeconds', 'name', 'url']);
    expect((await call(h.app, s, 'POST', '/monitors', { name: 'x', url: 'not a url' })).statusCode).toBe(400);
    expect(
      (await call(h.app, s, 'POST', '/monitors', { name: 'x'.repeat(81), url: target.url })).statusCode,
    ).toBe(400);
  });

  it('accepts the four allowed intervals only', async () => {
    const s = await register(h.app);
    for (const intervalSeconds of [60, 300, 600, 1800]) {
      expect((await create(s, { intervalSeconds })).statusCode).toBe(201);
    }
    expect((await create(s, { intervalSeconds: 30 })).statusCode).toBe(400);
  });

  it('rejects private targets with unsafe_target when the guard is on', async () => {
    const guarded = await createHarness({ config: { ALLOW_PRIVATE_TARGETS: 'false' } });
    try {
      const s = await register(guarded.app);
      for (const url of [
        'http://127.0.0.1:8080/',
        'http://localhost/',
        'http://169.254.169.254/latest/meta-data/',
        'http://10.0.0.1/',
        'http://[::1]/',
        'http://[::ffff:7f00:1]/',
      ]) {
        const res = await call(guarded.app, s, 'POST', '/monitors', { name: 'x', url });
        expect(res.statusCode, url).toBe(400);
        expect(res.json().error.code, url).toBe('unsafe_target');
      }
      const created = await call(guarded.app, s, 'POST', '/monitors', { name: 'ok', url: 'http://8.8.8.8/' });
      expect(created.statusCode).toBe(201);
      const patch = await call(guarded.app, s, 'PATCH', `/monitors/${created.json().id}`, {
        url: 'http://192.168.0.1/',
      });
      expect(patch.statusCode).toBe(400);
      expect(patch.json().error.code).toBe('unsafe_target');
    } finally {
      await guarded.close();
    }
  });

  it('enforces 20 monitors per account, per account', async () => {
    const s = await register(h.app);
    const other = await register(h.app);
    for (let i = 0; i < 20; i++) expect((await create(s, { name: `m${i}` })).statusCode).toBe(201);
    const over = await create(s, { name: 'one too many' });
    expect(over.statusCode).toBe(409);
    expect(over.json().error.code).toBe('limit_reached');
    expect((await create(other)).statusCode).toBe(201);
  });

  it('does not let concurrent creates slip past the limit', async () => {
    const s = await register(h.app);
    for (let i = 0; i < 18; i++) await create(s, { name: `m${i}` });
    const results = await Promise.all([1, 2, 3, 4, 5].map((i) => create(s, { name: `race${i}` })));
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(2);
    expect((await call(h.app, s, 'GET', '/monitors')).json()).toHaveLength(20);
  });

  it("answers 404 for another user's monitor on every route, and for unknown or malformed ids", async () => {
    const owner = await register(h.app);
    const intruder = await register(h.app);
    const id = (await create(owner)).json().id;
    const routes: Array<[string, string, object?]> = [
      ['GET', `/monitors/${id}`],
      ['PATCH', `/monitors/${id}`, { name: 'hijacked' }],
      ['DELETE', `/monitors/${id}`],
      ['GET', `/monitors/${id}/checks`],
      ['GET', `/monitors/${id}/daily`],
      ['GET', `/monitors/${id}/incidents`],
      ['GET', '/monitors/11111111-1111-4111-8111-111111111111'],
      ['GET', '/monitors/not-a-uuid'],
    ];
    for (const [method, url, payload] of routes) {
      const res = await call(h.app, intruder, method, url, payload);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    }
    expect((await call(h.app, owner, 'GET', `/monitors/${id}`)).json().name).toBe('Site');
  });

  it('edits fields', async () => {
    const s = await register(h.app);
    const id = (await create(s)).json().id;
    const res = await call(h.app, s, 'PATCH', `/monitors/${id}`, { name: 'Renamed', intervalSeconds: 60 });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: 'Renamed', intervalSeconds: 60 });
    expect((await call(h.app, s, 'PATCH', `/monitors/${id}`, { name: '' })).statusCode).toBe(400);
  });

  it('pauses and resumes, resuming checks promptly', async () => {
    const s = await register(h.app);
    const id = (await create(s)).json().id;
    await h.worker.tick();

    const paused = await call(h.app, s, 'PATCH', `/monitors/${id}`, { paused: true });
    expect(paused.json()).toMatchObject({ paused: true, status: 'paused' });

    // Paused monitors are not claimed, even when due.
    await h.pool.query('UPDATE monitors SET next_check_at = now() - interval \'1 minute\' WHERE id = $1', [id]);
    expect(await h.worker.tick()).toBe(0);

    const resumed = await call(h.app, s, 'PATCH', `/monitors/${id}`, { paused: false });
    expect(resumed.json()).toMatchObject({ paused: false, status: 'pending' });
    expect(await h.worker.tick()).toBe(1);
    expect((await call(h.app, s, 'GET', `/monitors/${id}`)).json().status).toBe('up');
  });

  it('changing the URL resets the status and checks again right away', async () => {
    const s = await register(h.app);
    const id = (await create(s)).json().id;
    await h.worker.tick();
    expect((await call(h.app, s, 'GET', `/monitors/${id}`)).json().status).toBe('up');

    const other = await startTarget();
    try {
      const res = await call(h.app, s, 'PATCH', `/monitors/${id}`, { url: other.url });
      expect(res.json()).toMatchObject({ url: other.url, status: 'pending', lastCheckedAt: null });
      expect(await h.worker.tick()).toBe(1);
    } finally {
      await other.close();
    }
  });

  it('deletes a monitor with its history and removes it from the status page', async () => {
    const s = await register(h.app);
    const id = (await create(s)).json().id;
    await h.worker.tick();
    await call(h.app, s, 'PUT', '/status-page', { slug: 'del-test', title: 'T', published: true, monitorIds: [id] });

    expect((await call(h.app, s, 'DELETE', `/monitors/${id}`)).statusCode).toBe(204);
    expect((await call(h.app, s, 'GET', `/monitors/${id}`)).statusCode).toBe(404);
    for (const table of ['checks', 'daily_stats', 'incidents', 'status_page_monitors']) {
      const { rows } = await h.pool.query(`SELECT count(*)::int AS n FROM ${table}`);
      expect(rows[0].n, table).toBe(0);
    }
    expect((await call(h.app, s, 'GET', '/status-page')).json().monitorIds).toEqual([]);
    expect((await call(h.app, s, 'DELETE', `/monitors/${id}`)).statusCode).toBe(404);
  });
});
