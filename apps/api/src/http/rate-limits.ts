import type { RateLimitPluginOptions } from '@fastify/rate-limit';

export interface RateLimits {
  /** Requests per minute per IP on register and login. */
  authMax: number;
  /** Write requests per minute per signed-in user. */
  writeMax: number;
}

export const DEFAULT_RATE_LIMITS: RateLimits = { authMax: 10, writeMax: 60 };

/**
 * Shared options. The limiter runs in preHandler so that authentication (an onRequest hook)
 * has already populated request.user when a per-user key is needed.
 */
export function rateLimitOptions(max: number, extra: Partial<RateLimitPluginOptions> = {}): RateLimitPluginOptions {
  return {
    global: true,
    max,
    timeWindow: '1 minute',
    hook: 'preHandler',
    errorResponseBuilder: () => Object.assign(new Error('rate limited'), { statusCode: 429 }),
    ...extra,
  };
}
