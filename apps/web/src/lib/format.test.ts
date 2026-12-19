import { describe, expect, it } from 'vitest';
import { formatDay, formatDuration, formatInterval, formatMs, formatPercent, hostOf, timeAgo } from './format';

describe('timeAgo', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  const ago = (s: number) => new Date(now - s * 1000).toISOString();
  it('handles missing values', () => {
    expect(timeAgo(null, now)).toBe('never');
    expect(timeAgo(undefined, now)).toBe('never');
    expect(timeAgo('', now)).toBe('never');
  });
  it.each([
    [0, 'just now'],
    [4, 'just now'],
    [5, '5s ago'],
    [59, '59s ago'],
    [60, '1m ago'],
    [3599, '59m ago'],
    [3600, '1h ago'],
    [86399, '23h ago'],
    [86400, '1d ago'],
    [86400 * 40, '40d ago'],
  ])('%is ago is "%s"', (s, text) => {
    expect(timeAgo(ago(s), now)).toBe(text);
  });
  it('never goes negative for timestamps in the future (clock skew)', () => {
    expect(timeAgo(new Date(now + 60_000).toISOString(), now)).toBe('just now');
  });
});

describe('formatDuration', () => {
  it('says "ongoing" for null or undefined', () => {
    expect(formatDuration(null)).toBe('ongoing');
    expect(formatDuration(undefined)).toBe('ongoing');
  });
  it.each([
    [0, '0s'],
    [45, '45s'],
    [90, '1m 30s'],
    [60, '1m'],
    [540, '9m'],
    [599, '9m 59s'],
    [600, '10m'],
    [3300, '55m'],
    [3600, '1h'],
    [4980, '1h 23m'],
    [86399, '23h 59m'],
    [86400, '1d'],
    [200000, '2d 7h'],
  ])('%is -> %s', (s, text) => {
    expect(formatDuration(s)).toBe(text);
  });
  it('rounds fractions and clamps negatives to zero', () => {
    expect(formatDuration(59.6)).toBe('1m');
    expect(formatDuration(-5)).toBe('0s');
  });
});

describe('formatPercent', () => {
  it('shows an em dash without a value', () => {
    expect(formatPercent(null)).toBe('—');
    expect(formatPercent(undefined)).toBe('—');
    expect(formatPercent(Number.NaN)).toBe('—');
  });
  it('trims trailing zeros', () => {
    expect(formatPercent(100)).toBe('100%');
    expect(formatPercent(99.5)).toBe('99.5%');
    expect(formatPercent(50)).toBe('50%');
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(10)).toBe('10%');
    expect(formatPercent(99.99)).toBe('99.99%');
  });
  it('never rounds a real outage up to 100%', () => {
    expect(formatPercent(99.996)).toBe('99.99%');
    expect(formatPercent(99.9999)).toBe('99.99%');
    expect(formatPercent(100.4)).toBe('100%');
  });
  // BUG (format.ts formatPercent): Math.floor(v * 100) / 100 loses 0.01 for ~6% of two-decimal inputs
  // because of binary floating point (0.58 * 100 === 57.99999999999999). Suggested fix:
  // `Math.floor(v * 100 + 1e-6) / 100`.
  it('does not lose 0.01 to floating point (0.58 -> "0.58%")', () => {
    expect(formatPercent(0.58)).toBe('0.58%');
    expect(formatPercent(1.14)).toBe('1.14%');
  });
});

describe('formatMs', () => {
  it('formats milliseconds, seconds, and long waits', () => {
    expect(formatMs(null)).toBe('—');
    expect(formatMs(undefined)).toBe('—');
    expect(formatMs(0)).toBe('0 ms');
    expect(formatMs(182.4)).toBe('182 ms');
    expect(formatMs(999)).toBe('999 ms');
    expect(formatMs(1000)).toBe('1.0 s');
    expect(formatMs(1250)).toBe('1.3 s');
    expect(formatMs(10000)).toBe('10 s');
  });
});

describe('formatInterval', () => {
  it('formats seconds and minutes', () => {
    expect(formatInterval(30)).toBe('30s');
    expect(formatInterval(60)).toBe('1 min');
    expect(formatInterval(300)).toBe('5 min');
    expect(formatInterval(1800)).toBe('30 min');
  });
});

describe('hostOf', () => {
  it('returns host (with port) or the raw input when it is not a URL', () => {
    expect(hostOf('https://api.acme.dev/v1/health')).toBe('api.acme.dev');
    expect(hostOf('http://localhost:3000/x')).toBe('localhost:3000');
    expect(hostOf('not a url')).toBe('not a url');
  });
});

describe('formatDay', () => {
  it('formats UTC calendar days regardless of the local timezone', () => {
    expect(formatDay('2026-12-14')).toBe('Mon, 14 Dec 2026');
    expect(formatDay('2026-01-01')).toBe('Thu, 1 Jan 2026');
    expect(formatDay('2024-02-29')).toBe('Thu, 29 Feb 2024');
  });
  it('returns invalid input unchanged', () => {
    expect(formatDay('garbage')).toBe('garbage');
  });
});
