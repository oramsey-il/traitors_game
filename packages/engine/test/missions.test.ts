import { HISTORY_HARD } from '../src/content/history2';
import { describe, expect, it } from 'vitest';
import { MINIGAMES, type MiniGameModule, matchAnswer, normalise, seededRng } from '../src';
import { QUIZ } from '../src/content/quiz';
import { QUESTION_MS } from '../src/minigames/common';
import { HISTORY } from '../src/content/history';
import { RARE } from '../src/content/rare';
import { Harness } from './helpers';

const teams = [
  { id: 'tA', name: 'Ravens', memberIds: ['f1', 't1', 'f2'] },
  { id: 'tB', name: 'Wolves', memberIds: ['f3', 'f4'] },
];
const P = (id: string, traitor = false) => ({ playerId: id, name: id, role: traitor ? ('traitor' as const) : ('faithful' as const), isGhost: false, canSabotage: traitor });
const participants = [P('f1'), P('t1', true), P('f2'), P('f3'), P('f4')];
const byId = new Map(participants.map((p) => [p.playerId, p]));
const NEW = ['quiz_relay', 'atlas_relay', 'history_relay', 'rare_finds'];

/** Drive a module with its own bots (and the clock) until it finishes. */
function play(mod: MiniGameModule<any>, seed: number, oneDay = true) {
  const rng = seededRng(seed);
  let now = new Date('2026-12-28T19:00:00Z');
  let state = mod.setup({ participants, teams, rng, now, oneDay, usedContent: [] });
  for (let i = 0; i < 5000 && !mod.isDone(state); i++) {
    const p = participants[rng.int(participants.length)]!;
    const action = mod.botAction?.(state, p, rng);
    if (action) {
      const r = mod.handleAction(state, p, action, { now, rng, teams });
      if (!('error' in r)) state = r.state;
    }
    now = new Date(now.getTime() + 5_000);
    const t = mod.onTick?.(state, { now, rng, teams });
    if (t) state = t.state;
  }
  return state;
}

describe('answer matching', () => {
  const answers = [{ a: 'Netherlands' }, { a: 'Czech Republic', alt: ['Czechia'] }, { a: 'Austria' }, { a: 'Australia' }, { a: 'Saint Lucia' }];
  it('is forgiving about case, accents, "the" and small typos', () => {
    expect(matchAnswer('the netherlands', answers)).toBe(0);
    expect(matchAnswer('CZECHIA', answers)).toBe(1);
    expect(matchAnswer('Austira', answers)).toBe(2);
    expect(matchAnswer('St. Lucia', answers)).toBe(4);
    expect(matchAnswer('Atlantis', answers)).toBeNull();
    expect(matchAnswer('', answers)).toBeNull();
    expect(normalise('  Côte d’Ivoire ')).toBe('cote d ivoire');
  });
  it('does not guess between two close answers', () => {
    expect(matchAnswer('Australi', [{ a: 'Austria' }, { a: 'Australia' }])).toBe(1);
    expect(matchAnswer('Austrlia', [{ a: 'Austria' }, { a: 'Australia' }])).toBeNull();
    expect(matchAnswer('Mali', [{ a: 'Bali' }, { a: 'Cali' }])).toBeNull();
  });
});

describe('content banks', () => {
  it('are well formed and big enough to replay', () => {
    expect(QUIZ.filter((q) => q.cat === 'geography').length).toBeGreaterThanOrEqual(60);
    expect(QUIZ.filter((q) => q.cat !== 'geography').length).toBeGreaterThanOrEqual(60);
    expect(new Set(QUIZ.map((q) => q.id)).size).toBe(QUIZ.length);
    for (const q of QUIZ) expect(new Set(q.options).size).toBe(4);
    expect(HISTORY.length + QUIZ.filter((q) => q.cat === 'history').length).toBeGreaterThanOrEqual(100);
    expect(new Set([...QUIZ, ...HISTORY].map((q) => q.id)).size).toBe(QUIZ.length + HISTORY.length);
    for (const q of HISTORY) expect(new Set(q.options).size).toBe(4);
    expect(RARE.length).toBeGreaterThanOrEqual(20);
    expect(new Set(RARE.map((r) => r.id)).size).toBe(RARE.length);
    for (const r of RARE) expect(r.answers.length).toBeGreaterThanOrEqual(6);
  });
  it('every rare answer matches itself and its alternatives', () => {
    for (const r of RARE)
      r.answers.forEach((a, i) => {
        expect(matchAnswer(a.a, r.answers), `${r.id} ${a.a}`).toBe(i);
        for (const alt of a.alt ?? []) expect(matchAnswer(alt, r.answers), `${r.id} ${alt}`).toBe(i);
      });
  });
});

