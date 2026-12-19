import { describe, expect, it } from 'vitest';
import type { SeriesPoint } from '../api/types';
import { buildGeometry, nearestIndex, niceMax, scaleLinear, seriesStats, sparklinePath, yTicks } from './chart';
import type { Box } from './chart';

const box: Box = { width: 400, height: 200, top: 10, right: 20, bottom: 30, left: 40 };
const pt = (i: number, ms: number | null, ok = true): SeriesPoint => ({ t: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(), ms, ok });

describe('niceMax', () => {
  it.each([
    [137, 150],
    [820, 1000],
    [100, 100],
    [101, 150],
    [2.2, 2.5],
    [0.34, 0.5],
    [9999, 10000],
  ])('rounds %s up to %s', (v, out) => {
    expect(niceMax(v)).toBeCloseTo(out, 6);
  });
  it('falls back to 100 for zero, negative and non-finite values', () => {
    expect(niceMax(0)).toBe(100);
    expect(niceMax(-5)).toBe(100);
    expect(niceMax(Number.NaN)).toBe(100);
    expect(niceMax(Infinity)).toBe(100);
  });
  it('is never smaller than its input', () => {
    for (const v of [0.01, 0.9, 1, 1.4, 3.1, 7.6, 12, 99, 123456]) expect(niceMax(v)).toBeGreaterThanOrEqual(v);
  });
});

describe('scaleLinear', () => {
  it('maps the domain onto the range, including inverted ranges', () => {
    const s = scaleLinear(0, 10, 0, 100);
    expect(s(0)).toBe(0);
    expect(s(5)).toBe(50);
    expect(s(10)).toBe(100);
    const inv = scaleLinear(0, 10, 200, 0);
    expect(inv(0)).toBe(200);
    expect(inv(10)).toBe(0);
  });
  it('returns the middle of the range for a zero-width domain instead of NaN', () => {
    expect(scaleLinear(5, 5, 0, 100)(5)).toBe(50);
    expect(scaleLinear(5, 5, 0, 100)(99)).toBe(50);
  });
});

describe('yTicks', () => {
  it('splits 0..max into count+1 evenly spaced ticks', () => {
    expect(yTicks(100)).toEqual([0, 25, 50, 75, 100]);
    expect(yTicks(10, 2)).toEqual([0, 5, 10]);
  });
});

describe('buildGeometry', () => {
  it('handles an empty series without throwing', () => {
    const g = buildGeometry([], box);
    expect(g.xs).toEqual([]);
    expect(g.ys).toEqual([]);
    expect(g.line).toBe('');
    expect(g.area).toBe('');
    expect(g.outages).toEqual([]);
    expect(g.yMax).toBe(100);
    expect(g.plot).toEqual({ x0: 40, x1: 380, y0: 170, y1: 10 });
  });

  it('centres a single point and draws a (degenerate) line for it', () => {
    const g = buildGeometry([pt(0, 120)], box);
    expect(g.xs).toEqual([210]);
    expect(g.ys[0]).toBeGreaterThan(g.plot.y1);
    expect(g.ys[0]).toBeLessThan(g.plot.y0);
    expect(g.line).toMatch(/^M210\.0 [\d.]+$/);
    expect(g.outages).toEqual([]);
  });

  it('spreads x evenly between the plot edges and puts larger values higher up', () => {
    const g = buildGeometry([pt(0, 100), pt(1, 200), pt(2, 100)], box);
    expect(g.xs).toEqual([40, 210, 380]);
    expect(g.ys[1] as number).toBeLessThan(g.ys[0] as number); // SVG y grows downwards
    expect(g.ys[0]).toBe(g.ys[2]);
    expect(g.line.startsWith('M40.0 ')).toBe(true);
    expect(g.line.split('L')).toHaveLength(3);
    expect(g.area.endsWith('Z')).toBe(true);
    expect(g.area).toContain('L380.0 170Z');
  });

  it('keeps the tallest point inside the plot (headroom through niceMax)', () => {
    const g = buildGeometry([pt(0, 100), pt(1, 820)], box);
    expect(g.yMax).toBeGreaterThanOrEqual(820 * 1.1);
    for (const y of g.ys) {
      expect(y as number).toBeGreaterThanOrEqual(g.plot.y1);
      expect(y as number).toBeLessThanOrEqual(g.plot.y0);
    }
  });

  it('breaks the line at buckets where every check failed (ms == null)', () => {
    const g = buildGeometry([pt(0, 100), pt(1, 110), pt(2, null, false), pt(3, 120), pt(4, 130)], box);
    expect(g.ys[2]).toBeNull();
    expect(g.line.match(/M/g)).toHaveLength(2);
    expect(g.area.match(/Z/g)).toHaveLength(2);
  });

  it('is all gaps when every bucket is null: no path, but still one outage region', () => {
    const g = buildGeometry([pt(0, null, false), pt(1, null, false), pt(2, null, false)], box);
    expect(g.line).toBe('');
    expect(g.area).toBe('');
    expect(g.yMax).toBe(100);
    expect(g.ys).toEqual([null, null, null]);
    expect(g.outages).toHaveLength(1);
    expect(g.outages[0]).toEqual({ x0: 40, x1: 380 }); // clamped to the plot
  });

  it('turns runs of failed buckets into outage regions padded by half a step, clamped to the plot', () => {
    const g = buildGeometry([pt(0, 100), pt(1, 100, false), pt(2, 100, false), pt(3, 100), pt(4, 100, false)], box);
    expect(g.outages).toHaveLength(2);
    const step = (380 - 40) / 4;
    expect(g.outages[0]).toEqual({ x0: 40 + step - step / 2, x1: 40 + 2 * step + step / 2 });
    expect(g.outages[1]).toEqual({ x0: 380 - step / 2, x1: 380 });
  });

  it('closes a region that starts on the first bucket', () => {
    const g = buildGeometry([pt(0, 100, false), pt(1, 100)], box);
    expect(g.outages).toEqual([{ x0: 40, x1: 40 + 340 / 2 }]);
  });

  it('a single failed point yields a zero-width region at the centre', () => {
    const g = buildGeometry([pt(0, null, false)], box);
    expect(g.outages).toEqual([{ x0: 210, x1: 210 }]);
  });

  it('x() and y() agree with the arrays', () => {
    const g = buildGeometry([pt(0, 100), pt(1, 200), pt(2, 150)], box);
    expect(g.x(1)).toBe(g.xs[1]);
    expect(g.y(200)).toBe(g.ys[1]);
    expect(g.y(0)).toBe(g.plot.y0);
    expect(g.y(g.yMax)).toBe(g.plot.y1);
  });

  it('never emits NaN in a path', () => {
    for (const pts of [[], [pt(0, 0)], [pt(0, 0), pt(1, 0)], [pt(0, null, false)], [pt(0, 5), pt(1, null, false), pt(2, 5)]]) {
      const g = buildGeometry(pts, box);
      expect(g.line + g.area).not.toMatch(/NaN|Infinity/);
    }
  });
});

