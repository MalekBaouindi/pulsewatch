import type { Api, ApiErrorBody } from './types';
import { ApiError } from './types';

const BASE = '/api';

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      credentials: 'include',
      headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Cannot reach the server. Check your connection and try again.');
  }
  if (res.status === 204) return undefined as T;
  let payload: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!res.ok) {
    const e = (payload as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, e?.code ?? `http_${res.status}`, e?.message ?? `Request failed (${res.status})`, e?.fields ?? {});
  }
  return payload as T;
}

const enc = encodeURIComponent;

export const httpApi: Api = {
  health: () => request('GET', '/health'),
  register: (c) => request('POST', '/auth/register', c),
  login: (c) => request('POST', '/auth/login', c),
  logout: () => request('POST', '/auth/logout'),
  me: () => request('GET', '/auth/me'),
  listMonitors: () => request('GET', '/monitors'),
  getMonitor: (id) => request('GET', `/monitors/${enc(id)}`),
  createMonitor: (input) => request('POST', '/monitors', input),
  updateMonitor: (id, patch) => request('PATCH', `/monitors/${enc(id)}`, patch),
  deleteMonitor: (id) => request('DELETE', `/monitors/${enc(id)}`),
  getSeries: (id, range) => request('GET', `/monitors/${enc(id)}/checks?range=${range}`),
  getDaily: (id, days = 90) => request('GET', `/monitors/${enc(id)}/daily?days=${days}`),
  getIncidents: (id) => request('GET', `/monitors/${enc(id)}/incidents`),
  getStatusPage: () => request('GET', '/status-page'),
  saveStatusPage: (input) => request('PUT', '/status-page', input),
  getPublicStatus: (slug) => request('GET', `/public/status/${enc(slug)}`),
};
