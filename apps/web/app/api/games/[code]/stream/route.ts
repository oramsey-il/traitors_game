import type { Viewer } from '@traitors/shared';
import { sseResponse } from '@/lib/sse';
import { currentPlayer, err } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Server-Sent Events, filtered per viewer (section 9.1). Supports Last-Event-ID
 * (the event seq) so a reconnecting client receives exactly what it missed.
 */
export async function GET(req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const me = await currentPlayer(code);
  if (!me) return err('Not signed in', 401);
  const viewer: Viewer = { kind: 'player', playerId: me.playerId };
  const lastId = Number(req.headers.get('last-event-id') ?? new URL(req.url).searchParams.get('since') ?? '0') || 0;
  return sseResponse(req, me.game.id, viewer, lastId);
}
