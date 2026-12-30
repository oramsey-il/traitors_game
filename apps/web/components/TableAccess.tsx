'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/client';
import { toast } from './ui';

/**
 * Host only: the table screen's short link and its 4-digit table PIN. Type the PIN
 * once on the TV or laptop and it is remembered there. "New PIN" signs out every
 * table screen that was unlocked with the old one.
 */
export function TableAccess({ code, className = '' }: { code: string; className?: string }) {
  const [pin, setPin] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const url = typeof window !== 'undefined' ? `${window.location.origin}/table/${code}` : `/table/${code}`;

  useEffect(() => {
    let live = true;
    void api<{ pin: string }>(`/api/games/${code}/table-pin`).then((r) => {
      if (!live) return;
      if (r.ok) setPin(r.data.pin);
      else setError(r.error);
    });
    return () => {
      live = false;
    };
  }, [code]);

  async function newPin() {
    if (!confirm('Make a new table PIN? Table screens using the old PIN will ask for the new one.')) return;
    setBusy(true);
    const r = await api<{ pin: string }>(`/api/games/${code}/table-pin`, {});
    setBusy(false);
    if (!r.ok) return toast(r.error);
    setPin(r.data.pin);
    toast('New table PIN made');
  }

  return (
    <div className={`rounded-xl bg-black/20 p-3 text-sm ${className}`}>
      <p>
        Table screen <span className="block text-xs text-muted">Open this on a TV or laptop and type the table PIN: countdowns, reveals and the roster, public info only.</span>
      </p>
      <div className="mt-2 flex gap-2">
        <input className="input flex-1" readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Table screen link" />
        <button className="btn btn-gold px-3 text-sm" onClick={() => void navigator.clipboard?.writeText(url).then(() => toast('Copied'))}>
          Copy
        </button>
        <a className="btn btn-ghost px-3 text-sm" href={`/table/${code}`} target="_blank" rel="noreferrer">
          Open
        </a>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <div>
          <span className="block text-xs uppercase tracking-[0.3em] text-muted">Table PIN</span>
          <span className="font-display text-4xl tracking-[0.35em] text-gold" aria-label="Table PIN">
            {pin ?? (error ? '—' : '····')}
          </span>
        </div>
        <button className="btn btn-ghost shrink-0 px-3 py-1.5 text-sm" onClick={newPin} disabled={busy || !pin}>
          New PIN
        </button>
      </div>
      {error ? <p className="mt-1 text-xs text-blood">{error}</p> : null}
    </div>
  );
}
