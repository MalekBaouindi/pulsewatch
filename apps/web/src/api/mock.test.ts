import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi as api, resetMock } from './mock';
import { ApiError } from './types';
import type { Monitor, Range } from './types';

async function expectApiError(p: Promise<unknown>, status: number, code: string, field?: string) {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ApiError);
  const err = e as ApiError;
  expect({ status: err.status, code: err.code }).toEqual({ status, code });
  if (field) expect(Object.keys(err.fields)).toContain(field);
  return err;
}

const signIn = () => api.login({ email: 'dev@example.com', password: 'a-long-enough-password' });
const find = async (name: string): Promise<Monitor> => {
  const m = (await api.listMonitors()).find((x) => x.name === name);
  if (!m) throw new Error(`seed monitor ${name} missing`);
  return m;
};

beforeEach(() => {
  resetMock();
});

describe('mock API: auth', () => {
  it('rejects every private endpoint with 401 when signed out', async () => {
    await expectApiError(api.me(), 401, 'unauthorized');
    await expectApiError(api.listMonitors(), 401, 'unauthorized');
    await expectApiError(api.createMonitor({ name: 'a', url: 'https://a.dev' }), 401, 'unauthorized');
    await expectApiError(api.getStatusPage(), 401, 'unauthorized');
    await expectApiError(api.saveStatusPage({ slug: 'abc', title: 't' }), 401, 'unauthorized');
  });

  it('login creates a session that me() returns, logout ends it', async () => {
    const u = await signIn();
    expect(u.email).toBe('dev@example.com');
    expect(u.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await api.me()).toEqual(u);
    await api.logout();
    await expectApiError(api.me(), 401, 'unauthorized');
  });

  it('gives the same user id for the same email', async () => {
    const a = await api.login({ email: 'x@example.com', password: 'whatever-pass' });
    const b = await api.login({ email: 'x@example.com', password: 'whatever-pass' });
    expect(a.id).toBe(b.id);
  });

  it('login failures: wrong password (401) and missing fields (400)', async () => {
    await expectApiError(api.login({ email: 'a@b.co', password: 'wrong-password' }), 401, 'invalid_credentials');
    await expectApiError(api.login({ email: '', password: 'x' }), 400, 'validation_error');
  });

  it('register validates email and password and reports field errors', async () => {
    await expectApiError(api.register({ email: 'nope', password: 'long-enough-password' }), 400, 'validation_error', 'email');
    await expectApiError(api.register({ email: 'a@b.co', password: 'short' }), 400, 'validation_error', 'password');
    await expectApiError(api.register({ email: 'a@b.co', password: 'x'.repeat(129) }), 400, 'validation_error', 'password');
    await expectApiError(api.register({ email: 'taken@example.com', password: 'long-enough-password' }), 409, 'email_taken');
    await expectApiError(api.register({ email: 'TAKEN@Example.com', password: 'long-enough-password' }), 409, 'email_taken');
  });

  it('a new account starts empty and signed in', async () => {
    const u = await api.register({ email: 'new@example.com', password: 'long-enough-password' });
    expect((await api.me()).id).toBe(u.id);
    expect(await api.listMonitors()).toEqual([]);
    await expectApiError(api.getStatusPage(), 404, 'not_found');
  });

  it('health needs no session', async () => {
    expect(await api.health()).toMatchObject({ status: 'ok', db: 'up' });
  });
});