describe('nearestIndex', () => {
  const xs = [0, 10, 20, 30];
  it('returns -1 for an empty list', () => {
    expect(nearestIndex([], 5)).toBe(-1);
  });
  it('returns 0 for a single element', () => {
    expect(nearestIndex([7], 100)).toBe(0);
  });
  it('picks the closest element and clamps outside the range', () => {
    expect(nearestIndex(xs, -50)).toBe(0);
    expect(nearestIndex(xs, 4)).toBe(0);
    expect(nearestIndex(xs, 6)).toBe(1);
    expect(nearestIndex(xs, 24)).toBe(2);
    expect(nearestIndex(xs, 29)).toBe(3);
    expect(nearestIndex(xs, 1000)).toBe(3);
  });
  it('breaks exact ties towards the left', () => {
    expect(nearestIndex(xs, 5)).toBe(0);
  });
  it('works on two elements', () => {
    expect(nearestIndex([0, 10], 9)).toBe(1);
    expect(nearestIndex([0, 10], 1)).toBe(0);
  });
});

describe('seriesStats', () => {
  it('returns all nulls for an empty series', () => {
    expect(seriesStats([])).toEqual({ avg: null, min: null, max: null, p95: null, okRatio: null });
  });
  it('keeps okRatio but no latency stats when every bucket is null', () => {
    expect(seriesStats([pt(0, null, false), pt(1, null, false)])).toEqual({ avg: null, min: null, max: null, p95: null, okRatio: 0 });
  });
  it('computes avg, min, max, p95 and ok ratio, ignoring null buckets for latency', () => {
    const pts = [pt(0, 300), pt(1, 100), pt(2, null, false), pt(3, 200)];
    const s = seriesStats(pts);
    expect(s.avg).toBe(200);
    expect(s.min).toBe(100);
    expect(s.max).toBe(300);
    expect(s.p95).toBe(300);
    expect(s.okRatio).toBe(0.75);
  });
  it('p95 of 100 evenly spaced values is the 95th', () => {
    const pts = Array.from({ length: 100 }, (_, i) => pt(i, i + 1));
    expect(seriesStats(pts).p95).toBe(95);
  });
  it('handles a single point', () => {
    expect(seriesStats([pt(0, 42)])).toEqual({ avg: 42, min: 42, max: 42, p95: 42, okRatio: 1 });
  });
  it('does not reorder the input', () => {
    const pts = [pt(0, 3), pt(1, 1), pt(2, 2)];
    seriesStats(pts);
    expect(pts.map((p) => p.ms)).toEqual([3, 1, 2]);
  });
});

describe('sparklinePath', () => {
  it('returns empty paths with fewer than two numeric values', () => {
    expect(sparklinePath([], 100, 20)).toEqual({ line: '', area: '' });
    expect(sparklinePath([5], 100, 20)).toEqual({ line: '', area: '' });
    expect(sparklinePath([null, null, null], 100, 20)).toEqual({ line: '', area: '' });
    expect(sparklinePath([null, 5, null], 100, 20)).toEqual({ line: '', area: '' });
  });
  it('spans the full width and keeps y inside the padded box', () => {
    const { line, area } = sparklinePath([1, 5, 3], 100, 20, 2);
    expect(line).toBe('M0.0 18.0L50.0 2.0L100.0 10.0');
    expect(area).toBe('M0.0 20L0.0 18.0L50.0 2.0L100.0 10.0L100.0 20Z');
  });
  it('draws a flat series as a horizontal line instead of dividing by zero', () => {
    const { line } = sparklinePath([7, 7, 7], 100, 20);
    expect(line).not.toMatch(/NaN|Infinity/);
    const ys = line.slice(1).split('L').map((p) => p.split(' ')[1]);
    expect(new Set(ys).size).toBe(1);
  });
  it('breaks the line at nulls and drops one-point fragments', () => {
    const { line } = sparklinePath([1, 2, null, 3, 4, null, 9], 120, 20);
    expect(line.match(/M/g)).toHaveLength(2);
  });
});
