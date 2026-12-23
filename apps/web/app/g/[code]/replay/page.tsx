'use client';

import { use, useEffect, useMemo, useState } from 'react';
import type { StoredEvent, ViewerState } from '@traitors/shared';
import { api } from '@/lib/client';

/** Post-game replay: every event, secrets included, filterable by day (section 13.1). */
export default function Replay({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const [events, setEvents] = useState<StoredEvent[] | null>(null);
  const [state, setState] = useState<ViewerState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'story' | 'all'>('story');

  useEffect(() => {
    void api<{ events: StoredEvent[] }>(`/api/games/${code}/replay`).then((r) => (r.ok ? setEvents(r.data.events) : setError(r.error)));
    void api<ViewerState>(`/api/games/${code}/state`).then((r) => r.ok && setState(r.data));
  }, [code]);

  const name = useMemo(() => {
    const m = new Map(state?.players.map((p) => [p.id, p.name]));
    return (id: unknown) => (typeof id === 'string' ? (m.get(id) ?? id) : '—');
  }, [state]);

  const STORY = new Set(['GAME_STARTED', 'STEP_OPENED', 'VOTE_CAST', 'VOTE_REVEALED', 'TIE_REVOTE_STARTED', 'RANDOM_TIEBREAK', 'PLAYER_BANISHED', 'NIGHT_PICK', 'MURDER_RESOLVED', 'MORNING_ANNOUNCEMENT', 'RECRUIT_RESPONDED', 'ENDGAME_VOTE_CAST', 'ENDGAME_RESULT', 'MINIGAME_RESULT', 'CHAT_MESSAGE', 'GAME_FINISHED', 'ROLE_ASSIGNED']);

  function describe(e: StoredEvent): string {
    const p = e.payload;
    switch (e.type) {
      case 'ROLE_ASSIGNED':
        return `${name((e.audience as { ids?: string[] }).ids?.[0])} is ${p.role}`;
      case 'VOTE_CAST':
        return `🗳️ ${name(p.voterId)} votes for ${name(p.targetId)} (round ${p.round})`;
      case 'VOTE_REVEALED':
        return `Revealed: ${name(p.voterId)} → ${name(p.targetId)}`;
      case 'NIGHT_PICK':
        return `🗡️ ${name(p.traitorId)} picks ${name(p.targetId)} to ${p.kind}`;
      case 'MURDER_RESOLVED':
        return `Night resolved: victim ${name(p.victimId)}${p.recruitTargetId ? `, recruit offer to ${name(p.recruitTargetId)}` : ''}`;
      case 'RECRUIT_RESPONDED':
        return `${name(p.targetId)} ${p.accept ? 'ACCEPTED' : p.expired ? 'let the offer expire' : 'refused'} the traitors’ offer`;
      case 'ENDGAME_VOTE_CAST':
        return `${name(p.voterId)} chose ${p.choice}`;
      case 'PLAYER_BANISHED':
        return `⚖️ ${name(p.playerId)} banished (${p.role ?? 'role hidden'})`;
      case 'MORNING_ANNOUNCEMENT':
        return p.victimId ? `☀️ ${name(p.victimId)} found murdered` : '☀️ Quiet night';
      case 'CHAT_MESSAGE':
        return `[${p.channel}] ${p.senderId ? name(p.senderId) : 'System'}: ${p.body}`;
      case 'STEP_OPENED':
        return `— ${p.kind} (day ${p.day}${p.round ? `, round ${p.round}` : ''}) —`;
      default:
        return `${e.type} ${JSON.stringify(p).slice(0, 120)}`;
    }
  }

  if (error) return <main className="p-6 text-center text-muted">{error}</main>;
  if (!events) return <main className="p-6 text-center text-muted">Loading…</main>;
  const shown = events.filter((e) => filter === 'all' || STORY.has(e.type));
  return (
    <main className="mx-auto max-w-lg p-4">
      <h1 className="font-display text-3xl text-gold">The full story</h1>
      <div className="my-3 flex gap-2">
        <button className={`btn py-1 text-sm ${filter === 'story' ? 'btn-gold' : 'btn-ghost'}`} onClick={() => setFilter('story')}>
          Story
        </button>
        <button className={`btn py-1 text-sm ${filter === 'all' ? 'btn-gold' : 'btn-ghost'}`} onClick={() => setFilter('all')}>
          Every event
        </button>
        <a className="btn btn-ghost ml-auto py-1 text-sm" href={`/g/${code}`}>
          Back
        </a>
      </div>
      <ol className="flex flex-col gap-1 text-sm">
        {shown.map((e) => (
          <li
            key={e.seq}
            className={`rounded px-2 py-1 ${e.audience.kind === 'system' || e.audience.kind === 'role' ? 'bg-traitor/10' : e.type === 'STEP_OPENED' ? 'mt-3 text-gold' : 'bg-black/20'}`}
          >
            <span className="mr-2 text-[10px] text-muted">{new Date(e.createdAt).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</span>
            {describe(e)}
          </li>
        ))}
      </ol>
    </main>
  );
}
