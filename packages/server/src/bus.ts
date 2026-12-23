import type { StoredEvent } from '@traitors/shared';

/**
 * Event bus between the command service and SSE streams. In-memory because
 * the app runs as a single replica; swap for Postgres LISTEN/NOTIFY behind
 * this interface if it ever runs more than one (section 5.1).
 */
export interface EventBus {
  publish(gameId: string, events: StoredEvent[]): void;
  subscribe(gameId: string, fn: (e: StoredEvent) => void): () => void;
}

class InMemoryBus implements EventBus {
  private subs = new Map<string, Set<(e: StoredEvent) => void>>();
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
export const bus: EventBus = (g.__traitorsBus ??= new InMemoryBus());
