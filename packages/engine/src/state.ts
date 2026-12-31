import type { Avatar, GameStatus, PlayerStatus, Role } from '@traitors/shared';
import type { GameConfigT } from './config';
import type { PlanStep } from './plan';

export interface PlayerState {
  id: string;
  name: string;
  avatar: Avatar;
  isHost: boolean;
  isBot: boolean;
  status: PlayerStatus;
  inactive: boolean;
  eliminatedAtStep: number | null;
  eliminatedBy: 'vote' | 'murder' | 'removed' | null;
  /** Role at the moment of elimination (secret unless the config reveals it). */
  eliminatedRole: Role | null;
  /** Banished players reveal their own role (false until they do). Undefined in older games = shown at once. */
  roleRevealed?: boolean;
  joinedAt: string;
}

export interface RoleSecret {
  role: Role;
  originalRole: Role;
  recruitedAtStep: number | null;
  /** Came back through the knock at the door at this step, with a role dealt again. */
  returnedAtStep?: number | null;
}

export interface StepState extends PlanStep {
  idx: number;
  status: 'pending' | 'active' | 'done' | 'skipped';
  startedAt: string | null;
  endedAt: string | null;
}

export interface VoteRound {
  round: number;
  allowedTargets: string[] | null;
  votes: Record<string, string | null>;
  status: 'open' | 'closed';
  /** Shuffled reveal order (secret until shown). */
  revealOrder: Array<{ voterId: string; targetId: string | null }> | null;
  revealShown: number;
  tally: Record<string, number> | null;
  tied: string[] | null;
}

export interface RoundtableState {
  stepIdx: number;
  /** 'briefing': the launch page; everyone reads the scene and taps Ready before the talking starts. */
  phase: 'briefing' | 'debate' | 'voting' | 'awaiting_reveal' | 'revealing' | 'farewell' | 'done';
  /** 'farewell': the banished player's last words. Their role is revealed when they tap, at this time, or by the host. */
  revealRoleAt?: string | null;
  /** Scheduled games only: when the briefing gives way to the round table by itself. */
  briefingEndsAt?: string | null;
  votingOpensAt: string | null;
  rounds: VoteRound[];
  revealNextAt: string | null;
  outcome: { banishedId: string | null; method: 'plurality' | 'random' | 'none'; role: Role | null; secret?: boolean } | null;
}

export interface NightState {
  stepIdx: number;
  recruitEnabled: boolean;
  /** The last traitor must recruit tonight instead of murdering (secret). */
  recruitOnly?: boolean;
  /**
   * Player-paced games: the night's clock ran out, so the picks are locked; waiting for everyone to be
   * ready. The murder itself happens when the day begins, so nothing gives it away before breakfast.
   */
  ended?: boolean;
  /** The dinner night: no clock; it ends when the host resumes the game. */
  dinner?: boolean;
  picks: { murder: Record<string, string | null>; recruit: Record<string, string | null> };
}

export interface RecruitOffer {
  id: string;
  targetId: string;
  nightStepIdx: number;
  status: 'pending' | 'accepted' | 'declined' | 'expired' | 'void';
  createdAt: string;
  expiresAt: string | null; // set when the morning opens
  respondedAt: string | null;
  /** Join or be murdered: declining (or letting it expire) murders the target. */
  ultimatum?: boolean;
}

export interface MorningState {
  stepIdx: number | null;
  nightStepIdx: number;
  victimId: string | null;
  recruitTargetId: string | null;
  /** Staged mornings: players arrive one by one, then the news is announced at this time. */
  announceAt?: string | null;
  /** False until the news is public. Undefined in older games = announced at once. */
  announced?: boolean;
  /** The order the living arrive in (public, shuffled). */
  arrivalOrder?: string[];
  /** The last traitor's ultimatum that night, for the traitors' morning card. */
  recruitResult?: { targetId: string; joined: boolean } | null;
}

