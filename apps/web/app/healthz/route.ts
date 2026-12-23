import { ping } from '@traitors/db';
import { lastTickAt } from '@traitors/server';

export const dynamic = 'force-dynamic';

/** Health check: database reachable; reports when the tick worker last ran. */
export async function GET() {
  const last = lastTickAt();
  const tickAgeSeconds = last === null ? null : Math.round((Date.now() - last) / 1000);
  try {
    await ping();
    return Response.json({ ok: true, tickAgeSeconds });
  } catch {
    return Response.json({ ok: false, tickAgeSeconds }, { status: 503 });
  }
}
