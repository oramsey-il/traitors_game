import type {
  BriefingView,
  LairView,
  ShortlistView,
  OutcomeView,
  PublicPlayer,
  PublicStepSummary,
  ReadyView,
  Role,
  StepView,
  Viewer,
  ViewerState,
  VoteRoundView,
} from '@traitors/shared';
import { channelsFor } from './chat';
import {
  advanceLabel,
  briefingRequired,
  discussionReady,
  gateOpen,
  gateReadyIds,
  gateRequired,
  inBriefing,
  inEndgame,
  isShortlistMission,
  miniGameViewerInfo,
  murderTargets,
  paced,
  previewPlan,
  shortlistTonight,
  unanimousPick,
} from './engine';
import { getModule } from './minigames/registry';
import {
  type GameState,
  type PlayerState,
  aliveFaithfulIds,
  aliveTraitorIds,
  currentStep,
  eligibleVoterIds,
  inGame,
  isAlive,
  isGhost,
  player,
  roleOf,
} from './state';

/**
 * projection(state, viewer) is the ONLY code path that turns game state into
 * data for a client (section 8.2). It builds every DTO from an allowlist and
 * never spreads internal objects. Every key is always present; values a viewer
 * may not see are null, so traitor and faithful payloads have the same shape.
 */
/** Captain games keep each mission secret until its teams are set (except from the trial's winner). */
function missionHidden(s: GameState, x: GameState['steps'][number], viewerId: string | null): boolean {
  if (x.kind !== 'MINIGAME') return false;
  if (x.status === 'pending') return s.config.miniGames.shuffle || !!s.captains;
  const mg = s.minigame;
  return !!s.captains && x.status === 'active' && mg?.stepIdx === x.idx && (mg.phase === 'trial' || mg.phase === 'captain') && viewerId !== mg.captainId;
}

