import { HISTORY } from '../content/history';
import { QUIZ, type QuizQuestion } from '../content/quiz';
import { shuffle } from '../rng';
import { earliest, freshPick, graceMs, locksAt, majority, roundReady, teamOf } from './common';
import type { MiniGameModule, ModuleEvent, ViewerInfo } from './types';

/**
 * Quiz Relay (section 11.3.3), in two flavours: general trivia and geography.
 * Every member answers privately; the team's answer is the plurality. As each
 * answer lands, teammates see an unattributed "a teammate picked C" chip.
 * A saboteur may jam once per mission: a fake chip that looks exactly like a
 * real one but does not count.
 */

interface Chip {
  option: number;
  by: string;
  jam: boolean;
}

export interface QuizTeam {
  memberIds: string[];
  questionIds: string[];
  /** Per question, the display order of the four options (indices into the bank's options). */
  perms: number[][];
  idx: number;
  answers: Record<string, number>;
  chips: Chip[];
  majorityAt: string | null;
  jammed: string[];
  results: Array<{ qid: string; teamAnswer: number | null; correct: boolean }>;
}

export interface QuizState {
  variant: QuizVariant;
  perCorrect: number;
  grace: number;
  teams: Record<string, QuizTeam>;
}

const BY_ID = new Map<string, QuizQuestion>([...QUIZ, ...HISTORY].map((q) => [q.id, q]));

function question(t: QuizTeam, i: number) {
  const q = BY_ID.get(t.questionIds[i] ?? '');
  const perm = t.perms[i];
  if (!q || !perm) return null;
  return { q, options: perm.map((k) => q.options[k]!), correct: perm.indexOf(q.answer) };
}

function resolveRound(t: QuizTeam): void {
  const cur = question(t, t.idx);
  if (!cur) return;
  const counts = new Map<number, number>();
  for (const o of Object.values(t.answers)) counts.set(o, (counts.get(o) ?? 0) + 1);
  let teamAnswer: number | null = null;
  if (counts.size) {
    const top = Math.max(...counts.values());
    const tied = new Set([...counts].filter(([, c]) => c === top).map(([o]) => o));
    // Tie: the option that was picked first (real answers only).
    teamAnswer = t.chips.find((c) => !c.jam && tied.has(c.option))?.option ?? [...tied][0]!;
  }
  t.results.push({ qid: cur.q.id, teamAnswer, correct: teamAnswer === cur.correct });
  t.idx += 1;
  t.answers = {};
  t.chips = [];
  t.majorityAt = null;
}

const done = (t: QuizTeam) => t.idx >= t.questionIds.length;

function teamEvent(teamId: string, memberIds: string[], payload: Record<string, unknown>): ModuleEvent {
  return { type: 'MINIGAME_UPDATED', audience: { kind: 'team', teamId, ids: [...memberIds] }, payload: { teamId, ...payload } };
}

export type QuizVariant = 'trivia' | 'atlas' | 'history';

const VARIANTS: Record<QuizVariant, { id: string; name: string; topic: string; bank: QuizQuestion[] }> = {
  trivia: { id: 'quiz_relay', name: 'Trivia Relay', topic: 'A trivia quiz', bank: QUIZ.filter((q) => q.cat !== 'geography' && q.cat !== 'history') },
  atlas: { id: 'atlas_relay', name: 'Atlas Relay', topic: 'A geography quiz', bank: QUIZ.filter((q) => q.cat === 'geography') },
  history: { id: 'history_relay', name: 'History Relay', topic: 'A history quiz', bank: [...HISTORY, ...QUIZ.filter((q) => q.cat === 'history')] },
};

