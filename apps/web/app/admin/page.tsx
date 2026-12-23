'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { PRESETS } from '@traitors/engine';
import { AVATAR_COLOURS, AVATAR_EMOJIS } from '@traitors/shared';
import { Avatar } from '@/components/ui';

interface GameListItem {
  code: string;
  name: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

/** Platform owner page: create games from presets, list existing games (section 15). */
export default function Admin() {
  const router = useRouter();
  const [key, setKey] = useState('');
  const [preset, setPreset] = useState('quick_evening');
  const [name, setName] = useState(PRESETS.quick_evening!.config.name as string);
  const [hostName, setHostName] = useState('');
  const [pin, setPin] = useState('');
  const [emoji, setEmoji] = useState<string>(AVATAR_EMOJIS[0]);
  const [color, setColor] = useState<string>(AVATAR_COLOURS[6]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [games, setGames] = useState<GameListItem[]>([]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage is only readable after hydration
  useEffect(() => setKey(localStorage.getItem('platformKey') ?? ''), []);
  // The key the server has accepted or that was saved; only this one is ever sent for the
  // game list, so typing in the field does not fire a wrong guess per keystroke.
  const [checkedKey, setCheckedKey] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage is only readable after hydration
  useEffect(() => setCheckedKey(localStorage.getItem('platformKey') ?? (process.env.NODE_ENV === 'production' ? null : '')), []);
  useEffect(() => {
    if (checkedKey === null) return;
    void fetch('/api/admin/games', { headers: { 'x-platform-key': checkedKey } })
      .then(async (r) => {
        if (r.ok) return ((await r.json()) as { games: GameListItem[] }).games;
        const e = (await r.json().catch(() => ({}))) as { error?: string };
        if (r.status === 429) setError(e.error ?? 'Locked out for a while');
        return [];
      })
      .then(setGames);
  }, [checkedKey, reload]);

  async function manage(body: { op: 'delete'; code: string } | { op: 'purge'; days: number }) {
    const res = await fetch('/api/admin/games', { method: 'POST', headers: { 'content-type': 'application/json', 'x-platform-key': key }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as { deleted?: string[]; error?: string };
    setNote(res.ok ? (data.deleted?.length ? `Deleted ${data.deleted.join(', ')}` : 'Nothing to delete') : (data.error ?? 'Failed'));
    setReload((n) => n + 1);
  }

  function remove(g: GameListItem) {
    const live = g.status === 'running' || g.status === 'paused';
    const msg = `Delete ${g.code} “${g.name}” for good?${live ? '\n\nThis game is IN PLAY. Everyone in it will lose it.' : ''}\n\nIts players, chat and history are removed and cannot be recovered.`;
    if (window.confirm(msg)) void manage({ op: 'delete', code: g.code });
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    localStorage.setItem('platformKey', key);
    const res = await fetch('/api/games', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-platform-key': key },
      body: JSON.stringify({ config: { ...PRESETS[preset]!.config, name }, host: { name: hostName, pin, avatar: { emoji, color } } }),
    });
    const data = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
    setBusy(false);
    if (!res.ok || !data.code) return setError(data.error ?? 'Could not create the game');
    router.push(`/g/${data.code}`);
  }

  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 p-5">
      <h1 className="font-display text-3xl text-gold">New game</h1>
      <form onSubmit={create} className="card flex flex-col gap-3 p-4 text-sm">
        <label>
          Platform key
          <input
            className="input mt-1"
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onBlur={() => {
              if (key && key !== checkedKey) {
                localStorage.setItem('platformKey', key);
                setCheckedKey(key);
              }
            }}
            autoComplete="current-password"
          />
        </label>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1">Format</legend>
          {Object.entries(PRESETS).map(([id, p]) => (
            <label key={id} className={`flex cursor-pointer gap-2 rounded-lg border p-2 ${preset === id ? 'border-gold bg-gold/10' : 'border-edge'}`}>
              <input
                type="radio"
                name="preset"
                checked={preset === id}
                onChange={() => {
                  setPreset(id);
                  setName(p.config.name as string);
                }}
              />
              <span>
                <b>{p.label}</b>
                <br />
                <span className="text-muted">{p.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <label>
          Game name
          <input className="input mt-1" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
        </label>
        <p className="mt-2 text-muted">You are the host and a player. You will not see anyone’s role.</p>
        <label>
          Your name
          <input className="input mt-1" value={hostName} onChange={(e) => setHostName(e.target.value)} maxLength={24} required />
        </label>
        <label>
          Your 4-digit PIN
          <input className="input mt-1 tracking-[0.5em]" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" required />
        </label>
        <div className="flex items-center gap-2">
          <Avatar p={{ name: hostName, avatar: { emoji, color } }} size={40} />
          <select className="input w-20" value={emoji} onChange={(e) => setEmoji(e.target.value)} aria-label="Avatar">
            {AVATAR_EMOJIS.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <div className="flex flex-wrap gap-1">
            {AVATAR_COLOURS.map((c) => (
              <button type="button" key={c} onClick={() => setColor(c)} className={`h-6 w-6 rounded-full ${c === color ? 'ring-2 ring-gold' : ''}`} style={{ background: c }} aria-label={c} />
            ))}
          </div>
        </div>
        {error ? <p className="text-blood">{error}</p> : null}
        <button className="btn btn-gold mt-2 text-base" disabled={busy || pin.length !== 4 || !hostName.trim()}>
          {busy ? 'Creating…' : 'Create game'}
        </button>
        <p className="text-muted">Players, days and everything else can be changed in the lobby.</p>
      </form>
      {games.length ? (
        <section className="card p-4 text-sm">
          <h2 className="font-display mb-2 text-xl text-gold">Games</h2>
          <ul className="flex flex-col gap-1">
            {games.map((g) => (
              <li key={g.code} className="flex items-center justify-between gap-2">
                <a className="flex-1 truncate underline" href={`/g/${g.code}`}>
                  {g.code} · {g.name}
                </a>
                <span className="text-muted">{g.status}</span>
                <button type="button" className="btn btn-ghost px-2 py-0.5 text-xs" onClick={() => remove(g)} aria-label={`Delete ${g.code}`}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="btn btn-ghost mt-3 w-full text-xs"
            onClick={() => {
              if (window.confirm('Delete every finished or never-started game untouched for 7 days? Games in play are kept.')) void manage({ op: 'purge', days: 7 });
            }}
          >
            Clean up: delete old finished and unstarted games (7+ days)
          </button>
          {note ? <p className="mt-2 text-muted">{note}</p> : null}
        </section>
      ) : null}
    </main>
  );
}
