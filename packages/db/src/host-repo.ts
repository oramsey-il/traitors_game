/**
 * Host-facing data access (section 8.3). Only public columns and auth rows:
 * no game_state, no votes, no picks, no private messages. Host routes may
 * import this module and the command service, never secrets.ts.
 */
import { and, eq, isNull } from 'drizzle-orm';
import type { DbOrTx } from './client';
import { games, players } from './schema';

export { gameByCode } from './repos';

export async function playerExists(db: DbOrTx, gameId: string, playerId: string): Promise<boolean> {
  const rows = await db
    .select({ id: players.id })
    .from(players)
    .where(and(eq(players.gameId, gameId), eq(players.id, playerId)));
  return rows.length > 0;
}

export async function isHostPlayer(db: DbOrTx, gameId: string, playerId: string): Promise<boolean> {
  const rows = await db
    .select({ isHost: players.isHost })
    .from(players)
    .where(and(eq(players.gameId, gameId), eq(players.id, playerId)));
  return rows[0]?.isHost === true;
}

/** Store the hash of a new table-screen token (replaces any previous one). */
export async function setTableTokenHash(db: DbOrTx, gameId: string, hash: string): Promise<void> {
  await db.update(games).set({ tableTokenHash: hash }).where(eq(games.id, gameId));
}

/** Set the table-screen PIN (replaces any previous one, which signs out PIN-unlocked table screens). */
export async function setTablePin(db: DbOrTx, gameId: string, pin: string): Promise<void> {
  await db.update(games).set({ tablePin: pin }).where(eq(games.id, gameId));
}

/** Set the table-screen PIN only if the game has none yet; returns the PIN now stored. */
export async function ensureTablePin(db: DbOrTx, gameId: string, pin: string): Promise<string | null> {
  await db.update(games).set({ tablePin: pin }).where(and(eq(games.id, gameId), isNull(games.tablePin)));
  const rows = await db.select({ pin: games.tablePin }).from(games).where(eq(games.id, gameId));
  return rows[0]?.pin ?? null;
}
