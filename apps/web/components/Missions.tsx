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
    case 'history_relay':
      return <QuizMission {...props} />;
    case 'rare_finds':
      return <RareMission {...props} />;
    case 'timeline':
      return <TimelineMission {...props} />;
    case 'year_guess':
      return <YearGuessMission {...props} />;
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
  return (
    <p className={`text-center text-sm tabular-nums ${ms > 0 && ms < 30_000 ? 'text-gold' : 'text-muted'}`}>
      {ms > 0 ? `⏱️ ${formatRemaining(ms)} left on this question, unless everyone answers first` : 'Locking…'}
    </p>
  );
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
  variant: 'trivia' | 'atlas' | 'history';
  teamId: string | null;
  current: {
    index: number;
    total: number;
    question: string;
    options: string[];
    myAnswer: number | null;
    answered: number;
    teamSize: number;
    locksAt: string | null;
    insight: string | null;
  } | null;
  teamRight: number;
  teamPossible: number;
  history: Array<{ question: string; myAnswer: string | null; answer: string; correct: boolean; teamRight: number; teamSize: number }>;
  summary: Summary[];
}

/** Per-team progress on the individually scored missions: right answers out of possible, as a share. */
type Summary = { teamId: string; answered: number; total: number; correct: number; possible: number; percent: number; done: boolean };

function TeamScores({ step, v }: { step: MiniGameStepView; v: { summary: Summary[] } }) {
  return (
    <div className="flex flex-wrap gap-2 text-xs text-muted">
      {v.summary.map((t) => (
        <span key={t.teamId} className="rounded-full bg-black/30 px-2 py-1">
          {teamName(step, t.teamId)}: {t.percent}%{t.done ? ' ✓' : ''}
        </span>
      ))}
    </div>
  );
}

function ScoringNote({ right, possible, unit }: { right: number; possible: number; unit: string }) {
  if (!possible) return null;
  return (
    <p className="text-center text-sm">
      Your team so far: <b>{right}</b> of {possible} {unit} ({Math.round((100 * right) / possible)}%)
    </p>
  );
}
const LETTERS = ['A', 'B', 'C', 'D'];
const QUIZ_LABEL = { trivia: 'Trivia', atlas: 'Atlas', history: 'History' } as const;

