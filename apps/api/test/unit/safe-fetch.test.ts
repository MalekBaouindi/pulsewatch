import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  InvalidUrlError,
  UnsafeTargetError,
  assertSafeTarget,
  classifyError,
  parseTargetUrl,
  safeFetch,
  type Resolver,
} from '../../src/net/safe-fetch.js';

interface Seen {
  host?: string;
  userAgent?: string;
  path?: string;
}

let server: http.Server;
let port: number;
let seen: Seen[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    seen.push({ host: req.headers.host, userAgent: req.headers['user-agent'], path: req.url });
    const url = req.url ?? '/';
    if (url === '/ok') return void res.writeHead(200).end('ok');
    if (url === '/created') return void res.writeHead(204).end();
    if (url === '/teapot') return void res.writeHead(418).end();
    if (url === '/boom') return void res.writeHead(503).end();
    if (url === '/not-modified') return void res.writeHead(304).end();
    if (url === '/hang') return; // never answers
    if (url === '/redirect-ok') return void res.writeHead(302, { location: '/ok' }).end();
    if (url === '/redirect-no-location') return void res.writeHead(302).end();
    if (url === '/redirect-private') {
      return void res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }).end();
    }
    if (url === '/redirect-private-name') {
      return void res.writeHead(302, { location: 'http://internal.test/secret' }).end();
    }
    if (url === '/redirect-localhost') {
      return void res.writeHead(302, { location: 'http://localhost:1/' }).end();
    }
    if (url === '/redirect-ftp') return void res.writeHead(302, { location: 'ftp://example.com/' }).end();
    const chain = /^\/chain\/(\d+)$/.exec(url);
    if (chain) {
      const n = Number(chain[1]);
      return void res.writeHead(302, { location: n > 0 ? `/chain/${n - 1}` : '/ok' }).end();
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

const local = (path: string) => `http://127.0.0.1:${port}${path}`;
// The test server lives on loopback, so it is exempted explicitly while every other address stays guarded.
const guarded = { allowAddresses: ['127.0.0.1'] };

describe('safeFetch: results', () => {
  it('reports a 200 as healthy with status code and timing', async () => {
    const r = await safeFetch(local('/ok'), guarded);
    expect(r).toMatchObject({ ok: true, statusCode: 200, reason: null, error: null });
    expect(r.responseMs).toBeGreaterThan(0);
  });

  it('treats 2xx and 3xx as healthy', async () => {
    expect((await safeFetch(local('/created'), guarded)).ok).toBe(true);
    expect((await safeFetch(local('/not-modified'), guarded)).ok).toBe(true);
    expect((await safeFetch(local('/redirect-no-location'), guarded)).ok).toBe(true);
  });

  it('reports 5xx and 4xx as bad_status, keeping the status code and timing', async () => {
    const boom = await safeFetch(local('/boom'), guarded);
    expect(boom).toMatchObject({ ok: false, statusCode: 503, reason: 'bad_status', error: 'HTTP 503' });
    expect(boom.responseMs).toBeGreaterThan(0);
    expect(await safeFetch(local('/teapot'), guarded)).toMatchObject({ ok: false, statusCode: 418 });
  });

  it('sends a PulseWatch user agent', async () => {
    seen = [];
    await safeFetch(local('/ok'), guarded);
    expect(seen[0]?.userAgent).toMatch(/^PulseWatch\//);
  });

  it('times out slow targets and reports timeout without a response time', async () => {
    const started = Date.now();
    const r = await safeFetch(local('/hang'), { ...guarded, timeoutMs: 300 });
    expect(r).toMatchObject({ ok: false, reason: 'timeout', statusCode: null, responseMs: null });
    expect(r.error).toMatch(/Timed out/);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('reports connection refused', async () => {
    const closed = http.createServer();
    await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r));
    const closedPort = (closed.address() as AddressInfo).port;
    await new Promise<void>((r) => closed.close(() => r()));
    const r = await safeFetch(`http://127.0.0.1:${closedPort}/`, guarded);
    expect(r).toMatchObject({ ok: false, reason: 'connection_refused', error: 'Connection refused' });
  });

  it('reports DNS failures', async () => {
    const resolver: Resolver = async () => {
      throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
    };
    expect(await safeFetch('http://nope.test/', { resolver })).toMatchObject({
      ok: false,
      reason: 'dns',
      error: 'DNS lookup failed',
    });
  });

  it('reports a name that resolves to nothing as a DNS failure', async () => {
    expect(await safeFetch('http://empty.test/', { resolver: async () => [] })).toMatchObject({ reason: 'dns' });
  });

  it('never throws on unparseable URLs', async () => {
    expect(await safeFetch('not a url')).toMatchObject({ ok: false, reason: 'invalid_url' });
    expect(await safeFetch('ftp://example.com/')).toMatchObject({ ok: false, reason: 'invalid_url' });
  });
});

describe('safeFetch: SSRF guard', () => {
  it.each([
    'http://127.0.0.1:1/',
    'http://localhost/',
    'http://LOCALHOST./',
    'http://app.localhost/',
    'http://printer.local/',
    'http://db.internal/',
    'http://10.0.0.5/',
    'http://192.168.1.1/',
    'http://172.16.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://100.64.0.1/',
    'http://0.0.0.0/',
    'http://[::1]/',
    'http://[fe80::1]/',
    'http://[fd00::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:a9fe:a9fe]/',
    // WHATWG URL normalises these alternative spellings to dotted quads before our check.
    'http://2130706433/',
    'http://0x7f.1/',
    'http://127.1/',
  ])('blocks %s without connecting', async (url) => {
    seen = [];
    const r = await safeFetch(url);
    expect(r).toMatchObject({ ok: false, reason: 'unsafe_target', statusCode: null });
    expect(seen).toHaveLength(0);
  });

  it('blocks a name that resolves to a private address', async () => {
    const resolver: Resolver = async () => ['10.1.2.3'];
    expect(await safeFetch('http://intranet.example.com/', { resolver })).toMatchObject({
      reason: 'unsafe_target',
    });
  });

  it('blocks a name when any one of its records is private (mixed answers)', async () => {
    const resolver: Resolver = async () => ['93.184.216.34', '127.0.0.1'];
    expect(await safeFetch('http://rebind.example.com/', { resolver })).toMatchObject({
      reason: 'unsafe_target',
    });
  });

  it('connects to the validated address and keeps the original Host header', async () => {
    seen = [];
    let lookups = 0;
    const resolver: Resolver = async () => {
      lookups++;
      // A rebinding server would answer differently on a second lookup; we must only ask once.
      return lookups === 1 ? ['127.0.0.1'] : ['10.9.9.9'];
    };
    const r = await safeFetch(`http://monitored.example.com:${port}/ok`, { resolver, allowAddresses: ['127.0.0.1'] });
    expect(r.ok).toBe(true);
    expect(lookups).toBe(1);
    expect(seen[0]?.host).toBe(`monitored.example.com:${port}`);
  });

  it('follows relative redirects', async () => {
    seen = [];
    const r = await safeFetch(local('/redirect-ok'), guarded);
    expect(r).toMatchObject({ ok: true, statusCode: 200 });
    expect(seen.map((s) => s.path)).toEqual(['/redirect-ok', '/ok']);
  });

  it('re-validates every redirect hop: redirect to the metadata service is blocked', async () => {
    const r = await safeFetch(local('/redirect-private'), guarded);
    expect(r).toMatchObject({ ok: false, reason: 'unsafe_target' });
  });

  it('re-validates redirect hops that resolve through DNS', async () => {
    const resolver: Resolver = async (host) => (host === 'internal.test' ? ['192.168.0.9'] : ['127.0.0.1']);
    const r = await safeFetch(local('/redirect-private-name'), { ...guarded, resolver });
    expect(r).toMatchObject({ ok: false, reason: 'unsafe_target' });
  });

  it('blocks redirects to localhost', async () => {
    expect(await safeFetch(local('/redirect-localhost'), guarded)).toMatchObject({ reason: 'unsafe_target' });
  });

  it('rejects redirects to other protocols', async () => {
    expect(await safeFetch(local('/redirect-ftp'), guarded)).toMatchObject({ ok: false, reason: 'invalid_url' });
  });

  it('follows at most 3 redirects', async () => {
    // /chain/n answers with n + 1 redirects before reaching /ok
    expect(await safeFetch(local('/chain/2'), guarded)).toMatchObject({ ok: true, statusCode: 200 });
    const r = await safeFetch(local('/chain/3'), guarded);
    expect(r).toMatchObject({ ok: false, reason: 'too_many_redirects' });
  });

  it('allowPrivate switches the guard off', async () => {
    expect(await safeFetch(local('/ok'), { allowPrivate: true })).toMatchObject({ ok: true });
  });
});

describe('assertSafeTarget', () => {
  it('accepts public literals and names resolving to public addresses', async () => {
    await expect(assertSafeTarget('https://8.8.8.8/')).resolves.toBeUndefined();
    await expect(
      assertSafeTarget('https://example.com/', { resolver: async () => ['93.184.216.34'] }),
    ).resolves.toBeUndefined();
  });

  it('accepts names that do not resolve yet', async () => {
    const resolver: Resolver = async () => {
      throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' });
    };
    await expect(assertSafeTarget('https://future.example.com/', { resolver })).resolves.toBeUndefined();
  });

  it('rejects private literals, local names and private resolutions', async () => {
    await expect(assertSafeTarget('http://127.0.0.1/')).rejects.toBeInstanceOf(UnsafeTargetError);
    await expect(assertSafeTarget('http://localhost:3000/')).rejects.toBeInstanceOf(UnsafeTargetError);
    await expect(assertSafeTarget('http://169.254.169.254/')).rejects.toBeInstanceOf(UnsafeTargetError);
    await expect(
      assertSafeTarget('http://sneaky.example.com/', { resolver: async () => ['10.0.0.1'] }),
    ).rejects.toBeInstanceOf(UnsafeTargetError);
  });

  it('is a no-op for private targets when the guard is disabled', async () => {
    await expect(assertSafeTarget('http://127.0.0.1/', { allowPrivate: true })).resolves.toBeUndefined();
  });
});

describe('parseTargetUrl', () => {
  it('accepts http and https', () => {
    expect(parseTargetUrl('https://example.com/a?b=1').hostname).toBe('example.com');
    expect(parseTargetUrl('http://example.com').protocol).toBe('http:');
  });

  it.each(['example.com', 'ftp://example.com', 'javascript:alert(1)', 'file:///etc/passwd', 'https://user:pw@example.com/'])(
    'rejects %s',
    (value) => {
      expect(() => parseTargetUrl(value)).toThrow(InvalidUrlError);
    },
  );
});

describe('classifyError', () => {
  const classify = (code: string, name = 'Error') => classifyError(Object.assign(new Error('x'), { code, name }), 10_000);

  it.each([
    ['ENOTFOUND', 'dns'],
    ['EAI_AGAIN', 'dns'],
    ['ECONNREFUSED', 'connection_refused'],
    ['ETIMEDOUT', 'timeout'],
    ['CERT_HAS_EXPIRED', 'tls'],
    ['DEPTH_ZERO_SELF_SIGNED_CERT', 'tls'],
    ['SELF_SIGNED_CERT_IN_CHAIN', 'tls'],
    ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'tls'],
    ['ERR_TLS_CERT_ALTNAME_INVALID', 'tls'],
    ['ERR_SSL_WRONG_VERSION_NUMBER', 'tls'],
    ['ECONNRESET', 'connection_error'],
    ['EHOSTUNREACH', 'connection_error'],
    ['SOMETHING_ELSE', 'connection_error'],
  ])('%s -> %s', (code, reason) => {
    expect(classify(code).reason).toBe(reason);
  });

  it('maps aborts to a timeout that names the limit', () => {
    expect(classify('', 'AbortError')).toEqual({ reason: 'timeout', error: 'Timed out after 10 s' });
  });

  it('gives readable TLS messages that never contain hosts or addresses', () => {
    expect(classify('CERT_HAS_EXPIRED').error).toBe('TLS error: certificate has expired');
    expect(classify('ERR_TLS_CERT_ALTNAME_INVALID').error).toBe('TLS error: certificate does not match the host name');
    expect(classify('DEPTH_ZERO_SELF_SIGNED_CERT').error).toBe('TLS error: certificate is not trusted');
  });
});
