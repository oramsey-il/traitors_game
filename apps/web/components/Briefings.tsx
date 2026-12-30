'use client';

import type { BriefingView, MiniGameStepView, RoundtableView, ViewerState } from '@traitors/shared';
import { roundtableSpeech } from '@/lib/narrative';
import { type GameHook, formatClock } from '@/lib/client';
import { Avatar, Card, Title, toast } from './ui';

/**
 * Launch pages: before each mission and each round table everyone reads what is
 * about to happen and taps Ready. It starts when every player is ready, or when
 * the host starts it (multi-day games also start on schedule).
 */

function ReadyBar({ s, b, g, label }: { s: ViewerState; b: BriefingView; g: GameHook; label: string }) {
  const required = b.requiredIds.includes(s.me?.id ?? '');
  const waiting = b.requiredIds.filter((id) => !b.readyIds.includes(id)).map((id) => s.players.find((p) => p.id === id)?.name).filter(Boolean);
  return (
    <div className="sticky bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-20 mt-5 rounded-xl border border-gold/40 bg-[#14110c]/95 p-3 shadow-lg backdrop-blur">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm">
            <b>{b.readyIds.length}</b>/{b.requiredIds.length} ready
          </p>
          <div className="mt-1 flex flex-wrap gap-0.5">
            {b.readyIds.map((id) => {
              const p = s.players.find((x) => x.id === id);
              return p ? <Avatar key={id} p={p} size={20} /> : null;
            })}
          </div>
        </div>
        {required ? (
          <button
            className={`btn shrink-0 ${b.iAmReady ? 'btn-ghost' : 'btn-gold'}`}
            disabled={b.iAmReady}
            onClick={async () => {
              const r = await g.act({ type: 'Ack', stepIndex: s.game.stepIndex });
              if (!r.ok) toast(r.error);
            }}
          >
            {b.iAmReady ? '✓ Ready' : label}
          </button>
        ) : (
          <span className="text-xs text-muted">Watching</span>
        )}
      </div>
      <p className="mt-2 text-xs text-muted">
        {waiting.length && waiting.length <= 4 ? `Waiting for ${waiting.join(', ')}. ` : ''}
        Starts when everyone is ready{b.endsAt ? `, or at ${formatClock(b.endsAt)}` : ''}. {s.me?.isHost ? 'As host you can start it now from the 👑 panel.' : 'The host can start it early.'}
      </p>
    </div>
  );
}

