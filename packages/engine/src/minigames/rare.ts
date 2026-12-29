import { RARE, type RarePrompt } from '../content/rare';
import { RARE_HARD } from '../content/rare2';
import { pick, shuffle } from '../rng';
import { QUESTION_MS, earliest, freshPick, graceMs, majority, roundDue, roundLocksAt, teamOf } from './common';
import { matchAnswer } from './match';
import type { MiniGameModule, ModuleEvent, ViewerInfo } from './types';

/**
 * Rare Finds: each round asks the team to name things from a closed set
 * ("Name a country that borders Germany"). Everyone answers privately.
 * Correct answers score by rarity (1, 2 or 3 points), but each answer only
 * counts once per team, so the team must spread out. A traitor sabotages by
 * quietly doubling up or giving a near-miss.
 */

interface Entry {
  raw: string;
  match: number | null;
}

export interface RareTeam {
  memberIds: string[];
  promptIds: string[];
  idx: number;
  answers: Record<string, Entry>;
  majorityAt: string | null;
  /** When the current round opened (one-evening question clock). */
  openedAt?: string | null;
  results: Array<{
    pid: string;
    points: number;
    entries: Array<{ playerId: string; raw: string; answer: string | null; tier: number | null; points: number; duplicate: boolean }>;
  }>;
  /** When the last prompt was settled: the tiebreak between equal scores. */
  finishedAt?: string | null;
}

export interface RareState {
  grace: number;
  questionMs?: number;
  teams: Record<string, RareTeam>;
}

// Old prompts stay in the lookup for games already in progress; new games draw the harder set.
const BY_ID = new Map<string, RarePrompt>([...RARE, ...RARE_HARD].map((p) => [p.id, p]));
const done = (t: RareTeam) => t.idx >= t.promptIds.length;

function resolveRound(t: RareTeam, now: Date) {
  const prompt = BY_ID.get(t.promptIds[t.idx] ?? '');
  if (!prompt) {
    t.idx += 1;
    if (done(t)) t.finishedAt = now.toISOString();
    return;
  }
  const seen = new Set<number>();
  // Score in team order so a duplicate is the later teammate's, deterministically.
  const entries = t.memberIds
    .filter((id) => id in t.answers)
    .map((playerId) => {
      const e = t.answers[playerId]!;
      const ans = e.match === null ? null : prompt.answers[e.match];
      const duplicate = e.match !== null && seen.has(e.match);
      if (e.match !== null) seen.add(e.match);
      const points = ans && !duplicate ? ans.tier : 0;
      return { playerId, raw: e.raw, answer: ans?.a ?? null, tier: ans?.tier ?? null, points, duplicate };
    });
  t.results.push({ pid: prompt.id, points: entries.reduce((a, e) => a + e.points, 0), entries });
  t.idx += 1;
  t.answers = {};
  t.majorityAt = null;
  t.openedAt = now.toISOString();
  if (done(t)) t.finishedAt = now.toISOString();
}

function teamEvent(teamId: string, memberIds: string[], payload: Record<string, unknown>): ModuleEvent {
  return { type: 'MINIGAME_UPDATED', audience: { kind: 'team', teamId, ids: [...memberIds] }, payload: { teamId, ...payload } };
}

