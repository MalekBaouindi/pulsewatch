import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { isPublicAddress } from './ip.js';

export type FailureReason =
  | 'timeout'
  | 'dns'
  | 'tls'
  | 'connection_refused'
  | 'connection_error'
  | 'bad_status'
  | 'too_many_redirects'
  | 'unsafe_target'
  | 'invalid_url';

export interface CheckResult {
  ok: boolean;
  statusCode: number | null;
  /** Time until the response headers arrived. Null when no response was received. */
  responseMs: number | null;
  reason: FailureReason | null;
  /** Short human readable message, safe to show publicly (never contains hosts or addresses). */
  error: string | null;
}

export type Resolver = (hostname: string) => Promise<string[]>;

export interface GuardOptions {
  /** Disables the SSRF guard entirely. Tests and local development only. */
  allowPrivate?: boolean;
  /** Individual addresses exempted from the guard (lets tests exercise the guard on later hops). */
  allowAddresses?: readonly string[];
  resolver?: Resolver;
}

export interface SafeFetchOptions extends GuardOptions {
  timeoutMs?: number;
  maxRedirects?: number;
  userAgent?: string;
}

export const DEFAULT_TIMEOUT_MS = 10_000;
export const MAX_REDIRECTS = 3;
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
const LOCAL_SUFFIXES = ['.localhost', '.local', '.internal'];

export class UnsafeTargetError extends Error {
  constructor(message = 'Target resolves to a non-public address') {
    super(message);
    this.name = 'UnsafeTargetError';
  }
}

export class InvalidUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidUrlError';
  }
}

export const systemResolver: Resolver = async (hostname) => {
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  return records.map((r) => r.address);
};

/** Parses a monitor target. Only http(s) without embedded credentials is accepted. */
export function parseTargetUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new InvalidUrlError('Not a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new InvalidUrlError('Only http and https URLs are supported');
  }
  if (url.username || url.password) {
    throw new InvalidUrlError('URLs with embedded credentials are not allowed');
  }
  return url;
}

const bareHost = (url: URL): string => url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');

/**
 * Resolves the host ourselves and returns the addresses the connection may use.
 * Throws UnsafeTargetError when any of them is not public: the connection later goes to
 * one of these exact addresses, so DNS cannot change its answer between check and use.
 */
export async function resolveSafe(url: URL, options: GuardOptions = {}): Promise<string[]> {
  const host = bareHost(url);
  const resolver = options.resolver ?? systemResolver;
  const addresses = net.isIP(host) ? [host] : await lookupName(host, resolver, options);

  if (!options.allowPrivate) {
    const allowed = options.allowAddresses ?? [];
    if (addresses.some((a) => !allowed.includes(a) && !isPublicAddress(a))) {
      throw new UnsafeTargetError();
    }
  }
  return addresses;
}

async function lookupName(host: string, resolver: Resolver, options: GuardOptions): Promise<string[]> {
  const lower = host.toLowerCase();
  if (!options.allowPrivate && (lower === 'localhost' || LOCAL_SUFFIXES.some((s) => lower.endsWith(s)))) {
    throw new UnsafeTargetError();
  }
  const addresses = await resolver(host);
  if (addresses.length === 0) throw Object.assign(new Error('no addresses'), { code: 'ENODATA' });
  return addresses;
}

/**
 * Rejects URLs that are malformed or point at non-public addresses. A hostname that does not
 * resolve yet is accepted: the monitor will simply report the DNS failure.
 */
export async function assertSafeTarget(raw: string, options: GuardOptions = {}): Promise<void> {
  const url = parseTargetUrl(raw);
  try {
    await resolveSafe(url, options);
  } catch (err) {
    if (err instanceof UnsafeTargetError) throw err;
    if (classifyError(err, DEFAULT_TIMEOUT_MS).reason !== 'dns') throw err;
  }
}

function describeTlsCode(code: string): string {
  if (code === 'CERT_HAS_EXPIRED') return 'certificate has expired';
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID' || code === 'HOSTNAME_MISMATCH') {
    return 'certificate does not match the host name';
  }
  if (code.includes('SELF_SIGNED') || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE') {
    return 'certificate is not trusted';
  }
  return 'handshake failed';
}

const DNS_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ENODATA', 'ESERVFAIL', 'EAI_NONAME', 'EAI_FAIL']);
const TLS_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'CERT_UNTRUSTED',
  'HOSTNAME_MISMATCH',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'EPROTO',
]);

