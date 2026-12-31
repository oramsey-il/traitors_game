import type { Avatar, EngineEvent, EventType, HostAction, PlayerAction } from '@traitors/shared';
import { type GameConfigT, maxTraitors, parseConfig, traitorCountFor } from './config';
import { getModule, AVAILABLE_MODULES } from './minigames/registry';
import { shuffle as shuffleList } from './rng';
import { partition, partitionWithCaptain, teamCount } from './minigames/teams';
import type { Participant, ViewerInfo } from './minigames/types';
import { type PlanStep, checkViability, generatePlan, returnsAt, validatePlan } from './plan';
import { type Rng, pick, randomHex, shuffle } from './rng';
import { DISCUSSION_SHARE, computeWindow, effectiveMode, floorMinutes, localDate, relativeMinutes, revoteMs, spedUp } from './schedule';
import {
  type GameState,
  type PlayerState,
  type RecruitOffer,
  type SecretTask,
  type SecretTaskKind,
  type StepState,
  type Team,
  type VoteRound,
  aliveFaithfulIds,
  alivePlayers,
  aliveTraitorIds,
  currentStep,
  eligibleVoterIds,
  inGame,
  isAlive,
  isGhost,
  lairReaderIds,
  nextId,
  player,
  roleOf,
} from './state';

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

export type Command =
  | { type: 'JoinGame'; playerId: string; name: string; avatar: Avatar; isBot?: boolean }
  | (PlayerAction & { actorId: string })
  | (Exclude<HostAction, { type: 'ResetPin' }> & { actorId: string })
  | { type: 'Tick' }
  /** Sent once when the server starts: pause a game whose deadlines passed while it was down. */
  | { type: 'RecoverAfterOutage'; thresholdMs: number }
  /** System: the host's rematch was created; point everyone at it. */
  | { type: 'LinkRematch'; code: string };

export interface Ctx {
  now: Date;
  rng: Rng;
  sha256: (input: string) => string;
}

export type DecideResult =
  | { ok: true; state: GameState; events: EngineEvent[] }
  | { ok: false; error: string; status: number };

export class EngineError extends Error {
  constructor(
    message: string,
    public status = 409,
  ) {
    super(message);
  }
}

const fail = (message: string, status = 409): never => {
  throw new EngineError(message, status);
};

// ---------------------------------------------------------------------------
// Creation
// ---------------------------------------------------------------------------

export function createGame(input: {
  id: string;
  code: string;
  config: unknown;
  host: { id: string; name: string; avatar: Avatar };
  now: Date;
}): GameState {
  const config = parseConfig(input.config);
  const now = input.now.toISOString();
  return {
    version: 1,
    id: input.id,
    code: input.code,
    name: config.name,
    status: 'lobby',
    config,
    createdAt: now,
    startedAt: null,
    startDate: null,
    finishedAt: null,
    players: [newPlayer(input.host.id, input.host.name, input.host.avatar, now, { isHost: true, status: 'approved' })],
    roles: {},
    traitorCount: null,
    commitment: null,
    steps: [],
    stepIndex: -1,
    stepOpenedAt: null,
    stepClosesAt: null,
    pausedAt: null,
    acks: {},
    roundtable: null,
    night: null,
    morning: null,
    endgame: null,
    minigame: null,
    offers: [],
    extraLoops: 0,
    gamesOnly: false,
    speed: 1,
    usedContent: [],
    idCounter: 0,
    outcome: null,
  };
}

function newPlayer(
  id: string,
  name: string,
  avatar: Avatar,
  joinedAt: string,
  opts: { isHost?: boolean; isBot?: boolean; status?: PlayerState['status'] } = {},
): PlayerState {
  return {
    id,
    name,
    avatar,
    isHost: opts.isHost ?? false,
    isBot: opts.isBot ?? false,
    status: opts.status ?? 'pending',
    inactive: false,
    eliminatedAtStep: null,
    eliminatedBy: null,
    eliminatedRole: null,
    joinedAt,
  };
}

// ---------------------------------------------------------------------------
// decide(): the single entry point. Pure: (state, command, ctx) -> new state + events.
// ---------------------------------------------------------------------------

export function decide(input: GameState, cmd: Command, ctx: Ctx): DecideResult {
  const s = structuredClone(input);
  const out: EngineEvent[] = [];
  try {
    handle(s, cmd, ctx, out);
    return { ok: true, state: s, events: out };
  } catch (e) {
    if (e instanceof EngineError) return { ok: false, error: e.message, status: e.status };
    throw e;
  }
}

class Emitter {
  constructor(
    private s: GameState,
    private out: EngineEvent[],
  ) {}
  pub(type: EventType, payload: Record<string, unknown>) {
    this.out.push({ type, audience: { kind: 'public' }, payload });
  }
  players(type: EventType, ids: string[], payload: Record<string, unknown>) {
    this.out.push({ type, audience: { kind: 'players', ids: [...ids] }, payload });
  }
  traitors(type: EventType, payload: Record<string, unknown>) {
    this.out.push({ type, audience: { kind: 'role', role: 'traitor', ids: lairReaderIds(this.s) }, payload });
  }
  system(type: EventType, payload: Record<string, unknown>) {
    this.out.push({ type, audience: { kind: 'system' }, payload });
  }
  raw(e: EngineEvent) {
    this.out.push(e);
  }
}

function handle(s: GameState, cmd: Command, ctx: Ctx, out: EngineEvent[]) {
  const em = new Emitter(s, out);
  switch (cmd.type) {
    case 'JoinGame':
      return joinGame(s, cmd, ctx, em);
    case 'Tick':
      return tick(s, ctx, em);
    case 'RecoverAfterOutage':
      return recoverAfterOutage(s, cmd.thresholdMs, ctx, em);
    case 'LinkRematch':
      if (s.status !== 'finished') fail('The game is not over yet.');
      if (s.rematch) return;
      s.rematch = { code: cmd.code };
      em.pub('REMATCH_CREATED', { code: cmd.code });
      return;
    default:
      break;
  }
  if (s.status === 'finished') fail('The game is over.');
  const actor = player(s, cmd.actorId);
  if (!actor || actor.status === 'removed') fail('Unknown player.', 403);
  const a = actor!;

  switch (cmd.type) {
    // ---- host / lobby ----
    case 'ApprovePlayer': {
      requireHost(a);
      requireLobby(s);
      const p = requireTarget(s, cmd.playerId);
      if (p.status !== 'pending') fail('That player is not waiting for approval.');
      const approved = s.players.filter((x) => x.status === 'approved').length;
      if (approved >= s.config.players.max) fail(`The game is full (${s.config.players.max} players).`);
      p.status = 'approved';
      em.pub('PLAYER_APPROVED', { playerId: p.id });
      return;
    }
    case 'RejectPlayer': {
      requireHost(a);
      requireLobby(s);
      const p = requireTarget(s, cmd.playerId);
      if (p.status !== 'pending') fail('That player is not waiting for approval.');
      p.status = 'removed';
      em.pub('PLAYER_REJECTED', { playerId: p.id });
      return;
    }
    case 'RemovePlayer': {
      requireHost(a);
      const p = requireTarget(s, cmd.playerId);
      if (p.isHost) fail('The host cannot be removed.');
      if (p.status === 'removed') return;
      const wasInGame = inGame(p);
      p.status = 'removed';
      if (wasInGame && s.status !== 'lobby') {
        p.eliminatedAtStep = s.stepIndex;
        p.eliminatedBy = 'removed';
        p.eliminatedRole = roleOf(s, p.id);
        scrubPlayerFromStep(s, p.id);
      }
      em.pub('PLAYER_REMOVED', { playerId: p.id });
      if (s.status === 'running' || s.status === 'paused') {
        if (!checkEarlyEnd(s, ctx, em)) maybeAutoClose(s, ctx, em);
      }
      return;
    }
    case 'SetInactive': {
      requireHost(a);
      if (s.status === 'lobby') fail('Only during the game.');
      const p = requireTarget(s, cmd.playerId);
      if (!isAlive(p)) fail('Only living players can be marked inactive.');
      p.inactive = cmd.inactive;
      em.pub('PLAYER_INACTIVE', { playerId: p.id, inactive: p.inactive });
      if (s.status === 'running') {
        maybeAutoClose(s, ctx, em);
        maybeEndBriefing(s, ctx, em);
      }
      return;
    }
    case 'EditConfig': {
      requireHost(a);
      requireLobby(s);
      let config: GameConfigT;
      try {
        config = parseConfig(cmd.config);
      } catch (e) {
        return fail(`Invalid settings: ${e instanceof Error ? e.message.slice(0, 300) : 'unknown'}`, 400);
      }
      s.config = config;
      s.name = config.name;
      em.pub('CONFIG_CHANGED', { name: config.name });
      return;
    }
    case 'StartGame':
      requireHost(a);
      requireLobby(s);
      return startGame(s, ctx, em);

    case 'HostPause': {
      requireHost(a);
      if (s.status !== 'running') fail('The game is not running.');
      s.status = 'paused';
      s.pausedAt = ctx.now.toISOString();
      s.pauseReason = 'host';
      em.pub('GAME_PAUSED', {});
      return;
    }
    case 'HostResume': {
      requireHost(a);
      if (s.status !== 'paused' || !s.pausedAt) fail('The game is not paused.');
      const delta = ctx.now.getTime() - new Date(s.pausedAt!).getTime();
      shiftTimers(s, delta);
      s.status = 'running';
      s.pausedAt = null;
      s.pauseReason = null;
      em.pub('GAME_RESUMED', { closesAt: s.stepClosesAt });
      return;
    }
    case 'HostExtend': {
      requireHost(a);
      requireStarted(s);
      const base = s.stepClosesAt ? new Date(s.stepClosesAt).getTime() : ctx.now.getTime();
      s.stepClosesAt = new Date(base + cmd.minutes * 60_000).toISOString();
      em.pub('STEP_EXTENDED', { stepIndex: s.stepIndex, closesAt: s.stepClosesAt });
      return;
    }
    case 'ChooseCaptain':
      requireHost(a);
      requireRunning(s);
      if (cmd.stepIndex !== s.stepIndex) return;
      return chooseCaptain(s, cmd.playerId, ctx, em);
    case 'HostAdvance': {
      requireHost(a);
      requireRunning(s);
      if (cmd.stepIndex !== s.stepIndex) return; // stale click: idempotent no-op
      if (s.config.schedule.mode === 'scheduled' && !timing(s).rehearsal.enabled && !inBriefing(s))
        fail('This game runs on a fixed schedule. Use Extend or Skip instead.');
      return hostAdvance(s, ctx, em);
    }
    case 'HostSkip': {
      requireHost(a);
      requireRunning(s);
      if (cmd.stepIndex !== s.stepIndex) return;
      const st = currentStep(s);
      if (!st || st.kind === 'FINALE') fail('Nothing to skip.');
      if (st!.kind === 'ENDGAME_DECISION') return advance(s, ctx, em, 'resolve');
      return advance(s, ctx, em, 'skip');
    }
    case 'StartReveal': {
      requireHost(a);
      requireRunning(s);
      const rt = s.roundtable;
      if (currentStep(s)?.kind !== 'ROUNDTABLE' || !rt || rt.phase !== 'awaiting_reveal') fail('There is nothing to reveal yet.');
      return startReveal(s, ctx, em);
    }
    case 'HostSetSpeed': {
      requireHost(a);
      requireRunning(s);
      return setSpeed(s, cmd.speed, ctx, em);
    }
    case 'SyncBuzz': {
      requireHost(a);
      requireStarted(s);
      return syncBuzz(s, ctx, em, 'host', cmd.card ?? null);
    }
    case 'EditPlan': {
      requireHost(a);
      requireStarted(s);
      if (cmd.stepIndex !== s.stepIndex) fail('The game moved on while you were editing. Open the editor again.');
      return editPlan(s, cmd.steps, ctx, em);
    }

    // ---- players ----
    case 'Ack': {
      requireRunning(s);
      const st = currentStep(s);
      if (!st || cmd.stepIndex !== s.stepIndex) return;
      if (cmd.stage === 'discuss') return st.kind === 'ENDGAME_DECISION' ? endgameIntroReady(s, a, ctx, em) : discussReady(s, a, ctx, em);
      if (cmd.stage === 'next') return gateReady(s, a, ctx, em);
      const briefing = inBriefing(s);
      if (!briefing && !['INTRO', 'RULES', 'ROLE_REVEAL'].includes(st.kind)) return;
      if (!inGame(a)) fail('Not in the game.', 403);
      const key = String(s.stepIndex);
      const list = (s.acks[key] ??= []);
      if (!list.includes(a.id)) list.push(a.id);
      if (briefing) {
        const req = briefingRequired(s);
        em.pub('ACK_PROGRESS', { stepIndex: s.stepIndex, count: req.filter((id) => list.includes(id)).length, total: req.length });
        maybeEndBriefing(s, ctx, em);
        return;
      }
      em.pub('ACK_PROGRESS', { stepIndex: s.stepIndex, count: list.length, total: s.players.filter(inGame).length });
      // Player-paced: the game moves on once everyone has read the welcome, the rules and their role.
      if (paced(s) && s.players.filter((p) => inGame(p) && !p.inactive).every((p) => list.includes(p.id))) advance(s, ctx, em, 'resolve');
      return;
    }
    case 'RevealMyRole':
      requireRunning(s);
      if (cmd.stepIndex !== s.stepIndex) return;
      if (s.roundtable?.phase !== 'farewell' || s.roundtable.outcome?.banishedId !== a.id) fail('There is nothing to reveal.');
      return revealBanishedRole(s, ctx, em, 'player');
    case 'PickCaptainTeam':
      requireRunning(s);
      if (cmd.stepIndex !== s.stepIndex) return;
      return pickCaptainTeam(s, a, cmd.memberIds, ctx, em);
    case 'SubmitShortlist':
      requireRunning(s);
      return submitShortlist(s, a, cmd.targetIds, em);
    case 'CastVote':
      requireRunning(s);
      return castVote(s, a, cmd.round, cmd.targetId, ctx, em);
    case 'SubmitNightPick':
      requireRunning(s);
      return nightPick(s, a, cmd.kind, cmd.targetId, ctx, em);
    case 'RespondRecruitOffer':
      requireRunning(s);
      return respondOffer(s, a, cmd.offerId, cmd.accept, ctx, em);
    case 'CastEndgameVote':
      requireRunning(s);
      return castEndgameVote(s, a, cmd.choice, ctx, em);
    case 'RevealEndgameChoice':
      requireRunning(s);
      if (cmd.stepIndex !== s.stepIndex) return;
      return revealMyEndgameChoice(s, a, ctx, em);
    case 'MiniGameAction':
      requireRunning(s);
      return miniGameAction(s, a, cmd.action, ctx, em);
  }
}

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

function requireHost(a: PlayerState) {
  if (!a.isHost) fail('Only the host can do that.', 403);
}
function requireLobby(s: GameState) {
  if (s.status !== 'lobby') fail('Only in the lobby.');
}
function requireStarted(s: GameState) {
  if (s.status !== 'running' && s.status !== 'paused') fail('The game is not running.');
}
function requireRunning(s: GameState) {
  if (s.status === 'paused') fail('The game is paused.');
  if (s.status !== 'running') fail('The game is not running.');
}
function requireTarget(s: GameState, id: string): PlayerState {
  const p = player(s, id);
  if (!p) return fail('Unknown player.', 404);
  return p;
}

