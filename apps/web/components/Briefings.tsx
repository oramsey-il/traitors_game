'use client';

import type { BriefingView, MiniGameStepView, RoundtableView, ViewerState } from '@traitors/shared';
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
      <Title sub="Read the briefing, then tap Ready.">{step.name}</Title>

      <Section icon="📜" title="How it works">
        {step.description}
      </Section>

      {INDIVIDUAL.has(step.module) ? (
        <Section icon="🤝" title="How your team wins">
          <p>
            Everyone answers for themselves, and <b>every right answer adds to your team’s score</b>. Nobody can see anyone else’s answers. The team’s advantage is the team
            chat: share what you know, argue it out, then all lock in the answers you’ve agreed. A traitor on your team will try to talk you out of the right ones.
          </p>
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
            This is the <b>shortlist mission</b>. There is no shield this time. Instead, the winning team chooses <b>three players who are up for murder</b> tonight. The traitors must
            pick one of those three, and shields don’t count. The winners agree the names in their team chat and all pick the same three. If they can’t agree by nightfall, the
            three most-picked names are used. Everyone will see the list. Even if no team reaches the target, the highest-scoring team chooses.
          </p>
        ) : (
          <p>This mission is for pride. No shield is at stake.</p>
        )}
        <p className="mt-2 text-muted">
          A team succeeds by reaching the mission’s target
          {TARGET_PERCENT[step.module] ? <> (<b className="text-stone-200">{TARGET_PERCENT[step.module]}%</b> of everything it could score)</> : null}. The best-scoring successful team wins. If teams tie on points, the team that <b className="text-stone-200">finished first</b> wins. If they finished at the same moment, it’s drawn at random.
        </p>
      </Section>

      <Section icon="🗡️" title="Watch your team">
        Traitors play missions too, and they have their own tricks. Nobody can see what a teammate picks, so everything goes through chat. Who is arguing hardest for the wrong answer?
      </Section>

      {activeSecret ? (
        <Section icon="🤫" title="Your secret mission">
          You have a secret mission in your diary. Some are checked during this mission or at the next round table.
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
const OPENERS: Array<{ title: string; lines: string[] }> = [
  {
    title: 'The first round table',
    lines: [
      'Take your seats. Look to your left. Look to your right.',
      'Somewhere around this table sit {traitors}: people you know, people you like, people who smile at you and lie through their teeth.',
      'Until now the traitors have had it all their own way. Tonight, for the first time, the Faithful strike back. Speak up, or stay quiet and become a suspect yourself.',
    ],
  },
  {
    title: 'The second round table',
    lines: [
      'The table already feels smaller.',
      'You have watched each other play. You have heard who was quick to accuse, and noticed who was quicker to agree. The traitors are still here, still murdering, and still voting alongside you.',
      'Every vote you cast for a Faithful is a gift to them. Make this one count.',
    ],
  },
  {
    title: 'The third round table',
    lines: [
      'By now, alliances have formed. Friendships. Little understandings.',
      'Traitors love an alliance. There is no better place to hide than inside a group that has promised to protect each other.',
      'Who has never once been suspected? Ask yourselves why.',
    ],
  },
  {
    title: 'The fourth round table',
    lines: [
      'Look at who is still sitting here.',
      'Each of you has survived the murders so far. Is that luck? Or has someone been spared because they are useful to the people doing the killing?',
      'The traitors are counting on your doubts. Do not give them the satisfaction.',
    ],
  },
  {
    title: 'The fifth round table',
    lines: [
      'Fewer seats. Fewer places to hide.',
      'Every story has been told twice now, and some of them have changed. Somebody here is keeping track of their lies very carefully.',
      'Tonight, catch them out.',
    ],
  },
];

const LATER = {
  title: 'Another round table',
  lines: [
    'The candles are burning low, and still the traitors walk among you.',
    'You have heard every excuse and every alibi. Now it is time to trust your instincts, and your memory.',
  ],
};

const FINAL = {
  title: 'The final round table',
  lines: [
    'This is it. The last round table before the end.',
    'After tonight’s banishment, those who remain will decide whether the game is over. If even one traitor is still among you when you choose to stop, the traitors take everything.',
    'There is nowhere left to hide, and no more time to be polite. Whoever you think it is, say it now.',
  ],
};

const CONTINUED = {
  title: 'You chose to continue',
  lines: [
    'Not everyone was ready to end it. Someone at this table still doesn’t trust the person beside them.',
    'So you banish again. Is the doubter a Faithful who has spotted something, or a traitor trying to thin the herd before the end?',
  ],
};

function traitorPhrase(n: number | null) {
  if (!n) return 'the traitors';
  return n === 1 ? 'one traitor' : `${['', 'one', 'two', 'three', 'four', 'five', 'six'][n] ?? n} traitors`;
}

export function RoundtableBriefing({ s, rt, g }: { s: ViewerState; rt: RoundtableView; g: GameHook }) {
  const b = rt.briefing;
  const speech = rt.continued > 0 && rt.endgameNext ? CONTINUED : rt.isFinal || rt.endgameNext ? FINAL : (OPENERS[rt.ordinal - 1] ?? LATER);
  const start = s.game.traitorCount ?? null;
  const caught = s.players.filter((p) => p.publicStatus === 'banished' && p.revealedRole === 'traitor').length;
  const banishedFaithful = s.players.filter((p) => p.publicStatus === 'banished' && p.revealedRole === 'faithful').length;
  const murdered = s.players.filter((p) => p.publicStatus === 'murdered').length;
  const alive = s.players.filter((p) => p.publicStatus === 'alive').length;
  const tally =
    rt.ordinal > 1
      ? `${alive} of you remain. ${murdered ? `${murdered} murdered. ` : ''}${caught ? `${caught} traitor${caught === 1 ? '' : 's'} caught. ` : 'Not one traitor caught. '}${banishedFaithful ? `${banishedFaithful} Faithful wrongly banished.` : ''}`
      : null;
  const shortlist = s.shortlist;
  return (
    <section className="card rise border-gold/50 bg-gradient-to-b from-[#2a1c10] via-[#17110b] to-[#0d0a07] p-5">
      <p className="text-center text-xs uppercase tracking-[0.4em] text-gold">🕯️ Round table {rt.ordinal} 🕯️</p>
      <p className="font-display mt-2 text-center text-3xl">{speech.title}</p>
      <div className="mt-4 flex flex-col gap-3 text-center font-display text-lg italic leading-snug text-stone-100">
        {speech.lines.map((l, i) => (
          <p key={i}>{l.replace('{traitors}', traitorPhrase(start))}</p>
        ))}
      </div>
      {tally ? <p className="mt-4 text-center text-sm text-muted">{tally}</p> : null}

      <div className="mt-5 rounded-xl bg-black/30 p-3">
        <Section icon="🗳️" title="How the vote works">
          <ul className="list-disc space-y-1 pl-5">
            <li>First, talk. Accuse, defend, question. Use the main chat if you’re apart.</li>
            <li>{rt.votingOpensAt ? `Voting opens at ${formatClock(rt.votingOpensAt)}. ` : 'When voting opens, '}every living player votes for one person to banish. You can change your vote until voting closes.</li>
            <li>The votes are revealed one by one, so everyone sees who voted for whom.</li>
            <li>The player with the most votes is banished, and their role is revealed.</li>
            <li>A tie means a revote between the tied players only. If it’s still tied, fate decides at random.</li>
          </ul>
        </Section>
        {rt.endgameNext ? (
          <Section icon="⚖️" title="After this: the endgame">
            <p>
              Once someone is banished, the survivors vote on whether to <b>end the game</b>. It ends only if <b>every</b> survivor votes to end. Then the roles are revealed: if all the
              traitors are gone, the Faithful win. If even one traitor is left, the traitors win.
            </p>
            <p className="mt-1">
              If anyone votes to <b>continue</b>, you go straight to another round table and another banishment, and then you decide again. Vote to continue if you think a
              traitor is still among you.
            </p>
          </Section>
        ) : null}
        {shortlist && shortlist.status !== 'used' && shortlist.names ? (
          <Section icon="🎯" title="The shortlist">
            Remember: tonight the traitors can only murder {shortlist.names.map((id) => s.players.find((p) => p.id === id)?.name).join(', ')}.
          </Section>
        ) : null}
      </div>

      {b ? <ReadyBar s={s} b={b} g={g} label="Take my seat" /> : null}
    </section>
  );
}
