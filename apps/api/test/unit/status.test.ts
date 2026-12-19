import { describe, expect, it } from 'vitest';
import {
  applyCheckResult,
  buildDailySeries,
  daySeverity,
  nextCheckDelaySeconds,
  overallStatus,
  uptimePercent,
} from '../../src/domain/status.js';

describe('uptimePercent', () => {
  it('is null without checks', () => {
    expect(uptimePercent(0, 0)).toBeNull();
  });
  it('computes 1 - failures/checks as a percentage with two decimals', () => {
    expect(uptimePercent(100, 0)).toBe(100);
    expect(uptimePercent(100, 1)).toBe(99);
    expect(uptimePercent(3, 1)).toBe(66.67);
    expect(uptimePercent(4, 4)).toBe(0);
  });
});

describe('daySeverity', () => {
  it('marks days without checks as nodata', () => {
    expect(daySeverity(0, 0)).toBe('nodata');
  });
  it.each([
    [1000, 0, 'operational'],
    [1000, 1, 'operational'], // exactly 99.9%
    [1000, 2, 'degraded'], // 99.8%
    [100, 5, 'degraded'], // exactly 95%
    [100, 6, 'outage'], // 94%
    [10, 10, 'outage'],
  ])('%i checks, %i failures -> %s', (checks, failures, expected) => {
    expect(daySeverity(checks, failures)).toBe(expected);
  });
});

describe('buildDailySeries', () => {
  const today = new Date('2026-12-19T15:30:00Z');

  it('always returns the requested number of days, oldest first, ending today', () => {
    const series = buildDailySeries([], 90, today);
    expect(series).toHaveLength(90);
    expect(series[0]?.date).toBe('2026-09-21');
    expect(series[89]?.date).toBe('2026-12-19');
    expect(series.every((d) => d.severity === 'nodata' && d.uptime === null && d.checks === 0)).toBe(true);
  });

  it('fills days from rows and leaves gaps as nodata', () => {
    const series = buildDailySeries(
      [
        { day: '2026-12-19', checks: 100, failures: 10 },
        { day: '2026-12-17', checks: 288, failures: 0 },
      ],
      3,
      today,
    );
    expect(series).toEqual([
      { date: '2026-12-17', checks: 288, uptime: 100, severity: 'operational' },
      { date: '2026-12-18', checks: 0, uptime: null, severity: 'nodata' },
      { date: '2026-12-19', checks: 100, uptime: 90, severity: 'outage' },
    ]);
  });

  it('crosses month and year boundaries', () => {
    const series = buildDailySeries([], 3, new Date('2027-01-01T00:00:00Z'));
    expect(series.map((d) => d.date)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']);
  });
});

describe('applyCheckResult', () => {
  it('keeps the previous status on the first failure and does not open an incident', () => {
    expect(applyCheckResult({ status: 'up', consecutiveFailures: 0 }, false)).toEqual({
      status: 'up',
      consecutiveFailures: 1,
      incident: null,
    });
    expect(applyCheckResult({ status: 'pending', consecutiveFailures: 0 }, false)).toMatchObject({
      status: 'pending',
      consecutiveFailures: 1,
    });
  });

  it('goes down and opens exactly one incident on the second consecutive failure', () => {
    expect(applyCheckResult({ status: 'up', consecutiveFailures: 1 }, false)).toEqual({
      status: 'down',
      consecutiveFailures: 2,
      incident: 'open',
    });
    expect(applyCheckResult({ status: 'down', consecutiveFailures: 2 }, false)).toEqual({
      status: 'down',
      consecutiveFailures: 3,
      incident: null,
    });
  });

  it('closes the incident on the first success after it was opened', () => {
    expect(applyCheckResult({ status: 'down', consecutiveFailures: 5 }, true)).toEqual({
      status: 'up',
      consecutiveFailures: 0,
      incident: 'close',
    });
  });

  it('a success after a single failure resets the counter without touching incidents', () => {
    expect(applyCheckResult({ status: 'up', consecutiveFailures: 1 }, true)).toEqual({
      status: 'up',
      consecutiveFailures: 0,
      incident: null,
    });
  });

  it('turns a pending monitor up on its first success', () => {
    expect(applyCheckResult({ status: 'pending', consecutiveFailures: 0 }, true).status).toBe('up');
  });
});

describe('nextCheckDelaySeconds', () => {
  it('uses the interval after success and once down', () => {
    expect(nextCheckDelaySeconds(300, true, 0)).toBe(300);
    expect(nextCheckDelaySeconds(300, false, 2)).toBe(300);
  });
  it('retries sooner after a first failure, never later than the interval', () => {
    expect(nextCheckDelaySeconds(300, false, 1)).toBe(30);
    expect(nextCheckDelaySeconds(60, false, 1)).toBe(30);
  });
});

describe('overallStatus', () => {
  it('is operational for no monitors or only healthy ones', () => {
    expect(overallStatus([])).toBe('operational');
    expect(overallStatus([{ status: 'up', hasOpenIncident: false }])).toBe('operational');
  });
  it('is outage if any monitor is down', () => {
    expect(
      overallStatus([
        { status: 'up', hasOpenIncident: false },
        { status: 'down', hasOpenIncident: true },
      ]),
    ).toBe('outage');
  });
  it('is degraded if any monitor is pending or has an open incident, and none is down', () => {
    expect(overallStatus([{ status: 'pending', hasOpenIncident: false }])).toBe('degraded');
    expect(overallStatus([{ status: 'up', hasOpenIncident: true }])).toBe('degraded');
  });
});
