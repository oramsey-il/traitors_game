/**
 * Read side: viewer-scoped snapshots and event streams. Every byte a client
 * receives passes through engine.project() or the audience filter here.
 */
import { canRead, project } from '@traitors/engine';
import { eventsSince, gameById, getDb, listMessages } from '@traitors/db';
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
  return {
    ok: true,
    messages: rows.map((r) => ({ id: r.id, channel: r.channel, senderId: r.senderId, body: r.body, createdAt: r.createdAt.toISOString(), seq: r.seq })),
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
