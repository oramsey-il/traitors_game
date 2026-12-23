'use client';

import type { ViewerState } from '@traitors/shared';

/** The rules, phrased from the game's own settings where they differ by game. */
export function RulesText({ s }: { s: ViewerState }) {
  const t = s.game.traitorCount;
  return (
    <div className="flex flex-col gap-3 text-[15px] leading-relaxed">
      <p>
        <b className="text-gold">Roles.</b> {t ? `${t} of you ${t === 1 ? 'is a traitor' : 'are traitors'}` : 'A few of you are traitors'}; everyone else is Faithful. Traitors know each
        other. The Faithful know nothing.
      </p>
      <p>
        <b className="text-gold">Missions.</b> Teams play missions to build the pot. A traitor on your team may quietly sabotage it, and their clues may lie.
      </p>
      <p>
        <b className="text-gold">The round table.</b> Everyone alive votes in secret to banish one player. You can change your vote until it closes. Votes are read out one by one.
        A tie means a revote between the tied players only; a second tie is settled at random. A banished player’s role is revealed.
      </p>
      <p>
        <b className="text-gold">Night.</b> The traitors choose someone to murder. They must all agree, or nobody dies. A murdered player’s role stays secret. The public chat is
        closed at night.
      </p>
      <p>
        <b className="text-gold">Recruitment.</b> Near the end, the traitors may offer one Faithful a place among them. Accept and you become a traitor. Nobody else is told.
      </p>
      <p>
        <b className="text-gold">The endgame.</b> On the last day the living vote to end the game or banish again. It ends only if everyone votes to end. If any traitor is still alive
        when it ends, the traitors take the pot. If none are left, the surviving Faithful share it.
      </p>
      <p>
        <b className="text-gold">Ghosts.</b> Banished and murdered players keep playing missions and talk in the graveyard, but cannot vote. Ghosts promise not to reveal anything to
        the living.
      </p>
      <p>
        <b className="text-gold">Secret missions.</b> Sometimes every phone gets a secret mission card at once. Everyone gets one, so having one proves nothing. Most are harmless
        decoys; the traitors’ cards are real. Hold to read it, then do it quietly.
      </p>
      <p>
        <b className="text-gold">Diary.</b> Your private notes and hunches stay on this phone. Traitors plan in the same tab. Tap the game name three times to hide the screen behind
        a notes page; tap “Notes” three times to come back.
      </p>
      <p className="text-sm text-muted">Tip: hold your role card to see it; it hides when you let go. Keep your screen to yourself.</p>
    </div>
  );
}
