'use client';

import { useState } from 'react';
import { stepLabel } from '@traitors/engine';
import type { ViewerState } from '@traitors/shared';
import { type GameHook, formatClock } from '@/lib/client';
import { Avatar, Sheet, toast } from './ui';

/**
 * Host tools (section 8.3). Built only from the host's own ViewerState, which
 * contains counts and public facts, never roles, votes or picks.
 */
export function HostPanel({ s, g, open, onClose }: { s: ViewerState; g: GameHook; open: boolean; onClose: () => void }) {
  const h = s.host!;
  const [pinFor, setPinFor] = useState<string | null>(null);
  const [pin, setPin] = useState('');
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
            <button className="btn btn-ghost text-sm" onClick={() => run({ type: 'SyncBuzz' }, 'Buzz sent')}>
              Buzz all
            </button>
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
    </Sheet>
  );
}
