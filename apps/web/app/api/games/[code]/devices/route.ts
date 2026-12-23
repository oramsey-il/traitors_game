import { cookies } from 'next/headers';
import { listDevices, signOutOthers } from '@traitors/server';
import { checkOrigin, cookieName, currentPlayer, err, json } from '@/lib/http';

export const dynamic = 'force-dynamic';

async function tokenFor(code: string) {
  return (await cookies()).get(cookieName(code))?.value;
}

/** The signed-in player's own devices. */
export async function GET(_req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const me = await currentPlayer(code);
  if (!me) return err('Not signed in', 401);
  return json({ devices: await listDevices(me.playerId, await tokenFor(me.game.code)) });
}

/** Sign out every other device of the signed-in player. */
export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  const { code } = await ctx.params;
  const me = await currentPlayer(code);
  const token = me ? await tokenFor(me.game.code) : undefined;
  if (!me || !token) return err('Not signed in', 401);
  return json({ signedOut: await signOutOthers(me.playerId, token) });
}