export function project(
  s: GameState,
  viewer: Viewer,
  opts: { serverNow: Date; lastSeq: number; verifyCommitment?: (canonical: string, salt: string) => string },
): ViewerState {
  // While the survivors arrive for breakfast, the night's victim still looks alive to everyone.
  s = maskGatheringVictim(s);
  const viewerId = viewer.kind === 'player' ? viewer.playerId : null;
  const me = viewerId ? player(s, viewerId) : undefined;
  const meVisible = me && me.status !== 'removed' ? me : undefined;
  const myRole: Role | null = meVisible && s.status !== 'lobby' ? roleOf(s, meVisible.id) : null;
  const iAmTraitor = myRole === 'traitor' && !!meVisible && inGame(meVisible);
  const finished = s.status === 'finished';
  const st = currentStep(s);

  const traitorIds = iAmTraitor ? s.players.filter((p) => inGame(p) && roleOf(s, p.id) === 'traitor').map((p) => p.id) : null;

  const revealedRole = (p: PlayerState): Role | null => {
    if (finished) return roleOf(s, p.id);
    if (p.status === 'banished' && s.config.voting.revealRoleOnBanish && p.roleRevealed !== false) return p.eliminatedRole;
    if (p.status === 'murdered' && s.config.voting.revealRoleOnMurder) return p.eliminatedRole;
    if (meVisible && p.id === meVisible.id) return myRole;
    if (traitorIds && traitorIds.includes(p.id)) return 'traitor';
    return null;
  };

  const players: PublicPlayer[] = s.players
    .filter((p) => !(p.status === 'removed' && p.eliminatedBy === null))
    .map((p) => ({
      id: p.id,
      name: p.name,
      avatar: { emoji: p.avatar.emoji, color: p.avatar.color },
      isHost: p.isHost,
      isBot: p.isBot,
      publicStatus: p.status,
      inactive: p.inactive,
      revealedRole: revealedRole(p),
      eliminatedAtStep: p.eliminatedAtStep,
    }));

  const steps: PublicStepSummary[] = s.steps.map((x) => ({
    idx: x.idx,
    kind: x.kind,
    day: x.day,
    round: x.round,
    status: x.status,
    module: missionHidden(s, x, me?.id ?? null) ? null : x.module,
    variant: x.variant,
  }));

  const pendingOffer =
    meVisible && isAlive(meVisible)
      ? s.offers.find((o) => o.targetId === meVisible.id && o.status === 'pending' && o.expiresAt !== null) ?? null
      : null;

  const votingOpen =
    (st?.kind === 'ROUNDTABLE' && s.roundtable?.phase === 'voting') || (st?.kind === 'ENDGAME_DECISION' && !!s.endgame && !s.endgame.result);

  return {
    serverNow: opts.serverNow.toISOString(),
    lastSeq: opts.lastSeq,
    game: {
      id: s.id,
      code: s.code,
      name: s.name,
      status: s.status,
      theme: s.config.theme,
      day: st?.day ?? 1,
      round: st?.round ?? null,
      stepIndex: s.stepIndex,
      steps,
      paused: s.status === 'paused',
      pauseReason: s.status === 'paused' ? (s.pauseReason ?? 'host') : null,
      rematchCode: s.rematch?.code ?? null,
      openedAt: s.stepOpenedAt,
      closesAt: s.stepClosesAt,
      rehearsal: s.config.rehearsal.enabled,
      speed: s.speed ?? 1,
      buzz: s.lastBuzz ? { ...s.lastBuzz } : null,
      // Never public: how many traitors there are is part of the jeopardy.
      traitorCount: null,
      inEndgame: inEndgame(s),
      aliveCount: s.players.filter(isAlive).length,
      commitmentHash: s.commitment?.hash ?? null,
      oneDay: s.config.days === 1,
      paced: paced(s),
      captains: s.status === 'lobby' ? s.config.days === 1 && !!s.config.singleDay?.captains : !!s.captains,
      dinnerNight: s.config.days === 1 ? (s.config.singleDay?.dinnerNight ?? null) : null,
      returns: s.config.days === 1 && !!s.config.singleDay?.dinnerNight && !!s.config.singleDay?.returns,
      returned: s.returned ? { stepIndex: s.returned.stepIdx, playerIds: [...s.returned.ids] } : null,
      theatre: !!s.theatre,
    },
    me: meVisible
      ? {
          id: meVisible.id,
          name: meVisible.name,
          avatar: { emoji: meVisible.avatar.emoji, color: meVisible.avatar.color },
          isHost: meVisible.isHost,
          publicStatus: meVisible.status,
          role: myRole,
          isGhost: isGhost(meVisible),
          canVote: isAlive(meVisible) && votingOpen && s.status === 'running',
          pendingOffer: pendingOffer ? { id: pendingOffer.id, expiresAt: pendingOffer.expiresAt!, ultimatum: !!pendingOffer.ultimatum } : null,
        }
      : null,
    players,
    step: stepView(s, meVisible ?? null),
    lair: iAmTraitor ? lairView(s, meVisible!, traitorIds!) : null,
    secretMissions: meVisible
      ? (s.secretTasks ?? [])
          .filter((t) => t.playerId === meVisible.id)
          .map((t) => ({ id: t.id, text: t.text, status: t.status, checkAt: t.checkAt, reward: t.reward }))
      : null,
    myShield: !!meVisible && (s.shields ?? []).some((x) => x.playerId === meVisible.id),
    gate: gateOpen(s) ? readyView(gateReadyIds(s), gateRequired(s), meVisible ?? null) : null,
    shortlist: shortlistView(s, meVisible ?? null),
    traitors: traitorIds,
    channels: meVisible ? channelsFor(s, meVisible.id) : [],
    outcome: finished ? outcomeView(s, opts.verifyCommitment) : null,
    lobby: s.status === 'lobby' ? lobbyView(s, !!me?.isHost) : null,
    host: meVisible?.isHost ? hostView(s) : null,
  };
}

