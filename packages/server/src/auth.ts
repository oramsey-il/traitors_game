import { deletePlayerSessions, getDb, insertSession, playerByName, recordPinFailure, sessionByTokenHash, sessionsForPlayer, setPin, touchSession, deleteSession, playerById } from '@traitors/db';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ensureTablePin, setTableTokenHash, setTablePin } from '@traitors/db/host-repo';
import { clock } from './clock';
import { newTablePin, newToken, sha256, uuidv7, verifyPin, hashPin } from './crypto';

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
  // Whoever was signed in as this player (perhaps someone else) is signed out.
  await deletePlayerSessions(db, playerId);
  return true;
}

/** This player's devices, for "signed in on N devices"; `current` marks the asking one. */
export async function listDevices(playerId: string, token: string | undefined) {
  const rows = await sessionsForPlayer(await getDb(), playerId);
  const mine = token ? sha256(token) : null;
  return rows.map((r) => ({ current: r.tokenHash === mine, device: describeAgent(r.userAgent), lastSeen: r.lastSeen.toISOString() }));
}

/** Sign out every other device of this player. */
export async function signOutOthers(playerId: string, token: string) {
  return deletePlayerSessions(await getDb(), playerId, sha256(token));
}

function describeAgent(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const os = /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android' : /mac os/i.test(ua) ? 'Mac' : /windows/i.test(ua) ? 'Windows' : /linux/i.test(ua) ? 'Linux' : 'Device';
  const browser = /edg\//i.test(ua) ? 'Edge' : /crios|chrome/i.test(ua) ? 'Chrome' : /fxios|firefox/i.test(ua) ? 'Firefox' : /safari/i.test(ua) ? 'Safari' : 'browser';
  return `${os} · ${browser}`;
}

// ---------------------------------------------------------------------------
// Table screen (section 12.6): a read-only, public-only viewer. The token is
// random; only its hash is stored, and making a new one revokes the old.
// ---------------------------------------------------------------------------

export async function createTableToken(gameId: string): Promise<string> {
  const token = newToken();
  await setTableTokenHash(await getDb(), gameId, sha256(token));
  return token;
}

export function tableTokenOk(storedHash: string | null, token: string | null | undefined): boolean {
  if (!storedHash || !token || token.length > 100) return false;
  const a = Buffer.from(sha256(token));
  const b = Buffer.from(storedHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Table PIN: the short link /table/CODE is unlocked with the game's 4-digit
// table PIN. Unlocking returns a token `p.<hmac>` where the HMAC covers the
// game id and the current PIN, keyed by a sub-key of PLATFORM_KEY. Nothing is
// stored per device, and a new PIN invalidates every PIN-made token. Callers
// must rate-limit wrong PINs (4 digits is a small space).
// ---------------------------------------------------------------------------

const TABLE_PIN_PREFIX = 'p.';
const gk = globalThis as unknown as { __traitorsTableKey?: Buffer };

/** The HMAC key for table tokens, derived from PLATFORM_KEY (never returned or logged). */
function tableKey(): Buffer {
  const platform = process.env.PLATFORM_KEY;
  if (platform) return createHmac('sha256', platform).update('traitors/table-screen/v1').digest();
  // Without a platform key (local dev, tests): a per-process key, so table screens re-enter the PIN after a restart.
  return (gk.__traitorsTableKey ??= randomBytes(32));
}

function tablePinToken(gameId: string, pin: string): string {
  return TABLE_PIN_PREFIX + createHmac('sha256', tableKey()).update(`${gameId}:${pin}`).digest('base64url');
}

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The game's table PIN, made now if it has none (games created before table PINs). */
export async function tablePinFor(gameId: string): Promise<string> {
  const pin = await ensureTablePin(await getDb(), gameId, newTablePin());
  if (!pin) throw new Error('Game not found');
  return pin;
}

/** A new table PIN; every table screen unlocked with the old one is signed out. */
export async function regenerateTablePin(gameId: string): Promise<string> {
  let pin = newTablePin();
  const db = await getDb();
  const old = await ensureTablePin(db, gameId, pin);
  while (pin === old) pin = newTablePin();
  await setTablePin(db, gameId, pin);
  return pin;
}

/** Check a typed table PIN (constant-time); the table token on success, else null. */
export function unlockTable(game: { id: string; tablePin: string | null }, pin: string): string | null {
  if (!game.tablePin || !/^\d{4}$/.test(pin)) return null;
  return sameString(pin, game.tablePin) ? tablePinToken(game.id, game.tablePin) : null;
}

/** Whether `token` opens this game's table screen: a PIN-made token, or the older random link token. */
export function tableAccessOk(game: { id: string; tablePin: string | null; tableTokenHash: string | null }, token: string | null | undefined): boolean {
  if (!token || token.length > 100) return false;
  if (token.startsWith(TABLE_PIN_PREFIX)) return !!game.tablePin && sameString(token, tablePinToken(game.id, game.tablePin));
  return tableTokenOk(game.tableTokenHash, token);
}
