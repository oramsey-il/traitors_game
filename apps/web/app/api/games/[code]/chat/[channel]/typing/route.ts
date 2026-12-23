import { typingSignal } from '@traitors/server';
import { checkOrigin, currentPlayer, err, json } from '@/lib/http';

export const dynamic = 'force-dynamic';

const CHANNEL = /^(public|traitors|graveyard|team:[a-z0-9]+)$/;

export async function POST(req: Request, ctx: { params: Promise<{ code: string; channel: string }> }) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  const { code, channel: raw } = await ctx.params;
  const channel = decodeURIComponent(raw);
  if (!CHANNEL.test(channel)) return err('Unknown channel', 404);
  const me = await currentPlayer(code);
  if (!me) return err('Not signed in', 401);
  const res = await typingSignal(me.game.id, me.playerId, channel);
  if (!res.ok) return err(res.error, res.status);
  return json({ ok: true });
}