function stepView(s: GameState, me: PlayerState | null): StepView | null {
  const st = currentStep(s);
  if (!st || s.status === 'lobby') return null;
  switch (st.kind) {
    case 'INTRO':
    case 'RULES':
    case 'ROLE_REVEAL': {
      const acks = s.acks[String(st.idx)] ?? [];
      return { kind: st.kind, acked: !!me && acks.includes(me.id), ackCount: acks.length, total: s.players.filter(inGame).length };
    }
    case 'ROUNDTABLE': {
      const rt = s.roundtable;
      if (!rt || rt.stepIdx !== st.idx) return null;
      const last = rt.rounds[rt.rounds.length - 1]!;
      const rounds: VoteRoundView[] = rt.rounds.map((r) => {
        const total = r.revealOrder?.length ?? null;
        // The tie (or winner) of a round is public only once its reveal is complete and resolved.
        const resolved = r.revealOrder !== null && r.revealShown >= r.revealOrder.length && (r !== last || rt.phase === 'done');
        return {
          round: r.round,
          allowedTargets: r.allowedTargets ? [...r.allowedTargets] : null,
          status: r.status,
          votedIds: Object.keys(r.votes),
          revealed: (r.revealOrder ?? []).slice(0, r.revealShown).map((v) => ({ voterId: v.voterId, targetId: v.targetId })),
          revealTotal: total,
          tiedIds: resolved && r.tied ? [...r.tied] : null,
        };
      });
      const later = s.steps.slice(st.idx + 1);
      return {
        kind: 'ROUNDTABLE',
        phase: rt.phase,
        briefing: briefingView(s, me, rt.briefingEndsAt ?? null),
        discussion: rt.phase === 'debate' && paced(s) ? readyView(discussionReady(s), eligibleVoterIds(s), me) : null,
        revealRoleAt: rt.phase === 'farewell' ? (rt.revealRoleAt ?? null) : null,
        ordinal: s.steps.filter((x) => x.kind === 'ROUNDTABLE' && x.idx <= st.idx).length,
        isFinal: !later.some((x) => x.kind === 'ROUNDTABLE'),
        endgameNext: later[0]?.kind === 'ENDGAME_DECISION',
        continued: s.extraLoops,
        votingOpensAt: rt.votingOpensAt,
        eligibleVoterIds: eligibleVoterIds(s),
        currentRound: last.round,
        rounds,
        myVote: me ? (last.votes[me.id] ?? null) : null,
        outcome: rt.outcome ? { banishedId: rt.outcome.banishedId, method: rt.outcome.method, role: rt.outcome.role, secret: !!rt.outcome.secret } : null,
      };
    }
    case 'NIGHT': {
      const traitor = !!me && isAlive(me) && roleOf(s, me.id) === 'traitor';
      return {
        kind: 'NIGHT',
        recruitNight: traitor ? (s.night?.recruitEnabled ?? false) : null,
        recruitOnly: traitor ? !!s.night?.recruitOnly : null,
        ended: !!s.night?.ended,
        dinner: !!s.night?.dinner,
      };
    }
    case 'MORNING': {
      const m = s.morning && s.morning.stepIdx === st.idx ? s.morning : null;
      const announced = !m || m.announced !== false;
      return {
        kind: 'MORNING',
        variant: st.variant === 'dawn' ? 'dawn' : 'morning',
        victimId: announced ? (m?.victimId ?? null) : null,
        announced,
        arrivalOrder: m?.arrivalOrder ? [...m.arrivalOrder] : null,
        announceAt: announced ? null : (m?.announceAt ?? null),
        // Traitors only, once the news is out: did last night's ultimatum work?
        recruitResult: announced && m?.recruitResult && me && roleOf(s, me.id) === 'traitor' ? { ...m.recruitResult } : null,
      };
    }
    case 'MINIGAME': {
      const mg = s.minigame;
      if (!mg || mg.stepIdx !== st.idx) return null;
      const mod = getModule(mg.module);
      const vi = me ? miniGameViewerInfo(s, me.id) : null;
      const myTeam = me ? mg.teams.find((t) => t.memberIds.includes(me.id)) : undefined;
      const picking = mg.phase === 'trial' || mg.phase === 'captain';
      // Until the teams are set, only the captain knows which mission it is.
      const hidden = picking && (!me || me.id !== mg.captainId);
      return {
        kind: 'MINIGAME',
        module: hidden ? null : mod.id,
        name: hidden ? null : mod.name,
        description: hidden ? null : mod.description,
        captain: s.captains ? { id: mg.captainId ?? null, teamSize: mg.captainTeamSize ?? null, endsAt: mg.phase === 'captain' ? (mg.captainEndsAt ?? null) : null } : null,
        candidates: picking ? s.players.filter(inGame).map((p) => p.id) : null,
        teams: mg.teams.map((t) => ({ id: t.id, name: t.name, memberIds: [...t.memberIds] })),
        myTeamId: myTeam?.id ?? null,
        status: mg.status,
        phase: mg.phase === 'briefing' || mg.phase === 'trial' || mg.phase === 'captain' ? mg.phase : 'live',
        briefing: briefingView(s, me, mg.briefingEndsAt ?? null),
        ordinal: s.steps.filter((x) => x.kind === 'MINIGAME' && x.idx <= st.idx).length,
        prize: isShortlistMission(s, st.idx) ? 'shortlist' : (s.config as { advantages?: { shields?: boolean } }).advantages?.shields === false ? 'none' : 'shield',
        view: (mg.phase ?? 'live') === 'live' ? mod.playerView(mg.state, vi, mg.teams) : null,
        result: mg.result
          ? {
              teams: mg.result.teams.map((t) => ({ teamId: t.teamId, success: t.success, score: t.score, finishedAt: t.finishedAt ?? null })),
              winnerTeamId: mg.result.winnerTeamId ?? null,
              tiebreak: mg.result.tiebreak ? { tiedIds: [...mg.result.tiebreak.tiedIds], by: mg.result.tiebreak.by } : null,
            }
          : null,
      };
    }
    case 'ENDGAME_DECISION': {
      const eg = s.endgame;
      if (!eg || eg.stepIdx !== st.idx) return null;
      // Each turned-over choice carries its player's name (older games: the choice only).
      const named = (ids: string[]) => ids.filter((id) => eg.votes[id]).map((id) => ({ playerId: id as string | null, choice: eg.votes[id]! }));
      const order = eg.revealVoterIds ?? null;
      const shownCount = eg.result ? Infinity : (eg.revealShown ?? 0);
      const revealed = order
        ? named(order.slice(0, shownCount))
        : eg.revealOrder
          ? eg.revealOrder.slice(0, shownCount).map((c) => ({ playerId: null as string | null, choice: c }))
          : eg.result
            ? named(s.players.filter(isAlive).map((p) => p.id))
            : [];
      return {
        kind: 'ENDGAME_DECISION',
        phase: eg.result ? 'done' : (eg.phase ?? 'voting'),
        eligibleVoterIds: eligibleVoterIds(s),
        votedIds: Object.keys(eg.votes),
        myChoice: me ? (eg.votes[me.id] ?? null) : null,
        result: eg.result ? { ...eg.result } : null,
        votingOpensAt: eg.phase === 'intro' ? (eg.votingOpensAt ?? null) : null,
        intro: eg.phase === 'intro' && paced(s) ? readyView(discussionReady(s), eligibleVoterIds(s), me) : null,
        revealed,
        revealTotal: (eg.revealVoterIds ?? eg.revealOrder)?.length ?? null,
        revealOrderIds: eg.revealVoterIds ? [...eg.revealVoterIds] : null,
        revealTurn:
          eg.phase === 'revealing' && !eg.result && eg.revealVoterIds && (eg.revealShown ?? 0) < eg.revealVoterIds.length
            ? { playerId: eg.revealVoterIds[eg.revealShown ?? 0]!, endsAt: eg.revealNextAt ?? null }
            : null,
        alive: s.players.filter(isAlive).length,
        continued: s.extraLoops,
      };
    }
    case 'FINALE':
      return { kind: 'FINALE' };
  }
}

