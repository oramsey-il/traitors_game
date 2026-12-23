import { getDb, listGames } from '@traitors/db';
import { err, json, platformKeyOk } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!platformKeyOk(req)) return err('Wrong platform key', 401);
  const rows = await listGames(await getDb());
  return json({ games: rows.map((g) => ({ code: g.code, name: g.name, status: g.status, createdAt: g.createdAt })) });
}
