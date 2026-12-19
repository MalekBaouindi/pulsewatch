import type { Logger } from 'pino';
import type { Pool } from '../db/pool.js';
import type { CheckResult } from '../net/safe-fetch.js';
import type { WorkerMetrics } from '../metrics/worker-metrics.js';
import { claimDueMonitors, type ClaimedMonitor } from './claim.js';
import { prune } from './prune.js';
import { recordCheck } from './record.js';

export type Checker = (url: string) => Promise<CheckResult>;

export interface WorkerDeps {
  pool: Pool;
  check: Checker;
  concurrency: number;
  logger: Logger;
  metrics?: WorkerMetrics;
  pollIntervalMs?: number;
  pruneIntervalMs?: number;
}

export interface Worker {
  start(): void;
  /** Stops claiming and waits for checks already running. */
  stop(): Promise<void>;
  /** Claims what is due right now and waits until those checks are stored. Used by tests. */
  tick(): Promise<number>;
}

export function createWorker(deps: WorkerDeps): Worker {
  const { pool, check, concurrency, logger, metrics } = deps;
  const pollIntervalMs = deps.pollIntervalMs ?? 1000;
  const pruneIntervalMs = deps.pruneIntervalMs ?? 3_600_000;
  const inflight = new Set<Promise<void>>();
  let running = false;
  let wake: (() => void) | null = null;
  let loop: Promise<void> | null = null;
  let pruneTimer: NodeJS.Timeout | null = null;

  async function runOne(monitor: ClaimedMonitor): Promise<void> {
    const started = performance.now();
    try {
      const result = await check(monitor.url);
      metrics?.checkDuration.observe((performance.now() - started) / 1000);
      metrics?.checksTotal.inc({ result: result.ok ? 'ok' : 'fail' });
      if (!result.ok) metrics?.checkFailures.inc({ reason: result.reason ?? 'unknown' });

      const outcome = await recordCheck(pool, monitor, result);
      if (outcome?.incidentOpened) {
        metrics?.incidentsOpened.inc();
        logger.warn({ monitorId: monitor.id, reason: result.error }, 'incident opened');
      }
      if (outcome?.incidentClosed) logger.info({ monitorId: monitor.id }, 'incident resolved');
    } catch (err) {
      // The lease on next_check_at makes the monitor come back on its own.
      logger.error({ err, monitorId: monitor.id }, 'check could not be recorded');
    }
  }

  async function claimAndStart(): Promise<Promise<void>[]> {
    const claimed = await claimDueMonitors(pool, concurrency - inflight.size);
    return claimed.map((monitor) => {
      const p = runOne(monitor).finally(() => inflight.delete(p));
      inflight.add(p);
      return p;
    });
  }

  async function tick(): Promise<number> {
    const started = await claimAndStart();
    await Promise.all(started);
    return started.length;
  }

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  async function run(): Promise<void> {
    while (running) {
      let started = 0;
      try {
        started = (await claimAndStart()).length;
      } catch (err) {
        logger.error({ err }, 'claiming due monitors failed');
      }
      // A full batch means more work is probably waiting: loop again straight away.
      if (started === 0 || inflight.size >= concurrency) await sleep(pollIntervalMs);
    }
  }

  async function runPrune(): Promise<void> {
    try {
      const result = await prune(pool);
      logger.info(result, 'pruned old data');
    } catch (err) {
      logger.error({ err }, 'prune failed');
    }
  }

  return {
    start() {
      if (running) return;
      running = true;
      loop = run();
      void runPrune();
      pruneTimer = setInterval(() => void runPrune(), pruneIntervalMs);
      pruneTimer.unref();
    },
    async stop() {
      running = false;
      wake?.();
      if (pruneTimer) clearInterval(pruneTimer);
      await loop;
      await Promise.allSettled([...inflight]);
    },
    tick,
  };
}
