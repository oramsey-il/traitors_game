import { ping } from '@traitors/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await ping();
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
