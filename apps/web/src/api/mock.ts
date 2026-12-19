/**
 * In-browser fake of the PulseWatch API (VITE_MOCK=1). It implements the same `Api` interface as the
 * HTTP client and returns data shaped exactly like contracts/openapi.yaml: bucketed series, 90 daily
 * entries, incidents, a public demo page at /s/demo. State lives in memory and localStorage.
 *
 * Everything is derived from per-monitor "outage" windows, so the chart, the 90-day strip, the
 * incidents list and the current status always agree with each other.
 */
import { computeOverall, severityFromUptime, averageUptime } from '../lib/status';
import { SLUG_RE } from '../lib/validation';
import type {
  Api,
  Credentials,
  Day,
  Incident,
  Monitor,
  MonitorInput,
  MonitorPatch,
  MonitorStatus,
  PublicStatus,
  Range,
  Series,
  SeriesPoint,
  StatusPage,
  StatusPageInput,
  User,
} from './types';
import { ApiError } from './types';

const STATE_KEY = 'pulsewatch-mock-v1';
const SESSION_KEY = 'pulsewatch-mock-session';
const DAY = 86_400_000;
const MIN = 60_000;
const MAX_MONITORS = 20;
const TAKEN_SLUGS = new Set(['demo', 'status', 'acme', 'pulsewatch', 'example', 'admin', 'api', 'app']);
const REASONS = ['HTTP 503 Service Unavailable', 'HTTP 502 Bad Gateway', 'timeout after 10s', 'connection refused', 'DNS lookup failed (ENOTFOUND)', 'TLS handshake failed', 'HTTP 500 Internal Server Error'];

interface Outage {
  start: number;
  /** null while it is still ongoing */
  end: number | null;
  reason: string;
}
interface MockMonitor {
  id: string;
  name: string;
  url: string;
  intervalSeconds: number;
  paused: boolean;
  pausedAt?: number;
  createdAt: number;
  seed: number;
  baseMs: number;
  outages: Outage[];
}
interface MockState {
  monitors: MockMonitor[];
  statusPage: StatusPage | null;
}

