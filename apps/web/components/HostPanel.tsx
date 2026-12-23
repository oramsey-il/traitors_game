'use client';

import { useState } from 'react';
import { stepLabel } from '@traitors/engine';
import type { ViewerState } from '@traitors/shared';
import { type GameHook, api, formatClock } from '@/lib/client';
import { PlanEditor } from './PlanEditor';
import { Avatar, Sheet, toast } from './ui';

/**
 * Host tools (section 8.3). Built only from the host's own ViewerState, which
 * contains counts and public facts, never roles, votes or picks.
 */
export function HostPanel({ s, g, open, onClose }: { s: ViewerState; g: GameHook; open: boolean; onClose: () => void }) {
  const h = s.host!;
  const [pinFor, setPinFor] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [tableUrl, setTableUrl] = useState<string | null>(null);
  const [card, setCard] = useState('');
  const [editing, setEditing] = useState(false);

  async function makeTableLink() {
    if (tableUrl && !confirm('Make a new link? The old one stops working.')) return;
    const r = await api<{ path: string }>(`/api/games/${s.game.code}/table-token`, {});
    if (!r.ok) return toast(r.error);
    setTableUrl(`${location.origin}${r.data.path}`);
  }
  const step = s.game.steps[s.game.stepIndex];
  const next = s.game.steps[s.game.stepIndex + 1];
  const running = s.game.status === 'running' || s.game.status === 'paused';

  async function run(body: unknown, ok?: string) {
    const r = await g.host(body);
    if (!r.ok) toast(r.error);
    else if (ok) toast(ok);
  }

  return (
    <Sheet open={open} onClose={onClose} title="Host">
      <div className="mb-3 rounded-xl bg-black/20 p-3 text-sm">
        <div className="flex items-center justify-between gap-2">
          <span>
            Table screen <span className="block text-xs text-muted">Open on a TV or laptop: countdowns, reveals and the roster, public info only.</span>
          </span>
          <button className="btn btn-ghost shrink-0 px-3 py-1.5 text-sm" onClick={makeTableLink}>
            {tableUrl ? 'New link' : 'Get link'}
          </button>
        </div>
        {tableUrl ? (
          <div className="mt-2 flex gap-2">
            <input className="input flex-1 text-xs" readOnly value={tableUrl} onFocus={(e) => e.target.select()} aria-label="Table screen link" />
            <button className="btn btn-gold px-3 text-sm" onClick={() => void navigator.clipboard?.writeText(tableUrl).then(() => toast('Copied'))}>
              Copy
            </button>
          </div>
        ) : null}
      </div>
      {running ? (
        <div className="flex flex-col gap-3">
          <div className="rounded-xl bg-black/30 p-3 text-sm">
            <p>
              Now: <b>{step ? stepLabel(step) : '—'}</b>
              {s.game.closesAt ? <span className="text-muted"> · auto-advances {formatClock(s.game.closesAt)}</span> : null}
            </p>
            {next ? <p className="text-muted">Next: {stepLabel(next)}</p> : null}
            {h.ackCount !== null ? (
              <p className="text-muted">
                {h.ackCount}/{s.game.aliveCount} ready
              </p>
            ) : null}
            {s.step?.kind === 'ROUNDTABLE' ? (
              <p className="text-muted">
                {s.step.rounds.at(-1)!.votedIds.length}/{s.step.eligibleVoterIds.length} voted
              </p>
            ) : null}
            {s.step?.kind === 'ENDGAME_DECISION' ? (
              <p className="text-muted">
                {s.step.votedIds.length}/{s.step.eligibleVoterIds.length} decided
              </p>
            ) : null}
          </div>

          {h.advanceLabel && s.game.status === 'running' ? (
            <button className="btn btn-gold text-lg" onClick={() => run({ type: 'HostAdvance', stepIndex: s.game.stepIndex })}>
              {h.advanceLabel}
            </button>
          ) : null}
          {h.scheduleMode === 'scheduled' ? <p className="text-xs text-muted">Strict schedule: steps move by the clock. You can extend, skip or pause.</p> : null}

          <div className="grid grid-cols-3 gap-2">
            <button className="btn btn-ghost text-sm" onClick={() => run({ type: 'HostExtend', minutes: 5 }, 'Extended 5 min')}>
              +5m
            </button>
            <button className="btn btn-ghost text-sm" onClick={() => run({ type: 'HostExtend', minutes: 15 }, 'Extended 15 min')}>
              +15m
            </button>
            <button className="btn btn-ghost text-sm" onClick={() => run({ type: 'HostExtend', minutes: 60 }, 'Extended 1 hour')}>
              +1h
            </button>
            {s.game.status === 'paused' ? (
              <button className="btn btn-gold col-span-2 text-sm" onClick={() => run({ type: 'HostResume' })}>
                Resume
              </button>
            ) : (
              <button className="btn btn-ghost col-span-2 text-sm" onClick={() => run({ type: 'HostPause' })}>
                Pause the game
              </button>
            )}
            <button className="btn btn-ghost text-sm" onClick={() => setEditing(true)}>
              Edit plan
            </button>
          </div>

          <div className="rounded-xl bg-black/20 p-3">
            <p className="text-sm">
              In the room <span className="text-muted">· every phone buzzes and shows the same card</span>
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {BUZZ_CARDS.map((c) => (
                <button key={c} className="rounded-full bg-black/40 px-2.5 py-1 text-xs" onClick={() => run({ type: 'SyncBuzz', card: c }, 'Buzz sent')}>
                  {c}
                </button>
              ))}
            </div>
            <form
              className="mt-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run({ type: 'SyncBuzz', card: card.trim() || null }, 'Buzz sent');
                setCard('');
              }}
            >
              <input className="input flex-1 text-sm" value={card} maxLength={140} onChange={(e) => setCard(e.target.value)} placeholder="Your own card (optional)" aria-label="Buzz card" />
              <button className="btn btn-ghost px-3 text-sm">Buzz</button>
            </form>
            <button
              className="btn btn-ghost mt-2 w-full text-sm"
              disabled={s.game.status !== 'running'}
              onClick={() => confirm('Send everyone a secret mission card now? Traitors get real ones, everyone else decoys.') && run({ type: 'SendSecretMissions' }, 'Secret missions sent')}
            >
              Send secret missions
            </button>
          </div>
          <div className="rounded-xl bg-black/20 p-3">
            <p className="text-sm">
              Game clock <span className="text-muted">· every timer runs this much faster</span>
            </p>
            <div className="mt-2 grid grid-cols-6 gap-1">
              {[1, 2, 5, 10, 30, 60].map((x) => (
                <button
                  key={x}
                  disabled={s.game.status !== 'running'}
                  className={`rounded-lg border py-2 text-sm ${s.game.speed === x ? 'border-gold bg-gold/25 text-gold' : 'border-white/10 bg-black/25'}`}
                  onClick={() => run({ type: 'HostSetSpeed', speed: x }, x === 1 ? 'Back to real time' : `Clock running ${x}× faster`)}
                >
                  {x}×
                </button>
              ))}
            </div>
            {s.game.speed > 1 ? <p className="mt-1 text-xs text-muted">Everyone sees a {s.game.speed}× badge. Strict schedules switch to relative timings while sped up.</p> : null}
          </div>
          <button
            className="btn btn-ghost text-sm text-blood"
            onClick={() => confirm(`Skip “${step ? stepLabel(step) : ''}”? Nothing from it will count.`) && run({ type: 'HostSkip', stepIndex: s.game.stepIndex })}
          >
            Skip this step
          </button>

          <details>
            <summary className="cursor-pointer py-2 text-sm text-muted">Players: away, remove, reset PIN</summary>
            <ul className="flex flex-col gap-2">
              {s.players
                .filter((p) => ['alive', 'banished', 'murdered'].includes(p.publicStatus))
                .map((p) => (
                  <li key={p.id} className="flex items-center gap-2 text-sm">
                    <Avatar p={p} size={28} />
                    <span className="flex-1 truncate">{p.name}</span>
                    {p.publicStatus === 'alive' ? (
                      <button className="btn btn-ghost px-2 py-1 text-xs" onClick={() => run({ type: 'SetInactive', playerId: p.id, inactive: !p.inactive })}>
                        {p.inactive ? 'Back' : 'Away'}
                      </button>
                    ) : null}
                    <button className="btn btn-ghost px-2 py-1 text-xs" onClick={() => setPinFor(p.id)}>
                      PIN
                    </button>
                    {!p.isHost ? (
                      <button className="btn btn-ghost px-2 py-1 text-xs text-blood" onClick={() => confirm(`Remove ${p.name} from the game?`) && run({ type: 'RemovePlayer', playerId: p.id })}>
                        ✕
                      </button>
                    ) : null}
                  </li>
                ))}
            </ul>
            {pinFor ? (
              <form
                className="mt-2 flex gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  await run({ type: 'ResetPin', playerId: pinFor, pin }, 'PIN reset');
                  setPinFor(null);
                  setPin('');
                }}
              >
                <input className="input flex-1" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="New 4-digit PIN" inputMode="numeric" />
                <button className="btn btn-gold" disabled={pin.length !== 4}>
                  Set
                </button>
              </form>
            ) : null}
          </details>
          <p className="text-xs text-muted">You see counts only. Roles, votes and the lair are hidden from the host, so you can play too.</p>
        </div>
      ) : (
        <p className="text-sm text-muted">Nothing to manage right now.</p>
      )}
      {editing ? <PlanEditor key={`${s.game.stepIndex}:${s.game.steps.length}`} s={s} g={g} onClose={() => setEditing(false)} /> : null}
    </Sheet>
  );
}

const BUZZ_CARDS = ['Look around the room.', 'Stand next to someone you trust.', 'Nothing to see here.', 'Swap seats with someone.', 'Point at your top suspect on 3.'];