// ---------------------------------------------------------------------------
// Lobby
// ---------------------------------------------------------------------------

function joinGame(s: GameState, cmd: Extract<Command, { type: 'JoinGame' }>, ctx: Ctx, em: Emitter) {
  if (s.status !== 'lobby') fail('This game has already started.');
  const lower = cmd.name.toLowerCase();
  if (s.players.some((p) => p.status !== 'removed' && p.name.toLowerCase() === lower)) fail('That name is taken.');
  if (s.players.filter((p) => p.status !== 'removed').length >= 40) fail('Too many players waiting.');
  if (player(s, cmd.playerId)) fail('Duplicate player id.');
  s.players.push(newPlayer(cmd.playerId, cmd.name, cmd.avatar, ctx.now.toISOString(), { isBot: cmd.isBot ?? false }));
  em.pub('PLAYER_JOINED', { playerId: cmd.playerId, name: cmd.name, avatar: cmd.avatar });
}

export function previewPlan(config: GameConfigT, n: number) {
  const plan = generatePlan(config, n, AVAILABLE_MODULES);
  const t = traitorCountFor(config, n);
  return { plan, errors: validatePlan(plan), viability: checkViability(plan, n, t, { returns: returnsOn(config) }) };
}

function startGame(s: GameState, ctx: Ctx, em: Emitter) {
  const approved = s.players.filter((p) => p.status === 'approved');
  const n = approved.length;
  const minPlayers = Math.max(5, s.config.players.min);
  if (n < minPlayers) fail(`Need at least ${minPlayers} approved players (have ${n}).`);
  if (n > s.config.players.max) fail(`At most ${s.config.players.max} players.`);
  const t = traitorCountFor(s.config, n);
  if (t < 1 || t > maxTraitors(n)) fail(`${t} traitors is not valid for ${n} players (1 to ${maxTraitors(n)}).`);
  const { plan, errors, viability } = previewPlan(s.config, n);
  if (errors.length) fail(`The plan is invalid: ${errors.map((e) => e.message).join(' ')}`);
  const blocking = viability.warnings.filter((w) => w.blocking);
  if (blocking.length) fail(blocking.map((w) => w.message).join(' '));

  for (const p of s.players) if (p.status === 'pending') p.status = 'removed';
  for (const p of approved) p.status = 'alive';

  const order = shuffle(
    approved.map((p) => p.id),
    ctx.rng,
  );
  const traitorIds = new Set(order.slice(0, t));
  for (const p of approved) {
    const role = traitorIds.has(p.id) ? 'traitor' : 'faithful';
    s.roles[p.id] = { role, originalRole: role, recruitedAtStep: null };
  }
  const salt = randomHex(ctx.rng, 16);
  const canonical = JSON.stringify(
    Object.keys(s.roles)
      .sort()
      .map((id) => [id, s.roles[id]!.role]),
  );
  s.commitment = { hash: ctx.sha256(canonical + salt), salt, canonical };
  s.traitorCount = t;
  const missions = s.config.miniGames.shuffle ? shuffleMissions(plan, s.config, ctx) : plan;
  s.steps = missions.map((p, idx) => ({ ...p, idx, status: 'pending', startedAt: null, endedAt: null }));
  s.status = 'running';
  s.startedAt = ctx.now.toISOString();
  s.briefings = s.config.briefings !== false;
  s.captains = s.config.days === 1 && !!s.config.singleDay?.captains;
  s.theatre = s.config.theatre !== false;
  s.startDate = s.config.schedule.startDate ?? localDate(ctx.now, s.config.schedule.timezone);

  // The traitor count stays secret (only the host sees a fixed count in the lobby).
  em.pub('GAME_STARTED', { playerCount: n, commitment: s.commitment.hash });
  for (const p of approved) em.players('ROLE_ASSIGNED', [p.id], { role: s.roles[p.id]!.role });
  em.traitors('TRAITORS_REVEALED_TO_TRAITORS', { traitorIds: [...traitorIds] });
  planSecretMissions(s, ctx);
  openStep(s, 0, ctx, em);
}

// ---------------------------------------------------------------------------
// Step lifecycle
// ---------------------------------------------------------------------------

const GAMES_ONLY_SKIPS = new Set(['ROUNDTABLE', 'NIGHT', 'MORNING', 'ENDGAME_DECISION']);

function openStep(s: GameState, idx: number, ctx: Ctx, em: Emitter): void {
  const st = s.steps[idx];
  if (!st) return finishByRoles(s, 'plan_end', ctx, em);
  const now = ctx.now.toISOString();
  s.stepIndex = idx;
  s.stepOpenedAt = now;

  if (s.gamesOnly && GAMES_ONLY_SKIPS.has(st.kind)) {
    st.status = 'skipped';
    st.startedAt = now;
    st.endedAt = now;
    return openStep(s, idx + 1, ctx, em);
  }

  st.status = 'active';
  st.startedAt = now;
  const win = computeWindow(timing(s), st, ctx.now, s.startDate ?? localDate(ctx.now, s.config.schedule.timezone));
  s.stepClosesAt = win.closesAt?.toISOString() ?? null;

  em.pub('STEP_OPENED', {
    stepIndex: idx,
    kind: st.kind,
    day: st.day,
    round: st.round,
    variant: st.variant,
    // Captain games: only the trial's winner learns the mission before the teams are set.
    module: s.captains && st.kind === 'MINIGAME' ? null : st.module,
    closesAt: s.stepClosesAt,
  });

  switch (st.kind) {
    case 'ROUNDTABLE':
      s.roundtable = {
        stepIdx: idx,
        phase: win.votingOpensAt ? 'debate' : 'voting',
        votingOpensAt: win.votingOpensAt?.toISOString() ?? null,
        rounds: [newRound(1, null)],
        revealNextAt: null,
        outcome: null,
      };
      if (s.briefings) {
        s.roundtable.phase = 'briefing';
        s.roundtable.briefingEndsAt = startBriefingClock(s, ctx, win.votingOpensAt ?? win.closesAt);
        break;
      }
      if (s.theatre) {
        startDiscussion(s, ctx, em);
        break;
      }
      if (!win.votingOpensAt) em.pub('VOTING_OPENED', { round: 1 });
      break;
    case 'NIGHT':
      settleShortlistAtNightfall(s, idx, ctx, em);
      // Before dinner, a knock at the door. Done first, so a returning traitor joins tonight's decision.
      if (st.dinner && returnsOn(s.config)) knockAtTheDoor(s, idx, ctx, em);
      {
        // The last traitor must recruit tonight (set by the banishment that left them alone).
        const forced = !!s.forcedRecruit && aliveTraitorIds(s).length === 1 && s.config.recruitment.mode !== 'off';
        s.forcedRecruit = null;
        s.night = {
          stepIdx: idx,
          recruitEnabled: forced || (st.recruitNight && s.config.recruitment.mode !== 'off'),
          ...(forced ? { recruitOnly: true } : {}),
          ...(st.dinner ? { dinner: true } : {}),
          picks: { murder: {}, recruit: {} },
        };
      }
      if (st.dinner) {
        // Dinner: no clock. The traitors can act at any point; the host resumes the game when dinner is over.
        s.stepClosesAt = null;
        em.pub('DINNER_STARTED', { stepIndex: idx });
        syncBuzz(s, ctx, em, 'night', s.returned?.stepIdx === idx ? 'A knock at the door…' : 'Dinner is served. Night has fallen.');
        break;
      }
      syncBuzz(s, ctx, em, 'night', 'Night falls.');
      break;
    case 'MORNING':
      openMorning(s, idx, ctx, em);
      break;
    case 'MINIGAME':
      startMinigame(s, st, ctx, em);
      break;
    case 'ENDGAME_DECISION':
      // Down to two: nobody else can be banished, so the game ends here and every role is revealed.
      if (alivePlayers(s).length <= 2) return finishByRoles(s, 'final_two', ctx, em);
      s.endgame = { stepIdx: idx, votes: {}, result: null, phase: 'voting' };
      if (s.theatre) openEndgameIntro(s, ctx, em);
      break;
    default:
      break;
  }
}

function closeCurrent(s: GameState, ctx: Ctx, em: Emitter, mode: 'resolve' | 'skip') {
  const st = currentStep(s);
  if (!st || st.status !== 'active') return;
  switch (st.kind) {
    case 'MINIGAME':
      if (mode === 'resolve') finishMinigame(s, ctx, em);
      else if (s.minigame) {
        s.minigame.status = 'done';
        checkSecretMissions(s, 'MINIGAME', ctx, em);
      }
      break;
    case 'MORNING':
      if (s.morning && s.morning.stepIdx === st.idx && s.morning.announced === false) announceMorning(s, ctx, em);
      if (s.status !== 'running' && s.status !== 'paused') return;
      break;
    case 'NIGHT':
      if (mode === 'resolve') resolveNight(s, ctx, em);
      else s.morning = { stepIdx: null, nightStepIdx: st.idx, victimId: null, recruitTargetId: null };
      if (s.shortlist && s.shortlist.nightStepIdx === st.idx) s.shortlist.status = 'used';
      break;
    case 'ROUNDTABLE':
      if (s.roundtable?.phase === 'farewell') {
        revealBanishedRole(s, ctx, em, 'time');
        if (s.status !== 'running' && s.status !== 'paused') return;
      }
      if (s.roundtable && s.roundtable.phase !== 'done') {
        s.roundtable.phase = 'done';
        s.roundtable.outcome ??= { banishedId: null, method: 'none', role: null };
        em.pub('NO_BANISHMENT', { stepIndex: st.idx });
      }
      checkSecretMissions(s, 'ROUNDTABLE', ctx, em);
      break;
    default:
      break;
  }
  st.status = mode === 'skip' ? 'skipped' : 'done';
  st.endedAt = ctx.now.toISOString();
  em.pub('STEP_CLOSED', { stepIndex: st.idx, skipped: mode === 'skip' });
}

function advance(s: GameState, ctx: Ctx, em: Emitter, mode: 'resolve' | 'skip') {
  const st = currentStep(s);
  if (!st) return;
  if (st.kind === 'NIGHT' && nightHeld(s, ctx, em)) return;
  if (st.kind === 'ENDGAME_DECISION') {
    if (s.endgame && !s.endgame.result) settleEndgame(s, ctx, em);
    const decision = s.endgame?.result?.decision ?? 'continue';
    closeCurrent(s, ctx, em, 'resolve');
    if (decision === 'end') return finishByRoles(s, 'endgame', ctx, em);
    if (alivePlayers(s).length <= 2) return finishByRoles(s, 'final_two', ctx, em);
    if (s.extraLoops >= s.config.endgame.maxExtraLoops) return finishByRoles(s, 'safety_stop', ctx, em);
    appendLoop(s, st, ctx, em);
  } else {
    closeCurrent(s, ctx, em, mode);
  }
  if (s.status !== 'running') return;
  openStep(s, s.stepIndex + 1, ctx, em);
}

function hostAdvance(s: GameState, ctx: Ctx, em: Emitter) {
  const st = currentStep(s);
  if (!st) return;
  if (inBriefing(s)) return endBriefing(s, ctx, em, 'host');
  if (st.kind === 'MINIGAME' && s.minigame?.stepIdx === st.idx) {
    if (s.minigame.phase === 'trial') return chooseCaptain(s, null, ctx, em);
    if (s.minigame.phase === 'captain') return settleCaptainTeam(s, [], 'random', ctx, em);
  }
  if (st.kind === 'ROUNDTABLE' && s.roundtable) {
    const rt = s.roundtable;
    switch (rt.phase) {
      case 'debate':
        return openVoting(s, em);
      case 'voting':
        return closeVoting(s, ctx, em);
      case 'awaiting_reveal':
        return startReveal(s, ctx, em);
      case 'revealing':
        return fail('The reveal is in progress.');
      case 'farewell':
        return revealBanishedRole(s, ctx, em, 'host');
      case 'done':
        return advance(s, ctx, em, 'resolve');
    }
  }
  if (st.kind === 'MORNING' && s.morning?.stepIdx === st.idx && s.morning.announced === false) return announceMorning(s, ctx, em);
  if (st.kind === 'ENDGAME_DECISION' && s.endgame && !s.endgame.result) {
    if (s.endgame.phase === 'intro') return openEndgameVoting(s, ctx, em);
    if (s.endgame.phase === 'revealing') return s.endgame.revealVoterIds ? revealNextEndgameChoice(s, ctx, em, 'host') : settleEndgame(s, ctx, em);
    return closeEndgame(s, ctx, em);
  }
  if (st.kind === 'FINALE') fail('The game is over.');
  return advance(s, ctx, em, 'resolve');
}

/** The host's button during the endgame reveal: light the current player's flame for them. */
function endgameRevealLabel(s: GameState): string {
  const eg = s.endgame!;
  const next = eg.revealVoterIds?.[eg.revealShown ?? 0];
  if (!next) return 'Skip to the verdict';
  return `Reveal ${player(s, next)?.name ?? 'their'}’s choice now`;
}

/** Label for the host's single Advance button (derived from public info only). */
export function advanceLabel(s: GameState): string | null {
  if (s.status !== 'running') return null;
  const st = currentStep(s);
  if (!st) return null;
  if (inBriefing(s)) return st.kind === 'MINIGAME' ? 'Start the mission now' : 'Start the round table now';
  if (st.kind === 'MINIGAME' && s.minigame?.stepIdx === st.idx && s.minigame.phase === 'trial') return 'Skip the trial (random teams)';
  if (st.kind === 'MINIGAME' && s.minigame?.stepIdx === st.idx && s.minigame.phase === 'captain') return 'Fill the captain’s team at random';
  if (st.kind === 'NIGHT' && s.night?.stepIdx === st.idx && s.night.dinner && !s.night.ended) return 'Dinner’s over: resume the game';
  if (st.kind === 'ROUNDTABLE' && s.roundtable) {
    return { briefing: null, debate: 'Open voting', voting: 'Close voting', awaiting_reveal: 'Start the reveal', revealing: null, farewell: 'Reveal their role now', done: 'Continue to the next step' }[
      s.roundtable.phase
    ];
  }
  if (st.kind === 'ENDGAME_DECISION' && s.endgame && !s.endgame.result)
    return s.endgame.phase === 'intro' ? 'Open the endgame vote' : s.endgame.phase === 'revealing' ? endgameRevealLabel(s) : 'Close the endgame vote';
  if (st.kind === 'MORNING' && s.morning?.stepIdx === st.idx && s.morning.announced === false) return 'Announce the news now';
  if (st.kind === 'FINALE') return null;
  return 'Continue to the next step';
}