export const rareFinds: MiniGameModule<RareState> = {
  id: 'rare_finds',
  name: 'Rare Finds',
  description:
    'Name something that fits the prompt. Common answers score 1, rarer ones 2, obscure ones 3, but each answer only counts once per team, so agree who takes what. A traitor may quietly double up or slip in a near-miss.',
  tags: ['remote', 'in_person'],
  minPlayers: 2,
  maxPlayers: 20,
  durationMinutes: { multiDay: 8 * 60, singleDay: 12 },
  teamSizeRange: [2, 5],

  setup(ctx) {
    const n = ctx.oneDay ? 4 : 5;
    const prompts = freshPick(RARE_HARD, n, ctx.usedContent, (xs) => shuffle(xs, ctx.rng));
    const state: RareState = { questionMs: ctx.oneDay ? QUESTION_MS : undefined, grace: graceMs(ctx.oneDay), teams: {} };
    for (const team of ctx.teams) {
      state.teams[team.id] = { memberIds: [...team.memberIds], promptIds: prompts.map((p) => p.id), idx: 0, answers: {}, majorityAt: null, openedAt: ctx.now.toISOString(), results: [] };
    }
    return state;
  },

  playerView(state, viewer, teams) {
    const summary = teams.map((tm) => {
      const t = state.teams[tm.id];
      return {
        teamId: tm.id,
        round: t ? Math.min(t.idx, t.promptIds.length) : 0,
        total: t?.promptIds.length ?? 0,
        points: t ? t.results.reduce((a, r) => a + r.points, 0) : 0,
        done: t ? done(t) : true,
      };
    });
    const team = viewer ? teamOf(teams, viewer.playerId) : null;
    const t = team ? state.teams[team.id] : undefined;
    if (!viewer || !team || !t) return { teamId: null, current: null, history: [], summary };
    const prompt = done(t) ? undefined : BY_ID.get(t.promptIds[t.idx] ?? '');
    const history = t.results.map((r) => {
      const p = BY_ID.get(r.pid);
      const given = new Set(r.entries.map((e) => e.answer));
      const missed = (p?.answers ?? []).filter((a) => a.tier === 3 && !given.has(a.a)).slice(0, 3).map((a) => a.a);
      return { prompt: p?.prompt ?? '', points: r.points, entries: r.entries.map((e) => ({ ...e })), missed };
    });
    return {
      teamId: team.id,
      current: prompt
        ? {
            index: t.idx,
            total: t.promptIds.length,
            prompt: prompt.prompt,
            myAnswer: t.answers[viewer.playerId]?.raw ?? null,
            answeredIds: t.memberIds.filter((id) => id in t.answers),
            locksAt: roundLocksAt(t, state),
          }
        : null,
      history,
      summary,
    };
  },

  handleAction(state, viewer, action, ctx) {
    const a = action as { type?: unknown; text?: unknown };
    if (a?.type !== 'answer' || typeof a.text !== 'string') return { error: 'Unknown action.' };
    const raw = a.text.trim().slice(0, 60);
    if (!raw) return { error: 'Type an answer.' };
    const team = teamOf(ctx.teams, viewer.playerId);
    if (!team) return { error: 'You are not on a team.' };
    const cur = state.teams[team.id];
    if (!cur || done(cur)) return { error: 'Your team has finished.' };
    const prompt = BY_ID.get(cur.promptIds[cur.idx] ?? '');
    if (!prompt) return { error: 'No prompt.' };
    const next = structuredClone(state);
    const t = next.teams[team.id]!;
    t.answers[viewer.playerId] = { raw, match: matchAnswer(raw, prompt.answers) };
    if (!t.majorityAt && Object.keys(t.answers).length >= majority(t.memberIds.length)) t.majorityAt = ctx.now.toISOString();
    const events: ModuleEvent[] = [teamEvent(team.id, team.memberIds, { answered: Object.keys(t.answers).length })];
    if (roundDue(Object.keys(t.answers).length, t, state, ctx.now)) {
      resolveRound(t, ctx.now);
      events.push(teamEvent(team.id, team.memberIds, { round: t.idx }));
      if (done(t)) events.push({ type: 'MINIGAME_UPDATED', audience: { kind: 'public' }, payload: { teamId: team.id, finished: true } });
    }
    return { state: next, events };
  },

  onTick(state, ctx) {
    let next: RareState | null = null;
    const events: ModuleEvent[] = [];
    for (const [id, t0] of Object.entries(state.teams)) {
      if (done(t0) || !roundDue(Object.keys(t0.answers).length, t0, state, ctx.now)) continue;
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
    return [...new Set(Object.values(state.teams).flatMap((t) => t.promptIds))];
  },

  maxMs(state) {
    const t = Object.values(state.teams)[0];
    return state.questionMs && t ? t.promptIds.length * state.questionMs : null;
  },

  isDone(state) {
    return Object.values(state.teams).every(done);
  },

  result(state) {
    const teams = Object.entries(state.teams).map(([teamId, t]) => {
      const score = t.results.reduce((a, r) => a + r.points, 0);
      // "Success" = averaging at least 1.5 points per member per round.
      return { teamId, success: score * 2 >= t.promptIds.length * t.memberIds.length * 3, score, finishedAt: t.finishedAt ?? null };
    });
    return { teams };
  },

  botAction(state, viewer: ViewerInfo, rng) {
    const t = Object.values(state.teams).find((x) => x.memberIds.includes(viewer.playerId));
    if (!t || done(t) || viewer.playerId in t.answers || rng.int(3) === 0) return null;
    const prompt = BY_ID.get(t.promptIds[t.idx] ?? '');
    if (!prompt) return null;
    if (viewer.canSabotage && rng.int(2) === 0) return { type: 'answer', text: rng.int(2) ? 'Atlantis' : prompt.answers.find((x) => x.tier === 1)?.a ?? 'x' };
    return { type: 'answer', text: pick(prompt.answers, rng).a };
  },

  perturb(state, viewerId, rng) {
    const p = structuredClone(state);
    for (const t of Object.values(p.teams)) {
      const mine = !!viewerId && t.memberIds.includes(viewerId);
      // Current-round answers are hidden from everyone but their author.
      for (const id of Object.keys(t.answers)) {
        if (id === viewerId) continue;
        t.answers[id] = { raw: `x${rng.int(1000)}`, match: rng.int(2) ? null : 0 };
      }
      if (!mine) {
        t.results = t.results.map((r) => ({ ...r, entries: r.entries.map((e) => ({ ...e, raw: `y${rng.int(1000)}` })) }));
      }
    }
    return p;
  },
};
