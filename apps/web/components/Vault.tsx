'use client';

import { useState } from 'react';
import type { MiniGameStepView, ViewerState } from '@traitors/shared';
import type { GameHook } from '@/lib/client';
import { Avatar, toast } from './ui';

interface VaultView {
  codeLength: number;
  teamId: string | null;
  myClues: string[];
  clueChoice: { trueClue: string; falseClue: string } | null;
  sabotageNote: string | null;
  guesses: Array<{ by: string; guess: string; correct: boolean; inPlace: number; at: string }>;
  attemptsLeft: number | null;
  solved: boolean | null;
  failed: boolean | null;
  revealedCode: string | null;
  summary: Array<{ teamId: string; solved: boolean; failed: boolean; attemptsLeft: number }>;
}

export function Vault({ s, step, g, openTeamChat }: { s: ViewerState; step: MiniGameStepView; g: GameHook; openTeamChat: () => void }) {
  const v = step.view as VaultView;
  const [guess, setGuess] = useState('');
  const [busy, setBusy] = useState(false);
  const team = step.teams.find((t) => t.id === step.myTeamId);
  const name = (id: string) => s.players.find((p) => p.id === id)?.name ?? '?';
  const closed = v.solved || v.failed || step.status === 'done';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!confirm(`Try ${guess}? Wrong guesses cost points.`)) return;
    setBusy(true);
    const r = await g.act({ type: 'MiniGameAction', action: { type: 'guess', code: guess } });
    setBusy(false);
    if (!r.ok) toast(r.error);
    else setGuess('');
  }

  if (!team) return <p className="text-sm text-muted">You are watching this mission.</p>;

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-xl bg-black/25 p-3">
        <div className="flex items-center justify-between">
          <p className="font-display text-lg">Team {team.name}</p>
          <button className="btn btn-ghost py-1 text-sm" onClick={openTeamChat}>
            Team chat →
          </button>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {team.memberIds.map((id) => {
            const p = s.players.find((x) => x.id === id);
            return p ? (
              <span key={id} className="flex items-center gap-1 text-sm">
                <Avatar p={p} size={22} /> {p.name}
              </span>
            ) : null;
          })}
        </div>
      </div>

      <div className="rounded-xl border border-gold/40 bg-gold/5 p-3">
        <p className="text-xs uppercase tracking-widest text-gold">
          {v.myClues.length + (v.clueChoice ? 1 : 0) > 1 ? 'Your clues. Share them in team chat.' : 'Your clue. Share it in team chat.'}
        </p>
        <ul className="mt-2 flex flex-col gap-1.5">
          {v.myClues.map((c, i) => (
            <li key={i} className="font-display text-lg">
              “{c}”
            </li>
          ))}
        </ul>
        {v.clueChoice ? (
          <div className="mt-3 grid gap-2">
            <p className="text-xs uppercase tracking-widest text-traitor">Pick one of these to share</p>
            <p className="rounded-lg border border-emerald-700/60 bg-emerald-900/20 p-2">
              <span className="block text-xs text-muted">True</span>
              <span className="font-display text-lg">“{v.clueChoice.trueClue}”</span>
            </p>
            <p className="rounded-lg border border-traitor/60 bg-traitor/10 p-2">
              <span className="block text-xs text-muted">False</span>
              <span className="font-display text-lg">“{v.clueChoice.falseClue}”</span>
            </p>
          </div>
        ) : null}
        {v.sabotageNote ? <p className="mt-3 rounded-lg bg-traitor/15 p-2 text-sm text-traitor">{v.sabotageNote}</p> : null}
      </div>

      {closed ? (
        <div className={`rounded-xl p-4 text-center ${v.solved ? 'bg-emerald-900/40' : 'bg-blood/25'}`}>
          <p className="font-display text-2xl">{v.solved ? 'The vault is open!' : 'The vault stays shut.'}</p>
          {v.revealedCode ? <p className="mt-1 text-sm text-muted">The code was {v.revealedCode}</p> : <p className="mt-1 text-sm text-muted">The code stays secret.</p>}
        </div>
      ) : (
        <form onSubmit={submit} className="flex gap-2">
          <input
            className="input flex-1 text-center font-mono text-2xl tracking-[0.6em]"
            value={guess}
            onChange={(e) => setGuess(e.target.value.replace(/\D/g, '').slice(0, v.codeLength))}
            inputMode="numeric"
            placeholder={'•'.repeat(v.codeLength)}
            aria-label="Code guess"
          />
          <button className="btn btn-gold" disabled={busy || guess.length !== v.codeLength}>
            Try
          </button>
        </form>
      )}
      {!closed ? <p className="text-center text-xs text-muted">{v.attemptsLeft} attempt{v.attemptsLeft === 1 ? '' : 's'} left. Any team member can try.</p> : null}

      {v.guesses.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {v.guesses.map((x, i) => (
            <li key={i} className="flex justify-between rounded-lg bg-black/20 px-3 py-1.5">
              <span className="font-mono tracking-widest">{x.guess}</span>
              <span className="text-muted">
                {name(x.by)} · {x.correct ? '✅ open' : `${x.inPlace} in the right place`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap gap-2 text-xs text-muted">
        {v.summary.map((t) => {
          const tm = step.teams.find((x) => x.id === t.teamId);
          return (
            <span key={t.teamId} className="rounded-full bg-black/30 px-2 py-1">
              {tm?.name}: {t.solved ? 'cracked' : t.failed ? 'failed' : `${t.attemptsLeft} tries left`}
            </span>
          );
        })}
      </div>
    </div>
  );
}
