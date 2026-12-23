/**
 * In-person challenges (section 11.3.4). Run by the host in the room; phones
 * show the instructions, a shared countdown and each player's private note.
 * The host records which teams won.
 */

export interface Challenge {
  id: string;
  title: string;
  instructions: string;
  /** Countdown length the host can start from their phone. */
  seconds: number;
  /** What the host needs to have ready. */
  props: string;
}

export const CHALLENGES: Challenge[] = [
  {
    id: 'c01',
    title: 'Silent Line-up',
    instructions: 'Without speaking or writing, line up in order of birthday (January to December). The host checks the order when time is up.',
    seconds: 90,
    props: 'Nothing.',
  },
  {
    id: 'c02',
    title: 'Blind Builder',
    instructions: 'One teammate is blindfolded and builds a tower of six objects using only the others’ spoken directions. Nobody else may touch the objects.',
    seconds: 120,
    props: 'A blindfold and six stackable objects per team.',
  },
  {
    id: 'c03',
    title: 'Memory Chain',
    instructions: 'The host reads twelve words once. When the timer starts, your team writes down as many as it can, in order. The longest correct run wins.',
    seconds: 60,
    props: 'A list of twelve words, pen and paper per team.',
  },
  {
    id: 'c04',
    title: 'Count to Twenty',
    instructions: 'As a team, count from 1 to 20 out loud, one person per number, with no order agreed. If two people speak at once, start again from 1.',
    seconds: 120,
    props: 'Nothing.',
  },
  {
    id: 'c05',
    title: 'Hum That Tune',
    instructions: 'Teammates take turns humming a song for the others to guess. Every correct guess is a point. The team with the most points wins.',
    seconds: 120,
    props: 'Nothing.',
  },
  {
    id: 'c06',
    title: 'Story Relay',
    instructions: 'The host gives three random words. Tell a story one sentence each, in turn, that uses all three words. No pauses longer than five seconds.',
    seconds: 90,
    props: 'Three random words.',
  },
  {
    id: 'c07',
    title: 'Human Knot',
    instructions: 'Stand in a circle, take two different hands across the circle, then untangle into one ring without letting go.',
    seconds: 150,
    props: 'Space to move.',
  },
  {
    id: 'c08',
    title: 'Coin Drop',
    instructions: 'Pass a coin along the team using only the backs of your hands. Each drop sends it back to the start. Get it to the end as many times as you can.',
    seconds: 90,
    props: 'A coin per team.',
  },
  {
    id: 'c09',
    title: 'Category Ladder',
    instructions: 'The host names a category. Teammates take turns naming something in it, each starting with the next letter of the alphabet. Furthest letter wins.',
    seconds: 90,
    props: 'A category, e.g. animals or foods.',
  },
  {
    id: 'c10',
    title: 'Mirror Mirror',
    instructions: 'Pairs face each other; one leads slow movements, the other mirrors. The host watches and eliminates pairs who slip. Last team with a pair standing wins.',
    seconds: 120,
    props: 'Space to move.',
  },
];

/** Private notes: same voice for everyone; traitors' notes are quiet sabotage. */
export const CHALLENGE_NOTES_FAITHFUL: string[] = [
  'Keep time for your team and call out when 10 seconds are left.',
  'Encourage the quietest person on your team.',
  'Watch for anyone who fumbles a little too neatly.',
  'Volunteer for the hardest job on your team.',
  'Stay calm and repeat the instructions if your team forgets them.',
  'Notice who hesitates at the key moment.',
];

export const CHALLENGE_NOTES_TRAITOR: string[] = [
  'Fumble once, subtly. Make it look like nerves.',
  'Give one confidently wrong instruction, then apologise.',
  'Slow your team down by asking to hear the rules again.',
  'Volunteer for the key job, then do it just badly enough.',
  'Start an argument about tactics halfway through.',
  'Blame someone else, gently, for the first mistake.',
];
