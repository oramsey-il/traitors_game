import { replay } from '@traitors/server';
import { currentPlayer, err, json } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const me = await currentPlayer(code);
  if (!me) return err('Not signed in', 401);
  const res = await replay(me.game.id);
  if (!res.ok) return err(res.error, res.status);
  return json({ events: res.events });
}