function QuizMission(props: Props) {
  const { step, g } = props;
  const v = step.view as QuizView;
  const { busy, act } = useAct(g);
  if (!v.teamId) return <Watching />;
  const cur = v.current;

  return (
    <div className="flex flex-col gap-3">
      <TeamHeader {...props} />
      {cur ? (
        <div className="rounded-xl border border-gold/40 bg-gold/5 p-3">
          <p className="text-xs uppercase tracking-widest text-gold">
            {QUIZ_LABEL[v.variant] ?? 'Quiz'} · Question {cur.index + 1} of {cur.total}
          </p>
          <p className="mt-2 font-display text-xl leading-snug">{cur.question}</p>
          {cur.insight ? (
            <p className="mt-2 rounded-lg bg-traitor/15 p-2 text-sm text-traitor">
              Only you know: the answer is <b>{cur.insight}</b>. Lead your team where you like.
            </p>
          ) : null}
          <div className="mt-3 grid gap-2">
            {cur.options.map((o, i) => {
              const mine = cur.myAnswer === i;
              return (
                <button
                  key={i}
                  disabled={busy || cur.myAnswer !== null}
                  onClick={() => act({ type: 'answer', option: i })}
                  className={`flex items-center rounded-xl border px-3 py-3 text-left transition ${mine ? 'border-gold bg-gold/20' : 'border-white/10 bg-black/25 active:bg-white/10'}`}
                >
                  <span className="mr-2 font-mono text-gold">{LETTERS[i]}</span>
                  {o}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-center text-xs text-muted">
            {cur.answered}/{cur.teamSize} of your team have answered.{' '}
            {cur.myAnswer === null ? 'Every right answer scores for your team. Confer in team chat before you lock in.' : 'Locked in. Waiting for your team.'}
          </p>
          <LockTimer at={cur.locksAt} g={g} />
        </div>
      ) : (
        <p className="rounded-xl bg-black/25 p-4 text-center font-display text-xl">Your team is done</p>
      )}
      <ScoringNote right={v.teamRight} possible={v.teamPossible} unit="answers right" />
      {v.history.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {[...v.history].reverse().map((h, i) => (
            <li key={i} className="rounded-lg bg-black/20 px-3 py-2">
              <p className="text-muted">{h.question}</p>
              <p>
                {h.correct ? '✅' : '❌'} You: {h.myAnswer ?? 'no answer'}
                {!h.correct ? <span className="text-muted"> · answer: {h.answer}</span> : null}
              </p>
              <p className="text-xs text-muted">
                {h.teamRight}/{h.teamSize} of your team got it right
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      <TeamScores step={step} v={v} />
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
        <p className="rounded-xl bg-black/25 p-4 text-center font-display text-xl">Your team scored {total} points</p>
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

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

interface TimelineView {
  teamId: string | null;
  perRound: number;
  current: {
    index: number;
    total: number;
    events: Array<{ id: string; text: string }>;
    myOrder: string[] | null;
    answered: number;
    teamSize: number;
    locksAt: string | null;
    insight: { id: string; text: string; year: string } | null;
  } | null;
  teamRight: number;
  teamPossible: number;
  history: Array<{ truth: Array<{ id: string; text: string; year: string }>; mine: number | null; teamPlaces: number; teamPossible: number }>;
  summary: Summary[];
}

function TimelineMission(props: Props) {
  const { step, g } = props;
  const v = step.view as TimelineView;
  const { busy, act } = useAct(g);
  // The half-built order belongs to one round; a new round starts empty.
  const [draft, setDraft] = useState<{ round: number; ids: string[] }>({ round: -1, ids: [] });
  if (!v.teamId) return <Watching />;
  const cur = v.current;
  const seq = cur && draft.round === cur.index ? draft.ids : [];
  const order = cur?.myOrder ?? seq;
  const locked = !!cur?.myOrder;
  const tap = (id: string) => {
    if (locked || !cur) return;
    setDraft({ round: cur.index, ids: seq.includes(id) ? seq.filter((x) => x !== id) : [...seq, id] });
  };
  return (
    <div className="flex flex-col gap-3">
      <TeamHeader {...props} />
      {cur ? (
        <div className="rounded-xl border border-gold/40 bg-gold/5 p-3">
          <p className="text-xs uppercase tracking-widest text-gold">
            Timeline · Round {cur.index + 1} of {cur.total}
          </p>
          <p className="mt-1 text-sm text-muted">{locked ? 'Your order is in.' : 'Tap the events from earliest to latest. Tap again to undo.'}</p>
          {cur.insight ? (
            <p className="mt-2 rounded-lg bg-traitor/15 p-2 text-sm text-traitor">
              Only you know: <b>{cur.insight.text}</b> happened in <b>{cur.insight.year}</b>. Use it as you like.
            </p>
          ) : null}
          <div className="mt-3 grid gap-2">
            {cur.events.map((e) => {
              const n = order.indexOf(e.id);
              return (
                <button
                  key={e.id}
                  disabled={busy || locked}
                  onClick={() => tap(e.id)}
                  className={`flex items-center gap-3 rounded-xl border px-3 py-3 text-left transition ${n >= 0 ? 'border-gold bg-gold/15' : 'border-white/10 bg-black/25 active:bg-white/10'}`}
                >
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono ${n >= 0 ? 'bg-gold text-black' : 'bg-black/40 text-muted'}`}>{n >= 0 ? n + 1 : '·'}</span>
                  <span>{e.text}</span>
                </button>
              );
            })}
          </div>
          {!locked ? (
            <button className="btn btn-gold mt-3 w-full" disabled={busy || seq.length !== cur.events.length} onClick={() => act({ type: 'order', order: seq })}>
              {seq.length === cur.events.length ? 'Lock in this order' : `Order all ${cur.events.length} (${seq.length} so far)`}
            </button>
          ) : null}
          <p className="mt-2 text-center text-xs text-muted">
            {cur.answered}/{cur.teamSize} of your team have locked in. Every event you place right scores for your team. Nobody sees anyone else’s order, so argue it out in team chat first.
          </p>
          <LockTimer at={cur.locksAt} g={g} />
        </div>
      ) : (
        <p className="rounded-xl bg-black/25 p-4 text-center font-display text-xl">Your team is done</p>
      )}
      <ScoringNote right={v.teamRight} possible={v.teamPossible} unit="placements right" />
      {[...v.history].reverse().map((h, i) => (
        <div key={i} className="rounded-lg bg-black/20 px-3 py-2 text-sm">
          <p className="mb-1 text-muted">
            Round {v.history.length - i}: you placed {h.mine ?? 0}/{v.perRound} right · your team {h.teamPlaces}/{h.teamPossible}
          </p>
          <ol className="flex flex-col gap-0.5">
            {h.truth.map((e) => (
              <li key={e.id}>
                <span className="font-mono text-gold">{e.year}</span> {e.text}
              </li>
            ))}
          </ol>
        </div>
      ))}
      <TeamScores step={step} v={v} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Year Guess
// ---------------------------------------------------------------------------

interface YearView {
  teamId: string | null;
  bands: Array<[number, number]>;
  current: { index: number; total: number; text: string; myGuess: number | null; answered: number; teamSize: number; locksAt: string | null; insight: string | null } | null;
  teamRight: number;
  teamPossible: number;
  history: Array<{ text: string; year: string; myGuess: string | null; myPoints: number; teamPoints: number; teamPossible: number }>;
  summary: Summary[];
}

const showYear = (y: number) => (y < 0 ? `${-y} BC` : String(y));

function YearGuessMission(props: Props) {
  const { step, g } = props;
  const v = step.view as YearView;
  const { busy, act } = useAct(g);
  const [text, setText] = useState('');
  const [bc, setBc] = useState(false);
  if (!v.teamId) return <Watching />;
  const cur = v.current;
  const n = Number.parseInt(text, 10);
  const year = Number.isFinite(n) ? (bc ? -n : n) : null;
  return (
    <div className="flex flex-col gap-3">
      <TeamHeader {...props} />
      {cur ? (
        <div className="rounded-xl border border-gold/40 bg-gold/5 p-3">
          <p className="text-xs uppercase tracking-widest text-gold">
            Year Guess · Round {cur.index + 1} of {cur.total}
          </p>
          <p className="mt-2 font-display text-xl leading-snug">{cur.text}</p>
          {cur.insight ? (
            <p className="mt-2 rounded-lg bg-traitor/15 p-2 text-sm text-traitor">
              Only you know: it was <b>{cur.insight}</b>. Lead your team where you like.
            </p>
          ) : null}
          {cur.myGuess === null ? (
            <form
              className="mt-3 flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (year === null) return;
                if (await act({ type: 'guess', year })) setText('');
              }}
            >
              <input className="input flex-1 text-center font-mono text-2xl" inputMode="numeric" placeholder="Year" value={text} maxLength={4} onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, ''))} />
              <button type="button" className={`btn ${bc ? 'btn-gold' : 'btn-ghost'}`} onClick={() => setBc((x) => !x)} aria-pressed={bc}>
                BC
              </button>
              <button className="btn btn-gold" disabled={busy || year === null}>
                Guess
              </button>
            </form>
          ) : (
            <p className="mt-3 text-center">
              Your guess: <b className="font-mono">{showYear(cur.myGuess)}</b>
            </p>
          )}
          <p className="mt-2 text-center text-xs text-muted">
            {cur.answered}/{cur.teamSize} of your team have guessed. Every guess scores for your team: spot on 10 · within 2 years 7 · 5 years 5 · 10 years 3 · 25 years 1. Confer in team chat first.
          </p>
          <LockTimer at={cur.locksAt} g={g} />
        </div>
      ) : (
        <p className="rounded-xl bg-black/25 p-4 text-center font-display text-xl">Your team is done</p>
      )}
      <ScoringNote right={v.teamRight} possible={v.teamPossible} unit="points" />
      {v.history.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {[...v.history].reverse().map((h, i) => (
            <li key={i} className="rounded-lg bg-black/20 px-3 py-2">
              <p className="text-muted">{h.text}</p>
              <p>
                <span className="font-mono text-gold">{h.year}</span> · you said {h.myGuess ?? 'nothing'} · <b>{h.myPoints}</b> pts
              </p>
              <p className="text-xs text-muted">
                Your team: {h.teamPoints}/{h.teamPossible} points
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      <TeamScores step={step} v={v} />
    </div>
  );
}
