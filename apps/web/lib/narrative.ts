import type { RoundtableView, ViewerState } from '@traitors/shared';

/**
 * Shared narration for the phones and the table screen: the round table speeches (original
 * text, spoken-style), short mission rules, and plain "what's happening" lines.
 */

export const OPENERS: Array<{ title: string; lines: string[] }> = [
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
    'After tonight’s banishment, the endgame begins. Those who remain will choose whether to end the game or banish again, and every choice will be revealed by name. If even one traitor is still among you when you end it, the traitors take everything.',
    'There is nowhere left to hide, and no more time to be polite. Whoever you think it is, say it now.',
  ],
};

const CONTINUED = {
  title: 'You chose to banish again',
  lines: [
    'Not everyone was ready to end the game. Someone at this table still doesn’t trust the person beside them.',
    'So you banish again. Is the doubter a Faithful who has spotted something, or a traitor trying to thin the herd before the end?',
  ],
};

export function traitorPhrase(n: number | null) {
  if (!n) return 'the traitors';
  return n === 1 ? 'one traitor' : `${['', 'one', 'two', 'three', 'four', 'five', 'six'][n] ?? n} traitors`;
}

/** The speech for a round table, with the running tally after the first one. */
export function roundtableSpeech(s: ViewerState, rt: RoundtableView): { title: string; lines: string[]; tally: string | null } {
  const speech = rt.continued > 0 && rt.endgameNext ? CONTINUED : rt.isFinal || rt.endgameNext ? FINAL : (OPENERS[rt.ordinal - 1] ?? LATER);
  const start = s.game.traitorCount ?? null;
  const caught = s.players.filter((p) => p.publicStatus === 'banished' && p.revealedRole === 'traitor').length;
  const banishedFaithful = s.players.filter((p) => p.publicStatus === 'banished' && p.revealedRole === 'faithful').length;
  const murdered = s.players.filter((p) => p.publicStatus === 'murdered').length;
  const alive = s.players.filter((p) => p.publicStatus === 'alive').length;
  const tally =
    rt.ordinal > 1
      ? `${alive} of you remain. ${murdered ? `${murdered} murdered. ` : ''}${caught ? `${caught} traitor${caught === 1 ? '' : 's'} caught. ` : 'Not one traitor caught. '}${banishedFaithful ? `${banishedFaithful} Faithful wrongly banished.` : ''}`.trim()
      : null;
  return { title: speech.title, lines: speech.lines.map((l) => l.replace('{traitors}', traitorPhrase(start))), tally };
}

/** Three-line rules for each mission, for the table screen's quick view. */
export const MISSION_QUICK: Record<string, string[]> = {
  quiz_relay: ['Everyone answers every question on their own phone.', 'Every right answer scores for your team.', 'Confer in team chat: you can’t see each other’s picks.'],
  atlas_relay: ['A geography quiz. Everyone answers every question.', 'Every right answer scores for your team.', 'Confer in team chat: you can’t see each other’s picks.'],
  history_relay: ['A history quiz. Everyone answers every question.', 'Every right answer scores for your team.', 'Confer in team chat: you can’t see each other’s picks.'],
  timeline: ['Put five events in the order they happened.', 'Each event you place correctly scores for your team.', 'Agree the order in team chat, then lock it in.'],
  year_guess: ['Guess the year each event happened.', 'The closer you are, the more you score for your team.', 'Talk it through in team chat before you lock in.'],
  vault: ['Each of you holds one clue to your team’s 4-digit code.', 'Share clues in team chat and crack the code.', 'Careful: a traitor’s clue may be false.'],
  rare_finds: ['Name things that fit the prompt.', 'Rarer answers score more; each counts once per team.', 'Split the work in team chat.'],
  challenge: ['A physical challenge, here in the room.', 'The host starts the countdown and judges each team.', 'Win or lose together.'],
};

export function prizeLine(prize: 'shield' | 'shortlist' | 'none'): string {
  return prize === 'shortlist'
    ? 'The winners name three players for the murder shortlist. Tonight, after the round table, the traitors must murder one of them, and shields won’t help.'
    : prize === 'shield'
      ? 'One living member of the winning team secretly receives a shield against the next murder.'
      : 'This one is for pride. No shield is at stake.';
}
