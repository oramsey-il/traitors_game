/** All server time comes through here so dev tools and tests can warp it (section 4.5). */
export interface Clock {
  now(): Date;
}

const g = globalThis as unknown as { __traitorsClockOffset?: number };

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
