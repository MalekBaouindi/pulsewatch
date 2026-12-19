import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { createLogger } from './logger.js';
import { createWorkerMetrics, startMetricsServer } from './metrics/worker-metrics.js';
import { safeFetch } from './net/safe-fetch.js';
import { createWorker } from './worker/runner.js';

const config = loadConfig();
const logger = createLogger(config, 'pulsewatch-worker');
const pool = createPool(config.databaseUrl, config.workerConcurrency + 2);

if (config.allowPrivateTargets) logger.warn('ALLOW_PRIVATE_TARGETS is on: the SSRF guard is disabled');

const applied = await migrate(pool);
if (applied.length > 0) logger.info({ applied }, 'migrations applied');

const metrics = createWorkerMetrics(pool);
const metricsServer = await startMetricsServer(metrics.registry, config.workerMetricsPort);
const worker = createWorker({
  pool,
  concurrency: config.workerConcurrency,
  logger,
  metrics,
  check: (url) => safeFetch(url, { allowPrivate: config.allowPrivateTargets }),
});
worker.start();
logger.info(
  { concurrency: config.workerConcurrency, metricsPort: config.workerMetricsPort },
  'worker started',
);

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'worker shutting down');
  const force = setTimeout(() => process.exit(1), 15_000);
  force.unref();
  await worker.stop();
  await new Promise((resolve) => metricsServer.close(resolve));
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
