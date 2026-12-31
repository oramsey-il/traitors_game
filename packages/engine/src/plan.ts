import type { StepKind } from '@traitors/shared';
import { type GameConfigT, type StepSpec, maxTraitors, traitorCountFor } from './config';

export interface PlanStep {
  kind: StepKind;
  day: number;
  round: number | null;
  module: string | null; // MINIGAME only
  variant: 'dawn' | null; // MORNING only
  recruitNight: boolean; // NIGHT only
  /** NIGHT only: this night runs through dinner, with no clock; the host resumes the game. */
  dinner?: boolean;
}

const step = (kind: StepKind, day: number, round: number | null = null): PlanStep => ({
  kind,
  day,
  round,
  module: null,
  variant: null,
  recruitNight: false,
});

export function autoRounds(n: number, t: number): number {
  return Math.min(2, Math.max(1, Math.floor((n - t - 3) / 2)));
}

/** Section 4.3: the generated default plan (before overrides and module assignment). */
export function generateBasePlan(config: GameConfigT, n: number): PlanStep[] {
  const t = traitorCountFor(config, n);
  if (config.days === 1) return generateSingleDayPlan(config, n, t);

  const plan: PlanStep[] = [];
  const days = config.days;
  const nightOnDay = (d: number) => (d === 1 ? config.nightOnDay1 : d >= 2 && d <= days - 1);

  plan.push(step('INTRO', 1), step('RULES', 1), step('ROLE_REVEAL', 1), step('MINIGAME', 1));
  if (config.nightOnDay1 && days > 1) plan.push(step('NIGHT', 1));
  for (let d = 2; d <= days - 1; d++) {
    if (nightOnDay(d - 1)) plan.push({ ...step('MORNING', d) });
    plan.push(step('MINIGAME', d), step('ROUNDTABLE', d), step('NIGHT', d));
  }
  if (days >= 2) {
    if (nightOnDay(days - 1)) plan.push(step('MORNING', days));
    plan.push(step('MINIGAME', days), step('ROUNDTABLE', days), step('ENDGAME_DECISION', days));
  } else {
    plan.push(step('ROUNDTABLE', 1), step('ENDGAME_DECISION', 1));
  }
  return plan;
}

function generateSingleDayPlan(config: GameConfigT, n: number, t: number): PlanStep[] {
  const r = config.singleDay.rounds === 'auto' ? autoRounds(n, t) : config.singleDay.rounds;
  const plan: PlanStep[] = [step('INTRO', 1, 1), step('RULES', 1, 1), step('ROLE_REVEAL', 1, 1)];
  for (let i = 0; i < config.singleDay.openingMiniGames; i++) plan.push(step('MINIGAME', 1, 1));
  for (let round = 1; round <= r; round++) {
    if (round > 1) plan.push(step('MINIGAME', 1, round));
    const night = config.singleDay.dinnerNight === round ? { ...step('NIGHT', 1, round), dinner: true } : step('NIGHT', 1, round);
    plan.push(step('ROUNDTABLE', 1, round), night, { ...step('MORNING', 1, round), variant: 'dawn' });
  }
  plan.push(step('MINIGAME', 1, r + 1), step('ROUNDTABLE', 1, r + 1), step('ENDGAME_DECISION', 1, r + 1));
  return plan;
}

function fromSpec(s: StepSpec, oneDay: boolean): PlanStep {
  const cfg = s.config ?? {};
  return {
    kind: s.kind,
    day: s.day,
    round: s.round ?? null,
    module: s.kind === 'MINIGAME' && typeof cfg.module === 'string' ? cfg.module : null,
    variant: s.kind === 'MORNING' && (cfg.variant === 'dawn' || oneDay) ? 'dawn' : null,
    recruitNight: false,
    ...(s.kind === 'NIGHT' && cfg.dinner === true ? { dinner: true } : {}),
  };
}