function maskGatheringVictim(s: GameState): GameState {
  const m = s.morning;
  const st = currentStep(s);
  if (st?.kind !== 'MORNING' || !m || m.stepIdx !== st.idx || m.announced !== false || !m.victimId) return s;
  const id = m.victimId;
  return {
    ...s,
    players: s.players.map((p) =>
      p.id === id && p.status === 'murdered' ? { ...p, status: 'alive' as const, eliminatedAtStep: null, eliminatedBy: null, eliminatedRole: null } : p,
    ),
  };
}

function readyView(ready: string[], required: string[], me: PlayerState | null): ReadyView {
  return { readyIds: ready.filter((id) => required.includes(id)), requiredIds: [...required], iAmReady: !!me && ready.includes(me.id) };
}

function briefingView(s: GameState, me: PlayerState | null, endsAt: string | null): BriefingView | null {
  if (!inBriefing(s)) return null;
  const ready = s.acks[String(s.stepIndex)] ?? [];
  const required = briefingRequired(s);
  return { readyIds: ready.filter((id) => required.includes(id)), requiredIds: required, iAmReady: !!me && ready.includes(me.id), endsAt };
}

function shortlistView(s: GameState, me: PlayerState | null): ShortlistView | null {
  const sl = s.shortlist;
  if (!sl) return null;
  const member = !!me && sl.memberIds.includes(me.id);
  return {
    teamId: sl.teamId,
    teamName: sl.teamName,
    memberIds: [...sl.memberIds],
    status: sl.status,
    names: sl.names ? [...sl.names] : null,
    method: sl.method,
    activeTonight: shortlistTonight(s),
    picks: member ? Object.fromEntries(Object.entries(sl.picks).map(([k, v]) => [k, [...v]])) : null,
    canPick: member && sl.status === 'choosing' && isAlive(me!) && s.status === 'running',
  };
}