function shiftTimers(s: GameState, delta: number) {
  const shift = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + delta).toISOString() : iso);
  s.stepClosesAt = shift(s.stepClosesAt);
  if (s.roundtable) {
    s.roundtable.votingOpensAt = shift(s.roundtable.votingOpensAt);
    s.roundtable.revealNextAt = shift(s.roundtable.revealNextAt);
    if (s.roundtable.briefingEndsAt) s.roundtable.briefingEndsAt = shift(s.roundtable.briefingEndsAt);
    if (s.roundtable.revealRoleAt) s.roundtable.revealRoleAt = shift(s.roundtable.revealRoleAt);
  }
  if (s.morning?.announceAt) s.morning.announceAt = shift(s.morning.announceAt);
  if (s.minigame?.briefingEndsAt) s.minigame.briefingEndsAt = shift(s.minigame.briefingEndsAt);
  if (s.minigame?.captainEndsAt) s.minigame.captainEndsAt = shift(s.minigame.captainEndsAt);
  if (s.endgame) {
    if (s.endgame.votingOpensAt) s.endgame.votingOpensAt = shift(s.endgame.votingOpensAt);
    if (s.endgame.revealNextAt) s.endgame.revealNextAt = shift(s.endgame.revealNextAt);
  }
  for (const o of s.offers) if (o.status === 'pending') o.expiresAt = shift(o.expiresAt);
}

// ---------------------------------------------------------------------------
// In-person ploys (section 12): buzz cards and secret missions
// ---------------------------------------------------------------------------

function syncBuzz(s: GameState, ctx: Ctx, em: Emitter, reason: string, card: string | null) {
  s.lastBuzz = { id: nextId(s, 'z'), at: ctx.now.toISOString(), card };
  em.pub('SYNC_BUZZ', { at: ctx.now.toISOString(), reason, card });
}

// ---------------------------------------------------------------------------
// Advantages: mission shields and secret missions (replace the coin pot)
// ---------------------------------------------------------------------------

/** Games saved before the advantages existed have no block in their stored config. */
function advantagesOf(s: GameState): GameConfigT['advantages'] {
  return (s.config as Partial<GameConfigT>).advantages ?? { shields: true, secretMissions: true, shortlist: false };
}

// ---------------------------------------------------------------------------
// The murder shortlist: once a game, the winning team of a mission names three
// players. That night only they can be murdered, and shields don't count.
// ---------------------------------------------------------------------------

/**
 * The mission that decides the shortlist: the 3rd mission that has a night after it,
 * or the last such mission if there are fewer than three (short one-evening games).
 * Uses the public plan only.
 */
export function shortlistMissionIdx(s: GameState): number | null {
  if (!advantagesOf(s).shortlist) return null;
  if (s.shortlist) return s.shortlist.missionStepIdx;
  const nights = s.steps.filter((x) => x.kind === 'NIGHT').map((x) => x.idx);
  const lastNight = nights.length ? Math.max(...nights) : -1;
  const candidates = s.steps.filter((x) => x.kind === 'MINIGAME' && x.idx < lastNight && x.status !== 'skipped').map((x) => x.idx);
  if (candidates.length === 0) return null;
  return candidates[Math.min(2, candidates.length - 1)]!;
}

export function isShortlistMission(s: GameState, stepIdx: number): boolean {
  return shortlistMissionIdx(s) === stepIdx && (!s.shortlist || s.shortlist.missionStepIdx === stepIdx);
}

function startShortlist(s: GameState, teamId: string, em: Emitter) {
  if (s.shortlist) return;
  const team = s.minigame?.teams.find((t) => t.id === teamId);
  const memberIds = (team?.memberIds ?? []).filter((id) => isAlive(player(s, id)!));
  if (!team || memberIds.length === 0) return;
  s.shortlist = {
    missionStepIdx: s.minigame!.stepIdx,
    teamId,
    teamName: team.name,
    memberIds,
    picks: {},
    status: 'choosing',
    names: null,
    method: null,
    nightStepIdx: null,
  };
  em.pub('SHORTLIST_STARTED', { stepIndex: s.minigame!.stepIdx, teamId, memberIds });
}

function shortlistSize(s: GameState): number {
  return Math.min(3, alivePlayers(s).length);
}

function submitShortlist(s: GameState, a: PlayerState, targetIds: string[], em: Emitter) {
  const sl = s.shortlist;
  if (!sl || sl.status !== 'choosing') fail('There is no murder shortlist to choose right now.');
  if (!sl!.memberIds.includes(a.id) || !isAlive(a)) fail('Only the winning team chooses the murder shortlist.', 403);
  const ids = [...new Set(targetIds)];
  if (ids.length !== targetIds.length) fail('Pick three different players.', 400);
  if (ids.length > shortlistSize(s)) fail('Pick at most three players.', 400);
  for (const id of ids) {
    const t = player(s, id);
    if (!t || !isAlive(t)) fail('That player cannot be chosen.', 400);
  }
  sl!.picks[a.id] = ids;
  em.players('SHORTLIST_PICK', sl!.memberIds, { playerId: a.id, targetIds: ids });
  const voters = sl!.memberIds.filter((id) => isAlive(player(s, id)!));
  const key = (x: string[] | undefined) => (x && x.length === shortlistSize(s) ? [...x].sort().join(',') : null);
  const first = key(sl!.picks[voters[0]!]);
  if (first && voters.every((id) => key(sl!.picks[id]) === first)) setShortlist(s, [...sl!.picks[voters[0]!]!], 'agreed', em);
}

function setShortlist(s: GameState, names: string[], method: 'agreed' | 'fallback', em: Emitter) {
  const sl = s.shortlist!;
  sl.names = names;
  sl.method = method;
  sl.status = 'set';
  em.pub('SHORTLIST_SET', { names, method });
}

/** At nightfall a shortlist still being argued over is settled by the most-picked names. */
function settleShortlistAtNightfall(s: GameState, nightIdx: number, ctx: Ctx, em: Emitter) {
  const sl = s.shortlist;
  if (!sl) return;
  if (sl.status === 'choosing') {
    const count: Record<string, number> = {};
    for (const id of sl.memberIds) for (const t of sl.picks[id] ?? []) if (isAlive(player(s, t)!)) count[t] = (count[t] ?? 0) + 1;
    const n = shortlistSize(s);
    // Ties and empty slots are drawn at random from living players (never by role, which would leak).
    const ranked = shuffle(Object.keys(count), ctx.rng).sort((x, y) => count[y]! - count[x]!);
    const names = ranked.slice(0, n);
    const rest = shuffle(alivePlayers(s).map((p) => p.id).filter((id) => !names.includes(id)), ctx.rng);
    while (names.length < n && rest.length) names.push(rest.shift()!);
    setShortlist(s, names, 'fallback', em);
  }
  if (sl.status === 'set' && sl.nightStepIdx === null) sl.nightStepIdx = nightIdx;
}

export function shortlistTonight(s: GameState): boolean {
  const sl = s.shortlist;
  return !!sl && sl.status === 'set' && !!s.night && sl.nightStepIdx === s.night.stepIdx && currentStep(s)?.kind === 'NIGHT';
}

/** Who the traitors may murder now: living faithful, narrowed to the shortlist on its night (unless none of them is faithful). */
export function murderTargets(s: GameState): string[] {
  const all = aliveFaithfulIds(s);
  if (!shortlistTonight(s)) return all;
  const names = new Set(s.shortlist!.names ?? []);
  const narrowed = all.filter((id) => names.has(id));
  return narrowed.length ? narrowed : all;
}

/**
 * Everyone gets a secret mission when the first mission starts (so having one
 * proves nothing); about half also get a second at a later mission. Nobody
 * gets more than two.
 */
function planSecretMissions(s: GameState, ctx: Ctx) {
  if (!advantagesOf(s).secretMissions) return;
  const end = s.steps.findIndex((x) => x.kind === 'ENDGAME_DECISION');
  const deals = s.steps.slice(0, end === -1 ? undefined : end).filter((x) => x.kind === 'MINIGAME').length;
  if (deals === 0) return;
  const plan: Record<string, number[]> = {};
  for (const p of s.players.filter(isAlive)) {
    plan[p.id] = deals > 1 && ctx.rng.int(2) === 0 ? [0, 1 + ctx.rng.int(deals - 1)] : [0];
  }
  s.secretPlan = plan;
  s.missionDeals = 0;
  s.secretTasks = [];
}

const TASK_WEIGHTS: Array<[SecretTaskKind, number]> = [
  ['team_win', 2],
  ['vote_for', 2],
  ['rally', 2],
  ['shun', 1],
  ['match', 1],
  ['few_votes', 1],
];

/** Hand out the secret missions scheduled for this mission (called just after it starts). */
function dealSecretMissions(s: GameState, st: StepState, ctx: Ctx, em: Emitter) {
  const k = s.missionDeals ?? 0;
  s.missionDeals = k + 1;
  if (!s.secretPlan || !advantagesOf(s).secretMissions) return;
  const next = s.steps.slice(st.idx + 1).find((x) => x.kind === 'ROUNDTABLE' || x.kind === 'NIGHT' || x.kind === 'ENDGAME_DECISION' || x.kind === 'MINIGAME');
  const roundtableNext = next?.kind === 'ROUNDTABLE';
  let dealt = 0;
  for (const p of s.players.filter(isAlive)) {
    if (!s.secretPlan[p.id]?.includes(k)) continue;
    const task = makeSecretTask(s, p, st.idx, roundtableNext, ctx);
    if (!task) continue;
    s.secretTasks = [...(s.secretTasks ?? []), task];
    em.players('SECRET_MISSION_ASSIGNED', [p.id], { missionId: task.id });
    dealt++;
  }
  if (k === 0 && dealt > 0) {
    em.pub('SECRET_MISSIONS_DEALT', {});
    syncBuzz(s, ctx, em, 'secret_missions', 'Everyone has a secret mission. Check your phone.');
  }
}

function makeSecretTask(s: GameState, p: PlayerState, stepIdx: number, roundtableNext: boolean, ctx: Ctx): SecretTask | null {
  const traitor = roleOf(s, p.id) === 'traitor';
  const others = s.players.filter((x) => isAlive(x) && x.id !== p.id);
  // Traitors are never asked to push votes onto a fellow traitor.
  const pushTargets = traitor ? others.filter((x) => roleOf(s, x.id) !== 'traitor') : others;
  const onTeam = !!s.minigame?.teams.some((t) => t.memberIds.includes(p.id));
  const kinds = TASK_WEIGHTS.filter(([kind]) => {
    if (kind === 'team_win') return onTeam;
    if (!roundtableNext) return false;
    if (kind === 'vote_for' || kind === 'rally') return pushTargets.length > 0;
    return kind === 'few_votes' || others.length > 0;
  });
  if (kinds.length === 0) return null;
  const total = kinds.reduce((a, [, w]) => a + w, 0);
  let roll = ctx.rng.int(total);
  const kind = kinds.find(([, w]) => (roll -= w) < 0)![0];
  const pickFrom = (list: PlayerState[]) => list[ctx.rng.int(list.length)]!;
  const target = kind === 'vote_for' || kind === 'rally' ? pickFrom(pushTargets) : kind === 'shun' || kind === 'match' ? pickFrom(others) : null;
  const need = rallyNeed(s);
  const text: Record<SecretTaskKind, string> = {
    team_win: 'Make sure your team wins this mission.',
    vote_for: `At the next round table, vote to banish ${target?.name}.`,
    rally: `At the next round table, get at least ${need} people to vote for ${target?.name}.`,
    shun: `Make sure nobody votes for ${target?.name} at the next round table.`,
    match: `At the next round table, vote for the same person as ${target?.name}.`,
    few_votes: 'Get no more than one vote against you at the next round table.',
  };
  return {
    id: nextId(s, 'sm'),
    playerId: p.id,
    kind,
    targetId: target?.id ?? null,
    checkAt: kind === 'team_win' ? 'MINIGAME' : 'ROUNDTABLE',
    text: text[kind],
    dealtAtStep: stepIdx,
    status: 'active',
    reward: null,
    resolvedAt: null,
  };
}

/** Votes a "rally" mission needs: a quarter of the living, at least 2. */
function rallyNeed(s: GameState) {
  return Math.max(2, Math.ceil(alivePlayers(s).length / 4));
}

/** Check every open secret mission that waits on this kind of step, and pay out rewards. */
function checkSecretMissions(s: GameState, at: 'MINIGAME' | 'ROUNDTABLE', ctx: Ctx, em: Emitter) {
  const open = (s.secretTasks ?? []).filter((t) => t.status === 'active' && t.checkAt === at);
  if (open.length === 0) return;
  const votes = at === 'ROUNDTABLE' ? (s.roundtable?.rounds[0]?.votes ?? {}) : {};
  const voted = Object.values(votes).some((v) => v);
  const against = (id: string | null) => Object.values(votes).filter((v) => v === id).length;
  const mg = s.minigame;
  const winner = at === 'MINIGAME' && mg?.result ? mg.result.winnerTeamId : null;
  for (const t of open) {
    const p = player(s, t.playerId);
    let ok = false;
    if (p && isAlive(p)) {
      switch (t.kind) {
        case 'team_win':
          ok = !!winner && !!mg?.teams.find((x) => x.id === winner)?.memberIds.includes(t.playerId);
          break;
        case 'vote_for':
          ok = !!t.targetId && votes[t.playerId] === t.targetId;
          break;
        case 'rally':
          ok = against(t.targetId) >= rallyNeed(s);
          break;
        case 'shun':
          ok = voted && against(t.targetId) === 0;
          break;
        case 'match':
          ok = !!votes[t.playerId] && votes[t.playerId] === (t.targetId ? votes[t.targetId] : undefined);
          break;
        case 'few_votes':
          ok = voted && against(t.playerId) <= 1;
          break;
      }
    }
    t.status = ok ? 'succeeded' : 'failed';
    t.resolvedAt = ctx.now.toISOString();
    if (ok) t.reward = roleOf(s, t.playerId) === 'traitor' ? shieldIntel(s) : traitorClue(s, t.playerId, at, ctx);
    em.players('SECRET_MISSION_RESOLVED', [t.playerId], { missionId: t.id, success: ok });
  }
}

/** A true clue about one living traitor, for a Faithful who completed a secret mission. */
function traitorClue(s: GameState, recipientId: string, at: 'MINIGAME' | 'ROUNDTABLE', ctx: Ctx): string {
  const traitors = aliveTraitorIds(s).filter((id) => id !== recipientId);
  if (traitors.length === 0) return 'The castle feels oddly safe. Not a traitor in sight.';
  const t = traitors[ctx.rng.int(traitors.length)]!;
  const name = (id: string) => player(s, id)?.name ?? 'someone';
  const options: string[] = [];
  const vote = s.roundtable?.rounds[0]?.votes[t];
  if (vote) options.push(`A traitor voted for ${name(vote)} at the ${at === 'ROUNDTABLE' ? 'round table just now' : 'last round table'}.`);
  const team = s.minigame?.teams.find((x) => x.memberIds.includes(t));
  if (team) options.push(`A traitor was on the ${team.name} in the last mission.`);
  const rest = shuffle(
    alivePlayers(s)
      .map((p) => p.id)
      .filter((id) => id !== t && id !== recipientId),
    ctx.rng,
  ).slice(0, 2);
  const group = shuffle([t, ...rest], ctx.rng).map(name);
  options.push(group.length === 3 ? `At least one of ${group[0]}, ${group[1]} and ${group[2]} is a traitor.` : `At least one of ${group.join(' and ')} is a traitor.`);
  return `Clue: ${options[ctx.rng.int(options.length)]!}`;
}

