import { describe, expect, it } from 'vitest';
import type { Day } from '../api/types';
import { averageUptime, bannerFor, computeOverall, overallTone, severityFromUptime, severityLabel, severityVar, statusLabel } from './status';

describe('computeOverall', () => {
  it('is operational when nothing is down', () => {
    expect(computeOverall(['up', 'up'])).toBe('operational');
  });
  it('is operational with no monitors at all', () => {
    expect(computeOverall([])).toBe('operational');
  });
  it('is a partial outage ("degraded") when some, not all, live monitors are down', () => {
    expect(computeOverall(['up', 'down', 'up'])).toBe('degraded');
  });
  it('is a major outage when every live monitor is down', () => {
    expect(computeOverall(['down', 'down'])).toBe('outage');
    expect(computeOverall(['down'])).toBe('outage');
  });
  it('ignores paused and pending monitors', () => {
    expect(computeOverall(['paused', 'pending'])).toBe('operational');
    expect(computeOverall(['down', 'paused', 'pending'])).toBe('outage');
    expect(computeOverall(['up', 'down', 'paused'])).toBe('degraded');
    expect(computeOverall(['up', 'pending', 'paused'])).toBe('operational');
  });
});

describe('bannerFor / overallTone', () => {
  it('maps each overall state to a label and tone', () => {
    expect(bannerFor('operational')).toMatchObject({ label: 'All systems operational', tone: 'up' });
    expect(bannerFor('degraded')).toMatchObject({ label: 'Partial outage', tone: 'warn' });
    expect(bannerFor('outage')).toMatchObject({ label: 'Major outage', tone: 'down' });
  });
  it('always gives a non-empty detail sentence', () => {
    for (const o of ['operational', 'degraded', 'outage'] as const) expect(bannerFor(o).detail.length).toBeGreaterThan(10);
  });
  it('overallTone mirrors the banner tone', () => {
    expect(overallTone('operational')).toBe('up');
    expect(overallTone('degraded')).toBe('warn');
    expect(overallTone('outage')).toBe('down');
  });
});

describe('severityFromUptime', () => {
  it.each([
    [100, 10, 'operational'],
    [99.5, 10, 'operational'],
    [99.49, 10, 'degraded'],
    [95, 10, 'degraded'],
    [94.99, 10, 'outage'],
    [0, 10, 'outage'],
  ] as const)('uptime %s with %s checks is %s', (u, c, sev) => {
    expect(severityFromUptime(u, c)).toBe(sev);
  });
  it('is nodata without a percentage or without checks', () => {
    expect(severityFromUptime(null, 10)).toBe('nodata');
    expect(severityFromUptime(undefined, 10)).toBe('nodata');
    expect(severityFromUptime(100, 0)).toBe('nodata');
    expect(severityFromUptime(100, -1)).toBe('nodata');
  });
  it('treats a day with 0% uptime and checks as an outage, not "no data"', () => {
    expect(severityFromUptime(0, 1)).toBe('outage');
  });
});

describe('labels and colours', () => {
  it('has a label and CSS variable for every severity', () => {
    expect(severityLabel).toEqual({ operational: 'Operational', degraded: 'Degraded', outage: 'Outage', nodata: 'No data' });
    expect(severityVar('operational')).toBe('var(--up)');
    expect(severityVar('degraded')).toBe('var(--warn)');
    expect(severityVar('outage')).toBe('var(--down)');
    expect(severityVar('nodata')).toBe('var(--nodata)');
  });
  it('has a label for every monitor status', () => {
    expect(statusLabel).toEqual({ up: 'Up', down: 'Down', pending: 'Pending', paused: 'Paused' });
  });
});

describe('averageUptime', () => {
  const day = (uptime: number | null, checks: number): Day => ({ date: '2026-01-01', uptime, checks, severity: 'operational' });
  it('weights by number of checks', () => {
    // (100*100 + 50*100) / 200
    expect(averageUptime([day(100, 100), day(50, 100)])).toBe(75);
    // a busy good day dominates a quiet bad one
    expect(averageUptime([day(100, 900), day(0, 100)])).toBe(90);
  });
  it('skips days without data', () => {
    expect(averageUptime([day(null, 0), day(100, 10), day(80, 0)])).toBe(100);
  });
  it('is null when there is no data at all', () => {
    expect(averageUptime([])).toBeNull();
    expect(averageUptime([day(null, 0), day(null, 0)])).toBeNull();
  });
});
