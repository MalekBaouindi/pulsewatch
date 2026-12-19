import type { SeriesPoint } from '../api/types';

/** Round a maximum up to a "nice" axis bound: 137 -> 150, 820 -> 1000. */
export function niceMax(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 100;
  const exp = Math.floor(Math.log10(value));
  const base = 10 ** exp;
  const f = value / base;
  const nice = f <= 1 ? 1 : f <= 1.5 ? 1.5 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 3 ? 3 : f <= 5 ? 5 : f <= 7.5 ? 7.5 : 10;
  return nice * base;
}

export function scaleLinear(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  const span = d1 - d0;
  if (span === 0) return () => (r0 + r1) / 2;
  return (v) => r0 + ((v - d0) / span) * (r1 - r0);
}

export function yTicks(max: number, count = 4): number[] {
  return Array.from({ length: count + 1 }, (_, i) => (max / count) * i);
}

export interface Box {
  width: number;
  height: number;
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface OutageRegion {
  x0: number;
  x1: number;
}

export interface Geometry {
  xs: number[];
  ys: (number | null)[];
  yMax: number;
  line: string;
  area: string;
  outages: OutageRegion[];
  x: (i: number) => number;
  y: (ms: number) => number;
  plot: { x0: number; x1: number; y0: number; y1: number };
}

/**
 * Turns bucketed points into SVG geometry. Buckets with `ms == null` (every check failed) break
 * the line; runs of `ok === false` become shaded outage regions.
 */
export function buildGeometry(points: readonly SeriesPoint[], box: Box): Geometry {
  const x0 = box.left;
  const x1 = box.width - box.right;
  const y0 = box.height - box.bottom; // baseline (value 0)
  const y1 = box.top;
  const n = points.length;
  const values = points.map((p) => (p.ms == null ? null : p.ms));
  const max = Math.max(0, ...values.filter((v): v is number => v != null));
  const yMax = niceMax(max * 1.1);
  const xAt = n <= 1 ? () => (x0 + x1) / 2 : scaleLinear(0, n - 1, x0, x1);
  const yAt = scaleLinear(0, yMax, y0, y1);
  const xs = points.map((_, i) => xAt(i));
  const ys = values.map((v) => (v == null ? null : yAt(v)));

  let line = '';
  let area = '';
  let seg: number[] = [];
  const flush = () => {
    if (seg.length === 0) return;
    const first = seg[0] as number;
    const last = seg[seg.length - 1] as number;
    const pts = seg.map((i) => `${xs[i]!.toFixed(1)} ${ys[i]!.toFixed(1)}`);
    line += `M${pts.join('L')}`;
    area += `M${xs[first]!.toFixed(1)} ${y0}L${pts.join('L')}L${xs[last]!.toFixed(1)} ${y0}Z`;
    seg = [];
  };
  values.forEach((v, i) => {
    if (v == null) flush();
    else seg.push(i);
  });
  flush();

  const half = n > 1 ? (x1 - x0) / (n - 1) / 2 : 0;
  const outages: OutageRegion[] = [];
  let start = -1;
  points.forEach((p, i) => {
    if (!p.ok && start < 0) start = i;
    if ((p.ok || i === n - 1) && start >= 0) {
      const end = p.ok ? i - 1 : i;
      outages.push({ x0: Math.max(x0, xs[start]! - half), x1: Math.min(x1, xs[end]! + half) });
      start = -1;
    }
  });

  return { xs, ys, yMax, line, area, outages, x: xAt, y: yAt, plot: { x0, x1, y0, y1 } };
}

/** Index of the closest x in a sorted list (for the hover crosshair). */
export function nearestIndex(xs: readonly number[], x: number): number {
  if (xs.length === 0) return -1;
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((xs[mid] as number) <= x) lo = mid;
    else hi = mid;
  }
  return Math.abs((xs[lo] as number) - x) <= Math.abs((xs[hi] as number) - x) ? lo : hi;
}

export interface SeriesStats {
  avg: number | null;
  min: number | null;
  max: number | null;
  p95: number | null;
  okRatio: number | null;
}

export function seriesStats(points: readonly SeriesPoint[]): SeriesStats {
  const ms = points.map((p) => p.ms).filter((v): v is number => v != null).sort((a, b) => a - b);
  if (points.length === 0) return { avg: null, min: null, max: null, p95: null, okRatio: null };
  const okRatio = points.filter((p) => p.ok).length / points.length;
  if (ms.length === 0) return { avg: null, min: null, max: null, p95: null, okRatio };
  const sum = ms.reduce((a, b) => a + b, 0);
  return {
    avg: sum / ms.length,
    min: ms[0] as number,
    max: ms[ms.length - 1] as number,
    p95: ms[Math.min(ms.length - 1, Math.ceil(ms.length * 0.95) - 1)] as number,
    okRatio,
  };
}

/** Compact path for a sparkline in a unit box scaled to w x h. */
export function sparklinePath(values: readonly (number | null)[], w: number, h: number, pad = 2): { line: string; area: string } {
  const nums = values.filter((v): v is number => v != null);
  if (nums.length < 2) return { line: '', area: '' };
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const x = scaleLinear(0, values.length - 1, 0, w);
  const y = scaleLinear(min === max ? min - 1 : min, min === max ? max + 1 : max, h - pad, pad);
  let line = '';
  let area = '';
  let seg: [number, number][] = [];
  const flush = () => {
    if (seg.length > 1) {
      const pts = seg.map(([a, b]) => `${a.toFixed(1)} ${b.toFixed(1)}`);
      line += `M${pts.join('L')}`;
      area += `M${seg[0]![0].toFixed(1)} ${h}L${pts.join('L')}L${seg[seg.length - 1]![0].toFixed(1)} ${h}Z`;
    }
    seg = [];
  };
  values.forEach((v, i) => {
    if (v == null) flush();
    else seg.push([x(i), y(v)]);
  });
  flush();
  return { line, area };
}

/** Number of y-axis intervals (2 to 5) that gives round tick values for the given axis maximum. */
export function tickCount(yMax: number): number {
  const isRound = (v: number) => {
    const m = v / 10 ** Math.floor(Math.log10(v));
    return [1, 2, 2.5, 5].some((r) => Math.abs(m - r) < 1e-9);
  };
  for (const n of [4, 5, 2, 3]) if (isRound(yMax / n)) return n;
  return 4;
}
