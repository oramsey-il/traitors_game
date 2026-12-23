import { z } from 'zod';
import { subscribePush, unsubscribePush } from '@traitors/server';
import { checkOrigin, currentPlayer, err, json, parseBody } from '@/lib/http';

export const dynamic = 'force-dynamic';

const SubSchema = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
});

export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  const { code } = await ctx.params;
  const me = await currentPlayer(code);
  if (!me) return err('Not signed in', 401);
  const body = await parseBody(req, SubSchema);
  if (!body.ok) return body.res;
  await subscribePush(me.game.id, me.playerId, body.data);
  return json({ ok: true });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ code: string }> }) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  const { code } = await ctx.params;
  const me = await currentPlayer(code);
  if (!me) return err('Not signed in', 401);
  const body = await parseBody(req, z.object({ endpoint: z.string().max(1000) }));
  if (!body.ok) return body.res;
  await unsubscribePush(body.data.endpoint);
  return json({ ok: true });
}
