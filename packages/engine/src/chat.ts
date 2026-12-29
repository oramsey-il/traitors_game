import type { ChannelView } from '@traitors/shared';
import { type GameState, currentStep, isAlive, isGhost, player, roleOf } from './state';

/**
 * Channel permissions (section 10.2). Returns the channels a player may see,
 * with write access. Channels a player may not see are simply absent.
 */
export function channelsFor(s: GameState, playerId: string): ChannelView[] {
  const p = player(s, playerId);
  if (!p || p.status === 'pending' || p.status === 'removed') return [];
  const finished = s.status === 'finished';
  const stepKind = currentStep(s)?.kind;
  const locked = !finished && s.status !== 'lobby' && stepKind !== undefined && s.config.chat.lockPublicDuring.includes(stepKind);
  const out: ChannelView[] = [];

  const alive = isAlive(p);
  const ghost = isGhost(p);
  const traitor = roleOf(s, p.id) === 'traitor';
  const lobbyMember = s.status === 'lobby' && p.status === 'approved';

  // After the finale everyone may talk in public again.
  out.push({ id: 'public', kind: 'public', name: 'Round table', canWrite: finished || ((alive || lobbyMember) && !locked), locked });
  if (finished || (traitor && (alive || ghost))) {
    out.push({ id: 'traitors', kind: 'traitors', name: 'Traitors', canWrite: !finished && traitor && alive, locked: false });
  }
  if (finished || ghost) {
    out.push({ id: 'graveyard', kind: 'graveyard', name: 'Graveyard', canWrite: !finished && ghost, locked: false });
  }
  const mg = s.minigame;
  if (mg && !finished && mg.stepIdx === s.stepIndex) {
    const team = mg.teams.find((t) => t.memberIds.includes(p.id));
    if (team) out.push({ id: `team:${team.id}`, kind: 'team', name: `Team ${team.name}`, canWrite: true, locked: false });
  }
  // The team choosing the murder shortlist keeps its chat until the names are settled.
  const sl = s.shortlist;
  if (sl && !finished && sl.status === 'choosing' && sl.memberIds.includes(p.id) && !out.some((c) => c.id === `team:${sl.teamId}`))
    out.push({ id: `team:${sl.teamId}`, kind: 'team', name: `Team ${sl.teamName} (shortlist)`, canWrite: p.status === 'alive', locked: false });
  return out;
}

/** Player ids who may read a channel right now (used as the chat event audience). */
export function channelReaders(s: GameState, channel: string): string[] | 'public' {
  if (channel === 'public') return 'public';
  return s.players.filter((p) => channelsFor(s, p.id).some((c) => c.id === channel)).map((p) => p.id);
}

export function canRead(s: GameState, playerId: string, channel: string): boolean {
  if (s.status === 'finished') return true;
  return channelsFor(s, playerId).some((c) => c.id === channel);
}

export function canWrite(s: GameState, playerId: string, channel: string): boolean {
  return channelsFor(s, playerId).some((c) => c.id === channel && c.canWrite);
}
