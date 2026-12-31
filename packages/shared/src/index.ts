import { z } from 'zod';

// ---------------------------------------------------------------------------
// Basic domain vocabulary shared by engine, server and UI.
// ---------------------------------------------------------------------------

export type Role = 'faithful' | 'traitor';
export type PlayerStatus = 'pending' | 'approved' | 'alive' | 'banished' | 'murdered' | 'removed';
export type GameStatus = 'lobby' | 'running' | 'paused' | 'finished';
export type StepKind =
  | 'INTRO'
  | 'RULES'
  | 'ROLE_REVEAL'
  | 'MORNING'
  | 'MINIGAME'
  | 'ROUNDTABLE'
  | 'NIGHT'
  | 'ENDGAME_DECISION'
  | 'FINALE';

export const AVATAR_EMOJIS = ['🦊', '🦉', '🐺', '🦌', '🐗', '🦅', '🐍', '🦇', '🐈‍⬛', '🐻', '🦁', '🐸', '🐙', '🦄', '🐝', '🦢'] as const;
export const AVATAR_COLOURS = ['#b91c1c', '#c2410c', '#a16207', '#4d7c0f', '#047857', '#0e7490', '#1d4ed8', '#6d28d9', '#a21caf', '#be185d', '#57534e', '#334155'] as const;

export const AvatarSchema = z.object({
  emoji: z.string().min(1).max(16),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});
export type Avatar = z.infer<typeof AvatarSchema>;

// ---------------------------------------------------------------------------
// Events and audiences (section 7.3). Audiences are resolved to concrete
// player ids at emit time so that later role changes (recruitment) never
// widen who can read an old event.
// ---------------------------------------------------------------------------

export type Audience =
  | { kind: 'public' }
  | { kind: 'players'; ids: string[] }
  | { kind: 'role'; role: 'traitor'; ids: string[] }
  | { kind: 'ghosts'; ids: string[] }
  | { kind: 'team'; teamId: string; ids: string[] }
  | { kind: 'system' };

export const EVENT_TYPES = {
  GAME_CREATED: 'public',
  PLAYER_JOINED: 'public',
  PLAYER_APPROVED: 'public',
  PLAYER_REJECTED: 'public',
  PLAYER_REMOVED: 'public',
  PLAYER_INACTIVE: 'public',
  CONFIG_CHANGED: 'public',
  GAME_STARTED: 'public',
  ROLE_ASSIGNED: 'players',
  TRAITORS_REVEALED_TO_TRAITORS: 'role',
  STEP_OPENED: 'public',
  STEP_CLOSED: 'public',
  STEP_EXTENDED: 'public',
  SPEED_CHANGED: 'public',
  PLAN_EDITED: 'public',
  SECRET_MISSIONS_DEALT: 'public',
  SECRET_MISSION_ASSIGNED: 'players',
  SECRET_MISSION_RESOLVED: 'players',
  SHIELD_AWARDED: 'public',
  SHIELD_GRANTED: 'players',
  MURDER_BLOCKED: 'role',
  ULTIMATUM_SENT: 'role',
  RECRUIT_RESULT: 'role',
  ACK_PROGRESS: 'public',
  BRIEFING_ENDED: 'public',
  SHORTLIST_STARTED: 'public',
  TRIAL_STARTED: 'public',
  CAPTAIN_CHOSEN: 'public',
  CAPTAIN_BRIEFED: 'players',
  CAPTAIN_TEAM_PICKED: 'public',
  DINNER_STARTED: 'public',
  GUESTS_RETURNED: 'public',
  SHORTLIST_PICK: 'players',
  SHORTLIST_SET: 'public',
  CHAT_MESSAGE: 'any',
  CHAT_REACTION: 'any',
  VOTING_OPENED: 'public',
  VOTE_CAST: 'system',
  VOTE_PROGRESS: 'public',
  VOTING_CLOSED: 'public',
  REVEAL_STARTED: 'public',
  VOTE_REVEALED: 'public',
  TIE_REVOTE_STARTED: 'public',
  RANDOM_TIEBREAK: 'public',
  PLAYER_BANISHED: 'public',
  /** A banished player's role, revealed by them (or by the timer or host) after their last words. */
  ROLE_REVEALED: 'public',
  /** Discussion before voting at a round table. */
  DISCUSSION_STARTED: 'public',
  DISCUSS_PROGRESS: 'public',
  /** Player-paced games: who is ready to move on from a finished step. */
  GATE_PROGRESS: 'public',
  /** Player-paced games: the night's clock ran out. */
  NIGHT_ENDED: 'public',
  ENDGAME_INTRO: 'public',
  ENDGAME_VOTING_OPENED: 'public',
  ENDGAME_REVEAL_STARTED: 'public',
  ENDGAME_CHOICE_REVEALED: 'public',
  /** Staged mornings: the living arrive one by one before the news. */
  MORNING_GATHERING: 'public',
  NO_BANISHMENT: 'public',
  NIGHT_PICK: 'role',
  MURDER_RESOLVED: 'system',
  MORNING_ANNOUNCEMENT: 'public',
  PLAYER_MURDERED: 'public',
  RECRUIT_OFFERED: 'players',
  RECRUIT_RESPONDED: 'system',
  ENDGAME_VOTE_CAST: 'system',
  ENDGAME_PROGRESS: 'public',
  ENDGAME_RESULT: 'public',
  LOOP_APPENDED: 'public',
  MINIGAME_STARTED: 'public',
  MINIGAME_UPDATED: 'team',
  MINIGAME_PRIVATE: 'players',
  MINIGAME_RESULT: 'public',
  SYNC_BUZZ: 'public',
  GAME_PAUSED: 'public',
  REMATCH_CREATED: 'public',
  GAME_RESUMED: 'public',
  GAME_FINISHED: 'public',
} as const satisfies Record<string, Audience['kind'] | 'any'>;

