import type { Team } from '../state';

export const teamOf = (teams: Team[], playerId: string): Team | null => teams.find((t) => t.memberIds.includes(playerId)) ?? null;

/** How many answers a team needs before a round can lock on the grace timer. */
export const majority = (n: number): number => Math.max(1, Math.ceil(n / 2));

/**
 * Grace after a majority has answered before the round locks without the
 * stragglers: short when everyone is in one room, long for multi-day play.
 */
export const graceMs = (oneDay: boolean): number => (oneDay ? 30_000 : 10 * 60_000);

/**
 * Shared gate for team rounds: a round resolves when every member has
 * answered, or when a majority has answered and the grace period has passed.
 */
export function roundReady(answered: number, size: number, majorityAt: string | null, grace: number, now: Date): boolean {
  if (answered >= size) return true;
  if (answered < majority(size) || !majorityAt) return false;
  return now.getTime() >= new Date(majorityAt).getTime() + grace;
}

/** One-evening games: each question (or round) is open this long, unless everyone answers sooner. */
export const QUESTION_MS = 4 * 60_000;

interface RoundClock {
  memberIds: string[];
  majorityAt: string | null;
  openedAt?: string | null;
}
interface ClockRule {
  grace: number;
  /** Set in one-evening games: a fixed clock per question from when it opens. Absent = the majority-and-grace rule. */
  questionMs?: number;
}

/** Whether a team's current round should lock now. */
export function roundDue(answered: number, t: RoundClock, rule: ClockRule, now: Date): boolean {
  if (answered >= t.memberIds.length) return true;
  if (rule.questionMs && t.openedAt) return now.getTime() >= new Date(t.openedAt).getTime() + rule.questionMs;
  return roundReady(answered, t.memberIds.length, t.majorityAt, rule.grace, now);
}

/** When the team's current round will lock if not everyone answers. */
export function roundLocksAt(t: RoundClock, rule: ClockRule): string | null {
  if (rule.questionMs && t.openedAt) return new Date(new Date(t.openedAt).getTime() + rule.questionMs).toISOString();
  return locksAt(t.majorityAt, rule.grace);
}

export function locksAt(majorityAt: string | null, grace: number): string | null {
  return majorityAt ? new Date(new Date(majorityAt).getTime() + grace).toISOString() : null;
}

export function earliest(times: Array<string | null>): string | null {
  const ms = times.filter((t): t is string => !!t).map((t) => new Date(t).getTime());
  return ms.length ? new Date(Math.min(...ms)).toISOString() : null;
}

/** Score as a share of the most a team could have scored (0–100), so teams of different sizes compare fairly. */
export const percent = (got: number, possible: number): number => (possible > 0 ? Math.round((100 * got) / possible) : 0);

/**
 * Leak-test helper: shuffle the values belonging to everyone except the viewer among
 * themselves. Totals stay the same, so anything derived from them (team scores) is unchanged.
 */
export function permuteOthers<V>(map: Record<string, V>, viewerId: string | null, rng: { int(n: number): number }): Record<string, V> {
  const others = Object.keys(map).filter((id) => id !== viewerId);
  const vals = others.map((id) => map[id]!);
  for (let i = vals.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [vals[i], vals[j]] = [vals[j]!, vals[i]!];
  }
  const out: Record<string, V> = { ...map };
  others.forEach((id, i) => (out[id] = vals[i]!));
  return out;
}

/** Pick `n` items, preferring ones not used earlier in the game. */
export function freshPick<T extends { id: string }>(pool: T[], n: number, used: string[], shuffled: (xs: T[]) => T[]): T[] {
  const seen = new Set(used);
  const fresh = shuffled(pool.filter((x) => !seen.has(x.id)));
  if (fresh.length >= n) return fresh.slice(0, n);
  const stale = shuffled(pool.filter((x) => seen.has(x.id)));
  return [...fresh, ...stale].slice(0, n);
}
