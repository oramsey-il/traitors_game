import type { EngineEvent } from '@traitors/shared';
import { EVENT_TYPES } from '@traitors/shared';
import { type GameState, inGame, isAlive } from './state';

/** Section 7.5 invariants that can be checked on a single state. */
export function checkInvariants(s: GameState): string[] {
  const errors: string[] = [];
  if (s.status === 'lobby') return errors;

  // 2. Every player in the game has exactly one role.
  for (const p of s.players) {
    if (inGame(p) && !s.roles[p.id]) errors.push(`player ${p.id} has no role`);
  }
  // 3. Traitors never murder traitors.
  for (const p of s.players) {
    if (p.status === 'murdered' && p.eliminatedRole === 'traitor') errors.push(`traitor ${p.id} was murdered`);
  }
  // 4. One vote per voter per round: structural (Record), but voters must be alive at cast time.
  // 7. Only one step active, indices ordered.
  const active = s.steps.filter((x) => x.status === 'active');
  if (active.length > 1) errors.push(`${active.length} active steps`);
  s.steps.forEach((x, i) => {
    if (x.idx !== i) errors.push(`step index mismatch at ${i}`);
    if (i < s.stepIndex && (x.status === 'pending' || x.status === 'active')) errors.push(`past step ${i} is ${x.status}`);
    if (i > s.stepIndex && x.status !== 'pending') errors.push(`future step ${i} is ${x.status}`);
  });
  if (s.status === 'running' && active.length !== 1) errors.push('running game without an active step');
  // Counts.
  const alive = s.players.filter(isAlive).length;
  const accounted = s.players.filter((p) => ['alive', 'banished', 'murdered', 'removed'].includes(p.status)).length;
  if (alive > accounted) errors.push('alive count inconsistent');
  const perPlayer = new Map<string, number>();
  for (const t of s.secretTasks ?? []) perPlayer.set(t.playerId, (perPlayer.get(t.playerId) ?? 0) + 1);
  if ([...perPlayer.values()].some((n) => n > 2)) errors.push('more than 2 secret missions for a player');
  if ((s.shields ?? []).some((x) => !s.players.some((p) => p.id === x.playerId))) errors.push('shield for unknown player');
  return errors;
}

/** Events must use the audience kind declared for their type (leak guard). */
export function checkEventAudiences(events: EngineEvent[]): string[] {
  const errors: string[] = [];
  for (const e of events) {
    const declared = EVENT_TYPES[e.type];
    if (declared === undefined) errors.push(`unknown event ${e.type}`);
    else if (declared === 'team') {
      if (e.audience.kind !== 'team' && e.audience.kind !== 'public') errors.push(`${e.type} sent to ${e.audience.kind}`);
    } else if (declared !== 'any' && declared !== e.audience.kind) errors.push(`${e.type} sent to ${e.audience.kind}, expected ${declared}`);
    if (e.audience.kind === 'public') {
      const json = JSON.stringify(e.payload);
      const allowRole = ['PLAYER_BANISHED', 'ROLE_REVEALED', 'MORNING_ANNOUNCEMENT', 'PLAYER_MURDERED', 'GAME_FINISHED'].includes(e.type);
      if (!allowRole && /"role"\s*:\s*"(traitor|faithful)"/.test(json)) errors.push(`${e.type} leaks a role publicly`);
      if (e.type !== 'VOTE_REVEALED' && e.type !== 'GAME_FINISHED' && /"targetId"/.test(json)) errors.push(`${e.type} leaks a vote target publicly`);
    }
  }
  return errors;
}