export type EventType = keyof typeof EVENT_TYPES;

export interface EngineEvent {
  type: EventType;
  audience: Audience;
  payload: Record<string, unknown>;
}

export interface StoredEvent extends EngineEvent {
  seq: number;
  createdAt: string;
}

/** Who is looking: a player id, the public table screen, or the server (replay). */
export type Viewer = { kind: 'player'; playerId: string } | { kind: 'table' } | { kind: 'system' };

export function canSee(audience: Audience, viewer: Viewer): boolean {
  if (viewer.kind === 'system') return true;
  if (audience.kind === 'public') return true;
  if (audience.kind === 'system') return false;
  if (viewer.kind === 'table') return false;
  return audience.ids.includes(viewer.playerId);
}

// ---------------------------------------------------------------------------
// Viewer-scoped state (section 9.3). Produced ONLY by engine/projection.ts.
// Keys are always present; secrets are null for viewers who may not see them.
// ---------------------------------------------------------------------------

export type PublicStatus = PlayerStatus;

export interface PublicPlayer {
  id: string;
  name: string;
  avatar: Avatar;
  isHost: boolean;
  isBot: boolean;
  publicStatus: PublicStatus;
  inactive: boolean;
  revealedRole: Role | null;
  eliminatedAtStep: number | null;
}

export interface PublicStepSummary {
  idx: number;
  kind: StepKind;
  day: number;
  round: number | null;
  status: 'pending' | 'active' | 'done' | 'skipped';
  module: string | null;
  variant: string | null;
}

export interface OfferView {
  id: string;
  expiresAt: string;
  /** Join or be murdered. */
  ultimatum: boolean;
}

/** Who is ready (launch pages, discussion, moving on in player-paced games). */
export interface ReadyView {
  readyIds: string[];
  requiredIds: string[];
  iAmReady: boolean;
}

export interface AckStepView {
  kind: 'INTRO' | 'RULES' | 'ROLE_REVEAL';
  acked: boolean;
  ackCount: number;
  total: number;
}

