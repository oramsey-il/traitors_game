import { z } from 'zod';
import { checkOrigin, err, findGame, json, parseBody } from '@/lib/http';
import { clientIp } from '@/lib/ratelimit';
import { tableUnlock } from '@/lib/table-unlock';

export const dynamic = 'force-dynamic';

const Body = z.object({ pin: z.string().max(10) });

/** Table screen: swap the game's table PIN for a table token (sent as `t` on the table routes). */
export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  const { code } = await ctx.params;
  const game = await findGame(code);
  if (!game) return err('No game with that code.', 404);
  const body = await parseBody(req, Body);
  if (!body.ok) return body.res;
  const res = tableUnlock(game, body.data.pin.trim(), clientIp(req));
  if (!res.ok) return err(res.error, res.status);
  return json({ token: res.token });
}
