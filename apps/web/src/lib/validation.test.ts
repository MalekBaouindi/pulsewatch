import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/types';
import { mapApiError, passwordStrength, slugify, validateEmail, validateMonitorForm, validateName, validatePassword, validateSlug, validateStatusPageForm, validateUrl } from './validation';

describe('validateEmail', () => {
  it.each(['a@b.co', 'first.last+tag@sub.example.com', '  padded@example.com  '])('accepts %s', (v) => {
    expect(validateEmail(v)).toBeNull();
  });
  it('asks for an address when empty or blank', () => {
    expect(validateEmail('')).toMatch(/enter your email/i);
    expect(validateEmail('   ')).toMatch(/enter your email/i);
  });
  it.each(['plain', 'no@tld', 'a@b.c', '@example.com', 'two@@example.com', 'sp ace@example.com', 'a@b .com'])('rejects %s', (v) => {
    expect(validateEmail(v)).toMatch(/valid email/i);
  });
});

describe('validatePassword', () => {
  it('requires a value', () => {
    expect(validatePassword('')).toMatch(/enter a password/i);
  });
  it('requires 10 characters and says how many are missing', () => {
    expect(validatePassword('123456789')).toBe('Use at least 10 characters (9/10).');
    expect(validatePassword('1234567890')).toBeNull();
  });
  it('caps at 128 characters', () => {
    expect(validatePassword('a'.repeat(128))).toBeNull();
    expect(validatePassword('a'.repeat(129))).toMatch(/at most 128/);
  });
  it('does not trim (spaces are legitimate password characters)', () => {
    expect(validatePassword(' '.repeat(10))).toBeNull();
  });
});

describe('passwordStrength', () => {
  it('is "Too short" under 10 characters, whatever the variety', () => {
    expect(passwordStrength('')).toEqual({ score: 0, label: 'Use 10 or more characters' });
    expect(passwordStrength('Aa1!Aa1!')).toEqual({ score: 0, label: 'Too short' });
  });
  it('never scores a long but trivial password above Weak', () => {
    expect(passwordStrength('aaaaaaaaaaaaaaaaaaaa').score).toBe(1);
    expect(passwordStrength('password123456').score).toBe(1);
    expect(passwordStrength('1234567890abcdef').score).toBe(1);
  });
  it('rewards length and variety', () => {
    expect(passwordStrength('abcdefghij').label).toBe('Weak');
    expect(passwordStrength('abcdefghijklmn').score).toBe(2);
    expect(passwordStrength('Abcdefghij12').score).toBe(2);
    expect(passwordStrength('Abcdefghijklm12').score).toBe(3);
    expect(passwordStrength('Abcdefghijkl12!').label).toBe('Strong');
  });
  it('scores are monotonic with added variety', () => {
    const a = passwordStrength('abcdefghij').score;
    const b = passwordStrength('abcdefghijklmn').score;
    const c = passwordStrength('Abcdefghijklm1').score;
    const d = passwordStrength('Abcdefghijklm1!').score;
    expect([a, b, c, d]).toEqual([...[a, b, c, d]].sort());
  });
});

describe('validateUrl', () => {
  it('accepts http and https URLs', () => {
    expect(validateUrl('https://example.com')).toBeNull();
    expect(validateUrl('http://example.com:8080/health?x=1')).toBeNull();
    expect(validateUrl('  https://example.com  ')).toBeNull();
  });
  it('asks for a URL when empty', () => {
    expect(validateUrl('')).toMatch(/enter the url/i);
    expect(validateUrl('   ')).toMatch(/enter the url/i);
  });
  it('rejects things that are not full URLs', () => {
    expect(validateUrl('example.com')).toMatch(/full url/i);
    expect(validateUrl('not a url')).toMatch(/full url/i);
  });
  it('rejects non-http protocols', () => {
    expect(validateUrl('ftp://example.com')).toMatch(/only http/i);
    expect(validateUrl('javascript:alert(1)')).toMatch(/only http/i);
    expect(validateUrl('file:///etc/passwd')).toMatch(/only http/i);
  });
});

describe('validateName / validateMonitorForm', () => {
  it('requires a non-blank name and caps the length', () => {
    expect(validateName('  ')).toMatch(/give it a name/i);
    expect(validateName('a'.repeat(80))).toBeNull();
    expect(validateName('a'.repeat(81))).toMatch(/under 80/);
    expect(validateName('abcdef', 5)).toMatch(/under 5/);
  });
  it('collects errors per field', () => {
    expect(validateMonitorForm({ name: 'API', url: 'https://x.dev' })).toEqual({});
    expect(Object.keys(validateMonitorForm({ name: '', url: 'nope' })).sort()).toEqual(['name', 'url']);
    expect(Object.keys(validateMonitorForm({ name: 'ok', url: '' }))).toEqual(['url']);
  });
});

