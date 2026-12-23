/** All server time comes through here so dev tools and tests can warp it (section 4.5). */
export interface Clock {
  now(): Date;
}

const g = globalThis as unknown as { __traitorsClockOffset?: number };

// Restart tests start a server "an hour later" with CLOCK_OFFSET_MS. Never in production
// unless dev tools are on.
if (g.__traitorsClockOffset === undefined && (process.env.NODE_ENV !== 'production' || process.env.DEV_TOOLS === '1')) {
  const start = Number(process.env.CLOCK_OFFSET_MS);
  if (Number.isFinite(start) && start > 0) g.__traitorsClockOffset = start;
}

export const clock: Clock = {
  now: () => new Date(Date.now() + (g.__traitorsClockOffset ?? 0)),
};

/** Dev only: jump the server clock forward. */
export function warpClock(ms: number) {
  g.__traitorsClockOffset = (g.__traitorsClockOffset ?? 0) + ms;
}

export function clockOffset() {
  return g.__traitorsClockOffset ?? 0;
}
