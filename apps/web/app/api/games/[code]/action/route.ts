import { runCommand } from '@traitors/server';
import { PlayerActionSchema } from '@traitors/shared';
import { checkOrigin, currentPlayer, err, json, parseBody } from '@/lib/http';
import { LIMITS, overLimit } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

/** Player actions: ack, vote, night pick, recruit response, endgame vote, mini-game action. */
export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  const { code } = await ctx.params;
  const me = await currentPlayer(code);
  if (!me) return err('Not signed in', 401);
  if (overLimit(`act:${me.playerId}`, LIMITS.action.max, LIMITS.action.windowMs)) return err('Slow down a little.', 429);
  const body = await parseBody(req, PlayerActionSchema);
  if (!body.ok) return body.res;
  const res = await runCommand(me.game.id, { ...body.data, actorId: me.playerId } as never);
  // Identical response shape whatever the action or role (section 8.4).
  if (!res.ok) return err(res.error, res.status);
  return json({ ok: true });
}
