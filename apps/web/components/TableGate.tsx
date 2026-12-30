'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { TableScreen } from './TableScreen';

/** Where this browser remembers the table token for a game. */
const storageKey = (code: string) => `traitors.table.${code.toUpperCase()}`;

function readToken(code: string): string | null {
  try {
    return localStorage.getItem(storageKey(code));
  } catch {
    return null;
  }
}

function writeToken(code: string, token: string | null) {
  try {
    if (token) localStorage.setItem(storageKey(code), token);
    else localStorage.removeItem(storageKey(code));
  } catch {
    // Private mode without storage: the screen still works until the tab is closed.
  }
}

/**
 * /table/CODE: asks once for the game's table PIN, then remembers the table token
 * in this browser and shows the table screen. An older link with ?t= in it is
 * stored the same way and tidied off the address bar.
 */
export function TableGate({ code, legacyToken }: { code: string; legacyToken?: string }) {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (legacyToken) {
      writeToken(code, legacyToken);
      window.history.replaceState(null, '', `/table/${code}`);
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading browser storage, only available after mount
    setToken(legacyToken || readToken(code));
  }, [code, legacyToken]);

  const onDenied = useCallback(() => {
    writeToken(code, null);
    setNotice('The table PIN has changed. Ask the host for the new one.');
    setToken(null);
  }, [code]);

  if (token === undefined) return <main className="tv grid place-items-center font-display text-3xl text-muted">Lighting the candles…</main>;
  if (!token)
    return (
      <PinEntry
        code={code}
        notice={notice}
        onUnlocked={(t) => {
          writeToken(code, t);
          setNotice(null);
          setToken(t);
        }}
      />
    );
  return (
    <TableScreen
      key={token}
      code={code}
      token={token}
      onDenied={onDenied}
    />
  );
}

function PinEntry({ code, notice, onUnlocked }: { code: string; notice: string | null; onUnlocked: (token: string) => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function submit(value: string) {
    if (busy || !/^\d{4}$/.test(value)) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/games/${code}/table/unlock`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pin: value }),
      cache: 'no-store',
    }).catch(() => null);
    setBusy(false);
    const body = res ? ((await res.json().catch(() => ({}))) as { token?: string; error?: string }) : {};
    if (res?.ok && body.token) return onUnlocked(body.token);
    setError(res ? (body.error ?? 'Could not unlock the table screen.') : 'Network error. Check the connection.');
    setPin('');
    input.current?.focus();
  }

  return (
    <main className="tv place-items-center" onClick={() => input.current?.focus()}>
      <div />
      <section className="relative z-10 flex flex-col items-center gap-[3vh] px-[5vw] text-center">
        <p className="text-[clamp(0.85rem,1.25vw,1.5rem)] uppercase tracking-[0.45em] text-gold">Table screen · {code}</p>
        <h1 className="font-display text-[clamp(2.4rem,5vw,6rem)] leading-tight">Enter the table PIN</h1>
        <p className="font-display text-[clamp(1.1rem,1.8vw,2.2rem)] italic text-stone-200/80">The host can see it in the host panel. This screen remembers it.</p>
        <label className="relative mt-[2vh] flex gap-[1.5vw]">
          <span className="sr-only">Table PIN</span>
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              aria-hidden
              className={`tv-glass grid h-[clamp(5rem,11vw,10rem)] w-[clamp(4rem,8.5vw,8rem)] place-items-center font-display text-[clamp(3rem,7vw,7rem)] text-gold ${i === pin.length && !busy ? 'ring-2 ring-gold/70' : ''}`}
            >
              {pin[i] ? '•' : ''}
            </span>
          ))}
          <input
            ref={input}
            className="absolute inset-0 opacity-0"
            value={pin}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, '').slice(0, 4);
              setPin(v);
              if (v.length === 4) void submit(v);
            }}
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            maxLength={4}
            aria-label="Table PIN"
          />
        </label>
        <p className="min-h-[2.5em] text-[clamp(1rem,1.35vw,1.7rem)] text-stone-200/90" role="status">
          {busy ? 'Checking…' : (error ?? notice ?? '')}
        </p>
      </section>
      <div />
    </main>
  );
}
