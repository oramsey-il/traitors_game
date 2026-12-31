import type { EngineEvent, Role } from '@traitors/shared';
import { canSee } from '@traitors/shared';
import {
  type Command,
  type GameConfigInput,
  type GameState,
  type Rng,
  botCommand,
  checkEventAudiences,
  checkInvariants,
  createGame,
  decide,
  getModule,
  inGame,
  isAlive,
  previewPlan,
  project,
  seededRng,
  shuffle,
} from '../src';
import { AV, sha256 } from './helpers';

/**
 * Leak test by non-interference: for a viewer, randomly change every secret
 * they are not allowed to know. If their projection changes, something leaked.
 */
export function perturb(s: GameState, viewerId: string | null, rng: Rng): GameState {
  const p = structuredClone(s);
  if (p.status === 'lobby' || p.status === 'finished') return p;
  const viewer = viewerId ? p.players.find((x) => x.id === viewerId) : undefined;
  const viewerIsTraitor = !!viewer && inGame(viewer) && p.roles[viewer.id]?.role === 'traitor';

  // 1. Roles of players whose role the viewer cannot know: permute them.
  if (!viewerIsTraitor) {
    const hidden = p.players.filter((x) => {
      if (x.id === viewerId) return false;
      // Banished players' roles are public once revealed; not during their last words, and never in the endgame.
      if (x.status === 'banished' && p.config.voting.revealRoleOnBanish && x.roleRevealed !== false) return false;
      if (x.status === 'murdered' && p.config.voting.revealRoleOnMurder) return false;
      return !!p.roles[x.id];
    });
    const roles = shuffle(
      hidden.map((x) => p.roles[x.id]!),
      rng,
    );
    hidden.forEach((x, i) => {
      p.roles[x.id] = roles[i]!;
      if (x.eliminatedRole) x.eliminatedRole = roles[i]!.role as Role;
    });
    // Night picks belong to traitors only.
    if (p.night) {
      const faithful = p.players.filter((x) => isAlive(x)).map((x) => x.id);
      for (const kind of ['murder', 'recruit'] as const) {
        p.night.picks[kind] = {};
        for (const id of faithful) if (rng.int(2) === 0) p.night.picks[kind][id] = faithful[rng.int(faithful.length)]!;
      }
      p.night.recruitEnabled = rng.int(2) === 0;
    }
  }

  // 2. Other players' votes in rounds that are not fully revealed.
  if (p.roundtable) {
    const aliveIds = p.players.filter(isAlive).map((x) => x.id);
    for (const r of p.roundtable.rounds) {
      for (const voter of Object.keys(r.votes)) {
        if (voter === viewerId) continue;
        if (r.status === 'open') r.votes[voter] = aliveIds[rng.int(aliveIds.length)]!;
      }
      if (r.revealOrder) {
        const shown = r.revealOrder.slice(0, r.revealShown);
        const rest = r.revealOrder.slice(r.revealShown);
        const targets = shuffle(
          rest.map((v) => v.targetId),
          rng,
        );
        r.revealOrder = [...shown, ...shuffle(rest, rng).map((v, i) => ({ voterId: v.voterId, targetId: targets[i] ?? null }))];
        const fullyResolved = r.revealShown >= r.revealOrder.length;
        if (!fullyResolved) {
          r.tally = { x: rng.int(9) };
          r.tied = [aliveIds[rng.int(aliveIds.length)]!];
        }
      }
    }
  }

  // 3. Other players' endgame choices before the result.
  if (p.endgame && !p.endgame.result) {
    // Choices already turned over are public (with names); the rest could be anything.
    const shownIds = new Set((p.endgame.revealVoterIds ?? []).slice(0, p.endgame.revealShown ?? 0));
    for (const id of Object.keys(p.endgame.votes)) if (id !== viewerId && !shownIds.has(id)) p.endgame.votes[id] = rng.int(2) ? 'END' : 'CONTINUE';
    // Choices not yet turned over could be anything.
    if (p.endgame.revealOrder) {
      const shown = p.endgame.revealShown ?? 0;
      p.endgame.revealOrder = p.endgame.revealOrder.map((c, i) => (i < shown ? c : rng.int(2) ? 'END' : 'CONTINUE'));
    }
  }

  // 4. Offers to other players.
  // Traitors see their own ultimatum (who it went to, and the answer); everyone else sees only offers made to them.
  p.offers = p.offers.filter((o) => o.targetId === viewerId || (viewerIsTraitor && o.ultimatum));
  if (p.morning) {
    p.morning.recruitTargetId = null;
    if (!viewerIsTraitor) p.morning.recruitResult = rng.int(2) ? null : { targetId: p.players[rng.int(p.players.length)]!.id, joined: rng.int(2) === 0 };
  }

  // 5. Other players' secret missions, their results and rewards; the deal plan; other players' shields.
  const statuses = ['active', 'succeeded', 'failed'] as const;
  for (const t of p.secretTasks ?? []) {
    if (t.playerId === viewerId) continue;
    t.text = `mission ${rng.int(1000)}`;
    t.status = statuses[rng.int(3)]!;
    t.reward = rng.int(2) ? `clue ${rng.int(1000)}` : null;
    t.targetId = rng.int(2) ? viewerId : null;
  }
  if (rng.int(2) && p.secretTasks) p.secretTasks.push({ ...p.secretTasks[0]!, id: 'fake', playerId: 'nobody' });
  if (p.secretPlan) for (const id of Object.keys(p.secretPlan)) if (id !== viewerId) p.secretPlan[id] = rng.int(2) ? [0] : [0, 1];
  const mine = (p.shields ?? []).filter((x) => x.playerId === viewerId);
  const others = p.players.filter((x) => isAlive(x) && x.id !== viewerId).map((x) => x.id);
  p.shields = [...mine, ...(rng.int(2) && others.length ? [{ playerId: others[rng.int(others.length)]!, grantedAtStep: 0 }] : [])];
  if (!viewerIsTraitor) p.lastBlocked = rng.int(2) && others.length ? { nightStepIdx: 0, targetId: others[rng.int(others.length)]! } : null;

  // 6. Mission secrets (hands, private answers, jams, other teams' live state).
  if (p.minigame) {
    const mod = getModule(p.minigame.module);
    if (mod.perturb && p.minigame.state != null) p.minigame.state = mod.perturb(p.minigame.state, viewerId, rng, p.minigame.teams);
  }

  // 7. The shortlist team's picks are visible only to that team.
  if (p.shortlist && !(viewerId && p.shortlist.memberIds.includes(viewerId))) {
    const alive = p.players.filter(isAlive).map((x) => x.id);
    p.shortlist.picks = Object.fromEntries(p.shortlist.memberIds.map((id) => [id, alive.filter(() => rng.int(3) === 0).slice(0, 3)]));
  }
  return p;
}