/** Recruitment nights: 'auto' = night of the second-last day; 1-day games: the last night. */
export function markRecruitNights(config: GameConfigT, plan: PlanStep[]): PlanStep[] {
  const out = plan.map((s) => ({ ...s, recruitNight: false }));
  // 'last_traitor' (the default) is not scheduled: a banishment triggers it (see engine.ts).
  if (config.recruitment.mode === 'off' || config.recruitment.mode === 'last_traitor') return out;
  const nights = out.filter((s) => s.kind === 'NIGHT');
  if (nights.length === 0) return out;
  const oneDay = config.days === 1;
  if (config.recruitment.nightDays === 'auto') {
    if (oneDay) {
      nights[nights.length - 1]!.recruitNight = true;
    } else {
      const target = nights.filter((s) => s.day === config.days - 1);
      if (target.length > 0) target[target.length - 1]!.recruitNight = true;
    }
  } else {
    const wanted = new Set(config.recruitment.nightDays);
    for (const s of nights) if (wanted.has(oneDay ? (s.round ?? 0) : s.day)) s.recruitNight = true;
  }
  return out;
}

/** Assign mini-game modules from the pool, without repeats until the pool is exhausted. */
export function assignModules(plan: PlanStep[], pool: string[], available: string[], startAt = 0): PlanStep[] {
  const usable = pool.filter((m) => available.includes(m));
  const cycle = usable.length > 0 ? usable : available.slice(0, 1);
  let i = startAt;
  return plan.map((s) => {
    if (s.kind !== 'MINIGAME') return s;
    if (s.module && available.includes(s.module)) return s;
    const module = cycle[i % cycle.length] ?? 'vault';
    i++;
    return { ...s, module };
  });
}

export function generatePlan(config: GameConfigT, n: number, availableModules: string[]): PlanStep[] {
  let plan = generateBasePlan(config, n);
  const oneDay = config.days === 1;
  if (config.planOverrides) {
    for (const [dayKey, specs] of Object.entries(config.planOverrides)) {
      const day = Number(dayKey);
      if (!Number.isInteger(day)) continue;
      const replacement = specs.map((s) => fromSpec({ ...s, day }, oneDay));
      const firstIdx = plan.findIndex((s) => s.day >= day);
      const before = plan.filter((s) => s.day < day);
      const after = plan.filter((s) => s.day > day);
      plan = firstIdx === -1 ? [...plan, ...replacement] : [...before, ...replacement, ...after];
    }
  }
  plan = markRecruitNights(config, plan);
  return assignModules(plan, config.miniGames.pool, availableModules);
}

export interface PlanError {
  code: string;
  message: string;
}

/** Section 4.3 plan-edit rules. */
export function validatePlan(plan: PlanStep[]): PlanError[] {
  const errors: PlanError[] = [];
  if (plan[0]?.kind !== 'INTRO') errors.push({ code: 'intro_first', message: 'The plan must start with INTRO.' });
  const rr = plan.findIndex((s) => s.kind === 'ROLE_REVEAL');
  if (rr === -1) errors.push({ code: 'role_reveal_missing', message: 'The plan needs a ROLE_REVEAL step.' });
  else if (plan.slice(0, rr).some((s) => s.kind !== 'INTRO' && s.kind !== 'RULES'))
    errors.push({ code: 'role_reveal_early', message: 'Only INTRO and RULES may come before ROLE_REVEAL.' });
  plan.forEach((s, i) => {
    if (s.kind === 'ROUNDTABLE') {
      const sameDayBefore = plan.slice(0, i).filter((p) => p.day === s.day);
      if (!sameDayBefore.some((p) => p.kind === 'MINIGAME'))
        errors.push({ code: 'roundtable_needs_game', message: `Day ${s.day}: every ROUNDTABLE needs a MINIGAME earlier that day.` });
    }
    if (s.kind === 'NIGHT') {
      const next = plan[i + 1];
      if (!next || next.kind !== 'MORNING')
        errors.push({ code: 'night_needs_morning', message: `Day ${s.day}: a NIGHT must be followed by a MORNING.` });
    }
    if (s.kind === 'MORNING') {
      const prev = plan[i - 1];
      if (!prev || prev.kind !== 'NIGHT')
        errors.push({ code: 'morning_needs_night', message: `Day ${s.day}: a MORNING must follow a NIGHT.` });
    }
  });
  if (plan[plan.length - 1]?.kind !== 'ENDGAME_DECISION')
    errors.push({ code: 'endgame_last', message: 'The plan must end with an ENDGAME_DECISION.' });
  for (let i = 1; i < plan.length; i++) {
    if (plan[i]!.day < plan[i - 1]!.day) errors.push({ code: 'day_order', message: 'Days must not go backwards.' });
  }
  return errors;
}

