'use client';

import { useEffect, useState } from 'react';
import { AVATAR_COLOURS, AVATAR_EMOJIS } from '@traitors/shared';
import { api } from '@/lib/client';
import { Avatar, Card } from './ui';

export function JoinForm({ code, onDone }: { code: string; onDone: () => void }) {
  const [info, setInfo] = useState<{ name: string; status: string } | null>(null);
  const [mode, setMode] = useState<'join' | 'login'>('join');
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  // A varied but deterministic default look, so render stays pure.
  const seed = [...code].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 1_000_003, 7);
  const [emoji, setEmoji] = useState<string>(AVATAR_EMOJIS[seed % AVATAR_EMOJIS.length]!);
  const [color, setColor] = useState<string>(AVATAR_COLOURS[Math.floor(seed / 16) % AVATAR_COLOURS.length]!);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api<{ name: string; status: string }>(`/api/games/${code}/public`).then((r) => {
      if (r.ok) {
        setInfo(r.data);
        if (r.data.status !== 'lobby') setMode('login');
      } else setError(r.error);
    });
  }, [code]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res =
      mode === 'join'
        ? await api(`/api/games/${code}/join`, { name, pin, avatar: { emoji, color } })
        : await api(`/api/games/${code}/login`, { name, pin });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    onDone();
  }

  const started = info && info.status !== 'lobby';

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-5">
      <div className="text-center">
        <p className="text-xs uppercase tracking-[0.3em] text-muted">Game {code}</p>
        <h1 className="font-display mt-1 text-3xl text-gold">{info?.name ?? 'Traitors'}</h1>
      </div>
      <Card>
        <div className="mb-4 grid grid-cols-2 gap-2">
          <button className={`btn ${mode === 'join' ? 'btn-gold' : 'btn-ghost'}`} onClick={() => setMode('join')} disabled={!!started} type="button">
            Join
          </button>
          <button className={`btn ${mode === 'login' ? 'btn-gold' : 'btn-ghost'}`} onClick={() => setMode('login')} type="button">
            I’m back
          </button>
        </div>
        {started && mode === 'join' ? <p className="text-sm text-muted">This game has started. Log back in with your name and PIN.</p> : null}
        <form onSubmit={submit} className="flex flex-col gap-3">
          <label className="text-sm">
            Your name
            <input className="input mt-1" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} autoComplete="nickname" required />
          </label>
          <label className="text-sm">
            4-digit PIN {mode === 'join' ? <span className="text-muted">(to log back in on another phone)</span> : null}
            <input
              className="input mt-1 tracking-[0.5em]"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              inputMode="numeric"
              pattern="\d{4}"
              autoComplete="off"
              required
            />
          </label>
          {mode === 'join' ? (
            <div>
              <div className="mb-2 flex items-center gap-3 text-sm">
                <Avatar p={{ name, avatar: { emoji, color } }} size={48} /> Pick your look
              </div>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {AVATAR_EMOJIS.map((e) => (
                  <button type="button" key={e} onClick={() => setEmoji(e)} className={`h-10 w-10 rounded-lg text-xl ${emoji === e ? 'bg-gold/30' : 'bg-black/30'}`} aria-label={`Avatar ${e}`}>
                    {e}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {AVATAR_COLOURS.map((c) => (
                  <button
                    type="button"
                    key={c}
                    onClick={() => setColor(c)}
                    className={`h-8 w-8 rounded-full ${color === c ? 'ring-2 ring-gold ring-offset-2 ring-offset-panel' : ''}`}
                    style={{ background: c }}
                    aria-label={`Colour ${c}`}
                  />
                ))}
              </div>
            </div>
          ) : null}
          {error ? <p className="text-sm text-blood">{error}</p> : null}
          <button className="btn btn-gold mt-1" disabled={busy || pin.length !== 4 || !name.trim()}>
            {busy ? '…' : mode === 'join' ? 'Join the game' : 'Log in'}
          </button>
        </form>
      </Card>
    </main>
  );
}