describe.each(NEW)('%s', (id) => {
  const mod = MINIGAMES[id]!;

  it('bots play it to the end and the result adds up', () => {
    for (const seed of [1, 2, 3]) {
      const state = play(mod, seed);
      expect(mod.isDone(state)).toBe(true);
      const r = mod.result(state);
      expect(r.teams.map((t) => t.teamId).sort()).toEqual(['tA', 'tB']);
      expect(r.teams.every((t) => t.score >= 0)).toBe(true);
    }
  });

  it('traitor and faithful views have the same shape, and perturbing hidden secrets changes nothing', () => {
    const rng = seededRng(9);
    let now = new Date('2026-12-28T19:00:00Z');
    let state = mod.setup({ participants, teams, rng, now, oneDay: false, usedContent: [] });
    for (let i = 0; i < 40; i++) {
      const p = participants[i % participants.length]!;
      const action = mod.botAction?.(state, p, rng);
      if (action) {
        const r = mod.handleAction(state, p, action, { now, rng, teams });
        if (!('error' in r)) state = r.state;
      }
      now = new Date(now.getTime() + 1000);
      for (const viewer of [...participants, null]) {
        const before = JSON.stringify(mod.playerView(state, viewer, teams));
        for (let k = 0; k < 3; k++) {
          const p2 = mod.perturb!(state, viewer?.playerId ?? null, seededRng(100 + i * 7 + k), teams);
          expect(JSON.stringify(mod.playerView(p2, viewer, teams)), `${id} viewer ${viewer?.playerId}`).toBe(before);
        }
      }
    }
    const t = Object.keys(mod.playerView(state, byId.get('t1')!, teams) as object).sort();
    const f = Object.keys(mod.playerView(state, byId.get('f1')!, teams) as object).sort();
    expect(t).toEqual(f);
  });

  it('one evening: each question stays open 4 minutes unless everyone answers', () => {
    const rng = seededRng(3);
    const now = new Date('2026-12-28T19:00:00Z');
    let state = mod.setup({ participants, teams, rng, now, oneDay: true, usedContent: [] });
    const action = id === 'rare_finds' ? { type: 'answer', text: 'x' } : { type: 'answer', option: 0 };
    for (const p of ['f1', 't1']) {
      const r = mod.handleAction(state, byId.get(p)!, action, { now, rng, teams });
      if ('error' in r) throw new Error(r.error);
      state = r.state;
    }
    const at = (ms: number) => new Date(now.getTime() + ms);
    expect(mod.nextWake!(state)).toBe(at(QUESTION_MS).toISOString());
    expect(mod.onTick!(state, { now: at(QUESTION_MS - 1000), rng, teams })).toBeNull();
    const r = mod.onTick!(state, { now: at(QUESTION_MS), rng, teams });
    expect(r).not.toBeNull();
    // The next question gets its own full 4 minutes.
    expect(mod.nextWake!(r!.state)).toBe(at(2 * QUESTION_MS).toISOString());
    expect(mod.maxMs!(state)).toBeGreaterThanOrEqual(3 * QUESTION_MS);
  });

  it('several days: a round locks 10 minutes after a majority has answered', () => {
    const rng = seededRng(3);
    const now = new Date('2026-12-28T19:00:00Z');
    let state = mod.setup({ participants, teams, rng, now, oneDay: false, usedContent: [] });
    const action = id === 'rare_finds' ? { type: 'answer', text: 'x' } : { type: 'answer', option: 0 };
    for (const p of ['f1', 't1']) {
      const r = mod.handleAction(state, byId.get(p)!, action, { now, rng, teams });
      if ('error' in r) throw new Error(r.error);
      state = r.state;
    }
    expect(mod.nextWake!(state)).toBe(new Date(now.getTime() + 10 * 60_000).toISOString());
    expect(mod.maxMs!(state)).toBeNull();
  });
});

describe('quiz: individual scoring', () => {
  const mod = MINIGAMES.history_relay!;
  it("each member's right answer scores; the team score is the share of right answers", () => {
    const rng = seededRng(2);
    const now = new Date();
    let state = mod.setup({ participants, teams, rng, now, oneDay: true, usedContent: [] });
    const ctx = { now, rng, teams };
    const teamA = teams.find((t) => t.memberIds.includes('f1'))!;
    const t = (state as { teams: Record<string, { perms: number[][]; questionIds: string[] }> }).teams[teamA.id]!;
    const q = HISTORY_HARD.find((x) => x.id === t.questionIds[0])!;
    const right = t.perms[0]!.indexOf(q.answer);
    // Only f1 answers correctly; everyone else picks a wrong option.
    for (const id of teamA.memberIds) {
      const option = id === 'f1' ? right : (right + 1) % 4;
      const r = mod.handleAction(state, byId.get(id)!, { type: 'answer', option }, ctx);
      if ('error' in r) throw new Error(r.error);
      state = r.state;
    }
    const v = mod.playerView(state, byId.get('f1')!, teams) as { history: Array<{ teamRight: number; teamSize: number; correct: boolean }>; teamRight: number; teamPossible: number };
    expect(v.history[0]!.correct).toBe(true);
    expect(v.history[0]!.teamRight).toBe(1);
    expect(v.teamRight).toBe(1);
    expect(v.teamPossible).toBe(teamA.memberIds.length);
    const other = teamA.memberIds.find((id) => id !== 'f1')!;
    const ov = mod.playerView(state, byId.get(other)!, teams) as { history: Array<{ correct: boolean; teamRight: number }> };
    expect(ov.history[0]!.correct).toBe(false);
    expect(ov.history[0]!.teamRight).toBe(1);
  });
});

