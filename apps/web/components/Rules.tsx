'use client';

import type { ViewerState } from '@traitors/shared';

/** The rules, phrased from the game's own settings where they differ by game. */
export function RulesText({ s }: { s: ViewerState }) {
  return (
    <div className="flex flex-col gap-3 text-[15px] leading-relaxed">
      <p>
        <b className="text-gold">Roles.</b> There are traitors among you, and nobody will tell you how many. Everyone else is Faithful. Traitors know each other. The Faithful know
        nothing.
      </p>
      <p>
        <b className="text-gold">Missions.</b> Before each mission there’s a briefing with the rules and your team; everyone taps “I’m ready”. Teams compete, and the best team that
        succeeds wins (a tie on points goes to the team that finished first). One of the winners’ living members, chosen at random, gets a secret 🛡️ shield: if the traitors
        pick them that night, they survive. Nobody else is told who has it, and the morning just says nobody died. You can’t see what teammates pick, so talk in team
        chat, and remember a traitor on your team may steer you wrong.
      </p>
      {s.game.captains ? (
        <p>
          <b className="text-gold">The trial.</b> Before each mission the host runs a challenge in the room and names the winner on their phone. The winner becomes{' '}
          <b>captain</b>: only they are told what the mission is, and they pick their own team (any places they don’t fill in 3 minutes are filled at random). Everyone else is
          split into the other teams at random.
        </p>
      ) : null}
      <p>
        <b className="text-gold">The murder shortlist.</b> Once a game (after the 3rd mission, or the last mission before the final night in a shorter game), the winning team gets no
        shield. Instead they agree three names in their team chat. That night, after the round table, the traitors must murder one of those three, and shields don’t count. If no
        team reaches the target, the highest-scoring team chooses.
      </p>
      <p>
        <b className="text-gold">The round table.</b> First you take your seats and talk: there is always time to discuss before voting opens
        {s.game.paced ? ' (it opens once everyone taps “I’m ready to begin voting”)' : ''}. Then everyone alive votes in secret to banish one player. Once you lock in your vote it can’t
        change. {s.game.paced ? 'When everyone has locked in, the' : 'The'} votes are read out one by one. A tie means a revote between the tied players only; a second tie is settled
        at random. The banished player says their last words, then reveals who they really are (except in the endgame).
      </p>
      <p>
        <b className="text-gold">Night.</b> The traitors choose someone to murder. They must all agree, or nobody dies. A murdered player’s role stays secret. The public chat is
        closed at night.{s.game.paced ? ' The night lasts a fixed time; then everyone taps “I’m ready for the next day”.' : ''} In the morning everyone arrives for breakfast one by one, and
        the news follows.
        {s.game.dinnerNight ? (
          <>
            {' '}
            <b>Night {s.game.dinnerNight} runs through dinner:</b> there’s no clock, the traitors can act at any point during the meal, and the host resumes the game when dinner is
            over.
            {s.game.returns ? (
              <>
                {' '}
                <b>Before dinner, there may be a knock at the door:</b> if too few are left for a proper endgame, players who were banished or murdered come back (at most
                two, Faithful ghosts first). They return alive, with their roles dealt again in secret: each may come back a traitor, and a new traitor joins that night’s
                decision.
              </>
            ) : null}
          </>
        ) : null}
      </p>
      <p>
        <b className="text-gold">Recruitment.</b> If a banishment leaves only one traitor before the endgame, that night the last traitor must recruit instead of murdering. The
        Faithful they choose (or the game chooses, if they don’t) gets an ultimatum straight away: join the traitors, or be murdered that night. The night doesn’t end until they
        answer. Nobody else is told who was asked; the traitors find out in the morning whether it worked. While two or more traitors remain, and once the endgame has begun,
        there is no recruitment.
      </p>
      <p>
        <b className="text-gold">The endgame.</b> After the final round table, everyone still in chooses “End the game” or “Banish again”. Choices are hidden until the vote closes.{' '}
        {s.game.theatre
          ? 'Then, one at a time, each of you tells the room what you chose and taps “Reveal my choice” to light your flame on the table: green for “End the game”, red for “Banish again”.'
          : 'Then every choice is shown by name: a green flame for “End the game”, a red flame for “Banish again”.'} The game ends only if every one of
        you chooses to end it; then every secret role is turned over, one at a time. If any traitor is still in, the traitors win; if none are left, the Faithful win. If anyone chooses to banish again,
        you go back to the round table and then decide again. In the endgame the banished don’t reveal their roles, and the game never ends by itself, even when the last traitor
        has gone. When only two remain, the game ends automatically.
      </p>
      <p>
        <b className="text-gold">Ghosts.</b> Banished and murdered players keep playing missions and talk in the graveyard, but cannot vote. Ghosts promise not to reveal anything to
        the living.
      </p>
      <p>
        <b className="text-gold">Secret missions.</b> Everyone gets one when the first mission starts, and some of you get a second later; nobody gets more than two. The
        game checks them itself, at the mission or the next round table (for example “vote for Sam” or “make sure nobody votes for Alex”). Succeed and you get a true clue
        about a traitor, such as how one of them voted. Traitors get them too, so having one proves nothing.
      </p>
      <p>
        <b className="text-gold">Diary.</b> Your private notes and hunches stay on this phone. Traitors plan in the same tab. Tap the game name three times to hide the screen behind
        a notes page; tap “Notes” three times to come back.
      </p>
      <p className="text-sm text-muted">Tip: hold your role card to see it; it hides when you let go. Keep your screen to yourself.</p>
    </div>
  );
}
