import type { Avatar, EngineEvent, EventType, HostAction, PlayerAction } from '@traitors/shared';
import { type GameConfigT, maxTraitors, parseConfig, traitorCountFor } from './config';
import { getModule, AVAILABLE_MODULES } from './minigames/registry';
import { shuffle as shuffleList } from './rng';
import { DECOY_CARDS, TRAITOR_CARDS } from './content/secret';
import { partition } from './minigames/teams';
import type { Participant, ViewerInfo } from './minigames/types';
import { type PlanStep, assignModules, checkViability, generatePlan, validatePlan } from './plan';
import { type Rng, pick, randomHex, shuffle } from './rng';
import { computeWindow, floorMinutes, localDate, revoteMs, spedUp } from './schedule';
import {
  type GameState,
  type PlayerState,
  type SecretBatch,
  type StepState,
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
  | { type: 'Tick' };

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
    pot: 0,
    potLedger: [],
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
      if (s.status === 'running') maybeAutoClose(s, ctx, em);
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
    case 'HostAdvance': {
      requireHost(a);
      requireRunning(s);
      if (cmd.stepIndex !== s.stepIndex) return; // stale click: idempotent no-op
      if (s.config.schedule.mode === 'scheduled' && !timing(s).rehearsal.enabled)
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
    case 'SendSecretMissions': {
      requireHost(a);
      requireRunning(s);
      return sendSecretMissions(s, ctx, em);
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
      if (!st || cmd.stepIndex !== s.stepIndex || !['INTRO', 'RULES', 'ROLE_REVEAL'].includes(st.kind)) return;
      if (!inGame(a)) fail('Not in the game.', 403);
      const key = String(s.stepIndex);
      const list = (s.acks[key] ??= []);
      if (!list.includes(a.id)) list.push(a.id);
      em.pub('ACK_PROGRESS', { stepIndex: s.stepIndex, count: list.length, total: s.players.filter(inGame).length });
      return;
    }
    case 'CastVote':
      requireRunning(s);
      return castVote(s, a, cmd.round, cmd.targetId, ctx, em);
    case 'SubmitNightPick':
      requireRunning(s);
      return nightPick(s, a, cmd.kind, cmd.targetId, em);
    case 'RespondRecruitOffer':
      requireRunning(s);
      return respondOffer(s, a, cmd.offerId, cmd.accept, ctx, em);
    case 'CastEndgameVote':
      requireRunning(s);
      return castEndgameVote(s, a, cmd.choice, ctx, em);
    case 'MiniGameAction':
      requireRunning(s);
      return miniGameAction(s, a, cmd.action, ctx, em);
    case 'CompleteSecretMission': {
      if (s.status !== 'running' && s.status !== 'paused') fail('The game is not running.');
      const b = (s.secretMissions ?? []).find((x) => x.id === cmd.batchId);
      if (!b || !b.cards[a.id]) fail('No such mission.', 404);
      if (b!.done[a.id]) return;
      b!.done[a.id] = ctx.now.toISOString();
      em.players('SECRET_MISSION_DONE', [a.id], { batchId: b!.id });
      return;
    }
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
  return { plan, errors: validatePlan(plan), viability: checkViability(plan, n, t) };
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
  s.startDate = s.config.schedule.startDate ?? localDate(ctx.now, s.config.schedule.timezone);

  em.pub('GAME_STARTED', { playerCount: n, traitorCount: t, commitment: s.commitment.hash });
  for (const p of approved) em.players('ROLE_ASSIGNED', [p.id], { role: s.roles[p.id]!.role });
  em.traitors('TRAITORS_REVEALED_TO_TRAITORS', { traitorIds: [...traitorIds] });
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
    module: st.module,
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
      if (!win.votingOpensAt) em.pub('VOTING_OPENED', { round: 1 });
      break;
    case 'NIGHT':
      s.night = {
        stepIdx: idx,
        recruitEnabled: st.recruitNight && s.config.recruitment.mode !== 'off',
        picks: { murder: {}, recruit: {} },
      };
      syncBuzz(s, ctx, em, 'night', 'Night falls.');
      if (inPersonOf(s).secretMissionsAtNight) sendSecretMissions(s, ctx, em);
      break;
    case 'MORNING':
      openMorning(s, idx, ctx, em);
      break;
    case 'MINIGAME':
      startMinigame(s, st, ctx, em);
      break;
    case 'ENDGAME_DECISION':
      s.endgame = { stepIdx: idx, votes: {}, result: null };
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
      else if (s.minigame) s.minigame.status = 'done';
      break;
    case 'NIGHT':
      if (mode === 'resolve') resolveNight(s, ctx, em);
      else s.morning = { stepIdx: null, nightStepIdx: st.idx, victimId: null, recruitTargetId: null };
      break;
    case 'ROUNDTABLE':
      if (s.roundtable && s.roundtable.phase !== 'done') {
        s.roundtable.phase = 'done';
        s.roundtable.outcome ??= { banishedId: null, method: 'none', role: null };
        em.pub('NO_BANISHMENT', { stepIndex: st.idx });
      }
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
  if (st.kind === 'ENDGAME_DECISION') {
    if (s.endgame && !s.endgame.result) closeEndgame(s, ctx, em);
    const decision = s.endgame?.result?.decision ?? 'continue';
    closeCurrent(s, ctx, em, 'resolve');
    if (decision === 'end') return finishByRoles(s, 'endgame', ctx, em);
    if (alivePlayers(s).length <= 2 || s.extraLoops >= s.config.endgame.maxExtraLoops)
      return finishByRoles(s, 'safety_stop', ctx, em);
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
      case 'done':
        return advance(s, ctx, em, 'resolve');
    }
  }
  if (st.kind === 'ENDGAME_DECISION' && s.endgame && !s.endgame.result) return closeEndgame(s, ctx, em);
  if (st.kind === 'FINALE') fail('The game is over.');
  return advance(s, ctx, em, 'resolve');
}

