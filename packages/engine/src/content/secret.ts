/**
 * Secret mission cards (section 12.2). Every player gets one at the same
 * moment, in the same format. Traitors' cards are real sabotage; everyone
 * else's are harmless decoys written in the same voice, so a glimpse of a
 * card over a shoulder proves nothing. `{name}` is replaced with a player.
 */

export const DECOY_CARDS: string[] = [
  'Within 5 minutes, ask {name} what they had for breakfast.',
  'Within 5 minutes, use the word “candlelight” in conversation.',
  'Within 5 minutes, get {name} to laugh.',
  'Within 5 minutes, compliment {name} on something they are wearing.',
  'Within 5 minutes, ask someone what their favourite film is.',
  'Within 5 minutes, say “I had a feeling about that” after someone speaks.',
  'Within 5 minutes, get {name} to tell you about their last holiday.',
  'Within 5 minutes, sit or stand next to {name}.',
  'Within 5 minutes, use the word “bananas” without anyone noticing.',
  'Within 5 minutes, ask {name} who they trust most, then nod slowly.',
  'Within 5 minutes, make eye contact with {name} three times.',
  'Within 5 minutes, get someone to say the word “castle”.',
  'Within 5 minutes, agree with the next thing {name} says, warmly.',
  'Within 5 minutes, ask a question that starts with “Hypothetically…”.',
  'Within 5 minutes, hum a few notes of any song until someone notices.',
  'Within 5 minutes, find out {name}’s middle name.',
  'Within 5 minutes, raise your glass to {name} for no reason.',
  'Within 5 minutes, get two people talking about food.',
  'Within 5 minutes, say “interesting…” after someone else’s theory.',
  'Within 5 minutes, ask {name} what they would do with the prize pot.',
  'Within 5 minutes, touch your ear twice while {name} is speaking.',
  'Within 5 minutes, start a sentence with “Between you and me…”.',
  'Within 5 minutes, get {name} to say your name.',
  'Within 5 minutes, mention the weather to three different people.',
];

export const TRAITOR_CARDS: string[] = [
  'Within 5 minutes, plant a small doubt about {name} without accusing them.',
  'Within 5 minutes, get two people to agree that {name} has been quiet.',
  'Within 5 minutes, steer a conversation away from the last mission.',
  'Within 5 minutes, ask {name} who they suspect, then repeat it to someone else.',
  'Within 5 minutes, praise a faithful-looking move by {name} a bit too much.',
  'Within 5 minutes, start a friendly rumour that {name} knows more than they say.',
  'Within 5 minutes, get someone to say {name}’s name in a suspicious tone.',
  'Within 5 minutes, agree loudly with whoever is accusing {name}.',
  'Within 5 minutes, ask {name} where they were during the last night.',
  'Within 5 minutes, suggest “we should watch {name} at the round table”.',
  'Within 5 minutes, defend someone nobody is accusing, to look generous.',
  'Within 5 minutes, find out who {name} plans to vote for.',
  'Within 5 minutes, get {name} to doubt their closest ally.',
  'Within 5 minutes, sit next to {name} and act like their closest ally.',
];
