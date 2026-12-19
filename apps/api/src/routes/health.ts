import type { FastifyPluginAsync } from 'fastify';
import { body } from '../errors.js';
import type { Pool } from '../db/pool.js';

export const healthRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  app.get('/health', async (_request, reply) => {
    try {
      await pool.query('SELECT 1');
    } catch (err) {
      app.log.error({ err }, 'health check: database unreachable');
      return reply.status(503).send(body('db_unreachable', 'Database is unreachable'));
    }
    return { status: 'ok', db: 'up', uptimeSeconds: Math.floor(process.uptime()) };
  });
};