/** Shield intel, for a traitor who completed a secret mission. */
function shieldIntel(s: GameState): string {
  const holders = (s.shields ?? []).map((x) => player(s, x.playerId)).filter((p) => p && isAlive(p)) as PlayerState[];
  if (holders.length === 0) return 'Intel: nobody holds a shield right now.';
  const names = holders.map((p) => p.name);
  return `Intel: ${names.length === 1 ? `${names[0]} holds a shield` : `${names.join(' and ')} hold shields`} until the next night is over.`;
}

/**
 * The winning team: the best-scoring team that succeeded. A tie on score goes to
 * the team that finished first; only if that is also equal is it drawn at random.
 */
export function missionWinner(
  teams: Array<{ teamId: string; success: boolean; score: number; finishedAt?: string | null }>,
  ctx: Ctx,
): { teamId: string; tiebreak: { tiedIds: string[]; by: 'time' | 'random' } | null } | null {
  const ok = teams.filter((t) => t.success);
  if (ok.length === 0) return null;
  const best = Math.max(...ok.map((t) => t.score));
  const top = ok.filter((t) => t.score === best);
  if (top.length === 1) return { teamId: top[0]!.teamId, tiebreak: null };
  const when = (t: (typeof top)[number]) => (t.finishedAt ? new Date(t.finishedAt).getTime() : Infinity);
  const first = Math.min(...top.map(when));
  const fastest = top.filter((t) => when(t) === first);
  const tiedIds = top.map((t) => t.teamId);
  if (fastest.length === 1 && first !== Infinity) return { teamId: fastest[0]!.teamId, tiebreak: { tiedIds, by: 'time' } };
  return { teamId: fastest[ctx.rng.int(fastest.length)]!.teamId, tiebreak: { tiedIds, by: 'random' } };
}

/** One random living member of the winning team gets a secret shield. */
function awardShield(s: GameState, teamId: string, stepIdx: number, ctx: Ctx, em: Emitter) {
  if (!advantagesOf(s).shields) return;
  const team = s.minigame?.teams.find((t) => t.id === teamId);
  const held = new Set((s.shields ?? []).map((x) => x.playerId));
  const candidates = (team?.memberIds ?? []).filter((id) => isAlive(player(s, id)!) && !held.has(id));
  if (candidates.length === 0) return;
  const holder = candidates[ctx.rng.int(candidates.length)]!;
  s.shields = [...(s.shields ?? []), { playerId: holder, grantedAtStep: stepIdx }];
  em.pub('SHIELD_AWARDED', { stepIndex: stepIdx, teamId });
  em.players('SHIELD_GRANTED', [holder], { stepIndex: stepIdx });
}

// ---------------------------------------------------------------------------
// Live plan editing (section 18, M3): the host rewrites the upcoming steps.
// ---------------------------------------------------------------------------

const EDITABLE = new Set(['MINIGAME', 'ROUNDTABLE', 'NIGHT', 'MORNING', 'ENDGAME_DECISION']);

function editPlan(
  s: GameState,
  specs: Array<{ keep?: number; kind?: string; day?: number; module?: string | null }>,
  ctx: Ctx,
  em: Emitter,
) {
  const cur = currentStep(s);
  if (!cur) fail('Nothing to edit.');
  if (cur!.kind === 'FINALE') fail('The game is over.');
  const head = s.steps.slice(0, s.stepIndex + 1);
  const pending = new Map(s.steps.slice(s.stepIndex + 1).filter((x) => x.status === 'pending').map((x) => [x.idx, x]));
  const used = new Set<number>();
  const oneDay = s.config.days === 1;
  let prev: PlanStep = cur!;
  let lastModule = [...head].reverse().find((x) => x.kind === 'MINIGAME')?.module ?? null;
  const tail: PlanStep[] = [];
  for (const sp of specs) {
    let step: PlanStep;
    if (sp.keep !== undefined) {
      const old = pending.get(sp.keep);
      if (!old || used.has(sp.keep)) fail('The plan changed. Open the editor again.');
      used.add(sp.keep);
      step = { kind: old!.kind, day: old!.day, round: old!.round, module: old!.module, variant: old!.variant, recruitNight: old!.recruitNight };
    } else {
      if (!sp.kind || !EDITABLE.has(sp.kind)) fail('You can only add missions, round tables, nights, mornings and the endgame.');
      step = {
        kind: sp.kind as PlanStep['kind'],
        day: prev.day,
        round: prev.round,
        module: null,
        variant: sp.kind === 'MORNING' && oneDay ? 'dawn' : null,
        recruitNight: false,
      };
    }
    if (sp.day !== undefined && !oneDay) step.day = sp.day;
    if (step.kind === 'MINIGAME') {
      if (sp.module && AVAILABLE_MODULES.includes(sp.module)) step.module = sp.module;
      else if (sp.keep === undefined || sp.module === null) step.module = shuffleMissions([{ ...step, module: null }], s.config, ctx, lastModule)[0]!.module;
      lastModule = step.module;
    }
    tail.push(step);
    prev = step;
  }
  if (oneDay) {
    // Renumber rounds: each mission starts a new round.
    let round = cur!.round ?? 1;
    for (const st of tail) {
      if (st.kind === 'MINIGAME') round += 1;
      st.round = round;
    }
  }
  const full: PlanStep[] = [...head, ...tail];
  const errors = validatePlan(full);
  if (errors.length) fail(errors.map((e) => e.message).join(' '));
  // Role-blind viability: uses the public traitor count, never who is left.
  const v = checkViability(tail, s.players.filter(isAlive).length, s.traitorCount ?? 1, { returns: returnsOn(s.config) && !s.returned });
  const blocking = v.warnings.filter((w) => w.blocking && w.code === 'few_survivors');
  if (blocking.length) fail(blocking.map((w) => w.message).join(' '));
  s.steps = [...s.steps.slice(0, s.stepIndex + 1), ...tail.map((p, i) => ({ ...p, idx: s.stepIndex + 1 + i, status: 'pending' as const, startedAt: null, endedAt: null }))];
  em.pub('PLAN_EDITED', { from: s.stepIndex + 1, kinds: tail.map((p) => p.kind) });
}

/** Config as seen by the clock: a host speed-up behaves like rehearsal pacing. */
function timing(s: GameState): GameConfigT {
  const speed = s.speed ?? 1;
  if (speed <= 1) return s.config;
  const base = s.config.rehearsal.enabled ? s.config.rehearsal.speed : 1;
  return { ...s.config, rehearsal: { enabled: true, speed: base * speed } };
}

/** Host clock acceleration: rescale every running timer by old/new speed. */
function setSpeed(s: GameState, speed: number, ctx: Ctx, em: Emitter) {
  const old = s.speed ?? 1;
  if (speed === old) return;
  const now = ctx.now.getTime();
  const scale = (iso: string | null) => (iso === null ? null : new Date(now + (Math.max(0, new Date(iso).getTime() - now) * old) / speed).toISOString());
  // The running step keeps at least its floor, so speeding up mid-night never ends it before traitors can pick.
  const kind = currentStep(s)?.kind;
  if (s.stepClosesAt && kind && speed > old) {
    const left = Math.max(0, new Date(s.stepClosesAt).getTime() - now);
    const ms = spedUp(left / 60_000, speed / old, floorMinutes(kind)) * 60_000;
    s.stepClosesAt = new Date(now + ms).toISOString();
  } else s.stepClosesAt = scale(s.stepClosesAt);
  if (s.roundtable && currentStep(s)?.kind === 'ROUNDTABLE') {
    s.roundtable.votingOpensAt = scale(s.roundtable.votingOpensAt);
    if (s.roundtable.briefingEndsAt) s.roundtable.briefingEndsAt = scale(s.roundtable.briefingEndsAt);
    if (s.roundtable.revealRoleAt) s.roundtable.revealRoleAt = scale(s.roundtable.revealRoleAt);
  }
  if (s.minigame?.briefingEndsAt) s.minigame.briefingEndsAt = scale(s.minigame.briefingEndsAt);
  if (s.endgame?.votingOpensAt && currentStep(s)?.kind === 'ENDGAME_DECISION') s.endgame.votingOpensAt = scale(s.endgame.votingOpensAt);
  for (const o of s.offers) if (o.status === 'pending') o.expiresAt = scale(o.expiresAt);
  s.speed = speed;
  em.pub('SPEED_CHANGED', { speed, closesAt: s.stepClosesAt });
}

/**
 * Random mission draw (miniGames.shuffle): deal from a shuffled bag of the
 * pool, never the same mission twice in a row. Days the host customised in
 * planOverrides keep their missions.
 */
function shuffleMissions(plan: PlanStep[], config: GameConfigT, ctx: Ctx, last: string | null = null): PlanStep[] {
  const pool = [...new Set(config.miniGames.pool.filter((m) => AVAILABLE_MODULES.includes(m)))];
  if (pool.length === 0) return plan;
  const fixedDays = new Set(Object.keys(config.planOverrides ?? {}).map(Number));
  let bag: string[] = [];
  let prev = last;
  return plan.map((p) => {
    if (p.kind !== 'MINIGAME' || (fixedDays.has(p.day) && p.module)) {
      if (p.kind === 'MINIGAME') prev = p.module;
      return p;
    }
    if (bag.length === 0) bag = shuffleList(pool, ctx.rng);
    let i = bag.findIndex((m) => m !== prev);
    if (i === -1) i = 0;
    const module = bag.splice(i, 1)[0]!;
    prev = module;
    return { ...p, module };
  });
}

function bumpDeadline(s: GameState, ctx: Ctx, ms: number) {
  // Player-paced round tables and endgames have no clock: the players move them on.
  const kind = currentStep(s)?.kind;
  if (paced(s) && kind !== 'MINIGAME' && kind !== 'NIGHT') return;
  const min = ctx.now.getTime() + ms;
  const cur = s.stepClosesAt ? new Date(s.stepClosesAt).getTime() : 0;
  if (cur < min) s.stepClosesAt = new Date(min).toISOString();
}

/** Voting to continue goes straight to another banishment, then another endgame vote (no mission in between). */
function appendLoop(s: GameState, after: StepState, _ctx: Ctx, em: Emitter) {
  const round = after.round !== null ? after.round + 1 : null;
  const withModules: PlanStep[] = [
    { kind: 'ROUNDTABLE', day: after.day, round, module: null, variant: null, recruitNight: false },
    { kind: 'ENDGAME_DECISION', day: after.day, round, module: null, variant: null, recruitNight: false },
  ];
  const start = s.steps.length;
  withModules.forEach((p, i) => s.steps.push({ ...p, idx: start + i, status: 'pending', startedAt: null, endedAt: null }));
  s.extraLoops += 1;
  em.pub('LOOP_APPENDED', { loop: s.extraLoops, steps: withModules.map((p) => p.kind) });
}

// ---------------------------------------------------------------------------
// Endings
// ---------------------------------------------------------------------------

function checkEarlyEnd(s: GameState, ctx: Ctx, em: Emitter): boolean {
  if (s.status !== 'running' && s.status !== 'paused') return false;
  // In the endgame nothing ends the game by itself: not even the last traitor going. Only a
  // unanimous vote to end, or being down to two, does (and roles stay secret until then).
  if (inEndgame(s)) return false;
  const t = aliveTraitorIds(s).length;
  const f = aliveFaithfulIds(s).length;
  if (t === 0) {
    if (s.config.endgame.onAllTraitorsEliminated === 'end') {
      finish(s, 'faithful', 'all_traitors_gone', ctx, em);
      return true;
    }
    s.gamesOnly = true;
    return false;
  }
  if (f === 0) {
    finish(s, 'traitors', 'no_faithful_left', ctx, em);
    return true;
  }
  if (s.config.endgame.parityWin && t >= f) {
    finish(s, 'traitors', 'parity', ctx, em);
    return true;
  }
  return false;
}

function finishByRoles(s: GameState, reason: string, ctx: Ctx, em: Emitter) {
  finish(s, aliveTraitorIds(s).length > 0 ? 'traitors' : 'faithful', reason, ctx, em);
}

function finish(s: GameState, winner: 'faithful' | 'traitors', reason: string, ctx: Ctx, em: Emitter) {
  if (s.status === 'finished') return;
  const cur = currentStep(s);
  if (cur && cur.status === 'active') {
    if (cur.kind === 'MINIGAME') finishMinigame(s, ctx, em);
    cur.status = 'done';
    cur.endedAt = ctx.now.toISOString();
    em.pub('STEP_CLOSED', { stepIndex: cur.idx, skipped: false });
  }
  const last = s.steps[s.steps.length - 1];
  for (const x of s.steps) {
    if (x.status === 'pending') {
      x.status = 'skipped';
      x.endedAt = ctx.now.toISOString();
    }
  }
  const finaleIdx = s.steps.length;
  s.steps.push({
    kind: 'FINALE',
    day: cur?.day ?? last?.day ?? 1,
    round: cur?.round ?? null,
    module: null,
    variant: null,
    recruitNight: false,
    idx: finaleIdx,
    status: 'active',
    startedAt: ctx.now.toISOString(),
    endedAt: null,
  });
  s.stepIndex = finaleIdx;
  s.stepOpenedAt = ctx.now.toISOString();
  s.stepClosesAt = null;
  s.status = 'finished';
  s.pausedAt = null;
  s.finishedAt = ctx.now.toISOString();
  for (const o of s.offers) if (o.status === 'pending') o.status = 'void';

  const winners = (winner === 'faithful' ? aliveFaithfulIds(s) : aliveTraitorIds(s)).slice();
  s.outcome = { winner, reason, winners };
  em.pub('STEP_OPENED', { stepIndex: finaleIdx, kind: 'FINALE', day: s.steps[finaleIdx]!.day, round: null, closesAt: null });
  em.pub('GAME_FINISHED', {
    winner,
    reason,
    winners,
    roles: Object.fromEntries(Object.entries(s.roles).map(([id, r]) => [id, { ...r }])),
    commitment: s.commitment,
  });
}

// ---------------------------------------------------------------------------
// Roundtable (section 3.3)
// ---------------------------------------------------------------------------

function newRound(round: number, allowedTargets: string[] | null): VoteRound {
  return { round, allowedTargets, votes: {}, status: 'open', revealOrder: null, revealShown: 0, tally: null, tied: null };
}

function openVoting(s: GameState, em: Emitter) {
  const rt = s.roundtable!;
  if (rt.phase !== 'debate') return;
  rt.phase = 'voting';
  em.pub('VOTING_OPENED', { round: rt.rounds[rt.rounds.length - 1]!.round });
}

function castVote(s: GameState, a: PlayerState, round: number, targetId: string | null, ctx: Ctx, em: Emitter) {
  const st = currentStep(s);
  const rt = s.roundtable;
  if (st?.kind !== 'ROUNDTABLE' || !rt) fail('There is no vote right now.');
  if (rt!.phase !== 'voting') fail('Voting is not open.');
  const r = rt!.rounds[rt!.rounds.length - 1]!;
  if (r.round !== round) fail('That vote round has closed.');
  if (!isAlive(a)) fail('Only living players can vote.', 403);
  if (a.id in r.votes) fail('Your vote is locked in.');
  if (targetId === null) {
    if (!s.config.voting.allowAbstain) fail('You must choose someone.', 400);
  } else {
    const t = player(s, targetId);
    if (!t || !isAlive(t)) fail('That player cannot be voted for.', 400);
    if (targetId === a.id) fail('You cannot vote for yourself.', 400);
    if (r.allowedTargets && !r.allowedTargets.includes(targetId)) fail('In the revote you may only vote for the tied players.', 400);
  }
  r.votes[a.id] = targetId;
  if (a.inactive) a.inactive = false;
  em.system('VOTE_CAST', { round: r.round, voterId: a.id, targetId });
  em.pub('VOTE_PROGRESS', { round: r.round, votedIds: Object.keys(r.votes) });
  maybeAutoClose(s, ctx, em);
}

