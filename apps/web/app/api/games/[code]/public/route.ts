import { findGame, err, json } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const game = await findGame(code);
  if (!game) return err('No game with that code', 404);
  return json({ code: game.code, name: game.name, status: game.status });
}
