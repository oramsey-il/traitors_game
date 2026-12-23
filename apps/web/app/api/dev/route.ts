import { z } from 'zod';
import { getDb, gameByCode } from '@traitors/db';
import { clockOffset, createSession, devToolsEnabled, fillBots, hostIdOf, runCommand, warpClock } from '@traitors/server';
import { err, json, parseBody, platformKeyDenied, setSessionCookie } from '@/lib/http';

export const dynamic = 'force-dynamic';

const DevSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('fill'), code: z.string(), count: z.number().int().min(1).max(19) }),
  z.object({ op: z.literal('warp'), minutes: z.number().min(0).max(24 * 60) }),
  z.object({ op: z.literal('advance'), code: z.string() }),
  z.object({ op: z.literal('impersonate'), code: z.string(), playerId: z.string() }),
  z.object({ op: z.literal('clock') }),
]);

/**
 * Dev tools (section 16). Disabled in production unless DEV_TOOLS=1, and there they also need the
 * platform key: impersonation reveals roles, so the flag alone must never open them to anyone.
 */
export async function POST(req: Request) {
  if (!devToolsEnabled()) return err('Dev tools are switched off on this server. Set DEV_TOOLS=1 to use them.', 404);
  if (process.env.NODE_ENV === 'production') {
    const denied = platformKeyDenied(req);
    if (denied) return denied;
  }
  const body = await parseBody(req, DevSchema);
  if (!body.ok) return body.res;
  const b = body.data;
  if (b.op === 'warp') {
    warpClock(b.minutes * 60_000);
    return json({ offsetMs: clockOffset() });
  }
  if (b.op === 'clock') return json({ offsetMs: clockOffset() });
  const game = await gameByCode(await getDb(), b.code);
  if (!game) return err('No such game', 404);
  if (b.op === 'fill') return json(await fillBots(game.id, b.count));
  if (b.op === 'advance') {
    const host = await hostIdOf(game.id);
    const res = await runCommand(game.id, { type: 'HostAdvance', actorId: host!, stepIndex: game.stepIndex });
    return res.ok ? json({ ok: true }) : err(res.error, res.status);
  }
  const token = await createSession(game.id, b.playerId, 'dev-impersonate');
  return setSessionCookie(json({ ok: true }), game.code, token);
}
