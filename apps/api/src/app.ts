import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { Config } from './config.js';
import type { Pool } from './db/pool.js';
import { errorHandler, notFoundHandler } from './errors.js';
import authPlugin from './http/auth.js';
import { DEFAULT_RATE_LIMITS, rateLimitOptions, type RateLimits } from './http/rate-limits.js';
import { createApiMetrics, type ApiMetrics } from './metrics/api-metrics.js';
import type { Resolver } from './net/safe-fetch.js';
import { authRoutes } from './routes/auth.js';
import { healthRoutes } from './routes/health.js';
import { historyRoutes } from './routes/history.js';
import { monitorRoutes } from './routes/monitors.js';
import { publicRoutes } from './routes/public.js';
import { statusPageRoutes } from './routes/status-page.js';

export interface AppDeps {
  config: Config;
  pool: Pool;
  /** A pino logger, or false to silence logs (tests). */
  logger: FastifyBaseLogger | false;
  rateLimits?: RateLimits;
  /** Replaces DNS resolution for the SSRF guard (tests). */
  resolver?: Resolver;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config, pool } = deps;
  const limits = deps.rateLimits ?? DEFAULT_RATE_LIMITS;
  const metrics: ApiMetrics = createApiMetrics();

  const app = Fastify({
    ...(deps.logger ? { loggerInstance: deps.logger } : { logger: false }),
    trustProxy: config.trustProxy,
    bodyLimit: 64 * 1024,
    routerOptions: { ignoreTrailingSlash: true },
  });

  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);

  await app.register(helmet);
  if (config.corsOrigins.length > 0) {
    await app.register(cors, { origin: config.corsOrigins, credentials: true });
  }
  await app.register(authPlugin, { config });

  app.addHook('onResponse', async (request, reply) => {
    metrics.httpDuration.observe(
      { method: request.method, route: request.routeOptions.url ?? 'unmatched', status: String(reply.statusCode) },
      reply.elapsedTime / 1000,
    );
  });

  app.get('/metrics', async (_request, reply) => {
    return reply.header('content-type', metrics.registry.contentType).send(await metrics.registry.metrics());
  });

  const guard = { allowPrivate: config.allowPrivateTargets, resolver: deps.resolver };

  await app.register(
    async (api) => {
      await api.register(healthRoutes, { pool });
      await api.register(authRoutes, { pool, limits });
      await api.register(publicRoutes, { pool });

      // Everything below requires a session; writes are limited per user.
      await api.register(async (authed) => {
        authed.addHook('onRequest', authed.authenticate);
        await authed.register(rateLimit, {
          ...rateLimitOptions(limits.writeMax),
          keyGenerator: (request) => request.user.sub,
          allowList: (request) => request.method === 'GET',
        });
        await authed.register(monitorRoutes, { pool, guard });
        await authed.register(historyRoutes, { pool });
        await authed.register(statusPageRoutes, { pool });
      });
    },
    { prefix: '/api' },
  );

  return app;
}
