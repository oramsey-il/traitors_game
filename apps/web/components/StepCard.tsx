'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { EndgameView, MorningView, PublicPlayer, RoundtableView, ViewerState } from '@traitors/shared';
import { type GameHook, api, buzz, formatRemaining, useNow } from '@/lib/client';
import { finaleProgress } from '@/lib/finale';
import { RoleCard } from './RoleCard';
import { RulesText } from './Rules';
import { Avatar, Card, PlayerPicker, RoleBadge, Title, toast } from './ui';
import { MissionBody } from './Missions';
import { MissionBriefing, RoundtableBriefing } from './Briefings';
import { ShortlistCard } from './Shortlist';
import { CaptainTrial } from './Captain';
import { Flame } from './Flame';
import { KnockCard } from './Knock';
import { GateBar, ReadyPanel } from './Ready';
import type { MiniGameStepView } from '@traitors/shared';

export function StepCard({ s, g, openChannel, openDiary }: { s: ViewerState; g: GameHook; openChannel: (id: string) => void; openDiary: () => void }) {
  const step = s.step;
  if (!step) return <Card>Loading…</Card>;
  return (
    <div className="flex flex-col gap-4">
      {s.me?.pendingOffer ? <OfferCard s={s} g={g} /> : null}
      {s.me?.isGhost && s.game.status !== 'finished' ? <GhostBanner s={s} /> : null}
      {s.game.status === 'running' ? <ShortlistCard s={s} g={g} openChannel={openChannel} /> : null}
      {(() => {
        switch (step.kind) {
          case 'INTRO':
            return (
              <Card>
                <Title sub={s.game.oneDay ? 'One evening. Trust no one.' : `${s.game.steps.filter((x) => x.kind !== 'FINALE').at(-1)?.day ?? ''} days. Trust no one.`}>Welcome to {s.game.name}</Title>
                <p className="leading-relaxed">
                  There are traitors among you, and nobody will tell you how many. Each night they choose someone to murder. Each day you all gather at the round table to banish
                  someone you suspect. Win missions to earn a secret shield against murder, and complete your secret missions to earn clues. If even one traitor is left at the end,
                  the traitors win.
                </p>
                <AckButton s={s} g={g} label="I’m ready" kind="INTRO" />
              </Card>
            );
          case 'RULES':
            return (
              <Card>
                <Title>The rules</Title>
                <RulesText s={s} />
                <AckButton s={s} g={g} label="I understand" kind="RULES" />
              </Card>
            );
          case 'ROLE_REVEAL':
            return (
              <Card>
                <Title sub="Make sure nobody can see your screen.">Your role</Title>
                <RoleCard s={s} />
                <AckButton s={s} g={g} label="I’ve seen my role" kind="ROLE_REVEAL" />
              </Card>
            );
          case 'MINIGAME': {
            const openTeamChat = () => step.myTeamId && openChannel(`team:${step.myTeamId}`);
            if (step.phase === 'trial' || step.phase === 'captain') return <CaptainTrial s={s} step={step} g={g} />;
            if (step.phase === 'briefing') return <MissionBriefing s={s} step={step} g={g} openTeamChat={openTeamChat} />;
            return (
              <Card>
                <p className="text-xs uppercase tracking-[0.3em] text-gold">Mission {step.ordinal}</p>
                <Title sub={step.description}>{step.name}</Title>
                {step.view ? <MissionBody s={s} step={step} g={g} openTeamChat={openTeamChat} /> : null}
                {step.result ? <MissionResult step={step} /> : null}
              </Card>
            );
          }
          case 'ROUNDTABLE':
            if (step.phase === 'briefing') return <RoundtableBriefing s={s} rt={step} g={g} />;
            return <Roundtable s={s} rt={step} g={g} />;
          case 'NIGHT':
            return (
              <>
                <KnockCard s={s} />
                <Night s={s} ended={step.ended} dinner={step.dinner} openDiary={openDiary} />
              </>
            );
          case 'MORNING':
            return step.announced ? <Morning s={s} m={step} /> : <Gathering s={s} m={step} g={g} />;
          case 'ENDGAME_DECISION':
            return <Endgame s={s} eg={step} g={g} />;
          case 'FINALE':
            return <Finale s={s} g={g} />;
        }
      })()}
      <GateBar s={s} g={g} />
    </div>
  );
}

/** Missions scored as a share of right answers, shown as a percentage. */
const PERCENT_MISSIONS = new Set(['quiz_relay', 'atlas_relay', 'history_relay', 'timeline', 'year_guess']);

