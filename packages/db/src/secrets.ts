/**
 * SECRETS MODULE. The full engine state (roles, votes, night picks, offers,
 * mini-game secrets) is read and written only here.
 *
 * Allowed importers: packages/server/src/commands.ts and packages/server/src/views.ts
 * (the engine's server adapters, which pass state straight to engine.decide or
 * engine.project). A unit test (packages/server/test/imports.test.ts) fails the
 * build if anything else imports this file. Host routes must never import it.
 */
import { eq, sql } from 'drizzle-orm';
import type { GameState } from '@traitors/engine';
import type { DbOrTx, Tx } from './client';
import { gameState } from './schema';

export async function loadState(db: DbOrTx, gameId: string): Promise<GameState | null> {
  const rows = await db.select({ state: gameState.state }).from(gameState).where(eq(gameState.gameId, gameId));
  return (rows[0]?.state as GameState | undefined) ?? null;
}

/** Load inside a transaction that already holds the per-game advisory lock. */
export async function loadStateLocked(tx: Tx, gameId: string): Promise<GameState | null> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${gameId}))`);
  return loadState(tx, gameId);
}

export async function insertState(db: DbOrTx, gameId: string, state: GameState) {
  await db.insert(gameState).values({ gameId, state });
}

export async function saveState(tx: Tx, gameId: string, state: GameState) {
  await tx.update(gameState).set({ state }).where(eq(gameState.gameId, gameId));
}
