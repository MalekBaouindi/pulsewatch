import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { createLogger } from './logger.js';

const config = loadConfig();
const logger = createLogger(config, 'pulsewatch-api');
const pool = createPool(config.databaseUrl);

if (config.allowPrivateTargets) logger.warn('ALLOW_PRIVATE_TARGETS is on: the SSRF guard is disabled');

const applied = await migrate(pool);
if (applied.length > 0) logger.info({ applied }, 'migrations applied');

const app = await buildApp({ config, pool, logger });
await app.listen({ port: config.port, host: config.host });

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'api shutting down');
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  await app.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