export interface RevealedVote {
  voterId: string;
  targetId: string | null;
}

export interface VoteRoundView {
  round: number;
  allowedTargets: string[] | null;
  status: 'open' | 'closed';
  votedIds: string[];
  /** Votes shown so far (paced reveal), or all of them once the round's reveal is complete. */
  revealed: RevealedVote[];
  revealTotal: number | null;
  tiedIds: string[] | null;
}

/** Who has tapped Ready on a launch page. */
export interface BriefingView {
  readyIds: string[];
  requiredIds: string[];
  iAmReady: boolean;
  /** Scheduled games: the briefing ends by itself at this time. */
  endsAt: string | null;
}

export interface RoundtableView {
  kind: 'ROUNDTABLE';
  phase: 'briefing' | 'debate' | 'voting' | 'awaiting_reveal' | 'revealing' | 'farewell' | 'done';
  briefing: BriefingView | null;
  /** Player-paced discussion: everyone taps "I'm ready to begin voting". Null when timed. */
  discussion: ReadyView | null;
  /** 'farewell': the banished player's role is revealed when they tap, or by itself at this time (null: waits for them or the host). */
  revealRoleAt: string | null;
  /** 1 for the first round table of the game, and so on. */
  ordinal: number;
  /** No further round table is planned before the endgame decision or finale. */
  isFinal: boolean;
  /** The endgame decision follows this round table. */
  endgameNext: boolean;
  /** How many times the players have already voted to continue at the endgame. */
  continued: number;
  votingOpensAt: string | null;
  eligibleVoterIds: string[];
  currentRound: number;
  rounds: VoteRoundView[];
  myVote: string | null;
  /** secret: banished during the endgame, so the role stays hidden until the end. */
  outcome: { banishedId: string | null; method: 'plurality' | 'random' | 'none'; role: Role | null; secret: boolean } | null;
}

export interface NightView {
  kind: 'NIGHT';
  recruitNight: boolean | null; // null for non-traitors (no leak of recruitment schedule beyond the rules)
  /** Traitors only: tonight the last traitor must recruit instead of murdering. */
  recruitOnly: boolean | null;
  /** Player-paced games: the night is over; waiting for everyone to be ready for the next day. */
  ended: boolean;
  /** The dinner night: no clock; the host resumes the game after dinner. */
  dinner: boolean;
}

export interface MorningView {
  kind: 'MORNING';
  variant: 'morning' | 'dawn';
  victimId: string | null;
  announced: boolean;
  /** Staged mornings: the order the living arrive in, and when the news is announced. */
  arrivalOrder: string[] | null;
  announceAt: string | null;
  /** Traitors only: whether last night's ultimatum was accepted. */
  recruitResult: { targetId: string; joined: boolean } | null;
}

export interface MiniGameStepView {
  kind: 'MINIGAME';
  /** null while the captain is being chosen and picking (except for the captain, who is told in advance). */
  module: string | null;
  name: string | null;
  description: string | null;
  /** Captain games: the trial's winner, their team's size (them included), and when their pick closes. */
  captain: { id: string | null; teamSize: number | null; endsAt: string | null } | null;
  /** During the trial and the captain's pick: everyone who can be chosen. */
  candidates: string[] | null;
  teams: Array<{ id: string; name: string; memberIds: string[] }>;
  myTeamId: string | null;
  status: 'active' | 'done';
  phase: 'trial' | 'captain' | 'briefing' | 'live';
  briefing: BriefingView | null;
  /** 1 for the first mission of the game, and so on. */
  ordinal: number;
  /** What winning this mission earns: a shield, the murder shortlist, or nothing (advantages off). */
  prize: 'shield' | 'shortlist' | 'none';
  /** null while the briefing is up. */
  view: unknown;
  /** winnerTeamId: the best successful team; one random living member got a secret shield. */
  result: {
    teams: Array<{ teamId: string; success: boolean; score: number; finishedAt: string | null }>;
    winnerTeamId: string | null;
    /** Teams tied on score: the one that finished first won ('time'), or it was drawn ('random'). */
    tiebreak: { tiedIds: string[]; by: 'time' | 'random' } | null;
  } | null;
}

