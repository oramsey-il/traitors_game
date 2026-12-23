'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessageView, ViewerState } from '@traitors/shared';

export async function api<T = { ok: true }>(path: string, body?: unknown, method?: string): Promise<{ ok: true; data: T } | { ok: false; error: string; status: number }> {
  try {
    const res = await fetch(path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) return { ok: false, error: data.error ?? `Request failed (${res.status})`, status: res.status };
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'Network error. Check your connection.', status: 0 };
  }
}

export interface LiveEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

type Status = 'loading' | 'signedout' | 'notfound' | 'ready' | 'error';

/**
 * useGame: loads the viewer-scoped snapshot, subscribes to SSE, refetches the
 * snapshot after each event (debounced), keeps chat in a local store, and falls
 * back to polling every 4s if the stream fails (section 13.3).
 */
export function useGame(code: string) {
  const [state, setState] = useState<ViewerState | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [connected, setConnected] = useState(false);
  const [chat, setChat] = useState<Record<string, ChatMessageView[]>>({});
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [serverOffset, setServerOffset] = useState(0);
  const [typing, setTyping] = useState<Record<string, Record<string, number>>>({});
  const listeners = useRef(new Set<(e: LiveEvent) => void>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSeq = useRef(0);

  const refetch = useCallback(async () => {
    const res = await fetch(`/api/games/${code}/state`, { cache: 'no-store' }).catch(() => null);
    if (!res) return setStatus((s) => (s === 'ready' ? s : 'error'));
    if (res.status === 401) return setStatus('signedout');
    if (res.status === 404) return setStatus('notfound');
    if (!res.ok) return setStatus((s) => (s === 'ready' ? s : 'error'));
    const data = (await res.json()) as ViewerState;
    setServerOffset(new Date(data.serverNow).getTime() - Date.now());
    lastSeq.current = Math.max(lastSeq.current, data.lastSeq);
    setState(data);
    setStatus('ready');
  }, [code]);

  const scheduleRefetch = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void refetch(), 120);
  }, [refetch]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch of an external system (the game server)
    void refetch();
  }, [refetch]);

  // Live stream
  useEffect(() => {
    if (status !== 'ready') return;
    const es = new EventSource(`/api/games/${code}/stream?since=${lastSeq.current}`);
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.addEventListener('resync', () => void refetch());
    es.addEventListener('typing', (msg) => {
      const t = JSON.parse((msg as MessageEvent).data) as { channel: string; playerId: string };
      const until = Date.now() + 4000;
      setTyping((all) => ({ ...all, [t.channel]: { ...(all[t.channel] ?? {}), [t.playerId]: until } }));
      setTimeout(() => setTyping((all) => {
        const ch = { ...(all[t.channel] ?? {}) };
        if ((ch[t.playerId] ?? 0) > Date.now()) return all;
        delete ch[t.playerId];
        return { ...all, [t.channel]: ch };
      }), 4100);
    });
    es.addEventListener('game', (msg) => {
      const e = JSON.parse((msg as MessageEvent).data) as LiveEvent;
      lastSeq.current = Math.max(lastSeq.current, e.seq);
      if (e.type === 'CHAT_MESSAGE') {
        const m = e.payload as unknown as ChatMessageView;
        setChat((c) => {
          const list = c[m.channel] ?? [];
          if (list.some((x) => x.id === m.id)) return c;
          return { ...c, [m.channel]: [...list, m] };
        });
        setUnread((u) => ({ ...u, [m.channel]: (u[m.channel] ?? 0) + 1 }));
        // A message ends that sender's typing indicator.
        if (m.senderId) setTyping((all) => {
          const ch = { ...(all[m.channel] ?? {}) };
          delete ch[m.senderId!];
          return { ...all, [m.channel]: ch };
        });
      } else if (e.type === 'CHAT_REACTION') {
        const r = e.payload as { channel: string; messageId: string; emoji: string; playerId: string; on: boolean };
        setChat((c) => {
          const list = c[r.channel];
          if (!list) return c;
          return {
            ...c,
            [r.channel]: list.map((m) => {
              if (m.id !== r.messageId) return m;
              const cur = (m.reactions ?? {})[r.emoji] ?? [];
              const ids = r.on ? (cur.includes(r.playerId) ? cur : [...cur, r.playerId]) : cur.filter((x) => x !== r.playerId);
              return { ...m, reactions: { ...(m.reactions ?? {}), [r.emoji]: ids } };
            }),
          };
        });
      } else {
        scheduleRefetch();
      }
      for (const fn of listeners.current) fn(e);
    });
    return () => es.close();
  }, [status, code, refetch, scheduleRefetch]);

  // Polling fallback when the stream is down
  useEffect(() => {
    if (status !== 'ready' || connected) return;
    const t = setInterval(() => void refetch(), 4000);
    return () => clearInterval(t);
  }, [status, connected, refetch]);

  const loadChannel = useCallback(
    async (channel: string) => {
      const res = await api<{ messages: ChatMessageView[] }>(`/api/games/${code}/chat/${encodeURIComponent(channel)}`);
      if (res.ok) {
        setChat((c) => {
          const live = (c[channel] ?? []).filter((m) => !res.data.messages.some((x) => x.id === m.id));
          return { ...c, [channel]: [...res.data.messages, ...live].sort((a, b) => a.seq - b.seq) };
        });
      }
    },
    [code],
  );

  const markRead = useCallback((channel: string) => setUnread((u) => (u[channel] ? { ...u, [channel]: 0 } : u)), []);

  const act = useCallback(
    async (body: unknown) => {
      const res = await api(`/api/games/${code}/action`, body);
      if (res.ok) scheduleRefetch();
      return res;
    },
    [code, scheduleRefetch],
  );

  const host = useCallback(
    async (body: unknown) => {
      const res = await api(`/api/games/${code}/host`, body);
      if (res.ok) scheduleRefetch();
      return res;
    },
    [code, scheduleRefetch],
  );

  const onEvent = useCallback((fn: (e: LiveEvent) => void) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  return { state, status, connected, chat, unread, typing, refetch, loadChannel, markRead, act, host, onEvent, serverOffset };
}

export type GameHook = ReturnType<typeof useGame>;

/** Server-corrected now (ms), refreshed every second; 0 until the first tick after mount. */
export function useNow(offset = 0) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);
  return now === 0 ? 0 : now + offset;
}

export function formatRemaining(ms: number): string {
  if (ms <= 0) return '0:00';
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

export function formatClock(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', weekday: 'short' });
}

export function buzz(pattern: number | number[] = [120, 60, 120]) {
  try {
    // Browsers refuse (and log an error) before the first tap on the page.
    const active = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;
    if (active === false) return;
    navigator.vibrate?.(pattern);
  } catch {
    // iOS has no Vibration API
  }
}

/** Per-game local storage (notes, suspicion meter). Never sent anywhere. */
export function useLocal<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage is only readable after hydration
      if (raw !== null) setV(JSON.parse(raw) as T);
    } catch {
      // ignore
    }
  }, [key]);
  const set = useCallback(
    (nv: T) => {
      setV(nv);
      try {
        localStorage.setItem(key, JSON.stringify(nv));
      } catch {
        // ignore
      }
    },
    [key],
  );
  return [v, set];
}
