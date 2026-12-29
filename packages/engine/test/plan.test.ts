import { describe, expect, it } from 'vitest';
import { AVAILABLE_MODULES, autoRounds, checkViability, deriveTraitorCount, generatePlan, parseConfig, validatePlan } from '../src';

const kinds = (cfg: object, n: number) => generatePlan(parseConfig({ name: 'x', ...cfg }), n, AVAILABLE_MODULES).map((s) => `${s.day}:${s.kind}`);

describe('deriveTraitorCount', () => {
  it.each([
    [5, 1],
    [7, 2],
    [9, 2],
    [12, 3],
    [16, 4],
    [20, 4],
  ])('%i players → %i traitors', (n, t) => expect(deriveTraitorCount(n)).toBe(t));
});

describe('generatePlan (multi-day)', () => {
  it('9 players, 4 days matches the reference table', () => {
    expect(kinds({ days: 4 }, 9)).toEqual([
      '1:INTRO', '1:RULES', '1:ROLE_REVEAL', '1:MINIGAME',
      '2:MINIGAME', '2:ROUNDTABLE', '2:NIGHT',
      '3:MORNING', '3:MINIGAME', '3:ROUNDTABLE', '3:NIGHT',
      '4:MORNING', '4:MINIGAME', '4:ROUNDTABLE', '4:ENDGAME_DECISION',
    ]);
    const plan = generatePlan(parseConfig({ name: 'x', days: 4, recruitment: { mode: 'after_murder' } }), 9, AVAILABLE_MODULES);
    expect(generatePlan(parseConfig({ name: 'x', days: 4 }), 9, AVAILABLE_MODULES).some((s) => s.recruitNight)).toBe(false);
    expect(plan.filter((s) => s.recruitNight).map((s) => s.day)).toEqual([3]);
    expect(checkViability(plan, 9, 2).aliveAtFinalRoundStart).toBe(5);
  });

  it('7 players, 3 days', () => {
    expect(kinds({ days: 3 }, 7)).toEqual([
      '1:INTRO', '1:RULES', '1:ROLE_REVEAL', '1:MINIGAME',
      '2:MINIGAME', '2:ROUNDTABLE', '2:NIGHT',
      '3:MORNING', '3:MINIGAME', '3:ROUNDTABLE', '3:ENDGAME_DECISION',
    ]);
    const plan = generatePlan(parseConfig({ name: 'x', days: 3, recruitment: { mode: 'after_murder' } }), 7, AVAILABLE_MODULES);
    expect(plan.find((s) => s.recruitNight)?.day).toBe(2);
    const v = checkViability(plan, 7, 2);
    expect(v.aliveAtFinalRoundStart).toBe(5);
    expect(v.aliveAtEndgame).toBe(4);
  });

  it('12 players, 6 days warns about too few survivors', () => {
    const plan = generatePlan(parseConfig({ name: 'x', days: 6 }), 12, AVAILABLE_MODULES);
    const v = checkViability(plan, 12, 3);
    expect(v.aliveAtFinalRoundStart).toBe(4);
    expect(v.warnings.map((w) => w.code)).toContain('few_survivors');
  });

  it('2 days has no nights and warns', () => {
    const plan = generatePlan(parseConfig({ name: 'x', days: 2 }), 9, AVAILABLE_MODULES);
    expect(plan.some((s) => s.kind === 'NIGHT')).toBe(false);
    expect(checkViability(plan, 9, 2).warnings.map((w) => w.code)).toContain('no_nights');
    const withNight = generatePlan(parseConfig({ name: 'x', days: 2, nightOnDay1: true }), 9, AVAILABLE_MODULES);
    expect(withNight.map((s) => `${s.day}:${s.kind}`)).toEqual([
      '1:INTRO', '1:RULES', '1:ROLE_REVEAL', '1:MINIGAME', '1:NIGHT',
      '2:MORNING', '2:MINIGAME', '2:ROUNDTABLE', '2:ENDGAME_DECISION',
    ]);
    expect(validatePlan(withNight)).toEqual([]);
  });

  it('every generated plan for 5–20 players and 1–14 days validates', () => {
    for (let n = 5; n <= 20; n++)
      for (let d = 1; d <= 14; d++) {
        const plan = generatePlan(parseConfig({ name: 'x', days: d }), n, AVAILABLE_MODULES);
        expect(validatePlan(plan), `n=${n} d=${d}`).toEqual([]);
        expect(plan.every((s) => s.kind !== 'MINIGAME' || s.module)).toBe(true);
      }
  });
});

