'use client';

import { useState } from 'react';
import type { MiniGameStepView, ViewerState } from '@traitors/shared';
import { type GameHook, formatRemaining, useNow } from '@/lib/client';
import { Avatar, toast } from './ui';
import { Vault } from './Vault';

type Props = { s: ViewerState; step: MiniGameStepView; g: GameHook; openTeamChat: () => void };

/** Picks the right player view for the mission module. */
export function MissionBody(props: Props) {
  switch (props.step.module) {
    case 'vault':
      return <Vault {...props} />;
    case 'quiz_relay':
    case 'atlas_relay':
      return <QuizMission {...props} />;
    case 'rare_finds':
      return <RareMission {...props} />;
    case 'coin_pool':
      return <CoinMission {...props} />;
    case 'challenge':
      return <ChallengeMission {...props} />;
    default:
      return <p className="text-sm text-muted">Unknown mission.</p>;
  }
}

function TeamHeader({ s, step, openTeamChat, ticks }: Props & { ticks?: string[] }) {
  const team = step.teams.find((t) => t.id === step.myTeamId);
  if (!team) return null;
  return (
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
              {ticks ? <span className={ticks.includes(id) ? 'text-emerald-400' : 'text-muted/50'}>{ticks.includes(id) ? '✓' : '…'}</span> : null}
            </span>
          ) : null;
        })}
      </div>
    </div>
  );
}

function LockTimer({ at, g }: { at: string | null; g: GameHook }) {
  const now = useNow(g.serverOffset);
  if (!at || !now) return null;
  const ms = new Date(at).getTime() - now;
  return <p className="text-center text-xs text-muted">{ms > 0 ? `Locks in ${formatRemaining(ms)} unless everyone answers first` : 'Locking…'}</p>;
}

function Watching() {
  return <p className="text-sm text-muted">You are watching this mission.</p>;
}

function useAct(g: GameHook) {
  const [busy, setBusy] = useState(false);
  const act = async (action: Record<string, unknown>) => {
    setBusy(true);
    const r = await g.act({ type: 'MiniGameAction', action });
    setBusy(false);
    if (!r.ok) toast(r.error);
    return r.ok;
  };
  return { busy, act };
}

function teamName(step: MiniGameStepView, id: string) {
  return step.teams.find((t) => t.id === id)?.name ?? '?';
}

// ---------------------------------------------------------------------------
// Trivia Relay / Atlas Relay
// ---------------------------------------------------------------------------

interface QuizView {
  variant: 'trivia' | 'atlas';
  teamId: string | null;
  current: { index: number; total: number; question: string; options: string[]; myAnswer: number | null; picks: number[]; locksAt: string | null } | null;
  history: Array<{ question: string; teamAnswer: string | null; answer: string; correct: boolean }>;
  canJam: boolean | null;
  summary: Array<{ teamId: string; answered: number; total: number; correct: number; done: boolean }>;
}
const LETTERS = ['A', 'B', 'C', 'D'];

