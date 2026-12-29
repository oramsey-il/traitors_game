import { DATED, type DatedEvent } from '../content/dated';
import { type Rng, shuffle } from '../rng';
import { earliest, graceMs, locksAt, majority, roundReady, teamOf } from './common';
import type { MiniGameModule, ModuleEvent, ViewerInfo } from './types';

/**
 * Timeline: each round shows five historical events. Every member privately
 * puts them in date order; the team's order is the average of everyone's
 * (ties go to the first order submitted). Points for each event in the right
 * place. Nobody sees a teammate's order, only how many have submitted, so the
 * team has to argue it out in chat. Each traitor secretly knows the year of
 * one event, and can use it to sound sure while steering the team wrong.
 */

const PER_ROUND = 5;
const POINTS_PER_PLACE = 2;

export interface TimelineTeam {
  memberIds: string[];
  /** Per round: the event ids, in the order they are displayed (not the answer). */
  rounds: string[][];
  idx: number;
  /** Member id -> their order (event ids, earliest first). */
  orders: Record<string, string[]>;
  firstBy: string[];
  majorityAt: string | null;
  results: Array<{ teamOrder: string[] | null; correctPlaces: number }>;
  /** Saboteur id -> [round, event id] whose year they are shown. */
  insights: Record<string, [number, string]>;
  finishedAt: string | null;
}

export interface TimelineState {
  grace: number;
  teams: Record<string, TimelineTeam>;
}

const BY_ID = new Map<string, DatedEvent>(DATED.map((e) => [e.id, e]));
const SORTED = [...DATED].sort((a, b) => a.year - b.year);

export const yearText = (y: number) => (y < 0 ? `${-y} BC` : String(y));

/** Five events with different years from a random stretch of history, so neighbours are close and ordering is hard. */
function drawRound(used: Set<string>, rng: Rng): DatedEvent[] {
  for (let attempt = 0; attempt < 40; attempt++) {
    const width = 30;
    const start = rng.int(Math.max(1, SORTED.length - width));
    const window = SORTED.slice(start, start + width).filter((e) => !used.has(e.id) || attempt > 20);
    const picked: DatedEvent[] = [];
    for (const e of shuffle(window, rng)) {
      if (picked.length === PER_ROUND) break;
      if (picked.some((p) => p.year === e.year)) continue;
      picked.push(e);
    }
    if (picked.length === PER_ROUND) return picked;
  }
  // Fallback: any five distinct years.
  const picked: DatedEvent[] = [];
  for (const e of shuffle(DATED, rng)) {
    if (picked.length === PER_ROUND) break;
    if (!picked.some((p) => p.year === e.year)) picked.push(e);
  }
  return picked;
}

const correctOrder = (ids: string[]) => [...ids].sort((a, b) => BY_ID.get(a)!.year - BY_ID.get(b)!.year);

/** Average position across members; ties keep the earliest submitter's order. */
function combine(t: TimelineTeam): string[] | null {
  const orders = t.firstBy.map((id) => t.orders[id]).filter((o): o is string[] => !!o);
  if (orders.length === 0) return null;
  const ids = t.rounds[t.idx]!;
  const score = new Map(ids.map((id) => [id, orders.reduce((sum, o) => sum + o.indexOf(id), 0) / orders.length]));
  const first = orders[0]!;
  return [...ids].sort((a, b) => score.get(a)! - score.get(b)! || first.indexOf(a) - first.indexOf(b));
}

function resolveRound(t: TimelineTeam, now: Date) {
  const ids = t.rounds[t.idx];
  if (!ids) return;
  const teamOrder = combine(t);
  const truth = correctOrder(ids);
  const correctPlaces = teamOrder ? teamOrder.filter((id, i) => truth[i] === id).length : 0;
  t.results.push({ teamOrder, correctPlaces });
  t.idx += 1;
  t.orders = {};
  t.firstBy = [];
  t.majorityAt = null;
  if (done(t)) t.finishedAt = now.toISOString();
}

const done = (t: TimelineTeam) => t.idx >= t.rounds.length;

