import { GEOGRAPHY } from '../content/geography';
import { HISTORY } from '../content/history';
import { HISTORY_HARD } from '../content/history2';
import { QUIZ, type QuizQuestion } from '../content/quiz';
import { TRIVIA } from '../content/trivia';
import { shuffle } from '../rng';
import { earliest, freshPick, graceMs, locksAt, majority, roundReady, teamOf } from './common';
import type { MiniGameModule, ModuleEvent, ViewerInfo } from './types';

/**
 * Quiz Relay (section 11.3.3): trivia, geography and history. Every member
 * answers privately and the team's answer is the plurality. Nobody sees what
 * teammates picked (only how many have answered), so the team has to talk in
 * chat. Each saboteur is privately shown the correct answer to one question,
 * so they can steer the chat away from it while seeming knowledgeable.
 * (Older saved games may still hold jam chips; they are ignored for display.)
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
  /** Saboteur id -> index of the question whose answer they are shown. */
  insights?: Record<string, number>;
  /** When the last question was settled: the tiebreak between equal scores. */
  finishedAt?: string | null;
}

export interface QuizState {
  variant: QuizVariant;
  perCorrect: number;
  grace: number;
  teams: Record<string, QuizTeam>;
}

// The original (easier) banks stay in the lookup so games already in progress still resolve their questions.
const BY_ID = new Map<string, QuizQuestion>([...QUIZ, ...HISTORY, ...TRIVIA, ...GEOGRAPHY, ...HISTORY_HARD].map((q) => [q.id, q]));

function question(t: QuizTeam, i: number) {
  const q = BY_ID.get(t.questionIds[i] ?? '');
  const perm = t.perms[i];
  if (!q || !perm) return null;
  return { q, options: perm.map((k) => q.options[k]!), correct: perm.indexOf(q.answer) };
}

function resolveRound(t: QuizTeam, now: Date): void {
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
  if (done(t)) t.finishedAt = now.toISOString();
}

const done = (t: QuizTeam) => t.idx >= t.questionIds.length;

function teamEvent(teamId: string, memberIds: string[], payload: Record<string, unknown>): ModuleEvent {
  return { type: 'MINIGAME_UPDATED', audience: { kind: 'team', teamId, ids: [...memberIds] }, payload: { teamId, ...payload } };
}

export type QuizVariant = 'trivia' | 'atlas' | 'history';

const VARIANTS: Record<QuizVariant, { id: string; name: string; topic: string; bank: QuizQuestion[] }> = {
  trivia: { id: 'quiz_relay', name: 'Trivia Relay', topic: 'A trivia quiz', bank: TRIVIA },
  atlas: { id: 'atlas_relay', name: 'Atlas Relay', topic: 'A geography quiz', bank: GEOGRAPHY },
  history: { id: 'history_relay', name: 'History Relay', topic: 'A history quiz', bank: HISTORY_HARD },
};

function makeQuiz(variant: QuizVariant): MiniGameModule<QuizState> {
  const { id, name, topic, bank } = VARIANTS[variant];
  return {
    id,
    name,
    description: `${topic}. Each of you answers privately and your team’s answer is the most popular pick. You cannot see what your teammates chose, so talk it through in team chat. Beware: each traitor secretly knows the answer to one question, and may argue for the wrong one.`,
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
      const saboteurs = new Set(ctx.participants.filter((p) => p.canSabotage).map((p) => p.playerId));
      for (const team of ctx.teams) {
        const insights: Record<string, number> = {};
        for (const id of team.memberIds) if (saboteurs.has(id)) insights[id] = ctx.rng.int(qs.length);
        state.teams[team.id] = {
          insights,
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
      if (!viewer || !team || !t) return { variant: state.variant, teamId: null, current: null, history: [], summary };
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
              answered: Object.keys(t.answers).length,
              teamSize: t.memberIds.length,
              locksAt: locksAt(t.majorityAt, state.grace),
              // A saboteur's private knowledge: the right answer to this one question.
              insight: viewer.canSabotage && t.insights?.[viewer.playerId] === t.idx ? cur.options[cur.correct]! : null,
            }
          : null,
        history,
        summary,
      };
    },

    handleAction(state, viewer, action, ctx) {
      const a = action as { type?: unknown; option?: unknown };
      if (a?.type !== 'answer' || typeof a.option !== 'number' || !Number.isInteger(a.option) || a.option < 0 || a.option > 3)
        return { error: 'Unknown action' };
      const team = teamOf(ctx.teams, viewer.playerId);
      if (!team) return { error: 'You are not on a team' };
      const cur = state.teams[team.id];
      if (!cur || done(cur)) return { error: 'Your team has finished' };
      const next = structuredClone(state);
      const t = next.teams[team.id]!;
      if (viewer.playerId in t.answers) return { error: 'You have already answered' };
      t.answers[viewer.playerId] = a.option;
      t.chips.push({ option: a.option, by: viewer.playerId, jam: false });
      if (!t.majorityAt && Object.keys(t.answers).length >= majority(t.memberIds.length)) t.majorityAt = ctx.now.toISOString();
      // The event says only how many have answered, never what.
      const events: ModuleEvent[] = [teamEvent(team.id, team.memberIds, { answered: Object.keys(t.answers).length })];
      if (roundReady(Object.keys(t.answers).length, t.memberIds.length, t.majorityAt, state.grace, ctx.now)) {
        resolveRound(t, ctx.now);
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
      return [...new Set(Object.values(state.teams).flatMap((t) => t.questionIds))];
    },

    isDone(state) {
      return Object.values(state.teams).every(done);
    },

    result(state) {
      const teams = Object.entries(state.teams).map(([teamId, t]) => {
        const correct = t.results.filter((r) => r.correct).length;
        return { teamId, success: correct * 2 >= t.questionIds.length, score: correct * state.perCorrect, finishedAt: t.finishedAt ?? null };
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
          // Teammates' choices are now hidden too: only their count is visible.
          t.chips = t.chips.map((c) => (c.by === viewerId ? c : { ...c, option: rng.int(4), jam: rng.int(2) === 0 }));
          t.answers = Object.fromEntries(Object.entries(t.answers).map(([id, o]) => [id, id === viewerId ? o : rng.int(4)]));
          t.jammed = rng.int(2) ? [] : t.memberIds.filter((id) => id !== viewerId).slice(0, 1);
          if (t.insights) t.insights = Object.fromEntries(Object.entries(t.insights).map(([id, i]) => [id, id === viewerId ? i : rng.int(t.questionIds.length)]));
        } else {
          // Another team's live picks are invisible to this viewer.
          t.chips = t.chips.map((c) => ({ ...c, option: rng.int(4), jam: rng.int(2) === 0 }));
          t.answers = Object.fromEntries(Object.keys(t.answers).map((id) => [id, rng.int(4)]));
          t.jammed = rng.int(2) ? [] : t.memberIds.slice(0, 1);
          if (t.insights) t.insights = Object.fromEntries(Object.entries(t.insights).map(([id]) => [id, rng.int(t.questionIds.length)]));
        }
      }
      return p;
    },
  };
}

export const quizRelay = makeQuiz('trivia');
export const atlasRelay = makeQuiz('atlas');
export const historyRelay = makeQuiz('history');
