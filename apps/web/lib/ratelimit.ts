import 'server-only';

/**
 * In-memory sliding-window rate limits (single replica). Sized for a real party:
 * twenty phones behind one home Wi-Fi share one public address, so per-address
 * limits must allow a whole room joining at once.
 */
const g = globalThis as unknown as { __traitorsRate?: Map<string, number[]> };
const hits: Map<string, number[]> = (g.__traitorsRate ??= new Map<string, number[]>());

/** The caller's address. Railway's proxy appends the real client address last. */
export function clientIp(req: Request): string {
  const real = req.headers.get('x-real-ip');
  if (real) return real.trim();
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',').at(-1)!.trim();
  return 'local';
}

/** Record a hit for `key`; true if it is over `max` hits in the last `windowMs`. */
export function overLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  const over = recent.length >= max;
  if (!over) recent.push(now);
  hits.set(key, recent);
  if (hits.size > 10_000) for (const [k, v] of hits) if (!v.some((t) => now - t < 10 * 60_000)) hits.delete(k);
  return over;
}

/** Without recording a hit: is `key` already at `max` in the window? */
export function atLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  return (hits.get(key) ?? []).filter((t) => now - t < windowMs).length >= max;
}

export const LIMITS = {
  /** Joining a game: a room of 20 on one address, with typos and retries. */
  join: { max: 60, windowMs: 60_000 },
  /** Logging in: per address; each player's PIN also locks after 5 wrong tries. */
  login: { max: 40, windowMs: 60_000 },
  /** Creating games needs the platform key anyway. */
  create: { max: 10, windowMs: 60_000 },
  /** Wrong platform keys per address before refusing all keys for a while. */
  badKey: { max: 10, windowMs: 10 * 60_000 },
  /** Wrong table-screen PINs per address per game (4 digits, so kept tight). */
  tablePin: { max: 10, windowMs: 10 * 60_000 },
  /** Game actions per player: quiz taps and votes, generous. */
  action: { max: 40, windowMs: 10_000 },
} as const;