function QuizMission(props: Props) {
  const { step, g } = props;
  const v = step.view as QuizView;
  const { busy, act } = useAct(g);
  const [jamMode, setJamMode] = useState(false);
  if (!v.teamId) return <Watching />;
  const cur = v.current;

  async function choose(i: number) {
    if (jamMode) {
      if (await act({ type: 'jam', option: i })) {
        setJamMode(false);
        toast('Planted. Your team sees it as a teammate’s pick.');
      }
      return;
    }
    await act({ type: 'answer', option: i });
  }

  return (
    <div className="flex flex-col gap-3">
      <TeamHeader {...props} />
      {cur ? (
        <div className="rounded-xl border border-gold/40 bg-gold/5 p-3">
          <p className="text-xs uppercase tracking-widest text-gold">
            {v.variant === 'atlas' ? 'Atlas' : 'Trivia'} · Question {cur.index + 1} of {cur.total}
          </p>
          <p className="mt-2 font-display text-xl leading-snug">{cur.question}</p>
          <div className="mt-3 grid gap-2">
            {cur.options.map((o, i) => {
              const picks = cur.picks.filter((p) => p === i).length;
              const mine = cur.myAnswer === i;
              return (
                <button
                  key={i}
                  disabled={busy || (!jamMode && cur.myAnswer !== null)}
                  onClick={() => choose(i)}
                  className={`flex items-center justify-between rounded-xl border px-3 py-3 text-left transition ${
                    mine ? 'border-gold bg-gold/20' : jamMode ? 'border-traitor/60 bg-traitor/10' : 'border-white/10 bg-black/25 active:bg-white/10'
                  }`}
                >
                  <span>
                    <span className="mr-2 font-mono text-gold">{LETTERS[i]}</span>
                    {o}
                  </span>
                  {picks ? <span className="text-xs text-muted">{'●'.repeat(picks)}</span> : null}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-center text-xs text-muted">
            {cur.myAnswer === null ? 'Dots show what teammates have picked.' : 'Locked in. Waiting for your team.'}
          </p>
          {v.canJam ? (
            <button className={`btn mt-2 w-full py-2 text-sm ${jamMode ? 'btn-gold' : 'btn-ghost'}`} onClick={() => setJamMode((x) => !x)}>
              {jamMode ? 'Cancel' : 'Plant a fake pick (once)'}
            </button>
          ) : null}
          <LockTimer at={cur.locksAt} g={g} />
        </div>
      ) : (
        <p className="rounded-xl bg-black/25 p-4 text-center font-display text-xl">
          Your team is done: {v.history.filter((h) => h.correct).length}/{v.history.length} right
        </p>
      )}
      {v.history.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {[...v.history].reverse().map((h, i) => (
            <li key={i} className="rounded-lg bg-black/20 px-3 py-2">
              <p className="text-muted">{h.question}</p>
              <p>
                {h.correct ? '✅' : '❌'} {h.teamAnswer ?? 'No answer'}
                {!h.correct ? <span className="text-muted"> · answer: {h.answer}</span> : null}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-2 text-xs text-muted">
        {v.summary.map((t) => (
          <span key={t.teamId} className="rounded-full bg-black/30 px-2 py-1">
            {teamName(step, t.teamId)}: {t.correct}/{t.answered}
            {t.done ? ' ✓' : ''}
          </span>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Rare Finds
// ---------------------------------------------------------------------------

interface RareView {
  teamId: string | null;
  current: { index: number; total: number; prompt: string; myAnswer: string | null; answeredIds: string[]; locksAt: string | null } | null;
  history: Array<{
    prompt: string;
    points: number;
    entries: Array<{ playerId: string; raw: string; answer: string | null; tier: number | null; points: number; duplicate: boolean }>;
    missed: string[];
  }>;
  summary: Array<{ teamId: string; round: number; total: number; points: number; done: boolean }>;
}

function RareMission(props: Props) {
  const { s, step, g } = props;
  const v = step.view as RareView;
  const { busy, act } = useAct(g);
  const [text, setText] = useState('');
  if (!v.teamId) return <Watching />;
  const cur = v.current;
  const name = (id: string) => s.players.find((p) => p.id === id)?.name ?? '?';
  const total = v.history.reduce((a, h) => a + h.points, 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (await act({ type: 'answer', text })) setText('');
  }

  return (
    <div className="flex flex-col gap-3">
      <TeamHeader {...props} ticks={cur?.answeredIds} />
      {cur ? (
        <div className="rounded-xl border border-gold/40 bg-gold/5 p-3">
          <p className="text-xs uppercase tracking-widest text-gold">
            Round {cur.index + 1} of {cur.total} · rare answers score more
          </p>
          <p className="mt-2 font-display text-xl leading-snug">{cur.prompt}</p>
          <form onSubmit={submit} className="mt-3 flex gap-2">
            <input className="input flex-1" value={text} maxLength={60} onChange={(e) => setText(e.target.value)} placeholder={cur.myAnswer ? `You said: ${cur.myAnswer}` : 'Your answer'} aria-label="Your answer" autoComplete="off" />
            <button className="btn btn-gold" disabled={busy || !text.trim()}>
              {cur.myAnswer ? 'Change' : 'Send'}
            </button>
          </form>
          <p className="mt-2 text-center text-xs text-muted">Each answer counts once per team. Agree in team chat who takes what.</p>
          <LockTimer at={cur.locksAt} g={g} />
        </div>
      ) : (
        <p className="rounded-xl bg-black/25 p-4 text-center font-display text-xl">Your team scored {total} coins</p>
      )}
      {[...v.history].reverse().map((h, i) => (
        <div key={i} className="rounded-xl bg-black/20 p-3 text-sm">
          <div className="flex justify-between">
            <p className="text-muted">{h.prompt}</p>
            <p className="font-display text-gold">+{h.points}</p>
          </div>
          <ul className="mt-1">
            {h.entries.map((e) => (
              <li key={e.playerId} className="flex justify-between">
                <span>
                  {name(e.playerId)}: {e.answer ?? <span className="text-muted line-through">{e.raw}</span>}
                </span>
                <span className="text-muted">{e.duplicate ? 'doubled up' : e.answer ? `${'★'.repeat(e.tier ?? 0)} +${e.points}` : 'not valid'}</span>
              </li>
            ))}
          </ul>
          {h.missed.length ? <p className="mt-1 text-xs text-muted">Rare ones nobody said: {h.missed.join(', ')}</p> : null}
        </div>
      ))}
      <div className="flex flex-wrap gap-2 text-xs text-muted">
        {v.summary.map((t) => (
          <span key={t.teamId} className="rounded-full bg-black/30 px-2 py-1">
            {teamName(step, t.teamId)}: {t.points}
            {t.done ? ' ✓' : ` (round ${Math.min(t.round + 1, t.total)}/${t.total})`}
          </span>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Coin Pool
// ---------------------------------------------------------------------------

interface CoinView {
  teamId: string | null;
  rounds: number;
  multiplier: number;
  current: { round: number; myHand: number; myGift: number | null; givenIds: string[]; locksAt: string | null } | null;
  totals: number[];
  pool: number | null;
  summary: Array<{ teamId: string; round: number; pool: number; done: boolean }>;
}

function CoinMission(props: Props) {
  const { step, g } = props;
  const v = step.view as CoinView;
  const { busy, act } = useAct(g);
  const [coins, setCoins] = useState<number | null>(null);
  if (!v.teamId) return <Watching />;
  const cur = v.current;
  const chosen = coins ?? cur?.myHand ?? 0;

  return (
    <div className="flex flex-col gap-3">
      <TeamHeader {...props} ticks={cur?.givenIds} />
      {cur ? (
        <div className="rounded-xl border border-gold/40 bg-gold/5 p-3 text-center">
          <p className="text-xs uppercase tracking-widest text-gold">
            Round {cur.round + 1} of {v.rounds}
          </p>
          <p className="mt-2 font-display text-xl">You were dealt {cur.myHand} coins</p>
          <p className="mt-1 text-2xl tracking-widest">{'🪙'.repeat(cur.myHand)}</p>
          {cur.myGift === null ? (
            <>
              <div className="mt-3 flex justify-center gap-1.5">
                {Array.from({ length: cur.myHand + 1 }, (_, n) => (
                  <button
                    key={n}
                    onClick={() => setCoins(n)}
                    className={`h-11 w-11 rounded-full border font-display text-lg ${chosen === n ? 'border-gold bg-gold/25' : 'border-white/10 bg-black/25'}`}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <button
                className="btn btn-gold mt-3 w-full"
                disabled={busy}
                onClick={async () => {
                  if (await act({ type: 'give', coins: chosen })) setCoins(null);
                }}
              >
                Put {chosen} in the pool
              </button>
            </>
          ) : (
            <p className="mt-3 text-sm text-muted">You put in {cur.myGift}. Waiting for your team.</p>
          )}
          <LockTimer at={cur.locksAt} g={g} />
        </div>
      ) : null}
      <div className="rounded-xl bg-black/20 p-3 text-sm">
        <p className="text-muted">Only totals are ever shown. The pool grows ×{v.multiplier} into the prize pot.</p>
        <ul className="mt-1">
          {v.totals.map((t, i) => (
            <li key={i} className="flex justify-between">
              <span>Round {i + 1}</span>
              <span className="font-display">{t} coins</span>
            </li>
          ))}
        </ul>
        <p className="mt-1 flex justify-between border-t border-white/10 pt-1 font-display text-gold">
          <span>Pool so far</span>
          <span>{v.pool ?? 0}</span>
        </p>
      </div>
      <div className="flex flex-wrap gap-2 text-xs text-muted">
        {v.summary.map((t) => (
          <span key={t.teamId} className="rounded-full bg-black/30 px-2 py-1">
            {teamName(step, t.teamId)}: {t.pool}
            {t.done ? ' ✓' : ''}
          </span>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// In-person challenge (host-run)
// ---------------------------------------------------------------------------

interface ChallengeView {
  title: string;
  instructions: string;
  props: string;
  seconds: number;
  timerEndsAt: string | null;
  results: Array<{ teamId: string; won: boolean | null }>;
  myNote: string | null;
  canJudge: boolean;
}

function ChallengeMission(props: Props) {
  const { step, g } = props;
  const v = step.view as ChallengeView;
  const { busy, act } = useAct(g);
  const now = useNow(g.serverOffset);
  const [showNote, setShowNote] = useState(false);
  const left = v.timerEndsAt && now ? new Date(v.timerEndsAt).getTime() - now : null;

  return (
    <div className="flex flex-col gap-3">
      {step.myTeamId ? <TeamHeader {...props} /> : null}
      <div className="rounded-xl border border-gold/40 bg-gold/5 p-3">
        <p className="font-display text-2xl text-gold">{v.title}</p>
        <p className="mt-1 text-[15px] leading-relaxed">{v.instructions}</p>
        <p className="mt-6 text-center font-mono text-5xl tabular-nums">
          {left === null ? formatRemaining(v.seconds * 1000) : left > 0 ? formatRemaining(left) : 'Time!'}
        </p>
      </div>
      {v.myNote ? (
        <button
          type="button"
          className="min-h-[72px] select-none rounded-xl bg-black/40 p-3 text-center"
          onPointerDown={() => setShowNote(true)}
          onPointerUp={() => setShowNote(false)}
          onPointerLeave={() => setShowNote(false)}
          onContextMenu={(e) => e.preventDefault()}
          aria-label="Hold to read your private note"
        >
          {showNote ? <span className="font-display text-lg">{v.myNote}</span> : <span className="text-muted">🤫 Hold to read your private note</span>}
        </button>
      ) : null}
      {v.canJudge ? (
        <div className="rounded-xl bg-black/25 p-3">
          <p className="text-sm text-gold">Host: you run this one</p>
          <p className="text-xs text-muted">Props: {v.props}</p>
          <button className="btn btn-gold mt-2 w-full" disabled={busy} onClick={() => act({ type: 'start_timer' })}>
            {v.timerEndsAt ? 'Restart the countdown' : `Start the ${v.seconds}s countdown`}
          </button>
          <ul className="mt-3 flex flex-col gap-2">
            {v.results.map((r) => (
              <li key={r.teamId} className="flex items-center justify-between gap-2 text-sm">
                <span>{teamName(step, r.teamId)}</span>
                <span className="flex gap-1">
                  <button className={`btn px-3 py-1 text-xs ${r.won === true ? 'btn-gold' : 'btn-ghost'}`} disabled={busy} onClick={() => act({ type: 'result', teamId: r.teamId, won: true })}>
                    Won
                  </button>
                  <button className={`btn px-3 py-1 text-xs ${r.won === false ? 'btn-gold' : 'btn-ghost'}`} disabled={busy} onClick={() => act({ type: 'result', teamId: r.teamId, won: false })}>
                    Lost
                  </button>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">The mission ends when every team has a result.</p>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2 text-xs text-muted">
          {v.results.map((r) => (
            <span key={r.teamId} className="rounded-full bg-black/30 px-2 py-1">
              {teamName(step, r.teamId)}: {r.won === null ? 'playing' : r.won ? 'won' : 'lost'}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
