import type { Audience, StoredEvent, TypingSignal } from '@traitors/shared';

/** Signals that are delivered live but never stored (typing indicators). */
export interface EphemeralSignal {
  type: 'typing';
  audience: Audience;
  payload: TypingSignal;
}

/**
 * Event bus between the command service and SSE streams. In-memory because
 * the app runs as a single replica; swap for Postgres LISTEN/NOTIFY behind
 * this interface if it ever runs more than one (section 5.1).
 */
export interface EventBus {
  publish(gameId: string, events: StoredEvent[]): void;
  subscribe(gameId: string, fn: (e: StoredEvent) => void): () => void;
  publishEphemeral(gameId: string, signal: EphemeralSignal): void;
  subscribeEphemeral(gameId: string, fn: (s: EphemeralSignal) => void): () => void;
}

class InMemoryBus implements EventBus {
  private subs = new Map<string, Set<(e: StoredEvent) => void>>();
  private eph = new Map<string, Set<(s: EphemeralSignal) => void>>();
  publishEphemeral(gameId: string, signal: EphemeralSignal) {
    for (const fn of this.eph.get(gameId) ?? []) {
      try {
        fn(signal);
      } catch {
        // ignore
      }
    }
  }
  subscribeEphemeral(gameId: string, fn: (s: EphemeralSignal) => void) {
    let set = this.eph.get(gameId);
    if (!set) this.eph.set(gameId, (set = new Set()));
    set.add(fn);
    return () => {
      set!.delete(fn);
      if (set!.size === 0) this.eph.delete(gameId);
    };
  }
  publish(gameId: string, events: StoredEvent[]) {
    const set = this.subs.get(gameId);
    if (!set) return;
    for (const e of events) for (const fn of set) {
      try {
        fn(e);
      } catch {
        // a broken stream must not break the others
      }
    }
  }
  subscribe(gameId: string, fn: (e: StoredEvent) => void) {
    let set = this.subs.get(gameId);
    if (!set) this.subs.set(gameId, (set = new Set()));
    set.add(fn);
    return () => {
      set!.delete(fn);
      if (set!.size === 0) this.subs.delete(gameId);
    };
  }
}

// Next.js can load server modules in more than one bundle; keep one bus per process.
const g = globalThis as unknown as { __traitorsBus?: EventBus };
const existing = g.__traitorsBus;
// A bus from an older bundle (dev hot reload) may lack the ephemeral methods.
export const bus: EventBus = existing && 'publishEphemeral' in existing ? existing : (g.__traitorsBus = new InMemoryBus());
