import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LightMyRequestResponse } from 'fastify';
import { Ajv, type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';

const SPEC_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../specs/001-pulsewatch/contracts/openapi.yaml',
);

interface Operation {
  responses: Record<string, { content?: Record<string, { schema?: unknown }> }>;
}
interface Spec {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, unknown> };
}

export const spec = parse(readFileSync(SPEC_PATH, 'utf8')) as Spec;

const ajv = new Ajv({ strict: false, allErrors: true, validateSchema: false });
addFormats.default(ajv);
ajv.addSchema(spec, 'openapi');

/** Points every local `$ref` of an operation schema at the loaded OpenAPI document. */
function rewriteRefs(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(rewriteRefs);
  if (node && typeof node === 'object') {
    return Object.fromEntries(
      Object.entries(node).map(([k, v]) =>
        k === '$ref' && typeof v === 'string' && v.startsWith('#/') ? [k, `openapi${v}`] : [k, rewriteRefs(v)],
      ),
    );
  }
  return node;
}

const cache = new Map<string, ValidateFunction>();
function compiled(key: string, schema: unknown): ValidateFunction {
  let fn = cache.get(key);
  if (!fn) {
    fn = ajv.compile(rewriteRefs(schema) as object);
    cache.set(key, fn);
  }
  return fn;
}

/** The error envelope described in the info section of the contract. */
const ERROR_SCHEMA = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message'],
      properties: {
        code: { type: 'string', pattern: '^[a-z][a-z_]*$' },
        message: { type: 'string', minLength: 1 },
        fields: { type: 'object', additionalProperties: { type: 'string' } },
      },
      additionalProperties: false,
    },
  },
  additionalProperties: false,
};

export function schemaErrors(name: string, value: unknown): string | null {
  const fn = compiled(`component:${name}`, { $ref: `#/components/schemas/${name}` });
  return fn(value) ? null : ajv.errorsText(fn.errors, { dataVar: name });
}

export function errorShapeProblems(value: unknown): string | null {
  const fn = compiled('error', ERROR_SCHEMA);
  return fn(value) ? null : ajv.errorsText(fn.errors, { dataVar: 'error body' });
}

export interface Conformance {
  ok: boolean;
  problems: string[];
}

/**
 * Checks a real response against the contract: the status must be documented (2xx) or be a
 * well-formed error envelope (4xx/5xx), and a documented JSON body must validate against its schema.
 */
export function conformance(res: LightMyRequestResponse, specPath: string, method: string): Conformance {
  const problems: string[] = [];
  const op = spec.paths[specPath]?.[method.toLowerCase()];
  if (!op) return { ok: false, problems: [`${method} ${specPath} is not in the contract`] };

  const status = res.statusCode;
  if (status >= 400) {
    const err = errorShapeProblems(safeJson(res));
    if (err) problems.push(`error body: ${err}`);
    return { ok: problems.length === 0, problems };
  }

  const documented = op.responses[String(status)];
  if (!documented) return { ok: false, problems: [`status ${status} is not documented for ${method} ${specPath}`] };
  const schema = documented.content?.['application/json']?.schema;
  if (!schema) {
    if (res.body !== '') problems.push(`expected an empty body for ${status}, got ${res.body.slice(0, 80)}`);
  } else {
    if (!String(res.headers['content-type']).startsWith('application/json')) {
      problems.push(`content-type is ${String(res.headers['content-type'])}`);
    }
    const fn = compiled(`op:${method}:${specPath}:${status}`, schema);
    const body = safeJson(res);
    if (!fn(body)) problems.push(ajv.errorsText(fn.errors, { dataVar: 'body' }));
  }
  return { ok: problems.length === 0, problems };
}

function safeJson(res: LightMyRequestResponse): unknown {
  try {
    return res.json();
  } catch {
    return `<not json: ${res.body.slice(0, 80)}>`;
  }
}
