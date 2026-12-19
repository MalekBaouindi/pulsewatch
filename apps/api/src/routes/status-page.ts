import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { withTransaction, type Pool } from '../db/pool.js';
import { AppError, notFound, validationError } from '../errors.js';
import { parse } from '../http/validation.js';
import { MAX_MONITORS_PER_USER } from './monitors.js';

const inputSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{2,39}$/, 'Use 3 to 40 lowercase letters, digits or hyphens, starting with a letter or digit'),
  title: z.string().trim().min(1, 'Required').max(80, 'Use at most 80 characters'),
  description: z.string().trim().max(280, 'Use at most 280 characters').default(''),
  published: z.boolean().default(false),
  monitorIds: z.array(z.uuid('Not a valid id')).max(MAX_MONITORS_PER_USER).default([]),
});

interface PageRow {
  id: string;
  slug: string;
  title: string;
  description: string;
  published: boolean;
}

export const statusPageRoutes: FastifyPluginAsync<{ pool: Pool }> = async (app, { pool }) => {
  async function load(userId: string) {
    const { rows } = await pool.query<PageRow>(
      'SELECT id, slug, title, description, published FROM status_pages WHERE user_id = $1',
      [userId],
    );
    const page = rows[0];
    if (!page) return null;
    const { rows: members } = await pool.query<{ monitor_id: string }>(
      'SELECT monitor_id FROM status_page_monitors WHERE status_page_id = $1 ORDER BY position',
      [page.id],
    );
    return { ...page, monitorIds: members.map((m) => m.monitor_id) };
  }

  app.get('/status-page', async (request) => {
    const page = await load(request.user.sub);
    if (!page) throw notFound('You have not created a status page yet');
    return page;
  });

  app.put('/status-page', async (request) => {
    const userId = request.user.sub;
    const input = parse(inputSchema, request.body);
    const monitorIds = [...new Set(input.monitorIds.map((id) => id.toLowerCase()))];

    try {
      await withTransaction(pool, async (db) => {
        if (monitorIds.length > 0) {
          const { rows } = await db.query<{ id: string }>(
            'SELECT id FROM monitors WHERE user_id = $1 AND id = ANY($2::uuid[])',
            [userId, monitorIds],
          );
          if (rows.length !== monitorIds.length) {
            throw validationError('Some monitors do not exist', { monitorIds: 'Choose from your own monitors' });
          }
        }
        const { rows } = await db.query<{ id: string }>(
          `INSERT INTO status_pages (user_id, slug, title, description, published)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (user_id) DO UPDATE
             SET slug = EXCLUDED.slug, title = EXCLUDED.title,
                 description = EXCLUDED.description, published = EXCLUDED.published
           RETURNING id`,
          [userId, input.slug, input.title, input.description, input.published],
        );
        const pageId = rows[0]!.id;
        await db.query('DELETE FROM status_page_monitors WHERE status_page_id = $1', [pageId]);
        if (monitorIds.length > 0) {
          await db.query(
            `INSERT INTO status_page_monitors (status_page_id, monitor_id, position)
             SELECT $1, id, ord - 1 FROM unnest($2::uuid[]) WITH ORDINALITY AS t(id, ord)`,
            [pageId, monitorIds],
          );
        }
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw new AppError(409, 'slug_taken', 'This address is already taken, try another one', {
          slug: 'Already taken',
        });
      }
      throw err;
    }
    return (await load(userId))!;
  });
};
