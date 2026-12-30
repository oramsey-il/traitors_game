import type { ViewerState } from '@traitors/shared';

/** The finale: a pause, then each secret role turned over in turn, then a moment before the result. */
export const FINALE_LEAD_MS = 4_000;
export const FINALE_STEP_MS = 3_500;
export const FINALE_HOLD_MS = 4_000;

export interface FinaleProgress {
  order: string[];
  /** How many of `order` have been turned over. */
  shown: number;
  /** The reveal is over: show the result. */
  done: boolean;
}

/**
 * Where the finale's role reveal is, worked out from when the game finished, so the table screen
 * and every phone stay in step. `now` is server time (0 while the clock is still starting).
 */
export function finaleProgress(s: ViewerState, now: number): FinaleProgress | null {
  const o = s.outcome;
  if (!o) return null;
  const order = o.revealOrder ?? [];
  if (!o.finishedAt || order.length === 0) return { order, shown: order.length, done: true };
  if (!now) return { order, shown: 0, done: false };
  const t = now - new Date(o.finishedAt).getTime();
  const shown = Math.max(0, Math.min(order.length, Math.floor((t - FINALE_LEAD_MS) / FINALE_STEP_MS) + 1));
  return { order, shown, done: t >= FINALE_LEAD_MS + order.length * FINALE_STEP_MS + FINALE_HOLD_MS };
}

/** During the finale's reveal: is this player's role still face down? */
export function roleStillHidden(s: ViewerState, playerId: string, now: number): boolean {
  const f = finaleProgress(s, now);
  if (!f || f.done) return false;
  const i = f.order.indexOf(playerId);
  return i !== -1 && i >= f.shown;
}
