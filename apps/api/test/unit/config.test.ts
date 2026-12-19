import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config.js';

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  JWT_SECRET: 'x'.repeat(32),
};

describe('loadConfig', () => {
  it('applies defaults', () => {
    const c = loadConfig(base);
    expect(c).toMatchObject({
      port: 3000,
      nodeEnv: 'development',
      cookieSecure: false,
      workerConcurrency: 10,
      workerMetricsPort: 9100,
      allowPrivateTargets: false,
      trustProxy: false,
      corsOrigins: [],
    });
  });

  it('defaults COOKIE_SECURE to true in production and lets it be overridden', () => {
    expect(loadConfig({ ...base, NODE_ENV: 'production' }).cookieSecure).toBe(true);
    expect(loadConfig({ ...base, NODE_ENV: 'production', COOKIE_SECURE: 'false' }).cookieSecure).toBe(false);
    expect(loadConfig({ ...base, COOKIE_SECURE: 'true' }).cookieSecure).toBe(true);
  });

  it('parses numbers, booleans and a list of CORS origins', () => {
    const c = loadConfig({
      ...base,
      PORT: '8080',
      WORKER_CONCURRENCY: '25',
      ALLOW_PRIVATE_TARGETS: 'true',
      CORS_ORIGIN: 'http://localhost:5173, https://app.example.com',
    });
    expect(c.port).toBe(8080);
    expect(c.workerConcurrency).toBe(25);
    expect(c.allowPrivateTargets).toBe(true);
    expect(c.corsOrigins).toEqual(['http://localhost:5173', 'https://app.example.com']);
  });

  it('treats blank values like missing ones', () => {
    expect(loadConfig({ ...base, CORS_ORIGIN: '', PORT: '' }).port).toBe(3000);
  });

  it('refuses a short JWT secret', () => {
    expect(() => loadConfig({ ...base, JWT_SECRET: 'short' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });

  it('refuses missing or malformed required values', () => {
    expect(() => loadConfig({ JWT_SECRET: base.JWT_SECRET })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...base, DATABASE_URL: 'mysql://x' })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...base, PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ ...base, NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
    expect(() => loadConfig({ ...base, ALLOW_PRIVATE_TARGETS: 'yes' })).toThrow(/ALLOW_PRIVATE_TARGETS/);
  });
});
