import { createSession, joinGame } from '@traitors/server';
import { JoinSchema } from '@traitors/shared';
import { checkOrigin, err, findGame, json, parseBody, setSessionCookie } from '@/lib/http';
import { LIMITS, clientIp, overLimit } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  if (overLimit(`join:${clientIp(req)}`, LIMITS.join.max, LIMITS.join.windowMs)) return err('Too many attempts, wait a minute.', 429);

  const { code } = await ctx.params;
  const game = await findGame(code);
  if (!game) return err('No game with that code', 404);
  const body = await parseBody(req, JoinSchema);
  if (!body.ok) return body.res;
  const res = await joinGame(game.id, body.data);
  if (!res.ok) return err(res.error === 'That name is taken.' ? 'That name is taken. If it is you, log in with your PIN instead.' : res.error, res.status);
  const token = await createSession(game.id, res.playerId, req.headers.get('user-agent'));
  return setSessionCookie(json({ ok: true }), game.code, token);
}
