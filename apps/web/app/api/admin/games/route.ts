import { z } from 'zod';
import { deleteGameByCode, getDb, listGames, purgeGames } from '@traitors/db';
import { err, json, parseBody, platformKeyDenied } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const denied = platformKeyDenied(req);
  if (denied) return denied;
  const rows = await listGames(await getDb());
  return json({ games: rows.map((g) => ({ code: g.code, name: g.name, status: g.status, createdAt: g.createdAt, updatedAt: g.updatedAt })) });
}

const Body = z.discriminatedUnion('op', [
  z.object({ op: z.literal('delete'), code: z.string().regex(/^[A-Z0-9]{4,8}$/i) }),
  z.object({ op: z.literal('purge'), days: z.number().int().min(1).max(365) }),
]);

/** Platform owner: delete one game for good, or purge old games that are not in play. */
export async function POST(req: Request) {
  const denied = platformKeyDenied(req);
  if (denied) return denied;
  const body = await parseBody(req, Body);
  if (!body.ok) return body.res;
  const db = await getDb();
  if (body.data.op === 'delete') {
    const ok = await deleteGameByCode(db, body.data.code);
    return ok ? json({ deleted: [body.data.code.toUpperCase()] }) : err('No game with that code', 404);
  }
  const deleted = await purgeGames(db, new Date(Date.now() - body.data.days * 24 * 3600_000));
  return json({ deleted });
}