describe('validateSlug', () => {
  it.each(['abc', 'my-page', 'a1b2', '9lives', 'a'.repeat(40)])('accepts %s', (s) => {
    expect(validateSlug(s)).toBeNull();
  });
  it('explains length problems before the pattern', () => {
    expect(validateSlug('')).toMatch(/choose an address/i);
    expect(validateSlug('ab')).toMatch(/at least 3/);
    expect(validateSlug('a'.repeat(41))).toMatch(/at most 40/);
  });
  it.each(['-leading', 'Upper', 'has space', 'under_score', 'dot.dot', 'émoji'])('rejects %s', (s) => {
    expect(validateSlug(s)).toMatch(/lowercase letters/i);
  });
  it('allows a trailing dash (client and mock agree)', () => {
    expect(validateSlug('trailing-')).toBeNull();
  });
});

describe('validateStatusPageForm', () => {
  const ok = { slug: 'my-page', title: 'My page', description: '' };
  it('passes a valid form', () => {
    expect(validateStatusPageForm(ok)).toEqual({});
  });
  it('flags slug, title and over-long description separately', () => {
    const e = validateStatusPageForm({ slug: 'X', title: '', description: 'd'.repeat(281) });
    expect(Object.keys(e).sort()).toEqual(['description', 'slug', 'title']);
    expect(validateStatusPageForm({ ...ok, description: 'd'.repeat(280) })).toEqual({});
  });
});

describe('slugify', () => {
  it('lowercases, dashes and trims', () => {
    expect(slugify('  Acme Cloud Status!  ')).toBe('acme-cloud-status');
    expect(slugify('--a__b--')).toBe('a-b');
  });
  it('strips diacritics', () => {
    expect(slugify('Café Crème')).toBe('cafe-creme');
  });
  it('caps at 40 characters', () => {
    expect(slugify('a'.repeat(100))).toHaveLength(40);
  });
  it('can return an empty string, which validateSlug then rejects', () => {
    expect(slugify('!!!')).toBe('');
    expect(validateSlug(slugify('!!!'))).not.toBeNull();
  });
  it('always yields something validateSlug accepts when the input is long enough', () => {
    for (const s of ['My Great Service', 'Zürich Büro 2', '  x1y2z3  ']) expect(validateSlug(slugify(s))).toBeNull();
  });
});

describe('mapApiError', () => {
  it('shows a generic message for non-API errors', () => {
    expect(mapApiError(new Error('boom'))).toEqual({ fields: {}, form: 'Something went wrong. Please try again.' });
    expect(mapApiError(null).form).toMatch(/something went wrong/i);
  });
  it('puts a coded error on the mapped field and not on the form', () => {
    const e = new ApiError(400, 'unsafe_target', 'Private network.');
    expect(mapApiError(e, { unsafe_target: 'url' })).toEqual({ fields: { url: 'Private network.' }, form: null });
  });
  it('keeps field errors from validation_error and shows no form message', () => {
    const e = new ApiError(400, 'validation_error', 'Invalid input.', { name: 'Bad name', url: 'Bad url' });
    expect(mapApiError(e)).toEqual({ fields: { name: 'Bad name', url: 'Bad url' }, form: null });
  });
  it('falls back to the form message for validation_error without fields', () => {
    expect(mapApiError(new ApiError(400, 'validation_error', 'Invalid input.'))).toEqual({ fields: {}, form: 'Invalid input.' });
  });
  it('writes its own text for rate limiting', () => {
    expect(mapApiError(new ApiError(429, 'rate_limited', 'x')).form).toMatch(/too many attempts/i);
  });
  it('passes the server message through for other codes', () => {
    expect(mapApiError(new ApiError(409, 'limit_reached', 'You have reached the limit.')).form).toBe('You have reached the limit.');
    expect(mapApiError(new ApiError(0, 'network_error', 'Cannot reach the server.')).form).toBe('Cannot reach the server.');
  });
  it('does not mutate the error it was given', () => {
    const e = new ApiError(400, 'unsafe_target', 'm', { name: 'n' });
    mapApiError(e, { unsafe_target: 'url' });
    expect(e.fields).toEqual({ name: 'n' });
  });
});