describe('generatePlan (1-day)', () => {
  it('9 players: worked example (R = 2)', () => {
    expect(autoRounds(9, 2)).toBe(2);
    const plan = generatePlan(parseConfig({ name: 'x', days: 1, recruitment: { mode: 'after_murder' } }), 9, AVAILABLE_MODULES);
    expect(plan.map((s) => s.kind + (s.variant ? `(${s.variant})` : ''))).toEqual([
      'INTRO', 'RULES', 'ROLE_REVEAL', 'MINIGAME',
      'ROUNDTABLE', 'NIGHT', 'MORNING(dawn)',
      'MINIGAME', 'ROUNDTABLE', 'NIGHT', 'MORNING(dawn)',
      'MINIGAME', 'ROUNDTABLE', 'ENDGAME_DECISION',
    ]);
    expect(plan.filter((s) => s.recruitNight).map((s) => s.round)).toEqual([2]);
    const v = checkViability(plan, 9, 2);
    expect(v.aliveAtFinalRoundStart).toBe(5);
    expect(v.aliveAtEndgame).toBe(4);
  });

  it('defaults to relative scheduling and 10 minute offers', () => {
    const cfg = parseConfig({ name: 'x', days: 1 });
    expect(cfg.schedule.mode).toBe('relative');
    expect(cfg.recruitment.offerTimeoutMinutes).toBe(10);
    expect(parseConfig({ name: 'x', days: 4 }).schedule.mode).toBe('host_driven');
  });

  it.each([1, 2, 3, 4])('explicit rounds = %i', (r) => {
    const plan = generatePlan(parseConfig({ name: 'x', days: 1, singleDay: { rounds: r } }), 14, AVAILABLE_MODULES);
    expect(plan.filter((s) => s.kind === 'NIGHT')).toHaveLength(r);
    expect(plan.filter((s) => s.kind === 'ROUNDTABLE')).toHaveLength(r + 1);
    expect(validatePlan(plan)).toEqual([]);
  });

  it('two opening mini-games', () => {
    const plan = generatePlan(parseConfig({ name: 'x', days: 1, singleDay: { openingMiniGames: 2 } }), 9, AVAILABLE_MODULES);
    expect(plan.slice(3, 6).map((s) => s.kind)).toEqual(['MINIGAME', 'MINIGAME', 'ROUNDTABLE']);
  });

  it('5 players warns about the final round', () => {
    const plan = generatePlan(parseConfig({ name: 'x', days: 1 }), 5, AVAILABLE_MODULES);
    const v = checkViability(plan, 5, 1);
    expect(v.aliveAtFinalRoundStart).toBe(3);
    expect(v.warnings.some((w) => w.code === 'few_survivors')).toBe(true);
  });
});

describe('plan overrides', () => {
  it('replaces a day and the validator catches broken edits', () => {
    const cfg = parseConfig({
      name: 'x',
      days: 4,
      planOverrides: { '3': [{ kind: 'MINIGAME', day: 3 }, { kind: 'ROUNDTABLE', day: 3 }] },
    });
    const plan = generatePlan(cfg, 9, AVAILABLE_MODULES);
    // Day 2's night now has no morning after it.
    expect(validatePlan(plan).map((e) => e.code)).toContain('night_needs_morning');
  });
});