describe('mock API: seed data', () => {
  it('has a believable mix of statuses', async () => {
    await signIn();
    const list = await api.listMonitors();
    expect(list).toHaveLength(6);
    const by = Object.fromEntries(list.map((m) => [m.name, m]));
    expect(by['Checkout']).toMatchObject({ status: 'down', paused: false });
    expect(by['Checkout']!.lastError).toMatch(/HTTP 503/);
    expect(by['Checkout']!.lastResponseMs).toBeNull();
    expect(by['Staging']).toMatchObject({ status: 'paused', paused: true });
    expect(by['Marketing site']).toMatchObject({ status: 'up', lastError: null });
    expect(by['Marketing site']!.lastResponseMs).toBeGreaterThan(0);
    for (const m of list) {
      expect(m.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(new Date(m.createdAt).getTime()).toBeLessThan(Date.now());
      if (m.uptime24h != null) {
        expect(m.uptime24h).toBeGreaterThanOrEqual(0);
        expect(m.uptime24h).toBeLessThanOrEqual(100);
      }
    }
  });

  it('is stable across calls (ids do not change)', async () => {
    await signIn();
    const a = (await api.listMonitors()).map((m) => m.id);
    const b = (await api.listMonitors()).map((m) => m.id);
    expect(a).toEqual(b);
  });
});

describe('mock API: monitor CRUD roundtrip', () => {
  beforeEach(async () => {
    await signIn();
  });

  it('create -> get -> list (newest first) -> edit -> delete', async () => {
    const created = await api.createMonitor({ name: '  My service  ', url: 'https://service.example.com/health', intervalSeconds: 600 });
    expect(created).toMatchObject({ name: 'My service', url: 'https://service.example.com/health', intervalSeconds: 600, paused: false, status: 'pending', lastCheckedAt: null, uptime24h: null });
    expect(await api.getMonitor(created.id)).toMatchObject({ id: created.id, name: 'My service' });
    expect((await api.listMonitors())[0]!.id).toBe(created.id);
    expect(await api.listMonitors()).toHaveLength(7);

    const edited = await api.updateMonitor(created.id, { name: 'Renamed', url: 'https://other.example.com', intervalSeconds: 60 });
    expect(edited).toMatchObject({ id: created.id, name: 'Renamed', url: 'https://other.example.com', intervalSeconds: 60 });
    expect(await api.getMonitor(created.id)).toMatchObject({ name: 'Renamed', intervalSeconds: 60 });

    await api.deleteMonitor(created.id);
    await expectApiError(api.getMonitor(created.id), 404, 'not_found');
    expect(await api.listMonitors()).toHaveLength(6);
  });

  it('defaults the interval to 5 minutes', async () => {
    expect((await api.createMonitor({ name: 'a', url: 'https://a.dev' })).intervalSeconds).toBe(300);
  });

  it('persists to localStorage so a reload keeps changes', async () => {
    const m = await api.createMonitor({ name: 'Persisted', url: 'https://p.dev' });
    const stored = JSON.parse(localStorage.getItem('pulsewatch-mock-v1') as string) as { monitors: { id: string }[] };
    expect(stored.monitors.map((x) => x.id)).toContain(m.id);
  });

  it('partial patch only changes the given fields', async () => {
    const m = await find('Docs');
    const after = await api.updateMonitor(m.id, { name: 'Docs v2' });
    expect(after).toMatchObject({ name: 'Docs v2', url: m.url, intervalSeconds: m.intervalSeconds });
  });

  it('answers 404 for unknown ids on every per-monitor endpoint', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    await expectApiError(api.getMonitor(id), 404, 'not_found');
    await expectApiError(api.updateMonitor(id, { name: 'x' }), 404, 'not_found');
    await expectApiError(api.deleteMonitor(id), 404, 'not_found');
    await expectApiError(api.getSeries(id, '24h'), 404, 'not_found');
    await expectApiError(api.getDaily(id), 404, 'not_found');
    await expectApiError(api.getIncidents(id), 404, 'not_found');
  });

  describe('validation', () => {
    it('requires a name of 1 to 80 characters', async () => {
      await expectApiError(api.createMonitor({ name: '', url: 'https://a.dev' }), 400, 'validation_error', 'name');
      await expectApiError(api.createMonitor({ name: '   ', url: 'https://a.dev' }), 400, 'validation_error', 'name');
      await expectApiError(api.createMonitor({ name: 'x'.repeat(81), url: 'https://a.dev' }), 400, 'validation_error', 'name');
      await api.createMonitor({ name: 'x'.repeat(80), url: 'https://a.dev' });
    });
    it('requires a valid http(s) URL and reports it on the url field', async () => {
      await expectApiError(api.createMonitor({ name: 'a', url: 'example.com' }), 400, 'validation_error', 'url');
      await expectApiError(api.createMonitor({ name: 'a', url: 'ftp://example.com' }), 400, 'validation_error', 'url');
      await expectApiError(api.createMonitor({ name: 'a', url: 'javascript:alert(1)' }), 400, 'validation_error', 'url');
      await expectApiError(api.createMonitor({ name: 'a', url: undefined as unknown as string }), 400, 'validation_error', 'url');
    });
    it('does not create anything when validation fails', async () => {
      await api.createMonitor({ name: '', url: 'https://a.dev' }).catch(() => {});
      expect(await api.listMonitors()).toHaveLength(6);
    });
  });

  describe('unsafe_target (SSRF guard)', () => {
    it.each([
      'http://localhost/',
      'http://localhost:3000/x',
      'http://app.localhost/',
      'http://127.0.0.1/',
      'http://127.1.2.3:8080/',
      'http://0.0.0.0/',
      'http://10.0.0.5/',
      'http://192.168.1.10/',
      'http://172.16.0.1/',
      'http://172.31.255.255/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/',
      'http://db.internal/',
      'http://printer.local/',
      'http://2130706433/', // decimal form of 127.0.0.1, normalised by URL()
      'http://0x7f.1/', // hex form
    ])('rejects %s on create', async (url) => {
      await expectApiError(api.createMonitor({ name: 'x', url }), 400, 'unsafe_target');
    });
    it.each(['https://example.com', 'https://172.32.0.1/', 'https://172.15.0.1/', 'https://11.0.0.1/', 'https://localhost.example.com/', 'https://notlocalhost.com'])('accepts public-looking %s', async (url) => {
      await expect(api.createMonitor({ name: 'x', url })).resolves.toMatchObject({ url });
    });
    it('also guards edits', async () => {
      const m = await find('Docs');
      await expectApiError(api.updateMonitor(m.id, { url: 'http://127.0.0.1/' }), 400, 'unsafe_target');
      expect((await api.getMonitor(m.id)).url).toBe(m.url);
    });
    // KNOWN GAP (mock only): a trailing dot makes `localhost.` slip past the host pattern in PRIVATE_HOST
    // (mock.ts, regex anchored with `^localhost$`). The real API must resolve DNS and check the IP.
    // Suggested fix: strip one trailing dot from u.hostname before testing.
    it('rejects a trailing-dot localhost', async () => {
      await expectApiError(api.createMonitor({ name: 'x', url: 'http://localhost./' }), 400, 'unsafe_target');
    });
    it('error message mentions private networks so the form can show it verbatim', async () => {
      const e = await expectApiError(api.createMonitor({ name: 'x', url: 'http://10.0.0.1' }), 400, 'unsafe_target');
      expect(e.message).toMatch(/private or internal network/i);
    });
  });

  describe('limit_reached', () => {
    it('allows 20 monitors and rejects the 21st with 409', async () => {
      const have = (await api.listMonitors()).length;
      for (let i = have; i < 20; i++) await api.createMonitor({ name: `m${i}`, url: `https://m${i}.example.com` });
      expect(await api.listMonitors()).toHaveLength(20);
      const e = await expectApiError(api.createMonitor({ name: 'one too many', url: 'https://x.example.com' }), 409, 'limit_reached');
      expect(e.message).toMatch(/limit of 20/);
      // deleting one frees a slot
      await api.deleteMonitor((await api.listMonitors())[0]!.id);
      await expect(api.createMonitor({ name: 'fits now', url: 'https://x.example.com' })).resolves.toBeDefined();
    });
  });

  it('validation runs before the limit check', async () => {
    for (let i = 6; i < 20; i++) await api.createMonitor({ name: `m${i}`, url: `https://m${i}.example.com` });
    await expectApiError(api.createMonitor({ name: 'x', url: 'ftp://nope' }), 400, 'validation_error');
  });

  // BUG (mock.ts updateMonitor, ~line 355): fields are applied one by one, so a patch whose later field is
  // invalid (e.g. a good name + a private URL) rejects with 400 but has ALREADY renamed the monitor in
  // memory (and the next persist() saves it). A real API is atomic. Suggested fix: validate all of
  // name/url first, then assign.
  it('rejects an invalid patch atomically (nothing changes)', async () => {
    const m = await find('Docs');
    await expectApiError(api.updateMonitor(m.id, { name: 'Half applied', url: 'http://localhost/' }), 400, 'unsafe_target');
    expect((await api.getMonitor(m.id)).name).toBe(m.name);
  });
});

