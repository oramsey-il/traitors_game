import { and, eq } from 'drizzle-orm';
import { AVATAR_COLOURS, AVATAR_EMOJIS } from '@traitors/shared';
import { games, getDb, players } from '@traitors/db';
import { joinGame, runCommand } from './commands';


/** Dev tools (/dev, bots, time warp, impersonation) are off in production unless DEV_TOOLS=1. */
export function devToolsEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env.DEV_TOOLS === '1';
}

const BOT_NAMES = ['Ada', 'Bram', 'Cleo', 'Dex', 'Esme', 'Finn', 'Gwen', 'Hugo', 'Iris', 'Jude', 'Kit', 'Lena', 'Milo', 'Nell', 'Otto', 'Pia', 'Quin', 'Rhea', 'Sol'];

export async function hostIdOf(gameId: string): Promise<string | null> {
  const db = await getDb();
  const rows = await db
    .select({ id: players.id })
    .from(players)
    .where(and(eq(players.gameId, gameId), eq(players.isHost, true)));
  return rows[0]?.id ?? null;
}

/** Add `count` approved bot players to a lobby. Bots then act on every tick. */
export async function fillBots(gameId: string, count: number): Promise<{ added: number; error?: string }> {
  const host = await hostIdOf(gameId);
  if (!host) return { added: 0, error: 'No host' };
  let added = 0;
  for (let i = 0; i < BOT_NAMES.length && added < count; i++) {
    const name = `${BOT_NAMES[i]} (bot)`;
    const res = await joinGame(gameId, {
      name,
      pin: String(1000 + Math.floor(Math.random() * 9000)),
      avatar: { emoji: AVATAR_EMOJIS[i % AVATAR_EMOJIS.length]!, color: AVATAR_COLOURS[i % AVATAR_COLOURS.length]! },
      isBot: true,
    });
    if (!res.ok) continue;
    const ap = await runCommand(gameId, { type: 'ApprovePlayer', actorId: host, playerId: res.playerId });
    if (!ap.ok) return { added, error: ap.error };
    added++;
  }
  await (await getDb()).update(games).set({ hasBots: true }).where(eq(games.id, gameId));
  return { added };
}