function lairView(s: GameState, me: PlayerState, traitorIds: string[]): LairView {
  const st = currentStep(s);
  const night = st?.kind === 'NIGHT' && s.night && s.night.stepIdx === st.idx ? s.night : null;
  const alive = aliveTraitorIds(s);
  const only = (picks: Record<string, string | null>) => Object.fromEntries(alive.map((id) => [id, picks[id] ?? null]));
  return {
    traitorIds: [...traitorIds],
    lastBlocked: s.lastBlocked ? { targetId: s.lastBlocked.targetId } : null,
    canAct: isAlive(me),
    night: night
      ? {
          stepIndex: night.stepIdx,
          recruitEnabled: night.recruitEnabled,
          recruitOnly: !!night.recruitOnly,
          murderTargets: night.recruitOnly ? [] : murderTargets(s),
          ultimatum: night.recruitOnly ? ultimatumView(s, night.stepIdx) : null,
          shortlistOnly: shortlistTonight(s),
          picks: { murder: only(night.picks.murder), recruit: only(night.picks.recruit) },
          consensus: {
            murder: unanimousPick(alive, night.picks.murder),
            recruit: night.recruitEnabled ? unanimousPick(alive, night.picks.recruit) : null,
          },
        }
      : null,
  };
}

function ultimatumView(s: GameState, nightStepIdx: number): { targetId: string; status: 'pending' | 'joined' | 'refused' } | null {
  const o = s.offers.find((x) => x.nightStepIdx === nightStepIdx && x.ultimatum);
  if (!o) return null;
  return { targetId: o.targetId, status: o.status === 'pending' ? 'pending' : o.status === 'accepted' ? 'joined' : 'refused' };
}