export interface EndgameView {
  kind: 'ENDGAME_DECISION';
  /** intro: the rules are explained; voting; revealing: the choices are turned over one by one; done. */
  phase: 'intro' | 'voting' | 'revealing' | 'done';
  eligibleVoterIds: string[];
  votedIds: string[];
  myChoice: 'END' | 'CONTINUE' | null;
  result: { end: number; cont: number; decision: 'end' | 'continue' } | null;
  /** Timed games: when the vote opens after the explanation. */
  votingOpensAt: string | null;
  /** Player-paced games: who is ready to vote. */
  intro: ReadyView | null;
  /** The choices turned over so far (no names), and how many there are. */
  revealed: Array<{ playerId: string | null; choice: 'END' | 'CONTINUE' }>;
  /** The order the players reveal their choices in (public), and whose turn it is now. */
  revealOrderIds: string[] | null;
  revealTurn: { playerId: string; endsAt: string | null } | null;
  revealTotal: number | null;
  alive: number;
  /** How many times the players have already voted to continue. */
  continued: number;
}

export interface FinaleView {
  kind: 'FINALE';
}

export type StepView = AckStepView | RoundtableView | NightView | MorningView | MiniGameStepView | EndgameView | FinaleView;

export interface ShortlistView {
  teamId: string;
  teamName: string;
  memberIds: string[];
  status: 'choosing' | 'set' | 'used';
  names: string[] | null;
  method: 'agreed' | 'fallback' | null;
  /** True when this shortlist binds the current night. */
  activeTonight: boolean;
  /** Choosing team members only: everyone's current picks. */
  picks: Record<string, string[]> | null;
  canPick: boolean;
}

export interface LairView {
  traitorIds: string[];
  canAct: boolean;
  night: null | {
    stepIndex: number;
    recruitEnabled: boolean;
    /** Tonight the last traitor recruits instead of murdering (join or be murdered). */
    recruitOnly: boolean;
    /** The letter, once sent: who it went to and their answer so far. */
    ultimatum: { targetId: string; status: 'pending' | 'joined' | 'refused' } | null;
    murderTargets: string[];
    /** Tonight only shortlisted players can be murdered, and shields don't count. */
    shortlistOnly: boolean;
    picks: { murder: Record<string, string | null>; recruit: Record<string, string | null> };
    consensus: { murder: string | null; recruit: string | null };
  };
  /** Last night's unanimous target was protected by a shield. */
  lastBlocked: { targetId: string } | null;
}

export interface ChannelView {
  id: string; // 'public' | 'traitors' | 'graveyard' | `team:${id}`
  kind: 'public' | 'traitors' | 'graveyard' | 'team';
  name: string;
  canWrite: boolean;
  locked: boolean;
}

export interface OutcomeView {
  winner: 'faithful' | 'traitors';
  reason: string;
  roles: Record<string, { role: Role; originalRole: Role; recruitedAtStep: number | null; returnedAtStep?: number | null }>;
  /** The winning side's survivors. */
  winners: string[];
  finishedAt: string | null;
  /** Players whose roles were still secret when the game ended, in the order they are revealed. */
  revealOrder: string[];
  commitment: { hash: string; salt: string; verified: boolean } | null;
}

export interface HostView {
  pending: Array<{ id: string; name: string }>;
  advanceLabel: string | null;
  canStartReveal: boolean;
  ackCount: number | null;
  scheduleMode: 'host_driven' | 'scheduled' | 'relative' | 'player_paced';
}

export interface LobbyView {
  config: unknown; // GameConfig (public by nature)
  plan: PublicStepSummary[];
  viability: {
    /** Always null: the number of traitors is secret. */
    traitors: number | null;
    aliveAtFinalRoundStart: number;
    aliveAtEndgame: number;
    warnings: Array<{ code: string; message: string; blocking: boolean }>;
    table: Array<{ day: number; round: number | null; label: string; alive: number }>;
  };
  playerCount: number;
}

