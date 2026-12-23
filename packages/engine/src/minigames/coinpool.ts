import { earliest, graceMs, locksAt, majority, roundReady, teamOf } from './common';
import type { MiniGameModule, ModuleEvent, ViewerInfo } from './types';

/**
 * Coin Pool (section 11.3.2): trust and skimming. Each round every member is
 * privately dealt a hand of 2 to 5 coins and secretly puts some or all of it
 * into the team pool. Only the round total is revealed. The pool grows by
 * half again and goes to the prize pot. Because hands differ and are private,
 * a low total could be bad luck or a traitor skimming.
 */

export interface CoinTeam {
  memberIds: string[];
  round: number;
  hands: Record<string, number[]>;
  gifts: Record<string, number>;
  majorityAt: string | null;
  totals: number[];
}

export interface CoinState {
  rounds: number;
  multiplier: number;
  grace: number;
  teams: Record<string, CoinTeam>;
}

const done = (t: CoinTeam, s: CoinState) => t.round >= s.rounds;
const poolOf = (t: CoinTeam, s: CoinState) => Math.round(t.totals.reduce((a, b) => a + b, 0) * s.multiplier);

function resolveRound(t: CoinTeam) {
  t.totals.push(Object.values(t.gifts).reduce((a, b) => a + b, 0));
  t.round += 1;
  t.gifts = {};
  t.majorityAt = null;
}

function teamEvent(teamId: string, memberIds: string[], payload: Record<string, unknown>): ModuleEvent {
  return { type: 'MINIGAME_UPDATED', audience: { kind: 'team', teamId, ids: [...memberIds] }, payload: { teamId, ...payload } };
}

