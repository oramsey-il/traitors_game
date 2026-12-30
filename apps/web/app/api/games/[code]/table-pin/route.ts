import { getDb } from '@traitors/db';
import { isHostPlayer } from '@traitors/db/host-repo';
import { regenerateTablePin, tablePinFor } from '@traitors/server';
import { checkOrigin, currentPlayer, err, json } from '@/lib/http';

export const dynamic = 'force-dynamic';

async function hostGame(code: string) {
  const me = await currentPlayer(code);
  if (!me) return { error: err('Not signed in', 401) } as const;
  if (!(await isHostPlayer(await getDb(), me.game.id, me.playerId))) return { error: err('Only the host can do that.', 403) } as const;
  return { game: me.game } as const;
}

/** Host only: the table screen's short path and PIN (made now for older games). */
export async function GET(_req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const h = await hostGame(code);
  if ('error' in h) return h.error;
  return json({ path: `/table/${h.game.code}`, pin: await tablePinFor(h.game.id) });
}

/** Host only: a new table PIN. Table screens unlocked with the old PIN are signed out. */
export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  const { code } = await ctx.params;
  const h = await hostGame(code);
  if ('error' in h) return h.error;
  return json({ path: `/table/${h.game.code}`, pin: await regenerateTablePin(h.game.id) });
}