export interface EndgameState {
  stepIdx: number;
  votes: Record<string, 'END' | 'CONTINUE'>;
  result: { end: number; cont: number; decision: 'end' | 'continue' } | null;
  /** Theatre: an explanation first, then the vote, then the choices turned over one by one. Undefined in older games = voting. */
  phase?: 'intro' | 'voting' | 'revealing';
  /** Timed games: when the explanation gives way to the vote. */
  votingOpensAt?: string | null;
  /** Older games: the choices in a shuffled order, with no names, turned over one at a time. */
  revealOrder?: Array<'END' | 'CONTINUE'>;
  /** The voters in a shuffled order: each one's name and choice is turned over in turn (secret until shown). */
  revealVoterIds?: string[];
  revealShown?: number;
  revealNextAt?: string | null;
}

export interface ShortlistState {
  missionStepIdx: number;
  teamId: string;
  teamName: string;
  /** Living members of the winning team when the mission ended: they choose. */
  memberIds: string[];
  picks: Record<string, string[]>;
  status: 'choosing' | 'set' | 'used';
  names: string[] | null;
  /** How the names were settled: everyone agreed, or the most-picked names at nightfall. */
  method: 'agreed' | 'fallback' | null;
  nightStepIdx: number | null;
}

export interface Team {
  id: string;
  name: string;
  memberIds: string[];
}

export interface MiniGameRun {
  stepIdx: number;
  module: string;
  state: unknown;
  teams: Team[];
  status: 'active' | 'done';
  /**
   * 'trial': the host is running the in-person trial (no teams yet). 'captain': its winner, who alone
   * knows the mission, is picking a team. 'briefing': teams are drawn and shown, the module has not
   * been set up yet (state is null). Missing = live (older games).
   */
  phase?: 'trial' | 'captain' | 'briefing' | 'live';
  /** Captain games: the trial's winner (public), how many players their team holds (them included), and their deadline. */
  captainId?: string | null;
  captainTeamSize?: number;
  captainEndsAt?: string | null;
  /** Scheduled games only: when the briefing ends by itself. */
  briefingEndsAt?: string | null;
  result: {
    teams: Array<{ teamId: string; success: boolean; score: number; finishedAt?: string | null }>;
    winnerTeamId: string | null;
    /** Set when several teams tied on score: decided by finish time, or at random if that tied too. */
    tiebreak?: { tiedIds: string[]; by: 'time' | 'random' } | null;
  } | null;
}

export type SecretTaskKind = 'team_win' | 'vote_for' | 'rally' | 'shun' | 'match' | 'few_votes';

/**
 * A secret mission (section 12.2, reworked): private to its holder, checked
 * by the game when the mission it names (or the next round table) closes.
 */
export interface SecretTask {
  id: string;
  playerId: string;
  kind: SecretTaskKind;
  /** The player the task names, if any. */
  targetId: string | null;
  /** Checked when the next step of this kind closes. */
  checkAt: 'MINIGAME' | 'ROUNDTABLE';
  text: string;
  dealtAtStep: number;
  status: 'active' | 'succeeded' | 'failed';
  /** The clue (faithful) or shield intel (traitor) earned on success. */
  reward: string | null;
  resolvedAt: string | null;
}

/** A mission shield: protects its holder from murder until the next night is over. */
export interface Shield {
  playerId: string;
  grantedAtStep: number;
}

export interface Outcome {
  winner: 'faithful' | 'traitors';
  reason: string;
  winners: string[];
}