/** Label for the host's single Advance button (derived from public info only). */
export function advanceLabel(s: GameState): string | null {
  if (s.status !== 'running') return null;
  const st = currentStep(s);
  if (!st) return null;
  if (st.kind === 'ROUNDTABLE' && s.roundtable) {
    return { debate: 'Open voting', voting: 'Close voting', awaiting_reveal: 'Start reveal', revealing: null, done: 'Continue to next step' }[
      s.roundtable.phase
    ];
  }
  if (st.kind === 'ENDGAME_DECISION' && s.endgame && !s.endgame.result) return 'Close the endgame vote';
  if (st.kind === 'FINALE') return null;
  return 'Continue to next step';
}

function shiftTimers(s: GameState, delta: number) {
  const shift = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + delta).toISOString() : iso);
  s.stepClosesAt = shift(s.stepClosesAt);
  if (s.roundtable) {
    s.roundtable.votingOpensAt = shift(s.roundtable.votingOpensAt);
    s.roundtable.revealNextAt = shift(s.roundtable.revealNextAt);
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

/**
 * Every player in the game gets a card at the same moment, in the same format.
 * Alive traitors get a real sabotage card; everyone else a harmless decoy.
 */
function sendSecretMissions(s: GameState, ctx: Ctx, em: Emitter) {
  const ip = inPersonOf(s);
  const decoys = ip.decoyCards?.length ? ip.decoyCards : DECOY_CARDS;
  const real = ip.traitorCards?.length ? ip.traitorCards : TRAITOR_CARDS;
  const alive = s.players.filter(isAlive);
  const cards: SecretBatch['cards'] = {};
  for (const p of s.players.filter(inGame)) {
    const traitor = isAlive(p) && roleOf(s, p.id) === 'traitor';
    // Traitors aim at non-traitors; decoys name anyone else.
    const names = alive.filter((x) => x.id !== p.id && (!traitor || roleOf(s, x.id) !== 'traitor'));
    const target = names.length ? names[ctx.rng.int(names.length)]!.name : 'someone';
    const bank = traitor ? real : decoys;
    cards[p.id] = { text: bank[ctx.rng.int(bank.length)]!.replaceAll('{name}', target), real: traitor };
  }
  const batch: SecretBatch = { id: nextId(s, 'sm'), sentAt: ctx.now.toISOString(), stepIdx: s.stepIndex, cards, done: {} };
  s.secretMissions = [...(s.secretMissions ?? []), batch];
  syncBuzz(s, ctx, em, 'secret_missions', 'A secret mission has arrived.');
  em.pub('SECRET_MISSIONS_SENT', { batchId: batch.id, at: batch.sentAt });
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
  const v = checkViability(tail, s.players.filter(isAlive).length, s.traitorCount ?? 1);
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
  if (s.roundtable && currentStep(s)?.kind === 'ROUNDTABLE') s.roundtable.votingOpensAt = scale(s.roundtable.votingOpensAt);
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
  const min = ctx.now.getTime() + ms;
  const cur = s.stepClosesAt ? new Date(s.stepClosesAt).getTime() : 0;
  if (cur < min) s.stepClosesAt = new Date(min).toISOString();
}

function appendLoop(s: GameState, after: StepState, ctx: Ctx, em: Emitter) {
  const round = after.round !== null ? after.round + 1 : null;
  const minigamesSoFar = s.steps.filter((x) => x.kind === 'MINIGAME').length;
  const base: PlanStep[] = [
    { kind: 'MINIGAME', day: after.day, round, module: null, variant: null, recruitNight: false },
    { kind: 'ROUNDTABLE', day: after.day, round, module: null, variant: null, recruitNight: false },
    { kind: 'ENDGAME_DECISION', day: after.day, round, module: null, variant: null, recruitNight: false },
  ];
  const assigned = assignModules(base, s.config.miniGames.pool, AVAILABLE_MODULES, minigamesSoFar);
  const lastModule = [...s.steps].reverse().find((x) => x.kind === 'MINIGAME')?.module ?? null;
  const withModules = s.config.miniGames.shuffle ? shuffleMissions(assigned.map((p) => ({ ...p, module: null })), s.config, ctx, lastModule) : assigned;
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
  const payouts: Record<string, number> = {};
  if (s.config.pot.enabled && winners.length > 0) {
    const share = Math.floor(s.pot / winners.length);
    let rem = s.pot - share * winners.length;
    for (const id of winners) {
      payouts[id] = share + (rem > 0 ? 1 : 0);
      if (rem > 0) rem--;
    }
  }
  s.outcome = { winner, reason, payouts };
  em.pub('STEP_OPENED', { stepIndex: finaleIdx, kind: 'FINALE', day: s.steps[finaleIdx]!.day, round: null, closesAt: null });
  em.pub('GAME_FINISHED', {
    winner,
    reason,
    payouts,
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
    if (eligible.length > 0 && eligible.every((id) => id in r.votes)) closeVoting(s, ctx, em);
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

/** Games saved before M3 have no inPerson block in their stored config. */
function inPersonOf(s: GameState): GameConfigT['inPerson'] {
  return (s.config as Partial<GameConfigT>).inPerson ?? { secretMissionsAtNight: false };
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
  const shown = s.config.voting.revealRoleOnBanish ? role : null;
  rt.phase = 'done';
  rt.outcome = { banishedId: id, method, role: shown };
  em.pub('PLAYER_BANISHED', { playerId: id, method, role: shown });
  bumpDeadline(s, ctx, 30_000);
  checkEarlyEnd(s, ctx, em);
}

// ---------------------------------------------------------------------------
// Night, morning, recruitment (sections 3.4, 3.5)
// ---------------------------------------------------------------------------

function nightPick(s: GameState, a: PlayerState, kind: 'murder' | 'recruit', targetId: string | null, em: Emitter) {
  const st = currentStep(s);
  const night = s.night;
  if (st?.kind !== 'NIGHT' || !night) fail('It is not night.');
  if (!isAlive(a) || roleOf(s, a.id) !== 'traitor') fail('Not allowed.', 403);
  if (kind === 'recruit' && !night!.recruitEnabled) fail('There is no recruitment tonight.');
  if (targetId !== null) {
    const t = player(s, targetId);
    if (!t || !isAlive(t) || roleOf(s, t.id) !== 'faithful') fail('That player cannot be chosen.', 400);
  }
  night!.picks[kind][a.id] = targetId;
  em.traitors('NIGHT_PICK', { kind, traitorId: a.id, targetId });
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
  let recruit = night?.recruitEnabled ? valid(unanimousPick(traitors, night.picks.recruit)) : null;
  if (recruit && recruit === murder) recruit = null;
  if (recruit && s.config.recruitment.mode === 'instead_of_murder') murder = null;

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
    });
  }
  s.morning = { stepIdx: null, nightStepIdx: st.idx, victimId: murder, recruitTargetId: recruit };
  em.system('MURDER_RESOLVED', { stepIndex: st.idx, victimId: murder, recruitTargetId: recruit, picks: night?.picks ?? null });
}

function openMorning(s: GameState, idx: number, ctx: Ctx, em: Emitter) {
  const m = s.morning ?? { stepIdx: null, nightStepIdx: -1, victimId: null, recruitTargetId: null };
  m.stepIdx = idx;
  s.morning = m;
  const victimRole = m.victimId && s.config.voting.revealRoleOnMurder ? roleOf(s, m.victimId) : null;
  em.pub('MORNING_ANNOUNCEMENT', { stepIndex: idx, victimId: m.victimId, role: victimRole });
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
    onDecline(s, a.id, ctx, em);
  }
}