function teamEvent(teamId: string, memberIds: string[], payload: Record<string, unknown>): ModuleEvent {
  return { type: 'MINIGAME_UPDATED', audience: { kind: 'team', teamId, ids: [...memberIds] }, payload: { teamId, ...payload } };
}

const card = (id: string) => ({ id, text: BY_ID.get(id)?.text ?? '' });

export const timeline: MiniGameModule<TimelineState> = {
  id: 'timeline',
  name: 'Timeline',
  description:
    'Each round shows five moments from history. Put them in date order, earliest first. Each of you orders them privately and your team’s order is the average of everyone’s. You cannot see your teammates’ orders, so argue it out in team chat. 2 points for every event in the right place. Beware: each traitor secretly knows the year of one event.',
  tags: ['remote', 'in_person'],
  minPlayers: 2,
  maxPlayers: 20,
  durationMinutes: { multiDay: 8 * 60, singleDay: 12 },
  teamSizeRange: [2, 5],

  setup(ctx) {
    const n = ctx.oneDay ? 3 : 4;
    const used = new Set(ctx.usedContent);
    const rounds: string[][] = [];
    for (let i = 0; i < n; i++) {
      const evs = drawRound(used, ctx.rng);
      evs.forEach((e) => used.add(e.id));
      rounds.push(shuffle(evs.map((e) => e.id), ctx.rng));
    }
    const saboteurs = new Set(ctx.participants.filter((p) => p.canSabotage).map((p) => p.playerId));
    const state: TimelineState = { grace: graceMs(ctx.oneDay), teams: {} };
    for (const team of ctx.teams) {
      const insights: Record<string, [number, string]> = {};
      for (const id of team.memberIds) {
        if (!saboteurs.has(id)) continue;
        const r = ctx.rng.int(n);
        insights[id] = [r, rounds[r]![ctx.rng.int(PER_ROUND)]!];
      }
      state.teams[team.id] = {
        memberIds: [...team.memberIds],
        rounds: rounds.map((r) => [...r]),
        idx: 0,
        orders: {},
        firstBy: [],
        majorityAt: null,
        results: [],
        insights,
        finishedAt: null,
      };
    }
    return state;
  },

  playerView(state, viewer, teams) {
    const summary = teams.map((tm) => {
      const t = state.teams[tm.id];
      return {
        teamId: tm.id,
        answered: t?.results.length ?? 0,
        total: t?.rounds.length ?? 0,
        correct: t?.results.reduce((s, r) => s + r.correctPlaces, 0) ?? 0,
        done: t ? done(t) : true,
      };
    });
    const team = viewer ? teamOf(teams, viewer.playerId) : null;
    const t = team ? state.teams[team.id] : undefined;
    if (!viewer || !team || !t) return { teamId: null, current: null, history: [], summary, perRound: PER_ROUND };
    const ids = done(t) ? null : t.rounds[t.idx]!;
    const ins = t.insights[viewer.playerId];
    const history = t.results.map((r, i) => ({
      truth: correctOrder(t.rounds[i]!).map((id) => ({ ...card(id), year: yearText(BY_ID.get(id)!.year) })),
      teamOrder: r.teamOrder ? r.teamOrder.map((id) => card(id).text) : null,
      correctPlaces: r.correctPlaces,
    }));
    return {
      teamId: team.id,
      perRound: PER_ROUND,
      current: ids
        ? {
            index: t.idx,
            total: t.rounds.length,
            events: ids.map(card),
            myOrder: t.orders[viewer.playerId] ?? null,
            answered: Object.keys(t.orders).length,
            teamSize: t.memberIds.length,
            locksAt: locksAt(t.majorityAt, state.grace),
            insight: viewer.canSabotage && ins && ins[0] === t.idx ? { ...card(ins[1]), year: yearText(BY_ID.get(ins[1])!.year) } : null,
          }
        : null,
      history,
      summary,
    };
  },

  handleAction(state, viewer, action, ctx) {
    const a = action as { type?: unknown; order?: unknown };
    if (a?.type !== 'order' || !Array.isArray(a.order)) return { error: 'Unknown action' };
    const team = teamOf(ctx.teams, viewer.playerId);
    if (!team) return { error: 'You are not on a team' };
    const cur = state.teams[team.id];
    if (!cur || done(cur)) return { error: 'Your team has finished' };
    const ids = cur.rounds[cur.idx]!;
    const order = a.order as unknown[];
    if (order.length !== ids.length || new Set(order).size !== ids.length || !order.every((x) => typeof x === 'string' && ids.includes(x)))
      return { error: 'Put all five events in order' };
    if (viewer.playerId in cur.orders) return { error: 'You have already submitted your order' };
    const next = structuredClone(state);
    const t = next.teams[team.id]!;
    t.orders[viewer.playerId] = order as string[];
    t.firstBy.push(viewer.playerId);
    if (!t.majorityAt && Object.keys(t.orders).length >= majority(t.memberIds.length)) t.majorityAt = ctx.now.toISOString();
    const events: ModuleEvent[] = [teamEvent(team.id, team.memberIds, { answered: Object.keys(t.orders).length })];
    if (roundReady(Object.keys(t.orders).length, t.memberIds.length, t.majorityAt, state.grace, ctx.now)) {
      resolveRound(t, ctx.now);
      events.push(teamEvent(team.id, team.memberIds, { round: t.idx }));
      if (done(t)) events.push({ type: 'MINIGAME_UPDATED', audience: { kind: 'public' }, payload: { teamId: team.id, finished: true } });
    }
    return { state: next, events };
  },

  onTick(state, ctx) {
    let next: TimelineState | null = null;
    const events: ModuleEvent[] = [];
    for (const [id, t0] of Object.entries(state.teams)) {
      if (done(t0) || !roundReady(Object.keys(t0.orders).length, t0.memberIds.length, t0.majorityAt, state.grace, ctx.now)) continue;
      next ??= structuredClone(state);
      const t = next.teams[id]!;
      resolveRound(t, ctx.now);
      events.push(teamEvent(id, t.memberIds, { round: t.idx }));
      if (done(t)) events.push({ type: 'MINIGAME_UPDATED', audience: { kind: 'public' }, payload: { teamId: id, finished: true } });
    }
    return next ? { state: next, events } : null;
  },

  nextWake(state) {
    return earliest(Object.values(state.teams).map((t) => (done(t) ? null : locksAt(t.majorityAt, state.grace))));
  },

  contentIds(state) {
    return [...new Set(Object.values(state.teams).flatMap((t) => t.rounds.flat()))];
  },

  isDone(state) {
    return Object.values(state.teams).every(done);
  },

  result(state) {
    const teams = Object.entries(state.teams).map(([teamId, t]) => {
      const places = t.results.reduce((s, r) => s + r.correctPlaces, 0);
      return { teamId, success: places * 2 >= t.rounds.length * PER_ROUND, score: places * POINTS_PER_PLACE, finishedAt: t.finishedAt };
    });
    return { teams };
  },

  botAction(state, viewer: ViewerInfo, rng) {
    const t = Object.values(state.teams).find((x) => x.memberIds.includes(viewer.playerId));
    if (!t || done(t) || viewer.playerId in t.orders || rng.int(3) === 0) return null;
    const ids = t.rounds[t.idx]!;
    // Faithful bots know roughly when things happened; saboteurs scramble.
    const noisy = new Map(ids.map((id) => [id, BY_ID.get(id)!.year + (rng.int(61) - 30) * (viewer.canSabotage ? 10 : 1)]));
    return { type: 'order', order: [...ids].sort((a, b) => noisy.get(a)! - noisy.get(b)!) };
  },

  perturb(state, viewerId, rng) {
    const p = structuredClone(state);
    for (const t of Object.values(p.teams)) {
      const mine = viewerId && t.memberIds.includes(viewerId);
      const ids = t.rounds[t.idx];
      t.orders = Object.fromEntries(
        Object.entries(t.orders).map(([id, o]) => [id, mine && id === viewerId ? o : ids ? shuffle([...ids], rng) : o]),
      );
      t.insights = Object.fromEntries(
        Object.entries(t.insights).map(([id, v]) => [id, mine && id === viewerId ? v : [rng.int(t.rounds.length), v[1]] as [number, string]]),
      );
    }
    return p;
  },
};