export interface SecretMissionView {
  id: string;
  text: string;
  status: 'active' | 'succeeded' | 'failed';
  /** Checked when this mission ends ('MINIGAME') or at the next round table. */
  checkAt: 'MINIGAME' | 'ROUNDTABLE';
  /** A clue about the traitors (Faithful) or shield intel (traitors), once earned. */
  reward: string | null;
}

export interface ViewerState {
  serverNow: string;
  lastSeq: number;
  game: {
    id: string;
    code: string;
    name: string;
    status: GameStatus;
    theme: string;
    day: number;
    round: number | null;
    stepIndex: number;
    steps: PublicStepSummary[];
    paused: boolean;
    pauseReason: 'host' | 'outage' | null;
    /** Code of the rematch, once the host has started one. */
    rematchCode: string | null;
    openedAt: string | null;
    closesAt: string | null;
    rehearsal: boolean;
    /** Host clock acceleration (1 = real time). */
    speed: number;
    /** Latest synchronised buzz card, identical on every phone. */
    buzz: { id: string; at: string; card: string | null } | null;
    /** Always null now: the number of traitors is never public. Kept for older clients. */
    traitorCount: number | null;
    /** The first endgame vote has opened: banishments no longer reveal roles, and nothing ends the game early. */
    inEndgame: boolean;
    aliveCount: number;
    commitmentHash: string | null;
    oneDay: boolean;
    /** The players set the pace (player-paced games). */
    paced: boolean;
    /** Discussion, farewell reveals and staged mornings are on. */
    theatre: boolean;
    /** A captain trial comes before each mission. */
    captains: boolean;
    /** Which night (1 = the first) runs through dinner, or null. */
    dinnerNight: number | null;
    /** The knock at the door is switched on for this game. */
    returns: boolean;
    /** The knock at the door, once it has happened: who came back (their new roles stay secret). */
    returned: { stepIndex: number; playerIds: string[] } | null;
  };
  me: {
    id: string;
    name: string;
    avatar: Avatar;
    isHost: boolean;
    publicStatus: PublicStatus;
    role: Role | null;
    isGhost: boolean;
    canVote: boolean;
    pendingOffer: OfferView | null;
  } | null;
  players: PublicPlayer[];
  step: StepView | null;
  lair: LairView | null;
  /** My own secret missions, oldest first. Same shape whatever my role. */
  secretMissions: SecretMissionView[] | null;
  /** I hold a shield against tonight's murder (only I can see this). */
  myShield: boolean;
  /** Player-paced games: the step is finished and waits for everyone to be ready to move on. */
  gate: ReadyView | null;
  /** The murder shortlist, once a mission has started it. Picks are shown only to the choosing team. */
  shortlist: ShortlistView | null;
  traitors: string[] | null;
  channels: ChannelView[];
  outcome: OutcomeView | null;
  lobby: LobbyView | null;
  host: HostView | null;
}

// ---------------------------------------------------------------------------
// API input schemas (validated at the edge with zod).
// ---------------------------------------------------------------------------

