import { getDb, insertSession, playerByName, recordPinFailure, sessionByTokenHash, setPin, touchSession, deleteSession, playerById } from '@traitors/db';
import { clock } from './clock';
import { newToken, sha256, uuidv7, verifyPin, hashPin } from './crypto';

export const MAX_PIN_ATTEMPTS = 5;
export const LOCK_MS = 5 * 60_000;

export async function createSession(gameId: string, playerId: string, userAgent: string | null): Promise<string> {
  const token = newToken();
  await insertSession(await getDb(), { id: uuidv7(), gameId, playerId, tokenHash: sha256(token), userAgent: userAgent?.slice(0, 200) ?? null });
  return token;
}

export async function sessionFromToken(token: string | undefined | null): Promise<{ gameId: string; playerId: string } | null> {
  if (!token || token.length > 100) return null;
  const db = await getDb();
  const s = await sessionByTokenHash(db, sha256(token));
  if (!s) return null;
  if (Date.now() - s.lastSeen.getTime() > 60_000) void touchSession(db, s.id).catch(() => undefined);
  return { gameId: s.gameId, playerId: s.playerId };
}

export async function endSession(token: string) {
  await deleteSession(await getDb(), sha256(token));
}

/** Rejoin with name + PIN (section 15). 5 wrong PINs lock the seat for 5 minutes. */
export async function login(
  gameId: string,
  name: string,
  pin: string,
): Promise<{ ok: true; playerId: string } | { ok: false; status: number; error: string }> {
  const db = await getDb();
  const p = await playerByName(db, gameId, name);
  if (!p || p.isBot) return { ok: false, status: 401, error: 'Name or PIN is wrong.' };
  const now = clock.now();
  if (p.lockedUntil && p.lockedUntil > now) {
    const mins = Math.ceil((p.lockedUntil.getTime() - now.getTime()) / 60_000);
    return { ok: false, status: 429, error: `Too many attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}, or ask the host to reset your PIN.` };
  }
  if (!(await verifyPin(pin, p.pinHash))) {
    const attempts = p.pinAttempts + 1;
    const lock = attempts >= MAX_PIN_ATTEMPTS ? new Date(now.getTime() + LOCK_MS) : null;
    await recordPinFailure(db, p.id, lock ? 0 : attempts, lock);
    return { ok: false, status: 401, error: 'Name or PIN is wrong.' };
  }
  if (p.pinAttempts > 0) await recordPinFailure(db, p.id, 0, null);
  return { ok: true, playerId: p.id };
}

export async function resetPin(gameId: string, playerId: string, pin: string) {
  const db = await getDb();
  const p = await playerById(db, playerId);
  if (!p || p.gameId !== gameId) return false;
  await setPin(db, playerId, await hashPin(pin));
  return true;
}
