import type { StepKind } from '@traitors/shared';
import type { GameConfigT } from './config';
import type { PlanStep } from './plan';

const MIN = 60_000;

/** Offset (local minus UTC, in ms) of a time zone at a UTC instant. */
function tzOffsetMs(tz: string, utcMs: number): number {
  const dtf = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = Object.fromEntries(dtf.formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Wall-clock date + time in a zone → UTC instant (DST-safe for non-ambiguous times). */
export function zonedTimeToUtc(date: string, time: string, tz: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const off1 = tzOffsetMs(tz, guess);
  let t = guess - off1;
  const off2 = tzOffsetMs(tz, t);
  if (off2 !== off1) t = guess - off2;
  return new Date(t);
}

export function localDate(now: Date, tz: string): string {
  const dtf = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  return dtf.format(now);
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

type Durational = Exclude<StepKind, 'FINALE'>;

/**
 * Shortest a step may get when timers are sped up (fast timers or the host's
 * clock speed-up), so people can still act: pick a victim, vote, play a
 * mission round. A configured duration shorter than this is kept as it is.
 */
const SPEEDUP_FLOOR_MIN: Record<Durational, number> = {
  INTRO: 0.25,
  RULES: 0.25,
  ROLE_REVEAL: 0.5,
  MINIGAME: 3,
  ROUNDTABLE: 1.5,
  NIGHT: 1.5,
  MORNING: 0.5,
  ENDGAME_DECISION: 1,
};
const REVOTE_FLOOR_MIN = 1;

/** Divide a duration by a speed-up factor, but never below the floor (or the original, if shorter). */
export function spedUp(minutes: number, speed: number, floorMinutes: number): number {
  if (speed <= 1) return minutes;
  return Math.max(minutes / speed, Math.min(minutes, floorMinutes));
}

export function floorMinutes(kind: StepKind): number {
  return kind === 'FINALE' ? 0 : SPEEDUP_FLOOR_MIN[kind];
}

export function relativeMinutes(config: GameConfigT, kind: StepKind): number {
  if (kind === 'FINALE') return 24 * 60;
  const base = config.schedule.relative.durations[kind as Durational];
  return config.rehearsal.enabled ? spedUp(base, config.rehearsal.speed, floorMinutes(kind)) : base;
}

export function revoteMs(config: GameConfigT): number {
  const m = config.schedule.revoteMinutes;
  return (config.rehearsal.enabled ? spedUp(m, config.rehearsal.speed, REVOTE_FLOOR_MIN) : m) * MIN;
}

export function effectiveMode(config: GameConfigT): GameConfigT['schedule']['mode'] {
  // Player-paced stays player-paced when sped up: only its mission and night clocks get faster.
  if (config.schedule.mode === 'player_paced') return 'player_paced';
  return config.rehearsal.enabled ? 'relative' : config.schedule.mode;
}

/** Share of a timed round table given to discussion before voting opens. */
export const DISCUSSION_SHARE = 1 / 3;

export interface StepWindow {
  closesAt: Date | null;
  votingOpensAt: Date | null;
}

/**
 * Deadline for a step that opens at `now` (section 4.5). Template times are
 * used when they leave a sensible window; otherwise the relative duration
 * applies so a late table never gets a step that closes instantly.
 */
export function computeWindow(config: GameConfigT, s: PlanStep, now: Date, gameStartDate: string): StepWindow {
  if (s.kind === 'FINALE') return { closesAt: null, votingOpensAt: null };
  const relative = new Date(now.getTime() + relativeMinutes(config, s.kind) * MIN);
  if (effectiveMode(config) === 'relative') return { closesAt: relative, votingOpensAt: null };
  if (effectiveMode(config) === 'player_paced') {
    // Only missions and the night are timed; everything else waits for the players (or the host).
    return { closesAt: s.kind === 'MINIGAME' || s.kind === 'NIGHT' ? relative : null, votingOpensAt: null };
  }

  const tz = config.schedule.timezone;
  const day1 = config.schedule.startDate ?? gameStartDate;
  const date = addDays(day1, s.day - 1);
  const tpl = { ...config.schedule.template, ...(config.schedule.perDay[String(s.day)] ?? {}) };
  let target: Date;
  switch (s.kind) {
    case 'INTRO':
    case 'RULES':
    case 'ROLE_REVEAL':
    case 'MORNING':
      target = zonedTimeToUtc(date, tpl.gameOpens, tz);
      break;
    case 'MINIGAME':
      target = zonedTimeToUtc(date, tpl.gameCloses, tz);
      break;
    case 'ROUNDTABLE':
      target = zonedTimeToUtc(date, tpl.roundtableCloses, tz);
      break;
    case 'NIGHT': {
      const nextTpl = { ...config.schedule.template, ...(config.schedule.perDay[String(s.day + 1)] ?? {}) };
      target = zonedTimeToUtc(addDays(date, 1), nextTpl.nightCloses, tz);
      break;
    }
    case 'ENDGAME_DECISION':
      target = zonedTimeToUtc(date, tpl.endgameCloses, tz);
      break;
  }
  const closesAt = target.getTime() > now.getTime() + 2 * MIN ? target : relative;
  let votingOpensAt: Date | null = null;
  if (s.kind === 'ROUNDTABLE') {
    const vo = zonedTimeToUtc(date, tpl.roundtableOpens, tz);
    if (vo.getTime() > now.getTime() && vo.getTime() < closesAt.getTime() - 5 * MIN) votingOpensAt = vo;
  }
  return { closesAt, votingOpensAt };
}
