import { botGames, dueGames, getDb } from '@traitors/db';
import { clock } from './clock';
import { runBotTurn, runCommand } from './commands';
import { errText, log, markTick } from './log';

interface LockClient {
  connect(): Promise<void>;
  end(): Promise<void>;
  on(ev: 'error', fn: (e: Error) => void): unknown;
  query(q: string): Promise<{ rows: Array<{ ok?: boolean }> }>;
}

const g = globalThis as unknown as {
  __traitorsTick?: NodeJS.Timeout;
  __traitorsTickLock?: LockClient;
  __traitorsTickRetry?: NodeJS.Timeout;
  __traitorsTickStarting?: boolean;
};

const LOCK_ID = 727274;
const RETRY_MS = 5_000;
let lastOpts: { bots?: boolean } = {};

/** How late a deadline must be at start-up before the game pauses instead of racing on (default 2 min). */
export function outageThresholdMs(): number {
  const v = Number(process.env.OUTAGE_PAUSE_AFTER_MS);
  return Number.isFinite(v) && v > 0 ? v : 120_000;
}

/**
 * Only one process may tick. On Postgres a session advisory lock on a dedicated
 * connection guards it. During a Railway redeploy the old and new processes overlap,
 * so a process that cannot get the lock keeps retrying until the old one lets go.
 * If the lock connection dies, ticking stops and the lock is fought for again.
 */
async function acquireLock(): Promise<boolean> {
  if (!process.env.DATABASE_URL) return true;
  const { Client } = await import('pg');
  const client = new Client({ connectionString: process.env.DATABASE_URL }) as unknown as LockClient;
  try {
    await client.connect();
    const r = await client.query(`select pg_try_advisory_lock(${LOCK_ID}) as ok`);
    if (!r.rows[0]?.ok) {
      await client.end();
      return false;
    }
  } catch (e) {
    log.error('tick lock connection failed', { error: errText(e) });
    await client.end().catch(() => undefined);
    return false;
  }
  client.on('error', (e) => {
    log.error('lost the tick lock connection; stopping and retrying', { error: e.message });
    stopTickWorker();
    g.__traitorsTickLock = undefined;
    scheduleRetry();
  });
  g.__traitorsTickLock = client;
  return true;
}

function scheduleRetry() {
  if (g.__traitorsTickRetry) return;
  g.__traitorsTickRetry = setTimeout(() => {
    g.__traitorsTickRetry = undefined;
    void startTickWorker(lastOpts);
  }, RETRY_MS);
}

/** Pause every running game whose deadline passed long ago, while no process was ticking. */
export async function recoverOverdueGames() {
  const db = await getDb();
  const threshold = outageThresholdMs();
  const overdue = await dueGames(db, new Date(clock.now().getTime() - threshold));
  for (const { id } of overdue) {
    try {
      const res = await runCommand(id, { type: 'RecoverAfterOutage', thresholdMs: threshold });
      if (res.ok && res.events.length) log.warn('deadline missed while down; game paused for the host to resume', { gameId: id });
    } catch (e) {
      log.error('outage recovery failed', { gameId: id, error: errText(e) });
    }
  }
}

/**
 * The tick worker (section 17): once a second, advance every game whose next
 * deadline, reveal beat or offer expiry has passed. Bots act here too (dev).
 */
export async function startTickWorker(opts: { bots?: boolean } = {}) {
  lastOpts = opts;
  if (g.__traitorsTick || g.__traitorsTickStarting) return;
  g.__traitorsTickStarting = true;
  try {
    if (!(await acquireLock())) {
      log.warn('another process holds the tick lock; retrying', { everySeconds: RETRY_MS / 1000 });
      scheduleRetry();
      return;
    }
    await recoverOverdueGames();
    let busy = false;
    g.__traitorsTick = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        markTick();
        const db = await getDb();
        const due = await dueGames(db, clock.now());
        // One broken game must never stall the others: isolate each one.
        for (const { id } of due) {
          try {
            const res = await runCommand(id, { type: 'Tick' });
            if (!res.ok) log.warn('tick rejected', { gameId: id, error: res.error });
          } catch (e) {
            log.error('tick failed', { gameId: id, error: errText(e) });
          }
        }
        if (opts.bots) {
          for (const { id } of await botGames(db)) {
            try {
              await runBotTurn(id);
            } catch (e) {
              log.error('bot turn failed', { gameId: id, error: errText(e) });
            }
          }
        }
      } catch (e) {
        log.error('tick loop failed', { error: errText(e) });
      } finally {
        busy = false;
      }
    }, 1000);
    log.info('[tick] worker started');
  } finally {
    g.__traitorsTickStarting = false;
  }
}

export function stopTickWorker() {
  if (g.__traitorsTick) clearInterval(g.__traitorsTick);
  g.__traitorsTick = undefined;
}

/** Graceful shutdown: stop ticking and hand the lock to the next process straight away. */
export async function shutdownTickWorker() {
  stopTickWorker();
  if (g.__traitorsTickRetry) clearTimeout(g.__traitorsTickRetry);
  g.__traitorsTickRetry = undefined;
  const c = g.__traitorsTickLock;
  g.__traitorsTickLock = undefined;
  if (c) await c.end().catch(() => undefined);
}

/**
 * Graceful shutdown (section 17): on SIGTERM (Railway redeploy) or SIGINT, stop
 * ticking, hand the tick lock to the next process at once, close the database.
 */
export function installShutdownHandlers(closeDb: () => Promise<void>) {
  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info('shutting down: stopping the tick worker', { signal });
    setTimeout(() => process.exit(0), 5_000).unref();
    void (async () => {
      await shutdownTickWorker();
      await closeDb().catch(() => undefined);
      process.exit(0);
    })();
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}
