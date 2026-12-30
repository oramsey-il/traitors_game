import { type Rng, shuffle } from '../rng';
import type { Team } from '../state';

const TEAM_NAMES = ['Ravens', 'Wolves', 'Stags', 'Owls', 'Foxes', 'Adders', 'Hawks', 'Boars'];

/** Number of teams so sizes fall between `min` and `target + 1`. */
export function teamCount(n: number, target: number, min: number): number {
  if (n <= 0) return 0;
  let k = Math.max(1, Math.ceil(n / (target + 1)));
  while (k > 1 && Math.floor(n / k) < min) k--;
  return k;
}

/**
 * Split participants into near-equal teams. `saboteurs` (players with active
 * traitor powers) are spread across teams, kept together, or left random.
 */
export function partition(
  participantIds: string[],
  saboteurIds: string[],
  opts: { target: number; min: number; placement: 'spread' | 'random' | 'together'; teams?: number },
  rng: Rng,
  idFor: (i: number) => string,
): Team[] {
  const k = opts.teams ?? teamCount(participantIds.length, opts.target, opts.min);
  const names = shuffle(TEAM_NAMES, rng);
  const teams: Team[] = Array.from({ length: k }, (_, i) => ({ id: idFor(i), name: names[i % names.length]!, memberIds: [] }));
  if (k === 0) return teams;
  const sizes = Array.from({ length: k }, (_, i) => Math.floor(participantIds.length / k) + (i < participantIds.length % k ? 1 : 0));
  const sabSet = new Set(saboteurIds.filter((id) => participantIds.includes(id)));
  const sabs = shuffle([...sabSet], rng);
  const others = shuffle(
    participantIds.filter((id) => !sabSet.has(id)),
    rng,
  );
  const order = shuffle(
    teams.map((_, i) => i),
    rng,
  );
  const place = (id: string, preferred: number[]) => {
    for (const ti of preferred) {
      if (teams[ti]!.memberIds.length < sizes[ti]!) {
        teams[ti]!.memberIds.push(id);
        return;
      }
    }
  };
  if (opts.placement === 'spread') {
    sabs.forEach((id, i) => place(id, [...order.slice(i % k), ...order.slice(0, i % k)]));
  } else if (opts.placement === 'together') {
    sabs.forEach((id) => place(id, order));
  } else {
    others.push(...sabs);
  }
  for (const id of shuffle(others, rng)) place(id, order);
  return teams;
}

/**
 * Captain games: the captain's chosen team is kept as it is, and everyone else is split into the
 * remaining teams (as many teams in all as an ordinary draw would make).
 */
export function partitionWithCaptain(
  participantIds: string[],
  saboteurIds: string[],
  captainTeam: string[],
  opts: { target: number; min: number; placement: 'spread' | 'random' | 'together' },
  rng: Rng,
  idFor: (i: number) => string,
): Team[] {
  const k = teamCount(participantIds.length, opts.target, opts.min);
  const chosen = captainTeam.filter((id) => participantIds.includes(id));
  const rest = participantIds.filter((id) => !chosen.includes(id));
  const captain: Team = { id: idFor(0), name: '', memberIds: chosen };
  const others = rest.length > 0 ? partition(rest, saboteurIds, { ...opts, teams: Math.max(1, k - 1) }, rng, idFor) : [];
  const used = new Set(others.map((t) => t.name));
  captain.name = shuffle(TEAM_NAMES, rng).find((n) => !used.has(n)) ?? 'Captains';
  return [captain, ...others];
}
