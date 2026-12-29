import { DATED, type DatedEvent } from '../content/dated';
import { shuffle } from '../rng';
import { earliest, freshPick, graceMs, locksAt, majority, roundReady, teamOf } from './common';
import { yearText } from './timeline';
import type { MiniGameModule, ModuleEvent, ViewerInfo } from './types';

/**
 * Year Guess: each round names an event. Every member privately guesses the
 * year; the team's answer is the median guess, so one wild guess cannot drag
 * it far. Points for getting close. Nobody sees a teammate's guess, only how
 * many have guessed. Each traitor secretly knows the year of one event.
 */

/** Points by distance from the true year. */
export const YEAR_BANDS: Array<[number, number]> = [
  [0, 10],
  [2, 7],
  [5, 5],
  [10, 3],
  [25, 1],
];
export const yearPoints = (off: number) => YEAR_BANDS.find(([d]) => off <= d)?.[1] ?? 0;
const MIN_YEAR = -3000;
const MAX_YEAR = 2030;

export interface YearTeam {
  memberIds: string[];
  eventIds: string[];
  idx: number;
  guesses: Record<string, number>;
  majorityAt: string | null;
  results: Array<{ teamGuess: number | null; points: number }>;
  /** Saboteur id -> index of the event whose year they are shown. */
  insights: Record<string, number>;
  finishedAt: string | null;
}

export interface YearState {
  grace: number;
  teams: Record<string, YearTeam>;
}

const BY_ID = new Map<string, DatedEvent>(DATED.map((e) => [e.id, e]));

/** Lower median: with an even number of guesses, the smaller middle one. */
export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)]!;
}

function resolveRound(t: YearTeam, now: Date) {
  const e = BY_ID.get(t.eventIds[t.idx] ?? '');
  if (!e) return;
  const teamGuess = median(Object.values(t.guesses));
  t.results.push({ teamGuess, points: teamGuess === null ? 0 : yearPoints(Math.abs(teamGuess - e.year)) });
  t.idx += 1;
  t.guesses = {};
  t.majorityAt = null;
  if (done(t)) t.finishedAt = now.toISOString();
}

const done = (t: YearTeam) => t.idx >= t.eventIds.length;

function teamEvent(teamId: string, memberIds: string[], payload: Record<string, unknown>): ModuleEvent {
  return { type: 'MINIGAME_UPDATED', audience: { kind: 'team', teamId, ids: [...memberIds] }, payload: { teamId, ...payload } };
}