function maybeAutoClose(s: GameState, ctx: Ctx, em: Emitter) {
  if (s.status !== 'running') return;
  const st = currentStep(s);
  const eligible = eligibleVoterIds(s);
  if (st?.kind === 'ROUNDTABLE' && s.roundtable?.phase === 'voting' && s.config.voting.autoCloseWhenAllVoted) {
    const r = s.roundtable.rounds[s.roundtable.rounds.length - 1]!;
    if (eligible.length > 0 && eligible.every((id) => id in r.votes)) {
      closeVoting(s, ctx, em);
      // Player-paced: once everyone has locked in, the votes are revealed straight away.
      if (paced(s)) startReveal(s, ctx, em);
    }
  }
  if (st?.kind === 'ENDGAME_DECISION' && s.endgame && !s.endgame.result && s.config.voting.autoCloseWhenAllVoted) {
    if (eligible.length > 0 && eligible.every((id) => id in s.endgame!.votes)) closeEndgame(s, ctx, em);
  }
}

function closeVoting(s: GameState, ctx: Ctx, em: Emitter) {
  const rt = s.roundtable!;
  if (rt.phase === 'debate') openVoting(s, em);
  if (rt.phase !== 'voting') return;
  const r = rt.rounds[rt.rounds.length - 1]!;
  r.status = 'closed';
  const tally: Record<string, number> = {};
  for (const [voter, target] of Object.entries(r.votes)) {
    const vp = player(s, voter);
    const tp = target ? player(s, target) : null;
    if (!vp || !isAlive(vp)) continue;
    if (tp && isAlive(tp)) tally[tp.id] = (tally[tp.id] ?? 0) + 1;
  }
  const max = Math.max(0, ...Object.values(tally));
  r.tally = tally;
  r.tied = max > 0 ? Object.keys(tally).filter((id) => tally[id] === max) : [];
  r.revealOrder = shuffle(
    Object.entries(r.votes)
      .filter(([voter]) => isAlive(player(s, voter)!))
      .map(([voterId, targetId]) => ({ voterId, targetId })),
    ctx.rng,
  );
  rt.phase = 'awaiting_reveal';
  em.pub('VOTING_CLOSED', { round: r.round, votedIds: Object.keys(r.votes), total: r.revealOrder.length });
}


function startReveal(s: GameState, ctx: Ctx, em: Emitter) {
  const rt = s.roundtable!;
  if (rt.phase !== 'awaiting_reveal') return;
  const r = rt.rounds[rt.rounds.length - 1]!;
  rt.phase = 'revealing';
  rt.revealNextAt = new Date(ctx.now.getTime() + Math.min(1500, s.config.voting.revealPacingMs)).toISOString();
  em.pub('REVEAL_STARTED', { round: r.round, total: r.revealOrder?.length ?? 0 });
  tickReveal(s, ctx, em);
}

function tickReveal(s: GameState, ctx: Ctx, em: Emitter) {
  const rt = s.roundtable;
  let guard = 0;
  while (rt && rt.phase === 'revealing' && rt.revealNextAt && ctx.now.getTime() >= new Date(rt.revealNextAt).getTime() && guard++ < 100) {
    const r = rt.rounds[rt.rounds.length - 1]!;
    const order = r.revealOrder ?? [];
    if (r.revealShown < order.length) {
      const v = order[r.revealShown]!;
      r.revealShown += 1;
      em.pub('VOTE_REVEALED', { round: r.round, index: r.revealShown, total: order.length, voterId: v.voterId, targetId: v.targetId });
      rt.revealNextAt = new Date(new Date(rt.revealNextAt).getTime() + s.config.voting.revealPacingMs).toISOString();
    } else {
      rt.revealNextAt = null;
      resolveRound(s, ctx, em);
    }
  }
}

function resolveRound(s: GameState, ctx: Ctx, em: Emitter) {
  const rt = s.roundtable!;
  const r = rt.rounds[rt.rounds.length - 1]!;
  const tied = (r.tied ?? []).filter((id) => isAlive(player(s, id)!));
  if (tied.length === 0) {
    rt.phase = 'done';
    rt.outcome = { banishedId: null, method: 'none', role: null };
    em.pub('NO_BANISHMENT', { stepIndex: rt.stepIdx });
    bumpDeadline(s, ctx, 30_000);
    return;
  }
  if (tied.length === 1) return banish(s, tied[0]!, 'plurality', ctx, em);
  if (rt.rounds.length - 1 < s.config.voting.tieBreak.revotes) {
    const next = newRound(r.round + 1, tied);
    rt.rounds.push(next);
    rt.phase = 'voting';
    bumpDeadline(s, ctx, revoteMs(timing(s)));
    em.pub('TIE_REVOTE_STARTED', { round: next.round, tiedIds: tied, closesAt: s.stepClosesAt });
    em.pub('VOTING_OPENED', { round: next.round });
    return;
  }
  const chosen = pick(tied, ctx.rng);
  em.pub('RANDOM_TIEBREAK', { round: r.round, tiedIds: tied, chosenId: chosen });
  banish(s, chosen, 'random', ctx, em);
}

function banish(s: GameState, id: string, method: 'plurality' | 'random', ctx: Ctx, em: Emitter) {
  const rt = s.roundtable!;
  const p = player(s, id)!;
  const role = roleOf(s, id);
  p.status = 'banished';
  p.inactive = false;
  p.eliminatedAtStep = s.stepIndex;
  p.eliminatedBy = 'vote';
  p.eliminatedRole = role;
  voidOffersFor(s, id);
  if (inEndgame(s)) {
    // Endgame banishments keep their secret until the very end.
    p.roleRevealed = false;
    rt.phase = 'done';
    rt.outcome = { banishedId: id, method, role: null, secret: true };
    em.pub('PLAYER_BANISHED', { playerId: id, method, role: null, secret: true });
    bumpDeadline(s, ctx, 30_000);
    return;
  }
  if (role === 'traitor') maybeForceRecruit(s);
  const shown = s.config.voting.revealRoleOnBanish ? role : null;
  if (s.theatre && shown) {
    // Last words first: the banished player reveals who they are (or the timer or host does).
    p.roleRevealed = false;
    rt.phase = 'farewell';
    rt.outcome = { banishedId: id, method, role: null };
    rt.revealRoleAt = paced(s) ? null : new Date(ctx.now.getTime() + Math.max(FAREWELL_MIN_MS, FAREWELL_MS / (s.speed ?? 1))).toISOString();
    em.pub('PLAYER_BANISHED', { playerId: id, method, role: null, revealRoleAt: rt.revealRoleAt });
    if (rt.revealRoleAt) bumpDeadline(s, ctx, new Date(rt.revealRoleAt).getTime() - ctx.now.getTime() + 30_000);
    return;
  }
  rt.phase = 'done';
  rt.outcome = { banishedId: id, method, role: shown };
  em.pub('PLAYER_BANISHED', { playerId: id, method, role: shown });
  bumpDeadline(s, ctx, 30_000);
  checkEarlyEnd(s, ctx, em);
}

const FAREWELL_MS = 30_000;
const FAREWELL_MIN_MS = 10_000;

function revealBanishedRole(s: GameState, ctx: Ctx, em: Emitter, by: 'player' | 'host' | 'time') {
  const rt = s.roundtable;
  if (!rt || rt.phase !== 'farewell' || !rt.outcome?.banishedId) return;
  const p = player(s, rt.outcome.banishedId)!;
  p.roleRevealed = true;
  rt.outcome.role = p.eliminatedRole;
  rt.phase = 'done';
  rt.revealRoleAt = null;
  em.pub('ROLE_REVEALED', { playerId: p.id, role: p.eliminatedRole, by });
  bumpDeadline(s, ctx, 30_000);
  checkEarlyEnd(s, ctx, em);
}

/**
 * A banishment that leaves exactly one traitor before the endgame: that traitor must recruit
 * at the next night. Not once the endgame has begun (no night is left before the endgame
 * vote, or the players have already voted to continue), and not while two or more remain.
 */
/** The knock at the door applies to one-evening games with a dinner night. */
function returnsOn(config: GameConfigT): boolean {
  return config.days === 1 && !!config.singleDay.dinnerNight && config.singleDay.returns;
}

/**
 * The knock at the door. Enough eliminated players come back (at most two) that, with one elimination
 * at each remaining night and round table, four reach the endgame. Faithful ghosts come first, earliest
 * eliminated first; a banished traitor comes back only if there aren't enough Faithful ghosts, and then
 * stays a traitor (they have read the traitors' chat, so they can't be a Faithful who knows everything).
 *
 * A returning Faithful is dealt a role again: a 1 in 3 chance of becoming a traitor, but never two new
 * traitors at once, and only while the traitors stay no more than a third of the players left.
 */
function knockAtTheDoor(s: GameState, idx: number, ctx: Ctx, em: Emitter) {
  if (s.returned || inEndgame(s)) return;
  const live = s.steps.filter((x) => x.status !== 'skipped');
  const need = returnsAt(live, live.findIndex((x) => x.idx === idx), alivePlayers(s).length);
  if (!need) return;
  const ghosts = s.players.filter((p) => (p.status === 'banished' || p.status === 'murdered') && !!s.roles[p.id]);
  const byTime = (a: PlayerState, b: PlayerState) => (a.eliminatedAtStep ?? 0) - (b.eliminatedAtStep ?? 0);
  const wasTraitor = (p: PlayerState) => (p.eliminatedRole ?? roleOf(s, p.id)) === 'traitor';
  const chosen = [...ghosts.filter((p) => !wasTraitor(p)).sort(byTime), ...ghosts.filter(wasTraitor).sort(byTime)].slice(0, need);
  if (!chosen.length) return;

  const aliveAfter = alivePlayers(s).length + chosen.length;
  const traitorsAfter = aliveTraitorIds(s).length + chosen.filter(wasTraitor).length;
  const faithfulBack = chosen.filter((p) => !wasTraitor(p));
  // A new traitor only if none of the others is one, and the traitors stay within a third.
  const mayTurn = !chosen.some(wasTraitor) && (traitorsAfter + 1) * 3 <= aliveAfter;
  let turned: string | null = null;
  if (mayTurn && faithfulBack.length === 1) turned = ctx.rng.int(3) === 0 ? faithfulBack[0]!.id : null;
  if (mayTurn && faithfulBack.length === 2) turned = [null, faithfulBack[0]!.id, faithfulBack[1]!.id][ctx.rng.int(3)]!; // each 1 in 3, never both

  for (const p of chosen) {
    const role = wasTraitor(p) || p.id === turned ? 'traitor' : 'faithful';
    p.status = 'alive';
    p.eliminatedAtStep = null;
    p.eliminatedBy = null;
    p.eliminatedRole = null;
    delete p.roleRevealed;
    s.roles[p.id] = { ...s.roles[p.id]!, role, returnedAtStep: idx };
  }
  s.returned = { stepIdx: idx, ids: chosen.map((p) => p.id) };
  em.pub('GUESTS_RETURNED', { stepIndex: idx, playerIds: chosen.map((p) => p.id) });
  const newTraitors = chosen.filter((p) => roleOf(s, p.id) === 'traitor').map((p) => p.id);
  if (newTraitors.length) em.traitors('TRAITORS_REVEALED_TO_TRAITORS', { traitorIds: aliveTraitorIds(s), returnedIds: newTraitors });
}

function maybeForceRecruit(s: GameState) {
  if (s.config.recruitment.mode !== 'last_traitor') return;
  if (aliveTraitorIds(s).length !== 1 || s.extraLoops > 0) return;
  const later = s.steps.slice(s.stepIndex + 1);
  const night = later.findIndex((x) => x.kind === 'NIGHT');
  const endgame = later.findIndex((x) => x.kind === 'ENDGAME_DECISION');
  if (night < 0 || (endgame >= 0 && endgame < night)) return;
  s.forcedRecruit = { nightStepIdx: later[night]!.idx };
}

// ---------------------------------------------------------------------------
// Discussion before voting, and player-paced gates
// ---------------------------------------------------------------------------

/** The endgame has begun: the first endgame vote has opened. From then on roles stay secret and nothing ends the game early. */
export function inEndgame(s: GameState): boolean {
  return s.steps.some((x) => x.kind === 'ENDGAME_DECISION' && x.idx <= s.stepIndex && (x.status === 'active' || x.status === 'done'));
}

export function paced(s: GameState): boolean {
  return effectiveMode(timing(s)) === 'player_paced';
}

/**
 * Forced discussion before the vote. Timed games: a third of the round table (or of the time
 * left before its deadline); a schedule's own voting time wins if it has one. Player-paced:
 * until everyone taps "I'm ready to begin voting".
 */
function startDiscussion(s: GameState, ctx: Ctx, em: Emitter) {
  const rt = s.roundtable!;
  rt.phase = 'debate';
  if (paced(s)) {
    rt.votingOpensAt = null;
  } else if (!rt.votingOpensAt || new Date(rt.votingOpensAt).getTime() <= ctx.now.getTime()) {
    let ms = relativeMinutes(timing(s), 'ROUNDTABLE') * 60_000 * DISCUSSION_SHARE;
    if (s.stepClosesAt) ms = Math.min(ms, Math.max(0, new Date(s.stepClosesAt).getTime() - ctx.now.getTime()) * DISCUSSION_SHARE);
    rt.votingOpensAt = new Date(ctx.now.getTime() + Math.max(ms, 20_000)).toISOString();
  }
  em.pub('DISCUSSION_STARTED', { stepIndex: rt.stepIdx, votingOpensAt: rt.votingOpensAt });
}

const discussKey = (idx: number) => `${idx}:discuss`;
const gateKey = (idx: number) => `${idx}:next`;

function discussReady(s: GameState, a: PlayerState, ctx: Ctx, em: Emitter) {
  const rt = s.roundtable;
  if (currentStep(s)?.kind !== 'ROUNDTABLE' || rt?.phase !== 'debate') fail('The discussion is over.');
  if (!isAlive(a)) fail('Only living players can vote.', 403);
  const list = (s.acks[discussKey(s.stepIndex)] ??= []);
  if (!list.includes(a.id)) list.push(a.id);
  const req = eligibleVoterIds(s);
  em.pub('DISCUSS_PROGRESS', { stepIndex: s.stepIndex, readyIds: list.filter((id) => req.includes(id)) });
  if (paced(s) && req.length > 0 && req.every((id) => list.includes(id))) openVoting(s, em);
}

/** Who must be ready to move on: the living (eliminated players watch, and are never waited for). */
export function gateRequired(s: GameState): string[] {
  return eligibleVoterIds(s);
}

export function discussionReady(s: GameState): string[] {
  return s.acks[discussKey(s.stepIndex)] ?? [];
}

export function gateReadyIds(s: GameState): string[] {
  return s.acks[gateKey(s.stepIndex)] ?? [];
}

