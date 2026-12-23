/**
 * Whole-database backup and restore as one JSON document (section 17: backups).
 * Ops tooling only: run from scripts/backup.ts, never imported by the web app.
 * The file holds every secret (roles, votes, night picks), so whoever opens it
 * sees them. Keep it closed and somewhere private.
 */
import { gunzipSync, gzipSync } from 'node:zlib';

/** Every table, parents before children, so a restore never breaks a foreign key. */
export const BACKUP_TABLES = ['games', 'game_state', 'players', 'sessions', 'events', 'messages', 'message_reactions', 'push_subscriptions'] as const;

export interface Backup {
  format: 'traitors-backup';
  version: 1;
  createdAt: string;
  /** How many migrations the source database had applied. */
  migrations: number;
  tables: Record<string, unknown[]>;
}

/** A single connection: queries run in order, so begin/commit work. */
export type Query = (text: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

async function migrationCount(q: Query): Promise<number> {
  try {
    const r = await q('select count(*)::int as n from drizzle.__drizzle_migrations');
    return Number(r[0]?.n ?? 0);
  } catch {
    return 0;
  }
}

export async function dumpAll(q: Query, now = new Date()): Promise<Backup> {
  const tables: Record<string, unknown[]> = {};
  await q('begin isolation level repeatable read read only');
  try {
    for (const t of BACKUP_TABLES) {
      const r = await q(`select coalesce(json_agg(t), '[]'::json) as rows from "${t}" t`);
      const rows = r[0]?.rows;
      tables[t] = (typeof rows === 'string' ? JSON.parse(rows) : rows) as unknown[];
    }
    const migrations = await migrationCount(q);
    await q('commit');
    return { format: 'traitors-backup', version: 1, createdAt: now.toISOString(), migrations, tables };
  } catch (e) {
    await q('rollback').catch(() => undefined);
    throw e;
  }
}

/**
 * Load a backup into a database that already has the schema (migrations run) and
 * holds no games. All or nothing: one transaction.
 */
export async function restoreAll(q: Query, b: Backup): Promise<Record<string, number>> {
  if (b.format !== 'traitors-backup' || b.version !== 1) throw new Error('Not a Traitors backup file.');
  const existing = await q('select count(*)::int as n from games');
  if (Number(existing[0]?.n ?? 0) > 0) throw new Error('The target database already has games. Restore only into an empty database.');
  const target = await migrationCount(q);
  if (b.migrations && target && target !== b.migrations)
    console.warn(`[restore] the backup was taken at migration ${b.migrations}, the target is at ${target}. Continuing; new columns take their defaults.`);
  const counts: Record<string, number> = {};
  await q('begin');
  try {
    for (const t of BACKUP_TABLES) {
      const rows = b.tables[t] ?? [];
      counts[t] = rows.length;
      if (rows.length) await q(`insert into "${t}" select * from json_populate_recordset(null::"${t}", $1::json)`, [JSON.stringify(rows)]);
    }
    await q('commit');
  } catch (e) {
    await q('rollback').catch(() => undefined);
    throw e;
  }
  return counts;
}

export const encodeBackup = (b: Backup) => gzipSync(Buffer.from(JSON.stringify(b)));
export const decodeBackup = (buf: Buffer): Backup => JSON.parse((buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf) : buf).toString('utf8')) as Backup;

/**
 * Open one connection to DATABASE_URL (Postgres) or the local PGlite folder.
 * Never runs migrations on a source database; `migrate` is only for a restore target.
 */
export async function openConnection(opts: { migrate?: boolean } = {}): Promise<{ q: Query; kind: 'pg' | 'pglite'; close: () => Promise<void> }> {
  const url = process.env.DATABASE_URL;
  if (opts.migrate) {
    // getDbHandle runs the migrations; close it again (PGlite locks its folder).
    const { getDbHandle, closeDb } = await import('./client');
    await getDbHandle();
    await closeDb();
  }
  if (url) {
    const { Client } = await import('pg');
    const client = new Client({ connectionString: url });
    await client.connect();
    return {
      kind: 'pg',
      q: async (text, params) => (await client.query(text, params)).rows as Array<Record<string, unknown>>,
      close: () => client.end(),
    };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const path = await import('node:path');
  const { repoRoot } = await import('./client');
  const dir = process.env.PGLITE_DIR ?? path.join(repoRoot(), '.data', 'pglite');
  const db = new PGlite(dir === 'memory://' ? undefined : dir);
  return {
    kind: 'pglite',
    q: async (text, params) => (await db.query<Record<string, unknown>>(text, params)).rows,
    close: () => db.close(),
  };
}