function strip(v: unknown) {
  return JSON.parse(JSON.stringify(v));
}

export interface SimOptions {
  seed: number;
  players: number;
  config: GameConfigInput;
  maxCommands?: number;
  leakChecksEvery?: number;
}

export interface SimResult {
  finished: boolean;
  commands: number;
  winner: string | null;
  errors: string[];
  state: GameState;
  events: EngineEvent[];
}

/** Play a full random game through the engine, checking invariants and leaks along the way. */
export function simulateGame(opts: SimOptions): SimResult {
  const rng = seededRng(opts.seed);
  let now = new Date('2026-12-28T08:00:00Z');
  const ctx = { now, rng, sha256 };
  let s = createGame({ id: 'sim', code: 'SIMSIM', config: opts.config, host: { id: 'p0', name: 'Host', avatar: AV }, now });
  const errors: string[] = [];
  const events: EngineEvent[] = [];
  let commands = 0;
  const max = opts.maxCommands ?? 20_000;
  const leakEvery = opts.leakChecksEvery ?? 25;

  const apply = (cmd: Command): boolean => {
    ctx.now = now;
    const res = decide(s, cmd, ctx);
    commands++;
    if (!res.ok) return false;
    const aliveBefore = s.players.filter(isAlive).length;
    const inv = checkInvariants(res.state);
    const aud = checkEventAudiences(res.events);
    if (inv.length || aud.length) errors.push(`${cmd.type}: ${[...inv, ...aud].join('; ')}`);
    // Nobody comes back to life, except through the knock at the door (and then by at most two).
    const back = res.events.find((e) => e.type === 'GUESTS_RETURNED');
    const grew = res.state.players.filter(isAlive).length - aliveBefore;
    if (grew > 0 && s.status !== 'lobby' && (!back || grew > 2)) errors.push(`${cmd.type}: alive count increased`);
    for (const e of res.events) {
      if (e.type === 'MURDER_RESOLVED' && e.payload.victimId) {
        const traitors = s.players.filter((x) => isAlive(x) && s.roles[x.id]?.role === 'traitor').map((x) => x.id);
        const picks = s.night?.picks.murder ?? {};
        // A refused ultimatum is a murder nobody picked: the target chose death.
        const refused = !!s.night?.recruitOnly && s.offers.some((o) => o.ultimatum && o.targetId === e.payload.victimId && o.nightStepIdx === s.night!.stepIdx);
        if (!refused && !traitors.every((t) => picks[t] === e.payload.victimId)) errors.push('murder without unanimity');
      }
    }
    s = res.state;
    events.push(...res.events);
    return true;
  };

  for (let i = 1; i < opts.players; i++) {
    apply({ type: 'JoinGame', playerId: `p${i}`, name: `P${i}`, avatar: AV });
    apply({ type: 'ApprovePlayer', actorId: 'p0', playerId: `p${i}` });
  }
  if (!apply({ type: 'StartGame', actorId: 'p0' })) {
    // Refusing to start is correct only when the viability checker blocks this shape.
    const blocked = previewPlan(s.config, opts.players).viability.warnings.some((w) => w.blocking);
    return { finished: false, commands, winner: null, errors: blocked ? [] : ['could not start'], state: s, events };
  }

  const ids = s.players.map((p) => p.id);
  let paused = false;
  while (s.status !== 'finished' && commands < max) {
    const roll = rng.int(100);
    if (paused) {
      now = new Date(now.getTime() + rng.int(120_000));
      apply({ type: 'HostResume', actorId: 'p0' });
      paused = false;
    } else if (roll < 60) {
      const bot = ids[rng.int(ids.length)]!;
      const cmd = botCommand(s, bot, rng);
      if (cmd) apply(cmd);
    } else if (roll < 75) {
      now = new Date(now.getTime() + rng.int(90_000));
      apply({ type: 'Tick' });
    } else if (roll < 85) {
      if (s.minigame?.phase === 'trial' && rng.int(3)) {
        // The host names a trial winner (sometimes nobody).
        const alive = s.players.filter((p) => p.status === 'alive').map((p) => p.id);
        apply({ type: 'ChooseCaptain', actorId: 'p0', stepIndex: s.stepIndex, playerId: rng.int(5) ? alive[rng.int(alive.length)]! : null });
      } else apply({ type: 'HostAdvance', actorId: 'p0', stepIndex: s.stepIndex });
    } else if (roll < 90) {
      // time warp to the next deadline
      if (s.stepClosesAt) now = new Date(Math.max(now.getTime(), new Date(s.stepClosesAt).getTime()) + 1000);
      apply({ type: 'Tick' });
    } else if (roll < 91) {
      paused = apply({ type: 'HostPause', actorId: 'p0' });
    } else if (roll < 92) {
      apply({ type: 'HostSkip', actorId: 'p0', stepIndex: s.stepIndex });
    } else if (roll < 93) {
      apply({ type: 'HostExtend', actorId: 'p0', minutes: 5 });
    } else if (roll < 94 && s.status === 'running') {
      const target = ids[1 + rng.int(ids.length - 1)]!;
      apply({ type: 'SetInactive', actorId: 'p0', playerId: target, inactive: rng.int(2) === 0 });
    } else {
      // random garbage commands must be rejected or harmless
      const actor = ids[rng.int(ids.length)]!;
      const target = ids[rng.int(ids.length)]!;
      const junk: Command[] = [
        { type: 'CastVote', actorId: actor, round: 1 + rng.int(3), targetId: target },
        { type: 'SubmitNightPick', actorId: actor, kind: rng.int(2) ? 'murder' : 'recruit', targetId: target },
        { type: 'CastEndgameVote', actorId: actor, choice: rng.int(2) ? 'END' : 'CONTINUE' },
        { type: 'StartReveal', actorId: actor },
        { type: 'PickCaptainTeam', actorId: actor, stepIndex: s.stepIndex, memberIds: [target] },
        { type: 'ChooseCaptain', actorId: actor, stepIndex: s.stepIndex, playerId: target },
        { type: 'HostAdvance', actorId: actor, stepIndex: s.stepIndex },
        { type: 'MiniGameAction', actorId: actor, action: { type: 'guess', code: String(rng.int(10000)).padStart(4, '0') } },
      ];
      apply(junk[rng.int(junk.length)]!);
    }

    if (commands % leakEvery === 0) errors.push(...leakCheck(s, rng, now));
  }
  errors.push(...leakCheck(s, rng, now));
  return { finished: s.status === 'finished', commands, winner: s.outcome?.winner ?? null, errors, state: s, events };
}