function MissionResult({ step }: { step: MiniGameStepView }) {
  const r = step.result!;
  const unit = PERCENT_MISSIONS.has(step.module ?? '') ? '%' : ' pts';
  const team = (id: string) => step.teams.find((t) => t.id === id)?.name ?? '?';
  const score = (id: string) => r.teams.find((t) => t.teamId === id)?.score ?? 0;
  const winner = r.winnerTeamId;
  return (
    <div className="mt-3 rounded-lg bg-black/30 p-3 text-center">
      <ul className="mb-2 flex flex-wrap justify-center gap-2 text-xs">
        {[...r.teams]
          .sort((a, b) => b.score - a.score)
          .map((t) => (
            <li key={t.teamId} className={`rounded-full px-2 py-1 ${t.teamId === winner ? 'bg-gold/25 text-gold' : 'bg-black/30 text-muted'}`}>
              {team(t.teamId)}: {t.score}
              {unit} {t.success ? '✓' : '✗'}
            </li>
          ))}
      </ul>
      {winner ? (
        <>
          <p>
            Mission over. Team <b>{team(winner)}</b> won.
          </p>
          {r.tiebreak ? (
            <p className="mt-1 text-sm text-muted">
              {r.tiebreak.tiedIds.map(team).join(' and ')} tied on {score(winner)}
              {unit === '%' ? '%' : ' points'}.{' '}
              {r.tiebreak.by === 'time' ? `Team ${team(winner)} finished first, so they take it.` : 'They finished at the same moment, so it was drawn at random.'}
            </p>
          ) : null}
          <p className="mt-1 text-sm">
            {step.prize === 'shortlist'
              ? 'They now choose the murder shortlist: three players, one of whom the traitors must murder tonight, after the round table.'
              : step.prize === 'shield'
                ? 'One of them now secretly holds a 🛡️ shield against the next murder. If it’s you, you’ll find it in your Diary.'
                : null}
          </p>
        </>
      ) : (
        <p>
          {step.prize === 'shortlist'
            ? 'Mission over. No team reached the target, so the highest-scoring team chooses the murder shortlist.'
            : 'Mission over. No team reached the target, so nobody earned a shield.'}
        </p>
      )}
    </div>
  );
}

function AckButton({ s, g, label, kind }: { s: ViewerState; g: GameHook; label: string; kind: string }) {
  const step = s.step;
  if (!step || step.kind !== kind || !('acked' in step)) return null;
  return (
    <div className="mt-4 flex items-center justify-between gap-3">
      <span className="text-sm text-muted">
        {step.ackCount}/{step.total} ready
      </span>
      <button
        className={`btn ${step.acked ? 'btn-ghost' : 'btn-gold'}`}
        disabled={step.acked}
        onClick={async () => {
          const r = await g.act({ type: 'Ack', stepIndex: s.game.stepIndex });
          if (!r.ok) toast(r.error);
        }}
      >
        {step.acked ? '✓ Done' : label}
      </button>
    </div>
  );
}

function GhostBanner({ s }: { s: ViewerState }) {
  return (
    <div className="rounded-xl border border-edge bg-black/40 p-3 text-sm">
      👻 You are a ghost ({s.me?.publicStatus}). Keep playing missions and talk in the graveyard, but please don’t reveal what you know to the living.
    </div>
  );
}

function OfferCard({ s, g }: { s: ViewerState; g: GameHook }) {
  const offer = s.me!.pendingOffer!;
  const now = useNow(g.serverOffset);
  const left = now ? new Date(offer.expiresAt).getTime() - now : 0;
  async function respond(accept: boolean) {
    if (!confirm(accept ? 'Join the traitors? This cannot be undone.' : offer.ultimatum ? 'Refuse? You will be murdered.' : 'Refuse the offer?')) return;
    const r = await g.act({ type: 'RespondRecruitOffer', offerId: offer.id, accept });
    if (!r.ok) toast(r.error);
  }
  return (
    <section className="card border-traitor/60 p-4 rise">
      <p className="text-xs uppercase tracking-[0.3em] text-traitor">A sealed letter</p>
      <p className="font-display mt-1 text-2xl">{offer.ultimatum ? 'Join us, or die.' : 'The traitors want you.'}</p>
      <p className="mt-2 text-sm text-muted">
        {offer.ultimatum
          ? `The last traitor has chosen you. Join them and win with them, or refuse and be murdered tonight. Nobody else will know you were asked. ${now ? formatRemaining(left) : '…'} to decide. If you don’t answer, you will be murdered.`
          : `Join them and win with them, or refuse. Nobody else will know you were asked. ${now ? formatRemaining(left) : '…'} to decide. If you don’t answer, that counts as a refusal.`}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button className="btn btn-blood" onClick={() => respond(true)}>
          Join the traitors
        </button>
        <button className="btn btn-ghost" onClick={() => respond(false)}>
          {offer.ultimatum ? 'Refuse and die' : 'Refuse'}
        </button>
      </div>
    </section>
  );
}