function onDecline(s: GameState, targetId: string, ctx: Ctx, em: Emitter) {
  if (s.config.recruitment.onDecline !== 'murder_target') return;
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
  if (s.endgame!.result) fail('The endgame vote has closed.');
  if (!isAlive(a)) fail('Only living players can vote.', 403);
  s.endgame!.votes[a.id] = choice;
  if (a.inactive) a.inactive = false;
  em.system('ENDGAME_VOTE_CAST', { voterId: a.id, choice });
  em.pub('ENDGAME_PROGRESS', { votedIds: Object.keys(s.endgame!.votes) });
  maybeAutoClose(s, ctx, em);
}

function closeEndgame(s: GameState, ctx: Ctx, em: Emitter) {
  const eg = s.endgame!;
  if (eg.result) return;
  const eligible = eligibleVoterIds(s);
  const alive = alivePlayers(s).map((p) => p.id);
  const end = alive.filter((id) => eg.votes[id] === 'END').length;
  const cont = alive.filter((id) => eg.votes[id] === 'CONTINUE').length;
  const decision = eligible.every((id) => eg.votes[id] === 'END') && cont === 0 ? 'end' : 'continue';
  eg.result = { end, cont, decision };
  em.pub('ENDGAME_RESULT', { end, cont, decision });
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
  const participants: Participant[] = s.players.filter(inGame).map((p) => ({ ...viewerInfo(s, p), name: p.name }));
  const saboteurs = participants.filter((p) => p.canSabotage).map((p) => p.playerId);
  const teams = partition(
    participants.map((p) => p.playerId),
    saboteurs,
    { target: s.config.miniGames.teamSize.target, min: s.config.miniGames.teamSize.min, placement: s.config.miniGames.traitorPlacement },
    ctx.rng,
    () => nextId(s, 't'),
  );
  const state = mod.setup({ participants, teams, rng: ctx.rng, now: ctx.now, oneDay: s.config.days === 1, usedContent: s.usedContent ?? [] });
  if (mod.contentIds) s.usedContent = [...(s.usedContent ?? []), ...mod.contentIds(state)];
  s.minigame = { stepIdx: st.idx, module: mod.id, state, teams, status: 'active', result: null };
  em.pub('MINIGAME_STARTED', { stepIndex: st.idx, module: mod.id, teams: teams.map((t) => ({ id: t.id, name: t.name, memberIds: t.memberIds })) });
}

