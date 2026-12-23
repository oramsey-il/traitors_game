import { vapidPublicKey } from '@traitors/server';
import { json } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** The VAPID public key, or null when push is not configured on this server. */
export async function GET() {
  return json({ key: vapidPublicKey() });
}
