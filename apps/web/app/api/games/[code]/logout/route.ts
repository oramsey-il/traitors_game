import { cookies } from 'next/headers';
import { endSession } from '@traitors/server';
import { checkOrigin, cookieName, err, json } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  if (!checkOrigin(req)) return err('Bad origin', 403);
  const { code } = await ctx.params;
  const jar = await cookies();
  const token = jar.get(cookieName(code))?.value;
  if (token) await endSession(token);
  const res = json({ ok: true });
  res.cookies.delete(cookieName(code));
  return res;
}
