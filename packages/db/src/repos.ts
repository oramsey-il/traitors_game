import { and, asc, desc, eq, gt, inArray, isNotNull, lt, lte, ne, sql } from 'drizzle-orm';
import type { Audience, StoredEvent } from '@traitors/shared';
import type { DbOrTx } from './client';
import { events, games, messageReactions, messages, players, pushSubscriptions, sessions } from './schema';

// ---------------------------------------------------------------------------
// Games (public columns only)
// ---------------------------------------------------------------------------

export type GameRow = typeof games.$inferSelect;

export async function gameByCode(db: DbOrTx, code: string): Promise<GameRow | null> {
  const rows = await db.select().from(games).where(eq(games.code, code.toUpperCase()));
  return rows[0] ?? null;
}

export async function gameById(db: DbOrTx, id: string): Promise<GameRow | null> {
  const rows = await db.select().from(games).where(eq(games.id, id));
  return rows[0] ?? null;
}

export async function listGames(db: DbOrTx): Promise<GameRow[]> {
  return db.select().from(games).orderBy(desc(games.createdAt)).limit(200);
}

/** Delete a game and, by cascade, its state, players, sessions, events, chat and push subscriptions. */
export async function deleteGameByCode(db: DbOrTx, code: string): Promise<boolean> {
  const rows = await db.delete(games).where(eq(games.code, code.toUpperCase())).returning({ id: games.id });
  return rows.length > 0;
}

/** Delete every game not in play (lobby or finished) untouched since `before`. Returns the codes removed. */
export async function purgeGames(db: DbOrTx, before: Date): Promise<string[]> {
  const rows = await db
    .delete(games)
    .where(and(inArray(games.status, ['lobby', 'finished']), lt(games.updatedAt, before)))
    .returning({ code: games.code });
  return rows.map((r) => r.code);
}

export async function dueGames(db: DbOrTx, now: Date): Promise<Array<{ id: string }>> {
  return db
    .select({ id: games.id })
    .from(games)
    .where(and(eq(games.status, 'running'), isNotNull(games.nextWakeAt), lte(games.nextWakeAt, now)));
}

export async function botGames(db: DbOrTx): Promise<Array<{ id: string }>> {
  return db
    .select({ id: games.id })
    .from(games)
    .where(and(eq(games.hasBots, true), eq(games.status, 'running')));
}

// ---------------------------------------------------------------------------
// Players (auth data; the game-facing player state lives in the engine)
// ---------------------------------------------------------------------------

export type PlayerRow = typeof players.$inferSelect;

export async function playerByName(db: DbOrTx, gameId: string, name: string): Promise<PlayerRow | null> {
  const rows = await db
    .select()
    .from(players)
    .where(and(eq(players.gameId, gameId), eq(players.nameLower, name.trim().toLowerCase()), eq(players.active, true)));
  return rows[0] ?? null;
}

export async function playerById(db: DbOrTx, id: string): Promise<PlayerRow | null> {
  const rows = await db.select().from(players).where(eq(players.id, id));
  return rows[0] ?? null;
}

export async function insertPlayer(db: DbOrTx, row: typeof players.$inferInsert) {
  await db.insert(players).values(row);
}

export async function setPlayerActive(db: DbOrTx, id: string, active: boolean) {
  await db.update(players).set({ active }).where(eq(players.id, id));
}

export async function recordPinFailure(db: DbOrTx, id: string, attempts: number, lockedUntil: Date | null) {
  await db.update(players).set({ pinAttempts: attempts, lockedUntil }).where(eq(players.id, id));
}

export async function setPin(db: DbOrTx, id: string, pinHash: string) {
  await db.update(players).set({ pinHash, pinAttempts: 0, lockedUntil: null }).where(eq(players.id, id));
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export async function insertSession(db: DbOrTx, row: typeof sessions.$inferInsert) {
  await db.insert(sessions).values(row);
}

/** A player's signed-in devices, newest first. */
export async function sessionsForPlayer(db: DbOrTx, playerId: string) {
  return db.select().from(sessions).where(eq(sessions.playerId, playerId)).orderBy(desc(sessions.lastSeen));
}

/** Sign a player out everywhere, or everywhere except the device holding `keepTokenHash`. */
export async function deletePlayerSessions(db: DbOrTx, playerId: string, keepTokenHash?: string): Promise<number> {
  const where = keepTokenHash ? and(eq(sessions.playerId, playerId), ne(sessions.tokenHash, keepTokenHash)) : eq(sessions.playerId, playerId);
  const rows = await db.delete(sessions).where(where).returning({ id: sessions.id });
  return rows.length;
}

export async function sessionByTokenHash(db: DbOrTx, tokenHash: string) {
  const rows = await db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash));
  return rows[0] ?? null;
}

