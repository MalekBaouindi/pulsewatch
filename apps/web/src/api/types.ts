// Types hand-written from specs/001-pulsewatch/contracts/openapi.yaml

export type MonitorStatus = 'up' | 'down' | 'pending' | 'paused';
export type Interval = 60 | 300 | 600 | 1800;
export type Range = '24h' | '7d' | '30d';
export type Severity = 'operational' | 'degraded' | 'outage' | 'nodata';
export type Overall = 'operational' | 'degraded' | 'outage';

export interface User {
  id: string;
  email: string;
}
export interface Credentials {
  email: string;
  password: string;
}

export interface Monitor {
  id: string;
  name: string;
  url: string;
  intervalSeconds: number;
  paused: boolean;
  status: MonitorStatus;
  lastCheckedAt?: string | null;
  lastResponseMs?: number | null;
  lastError?: string | null;
  /** percentage 0-100, null when no checks yet */
  uptime24h?: number | null;
  createdAt: string;
}
export interface MonitorInput {
  name: string;
  url: string;
  intervalSeconds?: Interval;
}
export interface MonitorPatch {
  name?: string;
  url?: string;
  intervalSeconds?: Interval;
  paused?: boolean;
}

export interface SeriesPoint {
  t: string;
  ms?: number | null;
  ok: boolean;
}
export interface Series {
  range: string;
  points: SeriesPoint[];
}
export interface Day {
  date: string;
  checks: number;
  uptime?: number | null;
  severity: Severity;
}
export interface Incident {
  id: string;
  startedAt: string;
  resolvedAt?: string | null;
  durationSeconds?: number | null;
  reason: string;
}

export interface StatusPageInput {
  slug: string;
  title: string;
  description?: string;
  published?: boolean;
  monitorIds?: string[];
}
export interface StatusPage extends StatusPageInput {
  id: string;
}

export interface PublicMonitor {
  name: string;
  status: 'up' | 'down' | 'pending';
  uptime90d: number | null;
  daily: Day[];
}
export interface PublicIncident {
  monitorName: string;
  startedAt: string;
  resolvedAt?: string | null;
  reason: string;
}
export interface PublicStatus {
  title: string;
  description?: string;
  overall: Overall;
  generatedAt: string;
  monitors: PublicMonitor[];
  incidents: PublicIncident[];
}

export interface ApiErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;
  constructor(status: number, code: string, message: string, fields: Record<string, string> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export interface Api {
  health(): Promise<{ status: 'ok'; db: 'up'; uptimeSeconds: number }>;
  register(c: Credentials): Promise<User>;
  login(c: Credentials): Promise<User>;
  logout(): Promise<void>;
  me(): Promise<User>;
  listMonitors(): Promise<Monitor[]>;
  getMonitor(id: string): Promise<Monitor>;
  createMonitor(input: MonitorInput): Promise<Monitor>;
  updateMonitor(id: string, patch: MonitorPatch): Promise<Monitor>;
  deleteMonitor(id: string): Promise<void>;
  getSeries(id: string, range: Range): Promise<Series>;
  getDaily(id: string, days?: number): Promise<Day[]>;
  getIncidents(id: string): Promise<Incident[]>;
  getStatusPage(): Promise<StatusPage>;
  saveStatusPage(input: StatusPageInput): Promise<StatusPage>;
  getPublicStatus(slug: string): Promise<PublicStatus>;
}