function Section({ icon, title, children }: { icon: string; title: string; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      <p className="flex items-center gap-2 font-display text-lg">
        <span>{icon}</span>
        {title}
      </p>
      <div className="mt-1 text-sm leading-relaxed text-stone-200">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mission briefing

/** Missions where each player's own answers score for the team. */
const INDIVIDUAL = new Set(['quiz_relay', 'atlas_relay', 'history_relay', 'timeline', 'year_guess']);
/** Share of the team's possible score needed to succeed (kept in step with the engine modules). */
const TARGET_PERCENT: Record<string, number> = { quiz_relay: 50, atlas_relay: 50, history_relay: 50, timeline: 40, year_guess: 30 };
// ---------------------------------------------------------------------------

export function MissionBriefing({ s, step, g, openTeamChat }: { s: ViewerState; step: MiniGameStepView; g: GameHook; openTeamChat: () => void }) {
  const b = step.briefing;
  const name = (id: string) => s.players.find((p) => p.id === id);
  const mine = step.teams.find((t) => t.id === step.myTeamId);
  const others = step.teams.filter((t) => t.id !== step.myTeamId);
  const activeSecret = (s.secretMissions ?? []).some((m) => m.status === 'active');
  return (
    <Card className="border-gold/50">
      <p className="text-xs uppercase tracking-[0.3em] text-gold">Mission {step.ordinal}</p>
      <Title sub="Read the briefing, then tap “I’m ready”.">{step.name}</Title>
      {step.captain?.id ? (
        <p className="-mt-1 mb-2 text-sm text-muted">
          👑 Captain: <b className="text-stone-200">{s.players.find((p) => p.id === step.captain!.id)?.name}</b>, who won the trial and picked their own team. The other teams were drawn at random.
        </p>
      ) : null}

      <Section icon="📜" title="How it works">
        {step.description}
      </Section>

      {INDIVIDUAL.has(step.module ?? '') ? (
        <Section icon="🤝" title="How your team wins">
          <p>
            Everyone answers for themselves, and <b>every right answer adds to your team’s score</b>. Nobody can see anyone else’s answers. The team’s advantage is the team
            chat: share what you know, argue it out, then all lock in the answers you’ve agreed. A traitor on your team will try to talk you out of the right ones.
          </p>
          {s.game.oneDay ? (
            <p className="mt-2">
              ⏱️ Each question stays open for <b>4 minutes</b>, or until all of you have answered, so there’s time to confer.
            </p>
          ) : null}
        </Section>
      ) : null}

      <Section icon="👥" title={mine ? `Your team: ${mine.name}` : 'The teams'}>
        {mine ? (
          <>
            <div className="flex flex-wrap gap-2">
              {mine.memberIds.map((id) => {
                const p = name(id);
                return p ? (
                  <span key={id} className="flex items-center gap-1 rounded-full bg-black/30 py-0.5 pl-0.5 pr-2">
                    <Avatar p={p} size={22} /> {p.name}
                  </span>
                ) : null;
              })}
            </div>
            <p className="mt-2">
              Your team has its own private chat. Nobody else can read it, but a traitor may be on your team.{' '}
              <button className="text-gold underline" onClick={openTeamChat}>
                Open team chat
              </button>
            </p>
          </>
        ) : (
          <p>You aren’t on a team for this one. Watch how the teams do.</p>
        )}
        {others.length ? (
          <ul className="mt-2 flex flex-col gap-1 text-muted">
            {others.map((t) => (
              <li key={t.id}>
                <b className="text-stone-200">{t.name}:</b> {t.memberIds.map((id) => name(id)?.name).filter(Boolean).join(', ')}
              </li>
            ))}
          </ul>
        ) : null}
      </Section>

      <Section icon={step.prize === 'shortlist' ? '🎯' : '🛡️'} title="What’s at stake">
        {step.prize === 'shield' ? (
          <p>
            One living member of the winning team, chosen at random, secretly receives a <b>shield</b>. If the traitors choose them at the next murder, nobody dies, and only the
            traitors learn why. Nobody is told who has it, so the morning just says the night was quiet.
          </p>
        ) : step.prize === 'shortlist' ? (
          <p>
            This is the <b>murder shortlist</b> mission. There is no shield this time. Instead, the winning team names <b>three players who are up for murder tonight</b>, after
            the round table. The traitors must murder one of those three, and shields don’t count. If one of them is banished at the round table, the traitors choose from the
            others. The winners agree the names in their team chat and all pick the same three; if they can’t agree by nightfall, the three most-picked names are used. Everyone
            sees the list. Even if no team reaches the target, the highest-scoring team chooses.
          </p>
        ) : (
          <p>This mission is for pride. No shield is at stake.</p>
        )}
        <p className="mt-2 text-muted">
          A team succeeds by reaching the mission’s target
          {TARGET_PERCENT[step.module ?? ''] ? <> (<b className="text-stone-200">{TARGET_PERCENT[step.module ?? '']}%</b> of everything it could score)</> : null}. The best-scoring successful team wins. If teams tie on points, the team that <b className="text-stone-200">finished first</b> wins. If they finished at the same moment, it’s drawn at random.
        </p>
      </Section>

      <Section icon="🗡️" title="Watch your team">
        Traitors play missions too, and they have their own tricks. Nobody can see what a teammate picks, so everything goes through chat. Who is arguing hardest for the wrong answer?
      </Section>

      {activeSecret ? (
        <Section icon="🤫" title="Your secret mission">
          You have a secret mission in your Diary. Depending on the mission, the game checks it when this mission ends or at the next round table.
        </Section>
      ) : null}

      {b ? <ReadyBar s={s} b={b} g={g} label="I’m ready" /> : null}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Round table briefing
// ---------------------------------------------------------------------------

/** Original lines for each round table: the first, then rising tension, then the last. */
export function RoundtableBriefing({ s, rt, g }: { s: ViewerState; rt: RoundtableView; g: GameHook }) {
  const b = rt.briefing;
  const { title, lines, tally } = roundtableSpeech(s, rt);
  const shortlist = s.shortlist;
  return (
    <section className="card rise border-gold/50 bg-gradient-to-b from-[#2a1c10] via-[#17110b] to-[#0d0a07] p-5">
      <p className="text-center text-xs uppercase tracking-[0.4em] text-gold">🕯️ Round table {rt.ordinal} 🕯️</p>
      <p className="font-display mt-2 text-center text-3xl">{title}</p>
      <div className="mt-4 flex flex-col gap-3 text-center font-display text-lg italic leading-snug text-stone-100">
        {lines.map((l, i) => (
          <p key={i}>{l}</p>
        ))}
      </div>
      {tally ? <p className="mt-4 text-center text-sm text-muted">{tally}</p> : null}

      <div className="mt-5 rounded-xl bg-black/30 p-3">
        <Section icon="🗳️" title="How the vote works">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              First, talk. Accuse, defend, question. If you’re apart, use the Round table chat.{' '}
              {s.game.paced
                ? 'Voting opens when everyone has tapped “I’m ready to begin voting”.'
                : s.game.theatre
                  ? 'There is time set aside for discussion before voting opens.'
                  : rt.votingOpensAt
                    ? `Voting opens at ${formatClock(rt.votingOpensAt)}.`
                    : ''}
            </li>
            <li>Every living player votes for one person to banish, then locks it in. A locked-in vote can’t change.</li>
            <li>{s.game.paced ? 'Once everyone has locked in, the' : 'The'} votes are revealed one by one, so everyone sees who voted for whom.</li>
            <li>
              The player with the most votes is banished.{' '}
              {s.game.theatre ? 'They get their last words, then reveal on their own phone whether they were Faithful or a traitor.' : 'Their role is revealed.'}
            </li>
            <li>A tie means a revote between the tied players only. If it’s still tied, it’s settled at random.</li>
          </ul>
        </Section>
        {rt.endgameNext ? (
          <Section icon="⚖️" title="After this: the endgame">
            <p>
              Once someone is banished, the endgame begins. Everyone still in chooses <b>End the game</b> or <b>Banish again</b>, {s.game.theatre ? 'and then each of you in turn says your choice out loud and lights your flame on the table.' : 'and each choice is then revealed by name.'} The game ends only if <b>every</b> one
              of you chooses to end it. Then every role is revealed: if no traitors are left, the Faithful win. If even one traitor is left, the traitors win.
            </p>
            <p className="mt-1">
              If even one of you chooses to banish again, you go straight to another round table and another banishment, and then you decide again. Choose to banish again if you
              think a traitor is still among you. In the endgame, the banished don’t reveal their roles.
            </p>
          </Section>
        ) : null}
        {shortlist && shortlist.status !== 'used' && shortlist.names ? (
          <Section icon="🎯" title="The murder shortlist">
            Remember: after this round table, the traitors must murder one of {shortlist.names.map((id) => s.players.find((p) => p.id === id)?.name).join(', ')}.
          </Section>
        ) : null}
      </div>

      {b ? <ReadyBar s={s} b={b} g={g} label="Take my seat" /> : null}
    </section>
  );
}