export async function touchSession(db: DbOrTx, id: string) {
  await db.update(sessions).set({ lastSeen: new Date() }).where(eq(sessions.id, id));
}

export async function deleteSession(db: DbOrTx, tokenHash: string) {
  await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export async function eventsSince(db: DbOrTx, gameId: string, afterSeq: number, limit = 2000): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.gameId, gameId), gt(events.seq, afterSeq)))
    .orderBy(asc(events.seq))
    .limit(limit);
  return rows.map((r) => ({
    seq: r.seq,
    type: r.type as StoredEvent['type'],
    audience: r.audience as Audience,
    payload: r.payload as Record<string, unknown>,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function insertEvents(db: DbOrTx, gameId: string, rows: StoredEvent[]) {
  if (rows.length === 0) return;
  await db.insert(events).values(
    rows.map((e) => ({ gameId, seq: e.seq, type: e.type, audience: e.audience, payload: e.payload, createdAt: new Date(e.createdAt) })),
  );
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

export type MessageRow = typeof messages.$inferSelect;

export async function insertMessage(db: DbOrTx, row: typeof messages.$inferInsert) {
  await db.insert(messages).values(row);
}

export async function listMessages(db: DbOrTx, gameId: string, channel: string, beforeSeq: number | null, limit = 100): Promise<MessageRow[]> {
  const where = beforeSeq
    ? and(eq(messages.gameId, gameId), eq(messages.channel, channel), sql`${messages.seq} < ${beforeSeq}`)
    : and(eq(messages.gameId, gameId), eq(messages.channel, channel));
  const rows = await db.select().from(messages).where(where).orderBy(desc(messages.seq)).limit(limit);
  return rows.reverse();
}

// ---------------------------------------------------------------------------
// Chat extras (M2): replies and reactions
// ---------------------------------------------------------------------------

export async function getMessage(db: DbOrTx, gameId: string, id: string): Promise<MessageRow | null> {
  const [row] = await db
    .select()
    .from(messages)
    .where(and(eq(messages.gameId, gameId), eq(messages.id, id)));
  return row ?? null;
}

export async function messagesByIds(db: DbOrTx, gameId: string, ids: string[]): Promise<MessageRow[]> {
  if (!ids.length) return [];
  return db
    .select()
    .from(messages)
    .where(and(eq(messages.gameId, gameId), inArray(messages.id, ids)));
}

export async function setReaction(db: DbOrTx, row: { messageId: string; gameId: string; playerId: string; emoji: string }, on: boolean) {
  if (on) await db.insert(messageReactions).values(row).onConflictDoNothing();
  else
    await db
      .delete(messageReactions)
      .where(and(eq(messageReactions.messageId, row.messageId), eq(messageReactions.playerId, row.playerId), eq(messageReactions.emoji, row.emoji)));
}

export async function reactionsFor(db: DbOrTx, messageIds: string[]): Promise<Array<{ messageId: string; playerId: string; emoji: string }>> {
  if (!messageIds.length) return [];
  return db
    .select({ messageId: messageReactions.messageId, playerId: messageReactions.playerId, emoji: messageReactions.emoji })
    .from(messageReactions)
    .where(inArray(messageReactions.messageId, messageIds))
    .orderBy(messageReactions.createdAt);
}

// ---------------------------------------------------------------------------
// Web push subscriptions (M2)
// ---------------------------------------------------------------------------

export type PushSubRow = typeof pushSubscriptions.$inferSelect;

export async function savePushSubscription(db: DbOrTx, row: { endpoint: string; gameId: string; playerId: string; p256dh: string; auth: string }) {
  await db
    .insert(pushSubscriptions)
    .values(row)
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { gameId: row.gameId, playerId: row.playerId, p256dh: row.p256dh, auth: row.auth } });
}

export async function deletePushSubscription(db: DbOrTx, endpoint: string) {
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
}

export async function pushSubscriptionsFor(db: DbOrTx, gameId: string): Promise<PushSubRow[]> {
  return db.select().from(pushSubscriptions).where(eq(pushSubscriptions.gameId, gameId));
}
