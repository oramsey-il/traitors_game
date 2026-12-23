import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import { LIMITS, atLimit, clientIp, overLimit } from './ratelimit';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import type { z } from 'zod';
import { getDb, gameByCode, type GameRow } from '@traitors/db';
import { sessionFromToken, tableTokenOk } from '@traitors/server';

export const cookieName = (code: string) => `tr_${code.toUpperCase()}`;

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

export function err(error: string, status = 400) {
  return json({ error }, status);
}

/** CSRF: same-site cookies plus an Origin check on every mutation (section 15). */
export function checkOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true; // non-browser clients (curl, bots) send none; cookies are SameSite=Lax anyway
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function parseBody<T>(req: Request, schema: z.ZodType<T>): Promise<{ ok: true; data: T } | { ok: false; res: NextResponse }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return { ok: false, res: err('Invalid JSON', 400) };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { ok: false, res: err(parsed.error.issues.map((i) => i.message).join('; '), 400) };
  return { ok: true, data: parsed.data };
}

export async function findGame(code: string): Promise<GameRow | null> {
  if (!/^[A-Z0-9]{4,8}$/i.test(code)) return null;
  return gameByCode(await getDb(), code);
}

/** The signed-in player for this game, from the per-game session cookie. */
export async function currentPlayer(code: string): Promise<{ game: GameRow; playerId: string } | null> {
  const game = await findGame(code);
  if (!game) return null;
  const jar = await cookies();
  const token = jar.get(cookieName(game.code))?.value;
  const s = await sessionFromToken(token);
  if (!s || s.gameId !== game.id) return null;
  return { game, playerId: s.playerId };
}

/** The game, if `t` is its current table-screen token. */
export async function tableGame(code: string, t: string | null): Promise<GameRow | null> {
  const game = await findGame(code);
  return game && tableTokenOk(game.tableTokenHash, t) ? game : null;
}

export async function setSessionCookie(res: NextResponse, code: string, token: string) {
  res.cookies.set(cookieName(code), token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 60,
  });
  return res;
}

/** Platform key check, constant-time, with wrong guesses limited per address. */
export function platformKeyOk(req: Request): boolean {
  const key = process.env.PLATFORM_KEY;
  if (!key) return process.env.NODE_ENV !== 'production'; // dev convenience; production requires a key
  const ip = clientIp(req);
  if (atLimit(`badkey:${ip}`, LIMITS.badKey.max, LIMITS.badKey.windowMs)) return false;
  const given = Buffer.from(req.headers.get('x-platform-key') ?? '');
  const want = Buffer.from(key);
  const ok = given.length === want.length && timingSafeEqual(given, want);
  if (!ok) overLimit(`badkey:${ip}`, LIMITS.badKey.max, LIMITS.badKey.windowMs);
  return ok;
}
