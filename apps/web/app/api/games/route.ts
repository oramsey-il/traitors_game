import { z } from 'zod';
import { createGame, createSession } from '@traitors/server';
import { AvatarSchema, NameSchema, PinSchema } from '@traitors/shared';
import { checkOrigin, err, json, parseBody, platformKeyDenied, setSessionCookie } from '@/lib/http';
import { LIMITS, clientIp, overLimit } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

const CreateSchema = z.object({
  config: z.record(z.string(), z.unknown()),
  host: z.object({ name: NameSchema, pin: PinSchema, avatar: AvatarSchema }),
});

/** Create a game (platform owner only: x-platform-key). The creator becomes the host and is signed in. */
export async function POST(req: Request) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  if (overLimit(`create:${clientIp(req)}`, LIMITS.create.max, LIMITS.create.windowMs)) return err('Too many games at once, wait a minute.', 429);
  const denied = platformKeyDenied(req);
  if (denied) return denied;
  const body = await parseBody(req, CreateSchema);
  if (!body.ok) return body.res;
  const res = await createGame(body.data);
  if (!res.ok) return err(res.error, res.status);
  const token = await createSession(res.gameId, res.hostPlayerId, req.headers.get('user-agent'));
  return setSessionCookie(json({ code: res.code }), res.code, token);
}
