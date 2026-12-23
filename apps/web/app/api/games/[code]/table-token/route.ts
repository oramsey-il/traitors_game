import { getDb } from '@traitors/db';
import { isHostPlayer } from '@traitors/db/host-repo';
import { createTableToken } from '@traitors/server';
import { checkOrigin, currentPlayer, err, json } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** Host makes a table-screen link. A new link revokes the previous one. */
export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  const { code } = await ctx.params;
  const me = await currentPlayer(code);
  if (!me) return err('Not signed in', 401);
  if (!(await isHostPlayer(await getDb(), me.game.id, me.playerId))) return err('Only the host can do that.', 403);
  const token = await createTableToken(me.game.id);
  return json({ path: `/table/${me.game.code}?t=${token}` });
}