describe('quiz: hidden picks and the traitor insight', () => {
  const mod = MINIGAMES.quiz_relay!;
  it("never shows teammates' answers, only how many have answered; a traitor sees one correct answer", () => {
    const rng = seededRng(1);
    const now = new Date();
    let state = mod.setup({ participants, teams, rng, now, oneDay: true, usedContent: [] });
    const ctx = { now, rng, teams };
    expect('error' in mod.handleAction(state, byId.get('t1')!, { type: 'jam', option: 1 }, ctx)).toBe(true);
    const ans = mod.handleAction(state, byId.get('t1')!, { type: 'answer', option: 2 }, ctx);
    if ('error' in ans) throw new Error(ans.error);
    expect(JSON.stringify(ans.events)).not.toContain('"option"');
    state = ans.state;
    const fView = mod.playerView(state, byId.get('f1')!, teams) as { current: Record<string, unknown> };
    expect(fView.current.answered).toBe(1);
    expect('picks' in fView.current).toBe(false);
    expect(fView.current.insight).toBeNull();
    // Over all questions, the traitor is shown the correct answer exactly once; the faithful never.
    const t = (state as { teams: Record<string, { memberIds: string[]; insights?: Record<string, number> }> }).teams;
    const team = Object.values(t).find((x) => x.memberIds.includes('t1'))!;
    expect(typeof team.insights?.t1).toBe('number');
    expect(team.insights?.f1).toBeUndefined();
  });
});

describe('mission draw and clock speed (engine)', () => {
  const missionsOf = (seed: number) => {
    const h = new Harness({ name: 'Draw', days: 4, rehearsal: { enabled: true, speed: 60 } }, seed).fill(9).start();
    return h.state.steps.filter((s) => s.kind === 'MINIGAME').map((s) => s.module);
  };

  it('draws missions at random from the pool, never the same twice in a row', () => {
    const orders = [1, 2, 3, 4, 5].map(missionsOf);
    for (const o of orders) {
      expect(new Set(o).size).toBeGreaterThanOrEqual(3);
      o.forEach((m, i) => i > 0 && expect(m).not.toBe(o[i - 1]));
    }
    expect(new Set(orders.map((o) => o.join())).size).toBeGreaterThan(1);
  });

  it('keeps the fixed rotation when shuffle is off', () => {
    const h = new Harness({ name: 'Fixed', days: 4, miniGames: { shuffle: false, pool: ['vault', 'history_relay'] } }, 1).fill(9).start();
    const ms = h.state.steps.filter((s) => s.kind === 'MINIGAME').map((s) => s.module);
    expect(ms.slice(0, 4)).toEqual(['vault', 'history_relay', 'vault', 'history_relay']);
  });

  it('host speed-up rescales the running deadline and later windows', () => {
    const h = new Harness({ name: 'Speed', days: 4, schedule: { mode: 'relative' } }, 1).fill(9).start();
    const closes = () => new Date(h.state.stepClosesAt!).getTime() - h.now.getTime();
    const before = closes();
    expect(h.run({ type: 'HostSetSpeed', actorId: 'p1', speed: 10 }, false).ok).toBe(false);
    h.run({ type: 'HostSetSpeed', actorId: h.hostId, speed: 10 });
    expect(closes()).toBe(Math.round(before / 10));
    expect(h.state.speed).toBe(10);
    h.advance();
    const fast = closes();
    h.run({ type: 'HostSetSpeed', actorId: h.hostId, speed: 1 });
    expect(closes()).toBe(fast * 10);
    expect(h.events.some((e) => e.type === 'SPEED_CHANGED' && e.audience.kind === 'public')).toBe(true);
  });

  it('missions in one game do not repeat questions', () => {
    const h = new Harness({ name: 'Q', days: 4, rehearsal: { enabled: true, speed: 60 }, miniGames: { pool: ['quiz_relay'], shuffle: false } }, 2).fill(9).start();
    h.advanceTo('MINIGAME');
    const first = new Set(h.state.usedContent);
    h.advance();
    h.advanceTo('MINIGAME');
    const second = (h.state.usedContent ?? []).filter((x) => !first.has(x));
    expect(first.size).toBeGreaterThan(0);
    expect(second.length).toBe(first.size);
  });
});
