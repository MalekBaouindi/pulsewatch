import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

/**
 * Integration tests need a real PostgreSQL. Point DATABASE_URL_TEST at one (for example the
 * postgres:16 container from the README); otherwise a throwaway server is started from the
 * binaries shipped by the `embedded-postgres` dev dependency and removed afterwards.
 */
export default async function setup({ provide }: TestProject) {
  const external = process.env.DATABASE_URL_TEST;
  if (external) {
    provide('databaseUrl', external);
    return;
  }

  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'pulsewatch-pg-'));
  const port = await freePort();
  const server = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'pulsewatch',
    password: 'pulsewatch',
    port,
    persistent: false,
    onLog: () => undefined,
    onError: () => undefined,
  });
  await server.initialise();
  await server.start();
  await server.createDatabase('pulsewatch_test');
  provide('databaseUrl', `postgres://pulsewatch:pulsewatch@127.0.0.1:${port}/pulsewatch_test`);

  return async () => {
    await server.stop();
    await rm(dataDir, { recursive: true, force: true });
  };
}
