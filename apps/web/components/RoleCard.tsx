'use client';

import { useEffect, useRef, useState } from 'react';
import type { ViewerState } from '@traitors/shared';
import { Avatar } from './ui';

/** Hold-to-reveal role card (section 12.4): visible only while held, auto-hides after 5s. */
export function RoleCard({ s }: { s: ViewerState }) {
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const role = s.me?.role;

  const show = () => {
    setShown(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setShown(false), 5000);
  };
  const hide = () => {
    setShown(false);
    if (timer.current) clearTimeout(timer.current);
  };
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), []);

  const partners = (s.traitors ?? []).filter((id) => id !== s.me?.id).map((id) => s.players.find((p) => p.id === id)!).filter(Boolean);

  return (
    <button
      className="relative flex h-64 w-full select-none flex-col items-center justify-center overflow-hidden rounded-2xl border border-edge bg-gradient-to-b from-[#2a1f18] to-[#120e0b] p-4 text-center"
      onPointerDown={show}
      onPointerUp={hide}
      onPointerLeave={hide}
      onPointerCancel={hide}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && show()}
      onKeyUp={hide}
      aria-label="Hold to reveal your role"
      style={{ touchAction: 'none', WebkitUserSelect: 'none' }}
    >
      {!shown ? (
        <>
          <span className="text-5xl">🂠</span>
          <span className="font-display mt-3 text-xl text-gold">Hold to reveal your role</span>
          <span className="mt-1 text-xs text-muted">Shield your screen. It hides when you let go.</span>
        </>
      ) : role === 'traitor' ? (
        <div className="flip-in">
          <p className="text-xs uppercase tracking-[0.4em] text-muted">You are a</p>
          <p className="font-display text-5xl text-traitor">Traitor</p>
          {partners.length ? (
            <div className="mt-3">
              <p className="text-xs text-muted">Your fellow traitor{partners.length > 1 ? 's' : ''}</p>
              <div className="mt-1 flex flex-wrap justify-center gap-2">
                {partners.map((p) => (
                  <span key={p.id} className="flex items-center gap-1 text-sm">
                    <Avatar p={p} size={24} /> {p.name}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted">You act alone.</p>
          )}
        </div>
      ) : (
        <div className="flip-in">
          <p className="text-xs uppercase tracking-[0.4em] text-muted">You are</p>
          <p className="font-display text-5xl text-faithful">Faithful</p>
          <p className="mt-3 text-sm text-muted">Find the traitors. Banish them.</p>
        </div>
      )}
    </button>
  );
}
