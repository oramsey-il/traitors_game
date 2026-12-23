import { z } from 'zod';
import { gameByCode, getDb } from '@traitors/db';
import { createRematch, createSession, joinRematch } from '@traitors/server';
import { checkOrigin, currentPlayer, err, json, parseBody, setSessionCookie } from '@/lib/http';

export const dynamic = 'force-dynamic';

const Body = z.object({ op: z.enum(['create', 'join']) });

/**
 * Rematch (M4). `create`: the host of a finished game makes the follow-on game.
 * `join`: any player of this game gets signed in to the rematch under the same name.
 */
export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  const { code } = await ctx.params;
  const me = await currentPlayer(code);
  if (!me) return err('Not signed in', 401);
  const body = await parseBody(req, Body);
  if (!body.ok) return body.res;
  if (body.data.op === 'create') {
    const res = await createRematch(me.game.id, me.playerId);
    if (!res.ok) return err(res.error, res.status);
  }
  const res = await joinRematch(me.game.id, me.playerId);
  if (!res.ok) return err(res.error, res.status);
  const game = await gameByCode(await getDb(), res.code);
  if (!game) return err('The rematch is gone.', 404);
  const token = await createSession(game.id, res.playerId, req.headers.get('user-agent'));
  return setSessionCookie(json({ code: res.code }), res.code, token);
}
