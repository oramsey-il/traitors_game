import { DATED, type DatedEvent } from '../content/dated';
import { shuffle } from '../rng';
import { QUESTION_MS, earliest, freshPick, graceMs, majority, percent, permuteOthers, roundDue, roundLocksAt, teamOf } from './common';
import { yearText } from './timeline';
import type { MiniGameModule, ModuleEvent, ViewerInfo } from './types';

/**
 * Year Guess: each round names an event. Every member privately guesses the
 * year and every guess scores for the team by how close it is; the team's
 * score is the share of the most it could have scored. Nobody sees a
 * teammate's guess, only how many have guessed, so the team confers in chat.
 * Each traitor secretly knows the year of one event.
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
  /** When the current round opened (one-evening question clock). */
  openedAt?: string | null;
  /** byMember: each member's own guess, scored individually. teamGuess: older saves (median). */
  results: Array<{ teamGuess: number | null; points: number; byMember?: Record<string, { guess: number; points: number }> }>;
  /** Saboteur id -> index of the event whose year they are shown. */
  insights: Record<string, number>;
  finishedAt: string | null;
}

export interface YearState {
  grace: number;
  questionMs?: number;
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
  const byMember = Object.fromEntries(Object.entries(t.guesses).map(([id, g]) => [id, { guess: g, points: yearPoints(Math.abs(g - e.year)) }]));
  const points = Object.values(byMember).reduce((n, x) => n + x.points, 0);
  t.results.push({ teamGuess: null, points, byMember });
  t.idx += 1;
  t.guesses = {};
  t.majorityAt = null;
  t.openedAt = now.toISOString();
  if (done(t)) t.finishedAt = now.toISOString();
}

const done = (t: YearTeam) => t.idx >= t.eventIds.length;

const MAX_POINTS = YEAR_BANDS[0]![1];
const possibleIn = (t: YearTeam, r: YearTeam['results'][number]) => MAX_POINTS * (r.byMember ? t.memberIds.length : 1);
const pointsSoFar = (t: YearTeam) => t.results.reduce((n, r) => n + r.points, 0);
const possibleSoFar = (t: YearTeam) => t.results.reduce((n, r) => n + possibleIn(t, r), 0);

function teamEvent(teamId: string, memberIds: string[], payload: Record<string, unknown>): ModuleEvent {
  return { type: 'MINIGAME_UPDATED', audience: { kind: 'team', teamId, ids: [...memberIds] }, payload: { teamId, ...payload } };
}

export const yearGuess: MiniGameModule<YearState> = {
  id: 'year_guess',
  name: 'Year Guess',
  description:
    'Each round names a moment from history. Everyone guesses the year privately, and every guess scores for your team: spot on 10, within 2 years 7, within 5 years 5, within 10 years 3, within 25 years 1. Your team’s score is the share of the most it could have scored. You can’t see teammates’ guesses, so confer in team chat before you lock in: that’s where the team wins it. Beware: each traitor secretly knows the year of one event.',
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
    const state: YearState = { questionMs: ctx.oneDay ? QUESTION_MS : undefined, grace: graceMs(ctx.oneDay), teams: {} };
    for (const team of ctx.teams) {
      const insights: Record<string, number> = {};
      for (const id of team.memberIds) if (saboteurs.has(id)) insights[id] = ctx.rng.int(eventIds.length);
      state.teams[team.id] = {
        memberIds: [...team.memberIds],
        eventIds: [...eventIds],
        idx: 0,
        guesses: {},
        majorityAt: null,
          openedAt: ctx.now.toISOString(),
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
        correct: t ? pointsSoFar(t) : 0,
        possible: t ? possibleSoFar(t) : 0,
        percent: t ? percent(pointsSoFar(t), possibleSoFar(t)) : 0,
        done: t ? done(t) : true,
      };
    });
    const team = viewer ? teamOf(teams, viewer.playerId) : null;
    const t = team ? state.teams[team.id] : undefined;
    if (!viewer || !team || !t) return { teamId: null, current: null, history: [], summary, bands: YEAR_BANDS };
    const e = done(t) ? null : BY_ID.get(t.eventIds[t.idx]!)!;
    const history = t.results.map((r, i) => {
      const ev = BY_ID.get(t.eventIds[i]!)!;
      const mine = r.byMember?.[viewer.playerId];
      return {
        text: ev.text,
        year: yearText(ev.year),
        myGuess: mine ? yearText(mine.guess) : r.teamGuess === null ? null : yearText(r.teamGuess),
        myPoints: mine ? mine.points : r.byMember ? 0 : r.points,
        teamPoints: r.points,
        teamPossible: possibleIn(t, r),
      };
    });
    return {
      teamId: team.id,
      bands: YEAR_BANDS,
      teamRight: pointsSoFar(t),
      teamPossible: possibleSoFar(t),
      current: e
        ? {
            index: t.idx,
            total: t.eventIds.length,
            text: e.text,
            myGuess: t.guesses[viewer.playerId] ?? null,
            answered: Object.keys(t.guesses).length,
            teamSize: t.memberIds.length,
            locksAt: roundLocksAt(t, state),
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
      return { error: 'Enter a year (use a minus sign for BC).' };
    const team = teamOf(ctx.teams, viewer.playerId);
    if (!team) return { error: 'You are not on a team.' };
    const cur = state.teams[team.id];
    if (!cur || done(cur)) return { error: 'Your team has finished.' };
    if (viewer.playerId in cur.guesses) return { error: 'You have already guessed.' };
    const next = structuredClone(state);
    const t = next.teams[team.id]!;
    t.guesses[viewer.playerId] = a.year;
    if (!t.majorityAt && Object.keys(t.guesses).length >= majority(t.memberIds.length)) t.majorityAt = ctx.now.toISOString();
    const events: ModuleEvent[] = [teamEvent(team.id, team.memberIds, { answered: Object.keys(t.guesses).length })];
    if (roundDue(Object.keys(t.guesses).length, t, state, ctx.now)) {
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
      if (done(t0) || !roundDue(Object.keys(t0.guesses).length, t0, state, ctx.now)) continue;
      next ??= structuredClone(state);
      const t = next.teams[id]!;
      resolveRound(t, ctx.now);
      events.push(teamEvent(id, t.memberIds, { round: t.idx }));
      if (done(t)) events.push({ type: 'MINIGAME_UPDATED', audience: { kind: 'public' }, payload: { teamId: id, finished: true } });
    }
    return next ? { state: next, events } : null;
  },

  nextWake(state) {
    return earliest(Object.values(state.teams).map((t) => (done(t) ? null : roundLocksAt(t, state))));
  },

  contentIds(state) {
    return [...new Set(Object.values(state.teams).flatMap((t) => t.eventIds))];
  },

  maxMs(state) {
    const t = Object.values(state.teams)[0];
    return state.questionMs && t ? t.eventIds.length * state.questionMs : null;
  },

  isDone(state) {
    return Object.values(state.teams).every(done);
  },

  result(state) {
    const teams = Object.entries(state.teams).map(([teamId, t]) => {
      const legacy = t.results.some((r) => !r.byMember);
      const score = percent(pointsSoFar(t), t.eventIds.length * MAX_POINTS * (legacy ? 1 : t.memberIds.length));
      // Success: on average within about ten years (3 of 10 points).
      return { teamId, success: score >= 30, score, finishedAt: t.finishedAt };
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
      t.results = t.results.map((r) => (r.byMember ? { ...r, byMember: permuteOthers(r.byMember, mine ? viewerId : null, rng) } : r));
    }
    return p;
  },
};
