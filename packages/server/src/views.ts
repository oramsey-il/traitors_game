/**
 * Read side: viewer-scoped snapshots and event streams. Every byte a client
 * receives passes through engine.project() or the audience filter here.
 */
import { canRead, project } from '@traitors/engine';
import { eventsSince, gameById, getDb, listMessages, messagesByIds, reactionsFor } from '@traitors/db';
import { loadState } from '@traitors/db/secrets';
import { type ChatMessageView, type StoredEvent, type Viewer, type ViewerState, canSee } from '@traitors/shared';
import { clock } from './clock';
import { sha256 } from './crypto';

export async function viewerState(gameId: string, viewer: Viewer): Promise<ViewerState | null> {
  const db = await getDb();
  const [state, row] = await Promise.all([loadState(db, gameId), gameById(db, gameId)]);
  if (!state || !row) return null;
  return project(state, viewer, {
    serverNow: clock.now(),
    lastSeq: row.seq,
    verifyCommitment: (canonical, salt) => sha256(canonical + salt),
  });
}

/** Events after `afterSeq` that this viewer may see. */
export async function visibleEventsSince(gameId: string, viewer: Viewer, afterSeq: number): Promise<StoredEvent[]> {
  const db = await getDb();
  const all = await eventsSince(db, gameId, afterSeq);
  return all.filter((e) => canSee(e.audience, viewer));
}

export function filterForViewer(events: StoredEvent[], viewer: Viewer): StoredEvent[] {
  return events.filter((e) => canSee(e.audience, viewer));
}

export async function chatHistory(
  gameId: string,
  playerId: string,
  channel: string,
  beforeSeq: number | null,
): Promise<{ ok: true; messages: ChatMessageView[] } | { ok: false; status: number; error: string }> {
  const db = await getDb();
  const state = await loadState(db, gameId);
  if (!state) return { ok: false, status: 404, error: 'Game not found' };
  if (!canRead(state, playerId, channel)) return { ok: false, status: 403, error: 'Not allowed' };
  const rows = await listMessages(db, gameId, channel, beforeSeq);
  const replyIds = [...new Set(rows.map((r) => r.replyTo).filter((x): x is string => !!x))];
  const refs = new Map((await messagesByIds(db, gameId, replyIds)).filter((m) => m.channel === channel).map((m) => [m.id, m]));
  const reactions = new Map<string, Record<string, string[]>>();
  for (const r of await reactionsFor(db, rows.map((m) => m.id))) {
    const byEmoji = reactions.get(r.messageId) ?? {};
    (byEmoji[r.emoji] ??= []).push(r.playerId);
    reactions.set(r.messageId, byEmoji);
  }
  return {
    ok: true,
    messages: rows.map((r) => {
      const ref = r.replyTo ? refs.get(r.replyTo) : undefined;
      return {
        id: r.id,
        channel: r.channel,
        senderId: r.senderId,
        body: r.body,
        createdAt: r.createdAt.toISOString(),
        seq: r.seq,
        replyTo: ref ? { id: ref.id, senderId: ref.senderId, body: ref.body.slice(0, 120) } : null,
        reactions: reactions.get(r.id) ?? {},
      };
    }),
  };
}

/** Post-game replay: every event, including system and role audiences (section 13.1). */
export async function replay(gameId: string): Promise<{ ok: true; events: StoredEvent[] } | { ok: false; status: number; error: string }> {
  const db = await getDb();
  const state = await loadState(db, gameId);
  if (!state) return { ok: false, status: 404, error: 'Game not found' };
  if (state.status !== 'finished') return { ok: false, status: 403, error: 'The replay opens when the game is over.' };
  return { ok: true, events: await eventsSince(db, gameId, 0, 100_000) };
}