export const yearGuess: MiniGameModule<YearState> = {
  id: 'year_guess',
  name: 'Year Guess',
  description:
    'Each round names a moment from history. Each of you privately guesses the year, and your team’s answer is the middle guess (the median), so one wild guess can’t drag it far. Spot on scores 10, within 2 years 7, within 5 years 5, within 10 years 3, within 25 years 1. You can’t see your teammates’ guesses, so talk in team chat. Beware: each traitor secretly knows the year of one event.',
  tags: ['remote', 'in_person'],
  minPlayers: 2,
  maxPlayers: 20,
  durationMinutes: { multiDay: 8 * 60, singleDay: 12 },
  teamSizeRange: [2, 5],

  setup(ctx) {
    const n = ctx.oneDay ? 5 : 8;
    // Mostly modern events, where guessing to within a few years is possible; one older one for spice.
    const modern = DATED.filter((e) => e.year >= 1500);
    const old = DATED.filter((e) => e.year < 1500);
    const picks = [
      ...freshPick(modern, n - 1, ctx.usedContent, (xs) => shuffle(xs, ctx.rng)),
      ...freshPick(old, 1, ctx.usedContent, (xs) => shuffle(xs, ctx.rng)),
    ];
    const eventIds = shuffle(picks.map((e) => e.id), ctx.rng);
    const saboteurs = new Set(ctx.participants.filter((p) => p.canSabotage).map((p) => p.playerId));
    const state: YearState = { grace: graceMs(ctx.oneDay), teams: {} };
    for (const team of ctx.teams) {
      const insights: Record<string, number> = {};
      for (const id of team.memberIds) if (saboteurs.has(id)) insights[id] = ctx.rng.int(eventIds.length);
      state.teams[team.id] = {
        memberIds: [...team.memberIds],
        eventIds: [...eventIds],
        idx: 0,
        guesses: {},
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
        total: t?.eventIds.length ?? 0,
        correct: t?.results.reduce((s, r) => s + r.points, 0) ?? 0,
        done: t ? done(t) : true,
      };
    });
    const team = viewer ? teamOf(teams, viewer.playerId) : null;
    const t = team ? state.teams[team.id] : undefined;
    if (!viewer || !team || !t) return { teamId: null, current: null, history: [], summary, bands: YEAR_BANDS };
    const e = done(t) ? null : BY_ID.get(t.eventIds[t.idx]!)!;
    const history = t.results.map((r, i) => {
      const ev = BY_ID.get(t.eventIds[i]!)!;
      return { text: ev.text, year: yearText(ev.year), teamGuess: r.teamGuess === null ? null : yearText(r.teamGuess), points: r.points };
    });
    return {
      teamId: team.id,
      bands: YEAR_BANDS,
      current: e
        ? {
            index: t.idx,
            total: t.eventIds.length,
            text: e.text,
            myGuess: t.guesses[viewer.playerId] ?? null,
            answered: Object.keys(t.guesses).length,
            teamSize: t.memberIds.length,
            locksAt: locksAt(t.majorityAt, state.grace),
            insight: viewer.canSabotage && t.insights[viewer.playerId] === t.idx ? yearText(e.year) : null,
          }
        : null,
      history,
      summary,
    };
  },

  handleAction(state, viewer, action, ctx) {
    const a = action as { type?: unknown; year?: unknown };
    if (a?.type !== 'guess' || typeof a.year !== 'number' || !Number.isInteger(a.year) || a.year < MIN_YEAR || a.year > MAX_YEAR)
      return { error: 'Enter a year (use a minus sign for BC)' };
    const team = teamOf(ctx.teams, viewer.playerId);
    if (!team) return { error: 'You are not on a team' };
    const cur = state.teams[team.id];
    if (!cur || done(cur)) return { error: 'Your team has finished' };
    if (viewer.playerId in cur.guesses) return { error: 'You have already guessed' };
    const next = structuredClone(state);
    const t = next.teams[team.id]!;
    t.guesses[viewer.playerId] = a.year;
    if (!t.majorityAt && Object.keys(t.guesses).length >= majority(t.memberIds.length)) t.majorityAt = ctx.now.toISOString();
    const events: ModuleEvent[] = [teamEvent(team.id, team.memberIds, { answered: Object.keys(t.guesses).length })];
    if (roundReady(Object.keys(t.guesses).length, t.memberIds.length, t.majorityAt, state.grace, ctx.now)) {
      resolveRound(t, ctx.now);
      events.push(teamEvent(team.id, team.memberIds, { round: t.idx }));
      if (done(t)) events.push({ type: 'MINIGAME_UPDATED', audience: { kind: 'public' }, payload: { teamId: team.id, finished: true } });
    }
    return { state: next, events };
  },

  onTick(state, ctx) {
    let next: YearState | null = null;
    const events: ModuleEvent[] = [];
    for (const [id, t0] of Object.entries(state.teams)) {
      if (done(t0) || !roundReady(Object.keys(t0.guesses).length, t0.memberIds.length, t0.majorityAt, state.grace, ctx.now)) continue;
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
    return [...new Set(Object.values(state.teams).flatMap((t) => t.eventIds))];
  },

  isDone(state) {
    return Object.values(state.teams).every(done);
  },

  result(state) {
    const teams = Object.entries(state.teams).map(([teamId, t]) => {
      const points = t.results.reduce((s, r) => s + r.points, 0);
      // Success: an average of 3 points a round (within ten years).
      return { teamId, success: points >= 3 * t.eventIds.length, score: points, finishedAt: t.finishedAt };
    });
    return { teams };
  },

  botAction(state, viewer: ViewerInfo, rng) {
    const t = Object.values(state.teams).find((x) => x.memberIds.includes(viewer.playerId));
    if (!t || done(t) || viewer.playerId in t.guesses || rng.int(3) === 0) return null;
    const e = BY_ID.get(t.eventIds[t.idx]!)!;
    const spread = viewer.canSabotage ? 60 : 12;
    const year = Math.max(MIN_YEAR, Math.min(MAX_YEAR, e.year + rng.int(spread * 2 + 1) - spread));
    return { type: 'guess', year };
  },

  perturb(state, viewerId, rng) {
    const p = structuredClone(state);
    for (const t of Object.values(p.teams)) {
      const mine = viewerId && t.memberIds.includes(viewerId);
      t.guesses = Object.fromEntries(Object.entries(t.guesses).map(([id, g]) => [id, mine && id === viewerId ? g : 1500 + rng.int(500)]));
      t.insights = Object.fromEntries(Object.entries(t.insights).map(([id, i]) => [id, mine && id === viewerId ? i : rng.int(t.eventIds.length)]));
    }
    return p;
  },
};