export function classifyError(
  err: unknown,
  timeoutMs: number,
): { reason: FailureReason; error: string } {
  const code = (err as { code?: string } | null)?.code ?? '';
  const name = (err as { name?: string } | null)?.name ?? '';

  if (err instanceof UnsafeTargetError) return { reason: 'unsafe_target', error: err.message };
  if (err instanceof InvalidUrlError) return { reason: 'invalid_url', error: err.message };
  if (name === 'AbortError' || code === 'ABORT_ERR' || code === 'ETIMEDOUT' || code === 'ECONNABORTED') {
    return { reason: 'timeout', error: `Timed out after ${Math.round(timeoutMs / 1000)} s` };
  }
  if (DNS_CODES.has(code)) return { reason: 'dns', error: 'DNS lookup failed' };
  if (code === 'ECONNREFUSED') return { reason: 'connection_refused', error: 'Connection refused' };
  if (
    TLS_CODES.has(code) ||
    code.startsWith('ERR_TLS_') ||
    code.startsWith('ERR_SSL_') ||
    code.startsWith('CERT_') ||
    code.includes('SELF_SIGNED')
  ) {
    return { reason: 'tls', error: `TLS error: ${describeTlsCode(code)}` };
  }
  if (code === 'ECONNRESET' || code === 'EPIPE') {
    return { reason: 'connection_error', error: 'Connection reset by the server' };
  }
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
    return { reason: 'connection_error', error: 'Host unreachable' };
  }
  return { reason: 'connection_error', error: 'Connection failed' };
}

/** Rejects as soon as the signal aborts, so non-cancellable work (DNS) cannot outlive the deadline. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });

interface HopResponse {
  statusCode: number;
  location: string | undefined;
}

/**
 * One request to a pre-validated address list. The `lookup` override pins the socket to those
 * addresses while the URL keeps the original host, so Host header and TLS SNI/certificate
 * verification still use the real name.
 */
function requestOnce(
  url: URL,
  addresses: readonly string[],
  signal: AbortSignal,
  userAgent: string,
): Promise<HopResponse> {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const entries = addresses.map((address) => ({ address, family: net.isIP(address) }));
    const req = transport.request(
      url,
      {
        method: 'GET',
        agent: false,
        signal,
        headers: { 'user-agent': userAgent, accept: '*/*' },
        lookup: (_host, lookupOptions, callback) => {
          if (lookupOptions.all) {
            (callback as (err: null, addrs: typeof entries) => void)(null, entries);
          } else {
            const first = entries[0]!;
            callback(null, first.address, first.family);
          }
        },
      },
      (res) => {
        resolve({ statusCode: res.statusCode ?? 0, location: res.headers.location });
        res.destroy(); // headers are enough, never download the body
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/**
 * Performs one availability check. Never throws: every outcome, including guard rejections,
 * is returned as a CheckResult. A response counts as healthy when its final status is 2xx or 3xx.
 */
export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<CheckResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
  const userAgent = options.userAgent ?? 'PulseWatch/1.0 (+uptime monitor)';
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const elapsed = () => Math.max(1, Math.round(performance.now() - started));

  try {
    let url = parseTargetUrl(rawUrl);
    for (let hop = 0; ; hop++) {
      const addresses = await abortable(resolveSafe(url, options), controller.signal);
      const res = await requestOnce(url, addresses, controller.signal, userAgent);

      if (REDIRECT_CODES.has(res.statusCode) && res.location) {
        if (hop >= maxRedirects) {
          return failure('too_many_redirects', 'Too many redirects', res.statusCode, elapsed());
        }
        try {
          url = parseTargetUrl(new URL(res.location, url).href);
        } catch {
          return failure('invalid_url', 'Redirected to an unsupported URL', res.statusCode, elapsed());
        }
        continue; // the next iteration re-resolves and re-validates the new host
      }

      const ms = elapsed();
      if (res.statusCode >= 200 && res.statusCode < 400) {
        return { ok: true, statusCode: res.statusCode, responseMs: ms, reason: null, error: null };
      }
      return failure('bad_status', `HTTP ${res.statusCode}`, res.statusCode, ms);
    }
  } catch (err) {
    const { reason, error } = classifyError(err, timeoutMs);
    return failure(reason, error, null, null);
  } finally {
    clearTimeout(timer);
  }
}

function failure(
  reason: FailureReason,
  error: string,
  statusCode: number | null,
  responseMs: number | null,
): CheckResult {
  return { ok: false, statusCode, responseMs, reason, error };
}
