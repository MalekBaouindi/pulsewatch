import { ApiError } from '../api/types';

export type FieldErrors = Record<string, string>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;

export function validateEmail(email: string): string | null {
  const v = email.trim();
  if (!v) return 'Enter your email address.';
  if (!EMAIL_RE.test(v)) return 'That does not look like a valid email address.';
  return null;
}

export function validatePassword(pw: string): string | null {
  if (!pw) return 'Enter a password.';
  if (pw.length < 10) return `Use at least 10 characters (${pw.length}/10).`;
  if (pw.length > 128) return 'Use at most 128 characters.';
  return null;
}

export interface Strength {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
}

/** Cheap, dependency-free strength hint. Length matters most, then variety. */
export function passwordStrength(pw: string): Strength {
  if (!pw) return { score: 0, label: 'Use 10 or more characters' };
  let s = 0;
  if (pw.length >= 10) s++;
  if (pw.length >= 14) s++;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (classes >= 3) s++;
  if (classes === 4 && pw.length >= 12) s++;
  if (/^(.)\1+$/.test(pw) || /^(password|1234567890|qwertyuiop)/i.test(pw)) s = Math.min(s, 1);
  if (pw.length < 10) s = Math.min(s, 1);
  const score = Math.max(pw.length < 10 ? 0 : 1, Math.min(4, s)) as Strength['score'];
  const labels = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'];
  return { score: pw.length < 10 ? 0 : score, label: labels[pw.length < 10 ? 0 : score] as string };
}

export function validateUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v) return 'Enter the URL to monitor.';
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return 'Enter a full URL such as https://example.com.';
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'Only http:// and https:// URLs can be monitored.';
  if (!u.hostname) return 'The URL needs a host name.';
  return null;
}

export function validateName(name: string, max = 80): string | null {
  const v = name.trim();
  if (!v) return 'Give it a name.';
  if (v.length > max) return `Keep it under ${max} characters.`;
  return null;
}

export function validateMonitorForm(f: { name: string; url: string }): FieldErrors {
  const e: FieldErrors = {};
  const n = validateName(f.name);
  const u = validateUrl(f.url);
  if (n) e.name = n;
  if (u) e.url = u;
  return e;
}

export function validateSlug(slug: string): string | null {
  if (!slug) return 'Choose an address for your page.';
  if (slug.length < 3) return 'Use at least 3 characters.';
  if (slug.length > 40) return 'Use at most 40 characters.';
  if (!SLUG_RE.test(slug)) return 'Lowercase letters, numbers and dashes only. Start with a letter or number.';
  return null;
}

export function validateStatusPageForm(f: { slug: string; title: string; description: string }): FieldErrors {
  const e: FieldErrors = {};
  const s = validateSlug(f.slug);
  const t = validateName(f.title);
  if (s) e.slug = s;
  if (t) e.title = t;
  if (f.description.length > 280) e.description = 'Keep the description under 280 characters.';
  return e;
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export interface MappedError {
  fields: FieldErrors;
  /** Message for the form as a whole (not tied to a field), or null. */
  form: string | null;
}

/**
 * Maps the contract's `{error:{code,message,fields}}` into field errors plus an optional form message.
 * `fieldForCode` says which input a given error code belongs to.
 */
export function mapApiError(err: unknown, fieldForCode: Record<string, string> = {}): MappedError {
  if (!(err instanceof ApiError)) return { fields: {}, form: 'Something went wrong. Please try again.' };
  const fields: FieldErrors = { ...err.fields };
  const target = fieldForCode[err.code];
  if (target) {
    fields[target] = err.message;
    return { fields, form: null };
  }
  if (err.code === 'validation_error' && Object.keys(fields).length > 0) return { fields, form: null };
  if (err.code === 'rate_limited') return { fields, form: 'Too many attempts. Wait a minute and try again.' };
  if (err.code === 'network_error') return { fields, form: err.message };
  return { fields, form: err.message };
}