export const PinSchema = z.string().regex(/^\d{4}$/, 'PIN must be 4 digits');
export const NameSchema = z
  .string()
  .trim()
  .min(1, 'Name required')
  .max(24, 'Name too long')
  .regex(/^[\p{L}\p{N} .'_-]+$/u, 'Letters, numbers, spaces and . \' _ - only');

export const JoinSchema = z.object({ name: NameSchema, pin: PinSchema, avatar: AvatarSchema });
export const LoginSchema = z.object({ name: NameSchema, pin: PinSchema });

export const PlayerActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Ack'), stepIndex: z.number().int(), stage: z.enum(['discuss', 'next']).optional() }),
  z.object({ type: z.literal('RevealMyRole'), stepIndex: z.number().int() }),
  z.object({ type: z.literal('CastVote'), round: z.number().int(), targetId: z.string().nullable() }),
  z.object({ type: z.literal('SubmitNightPick'), kind: z.enum(['murder', 'recruit']), targetId: z.string().nullable() }),
  z.object({ type: z.literal('RespondRecruitOffer'), offerId: z.string(), accept: z.boolean() }),
  z.object({ type: z.literal('CastEndgameVote'), choice: z.enum(['END', 'CONTINUE']) }),
  z.object({ type: z.literal('RevealEndgameChoice'), stepIndex: z.number().int() }),
  z.object({ type: z.literal('MiniGameAction'), action: z.unknown() }),
  z.object({ type: z.literal('SubmitShortlist'), targetIds: z.array(z.string().max(64)).max(3) }),
  z.object({ type: z.literal('PickCaptainTeam'), stepIndex: z.number().int(), memberIds: z.array(z.string().max(64)).max(20) }),
]);
export type PlayerAction = z.infer<typeof PlayerActionSchema>;

export const HostActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ApprovePlayer'), playerId: z.string() }),
  z.object({ type: z.literal('RejectPlayer'), playerId: z.string() }),
  z.object({ type: z.literal('RemovePlayer'), playerId: z.string() }),
  z.object({ type: z.literal('SetInactive'), playerId: z.string(), inactive: z.boolean() }),
  z.object({ type: z.literal('EditConfig'), config: z.unknown() }),
  z.object({ type: z.literal('StartGame') }),
  z.object({ type: z.literal('HostAdvance'), stepIndex: z.number().int() }),
  z.object({ type: z.literal('ChooseCaptain'), stepIndex: z.number().int(), playerId: z.string().max(64).nullable() }),
  z.object({ type: z.literal('HostExtend'), minutes: z.number().int().min(1).max(24 * 60) }),
  z.object({ type: z.literal('HostPause') }),
  z.object({ type: z.literal('HostResume') }),
  z.object({ type: z.literal('HostSkip'), stepIndex: z.number().int() }),
  z.object({ type: z.literal('StartReveal') }),
  z.object({ type: z.literal('SyncBuzz'), card: z.string().trim().max(140).nullish() }),
  z.object({
    type: z.literal('EditPlan'),
    stepIndex: z.number().int(),
    steps: z
      .array(
        z.object({
          keep: z.number().int().optional(),
          kind: z.enum(['MINIGAME', 'ROUNDTABLE', 'NIGHT', 'MORNING', 'ENDGAME_DECISION']).optional(),
          day: z.number().int().min(1).max(60).optional(),
          module: z.string().max(40).nullish(),
        }),
      )
      .min(1)
      .max(80),
  }),
  z.object({ type: z.literal('HostSetSpeed'), speed: z.union([z.literal(1), z.literal(2), z.literal(5), z.literal(10), z.literal(30), z.literal(60)]) }),
  z.object({ type: z.literal('ResetPin'), playerId: z.string(), pin: PinSchema }),
]);
export type HostAction = z.infer<typeof HostActionSchema>;

export const ChatSendSchema = z.object({ body: z.string().trim().min(1).max(500), replyTo: z.string().max(64).nullish() });

export const REACTION_EMOJIS = ['👍', '😂', '😮', '🤔', '🗡️', '🕯️'] as const;
export const ChatReactSchema = z.object({ messageId: z.string().max(64), emoji: z.enum(REACTION_EMOJIS), on: z.boolean() });

export interface ChatReplyRef {
  id: string;
  senderId: string | null;
  body: string;
}

export interface ChatMessageView {
  id: string;
  channel: string;
  senderId: string | null; // null = system message
  body: string;
  createdAt: string;
  seq: number;
  replyTo?: ChatReplyRef | null;
  /** emoji -> player ids, in reaction order */
  reactions?: Record<string, string[]>;
}

/** Ephemeral (never stored) typing signal, sent only to the channel's readers. */
export interface TypingSignal {
  channel: string;
  playerId: string;
}
