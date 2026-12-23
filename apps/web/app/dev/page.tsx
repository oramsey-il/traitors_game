'use client';

import { useEffect, useState } from 'react';
import type { ViewerState } from '@traitors/shared';
import { api } from '@/lib/client';

/**
 * Dev tools (section 16): bot fill, force advance, time warp, impersonation.
 * The API refuses all of these in production unless DEV_TOOLS=1.
 */
export default function Dev() {
  const [code, setCode] = useState('');
  const [log, setLog] = useState<string[]>([]);
  const [players, setPlayers] = useState<ViewerState['players']>([]);
  const say = (m: string) => setLog((l) => [m, ...l].slice(0, 20));

  // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage is only readable after hydration
  useEffect(() => setCode(localStorage.getItem('devCode') ?? ''), []);
  useEffect(() => {
    if (code) localStorage.setItem('devCode', code);
  }, [code]);

  async function op(body: object, label: string) {
    const r = await api<Record<string, unknown>>('/api/dev', body);
    say(r.ok ? `${label}: ${JSON.stringify(r.data)}` : `${label} failed: ${r.error}`);
    return r;
  }

  async function loadPlayers() {
    const r = await api<ViewerState>(`/api/games/${code}/state`);
    if (r.ok) setPlayers(r.data.players);
    else say(`Sign in to ${code} first to list players (${r.error})`);
  }

  return (
    <main className="mx-auto flex max-w-md flex-col gap-3 p-5 text-sm">
      <h1 className="font-display text-3xl text-gold">Dev tools</h1>
      <input className="input font-mono uppercase" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Game code" />
      <div className="grid grid-cols-2 gap-2">
        <button className="btn btn-gold" onClick={() => op({ op: 'fill', code, count: 8 }, 'Bot fill ×8')}>
          Fill with 8 bots
        </button>
        <button className="btn btn-ghost" onClick={() => op({ op: 'fill', code, count: 1 }, 'Bot +1')}>
          +1 bot
        </button>
        <button className="btn btn-ghost" onClick={() => op({ op: 'advance', code }, 'Force advance')}>
          Force advance
        </button>
        <button className="btn btn-ghost" onClick={() => op({ op: 'warp', minutes: 5 }, 'Warp 5 min')}>
          Warp +5 min
        </button>
        <button className="btn btn-ghost" onClick={() => op({ op: 'warp', minutes: 60 }, 'Warp 1 h')}>
          Warp +1 h
        </button>
        <button className="btn btn-ghost" onClick={() => op({ op: 'warp', minutes: 12 * 60 }, 'Warp 12 h')}>
          Warp +12 h
        </button>
      </div>
      <button className="btn btn-ghost" onClick={loadPlayers}>
        List players to impersonate
      </button>
      <ul className="flex flex-col gap-1">
        {players.map((p) => (
          <li key={p.id} className="flex items-center justify-between">
            <span>
              {p.avatar.emoji} {p.name} <span className="text-muted">({p.publicStatus})</span>
            </span>
            <button
              className="btn btn-ghost py-1 text-xs"
              onClick={async () => {
                const r = await op({ op: 'impersonate', code, playerId: p.id }, `Impersonate ${p.name}`);
                if (r.ok) window.open(`/g/${code}`, '_self');
              }}
            >
              Become
            </button>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">Impersonation replaces this browser’s session for the game. Use a private window per player to test several at once.</p>
      <ol className="mt-2 flex flex-col gap-1 font-mono text-xs text-muted">
        {log.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ol>
    </main>
  );
}
