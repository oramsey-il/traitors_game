'use client';

import type { ReadyView, ViewerState } from '@traitors/shared';
import { type GameHook } from '@/lib/client';
import { Avatar, toast } from './ui';

/**
 * A sticky "I'm ready" bar: who is ready, who we're waiting for, and the button.
 * Used for player-paced discussion (stage 'discuss') and for moving on (stage 'next').
 */
export function ReadyPanel({
  s,
  g,
  ready,
  stage,
  label,
  doneLabel = '✓ Ready',
  note,
  sticky = true,
}: {
  s: ViewerState;
  g: GameHook;
  ready: ReadyView;
  stage: 'discuss' | 'next';
  label: string;
  doneLabel?: string;
  note?: string;
  /** Stick to the bottom of the screen while scrolling. Off where the panel sits right under short text. */
  sticky?: boolean;
}) {
  const required = ready.requiredIds.includes(s.me?.id ?? '');
  const waiting = ready.requiredIds.filter((id) => !ready.readyIds.includes(id)).map((id) => s.players.find((p) => p.id === id)?.name).filter(Boolean);
  return (
    <div className={`${sticky ? 'sticky bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-20 ' : ''}mt-5 rounded-xl border border-gold/40 bg-[#14110c]/95 p-3 shadow-lg backdrop-blur`}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm">
            <b>{ready.readyIds.length}</b>/{ready.requiredIds.length} ready
          </p>
          <div className="mt-1 flex flex-wrap gap-0.5">
            {ready.readyIds.map((id) => {
              const p = s.players.find((x) => x.id === id);
              return p ? <Avatar key={id} p={p} size={20} /> : null;
            })}
          </div>
        </div>
        {required ? (
          <button
            className={`btn shrink-0 ${ready.iAmReady ? 'btn-ghost' : 'btn-gold'}`}
            disabled={ready.iAmReady}
            onClick={async () => {
              const r = await g.act({ type: 'Ack', stepIndex: s.game.stepIndex, stage });
              if (!r.ok) toast(r.error);
            }}
          >
            {ready.iAmReady ? doneLabel : label}
          </button>
        ) : (
          <span className="text-xs text-muted">Watching</span>
        )}
      </div>
      <p className="mt-2 text-xs text-muted">
        {waiting.length && waiting.length <= 4 ? `Waiting for ${waiting.join(', ')}. ` : ''}
        {note ?? 'We move on when everyone is ready.'} {s.me?.isHost ? 'As host you can move on now from the 👑 panel.' : ''}
      </p>
    </div>
  );
}

/** Player-paced games: the step is over; each living player says when they're ready to go on. */
export function GateBar({ s, g }: { s: ViewerState; g: GameHook }) {
  if (!s.gate) return null;
  const kind = s.step?.kind;
  const next = s.game.steps[s.game.stepIndex + 1]?.kind;
  const label =
    kind === 'NIGHT'
      ? 'I’m ready for the next day'
      : kind === 'MORNING'
        ? 'I’m ready for the day'
        : next === 'ROUNDTABLE'
          ? 'I’m ready for the round table'
          : next === 'NIGHT'
            ? 'I’m ready for nightfall'
            : next === 'MINIGAME'
              ? 'I’m ready for the mission'
              : 'I’m ready to continue';
  return <ReadyPanel s={s} g={g} ready={s.gate} stage="next" label={label} />;
}
