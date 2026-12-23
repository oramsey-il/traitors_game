/**
 * Host routes (section 8.3). Role-blind: this module imports only the command
 * service and host-repo, never the secrets module. Host commands are authorised
 * by the engine (is_host) and return no secret data.
 */
import { resetPin, runCommand } from '@traitors/server';
import { HostActionSchema } from '@traitors/shared';
import { getDb } from '@traitors/db';
import { isHostPlayer, playerExists } from '@traitors/db/host-repo';
import { checkOrigin, currentPlayer, err, json, parseBody } from '@/lib/http';
import { LIMITS, overLimit } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  const { code } = await ctx.params;
  const me = await currentPlayer(code);
  if (!me) return err('Not signed in', 401);
  if (overLimit(`act:${me.playerId}`, LIMITS.action.max, LIMITS.action.windowMs)) return err('Slow down a little.', 429);
  const body = await parseBody(req, HostActionSchema);
  if (!body.ok) return body.res;
  const action = body.data;
  if (action.type === 'ResetPin') {
    const db = await getDb();
    if (!(await isHostPlayer(db, me.game.id, me.playerId))) return err('Only the host can do that.', 403);
    if (!(await playerExists(db, me.game.id, action.playerId))) return err('Unknown player', 404);
    await resetPin(me.game.id, action.playerId, action.pin);
    return json({ ok: true });
  }
  const res = await runCommand(me.game.id, { ...action, actorId: me.playerId } as never);
  if (!res.ok) return err(res.error, res.status);
  return json({ ok: true });
}
