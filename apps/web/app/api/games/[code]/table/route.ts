import { viewerState } from '@traitors/server';
import { err, json, tableGame } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** Public-only snapshot for the table screen. */
export async function GET(req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const game = await tableGame(code, new URL(req.url).searchParams.get('t'));
  if (!game) return err('This table link is not valid. Ask the host for a new one.', 401);
  const state = await viewerState(game.id, { kind: 'table' });
  if (!state) return err('Game not found', 404);
  return json(state);
}
