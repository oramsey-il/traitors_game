/**
 * Web push (section 14). Every notification text is generic and identical for
 * all roles, so a lock screen never gives anything away: a traitor's phone
 * lights up at exactly the same moments, with the same words, as everyone's.
 * Only public events and @mentions (to the mentioned reader) trigger pushes.
 */
import { sendNotification, setVapidDetails } from 'web-push';
import { deletePushSubscription, getDb, pushSubscriptionsFor, savePushSubscription } from '@traitors/db';
import type { StoredEvent } from '@traitors/shared';
import { canSee } from '@traitors/shared';

export function pushConfigured(): boolean {
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

export function vapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY ?? null;
}

let configured = false;
function ensureConfigured() {
  if (configured || !pushConfigured()) return configured;
  setVapidDetails(process.env.VAPID_SUBJECT ?? 'mailto:admin@example.invalid', process.env.VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  configured = true;
  return true;
}

export async function subscribePush(gameId: string, playerId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }) {
  await savePushSubscription(await getDb(), { endpoint: sub.endpoint, gameId, playerId, p256dh: sub.keys.p256dh, auth: sub.keys.auth });
}

export async function unsubscribePush(endpoint: string) {
  await deletePushSubscription(await getDb(), endpoint);
}

const STEP_TEXT: Record<string, string> = {
  MINIGAME: 'A new mission has begun.',
  ROUNDTABLE: 'The round table is open.',
  NIGHT: 'Night falls.',
  MORNING: 'Morning has come.',
  ENDGAME_DECISION: 'The endgame: time to decide.',
  ROLE_REVEAL: 'Time to see your role.',
};

interface Note {
  body: string;
  /** null = every subscribed player */
  to: string[] | null;
  tag: string;
}

/** Pure: which generic notifications a batch of stored events produces. Exported for tests. */
export function notificationsFor(events: StoredEvent[], players: Array<{ id: string; name: string }>): Note[] {
  const out: Note[] = [];
  for (const e of events) {
    const p = e.payload;
    if (e.type === 'STEP_OPENED' && e.audience.kind === 'public') {
      const body = STEP_TEXT[String(p.kind)];
      if (body) out.push({ body, to: null, tag: 'step' });
    } else if (e.type === 'VOTING_OPENED' && e.audience.kind === 'public') {
      out.push({ body: 'Voting is open.', to: null, tag: 'step' });
    } else if (e.type === 'GAME_FINISHED') {
      out.push({ body: 'The game is over. Every secret is about to come out.', to: null, tag: 'step' });
    } else if (e.type === 'SYNC_BUZZ') {
      out.push({ body: 'Look at your phone.', to: null, tag: 'buzz' });
    } else if (e.type === 'CHAT_MESSAGE' && typeof p.body === 'string' && p.senderId) {
      const text = p.body.toLowerCase();
      const mentioned = players.filter(
        (x) => x.id !== p.senderId && text.includes(`@${x.name.toLowerCase()}`) && canSee(e.audience, { kind: 'player', playerId: x.id }),
      );
      // Same words whichever channel it was in, so a traitor-chat mention looks like any other.
      if (mentioned.length) out.push({ body: 'Someone mentioned you in chat.', to: mentioned.map((x) => x.id), tag: 'mention' });
    }
  }
  return out;
}

/** Fire-and-forget after a command commits. Never throws. */
export async function pushForEvents(gameId: string, gameName: string, code: string, events: StoredEvent[], players: Array<{ id: string; name: string }>) {
  try {
    if (!ensureConfigured()) return;
    const notes = notificationsFor(events, players);
    if (!notes.length) return;
    const db = await getDb();
    const subs = await pushSubscriptionsFor(db, gameId);
    if (!subs.length) return;
    // One push per subscription per batch: the last step note wins, mentions are added.
    const jobs: Array<Promise<unknown>> = [];
    for (const sub of subs) {
      const mine = notes.filter((n) => n.to === null || n.to.includes(sub.playerId));
      if (!mine.length) continue;
      const note = mine.at(-1)!;
      const payload = JSON.stringify({ title: gameName, body: note.body, tag: `${code}:${note.tag}`, url: `/g/${code}` });
      jobs.push(
        sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, { TTL: 3600, urgency: 'high' }).catch(async (err: { statusCode?: number }) => {
          if (err?.statusCode === 404 || err?.statusCode === 410) await deletePushSubscription(db, sub.endpoint).catch(() => undefined);
        }),
      );
    }
    await Promise.all(jobs);
  } catch {
    // Notifications are best-effort.
  }
}
