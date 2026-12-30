'use client';

import { useState } from 'react';
import type { MiniGameStepView, ViewerState } from '@traitors/shared';
import { type GameHook, formatRemaining, useNow } from '@/lib/client';
import { Avatar, Card, Title, toast } from './ui';

/**
 * Captain games, before each mission: the host runs an in-person trial and names its winner on their
 * phone. The winner alone is told the mission and picks their own team; the other teams are drawn at random.
 */
export function CaptainTrial({ s, step, g }: { s: ViewerState; step: MiniGameStepView; g: GameHook }) {
  const now = useNow(g.serverOffset);
  const captain = s.players.find((p) => p.id === step.captain?.id) ?? null;
  const left = step.captain?.endsAt && now ? new Date(step.captain.endsAt).getTime() - now : null;
  const clock = left !== null ? <p className="mt-3 text-center text-sm text-muted">⏱️ {formatRemaining(left)} to pick. Any empty places are then filled at random.</p> : null;

  if (step.phase === 'trial') {
    return (
      <Card className="border-gold/50">
        <p className="text-xs uppercase tracking-[0.3em] text-gold">Mission {step.ordinal} · The trial</p>
        <Title sub="Phones down. The host will explain the challenge.">The trial</Title>
        <p className="leading-relaxed">
          Before the mission, a challenge in the room. Whoever wins becomes <b>team captain</b>. The captain alone is told what the mission is, and chooses who joins their
          team. Everyone else is split into teams at random.
        </p>
        {s.me?.isHost ? <JudgeTrial s={s} step={step} g={g} /> : <p className="mt-4 text-center text-sm text-muted">Waiting for the host to name the winner…</p>}
      </Card>
    );
  }

  // The captain's pick.
  if (s.me && s.me.id === captain?.id) return <PickTeam s={s} step={step} g={g} clock={clock} />;
  return (
    <Card className="border-gold/50">
      <p className="text-xs uppercase tracking-[0.3em] text-gold">Mission {step.ordinal} · The captain</p>
      {captain ? (
        <div className="my-3 flex flex-col items-center gap-2">
          <Avatar p={captain} size={64} />
          <p className="font-display text-2xl">👑 {captain.name} is captain</p>
        </div>
      ) : null}
      <p className="rounded-lg bg-gold/10 px-3 py-2 text-center font-medium text-gold">
        Choosing {Math.max(0, (step.captain?.teamSize ?? 1) - 1)} teammates for Mission {step.ordinal} now
      </p>
      <p className="mt-2 text-center text-sm leading-relaxed text-muted">
        They won the trial, and only they know what the mission is. If you’re not picked, you’ll be drawn into another team at random. Nothing to do but wait (or make your case).
      </p>
      {clock}
    </Card>
  );
}

/** The host names the trial's winner (or draws the teams at random). */
function JudgeTrial({ s, step, g }: { s: ViewerState; step: MiniGameStepView; g: GameHook }) {
  const [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const candidates = s.players.filter((p) => (step.candidates ?? []).includes(p.id));
  const send = async (playerId: string | null) => {
    const who = s.players.find((p) => p.id === playerId)?.name;
    if (!confirm(playerId ? `${who} won the trial? They become captain.` : 'Nobody won? The teams will be drawn at random.')) return;
    setBusy(true);
    const r = await g.host({ type: 'ChooseCaptain', stepIndex: s.game.stepIndex, playerId });
    setBusy(false);
    if (!r.ok) toast(r.error);
  };
  return (
    <div className="mt-4 rounded-xl border border-gold/40 bg-black/30 p-3">
      <p className="mb-2 text-sm text-gold">👑 Host: who won the trial?</p>
      <div className="grid grid-cols-3 gap-2">
        {candidates.map((p) => (
          <button
            key={p.id}
            onClick={() => setSel(p.id)}
            className={`flex min-h-[88px] flex-col items-center justify-center gap-1 rounded-xl border p-2 transition ${sel === p.id ? 'border-gold bg-gold/15' : 'border-edge bg-black/20'}`}
            aria-pressed={sel === p.id}
          >
            <Avatar p={p} size={36} />
            <span className="line-clamp-1 text-sm">{p.name}</span>
          </button>
        ))}
      </div>
      <button className="btn btn-gold mt-3 w-full" disabled={!sel || busy} onClick={() => send(sel)}>
        {sel ? `${s.players.find((p) => p.id === sel)?.name} is the captain` : 'Choose the winner'}
      </button>
      <button className="btn btn-ghost mt-2 w-full py-1 text-sm" disabled={busy} onClick={() => send(null)}>
        No winner: draw random teams
      </button>
    </div>
  );
}

/** The captain, who alone knows the mission, picks their teammates. */
function PickTeam({ s, step, g, clock }: { s: ViewerState; step: MiniGameStepView; g: GameHook; clock: React.ReactNode }) {
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const need = Math.max(0, (step.captain?.teamSize ?? 1) - 1);
  const others = s.players.filter((p) => (step.candidates ?? []).includes(p.id) && p.id !== s.me?.id);
  const toggle = (id: string) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : sel.length < need ? [...sel, id] : sel);
  const submit = async () => {
    setBusy(true);
    const r = await g.act({ type: 'PickCaptainTeam', stepIndex: s.game.stepIndex, memberIds: sel });
    setBusy(false);
    if (!r.ok) toast(r.error);
  };
  return (
    <Card className="border-gold">
      <p className="text-xs uppercase tracking-[0.3em] text-gold">Mission {step.ordinal} · You’re the captain</p>
      <Title sub="Keep this to yourself: nobody else knows the mission yet.">👑 You won the trial</Title>
      <div className="rounded-xl border border-gold/40 bg-black/30 p-3">
        <p className="text-xs uppercase tracking-[0.2em] text-muted">The mission</p>
        <p className="font-display text-xl text-gold">{step.name}</p>
        <p className="mt-1 text-sm leading-relaxed">{step.description}</p>
      </div>
      <p className="mt-3 text-sm">
        Choose <b>{need}</b> teammate{need === 1 ? '' : 's'}. Pick people who will be good at this, and people you trust: a traitor on your team will try to make it fail.
      </p>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {others.map((p) => {
          const on = sel.includes(p.id);
          return (
            <button
              key={p.id}
              onClick={() => toggle(p.id)}
              className={`flex min-h-[88px] flex-col items-center justify-center gap-1 rounded-xl border p-2 transition ${on ? 'border-gold bg-gold/15' : 'border-edge bg-black/20'}`}
              aria-pressed={on}
            >
              <Avatar p={p} size={36} />
              <span className="line-clamp-1 text-sm">{p.name}</span>
            </button>
          );
        })}
      </div>
      <button className="btn btn-gold mt-3 w-full" disabled={busy || sel.length !== need} onClick={submit}>
        {sel.length === need ? 'This is my team' : `Pick ${need - sel.length} more`}
      </button>
      {clock}
    </Card>
  );
}
