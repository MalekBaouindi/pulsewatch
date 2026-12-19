import type { ZodType, z } from 'zod';
import { notFound, validationError, zodFields } from '../errors.js';

/** Parses untrusted input at the boundary and throws the contract validation error on failure. */
export function parse<S extends ZodType>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data ?? {});
  if (!result.success) {
    throw validationError('Some fields are invalid', zodFields(result.error));
  }
  return result.data;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A malformed id can never exist, so it is reported like any other unknown resource. */
export function parseId(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw notFound();
  return value.toLowerCase();
}
