import { createSession, login } from '@traitors/server';
import { LoginSchema } from '@traitors/shared';
import { checkOrigin, err, findGame, json, parseBody, setSessionCookie } from '@/lib/http';
import { LIMITS, clientIp, overLimit } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  if (overLimit(`login:${clientIp(req)}`, LIMITS.login.max, LIMITS.login.windowMs)) return err('Too many attempts, wait a minute.', 429);
  const { code } = await ctx.params;
  const game = await findGame(code);
  if (!game) return err('No game with that code', 404);
  const body = await parseBody(req, LoginSchema);
  if (!body.ok) return body.res;
  const res = await login(game.id, body.data.name, body.data.pin);
  if (!res.ok) return err(res.error, res.status);
  const token = await createSession(game.id, res.playerId, req.headers.get('user-agent'));
  return setSessionCookie(json({ ok: true }), game.code, token);
}
