import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import * as schema from './schema';

export type Schema = typeof schema;
export type Db = PgDatabase<PgQueryResultHKT, Schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export type DbOrTx = Db | Tx;

interface DbHandle {
  db: Db;
  kind: 'pg' | 'pglite';
  close: () => Promise<void>;
}

const g = globalThis as unknown as { __traitorsDb?: Promise<DbHandle> };

/** Walk up from cwd to find the repo root (the folder containing pnpm-workspace.yaml). */
export function repoRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return process.cwd();
}

export function migrationsFolder(): string {
  return process.env.MIGRATIONS_DIR ?? path.join(repoRoot(), 'packages', 'db', 'drizzle');
}

/**
 * Production uses Postgres via DATABASE_URL. Without it (local dev, tests) an
 * embedded PGlite database is used: real Postgres compiled to WASM, no Docker.
 */
async function open(): Promise<DbHandle> {
  const url = process.env.DATABASE_URL;
  let handle: DbHandle;
  if (url) {
    const { Pool } = await import('pg');
    const { drizzle } = await import('drizzle-orm/node-postgres');
    const pool = new Pool({ connectionString: url, max: 10 });
    handle = { db: drizzle(pool, { schema }) as unknown as Db, kind: 'pg', close: () => pool.end() };
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    await migrate(drizzle(pool, { schema }), { migrationsFolder: migrationsFolder() });
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const { drizzle } = await import('drizzle-orm/pglite');
    const dir = process.env.PGLITE_DIR ?? path.join(repoRoot(), '.data', 'pglite');
    if (dir !== 'memory://') mkdirSync(dir, { recursive: true });
    const client = new PGlite(dir === 'memory://' ? undefined : dir);
    const db = drizzle(client, { schema });
    handle = { db: db as unknown as Db, kind: 'pglite', close: () => client.close() };
    const { migrate } = await import('drizzle-orm/pglite/migrator');
    await migrate(db, { migrationsFolder: migrationsFolder() });
  }
  return handle;
}

export function getDbHandle(): Promise<DbHandle> {
  g.__traitorsDb ??= open().catch((e) => {
    g.__traitorsDb = undefined;
    throw e;
  });
  return g.__traitorsDb;
}

export async function getDb(): Promise<Db> {
  return (await getDbHandle()).db;
}

export async function closeDb() {
  const h = await g.__traitorsDb;
  g.__traitorsDb = undefined;
  await h?.close();
}

export async function ping(): Promise<boolean> {
  const db = await getDb();
  await db.execute(sql`select 1`);
  return true;
}
