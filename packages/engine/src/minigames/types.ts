import type { EngineEvent, Role } from '@traitors/shared';
import type { Rng } from '../rng';
import type { Team } from '../state';

export interface ViewerInfo {
  playerId: string;
  role: Role;
  isGhost: boolean;
  /** True when this player's traitor powers are active in mini-games. */
  canSabotage: boolean;
}

export interface Participant extends ViewerInfo {
  name: string;
}

export interface SetupCtx {
  participants: Participant[];
  teams: Team[];
  rng: Rng;
  now: Date;
  oneDay: boolean;
}

export interface ActionCtx {
  now: Date;
  rng: Rng;
  teams: Team[];
}

export interface MiniGameResult {
  teams: Array<{ teamId: string; success: boolean; score: number }>;
  potDelta: number;
}

export type ModuleEvent = Omit<EngineEvent, 'audience'> & { audience: EngineEvent['audience'] };

export interface MiniGameModule<S = unknown> {
  id: string;
  name: string;
  description: string;
  tags: Array<'remote' | 'in_person'>;
  minPlayers: number;
  maxPlayers: number;
  durationMinutes: { multiDay: number; singleDay: number };
  teamSizeRange: [number, number];
  setup(ctx: SetupCtx): S;
  /** What THIS viewer may see. Must never contain another player's secrets. */
  playerView(state: S, viewer: ViewerInfo | null, teams: Team[]): unknown;
  handleAction(state: S, viewer: ViewerInfo, action: unknown, ctx: ActionCtx): { state: S; events: ModuleEvent[] } | { error: string };
  isDone(state: S): boolean;
  result(state: S): MiniGameResult;
  /** Pick a plausible random action (for bots and simulation tests). */
  botAction?(state: S, viewer: ViewerInfo, rng: Rng): unknown | null;
}
