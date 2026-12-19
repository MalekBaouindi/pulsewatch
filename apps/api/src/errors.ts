import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

export interface ErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}

export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export const notFound = (message = 'Not found') => new AppError(404, 'not_found', message);
export const unauthorized = (message = 'Authentication required') =>
  new AppError(401, 'unauthorized', message);
export const validationError = (message: string, fields?: Record<string, string>) =>
  new AppError(400, 'validation_error', message, fields);

export function zodFields(error: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_';
    fields[key] ??= issue.message;
  }
  return fields;
}

export function body(code: string, message: string, fields?: Record<string, string>): ErrorBody {
  return { error: { code, message, ...(fields ? { fields } : {}) } };
}

/** Maps any thrown value to the contract error shape. Unexpected errors never leak details. */
export function errorHandler(error: FastifyError | Error, request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof AppError) {
    return reply.status(error.statusCode).send(body(error.code, error.message, error.fields));
  }
  if (error instanceof ZodError) {
    return reply.status(400).send(body('validation_error', 'Invalid input', zodFields(error)));
  }
  const statusCode = (error as FastifyError).statusCode;
  if (statusCode === 429) {
    return reply.status(429).send(body('rate_limited', 'Too many requests, slow down'));
  }
  if (statusCode && statusCode >= 400 && statusCode < 500) {
    const code = statusCode === 413 ? 'payload_too_large' : 'validation_error';
    return reply.status(statusCode).send(body(code, 'The request could not be processed'));
  }
  request.log.error({ err: error }, 'unhandled error');
  return reply.status(500).send(body('internal_error', 'Something went wrong'));
}

export function notFoundHandler(_request: FastifyRequest, reply: FastifyReply) {
  return reply.status(404).send(body('not_found', 'Not found'));
}