describe('mock API: pause and resume', () => {
  beforeEach(async () => {
    await signIn();
  });

  it('pausing freezes the monitor and resuming brings it back', async () => {
    const m = await find('Marketing site');
    expect(m.status).toBe('up');
    const paused = await api.updateMonitor(m.id, { paused: true });
    expect(paused).toMatchObject({ paused: true, status: 'paused', lastResponseMs: null, lastError: null });
    expect(paused.lastCheckedAt).not.toBeNull();
    const resumed = await api.updateMonitor(m.id, { paused: false });
    expect(resumed).toMatchObject({ paused: false, status: 'up' });
  });

  it('pausing a down monitor shows paused, not down; resuming shows down again', async () => {
    const m = await find('Checkout');
    expect(m.status).toBe('down');
    expect((await api.updateMonitor(m.id, { paused: true })).status).toBe('paused');
    expect((await api.updateMonitor(m.id, { paused: false })).status).toBe('down');
  });

  it('setting paused to its current value is a no-op (keeps the original pause time)', async () => {
    const m = await find('Staging');
    const again = await api.updateMonitor(m.id, { paused: true });
    expect(again.lastCheckedAt).toBe(m.lastCheckedAt);
  });

  it('a paused monitor stops producing chart points', async () => {
    const m = await find('Marketing site');
    await api.updateMonitor(m.id, { paused: true });
    const s = await api.getSeries(m.id, '24h');
    expect(new Date(s.points.at(-1)!.t).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('paused monitors do not count towards the public banner', async () => {
    const list = await api.listMonitors();
    const checkout = list.find((m) => m.name === 'Checkout')!;
    await api.updateMonitor(checkout.id, { paused: true });
    await api.saveStatusPage({ slug: 'only-checkout', title: 'T', published: true, monitorIds: [checkout.id] });
    const pub = await api.getPublicStatus('only-checkout');
    expect(pub.overall).toBe('operational');
    expect(pub.monitors[0]!.status).toBe('pending'); // paused is shown as pending publicly
  });
});

describe('mock API: series, daily, incidents', () => {
  beforeEach(async () => {
    await signIn();
  });

  it.each<[Range, number]>([
    ['24h', 288],
    ['7d', 168],
    ['30d', 120],
  ])('series %s is ordered, bucketed and capped at %i points', async (range, max) => {
    const m = await find('Public API');
    const s = await api.getSeries(m.id, range);
    expect(s.range).toBe(range);
    expect(s.points.length).toBeGreaterThan(0);
    expect(s.points.length).toBeLessThanOrEqual(max);
    const ts = s.points.map((p) => Date.parse(p.t));
    expect(ts).toEqual([...ts].sort((a, b) => a - b));
    for (const p of s.points) {
      expect(typeof p.ok).toBe('boolean');
      if (p.ms != null) expect(p.ms).toBeGreaterThan(0);
    }
  });

  it('a down monitor shows failing buckets for its outage', async () => {
    const m = await find('Checkout');
    const s = await api.getSeries(m.id, '24h');
    // the last bucket is still filling up, so look at the full ones before it
    expect(s.points.at(-2)!.ok).toBe(false);
    expect(s.points.at(-3)!.ok).toBe(false);
  });

  // BUG (mock.ts buildSeries, the `ok` line, ~line 168): for the bucket that is still in progress the failure
  // threshold is compared with the whole bucket, so during the first ~150 s of every 5-minute window a monitor
  // that has been down for 20+ minutes gets a last point with ok=true (and ms=null, i.e. a gap with no red
  // shading). The chart's newest point then disagrees with the "Down" badge. Suggested fix: use the elapsed
  // part of the bucket, `const span = Math.min(step, now - t)`, and `ok = down < Math.min(span, threshold)`.
  it('the in-progress bucket of a down monitor is not ok, even right after the bucket starts', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-19T10:00:20Z')); // 20 s into a 5-minute bucket
      resetMock();
      await signIn();
      const m = await find('Checkout');
      expect(m.status).toBe('down');
      const s = await api.getSeries(m.id, '24h');
      expect(s.points.at(-1)!.ok).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a monitor created just now has no historical points, and a mostly empty daily strip', async () => {
    const m = await api.createMonitor({ name: 'Brand new', url: 'https://new.example.com' });
    expect((await api.getSeries(m.id, '30d')).points.length).toBeLessThanOrEqual(2);
    const days = await api.getDaily(m.id);
    expect(days).toHaveLength(90);
    expect(days.every((d) => d.severity === 'nodata' && d.checks === 0 && d.uptime == null)).toBe(true);
    expect(await api.getIncidents(m.id)).toEqual([]);
  });

  it('daily has one entry per UTC day, ending today, with severities consistent with uptime', async () => {
    const m = await find('Public API');
    const days = await api.getDaily(m.id);
    expect(days).toHaveLength(90);
    expect(days.at(-1)!.date).toBe(new Date().toISOString().slice(0, 10));
    expect(new Set(days.map((d) => d.date)).size).toBe(90);
    for (const d of days) {
      if (d.uptime == null) {
        expect(d.severity).toBe('nodata');
        continue;
      }
      expect(d.checks).toBeGreaterThan(0);
      const expected = d.uptime >= 99.5 ? 'operational' : d.uptime >= 95 ? 'degraded' : 'outage';
      expect(d.severity).toBe(expected);
    }
  });

  it('daily honours the days argument', async () => {
    const m = await find('Docs');
    expect(await api.getDaily(m.id, 7)).toHaveLength(7);
    expect(await api.getDaily(m.id, 30)).toHaveLength(30);
  });

  it('incidents are newest first, with durations; the ongoing one has no resolvedAt', async () => {
    const m = await find('Checkout');
    const inc = await api.getIncidents(m.id);
    expect(inc.length).toBeGreaterThan(1);
    const starts = inc.map((i) => Date.parse(i.startedAt));
    expect(starts).toEqual([...starts].sort((a, b) => b - a));
    const ongoing = inc.filter((i) => i.resolvedAt == null);
    expect(ongoing).toHaveLength(1);
    expect(ongoing[0]!.reason).toMatch(/503/);
    expect(ongoing[0]!.durationSeconds).toBeGreaterThan(0);
    for (const i of inc.filter((x) => x.resolvedAt)) expect(i.durationSeconds).toBe(Math.round((Date.parse(i.resolvedAt!) - Date.parse(i.startedAt)) / 1000));
  });

  it('chart, strip and incidents agree: a monitor with a past outage has a degraded or outage day', async () => {
    const m = await find('Public API');
    const [days, inc] = await Promise.all([api.getDaily(m.id), api.getIncidents(m.id)]);
    expect(inc.length).toBeGreaterThan(0);
    expect(days.some((d) => d.severity !== 'operational' && d.severity !== 'nodata')).toBe(true);
  });
});

describe('mock API: status page', () => {
  beforeEach(async () => {
    await signIn();
  });
  const ids = async (...names: string[]) => Promise.all(names.map(async (n) => (await find(n)).id));

  it('is 404 until one is saved', async () => {
    await expectApiError(api.getStatusPage(), 404, 'not_found');
  });

  it('save -> get roundtrip, defaulting to an unpublished page with no services', async () => {
    const saved = await api.saveStatusPage({ slug: 'my-status', title: '  My Status  ' });
    expect(saved).toMatchObject({ slug: 'my-status', title: 'My Status', description: '', published: false, monitorIds: [] });
    expect(await api.getStatusPage()).toEqual(saved);
  });

  it('keeps its id across saves', async () => {
    const a = await api.saveStatusPage({ slug: 'my-status', title: 'A' });
    const b = await api.saveStatusPage({ slug: 'my-status-2', title: 'B' });
    expect(b.id).toBe(a.id);
  });

  it('unpublished pages are 404 publicly, published pages are visible without a session', async () => {
    await api.saveStatusPage({ slug: 'my-status', title: 'Hello', description: 'Desc', published: false, monitorIds: await ids('Docs') });
    await expectApiError(api.getPublicStatus('my-status'), 404, 'not_found');
    await api.saveStatusPage({ slug: 'my-status', title: 'Hello', description: 'Desc', published: true, monitorIds: await ids('Docs') });
    await api.logout();
    const pub = await api.getPublicStatus('my-status');
    expect(pub).toMatchObject({ title: 'Hello', description: 'Desc', overall: 'operational' });
    expect(pub.monitors.map((m) => m.name)).toEqual(['Docs']);
  });

  it('unknown slugs are 404', async () => {
    await expectApiError(api.getPublicStatus('does-not-exist'), 404, 'not_found');
    await api.saveStatusPage({ slug: 'my-status', title: 'Hello', published: true });
    await expectApiError(api.getPublicStatus('other-slug'), 404, 'not_found');
  });

  it('never leaks monitor URLs or ids to the public', async () => {
    await api.saveStatusPage({ slug: 'my-status', title: 'Hello', published: true, monitorIds: await ids('Public API', 'Checkout') });
    const pub = await api.getPublicStatus('my-status');
    const json = JSON.stringify(pub);
    expect(json).not.toContain('acme.dev');
    expect(json).not.toContain('"id"');
    expect(Object.keys(pub.monitors[0]!).sort()).toEqual(['daily', 'name', 'status', 'uptime90d']);
  });

  it('overall banner follows the selected services: partial outage when one of two is down', async () => {
    await api.saveStatusPage({ slug: 'mixed', title: 'T', published: true, monitorIds: await ids('Public API', 'Checkout') });
    const pub = await api.getPublicStatus('mixed');
    expect(pub.overall).toBe('degraded');
    expect(pub.monitors.map((m) => m.status)).toEqual(['up', 'down']);
    expect(pub.incidents.some((i) => i.monitorName === 'Checkout' && i.resolvedAt == null)).toBe(true);
  });

  it('is a major outage when the only selected service is down', async () => {
    await api.saveStatusPage({ slug: 'bad', title: 'T', published: true, monitorIds: await ids('Checkout') });
    expect((await api.getPublicStatus('bad')).overall).toBe('outage');
  });

  it('only includes your own monitors (unknown ids are dropped)', async () => {
    const saved = await api.saveStatusPage({ slug: 'mine', title: 'T', published: true, monitorIds: [...(await ids('Docs')), '00000000-0000-4000-8000-000000000000'] });
    expect(saved.monitorIds).toHaveLength(1);
  });

  it('removes a deleted monitor from the status page', async () => {
    const [docs, api1] = await ids('Docs', 'Public API');
    await api.saveStatusPage({ slug: 'mine', title: 'T', published: true, monitorIds: [docs!, api1!] });
    await api.deleteMonitor(docs!);
    expect((await api.getStatusPage()).monitorIds).toEqual([api1]);
    expect((await api.getPublicStatus('mine')).monitors.map((m) => m.name)).toEqual(['Public API']);
  });

  it('the public daily strip always has 90 days and a weighted 90-day uptime', async () => {
    await api.saveStatusPage({ slug: 'mine', title: 'T', published: true, monitorIds: await ids('Public API') });
    const [m] = (await api.getPublicStatus('mine')).monitors;
    expect(m!.daily).toHaveLength(90);
    expect(m!.uptime90d).toBeGreaterThan(90);
    expect(m!.uptime90d).toBeLessThanOrEqual(100);
  });

  describe('slug_taken', () => {
    it.each(['demo', 'status', 'acme', 'admin', 'api', 'app', 'pulsewatch', 'example'])('rejects reserved/taken slug "%s" with 409', async (slug) => {
      await expectApiError(api.saveStatusPage({ slug, title: 'T' }), 409, 'slug_taken');
    });
    it('does not store anything when the slug is taken', async () => {
      await api.saveStatusPage({ slug: 'demo', title: 'T' }).catch(() => {});
      await expectApiError(api.getStatusPage(), 404, 'not_found');
    });
    it('lets you keep re-saving your own slug and switch to another free one', async () => {
      await api.saveStatusPage({ slug: 'mine-1', title: 'T' });
      await expect(api.saveStatusPage({ slug: 'mine-1', title: 'T2' })).resolves.toMatchObject({ title: 'T2' });
      await expect(api.saveStatusPage({ slug: 'mine-2', title: 'T2' })).resolves.toMatchObject({ slug: 'mine-2' });
    });
    it('checks format before availability (a bad and taken slug is a validation error)', async () => {
      await expectApiError(api.saveStatusPage({ slug: 'Demo', title: 'T' }), 400, 'validation_error', 'slug');
    });
  });

  describe('validation', () => {
    it('reports slug, title and description errors per field', async () => {
      const e = await expectApiError(api.saveStatusPage({ slug: 'A', title: '', description: 'd'.repeat(281) }), 400, 'validation_error');
      expect(Object.keys(e.fields).sort()).toEqual(['description', 'slug', 'title']);
    });
    it.each(['ab', '-abc', 'ABC', 'a b c', 'a'.repeat(41), ''])('rejects slug %j', async (slug) => {
      await expectApiError(api.saveStatusPage({ slug, title: 'T' }), 400, 'validation_error', 'slug');
    });
    it('accepts the length limits exactly', async () => {
      await expect(api.saveStatusPage({ slug: 'a'.repeat(40), title: 't'.repeat(80), description: 'd'.repeat(280) })).resolves.toBeDefined();
      await expectApiError(api.saveStatusPage({ slug: 'abc', title: 't'.repeat(81) }), 400, 'validation_error', 'title');
    });
    // BUG (mock.ts saveStatusPage, ~line 421): the title check uses the untrimmed string, so "   " passes
    // and is then stored as "" (title.trim()). The client form (validateName) trims, so the two disagree and
    // the public page falls back to "Untitled status page". Suggested fix: `const title = (input.title ?? '').trim()`
    // and validate that.
    it('rejects a whitespace-only title', async () => {
      await expectApiError(api.saveStatusPage({ slug: 'abc', title: '   ' }), 400, 'validation_error', 'title');
    });
  });
});

describe('mock API: demo status page (/s/demo)', () => {
  it('is public (no session) and always published', async () => {
    const pub = await api.getPublicStatus('demo');
    expect(pub.title).toBe('Acme Cloud Status');
    expect(pub.monitors.map((m) => m.name)).toEqual(['Web app', 'REST API', 'Authentication', 'Background jobs', 'Docs & CDN']);
    expect(pub.overall).toBe('operational');
    for (const m of pub.monitors) {
      expect(m.status).toBe('up');
      expect(m.daily).toHaveLength(90);
      expect(m.uptime90d).toBeGreaterThan(95);
    }
  });
  it('shows recent incidents (14 days), newest first, all resolved', async () => {
    const { incidents } = await api.getPublicStatus('demo');
    expect(incidents.length).toBeGreaterThan(0);
    const starts = incidents.map((i) => Date.parse(i.startedAt));
    expect(starts).toEqual([...starts].sort((a, b) => b - a));
    for (const i of incidents) {
      expect(Date.now() - Date.parse(i.startedAt)).toBeLessThanOrEqual(14 * 86_400_000);
      expect(i.resolvedAt).toBeTruthy();
    }
  });
  it('cannot be shadowed by a user page', async () => {
    await api.login({ email: 'a@example.com', password: 'whatever-long-pw' });
    await expectApiError(api.saveStatusPage({ slug: 'demo', title: 'Hijack', published: true }), 409, 'slug_taken');
    expect((await api.getPublicStatus('demo')).title).toBe('Acme Cloud Status');
  });
});
