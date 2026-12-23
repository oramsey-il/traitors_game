import { createSession, joinGame } from '@traitors/server';
import { JoinSchema } from '@traitors/shared';
import { checkOrigin, err, findGame, json, parseBody, setSessionCookie } from '@/lib/http';

export const dynamic = 'force-dynamic';

const joinRate = new Map<string, number[]>();

export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
  const now = Date.now();
  const recent = (joinRate.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 10) return err('Too many attempts, wait a minute.', 429);
  joinRate.set(ip, [...recent, now]);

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