function miniGameAction(s: GameState, a: PlayerState, action: unknown, ctx: Ctx, em: Emitter) {
  const st = currentStep(s);
  const mg = s.minigame;
  if (st?.kind !== 'MINIGAME' || !mg || mg.stepIdx !== st.idx) fail('There is no mission right now.');
  if (mg!.status !== 'active') fail('This mission is over.');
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
  const mod = getModule(mg.module);
  const result = mod.result(mg.state);
  mg.status = 'done';
  mg.result = result;
  let applied = 0;
  if (s.config.pot.enabled) {
    const next = Math.max(0, s.pot + result.potDelta);
    applied = next - s.pot;
    s.pot = next;
    s.potLedger.push({ delta: applied, reason: `${mod.name}`, stepIdx: mg.stepIdx, at: ctx.now.toISOString() });
  }
  em.pub('MINIGAME_RESULT', { stepIndex: mg.stepIdx, module: mg.module, teams: result.teams, potDelta: applied });
  if (applied !== 0) em.pub('POT_CHANGED', { pot: s.pot, delta: applied });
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
      onDecline(s, o.targetId, ctx, em);
      if (s.status !== 'running') return;
    }
  }

  const st = currentStep(s);
  if (!st || st.status !== 'active') return;
  const mg = s.minigame;
  if (st.kind === 'MINIGAME' && mg && mg.status === 'active' && mg.stepIdx === st.idx) {
    const mod = getModule(mg.module);
    const r = mod.onTick?.(mg.state, { now: ctx.now, rng: ctx.rng, teams: mg.teams });
    if (r) {
      mg.state = r.state;
      for (const e of r.events) em.raw(e);
      if (mod.isDone(mg.state)) finishMinigame(s, ctx, em);
    }
  }
  const due = s.stepClosesAt !== null && now >= new Date(s.stepClosesAt).getTime();

  if (st.kind === 'ROUNDTABLE' && s.roundtable) {
    const rt = s.roundtable;
    if (rt.phase === 'debate' && rt.votingOpensAt && now >= new Date(rt.votingOpensAt).getTime()) openVoting(s, em);
    if (rt.phase === 'revealing') tickReveal(s, ctx, em);
    if (s.status !== 'running') return;
    const dueNow = s.stepClosesAt !== null && now >= new Date(s.stepClosesAt).getTime();
    if (!dueNow) return;
    switch (rt.phase) {
      case 'debate':
      case 'voting':
        closeVoting(s, ctx, em);
        startReveal(s, ctx, em);
        return;
      case 'awaiting_reveal':
        return startReveal(s, ctx, em);
      case 'revealing':
        return;
      case 'done':
        return advance(s, ctx, em, 'resolve');
    }
  }
  if (!due) return;
  if (st.kind === 'ENDGAME_DECISION' && s.endgame && !s.endgame.result) return closeEndgame(s, ctx, em);
  if (st.kind === 'FINALE') return;
  advance(s, ctx, em, 'resolve');
}

/** The next instant at which a Tick could change anything (server-side scheduling only). */
export function nextWakeAt(s: GameState): string | null {
  if (s.status !== 'running') return null;
  const times: number[] = [];
  if (s.stepClosesAt) times.push(new Date(s.stepClosesAt).getTime());
  if (s.roundtable && currentStep(s)?.kind === 'ROUNDTABLE') {
    if (s.roundtable.phase === 'debate' && s.roundtable.votingOpensAt) times.push(new Date(s.roundtable.votingOpensAt).getTime());
    if (s.roundtable.phase === 'revealing' && s.roundtable.revealNextAt) times.push(new Date(s.roundtable.revealNextAt).getTime());
  }
  for (const o of s.offers) if (o.status === 'pending' && o.expiresAt) times.push(new Date(o.expiresAt).getTime());
  const mg = s.minigame;
  if (mg && mg.status === 'active' && currentStep(s)?.kind === 'MINIGAME') {
    const w = getModule(mg.module).nextWake?.(mg.state);
    if (w) times.push(new Date(w).getTime());
  }
  return times.length ? new Date(Math.min(...times)).toISOString() : null;
}