// ---------- deterministic randomness -----------------------------------------------------------
function hash(a: number, b: number): number {
  let h = (a ^ Math.imul(b | 0, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function fakeUuid(key: string): string {
  let a = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) a = Math.imul(a ^ key.charCodeAt(i), 16777619);
  const hex = (n: number) => Math.floor(hash(a, n) * 0xffffffff).toString(16).padStart(8, '0');
  const s = hex(1) + hex(2) + hex(3) + hex(4);
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-4${s.slice(13, 16)}-a${s.slice(17, 20)}-${s.slice(20, 32)}`;
}
const startOfUtcDay = (t: number) => Math.floor(t / DAY) * DAY;
const iso = (t: number) => new Date(t).toISOString();

function randomOutages(seed: number, count: number, now: number): Outage[] {
  const durations = [4, 7, 12, 23, 35, 48, 90, 160];
  const out: Outage[] = [];
  for (let i = 0; i < count; i++) {
    const ago = (2 + hash(seed, i * 7 + 1) * 82) * DAY;
    const dur = (durations[Math.floor(hash(seed, i * 7 + 2) * durations.length)] as number) * MIN;
    const reason = REASONS[Math.floor(hash(seed, i * 7 + 3) * REASONS.length)] as string;
    out.push({ start: Math.round((now - ago) / MIN) * MIN, end: Math.round((now - ago + dur) / MIN) * MIN, reason });
  }
  return out.sort((a, b) => a.start - b.start);
}

function seedState(now: number): MockState {
  const mk = (n: number, name: string, url: string, interval: number, baseMs: number, outages: Outage[], extra: Partial<MockMonitor> = {}): MockMonitor => ({
    id: fakeUuid(`seed-${n}`),
    name,
    url,
    intervalSeconds: interval,
    paused: false,
    createdAt: now - 110 * DAY,
    seed: n * 7919,
    baseMs,
    outages,
    ...extra,
  });
  return {
    statusPage: null,
    monitors: [
      mk(1, 'Marketing site', 'https://www.acme.dev', 300, 182, randomOutages(11, 2, now)),
      mk(2, 'Public API', 'https://api.acme.dev/v1/health', 60, 94, [...randomOutages(22, 3, now), { start: now - 3 * DAY - 5 * MIN * 7, end: now - 3 * DAY + 41 * MIN, reason: 'HTTP 502 Bad Gateway' }]),
      mk(3, 'Checkout', 'https://checkout.acme.dev', 300, 421, [...randomOutages(33, 5, now), { start: Math.round((now - 22 * MIN) / MIN) * MIN, end: null, reason: 'HTTP 503 Service Unavailable' }]),
      mk(4, 'Docs', 'https://docs.acme.dev', 600, 238, randomOutages(44, 1, now)),
      mk(5, 'Customer portal', 'https://portal.acme.dev/login', 300, 786, randomOutages(55, 2, now)),
      mk(6, 'Staging', 'https://staging.acme.dev', 1800, 310, randomOutages(66, 6, now), { paused: true, pausedAt: now - 2 * DAY }),
    ],
  };
}

// ---------- derivations ------------------------------------------------------------------------
const checkLimit = (m: MockMonitor, now: number) => (m.paused ? (m.pausedAt ?? now) : now);

function overlap(m: MockMonitor, from: number, to: number, now: number): number {
  let total = 0;
  for (const o of m.outages) {
    const s = Math.max(o.start, from);
    const e = Math.min(o.end ?? now, to);
    if (e > s) total += e - s;
  }
  return total;
}
const ongoing = (m: MockMonitor) => m.outages.find((o) => o.end === null);

function statusOf(m: MockMonitor, now: number): MonitorStatus {
  if (m.paused) return 'paused';
  if (now - m.createdAt < 40_000) return 'pending';
  return ongoing(m) ? 'down' : 'up';
}

function msAt(m: MockMonitor, t: number, bucket: number): number {
  const wave = 1 + 0.12 * Math.sin((2 * Math.PI * t) / DAY + m.seed);
  const noise = 0.82 + 0.36 * hash(m.seed, bucket);
  const spike = hash(m.seed + 1, bucket) < 0.025 ? 1.8 + hash(m.seed + 2, bucket) * 1.4 : 1;
  return Math.round(m.baseMs * wave * noise * spike);
}

const RANGES: Record<Range, { step: number; count: number }> = {
  '24h': { step: 5 * MIN, count: 288 },
  '7d': { step: 60 * MIN, count: 168 },
  '30d': { step: 6 * 60 * MIN, count: 120 },
};

function buildSeries(m: MockMonitor, range: Range, now: number): Series {
  const { step, count } = RANGES[range];
  const limit = checkLimit(m, now);
  const end = Math.floor(now / step) * step;
  const points: SeriesPoint[] = [];
  for (let i = 0; i < count; i++) {
    const t = end - (count - 1 - i) * step;
    if (t + step <= m.createdAt || t > limit) continue;
    const down = overlap(m, t, t + step, now);
    // judge the elapsed part of the bucket, so a bucket that just started is not 'ok' while down
    const elapsed = Math.min(step, now - t);
    const ok = down === 0 || down < Math.min(elapsed, Math.max(m.intervalSeconds * 500, 30_000));
    const allDown = down >= step * 0.9 || (t + step > now && down >= Math.min(now - t, step) * 0.9 && down > 0);
    points.push({ t: iso(t), ms: allDown ? null : msAt(m, t, Math.floor(t / step)), ok });
  }
  return { range, points };
}

function buildDaily(m: MockMonitor, days: number, now: number): Day[] {
  const today = startOfUtcDay(now);
  const limit = checkLimit(m, now);
  const out: Day[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const start = Math.max(today - i * DAY, m.createdAt);
    const end = Math.min(today - i * DAY + DAY, limit);
    const date = new Date(today - i * DAY).toISOString().slice(0, 10);
    const span = end - start;
    const checks = span > 0 ? Math.floor(span / (m.intervalSeconds * 1000)) : 0;
    if (checks <= 0) {
      out.push({ date, checks: 0, uptime: null, severity: 'nodata' });
      continue;
    }
    let uptime = 100 * (1 - overlap(m, start, end, now) / span);
    const blip = hash(m.seed, Math.floor((today - i * DAY) / DAY));
    if (uptime === 100 && blip < 0.04) uptime -= 0.05 + blip * 20; // a few degraded days
    uptime = Math.max(0, Math.round(uptime * 100) / 100);
    out.push({ date, checks, uptime, severity: severityFromUptime(uptime, checks) });
  }
  return out;
}

function buildIncidents(m: MockMonitor, now: number): Incident[] {
  return [...m.outages]
    .filter((o) => o.start >= m.createdAt)
    .sort((a, b) => b.start - a.start)
    .slice(0, 50)
    .map((o) => ({
      id: fakeUuid(`${m.id}-${o.start}`),
      startedAt: iso(o.start),
      resolvedAt: o.end === null ? null : iso(o.end),
      durationSeconds: o.end === null ? Math.round((now - o.start) / 1000) : Math.round((o.end - o.start) / 1000),
      reason: o.reason,
    }));
}

function toMonitor(m: MockMonitor, now: number): Monitor {
  const status = statusOf(m, now);
  const pending = status === 'pending';
  const interval = Math.min(m.intervalSeconds, 90);
  const age = (Math.floor(now / 1000) + (m.seed % 97)) % interval;
  const lastChecked = pending ? null : m.paused ? (m.pausedAt ?? now) : now - age * 1000;
  const since = now - DAY;
  const span = Math.min(DAY, checkLimit(m, now) - Math.max(since, m.createdAt));
  const uptime24h = pending || span <= 0 ? null : Math.max(0, Math.round(100 * (1 - overlap(m, Math.max(since, m.createdAt), checkLimit(m, now), now) / span) * 100) / 100);
  const o = ongoing(m);
  return {
    id: m.id,
    name: m.name,
    url: m.url,
    intervalSeconds: m.intervalSeconds,
    paused: m.paused,
    status,
    lastCheckedAt: lastChecked === null ? null : iso(lastChecked),
    lastResponseMs: status === 'up' ? Math.round(m.baseMs * (0.85 + 0.3 * hash(m.seed, Math.floor(now / 15_000)))) : null,
    lastError: status === 'down' && o ? o.reason : null,
    uptime24h,
    createdAt: iso(m.createdAt),
  };
}

// ---------- the public demo page ---------------------------------------------------------------
function demoMonitors(now: number): MockMonitor[] {
  const a = startOfUtcDay(now);
  const mk = (n: number, name: string, base: number, outages: Outage[]): MockMonitor => ({
    id: fakeUuid(`demo-${n}`),
    name,
    url: 'https://hidden.example',
    intervalSeconds: 60,
    paused: false,
    createdAt: a - 200 * DAY,
    seed: 90_000 + n * 131,
    baseMs: base,
    outages,
  });
  return [
    mk(1, 'Web app', 210, [...randomOutages(101, 2, a), { start: a - 12 * DAY + 3 * 3600_000, end: a - 12 * DAY + 3 * 3600_000 + 18 * MIN, reason: 'HTTP 503 Service Unavailable' }]),
    mk(2, 'REST API', 96, [...randomOutages(102, 3, a), { start: a - 2 * DAY + 9 * 3600_000, end: a - 2 * DAY + 9 * 3600_000 + 23 * MIN, reason: 'HTTP 502 Bad Gateway' }]),
    mk(3, 'Authentication', 140, [{ start: a - 9 * DAY + 14 * 3600_000, end: a - 9 * DAY + 14 * 3600_000 + 41 * MIN, reason: 'timeout after 10s' }, ...randomOutages(103, 1, a)]),
    mk(4, 'Background jobs', 320, [{ start: a - 5 * DAY + 2 * 3600_000, end: a - 5 * DAY + 2 * 3600_000 + 70 * MIN, reason: 'connection refused' }, ...randomOutages(104, 2, a)]),
    mk(5, 'Docs & CDN', 64, randomOutages(105, 1, a)),
  ];
}

function buildPublic(title: string, description: string, ms: MockMonitor[], now: number): PublicStatus {
  const incidents: PublicStatus['incidents'] = [];
  const monitors = ms.map((m) => {
    const st = statusOf(m, now);
    const daily = buildDaily(m, 90, now);
    for (const i of buildIncidents(m, now)) {
      if (now - new Date(i.startedAt).getTime() <= 14 * DAY) incidents.push({ monitorName: m.name, startedAt: i.startedAt, resolvedAt: i.resolvedAt ?? null, reason: i.reason });
    }
    const status: 'up' | 'down' | 'pending' = st === 'paused' ? 'pending' : st;
    const avg = averageUptime(daily);
    return { name: m.name, status, uptime90d: avg == null ? null : Math.round(avg * 100) / 100, daily };
  });
  incidents.sort((x, y) => y.startedAt.localeCompare(x.startedAt));
  return {
    title,
    description,
    overall: computeOverall(ms.map((m) => statusOf(m, now))),
    generatedAt: iso(now),
    monitors,
    incidents: incidents.slice(0, 20),
  };
}

// ---------- state ------------------------------------------------------------------------------
let state: MockState | null = null;
function load(): MockState {
  if (state) return state;
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (raw) {
      state = JSON.parse(raw) as MockState;
      return state;
    }
  } catch {
    /* ignore corrupt storage */
  }
  state = seedState(Date.now());
  persist();
  return state;
}
function persist() {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    /* storage may be full or blocked */
  }
}
export function resetMock() {
  state = null;
  localStorage.removeItem(STATE_KEY);
  localStorage.removeItem(SESSION_KEY);
}

const latency = () => (import.meta.env.MODE === 'test' ? 0 : 140 + Math.random() * 260);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function call<T>(fn: () => T): Promise<T> {
  await sleep(latency());
  return fn();
}

const err = (status: number, code: string, message: string, fields?: Record<string, string>) => new ApiError(status, code, message, fields);

function session(): User | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}
function requireUser(): User {
  const u = session();
  if (!u) throw err(401, 'unauthorized', 'You need to sign in.');
  return u;
}
function findMonitor(id: string): MockMonitor {
  const m = load().monitors.find((x) => x.id === id);
  if (!m) throw err(404, 'not_found', 'Monitor not found.');
  return m;
}

const PRIVATE_HOST = /^(localhost|.*\.localhost|.*\.local|.*\.internal|0\.0\.0\.0|\[?::1\]?|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+)$/i;
function checkUrl(raw: unknown): string {
  if (typeof raw !== 'string') throw err(400, 'validation_error', 'Invalid input.', { url: 'Enter a URL.' });
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw err(400, 'validation_error', 'Invalid input.', { url: 'Enter a full URL such as https://example.com.' });
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw err(400, 'validation_error', 'Invalid input.', { url: 'Only http and https URLs can be monitored.' });
  if (PRIVATE_HOST.test(u.hostname.replace(/\.$/, ''))) throw err(400, 'unsafe_target', 'That address resolves to a private or internal network. PulseWatch only checks public hosts.');
  return raw.trim();
}
function checkName(raw: unknown): string {
  const n = typeof raw === 'string' ? raw.trim() : '';
  if (!n || n.length > 80) throw err(400, 'validation_error', 'Invalid input.', { name: 'Name must be 1 to 80 characters.' });
  return n;
}

export const mockApi: Api = {
  health: () => call(() => ({ status: 'ok' as const, db: 'up' as const, uptimeSeconds: 4242 })),

  register: ({ email, password }: Credentials) =>
    call(() => {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw err(400, 'validation_error', 'Invalid input.', { email: 'Enter a valid email address.' });
      if (password.length < 10 || password.length > 128) throw err(400, 'validation_error', 'Invalid input.', { password: 'Use 10 to 128 characters.' });
      if (email.toLowerCase() === 'taken@example.com') throw err(409, 'email_taken', 'An account with this email already exists.');
      // a new account starts empty so the empty state and onboarding can be explored
      state = { monitors: [], statusPage: null };
      persist();
      const user: User = { id: fakeUuid(`user-${email}`), email };
      localStorage.setItem(SESSION_KEY, JSON.stringify(user));
      return user;
    }),

  login: ({ email, password }: Credentials) =>
    call(() => {
      if (!email || !password) throw err(400, 'validation_error', 'Invalid input.');
      if (password === 'wrong-password') throw err(401, 'invalid_credentials', 'Invalid email or password.');
      load();
      const user: User = { id: fakeUuid(`user-${email}`), email };
      localStorage.setItem(SESSION_KEY, JSON.stringify(user));
      return user;
    }),

  logout: () =>
    call(() => {
      localStorage.removeItem(SESSION_KEY);
    }),

  me: () => call(() => requireUser()),

  listMonitors: () =>
    call(() => {
      requireUser();
      const now = Date.now();
      return load().monitors.map((m) => toMonitor(m, now));
    }),

  getMonitor: (id) =>
    call(() => {
      requireUser();
      return toMonitor(findMonitor(id), Date.now());
    }),

  createMonitor: (input: MonitorInput) =>
    call(() => {
      requireUser();
      const s = load();
      const name = checkName(input.name);
      const url = checkUrl(input.url);
      if (s.monitors.length >= MAX_MONITORS) throw err(409, 'limit_reached', `You have reached the limit of ${MAX_MONITORS} monitors. Delete one to add another.`);
      const interval = input.intervalSeconds ?? 300;
      const now = Date.now();
      const id = crypto.randomUUID();
      const m: MockMonitor = {
        id,
        name,
        url,
        intervalSeconds: interval,
        paused: false,
        createdAt: now,
        seed: Math.floor(hash(now, 7) * 1e6),
        baseMs: 90 + Math.floor(hash(now, 9) * 400),
        outages: [],
      };
      s.monitors.unshift(m);
      persist();
      return toMonitor(m, now);
    }),

  updateMonitor: (id, patch: MonitorPatch) =>
    call(() => {
      requireUser();
      const m = findMonitor(id);
      const now = Date.now();
      // validate everything first so a rejected patch changes nothing
      const name = patch.name !== undefined ? checkName(patch.name) : undefined;
      const url = patch.url !== undefined ? checkUrl(patch.url) : undefined;
      if (name !== undefined) m.name = name;
      if (url !== undefined) m.url = url;
      if (patch.intervalSeconds !== undefined) m.intervalSeconds = patch.intervalSeconds;
      if (patch.paused !== undefined && patch.paused !== m.paused) {
        m.paused = patch.paused;
        if (patch.paused) m.pausedAt = now;
        else delete m.pausedAt;
      }
      persist();
      return toMonitor(m, now);
    }),

  deleteMonitor: (id) =>
    call(() => {
      requireUser();
      const s = load();
      findMonitor(id);
      s.monitors = s.monitors.filter((m) => m.id !== id);
      if (s.statusPage) s.statusPage.monitorIds = (s.statusPage.monitorIds ?? []).filter((x) => x !== id);
      persist();
    }),

  getSeries: (id, range) =>
    call(() => {
      requireUser();
      return buildSeries(findMonitor(id), range, Date.now());
    }),

  getDaily: (id, days = 90) =>
    call(() => {
      requireUser();
      return buildDaily(findMonitor(id), days, Date.now());
    }),

  getIncidents: (id) =>
    call(() => {
      requireUser();
      return buildIncidents(findMonitor(id), Date.now());
    }),

  getStatusPage: () =>
    call(() => {
      requireUser();
      const sp = load().statusPage;
      if (!sp) throw err(404, 'not_found', 'You have not created a status page yet.');
      return sp;
    }),

  saveStatusPage: (input: StatusPageInput) =>
    call(() => {
      const user = requireUser();
      const s = load();
      const fields: Record<string, string> = {};
      if (!SLUG_RE.test(input.slug)) fields.slug = 'Use 3 to 40 lowercase letters, numbers or dashes.';
      const title = (input.title ?? '').trim();
      if (!title || title.length > 80) fields.title = 'Title must be 1 to 80 characters.';
      if ((input.description ?? '').length > 280) fields.description = 'Keep it under 280 characters.';
      if (Object.keys(fields).length) throw err(400, 'validation_error', 'Invalid input.', fields);
      if (TAKEN_SLUGS.has(input.slug) && s.statusPage?.slug !== input.slug) throw err(409, 'slug_taken', 'That address is already taken. Try another one.');
      const own = new Set(s.monitors.map((m) => m.id));
      s.statusPage = {
        id: s.statusPage?.id ?? fakeUuid(`page-${user.id}`),
        slug: input.slug,
        title,
        description: input.description ?? '',
        published: input.published ?? false,
        monitorIds: (input.monitorIds ?? []).filter((x) => own.has(x)),
      };
      persist();
      return s.statusPage;
    }),

  getPublicStatus: (slug) =>
    call(() => {
      const now = Date.now();
      if (slug === 'demo') return buildPublic('Acme Cloud Status', 'Live status of the Acme platform. Subscribe to incidents on our blog.', demoMonitors(now), now);
      const sp = load().statusPage;
      if (!sp || sp.slug !== slug || !sp.published) throw err(404, 'not_found', 'Status page not found.');
      const byId = new Map(load().monitors.map((m) => [m.id, m]));
      const ms = (sp.monitorIds ?? []).map((id) => byId.get(id)).filter((m): m is MockMonitor => !!m);
      return buildPublic(sp.title, sp.description ?? '', ms, now);
    }),
};

if (typeof window !== 'undefined' && import.meta.env.VITE_MOCK === '1') {
  (window as unknown as { pulsewatchMock: unknown }).pulsewatchMock = {
    reset: () => {
      resetMock();
      location.reload();
    },
  };
}