function makeQuiz(variant: QuizVariant): MiniGameModule<QuizState> {
  const { id, name, topic, bank } = VARIANTS[variant];
  return {
    id,
    name,
    description: `${topic}. Each of you answers privately and your team’s answer is the most popular pick. You see what teammates pick as they lock in, but a traitor can plant one fake pick to lead you astray.`,
    tags: ['remote', 'in_person'],
    minPlayers: 2,
    maxPlayers: 20,
    durationMinutes: { multiDay: 8 * 60, singleDay: 12 },
    teamSizeRange: [2, 5],

    setup(ctx) {
      const n = ctx.oneDay ? 6 : 8;
      const qs = freshPick(bank, n, ctx.usedContent, (xs) => shuffle(xs, ctx.rng));
      const state: QuizState = { variant, perCorrect: 4, grace: graceMs(ctx.oneDay), teams: {} };
      // Every team gets the same questions, so scores are comparable.
      const perms = qs.map(() => shuffle([0, 1, 2, 3], ctx.rng));
      for (const team of ctx.teams) {
        state.teams[team.id] = {
          memberIds: [...team.memberIds],
          questionIds: qs.map((q) => q.id),
          perms: perms.map((p) => [...p]),
          idx: 0,
          answers: {},
          chips: [],
          majorityAt: null,
          jammed: [],
          results: [],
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
          total: t?.questionIds.length ?? 0,
          correct: t?.results.filter((r) => r.correct).length ?? 0,
          done: t ? done(t) : true,
        };
      });
      const team = viewer ? teamOf(teams, viewer.playerId) : null;
      const t = team ? state.teams[team.id] : undefined;
      if (!viewer || !team || !t) return { variant: state.variant, teamId: null, current: null, history: [], canJam: null, summary };
      const cur = done(t) ? null : question(t, t.idx);
      const history = t.results.map((r, i) => {
        const q = question(t, i);
        return {
          question: q?.q.q ?? '',
          teamAnswer: r.teamAnswer === null ? null : (q?.options[r.teamAnswer] ?? null),
          answer: q ? q.options[q.correct]! : '',
          correct: r.correct,
        };
      });
      return {
        variant: state.variant,
        teamId: team.id,
        current: cur
          ? {
              index: t.idx,
              total: t.questionIds.length,
              question: cur.q.q,
              options: cur.options,
              myAnswer: t.answers[viewer.playerId] ?? null,
              picks: t.chips.map((c) => c.option),
              locksAt: locksAt(t.majorityAt, state.grace),
            }
          : null,
        history,
        canJam: viewer.canSabotage && !t.jammed.includes(viewer.playerId) && !!cur,
        summary,
      };
    },

    handleAction(state, viewer, action, ctx) {
      const a = action as { type?: unknown; option?: unknown };
      if ((a?.type !== 'answer' && a?.type !== 'jam') || typeof a.option !== 'number' || !Number.isInteger(a.option) || a.option < 0 || a.option > 3)
        return { error: 'Unknown action' };
      const team = teamOf(ctx.teams, viewer.playerId);
      if (!team) return { error: 'You are not on a team' };
      const cur = state.teams[team.id];
      if (!cur || done(cur)) return { error: 'Your team has finished' };
      const next = structuredClone(state);
      const t = next.teams[team.id]!;
      if (a.type === 'answer') {
        if (viewer.playerId in t.answers) return { error: 'You have already answered' };
        t.answers[viewer.playerId] = a.option;
        t.chips.push({ option: a.option, by: viewer.playerId, jam: false });
        if (!t.majorityAt && Object.keys(t.answers).length >= majority(t.memberIds.length)) t.majorityAt = ctx.now.toISOString();
      } else {
        if (!viewer.canSabotage) return { error: 'Unknown action' };
        if (t.jammed.includes(viewer.playerId)) return { error: 'Already used' };
        t.jammed.push(viewer.playerId);
        t.chips.push({ option: a.option, by: viewer.playerId, jam: true });
      }
      // Answers and jams produce identical events, so the stream reveals nothing.
      const events: ModuleEvent[] = [teamEvent(team.id, team.memberIds, { picks: t.chips.length })];
      if (roundReady(Object.keys(t.answers).length, t.memberIds.length, t.majorityAt, state.grace, ctx.now)) {
        resolveRound(t);
        events.push(teamEvent(team.id, team.memberIds, { round: t.idx }));
        if (done(t)) events.push({ type: 'MINIGAME_UPDATED', audience: { kind: 'public' }, payload: { teamId: team.id, finished: true } });
      }
      return { state: next, events };
    },

    onTick(state, ctx) {
      let next: QuizState | null = null;
      const events: ModuleEvent[] = [];
      for (const [id, t0] of Object.entries(state.teams)) {
        if (done(t0) || !roundReady(Object.keys(t0.answers).length, t0.memberIds.length, t0.majorityAt, state.grace, ctx.now)) continue;
        next ??= structuredClone(state);
        const t = next.teams[id]!;
        resolveRound(t);
        events.push(teamEvent(id, t.memberIds, { round: t.idx }));
        if (done(t)) events.push({ type: 'MINIGAME_UPDATED', audience: { kind: 'public' }, payload: { teamId: id, finished: true } });
      }
      return next ? { state: next, events } : null;
    },

    nextWake(state) {
      return earliest(Object.values(state.teams).map((t) => (done(t) ? null : locksAt(t.majorityAt, state.grace))));
    },

    contentIds(state) {
      return [...new Set(Object.values(state.teams).flatMap((t) => t.questionIds))];
    },

    isDone(state) {
      return Object.values(state.teams).every(done);
    },

    result(state) {
      const teams = Object.entries(state.teams).map(([teamId, t]) => {
        const correct = t.results.filter((r) => r.correct).length;
        return { teamId, success: correct * 2 >= t.questionIds.length, score: correct * state.perCorrect };
      });
      return { teams };
    },

    botAction(state, viewer: ViewerInfo, rng) {
      const entry = Object.entries(state.teams).find(([, t]) => t.memberIds.includes(viewer.playerId));
      if (!entry) return null;
      const t = entry[1];
      if (done(t)) return null;
      const cur = question(t, t.idx);
      if (!cur) return null;
      const wrong = [0, 1, 2, 3].filter((o) => o !== cur.correct);
      if (viewer.canSabotage && !t.jammed.includes(viewer.playerId) && rng.int(4) === 0) return { type: 'jam', option: wrong[rng.int(3)]! };
      if (viewer.playerId in t.answers) return null;
      if (rng.int(3) === 0) return null; // thinking
      const option = viewer.canSabotage ? wrong[rng.int(3)]! : rng.int(10) < 6 ? cur.correct : rng.int(4);
      return { type: 'answer', option };
    },

    perturb(state, viewerId, rng) {
      const p = structuredClone(state);
      for (const t of Object.values(p.teams)) {
        if (viewerId && t.memberIds.includes(viewerId)) {
          // Relabel who did what among the viewer's teammates (a consistent permutation).
          const others = t.memberIds.filter((id) => id !== viewerId);
          const perm = shuffle(others, rng);
          const sigma = new Map(others.map((id, i) => [id, perm[i]!]));
          const map = (id: string) => sigma.get(id) ?? id;
          t.chips = t.chips.map((c) => ({ ...c, by: map(c.by) }));
          t.answers = Object.fromEntries(Object.entries(t.answers).map(([id, o]) => [map(id), o]));
          t.jammed = t.jammed.map(map);
        } else {
          // Another team's live picks are invisible to this viewer.
          t.chips = t.chips.map((c) => ({ ...c, option: rng.int(4), jam: rng.int(2) === 0 }));
          t.answers = Object.fromEntries(Object.keys(t.answers).map((id) => [id, rng.int(4)]));
          t.jammed = rng.int(2) ? [] : t.memberIds.slice(0, 1);
        }
      }
      return p;
    },
  };
}

export const quizRelay = makeQuiz('trivia');
export const atlasRelay = makeQuiz('atlas');
export const historyRelay = makeQuiz('history');