/**
 * The finale turns over every role that was still secret, one at a time: the eliminated first, then
 * the survivors. The order is fixed per game (from the commitment salt) so every screen agrees.
 */
function finaleRevealOrder(s: GameState): string[] {
  const publicBefore = (p: PlayerState) =>
    (p.status === 'banished' && s.config.voting.revealRoleOnBanish && p.roleRevealed !== false) || (p.status === 'murdered' && s.config.voting.revealRoleOnMurder);
  const salt = s.commitment?.salt ?? s.id;
  const key = (id: string) => {
    let h = 2166136261;
    for (const ch of salt + id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    return h;
  };
  const hidden = s.players.filter((p) => s.roles[p.id] && !publicBefore(p));
  const byKey = (a: PlayerState, b: PlayerState) => key(a.id) - key(b.id);
  return [...hidden.filter((p) => !isAlive(p)).sort(byKey), ...hidden.filter(isAlive).sort(byKey)].map((p) => p.id);
}

function outcomeView(s: GameState, verify?: (canonical: string, salt: string) => string): OutcomeView | null {
  if (!s.outcome) return null;
  const c = s.commitment;
  return {
    winner: s.outcome.winner,
    reason: s.outcome.reason,
    roles: Object.fromEntries(Object.entries(s.roles).map(([id, r]) => [id, { role: r.role, originalRole: r.originalRole, recruitedAtStep: r.recruitedAtStep, returnedAtStep: r.returnedAtStep ?? null }])),
    winners: [...(s.outcome.winners ?? [])],
    finishedAt: s.finishedAt ?? null,
    revealOrder: finaleRevealOrder(s),
    commitment: c ? { hash: c.hash, salt: c.salt, verified: verify ? verify(c.canonical, c.salt) === c.hash : false } : null,
  };
}

function lobbyView(s: GameState, isHost: boolean) {
  const approved = s.players.filter((p) => p.status === 'approved').length;
  const n = approved >= 5 ? approved : s.config.players.target;
  const { plan, viability } = previewPlan(s.config, n);
  return {
    // Only the host sees a fixed traitor count they chose; everyone else sees "auto".
    config: isHost ? s.config : { ...s.config, traitors: { ...s.config.traitors, count: 'auto' as const } },
    plan: plan.map((p, idx) => ({ idx, kind: p.kind, day: p.day, round: p.round, status: 'pending' as const, module: s.config.miniGames.shuffle ? null : p.module, variant: p.variant })),
    viability: {
      // The number of traitors is never shown, not even in the lobby.
      traitors: null,
      aliveAtFinalRoundStart: viability.aliveAtFinalRoundStart,
      aliveAtEndgame: viability.aliveAtEndgame,
      warnings: viability.warnings,
      table: viability.table,
    },
    playerCount: n,
  };
}

function hostView(s: GameState) {
  const st = currentStep(s);
  const ackSteps = ['INTRO', 'RULES', 'ROLE_REVEAL'];
  return {
    pending: s.status === 'lobby' ? s.players.filter((p) => p.status === 'pending').map((p) => ({ id: p.id, name: p.name })) : [],
    advanceLabel: advanceLabel(s),
    canStartReveal: st?.kind === 'ROUNDTABLE' && s.roundtable?.phase === 'awaiting_reveal' && s.status === 'running',
    ackCount: st && ackSteps.includes(st.kind) ? (s.acks[String(st.idx)] ?? []).length : inBriefing(s) ? (s.acks[String(s.stepIndex)] ?? []).filter((id) => briefingRequired(s).includes(id)).length : null,
    scheduleMode: s.config.schedule.mode !== 'player_paced' && s.config.rehearsal.enabled ? ('relative' as const) : s.config.schedule.mode,
  };
}
