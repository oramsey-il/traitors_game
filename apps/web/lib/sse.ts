import 'server-only';
import { bus, filterForViewer, visibleEventsSince } from '@traitors/server';
import { type StoredEvent, type Viewer, canSee } from '@traitors/shared';

export function sseResponse(req: Request, gameId: string, viewer: Viewer, afterSeq: number) {
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let sent = afterSeq;
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          close();
        }
      };
      const sendEvent = (e: StoredEvent) => {
        if (e.seq <= sent) return;
        sent = e.seq;
        send(`id: ${e.seq}\nevent: game\ndata: ${JSON.stringify({ seq: e.seq, type: e.type, payload: e.payload, createdAt: e.createdAt })}\n\n`);
      };
      // Subscribe first and buffer, then replay the backlog, so nothing falls in the gap.
      const buffer: StoredEvent[] = [];
      let live = false;
      const unsub = bus.subscribe(gameId, (e) => {
        const visible = filterForViewer([e], viewer);
        if (!visible.length) return;
        if (live) sendEvent(visible[0]!);
        else buffer.push(visible[0]!);
      });
      // Typing indicators: live only, never stored, filtered by the same audience rules.
      const unsubEph = bus.subscribeEphemeral(gameId, (sig) => {
        if (!live || viewer.kind !== 'player' || !canSee(sig.audience, viewer) || sig.payload.playerId === viewer.playerId) return;
        send(`event: typing\ndata: ${JSON.stringify(sig.payload)}\n\n`);
      });
      const heartbeat = setInterval(() => send(`: hb ${Date.now()}\n\n`), 20_000);
      const close = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsub();
        unsubEph();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      cleanup = close;
      req.signal.addEventListener('abort', close);
      send('retry: 3000\n\n');
      if (afterSeq > 0) {
        const backlog = await visibleEventsSince(gameId, viewer, afterSeq);
        if (backlog.length >= 2000) send(`event: resync\ndata: {}\n\n`);
        for (const e of backlog) sendEvent(e);
      }
      for (const e of buffer.sort((a, b) => a.seq - b.seq)) sendEvent(e);
      live = true;
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
  });
}