/** Player-paced games: the current step has finished and waits for everyone to be ready to move on. */
export function gateOpen(s: GameState): boolean {
  if (!paced(s) || s.status !== 'running') return false;
  const st = currentStep(s);
  if (!st || st.status !== 'active') return false;
  switch (st.kind) {
    case 'MORNING':
      return s.morning?.stepIdx === st.idx && s.morning.announced !== false;
    case 'NIGHT':
      return s.night?.stepIdx === st.idx && !!s.night.ended && !ultimatumPending(s);
    case 'ROUNDTABLE':
      return s.roundtable?.stepIdx === st.idx && s.roundtable.phase === 'done';
    case 'ENDGAME_DECISION':
      return s.endgame?.stepIdx === st.idx && !!s.endgame.result;
    case 'MINIGAME':
      return s.minigame?.stepIdx === st.idx && s.minigame.status === 'done';
    default:
      return false;
  }
}

function gateReady(s: GameState, a: PlayerState, ctx: Ctx, em: Emitter) {
  if (!gateOpen(s)) fail('Not yet.');
  const list = (s.acks[gateKey(s.stepIndex)] ??= []);
  if (!list.includes(a.id)) list.push(a.id);
  const req = gateRequired(s);
  em.pub('GATE_PROGRESS', { stepIndex: s.stepIndex, readyIds: list.filter((id) => req.includes(id)) });
  if (req.every((id) => list.includes(id))) advance(s, ctx, em, 'resolve');
}

// ---------------------------------------------------------------------------
// Night, morning, recruitment (sections 3.4, 3.5)
// ---------------------------------------------------------------------------

function nightPick(s: GameState, a: PlayerState, kind: 'murder' | 'recruit', targetId: string | null, ctx: Ctx, em: Emitter) {
  const st = currentStep(s);
  const night = s.night;
  if (st?.kind !== 'NIGHT' || !night) fail('It is not night.');
  if (!isAlive(a) || roleOf(s, a.id) !== 'traitor') fail('Not allowed.', 403);
  if (kind === 'recruit' && !night!.recruitEnabled) fail('There is no recruitment tonight.');
  if (kind === 'murder' && night!.recruitOnly) fail('Tonight you recruit instead of murdering.');
  if (night!.ended) fail('The night is over.');
  if (kind === 'recruit' && night!.recruitOnly) {
    // The last traitor's choice is final: the letter goes out at once, and the night waits for the reply.
    if (ultimatumFor(s, st!.idx)) fail('Your letter has already gone.');
    if (targetId === null) fail('Choose someone.', 400);
  }
  if (targetId !== null) {
    const t = player(s, targetId);
    if (!t || !isAlive(t) || roleOf(s, t.id) !== 'faithful') fail('That player cannot be chosen.', 400);
    if (kind === 'murder' && !murderTargets(s).includes(targetId)) fail('Tonight you can only murder someone on the murder shortlist.', 400);
  }
  night!.picks[kind][a.id] = targetId;
  em.traitors('NIGHT_PICK', { kind, traitorId: a.id, targetId });
  if (kind === 'recruit' && night!.recruitOnly && targetId) sendUltimatum(s, targetId, ctx, em);
}

/** How long the last traitor's chosen player has to answer. The night does not end while they decide. */
function ultimatumMs(s: GameState): number {
  const base = s.config.days === 1 ? 2 * 60_000 : 30 * 60_000;
  return Math.max(30_000, base / (s.speed ?? 1));
}

function ultimatumFor(s: GameState, nightStepIdx: number): RecruitOffer | undefined {
  return s.offers.find((o) => o.nightStepIdx === nightStepIdx && o.ultimatum);
}

function sendUltimatum(s: GameState, targetId: string, ctx: Ctx, em: Emitter): RecruitOffer {
  const st = currentStep(s)!;
  const expiresAt = new Date(ctx.now.getTime() + ultimatumMs(s)).toISOString();
  const o: RecruitOffer = {
    id: nextId(s, 'o'),
    targetId,
    nightStepIdx: st.idx,
    status: 'pending',
    createdAt: ctx.now.toISOString(),
    expiresAt,
    respondedAt: null,
    ultimatum: true,
  };
  s.offers.push(o);
  em.players('RECRUIT_OFFERED', [targetId], { offerId: o.id, expiresAt });
  em.traitors('ULTIMATUM_SENT', { stepIndex: st.idx, targetId });
  return o;
}

/** A recruit-only night whose chosen player is still deciding. */
function ultimatumPending(s: GameState): boolean {
  const st = currentStep(s);
  if (st?.kind !== 'NIGHT' || !s.night?.recruitOnly) return false;
  return ultimatumFor(s, st.idx)?.status === 'pending';
}

/**
 * The night can't end while the chosen player is still deciding, so the morning tells the truth.
 * If the last traitor never chose, the game chooses now and the night waits for that reply too.
 * Returns true while the night must wait.
 */
function nightHeld(s: GameState, ctx: Ctx, em: Emitter): boolean {
  const st = currentStep(s);
  const night = s.night;
  if (st?.kind !== 'NIGHT' || !night?.recruitOnly || night.stepIdx !== st.idx) return false;
  let o = ultimatumFor(s, st.idx);
  if (!o) {
    const pool = aliveFaithfulIds(s);
    if (!pool.length || aliveTraitorIds(s).length === 0) return false;
    o = sendUltimatum(s, pick(pool, ctx.rng), ctx, em);
  }
  if (o.status !== 'pending' || !o.expiresAt) return false;
  bumpDeadline(s, ctx, new Date(o.expiresAt).getTime() - ctx.now.getTime() + 1000);
  return true;
}

export function unanimousPick(traitorIds: string[], picks: Record<string, string | null>): string | null {
  if (traitorIds.length === 0) return null;
  const first = picks[traitorIds[0]!];
  if (!first) return null;
  return traitorIds.every((t) => picks[t] === first) ? first : null;
}

function resolveNight(s: GameState, ctx: Ctx, em: Emitter) {
  const night = s.night;
  const st = currentStep(s)!;
  const traitors = aliveTraitorIds(s);
  const valid = (id: string | null) => {
    if (!id) return null;
    const p = player(s, id);
    return p && isAlive(p) && roleOf(s, id) === 'faithful' ? id : null;
  };
  let murder = night ? valid(unanimousPick(traitors, night.picks.murder)) : null;
  if (murder && !murderTargets(s).includes(murder)) murder = null;
  const shortlistNight = shortlistTonight(s);
  let recruit = night?.recruitEnabled ? valid(unanimousPick(traitors, night.picks.recruit)) : null;
  if (recruit && recruit === murder) recruit = null;
  if (recruit && s.config.recruitment.mode === 'instead_of_murder') murder = null;
  const ultimatum = !!night?.recruitOnly;
  let refused: string | null = null;
  let recruitResult: { targetId: string; joined: boolean } | null = null;
  if (ultimatum) {
    // The last traitor recruits instead of murdering. The letter went out during the night and the
    // reply is in: joining needs nothing more; refusing (or never answering) means death at dawn.
    murder = null;
    recruit = null;
    const o = ultimatumFor(s, st.idx);
    if (o && o.status === 'pending') {
      o.status = 'expired';
      o.respondedAt = ctx.now.toISOString();
      em.system('RECRUIT_RESPONDED', { offerId: o.id, targetId: o.targetId, accept: false, expired: true });
    }
    if (o && o.status !== 'void') {
      const joined = o.status === 'accepted';
      recruitResult = { targetId: o.targetId, joined };
      const t = player(s, o.targetId);
      if (!joined && t && isAlive(t)) refused = o.targetId;
    }
  }
  // A shield blocks the murder. Only the traitors learn why; the morning just says nobody died.
  let blocked: string | null = null;
  if (murder && !shortlistNight && (s.shields ?? []).some((x) => x.playerId === murder)) {
    blocked = murder;
    murder = null;
    em.traitors('MURDER_BLOCKED', { stepIndex: st.idx, targetId: blocked });
  }
  s.lastBlocked = blocked ? { nightStepIdx: st.idx, targetId: blocked } : null;
  s.shields = [];
  // Refusing the ultimatum is death; a shield doesn't help.
  if (refused) murder = refused;

  if (murder) {
    const p = player(s, murder)!;
    p.status = 'murdered';
    p.inactive = false;
    p.eliminatedAtStep = st.idx;
    p.eliminatedBy = 'murder';
    p.eliminatedRole = roleOf(s, murder);
    voidOffersFor(s, murder);
  }
  if (recruit) {
    s.offers.push({
      id: nextId(s, 'o'),
      targetId: recruit,
      nightStepIdx: st.idx,
      status: 'pending',
      createdAt: ctx.now.toISOString(),
      expiresAt: null,
      respondedAt: null,
      ...(ultimatum ? { ultimatum: true } : {}),
    });
  }
  s.morning = { stepIdx: null, nightStepIdx: st.idx, victimId: murder, recruitTargetId: recruit, recruitResult };
  em.system('MURDER_RESOLVED', { stepIndex: st.idx, victimId: murder, blockedId: blocked, recruitTargetId: recruit, picks: night?.picks ?? null });
}

function openMorning(s: GameState, idx: number, ctx: Ctx, em: Emitter) {
  const m = s.morning ?? { stepIdx: null, nightStepIdx: -1, victimId: null, recruitTargetId: null };
  m.stepIdx = idx;
  s.morning = m;
  if (s.theatre) {
    // The living arrive for breakfast one by one; the news follows once the last has sat down.
    m.announced = false;
    m.arrivalOrder = shuffle(alivePlayers(s).map((p) => p.id), ctx.rng);
    m.announceAt = new Date(ctx.now.getTime() + MORNING_LEAD_MS + m.arrivalOrder.length * MORNING_ARRIVAL_MS).toISOString();
    em.pub('MORNING_GATHERING', { stepIndex: idx, arrivalOrder: [...m.arrivalOrder], announceAt: m.announceAt });
    if (s.stepClosesAt) bumpDeadline(s, ctx, new Date(m.announceAt).getTime() - ctx.now.getTime() + 60_000);
    return;
  }
  announceMorning(s, ctx, em);
}

/** Staged mornings: a pause, then one arrival every this many ms (the table screen and phones animate to these times). */
export const MORNING_LEAD_MS = 5_000;
export const MORNING_ARRIVAL_MS = 2_800;

function announceMorning(s: GameState, ctx: Ctx, em: Emitter) {
  const m = s.morning!;
  const idx = m.stepIdx!;
  m.announced = true;
  m.announceAt = null;
  const victimRole = m.victimId && s.config.voting.revealRoleOnMurder ? roleOf(s, m.victimId) : null;
  em.pub('MORNING_ANNOUNCEMENT', { stepIndex: idx, victimId: m.victimId, role: victimRole });
  if (m.recruitResult) em.traitors('RECRUIT_RESULT', { stepIndex: idx, targetId: m.recruitResult.targetId, joined: m.recruitResult.joined });
  const expires = new Date(ctx.now.getTime() + (s.config.recruitment.offerTimeoutMinutes * 60_000) / (s.speed ?? 1)).toISOString();
  for (const o of s.offers) {
    if (o.status === 'pending' && o.nightStepIdx === m.nightStepIdx && o.expiresAt === null) {
      o.expiresAt = expires;
      em.players('RECRUIT_OFFERED', [o.targetId], { offerId: o.id, expiresAt: expires });
    }
  }
  checkEarlyEnd(s, ctx, em);
}

function respondOffer(s: GameState, a: PlayerState, offerId: string, accept: boolean, ctx: Ctx, em: Emitter) {
  const o = s.offers.find((x) => x.id === offerId);
  if (!o || o.targetId !== a.id || o.status !== 'pending' || !o.expiresAt) fail('No such offer.', 404);
  if (ctx.now.getTime() >= new Date(o!.expiresAt!).getTime()) fail('The offer has expired.');
  if (!isAlive(a)) fail('Not allowed.', 403);
  o!.respondedAt = ctx.now.toISOString();
  if (accept) {
    o!.status = 'accepted';
    s.roles[a.id] = { ...s.roles[a.id]!, role: 'traitor', recruitedAtStep: s.stepIndex };
    em.system('RECRUIT_RESPONDED', { offerId: o!.id, targetId: a.id, accept: true });
    em.traitors('TRAITORS_REVEALED_TO_TRAITORS', { traitorIds: aliveTraitorIds(s), recruitedId: a.id });
  } else {
    o!.status = 'declined';
    em.system('RECRUIT_RESPONDED', { offerId: o!.id, targetId: a.id, accept: false });
    onDecline(s, a.id, !!o!.ultimatum, ctx, em);
  }
}

function onDecline(s: GameState, targetId: string, ultimatum: boolean, ctx: Ctx, em: Emitter) {
  if (!ultimatum && s.config.recruitment.onDecline !== 'murder_target') return;
  // An ultimatum refused during the night is carried out at dawn, and the morning says so.
  if (ultimatum && currentStep(s)?.kind === 'NIGHT') return;
  const p = player(s, targetId);
  if (!p || !isAlive(p)) return;
  p.status = 'murdered';
  p.eliminatedAtStep = s.stepIndex;
  p.eliminatedBy = 'murder';
  p.eliminatedRole = roleOf(s, targetId);
  scrubPlayerFromStep(s, targetId);
  em.pub('PLAYER_MURDERED', { playerId: targetId, role: s.config.voting.revealRoleOnMurder ? p.eliminatedRole : null });
  checkEarlyEnd(s, ctx, em);
}

function voidOffersFor(s: GameState, playerId: string) {
  for (const o of s.offers) if (o.targetId === playerId && o.status === 'pending') o.status = 'void';
}

/** Remove a departed player's live votes and picks so they cannot affect results. */
function scrubPlayerFromStep(s: GameState, id: string) {
  voidOffersFor(s, id);
  if (s.roundtable) {
    const r = s.roundtable.rounds[s.roundtable.rounds.length - 1];
    if (r && r.status === 'open') delete r.votes[id];
  }
  if (s.endgame && !s.endgame.result) delete s.endgame.votes[id];
  if (s.night) {
    delete s.night.picks.murder[id];
    delete s.night.picks.recruit[id];
  }
}

// ---------------------------------------------------------------------------
// Endgame (section 3.6)
// ---------------------------------------------------------------------------

function castEndgameVote(s: GameState, a: PlayerState, choice: 'END' | 'CONTINUE', ctx: Ctx, em: Emitter) {
  const st = currentStep(s);
  if (st?.kind !== 'ENDGAME_DECISION' || !s.endgame) fail('There is no endgame vote right now.');
  if (s.endgame!.result || s.endgame!.phase === 'revealing') fail('The endgame vote has closed.');
  if (s.endgame!.phase === 'intro') fail('The vote hasn’t opened yet.');
  if (!isAlive(a)) fail('Only living players can vote.', 403);
  if (a.id in s.endgame!.votes) fail('Your choice is locked in.');
  s.endgame!.votes[a.id] = choice;
  if (a.inactive) a.inactive = false;
  em.system('ENDGAME_VOTE_CAST', { voterId: a.id, choice });
  em.pub('ENDGAME_PROGRESS', { votedIds: Object.keys(s.endgame!.votes) });
  maybeAutoClose(s, ctx, em);
}

