import { botGames, dueGames, getDb } from '@traitors/db';
import { clock } from './clock';
import { runBotTurn, runCommand } from './commands';

const g = globalThis as unknown as { __traitorsTick?: NodeJS.Timeout; __traitorsTickLock?: unknown };

/**
 * The tick worker (section 17): once a second, advance every game whose next
 * deadline, reveal beat or offer expiry has passed. Bots act here too (dev).
 * On Postgres a session advisory lock on a dedicated connection makes sure an
 * accidental second process does not also tick.
 */
export async function startTickWorker(opts: { bots?: boolean } = {}) {
  if (g.__traitorsTick) return;
  if (process.env.DATABASE_URL) {
    const { Client } = await import('pg');
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    const r = await client.query('select pg_try_advisory_lock(727274) as ok');
    if (!r.rows[0]?.ok) {
      console.warn('[tick] another process holds the tick lock; not starting the worker');
      await client.end();
      return;
    }
    g.__traitorsTickLock = client;
  }
  let busy = false;
  g.__traitorsTick = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const db = await getDb();
      const due = await dueGames(db, clock.now());
      for (const { id } of due) {
        const res = await runCommand(id, { type: 'Tick' });
        if (!res.ok) console.warn(`[tick] ${id}: ${res.error}`);
      }
      if (opts.bots) {
        for (const { id } of await botGames(db)) await runBotTurn(id);
      }
    } catch (e) {
      console.error('[tick] error', e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  }, 1000);
  console.log('[tick] worker started');
}

export function stopTickWorker() {
  if (g.__traitorsTick) clearInterval(g.__traitorsTick);
  g.__traitorsTick = undefined;
}
