import { sseResponse } from '@/lib/sse';
import { err, tableGame } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const url = new URL(req.url);
  const game = await tableGame(code, url.searchParams.get('t'));
  if (!game) return err('Invalid table link', 401);
  const lastId = Number(req.headers.get('last-event-id') ?? url.searchParams.get('since') ?? '0') || 0;
  return sseResponse(req, game.id, { kind: 'table' }, lastId);
}
