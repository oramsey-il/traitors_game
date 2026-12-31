'use client';

import { useEffect, useRef, useState } from 'react';
import type { ViewerState } from '@traitors/shared';
import { Avatar, Card, RoleBadge } from './ui';

/**
 * The knock at the door, on the phone: who has come back before dinner. A returning player is told
 * they're back and can read their newly dealt role behind tap to show / tap again to hide (it hides
 * itself after 20 seconds), so a glance over a shoulder gives nothing away.
 */
export function KnockCard({ s }: { s: ViewerState }) {
  const back = s.game.returned;
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), []);
  if (!back || back.stepIndex !== s.game.stepIndex) return null;
  const people = back.playerIds.map((id) => s.players.find((p) => p.id === id)).filter((p) => !!p);
  const mine = !!s.me && back.playerIds.includes(s.me.id);
  const toggle = () => {
    if (timer.current) clearTimeout(timer.current);
    if (shown) return setShown(false);
    setShown(true);
    timer.current = setTimeout(() => setShown(false), 20_000);
  };
  return (
    <Card className="mb-3 border-gold/50">
      <p className="text-xs uppercase tracking-[0.3em] text-gold">Before dinner</p>
      <p className="font-display mt-1 text-2xl">🚪 A knock at the door</p>
      <div className="my-3 flex justify-center gap-5">
        {people.map((p) => (
          <div key={p.id} className="flex flex-col items-center gap-1">
            <Avatar p={p} size={56} />
            <span className="text-sm">{p.name}</span>
          </div>
        ))}
      </div>
      <p className="text-center text-sm leading-relaxed text-muted">
        {people.length === 1 ? `${people[0]!.name} is` : 'They are'} back in the game, alive, with a role dealt again in secret. Faithful or traitor, nobody else knows.
      </p>
      {mine ? (
        <div className="mt-4">
          <p className="text-center font-medium text-gold">You’re back. Your role has been dealt again.</p>
          <button
            type="button"
            aria-label={shown ? 'Hide your new role' : 'Show your new role'}
            aria-pressed={shown}
            className="mt-2 flex min-h-[84px] w-full select-none flex-col items-center justify-center gap-2 rounded-xl bg-black/40 p-4 text-center"
            onClick={toggle}
          >
            {shown ? (
              <>
                <RoleBadge role={s.me!.role} />
                <span className="text-sm leading-snug">
                  {s.me!.role === 'traitor'
                    ? 'You are now a traitor. Open the Traitors chat: you help decide tonight’s murder.'
                    : 'You are Faithful. Find the traitors before they find you.'}
                </span>
                <span className="text-xs text-muted">Tap to hide</span>
              </>
            ) : (
              <span className="text-muted">🤫 Tap to see your new role</span>
            )}
          </button>
        </div>
      ) : null}
    </Card>
  );
}
