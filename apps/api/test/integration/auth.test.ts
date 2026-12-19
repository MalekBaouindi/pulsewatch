import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PASSWORD, call, createHarness, register, sessionCookie, type Harness } from '../support/harness.js';

describe('auth', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());
  beforeEach(() => h.reset());

  it('registers, signs in with an httpOnly cookie and returns the user', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: '  Alice@Example.COM ', password: PASSWORD },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ id: expect.any(String), email: 'alice@example.com' });
    const cookie = res.cookies.find((c) => c.name === 'pw_session');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie?.secure).toBeFalsy();
    expect(res.json()).not.toHaveProperty('password_hash');
  });

  it('marks the cookie Secure when COOKIE_SECURE is true', async () => {
    const secure = await createHarness({ config: { COOKIE_SECURE: 'true' } });
    try {
      const res = await secure.app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { email: 'secure@example.com', password: PASSWORD },
      });
      expect(res.cookies.find((c) => c.name === 'pw_session')?.secure).toBe(true);
    } finally {
      await secure.close();
    }
  });

  it('never stores the password in clear text', async () => {
    await register(h.app, 'hash@example.com');
    const { rows } = await h.pool.query('SELECT password_hash FROM users WHERE email = $1', ['hash@example.com']);
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$/);
    expect(rows[0].password_hash).not.toContain(PASSWORD);
  });

  it('answers /auth/me for a signed-in user and 401 otherwise', async () => {
    const s = await register(h.app, 'me@example.com');
    const me = await call(h.app, s, 'GET', '/auth/me');
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({ id: s.id, email: 'me@example.com' });

    const anonymous = await call(h.app, null, 'GET', '/auth/me');
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toEqual({ error: { code: 'unauthorized', message: expect.any(String) } });
  });

  it('rejects a forged or tampered session cookie', async () => {
    const s = await register(h.app);
    const tampered = { ...s, cookie: s.cookie.slice(0, -3) + 'abc' };
    expect((await call(h.app, tampered, 'GET', '/auth/me')).statusCode).toBe(401);
    expect((await call(h.app, { ...s, cookie: 'pw_session=garbage' }, 'GET', '/auth/me')).statusCode).toBe(401);
  });

  it('rejects a valid token whose user no longer exists', async () => {
    const s = await register(h.app);
    await h.pool.query('DELETE FROM users WHERE id = $1', [s.id]);
    expect((await call(h.app, s, 'GET', '/auth/me')).statusCode).toBe(401);
  });

  it('answers 409 email_taken for a duplicate email, whatever its case', async () => {
    await register(h.app, 'dup@example.com');
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'DUP@example.com', password: PASSWORD },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('email_taken');
  });

  it('validates credentials with field messages in the contract error shape', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'nope', password: 'short' },
    });
    expect(res.statusCode).toBe(400);
    const { error } = res.json();
    expect(error.code).toBe('validation_error');
    expect(Object.keys(error.fields).sort()).toEqual(['email', 'password']);
  });

  it('rejects malformed JSON with a contract error and no stack trace', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: '{"email": ',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_error');
    expect(res.body).not.toMatch(/\bat \w+.*\(/);
  });

  it('logs in with the right password and refuses wrong ones identically', async () => {
    await register(h.app, 'login@example.com');
    const ok = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'LOGIN@example.com', password: PASSWORD },
    });
    expect(ok.statusCode).toBe(200);
    expect(sessionCookie(ok)).toMatch(/^pw_session=/);

    const wrong = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'login@example.com', password: 'not the password' },
    });
    const unknown = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'ghost@example.com', password: PASSWORD },
    });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual(unknown.json());
  });

  it('logout clears the cookie and answers 204', async () => {
    const s = await register(h.app);
    const res = await call(h.app, s, 'POST', '/auth/logout');
    expect(res.statusCode).toBe(204);
    const cleared = res.cookies.find((c) => c.name === 'pw_session');
    expect(cleared?.value).toBe('');
  });

  it('limits register and login to 10 per minute per IP with a 429 contract error', async () => {
    const limited = await createHarness({ rateLimits: { authMax: 10, writeMax: 60 } });
    try {
      const attempt = () =>
        limited.app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'x@example.com', password: 'whatever-it-is' },
        });
      for (let i = 0; i < 10; i++) expect((await attempt()).statusCode).toBe(401);
      const blocked = await attempt();
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json()).toEqual({ error: { code: 'rate_limited', message: expect.any(String) } });
      expect(blocked.headers['retry-after']).toBeDefined();
      // Register shares the same per-IP bucket.
      const reg = await limited.app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { email: 'y@example.com', password: PASSWORD },
      });
      expect(reg.statusCode).toBe(429);
      // /auth/me is not an auth-attempt route, it stays available.
      expect((await call(limited.app, null, 'GET', '/auth/me')).statusCode).toBe(401);
    } finally {
      await limited.close();
    }
  });
});