export interface GameState {
  version: 1;
  id: string;
  code: string;
  name: string;
  status: GameStatus;
  config: GameConfigT;
  createdAt: string;
  startedAt: string | null;
  startDate: string | null;
  finishedAt: string | null;
  players: PlayerState[];
  roles: Record<string, RoleSecret>;
  traitorCount: number | null;
  commitment: { hash: string; salt: string; canonical: string } | null;
  steps: StepState[];
  stepIndex: number;
  stepOpenedAt: string | null;
  stepClosesAt: string | null;
  pausedAt: string | null;
  /** Why the game is paused: by the host, or automatically after a server outage. */
  pauseReason?: 'host' | 'outage' | null;
  /** The follow-on game the host created after this one finished. */
  rematch?: { code: string } | null;
  acks: Record<string, string[]>;
  roundtable: RoundtableState | null;
  night: NightState | null;
  morning: MorningState | null;
  endgame: EndgameState | null;
  minigame: MiniGameRun | null;
  offers: RecruitOffer[];
  extraLoops: number;
  gamesOnly: boolean;
  /** Host clock acceleration: deadlines run this many times faster (1 = real time). */
  speed?: number;
  /** Mission content (question and prompt ids) already used in this game. */
  usedContent?: string[];
  /** Games created with launch pages (briefings) before each mission and round table. */
  briefings?: boolean;
  /** Games created with captain trials before each mission (fixed at start). */
  captains?: boolean;
  /** The murder shortlist: the winning team of one mission names three players; that night only they can be murdered. */
  shortlist?: ShortlistState | null;
  /** Secret missions, private to their holders. */
  secretTasks?: SecretTask[];
  /** Which mission deal (0 = first mission) each player's secret missions are handed out at. */
  secretPlan?: Record<string, number[]>;
  /** How many missions have started so far (the deal counter for secretPlan). */
  missionDeals?: number;
  /** Active shields, cleared when a night is resolved. Private to their holders. */
  shields?: Shield[];
  /** The traitors' unanimous target was shielded last night (traitors only). */
  lastBlocked?: { nightStepIdx: number; targetId: string } | null;
  /** Games created with the staged flow: discussion before voting, farewell reveals, staged mornings. */
  theatre?: boolean;
  /** A banishment left one traitor before the endgame: that night they must recruit (secret). */
  forcedRecruit?: { nightStepIdx: number } | null;
  /** The knock at the door (public): who came back, and at which step. Their new roles are secret. */
  returned?: { stepIdx: number; ids: string[] } | null;
  /** Latest synchronised buzz card (public). */
  lastBuzz?: { id: string; at: string; card: string | null } | null;
  idCounter: number;
  outcome: Outcome | null;
}

// --------------------------------------------------------------------------
// Read helpers (pure)
// --------------------------------------------------------------------------

export const isAlive = (p: PlayerState) => p.status === 'alive';
export const isGhost = (p: PlayerState) => p.status === 'banished' || p.status === 'murdered';
export const inGame = (p: PlayerState) => isAlive(p) || isGhost(p);

export function player(state: GameState, id: string): PlayerState | undefined {
  return state.players.find((p) => p.id === id);
}

export function roleOf(state: GameState, id: string): RoleSecret['role'] | null {
  return state.roles[id]?.role ?? null;
}

export function alivePlayers(state: GameState): PlayerState[] {
  return state.players.filter(isAlive);
}

export function aliveTraitorIds(state: GameState): string[] {
  return alivePlayers(state)
    .filter((p) => roleOf(state, p.id) === 'traitor')
    .map((p) => p.id);
}

export function aliveFaithfulIds(state: GameState): string[] {
  return alivePlayers(state)
    .filter((p) => roleOf(state, p.id) === 'faithful')
    .map((p) => p.id);
}

/** Traitors who may read the lair: alive traitors and banished traitors. */
export function lairReaderIds(state: GameState): string[] {
  return state.players.filter((p) => inGame(p) && roleOf(state, p.id) === 'traitor').map((p) => p.id);
}

export function ghostIds(state: GameState): string[] {
  return state.players.filter(isGhost).map((p) => p.id);
}

/** Alive, active players: eligible voters (inactive players are treated as abstaining). */
export function eligibleVoterIds(state: GameState): string[] {
  return alivePlayers(state)
    .filter((p) => !p.inactive)
    .map((p) => p.id);
}

export function currentStep(state: GameState): StepState | null {
  return state.steps[state.stepIndex] ?? null;
}

export function nextId(state: GameState, prefix: string): string {
  state.idCounter += 1;
  return `${prefix}${state.idCounter.toString(36)}`;
}
