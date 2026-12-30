import 'server-only';
import { unlockTable } from '@traitors/server';
import { LIMITS, atLimit, overLimit } from './ratelimit';

export type TableUnlockResult = { ok: true; token: string } | { ok: false; status: number; error: string };

/**
 * Check a typed table PIN for one game from one address. Wrong PINs are limited
 * per address per game; once the limit is hit every PIN is refused (even a right
 * one) until the window passes, with a clear message. Never logs the PIN or token.
 */
export function tableUnlock(game: { id: string; tablePin: string | null }, pin: string, ip: string): TableUnlockResult {
  const key = `tablepin:${ip}:${game.id}`;
  const { max, windowMs } = LIMITS.tablePin;
  const locked = { ok: false, status: 429, error: 'Too many wrong PINs from this connection. Wait 10 minutes and try again, or ask the host for the table PIN.' } as const;
  if (atLimit(key, max, windowMs)) return locked;
  const token = unlockTable(game, pin);
  if (token) return { ok: true, token };
  overLimit(key, max, windowMs);
  return { ok: false, status: 401, error: 'That PIN is not right. Ask the host for the table PIN.' };
}
