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

export function locksAt(majorityAt: string | null, grace: number): string | null {
  return majorityAt ? new Date(new Date(majorityAt).getTime() + grace).toISOString() : null;
}

export function earliest(times: Array<string | null>): string | null {
  const ms = times.filter((t): t is string => !!t).map((t) => new Date(t).getTime());
  return ms.length ? new Date(Math.min(...ms)).toISOString() : null;
}

/** Pick `n` items, preferring ones not used earlier in the game. */
export function freshPick<T extends { id: string }>(pool: T[], n: number, used: string[], shuffled: (xs: T[]) => T[]): T[] {
  const seen = new Set(used);
  const fresh = shuffled(pool.filter((x) => !seen.has(x.id)));
  if (fresh.length >= n) return fresh.slice(0, n);
  const stale = shuffled(pool.filter((x) => seen.has(x.id)));
  return [...fresh, ...stale].slice(0, n);
}