/** Theatre: explain the endgame before anyone chooses. Timed games open the vote after a pause; paced games when everyone is ready. */
const ENDGAME_INTRO_MS = 60_000;
const ENDGAME_INTRO_MIN_MS = 15_000;
const ENDGAME_REVEAL_MS = 2_500;

function openEndgameIntro(s: GameState, ctx: Ctx, em: Emitter) {
  const eg = s.endgame!;
  eg.phase = 'intro';
  eg.votingOpensAt = paced(s) ? null : new Date(ctx.now.getTime() + Math.max(ENDGAME_INTRO_MIN_MS, ENDGAME_INTRO_MS / (s.speed ?? 1))).toISOString();
  em.pub('ENDGAME_INTRO', { stepIndex: eg.stepIdx, votingOpensAt: eg.votingOpensAt });
  if (eg.votingOpensAt) bumpDeadline(s, ctx, new Date(eg.votingOpensAt).getTime() - ctx.now.getTime() + 90_000);
}

function openEndgameVoting(s: GameState, ctx: Ctx, em: Emitter) {
  const eg = s.endgame!;
  if (eg.phase !== 'intro') return;
  eg.phase = 'voting';
  eg.votingOpensAt = null;
  em.pub('ENDGAME_VOTING_OPENED', { stepIndex: eg.stepIdx });
  bumpDeadline(s, ctx, 90_000);
}

function endgameIntroReady(s: GameState, a: PlayerState, ctx: Ctx, em: Emitter) {
  const eg = s.endgame;
  if (!eg || eg.phase !== 'intro') fail('The vote is already open.');
  if (!isAlive(a)) fail('Only the living decide.', 403);
  const list = (s.acks[discussKey(s.stepIndex)] ??= []);
  if (!list.includes(a.id)) list.push(a.id);
  const req = eligibleVoterIds(s);
  em.pub('DISCUSS_PROGRESS', { stepIndex: s.stepIndex, readyIds: list.filter((id) => req.includes(id)) });
  if (paced(s) && req.length > 0 && req.every((id) => list.includes(id))) openEndgameVoting(s, ctx, em);
}

/** In-person theatre: how long each player has to announce their choice and light their flame before the game does it for them. */
const ENDGAME_TURN_MS = 2 * 60_000;
/** After the last flame is lit, a moment before the verdict. */
const ENDGAME_SETTLE_MS = 3_000;

function endgameTurnMs(s: GameState): number {
  const speed = (s.speed ?? 1) * (s.config.rehearsal.enabled ? s.config.rehearsal.speed : 1);
  return Math.max(30_000, ENDGAME_TURN_MS / speed);
}

/**
 * Close the endgame vote. With theatre on, the players take turns in a random order: each says
 * their choice out loud, then taps to light their flame on the table screen (older games: the
 * choices are turned over on a timer, with no names).
 */
function closeEndgame(s: GameState, ctx: Ctx, em: Emitter) {
  const eg = s.endgame!;
  if (eg.result) return;
  if (eg.phase === undefined || !s.theatre) return settleEndgame(s, ctx, em);
  if (eg.phase === 'revealing') return;
  const alive = new Set(alivePlayers(s).map((p) => p.id));
  const cast = Object.keys(eg.votes).filter((id) => alive.has(id));
  eg.phase = 'revealing';
  eg.votingOpensAt = null;
  eg.revealVoterIds = shuffle(cast, ctx.rng);
  eg.revealShown = 0;
  const turn = endgameTurnMs(s);
  eg.revealNextAt = new Date(ctx.now.getTime() + turn).toISOString();
  // The order is public (who speaks when); each choice stays secret until its player reveals it.
  em.pub('ENDGAME_REVEAL_STARTED', { stepIndex: eg.stepIdx, total: cast.length, order: [...eg.revealVoterIds] });
  bumpDeadline(s, ctx, cast.length * turn + ENDGAME_SETTLE_MS + 60_000);
}

/** Light the next player's flame (they tapped, the host moved on, or their turn ran out). */
function revealNextEndgameChoice(s: GameState, ctx: Ctx, em: Emitter, by: 'player' | 'host' | 'time') {
  const eg = s.endgame!;
  const order = eg.revealVoterIds ?? [];
  const shown = eg.revealShown ?? 0;
  if (shown >= order.length) return settleEndgame(s, ctx, em);
  const next = order[shown]!;
  eg.revealShown = shown + 1;
  em.pub('ENDGAME_CHOICE_REVEALED', { index: shown + 1, total: order.length, playerId: next, choice: eg.votes[next] ?? null, by });
  const wait = shown + 1 < order.length ? endgameTurnMs(s) : ENDGAME_SETTLE_MS;
  eg.revealNextAt = new Date(ctx.now.getTime() + wait).toISOString();
  bumpDeadline(s, ctx, (order.length - shown - 1) * endgameTurnMs(s) + ENDGAME_SETTLE_MS + 60_000);
}

/** The player whose turn it is reveals their own choice. */
function revealMyEndgameChoice(s: GameState, a: PlayerState, ctx: Ctx, em: Emitter) {
  const st = currentStep(s);
  const eg = s.endgame;
  if (st?.kind !== 'ENDGAME_DECISION' || !eg || eg.phase !== 'revealing' || eg.result || !eg.revealVoterIds) fail('There is nothing to reveal right now.');
  const current = eg!.revealVoterIds![eg!.revealShown ?? 0];
  if (current !== a.id) fail('It’s not your turn to reveal.', 403);
  revealNextEndgameChoice(s, ctx, em, 'player');
}

function tickEndgameReveal(s: GameState, ctx: Ctx, em: Emitter) {
  const eg = s.endgame;
  let guard = 0;
  while (eg && eg.phase === 'revealing' && !eg.result && eg.revealNextAt && ctx.now.getTime() >= new Date(eg.revealNextAt).getTime() && guard++ < 100) {
    if (eg.revealVoterIds) {
      // A turn ran out (or the pause after the last flame): the game moves on by itself.
      if ((eg.revealShown ?? 0) >= eg.revealVoterIds.length) {
        eg.revealNextAt = null;
        settleEndgame(s, ctx, em);
      } else revealNextEndgameChoice(s, ctx, em, 'time');
      continue;
    }
    // Older games: the choices are turned over on a timer, with no names.
    const order = eg.revealOrder ?? [];
    const shown = eg.revealShown ?? 0;
    if (shown < order.length) {
      eg.revealShown = shown + 1;
      em.pub('ENDGAME_CHOICE_REVEALED', { index: shown + 1, total: order.length, choice: order[shown]! });
      eg.revealNextAt = new Date(new Date(eg.revealNextAt).getTime() + ENDGAME_REVEAL_MS).toISOString();
    } else {
      eg.revealNextAt = null;
      settleEndgame(s, ctx, em);
    }
  }
}

function settleEndgame(s: GameState, ctx: Ctx, em: Emitter) {
  const eg = s.endgame!;
  if (eg.result) return;
  const order = eg.revealVoterIds ?? eg.revealOrder;
  if (order) eg.revealShown = order.length;
  eg.revealNextAt = null;
  const eligible = eligibleVoterIds(s);
  const alive = alivePlayers(s).map((p) => p.id);
  const end = alive.filter((id) => eg.votes[id] === 'END').length;
  const cont = alive.filter((id) => eg.votes[id] === 'CONTINUE').length;
  const decision = eligible.every((id) => eg.votes[id] === 'END') && cont === 0 ? 'end' : 'continue';
  eg.result = { end, cont, decision };
  // Everyone's choice is public once the vote is settled.
  const choices = alive.filter((id) => eg.votes[id]).map((id) => ({ playerId: id, choice: eg.votes[id]! }));
  em.pub('ENDGAME_RESULT', { end, cont, decision, choices });
  bumpDeadline(s, ctx, 30_000);
}

// ---------------------------------------------------------------------------
// Mini-games (section 11)
// ---------------------------------------------------------------------------

function viewerInfo(s: GameState, p: PlayerState): ViewerInfo {
  const role = roleOf(s, p.id) ?? 'faithful';
  const ghost = isGhost(p);
  return { playerId: p.id, role, isGhost: ghost, canSabotage: role === 'traitor' && (!ghost || s.config.ghosts.traitorGhostsSabotage), isHost: p.isHost };
}

export function miniGameViewerInfo(s: GameState, playerId: string): ViewerInfo | null {
  const p = player(s, playerId);
  return p && inGame(p) ? viewerInfo(s, p) : null;
}

function startMinigame(s: GameState, st: StepState, ctx: Ctx, em: Emitter) {
  const mod = getModule(st.module ?? 'vault');
  if (s.captains) {
    // The host runs an in-person trial first; no teams and no clock until its winner has picked a team.
    s.minigame = { stepIdx: st.idx, module: mod.id, state: null, teams: [], status: 'active', phase: 'trial', captainId: null, result: null };
    s.stepClosesAt = null;
    em.pub('TRIAL_STARTED', { stepIndex: st.idx });
    syncBuzz(s, ctx, em, 'trial', 'The trial begins.');
    return;
  }
  beginMission(s, st, drawTeams(s, ctx, null), ctx, em);
}

const teamOpts = (s: GameState) => ({ target: s.config.miniGames.teamSize.target, min: s.config.miniGames.teamSize.min, placement: s.config.miniGames.traitorPlacement });

function missionParticipants(s: GameState): Participant[] {
  return s.players.filter(inGame).map((p) => ({ ...viewerInfo(s, p), name: p.name }));
}

/** Draw the teams. With a captain's team, the rest of the players are split at random into the remaining teams. */
function drawTeams(s: GameState, ctx: Ctx, captainTeam: string[] | null): Team[] {
  const participants = missionParticipants(s);
  const saboteurs = participants.filter((p) => p.canSabotage).map((p) => p.playerId);
  const ids = participants.map((p) => p.playerId);
  if (!captainTeam) return partition(ids, saboteurs, teamOpts(s), ctx.rng, () => nextId(s, 't'));
  return partitionWithCaptain(ids, saboteurs, captainTeam, teamOpts(s), ctx.rng, () => nextId(s, 't'));
}

/** How many players the captain's team holds (the captain included): the size of the largest team. */
function captainTeamSize(s: GameState): number {
  const n = missionParticipants(s).length;
  const k = teamCount(n, s.config.miniGames.teamSize.target, s.config.miniGames.teamSize.min);
  return k <= 1 ? n : Math.ceil(n / k);
}

const CAPTAIN_PICK_MS = 3 * 60_000;

/** The host names the trial's winner (or nobody: the teams are drawn at random). */
function chooseCaptain(s: GameState, playerId: string | null, ctx: Ctx, em: Emitter) {
  const st = currentStep(s);
  const mg = s.minigame;
  if (st?.kind !== 'MINIGAME' || !mg || mg.stepIdx !== st.idx || mg.phase !== 'trial') fail('There is no trial to judge right now.');
  if (playerId === null) {
    em.pub('CAPTAIN_CHOSEN', { stepIndex: st!.idx, captainId: null });
    return beginMission(s, st!, drawTeams(s, ctx, null), ctx, em);
  }
  const p = player(s, playerId);
  if (!p || !inGame(p)) fail('Choose someone who is still in the game.', 400);
  const size = captainTeamSize(s);
  mg!.captainId = p!.id;
  mg!.captainTeamSize = size;
  em.pub('CAPTAIN_CHOSEN', { stepIndex: st!.idx, captainId: p!.id, teamSize: size });
  // Only the captain is told the mission in advance.
  em.players('CAPTAIN_BRIEFED', [p!.id], { stepIndex: st!.idx, module: mg!.module });
  if (size >= missionParticipants(s).length) return beginMission(s, st!, drawTeams(s, ctx, null), ctx, em);
  mg!.phase = 'captain';
  mg!.captainEndsAt = new Date(ctx.now.getTime() + Math.max(60_000, CAPTAIN_PICK_MS / ((s.speed ?? 1) * (s.config.rehearsal.enabled ? s.config.rehearsal.speed : 1)))).toISOString();
}

/** The captain names their teammates. */
function pickCaptainTeam(s: GameState, a: PlayerState, memberIds: string[], ctx: Ctx, em: Emitter) {
  const st = currentStep(s);
  const mg = s.minigame;
  if (st?.kind !== 'MINIGAME' || !mg || mg.stepIdx !== st.idx || mg.phase !== 'captain') fail('There is no team to pick right now.');
  if (mg!.captainId !== a.id) fail('Only the captain picks the team.', 403);
  const want = (mg!.captainTeamSize ?? 2) - 1;
  const picks = [...new Set(memberIds)];
  if (picks.length !== want) fail(`Pick ${want} teammate${want === 1 ? '' : 's'}.`, 400);
  for (const id of picks) {
    const p = player(s, id);
    if (!p || !inGame(p) || id === a.id) fail('You can only pick players who are still in the game.', 400);
  }
  settleCaptainTeam(s, picks, 'captain', ctx, em);
}

/** Time's up (or the host moves on): any empty places on the captain's team are filled at random. */
function settleCaptainTeam(s: GameState, picks: string[], by: 'captain' | 'random', ctx: Ctx, em: Emitter) {
  const mg = s.minigame!;
  const st = currentStep(s)!;
  const captain = mg.captainId!;
  const want = (mg.captainTeamSize ?? 2) - 1;
  const pool = shuffle(
    missionParticipants(s).map((p) => p.playerId).filter((id) => id !== captain && !picks.includes(id)),
    ctx.rng,
  );
  const team = [captain, ...picks, ...pool.slice(0, Math.max(0, want - picks.length))];
  mg.captainEndsAt = null;
  em.pub('CAPTAIN_TEAM_PICKED', { stepIndex: st.idx, captainId: captain, memberIds: team, by });
  beginMission(s, st, drawTeams(s, ctx, team), ctx, em);
}

/** The teams are set: announce them, deal secret missions, then the briefing (or the mission itself). */
function beginMission(s: GameState, st: StepState, teams: Team[], ctx: Ctx, em: Emitter) {
  const mod = getModule(st.module ?? 'vault');
  const captainId = s.minigame?.stepIdx === st.idx ? (s.minigame.captainId ?? null) : null;
  const captainTeamSize = s.minigame?.stepIdx === st.idx ? s.minigame.captainTeamSize : undefined;
  s.minigame = { stepIdx: st.idx, module: mod.id, state: null, teams, status: 'active', phase: 'live', result: null, ...(s.captains ? { captainId, captainTeamSize } : {}) };
  if (s.captains && !s.briefings) reopenStepClock(s, st, ctx);
  em.pub('MINIGAME_STARTED', { stepIndex: st.idx, module: mod.id, teams: teams.map((t) => ({ id: t.id, name: t.name, memberIds: t.memberIds })) });
  dealSecretMissions(s, st, ctx, em);
  if (s.briefings) {
    // Teams are drawn now so the launch page can show them; the mission itself is set up when everyone is ready.
    s.minigame.phase = 'briefing';
    s.minigame.briefingEndsAt = startBriefingClock(s, ctx, s.stepClosesAt ? new Date(s.stepClosesAt) : null);
    return;
  }
  setupMission(s, ctx);
}