export const coinPool: MiniGameModule<CoinState> = {
  id: 'coin_pool',
  name: 'Coin Pool',
  description:
    'Three rounds. Each round you are secretly dealt 2 to 5 coins and choose how many to put in your team’s pool. Only the total is revealed. The pool grows by half again and goes to the prize pot. Faithful give everything; a traitor skims and blames the deal.',
  tags: ['remote', 'in_person'],
  minPlayers: 2,
  maxPlayers: 20,
  durationMinutes: { multiDay: 8 * 60, singleDay: 8 },
  teamSizeRange: [2, 5],

  setup(ctx) {
    const rounds = 3;
    const state: CoinState = { rounds, multiplier: 1.5, grace: graceMs(ctx.oneDay), teams: {} };
    for (const team of ctx.teams) {
      const hands: Record<string, number[]> = {};
      for (const id of team.memberIds) hands[id] = Array.from({ length: rounds }, () => 2 + ctx.rng.int(4));
      state.teams[team.id] = { memberIds: [...team.memberIds], round: 0, hands, gifts: {}, majorityAt: null, totals: [] };
    }
    return state;
  },

  playerView(state, viewer, teams) {
    const summary = teams.map((tm) => {
      const t = state.teams[tm.id];
      return { teamId: tm.id, round: t ? Math.min(t.round, state.rounds) : 0, pool: t ? poolOf(t, state) : 0, done: t ? done(t, state) : true };
    });
    const team = viewer ? teamOf(teams, viewer.playerId) : null;
    const t = team ? state.teams[team.id] : undefined;
    if (!viewer || !team || !t) return { teamId: null, rounds: state.rounds, multiplier: state.multiplier, current: null, totals: [], pool: null, summary };
    return {
      teamId: team.id,
      rounds: state.rounds,
      multiplier: state.multiplier,
      current: done(t, state)
        ? null
        : {
            round: t.round,
            myHand: t.hands[viewer.playerId]?.[t.round] ?? 0,
            myGift: t.gifts[viewer.playerId] ?? null,
            givenIds: t.memberIds.filter((id) => id in t.gifts),
            locksAt: locksAt(t.majorityAt, state.grace),
          },
      totals: [...t.totals],
      pool: poolOf(t, state),
      summary,
    };
  },

  handleAction(state, viewer, action, ctx) {
    const a = action as { type?: unknown; coins?: unknown };
    if (a?.type !== 'give' || typeof a.coins !== 'number' || !Number.isInteger(a.coins) || a.coins < 0) return { error: 'Unknown action' };
    const team = teamOf(ctx.teams, viewer.playerId);
    if (!team) return { error: 'You are not on a team' };
    const cur = state.teams[team.id];
    if (!cur || done(cur, state)) return { error: 'Your team has finished' };
    if (viewer.playerId in cur.gifts) return { error: 'You have already given this round' };
    const hand = cur.hands[viewer.playerId]?.[cur.round] ?? 0;
    if (a.coins > hand) return { error: `You only have ${hand} coins this round` };
    const next = structuredClone(state);
    const t = next.teams[team.id]!;
    t.gifts[viewer.playerId] = a.coins;
    if (!t.majorityAt && Object.keys(t.gifts).length >= majority(t.memberIds.length)) t.majorityAt = ctx.now.toISOString();
    const events: ModuleEvent[] = [teamEvent(team.id, team.memberIds, { given: Object.keys(t.gifts).length })];
    if (roundReady(Object.keys(t.gifts).length, t.memberIds.length, t.majorityAt, state.grace, ctx.now)) {
      resolveRound(t);
      events.push(teamEvent(team.id, team.memberIds, { round: t.round, total: t.totals.at(-1) }));
      if (done(t, next)) events.push({ type: 'MINIGAME_UPDATED', audience: { kind: 'public' }, payload: { teamId: team.id, finished: true } });
    }
    return { state: next, events };
  },

  onTick(state, ctx) {
    let next: CoinState | null = null;
    const events: ModuleEvent[] = [];
    for (const [id, t0] of Object.entries(state.teams)) {
      if (done(t0, state) || !roundReady(Object.keys(t0.gifts).length, t0.memberIds.length, t0.majorityAt, state.grace, ctx.now)) continue;
      next ??= structuredClone(state);
      const t = next.teams[id]!;
      resolveRound(t);
      events.push(teamEvent(id, t.memberIds, { round: t.round, total: t.totals.at(-1) }));
      if (done(t, next)) events.push({ type: 'MINIGAME_UPDATED', audience: { kind: 'public' }, payload: { teamId: id, finished: true } });
    }
    return next ? { state: next, events } : null;
  },

  nextWake(state) {
    return earliest(Object.values(state.teams).map((t) => (done(t, state) ? null : locksAt(t.majorityAt, state.grace))));
  },

  isDone(state) {
    return Object.values(state.teams).every((t) => done(t, state));
  },

  result(state) {
    let potDelta = 0;
    const teams = Object.entries(state.teams).map(([teamId, t]) => {
      const score = poolOf(t, state);
      potDelta += score;
      // Judged on the public totals only (hands stay secret): 3+ coins per member per round.
      const given = t.totals.reduce((a, b) => a + b, 0);
      return { teamId, success: given >= 3 * t.memberIds.length * state.rounds, score };
    });
    return { teams, potDelta };
  },

  botAction(state, viewer: ViewerInfo, rng) {
    const t = Object.values(state.teams).find((x) => x.memberIds.includes(viewer.playerId));
    if (!t || done(t, state) || viewer.playerId in t.gifts || rng.int(3) === 0) return null;
    const hand = t.hands[viewer.playerId]?.[t.round] ?? 0;
    const coins = viewer.canSabotage ? Math.max(0, hand - 1 - rng.int(2)) : hand;
    return { type: 'give', coins };
  },

  perturb(state, viewerId, rng) {
    const p = structuredClone(state);
    for (const t of Object.values(p.teams)) {
      for (const id of t.memberIds) {
        if (id === viewerId) continue;
        t.hands[id] = (t.hands[id] ?? []).map(() => 2 + rng.int(4));
        if (id in t.gifts) t.gifts[id] = rng.int(3);
      }
    }
    return p;
  },
};