export function leakCheck(s: GameState, rng: Rng, now: Date, projector: typeof project = project): string[] {
  const errors: string[] = [];
  const viewers: Array<{ kind: 'player'; playerId: string } | { kind: 'table' }> = [{ kind: 'table' }];
  for (const p of s.players) viewers.push({ kind: 'player', playerId: p.id });
  for (const v of viewers) {
    const id = v.kind === 'player' ? v.playerId : null;
    const base = strip(projector(s, v, { serverNow: now, lastSeq: 0 }));
    for (let k = 0; k < 2; k++) {
      const alt = strip(projector(perturb(s, id, rng), v, { serverNow: now, lastSeq: 0 }));
      const a = JSON.stringify(base);
      const b = JSON.stringify(alt);
      if (a !== b) {
        errors.push(`LEAK for ${id ?? 'table'} at step ${s.steps[s.stepIndex]?.kind}: ${firstDiff(base, alt)}`);
        break;
      }
    }
  }
  return errors;
}

function firstDiff(a: unknown, b: unknown, path = ''): string {
  if (JSON.stringify(a) === JSON.stringify(b)) return '';
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return `${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
    if (d) return d;
  }
  return path;
}

/** Events a viewer would receive over SSE. */
export function eventsFor(events: EngineEvent[], viewerId: string) {
  return events.filter((e) => canSee(e.audience, { kind: 'player', playerId: viewerId }));
}
