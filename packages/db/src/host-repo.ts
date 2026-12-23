/**
 * Host-facing data access (section 8.3). Only public columns and auth rows:
 * no game_state, no votes, no picks, no private messages. Host routes may
 * import this module and the command service, never secrets.ts.
 */
import { and, eq } from 'drizzle-orm';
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
