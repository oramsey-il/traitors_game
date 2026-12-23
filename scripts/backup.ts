/**
 * Back up or restore the whole database (games, players, chat, events, secrets).
 *
 *   tsx scripts/backup.ts backup [file]     write a gzipped JSON backup (default backups/traitors-<time>.json.gz)
 *   tsx scripts/backup.ts restore <file>    load a backup into an EMPTY database (runs migrations first)
 *
 * Uses DATABASE_URL if set (for Railway use the Postgres service's DATABASE_PUBLIC_URL),
 * otherwise the local PGlite folder (stop the local server first: PGlite allows one user).
 * The backup holds every role and vote: do not open it if you are playing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_TABLES, decodeBackup, dumpAll, encodeBackup, openConnection, restoreAll } from '../packages/db/src/backup';

const [cmd, file] = process.argv.slice(2);
process.on('uncaughtException', (e) => {
  console.error(`Failed: ${e.message}`);
  process.exit(1);
});

if (cmd === 'backup') {
  const conn = await openConnection();
  try {
    const b = await dumpAll(conn.q);
    const out = file ?? path.join('backups', `traitors-${b.createdAt.replace(/[:.]/g, '-')}.json.gz`);
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, encodeBackup(b));
    const counts = BACKUP_TABLES.map((t) => `${t} ${b.tables[t]?.length ?? 0}`).join(', ');
    console.log(`Backed up ${conn.kind} to ${out} (${counts})`);
  } finally {
    await conn.close();
  }
} else if (cmd === 'restore' && file) {
  const b = decodeBackup(fs.readFileSync(file));
  const conn = await openConnection({ migrate: true });
  try {
    const counts = await restoreAll(conn.q, b);
    console.log(`Restored ${file} (taken ${b.createdAt}) into ${conn.kind}:`, counts);
  } finally {
    await conn.close();
  }
} else {
  console.error('Usage: tsx scripts/backup.ts backup [file] | restore <file>');
  process.exit(1);
}
