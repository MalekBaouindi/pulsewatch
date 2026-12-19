import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { inject } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig, type Config } from '../../src/config.js';
import { createPool, type Pool } from '../../src/db/pool.js';
import { migrate } from '../../src/db/migrate.js';
import type { RateLimits } from '../../src/http/rate-limits.js';
import { safeFetch } from '../../src/net/safe-fetch.js';
import { createWorker, type Worker } from '../../src/worker/runner.js';
import pino from 'pino';

export const PASSWORD = 'correct horse battery';

export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    DATABASE_URL: inject('databaseUrl'),
    JWT_SECRET: 'test-secret-test-secret-test-secret-123',
    NODE_ENV: 'test',
    ALLOW_PRIVATE_TARGETS: 'true',
    ...overrides,
  });
}

export interface Harness {
  app: FastifyInstance;
  pool: Pool;
  config: Config;
  worker: Worker;
  reset(): Promise<void>;
  close(): Promise<void>;
}

const HIGH_LIMITS: RateLimits = { authMax: 10_000, writeMax: 10_000 };

export async function createHarness(
  options: { config?: Record<string, string>; rateLimits?: RateLimits } = {},
): Promise<Harness> {
  const config = testConfig(options.config);
  const pool = createPool(config.databaseUrl, 5);
  await migrate(pool);
  const app = await buildApp({ config, pool, logger: false, rateLimits: options.rateLimits ?? HIGH_LIMITS });
  await app.ready();
  const worker = createWorker({
    pool,
    concurrency: 10,
    logger: pino({ level: 'silent' }),
    check: (url) => safeFetch(url, { allowPrivate: config.allowPrivateTargets, timeoutMs: 2000 }),
  });
  return {
    app,
    pool,
    config,
    worker,
    async reset() {
      await pool.query('TRUNCATE users CASCADE');
    },
    async close() {
      await app.close();
      await pool.end();
    },
  };
}

export interface Session {
  cookie: string;
  id: string;
  email: string;
}

let counter = 0;

export async function register(app: FastifyInstance, email?: string): Promise<Session> {
  const address = email ?? `user${++counter}-${Date.now()}@example.com`;
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { email: address, password: PASSWORD },
  });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  return { cookie: sessionCookie(res), id: res.json().id, email: address };
}

export function sessionCookie(res: LightMyRequestResponse): string {
  const c = res.cookies.find((x) => x.name === 'pw_session');
  if (!c) throw new Error('no session cookie');
  return `pw_session=${c.value}`;
}

export function call(app: FastifyInstance, session: Session | null, method: string, url: string, payload?: unknown) {
  return app.inject({
    method: method as 'GET',
    url: `/api${url}`,
    headers: session ? { cookie: session.cookie } : {},
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}

export interface Target {
  url: string;
  setStatus(code: number): void;
  setHang(hang: boolean): void;
  close(): Promise<void>;
}

/** A local HTTP server whose answer the test controls. */
export async function startTarget(): Promise<Target> {
  let status = 200;
  let hang = false;
  const sockets = new Set<import('node:net').Socket>();
  const server = http.createServer((_req, res) => {
    if (hang) return;
    res.writeHead(status).end('ok');
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    setStatus: (c) => {
      status = c;
    },
    setHang: (h) => {
      hang = h;
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}