export interface Viability {
  traitors: number;
  roundtables: number;
  nights: number;
  aliveAtFinalRoundStart: number;
  aliveAtEndgame: number;
  warnings: Array<{ code: string; message: string; blocking: boolean }>;
  table: Array<{ day: number; round: number | null; label: string; alive: number }>;
}

/** Section 4.4: baseline where every banishment hits a faithful and every murder lands. */
/**
 * Players back through the knock at the door as the dinner night opens: enough (at most two) that,
 * with one elimination at each remaining night and round table, four reach the endgame. The engine
 * uses the same rule (`knockAtTheDoor`).
 */
export function returnsAt(plan: PlanStep[], i: number, alive: number): number {
  const end = plan.findIndex((s, j) => j >= i && s.kind === 'ENDGAME_DECISION');
  const left = plan.slice(i, end < 0 ? plan.length : end).filter((s) => s.kind === 'NIGHT' || s.kind === 'ROUNDTABLE').length;
  return Math.max(0, Math.min(2, 4 + left - alive));
}

export function checkViability(plan: PlanStep[], n: number, traitors: number, opts: { returns?: boolean } = {}): Viability {
  const roundtables = plan.filter((s) => s.kind === 'ROUNDTABLE').length;
  const nights = plan.filter((s) => s.kind === 'NIGHT').length;
  // Anyone back through the knock at the door, walking the plan one elimination per night and round table.
  let back = 0;
  let walk = n;
  plan.forEach((s, i) => {
    if (opts.returns && s.kind === 'NIGHT' && s.dinner) {
      const r = returnsAt(plan, i, walk);
      back += r;
      walk += r;
    }
    if (s.kind === 'ROUNDTABLE' || s.kind === 'NIGHT') walk -= 1;
  });
  const aliveAtFinalRoundStart = n + back - Math.max(0, roundtables - 1) - nights;
  const aliveAtEndgame = aliveAtFinalRoundStart - (roundtables > 0 ? 1 : 0);
  const warnings: Viability['warnings'] = [];
  if (traitors < 1) warnings.push({ code: 'no_traitors', message: 'There must be at least one traitor.', blocking: true });
  if (traitors > maxTraitors(n))
    warnings.push({ code: 'too_many_traitors', message: `At most ${maxTraitors(n)} traitors for ${n} players.`, blocking: true });
  if (aliveAtFinalRoundStart < traitors + 3)
    warnings.push({
      code: 'few_survivors',
      message: `Only ${aliveAtFinalRoundStart} players would be left for the final round, which is too few for a tense ending. Add players or shorten the plan.`,
      blocking: aliveAtFinalRoundStart < traitors + 2,
    });
  if (nights === 0) warnings.push({ code: 'no_nights', message: 'No nights: the traitors are powerless. Consider "night on day 1".', blocking: false });
  if (roundtables === 0) warnings.push({ code: 'no_roundtables', message: 'No roundtables: nobody can be banished.', blocking: false });

  const table: Viability['table'] = [];
  let alive = n;
  let lastKey = '';
  for (const [i, s] of plan.entries()) {
    if (opts.returns && s.kind === 'NIGHT' && s.dinner) alive += returnsAt(plan, i, alive);
    const key = `${s.day}:${s.round ?? ''}`;
    if (key !== lastKey) {
      table.push({ day: s.day, round: s.round, label: s.round ? `Day ${s.day}, round ${s.round}` : `Day ${s.day}`, alive });
      lastKey = key;
    }
    if (s.kind === 'ROUNDTABLE' || s.kind === 'NIGHT') alive -= 1;
  }
  table.push({ day: plan[plan.length - 1]?.day ?? 1, round: null, label: 'At the endgame', alive });
  return { traitors, roundtables, nights, aliveAtFinalRoundStart, aliveAtEndgame, warnings, table };
}

export function stepLabel(s: { kind: StepKind; variant?: string | null; module?: string | null }): string {
  switch (s.kind) {
    case 'INTRO':
      return 'Welcome';
    case 'RULES':
      return 'Rules';
    case 'ROLE_REVEAL':
      return 'Role reveal';
    case 'MORNING':
      return s.variant === 'dawn' ? 'Dawn' : 'Morning';
    case 'MINIGAME':
      return 'Mission';
    case 'ROUNDTABLE':
      return 'Round table';
    case 'NIGHT':
      return 'Night';
    case 'ENDGAME_DECISION':
      return 'Endgame';
    case 'FINALE':
      return 'Finale';
  }
}
