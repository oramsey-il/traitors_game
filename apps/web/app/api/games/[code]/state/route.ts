import { viewerState } from '@traitors/server';
import { currentPlayer, err, json } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const me = await currentPlayer(code);
  if (!me) return err('Not signed in', 401);
  const state = await viewerState(me.game.id, { kind: 'player', playerId: me.playerId });
  if (!state) return err('Game not found', 404);
  return json(state);
}