/** Set up the mission's module state (questions, codes, traitor tools) when it goes live. */
function setupMission(s: GameState, ctx: Ctx) {
  const mg = s.minigame!;
  const mod = getModule(mg.module);
  const members = new Set(mg.teams.flatMap((t) => t.memberIds));
  const participants: Participant[] = s.players.filter((p) => members.has(p.id)).map((p) => ({ ...viewerInfo(s, p), name: p.name }));
  const state = mod.setup({ participants, teams: mg.teams, rng: ctx.rng, now: ctx.now, oneDay: s.config.days === 1, usedContent: s.usedContent ?? [] });
  if (mod.contentIds) s.usedContent = [...(s.usedContent ?? []), ...mod.contentIds(state)];
  mg.state = state;
  // Question clocks: make room on the mission clock for every question to run its full time.
  const most = mod.maxMs?.(state);
  if (most && s.stepClosesAt) bumpDeadline(s, ctx, most + 60_000);
}

// ---------------------------------------------------------------------------
// Launch pages (briefings): everyone reads the rules or the scene and taps Ready.
// ---------------------------------------------------------------------------

const BRIEFING_MAX_MIN = 30;

export function inBriefing(s: GameState): boolean {
  const st = currentStep(s);
  if (!st || st.status !== 'active') return false;
  if (st.kind === 'MINIGAME') return s.minigame?.stepIdx === st.idx && s.minigame.phase === 'briefing';
  if (st.kind === 'ROUNDTABLE') return s.roundtable?.stepIdx === st.idx && s.roundtable.phase === 'briefing';
  return false;
}

/** Who must tap Ready: the mission's active team members, or the round table's voters. */
export function briefingRequired(s: GameState): string[] {
  const st = currentStep(s);
  if (st?.kind === 'MINIGAME' && s.minigame) {
    const ids = new Set(s.minigame.teams.flatMap((t) => t.memberIds));
    return s.players.filter((p) => ids.has(p.id) && inGame(p) && !p.inactive).map((p) => p.id);
  }
  return eligibleVoterIds(s);
}

/**
 * One-evening games wait for everyone (or the host) with the clock stopped, and the
 * step's timer starts when the briefing ends. Scheduled games keep their window and
 * the briefing ends by itself after half an hour (or before the next deadline).
 */
function startBriefingClock(s: GameState, ctx: Ctx, limit: Date | null): string | null {
  if (effectiveMode(timing(s)) === 'relative' || paced(s)) {
    s.stepClosesAt = null;
    return null;
  }
  const speed = (s.speed ?? 1) * (s.config.rehearsal.enabled ? s.config.rehearsal.speed : 1);
  let end = ctx.now.getTime() + (BRIEFING_MAX_MIN * 60_000) / speed;
  if (limit) end = Math.min(end, limit.getTime() - 60_000);
  return new Date(Math.max(end, ctx.now.getTime())).toISOString();
}

function maybeEndBriefing(s: GameState, ctx: Ctx, em: Emitter) {
  if (!inBriefing(s)) return;
  const req = briefingRequired(s);
  const ready = s.acks[String(s.stepIndex)] ?? [];
  if (req.length > 0 && req.every((id) => ready.includes(id))) endBriefing(s, ctx, em, 'ready');
}

/** One-evening and player-paced games: start the step's clock now (it was held for a briefing or a trial). */
function reopenStepClock(s: GameState, st: StepState, ctx: Ctx) {
  if (effectiveMode(timing(s)) !== 'relative' && !paced(s)) return;
  const win = computeWindow(timing(s), st, ctx.now, s.startDate ?? localDate(ctx.now, s.config.schedule.timezone));
  s.stepClosesAt = win.closesAt?.toISOString() ?? null;
}

function endBriefing(s: GameState, ctx: Ctx, em: Emitter, reason: 'ready' | 'host' | 'time') {
  const st = currentStep(s);
  if (!st || !inBriefing(s)) return;
  const reopen = () => reopenStepClock(s, st, ctx);
  if (st.kind === 'MINIGAME') {
    const mg = s.minigame!;
    mg.phase = 'live';
    mg.briefingEndsAt = null;
    setupMission(s, ctx);
    reopen();
    em.pub('BRIEFING_ENDED', { stepIndex: st.idx, kind: st.kind, reason, closesAt: s.stepClosesAt });
    if (getModule(mg.module).isDone(mg.state)) finishMinigame(s, ctx, em);
    return;
  }
  const rt = s.roundtable!;
  rt.briefingEndsAt = null;
  reopen();
  rt.phase = 'debate';
  em.pub('BRIEFING_ENDED', { stepIndex: st.idx, kind: st.kind, reason, closesAt: s.stepClosesAt });
  if (s.theatre) return startDiscussion(s, ctx, em);
  if (!rt.votingOpensAt || ctx.now.getTime() >= new Date(rt.votingOpensAt).getTime()) openVoting(s, em);
}

function miniGameAction(s: GameState, a: PlayerState, action: unknown, ctx: Ctx, em: Emitter) {
  const st = currentStep(s);
  const mg = s.minigame;
  if (st?.kind !== 'MINIGAME' || !mg || mg.stepIdx !== st.idx) fail('There is no mission right now.');
  if (mg!.status !== 'active') fail('This mission is over.');
  if (mg!.phase === 'briefing') fail('The mission hasn’t started yet. Tap “I’m ready” on the briefing.');
  if (mg!.phase === 'trial' || mg!.phase === 'captain') fail('The mission hasn’t started yet. The teams are still being picked.');
  if (!inGame(a)) fail('Not in the game.', 403);
  const mod = getModule(mg!.module);
  const res = mod.handleAction(mg!.state, viewerInfo(s, a), action, { now: ctx.now, rng: ctx.rng, teams: mg!.teams });
  if ('error' in res) return fail(res.error, 400);
  mg!.state = res.state;
  for (const e of res.events) {
    em.raw(e);
    if (e.type === 'SYNC_BUZZ') s.lastBuzz = { id: nextId(s, 'z'), at: ctx.now.toISOString(), card: typeof e.payload.card === 'string' ? e.payload.card : null };
  }
  if (mod.isDone(mg!.state)) finishMinigame(s, ctx, em);
}

function finishMinigame(s: GameState, ctx: Ctx, em: Emitter) {
  const mg = s.minigame;
  if (!mg || mg.status !== 'active') return;
  if (mg.phase === 'briefing' || mg.phase === 'trial' || mg.phase === 'captain') {
    // Time ran out before the mission began: nobody wins anything.
    mg.status = 'done';
    checkSecretMissions(s, 'MINIGAME', ctx, em);
    return;
  }
  const mod = getModule(mg.module);
  const result = mod.result(mg.state);
  mg.status = 'done';
  const win = missionWinner(result.teams, ctx);
  const winnerTeamId = win?.teamId ?? null;
  const tiebreak = win?.tiebreak ?? null;
  mg.result = { teams: result.teams, winnerTeamId, tiebreak };
  em.pub('MINIGAME_RESULT', { stepIndex: mg.stepIdx, module: mg.module, teams: result.teams, winnerTeamId, tiebreak });
  if (isShortlistMission(s, mg.stepIdx)) {
    // The shortlist always happens: if no team reached the target, the best-scoring team (finish time breaks ties) chooses.
    const chooser = winnerTeamId ?? missionWinner(result.teams.filter((t) => t.score > 0).map((t) => ({ ...t, success: true })), ctx)?.teamId ?? null;
    if (chooser) startShortlist(s, chooser, em);
  } else if (winnerTeamId) awardShield(s, winnerTeamId, mg.stepIdx, ctx, em);
  checkSecretMissions(s, 'MINIGAME', ctx, em);
}

// ---------------------------------------------------------------------------
// Ticks: deadlines, reveal pacing, offer expiry (TickDeadlines)
// ---------------------------------------------------------------------------

function tick(s: GameState, ctx: Ctx, em: Emitter) {
  if (s.status !== 'running') return;
  const now = ctx.now.getTime();

  for (const o of s.offers) {
    if (o.status === 'pending' && o.expiresAt && now >= new Date(o.expiresAt).getTime()) {
      o.status = 'expired';
      o.respondedAt = ctx.now.toISOString();
      em.system('RECRUIT_RESPONDED', { offerId: o.id, targetId: o.targetId, accept: false, expired: true });
      onDecline(s, o.targetId, !!o.ultimatum, ctx, em);
      if (s.status !== 'running') return;
    }
  }

  const st = currentStep(s);
  if (!st || st.status !== 'active') return;
  if (st.kind === 'MORNING' && s.morning?.stepIdx === st.idx && s.morning.announced === false && s.morning.announceAt && now >= new Date(s.morning.announceAt).getTime()) {
    announceMorning(s, ctx, em);
    if (s.status !== 'running') return;
  }
  const mg = s.minigame;
  const briefEnd = st.kind === 'MINIGAME' ? mg?.briefingEndsAt : st.kind === 'ROUNDTABLE' ? s.roundtable?.briefingEndsAt : null;
  if (inBriefing(s) && briefEnd && now >= new Date(briefEnd).getTime()) endBriefing(s, ctx, em, 'time');
  if (st.kind === 'MINIGAME' && mg && mg.status === 'active' && mg.stepIdx === st.idx && mg.phase === 'captain' && mg.captainEndsAt && now >= new Date(mg.captainEndsAt).getTime()) {
    settleCaptainTeam(s, [], 'random', ctx, em);
  }
  if (st.kind === 'MINIGAME' && mg && mg.status === 'active' && mg.stepIdx === st.idx && (mg.phase ?? 'live') === 'live') {
    const mod = getModule(mg.module);
    const r = mod.onTick?.(mg.state, { now: ctx.now, rng: ctx.rng, teams: mg.teams });
    if (r) {
      mg.state = r.state;
      for (const e of r.events) em.raw(e);
      if (mod.isDone(mg.state)) finishMinigame(s, ctx, em);
    }
  }
  const due = s.stepClosesAt !== null && now >= new Date(s.stepClosesAt).getTime();

  if (due && paced(s) && (st.kind === 'MINIGAME' || st.kind === 'NIGHT')) {
    // Player-paced: the clock ends the mission or the night, then everyone says when they're ready to go on.
    s.stepClosesAt = null;
    if (st.kind === 'MINIGAME') finishMinigame(s, ctx, em);
    else if (s.night && !s.night.ended) {
      s.night.ended = true;
      em.pub('NIGHT_ENDED', { stepIndex: st.idx });
      nightHeld(s, ctx, em);
    }
    return;
  }

  if (st.kind === 'ROUNDTABLE' && s.roundtable) {
    const rt = s.roundtable;
    if (rt.phase === 'debate' && rt.votingOpensAt && now >= new Date(rt.votingOpensAt).getTime()) openVoting(s, em);
    if (rt.phase === 'revealing') tickReveal(s, ctx, em);
    if (rt.phase === 'farewell' && rt.revealRoleAt && now >= new Date(rt.revealRoleAt).getTime()) revealBanishedRole(s, ctx, em, 'time');
    if (s.status !== 'running') return;
    const dueNow = s.stepClosesAt !== null && now >= new Date(s.stepClosesAt).getTime();
    if (!dueNow) return;
    switch (rt.phase) {
      case 'briefing':
        endBriefing(s, ctx, em, 'time');
        closeVoting(s, ctx, em);
        startReveal(s, ctx, em);
        return;
      case 'debate':
      case 'voting':
        closeVoting(s, ctx, em);
        startReveal(s, ctx, em);
        return;
      case 'awaiting_reveal':
        return startReveal(s, ctx, em);
      case 'revealing':
        return;
      case 'farewell':
        return revealBanishedRole(s, ctx, em, 'time');
      case 'done':
        return advance(s, ctx, em, 'resolve');
    }
  }
  if (st.kind === 'ENDGAME_DECISION' && s.endgame && !s.endgame.result) {
    const eg = s.endgame;
    if (eg.phase === 'intro' && eg.votingOpensAt && now >= new Date(eg.votingOpensAt).getTime()) openEndgameVoting(s, ctx, em);
    if (eg.phase === 'revealing') tickEndgameReveal(s, ctx, em);
    if (s.status !== 'running') return;
  }
  if (!due) return;
  if (st.kind === 'ENDGAME_DECISION' && s.endgame && !s.endgame.result) {
    if (s.endgame.phase === 'revealing') return settleEndgame(s, ctx, em);
    return closeEndgame(s, ctx, em);
  }
  if (st.kind === 'FINALE') return;
  advance(s, ctx, em, 'resolve');
}

/** The next instant at which a Tick could change anything (server-side scheduling only). */
/**
 * After the server was down past a deadline, closing every overdue step in a row would
 * race through nights and votes nobody could take part in. Pause instead, as if the
 * pause began a minute before the first missed deadline: when the host resumes, every
 * timer shifts so that the overdue moment is a minute away again.
 */
function recoverAfterOutage(s: GameState, thresholdMs: number, ctx: Ctx, em: Emitter) {
  if (s.status !== 'running') return;
  const w = nextWakeAt(s);
  if (!w) return;
  const due = new Date(w).getTime();
  if (ctx.now.getTime() - due < thresholdMs) return;
  s.status = 'paused';
  s.pausedAt = new Date(due - 60_000).toISOString();
  s.pauseReason = 'outage';
  em.pub('GAME_PAUSED', { reason: 'outage' });
}

export function nextWakeAt(s: GameState): string | null {
  if (s.status !== 'running') return null;
  const times: number[] = [];
  if (s.stepClosesAt) times.push(new Date(s.stepClosesAt).getTime());
  if (s.roundtable && currentStep(s)?.kind === 'ROUNDTABLE') {
    if (s.roundtable.phase === 'debate' && s.roundtable.votingOpensAt) times.push(new Date(s.roundtable.votingOpensAt).getTime());
    if (s.roundtable.phase === 'revealing' && s.roundtable.revealNextAt) times.push(new Date(s.roundtable.revealNextAt).getTime());
    if (s.roundtable.phase === 'briefing' && s.roundtable.briefingEndsAt) times.push(new Date(s.roundtable.briefingEndsAt).getTime());
    if (s.roundtable.phase === 'farewell' && s.roundtable.revealRoleAt) times.push(new Date(s.roundtable.revealRoleAt).getTime());
  }
  if (s.morning?.announced === false && s.morning.announceAt && currentStep(s)?.kind === 'MORNING') times.push(new Date(s.morning.announceAt).getTime());
  if (s.endgame && !s.endgame.result && currentStep(s)?.kind === 'ENDGAME_DECISION') {
    if (s.endgame.phase === 'intro' && s.endgame.votingOpensAt) times.push(new Date(s.endgame.votingOpensAt).getTime());
    if (s.endgame.phase === 'revealing' && s.endgame.revealNextAt) times.push(new Date(s.endgame.revealNextAt).getTime());
  }
  for (const o of s.offers) if (o.status === 'pending' && o.expiresAt) times.push(new Date(o.expiresAt).getTime());
  const mg = s.minigame;
  if (mg && mg.status === 'active' && currentStep(s)?.kind === 'MINIGAME') {
    if (mg.phase === 'briefing') {
      if (mg.briefingEndsAt) times.push(new Date(mg.briefingEndsAt).getTime());
    } else if (mg.phase === 'captain') {
      if (mg.captainEndsAt) times.push(new Date(mg.captainEndsAt).getTime());
    } else if (mg.phase !== 'trial') {
      const w = getModule(mg.module).nextWake?.(mg.state);
      if (w) times.push(new Date(w).getTime());
    }
  }
  return times.length ? new Date(Math.min(...times)).toISOString() : null;
}