function Roundtable({ s, rt, g }: { s: ViewerState; rt: RoundtableView; g: GameHook }) {
  const byId = (id: string | null) => (id ? s.players.find((p) => p.id === id) : undefined);
  const current = rt.rounds[rt.rounds.length - 1]!;
  const me = s.me;
  const canVote = !!me && me.publicStatus === 'alive' && rt.phase === 'voting' && !rt.myVote;
  const [choice, setChoice] = useState<{ round: number; id: string } | null>(null);
  const chosen = choice && choice.round === current.round ? choice.id : null;
  const candidates = s.players.filter(
    (p) => p.publicStatus === 'alive' && p.id !== me?.id && (!current.allowedTargets || current.allowedTargets.includes(p.id)),
  );

  useEffect(() => {
    if (rt.phase === 'revealing') buzz(40);
  }, [current.revealed.length, rt.phase]);

  async function lockIn() {
    if (!chosen) return;
    const r = await g.act({ type: 'CastVote', round: current.round, targetId: chosen });
    if (!r.ok) toast(r.error);
    else buzz([30, 30, 60]);
  }

  if (rt.phase === 'debate') return <Discussion s={s} rt={rt} g={g} />;

  const voted = current.votedIds.map((id) => byId(id)).filter(Boolean) as PublicPlayer[];

  return (
    <Card>
      <Title
        sub={
          rt.phase === 'voting'
              ? current.allowedTargets
                ? 'A tie! Vote again, for one of the tied players only. Choose, then lock in.'
                : `Choose who to banish, then lock in. A locked-in vote can’t change.${s.game.paced ? ' The votes are read out once everyone has locked in.' : ''}`
              : rt.phase === 'awaiting_reveal'
                ? 'Voting has closed. The host will reveal the votes.'
                : rt.phase === 'revealing'
                  ? 'The votes are being read out…'
                  : undefined
        }
      >
        Round table{current.round > 1 ? ` · revote` : ''}
      </Title>

      {canVote ? (
        <>
          <PlayerPicker players={candidates} selected={chosen} onPick={(id) => setChoice({ round: current.round, id })} />
          <button className="btn btn-blood mt-3 w-full" disabled={!chosen} onClick={lockIn}>
            {chosen ? `🔒 Lock in my vote for ${byId(chosen)?.name}` : 'Choose someone to banish'}
          </button>
        </>
      ) : null}
      {rt.phase === 'voting' && rt.myVote ? (
        <p className="rise rounded-xl border border-gold/40 bg-black/30 p-3 text-center">
          🔒 Locked in: <b className="font-display text-lg">{byId(rt.myVote)?.name}</b>
        </p>
      ) : null}
      {rt.phase === 'voting' && me && me.publicStatus !== 'alive' ? <p className="text-sm text-muted">Ghosts watch the round table but cannot vote.</p> : null}

      {(rt.phase === 'voting' || rt.phase === 'awaiting_reveal') && (
        <div className="mt-4">
          <p className="text-sm text-muted">
            {current.votedIds.length}/{rt.eligibleVoterIds.length} have voted
          </p>
          <div className="mt-1 flex flex-wrap gap-1">
            {voted.map((p) => (
              <Avatar key={p.id} p={p} size={26} />
            ))}
          </div>
        </div>
      )}

      {rt.rounds.map((r) =>
        r.revealed.length || (rt.phase === 'revealing' && r === current) ? (
          <div key={r.round} className="mt-4">
            {rt.rounds.length > 1 ? <p className="mb-1 text-xs uppercase tracking-widest text-muted">{r.round === 1 ? 'First vote' : 'Revote'}</p> : null}
            <ul className="flex flex-col gap-1.5">
              {r.revealed.map((v, i) => {
                const voter = byId(v.voterId);
                const target = byId(v.targetId);
                return (
                  <li key={i} className="flip-in flex items-center gap-2 rounded-lg bg-black/25 px-2 py-1.5">
                    {voter ? <Avatar p={voter} size={26} /> : null}
                    <span className="text-sm">{voter?.name}</span>
                    <span className="mx-1 text-muted">→</span>
                    {target ? <Avatar p={target} size={26} /> : null}
                    <span className="font-display text-lg">{target?.name ?? 'abstained'}</span>
                  </li>
                );
              })}
              {r === current && rt.phase === 'revealing' && r.revealTotal !== null && r.revealed.length < r.revealTotal ? (
                <li className="animate-pulse rounded-lg bg-black/15 px-2 py-2 text-sm text-muted">
                  Vote {r.revealed.length + 1} of {r.revealTotal}…
                </li>
              ) : null}
            </ul>
            <Tally s={s} votes={r.revealed} />
            {r.tiedIds && r.tiedIds.length > 1 ? <p className="mt-2 text-sm text-gold">Tied: {r.tiedIds.map((id) => byId(id)?.name).join(', ')}</p> : null}
          </div>
        ) : null,
      )}

      {rt.phase === 'farewell' && rt.outcome?.banishedId ? <Farewell s={s} rt={rt} g={g} /> : null}
      {rt.outcome && rt.phase !== 'farewell' ? (
        <div className="rise mt-5 rounded-xl border border-gold/40 bg-black/40 p-4 text-center">
          {rt.outcome.banishedId ? (
            <>
              <div className="flex justify-center">{byId(rt.outcome.banishedId) ? <Avatar p={byId(rt.outcome.banishedId)!} size={64} /> : null}</div>
              <p className="font-display mt-2 text-2xl">{byId(rt.outcome.banishedId)?.name} is banished.</p>
              {rt.outcome.method === 'random' ? <p className="text-sm text-muted">The tie was settled at random.</p> : null}
              {rt.outcome.secret ? <p className="mt-2 text-sm text-muted">This is the endgame: their role stays secret until the game is over.</p> : null}
              {rt.outcome.role ? (
                <p className="font-display mt-2 text-xl">
                  They were{' '}
                  <span className={rt.outcome.role === 'traitor' ? 'text-traitor' : 'text-faithful'}>{rt.outcome.role === 'traitor' ? 'a TRAITOR' : 'FAITHFUL'}</span>.
                </p>
              ) : null}
            </>
          ) : (
            <p className="font-display text-xl">Nobody was banished.</p>
          )}
          {rt.phase === 'done' && rt.endgameNext && s.game.aliveCount <= 2 ? (
            <p className="mt-3 text-sm text-gold">Only two of you remain. Nobody else can be banished, so the game ends here.</p>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

/** Forced discussion before the vote: a timer in timed games, everyone's "ready" in player-paced ones. */
function Discussion({ s, rt, g }: { s: ViewerState; rt: RoundtableView; g: GameHook }) {
  const now = useNow(g.serverOffset);
  const left = rt.votingOpensAt && now ? new Date(rt.votingOpensAt).getTime() - now : null;
  const alive = s.me?.publicStatus === 'alive';
  return (
    <Card>
      <p className="text-xs uppercase tracking-[0.3em] text-gold">Round table {rt.ordinal}{rt.currentRound > 1 ? ' · revote' : ''}</p>
      <Title>The time has come to discuss</Title>
      <div className="rounded-2xl border border-gold/30 bg-gradient-to-b from-[#2a1f12] to-[#120d08] p-5 text-center">
        <p className="font-display text-xl leading-snug">Who do you trust? Who do you want to hear more from?</p>
        <p className="mt-3 text-[15px] leading-relaxed text-stone-300">
          Look around the table. Ask your questions, make your case, and listen to how people answer. The time for discussion is now. We vote shortly.
        </p>
        {left !== null ? (
          <p className="mt-4 font-mono text-4xl tabular-nums text-gold">{formatRemaining(Math.max(0, left))}</p>
        ) : null}
        {left !== null ? <p className="text-xs text-muted">until voting opens</p> : null}
      </div>
      {rt.discussion ? (
        <>
          <p className="mt-4 text-center text-sm text-muted">When you’re satisfied, tap below. Voting opens when everyone is ready.</p>
          <ReadyPanel
            s={s}
            g={g}
            ready={rt.discussion}
            stage="discuss"
            label="I’m ready to begin voting"
            doneLabel="✓ Ready to vote"
            note="Voting opens when everyone is ready."
            sticky={false}
          />
        </>
      ) : !alive ? (
        <p className="mt-4 text-center text-sm text-muted">Ghosts watch the round table in silence.</p>
      ) : null}
    </Card>
  );
}

/** The banished player's last words; they reveal their own role. */
function Farewell({ s, rt, g }: { s: ViewerState; rt: RoundtableView; g: GameHook }) {
  const now = useNow(g.serverOffset);
  const p = s.players.find((x) => x.id === rt.outcome!.banishedId);
  const isMe = rt.outcome!.banishedId === s.me?.id;
  const left = rt.revealRoleAt && now ? Math.max(0, new Date(rt.revealRoleAt).getTime() - now) : null;
  return (
    <div className="rise mt-5 rounded-2xl border border-blood/50 bg-gradient-to-b from-[#2a0f0f] to-[#0d0606] p-5 text-center">
      <div className="flex justify-center">{p ? <Avatar p={p} size={72} /> : null}</div>
      <p className="font-display mt-3 text-2xl">{isMe ? 'You have been banished.' : `${p?.name} has been banished.`}</p>
      {rt.outcome!.method === 'random' ? <p className="text-sm text-muted">The tie was settled at random.</p> : null}
      {isMe ? (
        <>
          <p className="mt-3 text-[15px] leading-relaxed text-stone-300">The table is waiting. Say your last words, then show them who you really are.</p>
          <button
            className="btn btn-blood mt-4 w-full py-4 text-lg"
            onClick={async () => {
              const r = await g.act({ type: 'RevealMyRole', stepIndex: s.game.stepIndex });
              if (!r.ok) toast(r.error);
              else buzz([80, 60, 160]);
            }}
          >
            Reveal who I am
          </button>
          {left !== null ? <p className="mt-2 text-xs text-muted">It reveals itself in {formatRemaining(left)}.</p> : null}
        </>
      ) : (
        <>
          <p className="mt-3 text-[15px] leading-relaxed text-stone-300">Their last words. Then they will reveal whether they were Faithful, or a traitor.</p>
          <p className="mt-3 animate-pulse text-sm text-gold">{left !== null ? `Revealed in ${formatRemaining(left)}` : `Waiting for ${p?.name ?? 'them'} to reveal…`}</p>
        </>
      )}
    </div>
  );
}

/** Matches MORNING_ARRIVAL_MS in the engine. */
const ARRIVAL_MS = 2800;

/** Staged mornings: the living arrive for breakfast one at a time; the news follows. */
function Gathering({ s, m, g }: { s: ViewerState; m: MorningView; g: GameHook }) {
  const now = useNow(g.serverOffset);
  const order = m.arrivalOrder ?? [];
  const end = m.announceAt ? new Date(m.announceAt).getTime() : 0;
  // The engine announces at open + lead + n arrivals; arrival i comes (n - i) arrivals before that.
  const shown = now ? order.filter((_, i) => now >= end - (order.length - i) * ARRIVAL_MS) : [];
  return (
    <Card>
      <Title sub="Everyone who survived the night is coming down to breakfast, one by one.">{m.variant === 'dawn' ? 'Dawn' : 'Breakfast'}</Title>
      <div className="flex min-h-40 flex-wrap justify-center gap-3 rounded-2xl bg-black/30 p-4">
        {shown.map((id) => {
          const p = s.players.find((x) => x.id === id);
          return p ? (
            <div key={id} className="rise flex w-16 flex-col items-center gap-1 text-center">
              <Avatar p={p} size={44} />
              <span className="w-full truncate text-xs">{p.id === s.me?.id ? 'You' : p.name}</span>
            </div>
          ) : null;
        })}
      </div>
      <p className="mt-3 animate-pulse text-center text-sm text-muted">{shown.length < order.length ? 'Who will walk through the door next?' : 'Everyone who is coming is here…'}</p>
    </Card>
  );
}

function Tally({ s, votes }: { s: ViewerState; votes: Array<{ targetId: string | null }> }) {
  const counts = new Map<string, number>();
  for (const v of votes) if (v.targetId) counts.set(v.targetId, (counts.get(v.targetId) ?? 0) + 1);
  const max = Math.max(1, ...counts.values());
  const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (!rows.length) return null;
  return (
    <div className="mt-3 flex flex-col gap-1">
      {rows.map(([id, n]) => (
        <div key={id} className="flex items-center gap-2 text-sm">
          <span className="w-24 truncate">{s.players.find((p) => p.id === id)?.name}</span>
          <div className="h-3 flex-1 rounded bg-black/40">
            <div className="h-3 rounded bg-gold transition-all duration-500" style={{ width: `${(n / max) * 100}%` }} />
          </div>
          <span className="w-5 text-right">{n}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Every phone shows the same night screen (section 8.4), including the Diary
 * button: traitors pick the murder there, everyone else notes a hunch.
 */
function Night({ s, ended, dinner, openDiary }: { s: ViewerState; ended: boolean; dinner: boolean; openDiary: () => void }) {
  if (ended)
    return (
      <section className="card flex min-h-[40dvh] flex-col items-center justify-center bg-gradient-to-b from-[#1a1830] to-[#05060a] p-6 text-center">
        <span className="text-6xl">🌅</span>
        <p className="font-display mt-4 text-3xl">The night is over</p>
        <p className="mt-2 max-w-xs text-sm text-muted">Whatever was done in the dark is done. When you’re ready to face the day, say so below.</p>
      </section>
    );
  return (
    <section className="card flex min-h-[50dvh] flex-col items-center justify-center bg-gradient-to-b from-[#0b1020] to-[#05060a] p-6 text-center">
      <span className="text-6xl">🌙</span>
      <p className="font-display mt-4 text-3xl">Night falls</p>
      <p className="mt-2 max-w-xs text-sm text-muted">The castle sleeps. The round table is silent until morning. Somewhere, the traitors are meeting.</p>
      {s.me?.publicStatus === 'alive' ? (
        <button className="btn btn-ghost mt-6" onClick={openDiary}>
          📔 Open your Diary
        </button>
      ) : null}
      <p className="mt-6 text-xs text-muted">
        {dinner ? 'Enjoy dinner. The night runs through the meal, and the host resumes the game when you’ve eaten.' : s.game.paced ? 'The night lasts a few minutes; then everyone says when they’re ready for the day.' : s.game.oneDay ? 'Dawn comes in a few minutes.' : 'The morning letter arrives at breakfast.'}
      </p>
    </section>
  );
}

function Morning({ s, m }: { s: ViewerState; m: MorningView }) {
  const key = `opened:${s.game.code}:${s.game.stepIndex}`;
  const [opened, setOpened] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage is only readable after hydration
  useEffect(() => setOpened(sessionStorage.getItem(key) === '1'), [key]);
  const victim = m.victimId ? s.players.find((p) => p.id === m.victimId) : undefined;
  const isMe = m.victimId && m.victimId === s.me?.id;
  return (
    <Card>
      <Title>{m.variant === 'dawn' ? 'Dawn' : 'Good morning'}</Title>
      {!opened ? (
        <button
          className="flex h-56 w-full flex-col items-center justify-center rounded-2xl border border-gold/40 bg-gradient-to-b from-[#3a2c1a] to-[#1d150d]"
          onClick={() => {
            sessionStorage.setItem(key, '1');
            setOpened(true);
            buzz([60, 40, 60]);
          }}
        >
          <span className="text-6xl">✉️</span>
          <span className="font-display mt-2 text-xl text-gold">Tap to open the letter</span>
        </button>
      ) : (
        <div className="flip-in rounded-2xl bg-parchment p-5 text-center text-stone-900">
          {victim ? (
            <>
              <div className="flex justify-center">
                <Avatar p={victim} size={64} dim />
              </div>
              <p className="font-display mt-3 text-2xl">{isMe ? 'You were murdered in the night.' : `${victim.name} was murdered in the night.`}</p>
              {victim.revealedRole ? (
                <p className="mt-1">
                  They were <RoleBadge role={victim.revealedRole} />
                </p>
              ) : null}
              {isMe ? <p className="mt-2 text-sm">You can still play missions and talk in the graveyard.</p> : null}
            </>
          ) : (
            <p className="font-display text-2xl">The night passed quietly. Everyone woke up.</p>
          )}
        </div>
      )}
      {opened && m.recruitResult ? (
        <div className="rise mt-4 rounded-xl border border-traitor/50 bg-black/40 p-4 text-center">
          <p className="text-xs uppercase tracking-[0.3em] text-traitor">For the traitors only</p>
          <p className="font-display mt-1 text-xl">
            {m.recruitResult.joined
              ? `${s.players.find((p) => p.id === m.recruitResult!.targetId)?.name ?? 'Your recruit'} accepted. They are one of you now.`
              : `${s.players.find((p) => p.id === m.recruitResult!.targetId)?.name ?? 'Your recruit'} refused, and paid for it.`}
          </p>
        </div>
      ) : null}
    </Card>
  );
}

function Endgame({ s, eg, g }: { s: ViewerState; eg: EndgameView; g: GameHook }) {
  const now = useNow(g.serverOffset);
  const alive = s.me?.publicStatus === 'alive';
  const [pick, setPick] = useState<'END' | 'CONTINUE' | null>(null);
  const left = eg.votingOpensAt && now ? new Date(eg.votingOpensAt).getTime() - now : null;
  const label = (c: 'END' | 'CONTINUE') => (c === 'END' ? 'End the game' : 'Banish again');
  async function lock(choice: 'END' | 'CONTINUE') {
    if (!confirm(`Lock in “${label(choice)}”? You can’t change it.`)) return;
    const r = await g.act({ type: 'CastEndgameVote', choice });
    if (!r.ok) toast(r.error);
  }
  return (
    <Card>
      <p className="text-xs uppercase tracking-[0.3em] text-gold">The endgame{eg.continued ? ` · decision ${eg.continued + 1}` : ''}</p>
      <Title sub={`${eg.alive} of you remain.`}>Do you trust everyone at this table?</Title>
      {eg.phase === 'intro' || eg.phase === 'voting' ? <EndgameRules /> : null}

      {eg.phase === 'intro' ? (
        left !== null ? (
          <div className="mt-4 text-center">
            <p className="font-mono text-4xl tabular-nums text-gold">{formatRemaining(Math.max(0, left))}</p>
            <p className="text-xs text-muted">until you decide</p>
          </div>
        ) : eg.intro ? (
          <ReadyPanel s={s} g={g} ready={eg.intro} stage="discuss" label="I’m ready to decide" doneLabel="✓ Ready" note="The vote opens when everyone is ready." sticky={false} />
        ) : null
      ) : null}

      {eg.phase === 'voting' ? (
        alive ? (
          eg.myChoice ? (
            <p className="mt-4 rounded-xl bg-black/30 p-3 text-center text-sm">
              🔒 You chose <b>{label(eg.myChoice)}</b>. Locked in.
            </p>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <button className={`btn h-24 text-lg ${pick === 'END' ? 'btn-gold' : 'btn-ghost'}`} onClick={() => setPick('END')}>
                  End the game
                </button>
                <button className={`btn h-24 text-lg ${pick === 'CONTINUE' ? 'btn-blood' : 'btn-ghost'}`} onClick={() => setPick('CONTINUE')}>
                  Banish again
                </button>
              </div>
              <button className="btn btn-gold mt-3 w-full" disabled={!pick} onClick={() => pick && lock(pick)}>
                {pick ? `🔒 Lock in “${label(pick)}”` : 'Choose, then lock in'}
              </button>
            </>
          )
        ) : (
          <p className="mt-4 text-sm text-muted">Only the living decide.</p>
        )
      ) : null}
      {eg.phase === 'voting' ? (
        <p className="mt-3 text-sm text-muted">
          {eg.votedIds.length}/{eg.eligibleVoterIds.length} have decided
        </p>
      ) : null}

      {eg.phase === 'revealing' || eg.phase === 'done' ? <EndgameReveal s={s} eg={eg} g={g} now={now} label={label} /> : null}

      {eg.result ? (
        <div className="rise mt-4 rounded-xl bg-black/40 p-4 text-center">
          <p className="font-display text-2xl">{eg.result.decision === 'end' ? 'Unanimous. The game is over.' : 'Not unanimous. The game goes on.'}</p>
          <p className="mt-1 text-sm text-muted">
            {eg.result.decision === 'end'
              ? 'It’s time to reveal who you really are.'
              : eg.alive <= 3
                ? 'Back to the round table. After this banishment only two will remain, and the game ends.'
                : 'Back to the round table for another banishment. Roles stay secret. Then you decide again.'}
          </p>
        </div>
      ) : null}
    </Card>
  );
}

/**
 * In-person theatre: the players take turns. Whoever's turn it is says their choice out loud, then
 * taps to light their flame on the table screen. Everyone else watches who is next.
 */
function EndgameReveal({ s, eg, g, now, label }: { s: ViewerState; eg: EndgameView; g: GameHook; now: number; label: (c: 'END' | 'CONTINUE') => string }) {
  const [busy, setBusy] = useState(false);
  const turn = eg.revealTurn;
  const turnPlayer = turn ? s.players.find((p) => p.id === turn.playerId) : undefined;
  const mine = !!turn && turn.playerId === s.me?.id;
  const left = turn?.endsAt && now ? new Date(turn.endsAt).getTime() - now : null;
  const order = eg.revealOrderIds;
  // With a known order every player has a card from the start; older games show anonymous cards.
  const cards: Array<{ playerId: string | null; choice: 'END' | 'CONTINUE' | null }> = order
    ? order.map((id) => ({ playerId: id, choice: eg.revealed.find((c) => c.playerId === id)?.choice ?? null }))
    : Array.from({ length: Math.max(eg.revealTotal ?? 0, eg.revealed.length) }, (_, i) => ({ playerId: eg.revealed[i]?.playerId ?? null, choice: eg.revealed[i]?.choice ?? null }));
  const reveal = async () => {
    setBusy(true);
    const r = await g.act({ type: 'RevealEndgameChoice', stepIndex: s.game.stepIndex });
    setBusy(false);
    if (!r.ok) toast(r.error);
  };
  return (
    <div className="mt-2">
      {mine ? (
        <div className="rise mb-3 rounded-xl border-2 border-gold bg-gold/10 p-4 text-center">
          <p className="text-xs uppercase tracking-[0.3em] text-gold">Your turn</p>
          <p className="font-display mt-1 text-2xl">Tell everyone what you chose</p>
          <p className="mt-1 text-sm text-muted">
            Say it out loud: you chose <b className="text-stone-200">{eg.myChoice ? label(eg.myChoice) : '…'}</b>. Then light your flame on the table.
          </p>
          <button className="btn btn-gold mt-3 w-full text-lg" disabled={busy} onClick={reveal}>
            🔥 Reveal my choice
          </button>
          {left !== null ? <p className="mt-2 text-xs text-muted">If you don’t tap within {formatRemaining(left)}, it’s revealed for you.</p> : null}
        </div>
      ) : turnPlayer ? (
        <p className="mb-3 text-center">
          <b>{turnPlayer.name}</b>’s turn. Listen to what they chose, then watch their flame light up.
        </p>
      ) : null}
      <p className="text-center text-sm text-muted">
        {eg.phase === 'revealing' ? 'One at a time, in this order.' : 'Every choice.'} <span className="whitespace-nowrap">🟢 end the game</span> ·{' '}
        <span className="whitespace-nowrap">🔴 banish again</span>
      </p>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {cards.map((c, i) => {
          const p = c.playerId ? s.players.find((x) => x.id === c.playerId) : undefined;
          const current = !!turn && c.playerId === turn.playerId;
          return (
            <div
              key={c.playerId ?? i}
              className={`flip-in flex min-h-[96px] flex-col items-center justify-center gap-1 rounded-xl border p-2 text-center ${
                c.choice === 'END' ? 'border-green-500/60 bg-green-500/10' : c.choice === 'CONTINUE' ? 'border-traitor bg-traitor/15' : current ? 'border-gold bg-gold/10' : 'border-white/15 bg-black/40'
              }`}
            >
              <Flame choice={c.choice} size={30} />
              {p ? <span className="line-clamp-1 text-sm">{p.name}</span> : null}
              <span className="text-[11px] uppercase tracking-wide text-muted">{c.choice ? label(c.choice) : current ? 'speaking…' : '?'}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function EndgameRules() {
  return (
    <div className="mb-2 flex flex-col gap-2 rounded-xl bg-black/30 p-3 text-sm leading-relaxed">
      <p>
        Each of you now chooses: <b>End the game</b> or <b>Banish again</b>. Nobody sees your choice while the vote is open. When it closes, every choice is revealed{' '}
        <b>by name</b>: a green flame 🟢 for “End the game”, a red flame 🔴 for “Banish again”.
      </p>
      <p>
        <b>If every one of you chooses to end</b>, the game is over and every role is revealed. No traitors left: the Faithful win. Even one traitor left: the traitors win, and
        take it all.
      </p>
      <p>
        <b>If even one of you chooses to banish again</b>, you go straight back to the round table, banish someone else, and then decide again.
      </p>
      <p className="text-muted">
        In the endgame a banished player’s role stays secret until the very end, and the game never ends by itself, even if the last traitor has gone. When only two of you remain, it
        ends automatically. The choices are shown one by one, but never who made them.
      </p>
    </div>
  );
}

function Finale({ s, g }: { s: ViewerState; g: GameHook }) {
  const now = useNow(g.serverOffset);
  const o = s.outcome;
  if (!o) return null;
  const f = finaleProgress(s, now);
  if (f && !f.done) {
    // The moment of truth: the secret roles are turned over one by one, in step with the table screen.
    return (
      <Card className="border-gold/50">
        <p className="text-xs uppercase tracking-[0.4em] text-gold">The moment of truth</p>
        <Title sub="Every secret role, one at a time. Eyes on the table.">Who you really are</Title>
        <ul className="flex flex-col gap-2">
          {f.order.map((id, i) => {
            const p = s.players.find((x) => x.id === id);
            const r = o.roles[id];
            if (!p || !r) return null;
            const open = i < f.shown;
            return (
              <li key={id} className={`flex items-center gap-2 rounded-lg p-1 ${i === f.shown - 1 ? 'bg-gold/10' : ''}`}>
                <Avatar p={p} size={32} dim={p.publicStatus !== 'alive'} />
                <span className="flex-1">{p.name}</span>
                {open ? (
                  <span className="flip-in">
                    <RoleBadge role={r.role} />
                  </span>
                ) : (
                  <span className="text-muted">?</span>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    );
  }
  const sorted = [...s.players].filter((p) => o.roles[p.id]).sort((a, b) => (o.roles[a.id]!.role === 'traitor' ? -1 : 1) - (o.roles[b.id]!.role === 'traitor' ? -1 : 1));
  return (
    <div className="flex flex-col gap-4">
      <section className={`card rise p-6 text-center ${o.winner === 'traitors' ? 'border-traitor/70' : 'border-faithful/70'}`}>
        <p className="text-xs uppercase tracking-[0.4em] text-muted">The game is over</p>
        <p className={`font-display mt-2 text-4xl ${o.winner === 'traitors' ? 'text-traitor' : 'text-faithful'}`}>{o.winner === 'traitors' ? 'The Traitors win' : 'The Faithful win'}</p>
        <p className="mt-2 text-sm text-muted">{o.winners.length ? `Survivors: ${o.winners.map((id) => s.players.find((p) => p.id === id)?.name).join(', ')}` : ''}</p>
      </section>
      <Card>
        <Title>Who was who</Title>
        <ul className="flex flex-col gap-2">
          {sorted.map((p) => {
            const r = o.roles[p.id]!;
            return (
              <li key={p.id} className="flex items-center gap-2">
                <Avatar p={p} size={32} dim={p.publicStatus !== 'alive'} />
                <span className="flex-1">
                  {p.name}
                  <span className="ml-1 text-xs text-muted">{p.publicStatus !== 'alive' ? p.publicStatus : ''}</span>
                </span>
                {r.recruitedAtStep !== null ? <span className="text-xs text-muted">recruited</span> : null}
                <RoleBadge role={r.role} />
                {o.winners.includes(p.id) ? <span className="w-8 text-right">🏆</span> : <span className="w-8" />}
              </li>
            );
          })}
        </ul>
        {o.commitment ? (
          <p className="mt-4 break-all text-xs text-muted">
            Roles were sealed at the start with hash {o.commitment.hash.slice(0, 16)}… {o.commitment.verified ? '✓ verified: nobody changed them.' : '✗ could not verify.'}
          </p>
        ) : null}
      </Card>
      <Rematch s={s} />
      <a href={`/g/${s.game.code}/replay`} className="btn btn-ghost text-center">
        See the full story (replay)
      </a>
    </div>
  );
}

/** Rematch: the host makes it, everyone else follows with one tap (same names and PINs). */
function Rematch({ s }: { s: ViewerState }) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const code = s.game.rematchCode;
  const isHost = !!s.me?.isHost;
  if (!code && !isHost) return <p className="text-center text-sm text-muted">If the host starts a rematch, a button to join it appears here.</p>;
  const go = async (op: 'create' | 'join') => {
    setBusy(true);
    const r = await api<{ code: string }>(`/api/games/${s.game.code}/rematch`, { op });
    setBusy(false);
    if (!r.ok) return toast(r.error);
    router.push(`/g/${r.data.code}`);
  };
  return (
    <Card className="border-gold/60">
      <Title sub={code ? 'Same settings and the same people. You keep your name and PIN; roles are dealt fresh.' : 'A new game with the same settings. Everyone who played is already in, with the same names and PINs.'}>
        {code ? 'Rematch ready' : 'Play again?'}
      </Title>
      <button className="btn btn-gold w-full" disabled={busy} onClick={() => go(code ? 'join' : 'create')}>
        {busy ? '…' : code ? `Join the rematch (${code}) →` : 'Start a rematch'}
      </button>
    </Card>
  );
}
