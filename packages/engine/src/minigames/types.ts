import type { EngineEvent, Role } from '@traitors/shared';
import type { Rng } from '../rng';
import type { Team } from '../state';

export interface ViewerInfo {
  playerId: string;
  role: Role;
  isGhost: boolean;
  /** True when this player's traitor powers are active in mini-games. */
  canSabotage: boolean;
  /** The host (public knowledge); used by host-judged in-person missions. */
  isHost?: boolean;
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
  /** Content ids (questions, prompts) already used earlier in this game. */
  usedContent: string[];
}

export interface ActionCtx {
  now: Date;
  rng: Rng;
  teams: Team[];
}

export interface TickCtx {
  now: Date;
  rng: Rng;
  teams: Team[];
}

export interface MiniGameResult {
  /** finishedAt: when the team completed the mission (null = did not finish); breaks ties on score. */
  teams: Array<{ teamId: string; success: boolean; score: number; finishedAt?: string | null }>;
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
  /** Time-based progress (e.g. a question locking after a grace period). Return null when nothing changed. */
  onTick?(state: S, ctx: TickCtx): { state: S; events: ModuleEvent[] } | null;
  /** The next instant at which onTick could change anything. */
  nextWake?(state: S): string | null;
  /** The longest the mission can take once live (one-evening question clocks), so the mission clock can make room. */
  maxMs?(state: S): number | null;
  /** Content ids this run used, so later missions avoid repeats. */
  contentIds?(state: S): string[];
  /** Pick a plausible random action (for bots and simulation tests). */
  botAction?(state: S, viewer: ViewerInfo, rng: Rng): unknown | null;
  /**
   * Test hook for the non-interference leak test: return a copy with every
   * secret that `viewerId` must not see randomised.
   */
  perturb?(state: S, viewerId: string | null, rng: Rng, teams: Team[]): S;
}
