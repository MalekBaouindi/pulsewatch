import { hash, verify } from '@node-rs/argon2';
import type { FastifyPluginAsync } from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Pool } from '../db/pool.js';
import { AppError, unauthorized } from '../errors.js';
import { parse } from '../http/validation.js';
import type { RateLimits } from '../http/rate-limits.js';
import { rateLimitOptions } from '../http/rate-limits.js';
import rateLimit from '@fastify/rate-limit';

// OWASP minimum for argon2id: 19 MiB, 2 iterations, 1 lane.
const ARGON2 = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ error: 'Enter a valid email address' }));

const registerSchema = z.object({
  email,
  password: z.string().min(10, 'Use at least 10 characters').max(128, 'Use at most 128 characters'),
});
// Login does not enforce the length rules: a wrong password is a 401, not a validation problem.
const loginSchema = z.object({
  email: z.string().trim().toLowerCase().min(1, 'Required').max(254),
  password: z.string().min(1, 'Required').max(128),
});

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
}

export const authRoutes: FastifyPluginAsync<{ pool: Pool; limits: RateLimits }> = async (app, { pool, limits }) => {
  // Verified against when the account does not exist, so response time does not reveal which emails are registered.
  const decoyHash = await hash(randomBytes(16).toString('hex'), ARGON2);

  await app.register(async (limited) => {
    await limited.register(rateLimit, rateLimitOptions(limits.authMax));

    limited.post('/auth/register', async (request, reply) => {
      const input = parse(registerSchema, request.body);
      const passwordHash = await hash(input.password, ARGON2);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO users (email, password_hash) VALUES ($1, $2)
         ON CONFLICT (email) DO NOTHING RETURNING id`,
        [input.email, passwordHash],
      );
      const user = rows[0];
      if (!user) throw new AppError(409, 'email_taken', 'An account with this email already exists');
      await app.startSession(reply, user.id);
      return reply.status(201).send({ id: user.id, email: input.email });
    });

    limited.post('/auth/login', async (request, reply) => {
      const input = parse(loginSchema, request.body);
      const { rows } = await pool.query<UserRow>(
        'SELECT id, email, password_hash FROM users WHERE email = $1',
        [input.email],
      );
      const user = rows[0];
      const valid = await verify(user?.password_hash ?? decoyHash, input.password);
      if (!user || !valid) throw unauthorized('Invalid email or password');
      await app.startSession(reply, user.id);
      return { id: user.id, email: user.email };
    });
  });

  app.post('/auth/logout', async (_request, reply) => {
    app.endSession(reply);
    return reply.status(204).send();
  });

  app.get('/auth/me', { onRequest: app.authenticate }, async (request) => {
    const { rows } = await pool.query<{ id: string; email: string }>(
      'SELECT id, email FROM users WHERE id = $1',
      [request.user.sub],
    );
    const user = rows[0];
    if (!user) throw unauthorized();
    return user;
  });
};
