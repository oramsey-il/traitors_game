import { chatHistory, sendChat } from '@traitors/server';
import { ChatSendSchema } from '@traitors/shared';
import { checkOrigin, currentPlayer, err, json, parseBody } from '@/lib/http';

export const dynamic = 'force-dynamic';

const CHANNEL = /^(public|traitors|graveyard|team:[a-z0-9]+)$/;

export async function GET(req: Request, ctx: { params: Promise<{ code: string; channel: string }> }) {
  const { code, channel: raw } = await ctx.params;
  const channel = decodeURIComponent(raw);
  if (!CHANNEL.test(channel)) return err('Unknown channel', 404);
  const me = await currentPlayer(code);
  if (!me) return err('Not signed in', 401);
  const before = Number(new URL(req.url).searchParams.get('before') ?? '') || null;
  const res = await chatHistory(me.game.id, me.playerId, channel, before);
  if (!res.ok) return err(res.error, res.status);
  return json({ messages: res.messages });
}

export async function POST(req: Request, ctx: { params: Promise<{ code: string; channel: string }> }) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  const { code, channel: raw } = await ctx.params;
  const channel = decodeURIComponent(raw);
  if (!CHANNEL.test(channel)) return err('Unknown channel', 404);
  const me = await currentPlayer(code);
  if (!me) return err('Not signed in', 401);
  const body = await parseBody(req, ChatSendSchema);
  if (!body.ok) return body.res;
  const res = await sendChat(me.game.id, me.playerId, channel, body.data.body, body.data.replyTo ?? null);
  if (!res.ok) return err(res.error, res.status);
  return json({ ok: true });
}
