'use client';

import { useEffect, useRef, useState } from 'react';
import type { ChannelView, ViewerState } from '@traitors/shared';
import { type GameHook, api } from '@/lib/client';
import { Avatar, toast } from './ui';

export function ChannelTabs({
  channels,
  active,
  onPick,
  unread,
}: {
  channels: ChannelView[];
  active: string;
  onPick: (id: string) => void;
  unread: Record<string, number>;
}) {
  return (
    <div className="flex gap-2 overflow-x-auto pb-1">
      {channels.map((c) => (
        <button key={c.id} onClick={() => onPick(c.id)} className={`btn shrink-0 py-1.5 text-sm ${active === c.id ? 'btn-gold' : 'btn-ghost'}`}>
          {c.name}
          {c.id !== active && unread[c.id] ? <span className="ml-1.5 rounded-full bg-blood px-1.5 text-xs text-white">{unread[c.id]}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function ChatPane({ s, g, channel, compact = false }: { s: ViewerState; g: GameHook; channel: string; compact?: boolean }) {
  const ch = s.channels.find((c) => c.id === channel);
  const messages = g.chat[channel] ?? [];
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const loadChannel = g.loadChannel;
  const markRead = g.markRead;

  useEffect(() => {
    void loadChannel(channel);
  }, [channel, loadChannel]);
  useEffect(() => {
    markRead(channel);
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, channel, markRead]);

  if (!ch) return <p className="text-sm text-muted">This channel is not available.</p>;

  const byId = (id: string | null) => (id ? s.players.find((p) => p.id === id) : undefined);
  const myName = s.me?.name.toLowerCase();

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = body.trim();
    if (!text) return;
    setSending(true);
    const r = await api(`/api/games/${s.game.code}/chat/${encodeURIComponent(channel)}`, { body: text });
    setSending(false);
    if (!r.ok) return toast(r.error);
    setBody('');
  }

  return (
    <div className={`flex flex-col ${compact ? 'h-[50dvh]' : 'h-[calc(100dvh-13rem)]'}`}>
      <div className="flex-1 overflow-y-auto pr-1">
        <ul className="flex flex-col gap-2 py-2">
          {messages.map((m) => {
            if (!m.senderId)
              return (
                <li key={m.id} className="my-1 text-center text-sm italic text-gold/90">
                  {m.body}
                </li>
              );
            const p = byId(m.senderId);
            const mine = m.senderId === s.me?.id;
            const mentioned = !!myName && m.body.toLowerCase().includes(`@${myName}`);
            return (
              <li key={m.id} className={`flex gap-2 ${mine ? 'flex-row-reverse' : ''}`}>
                {p ? <Avatar p={p} size={28} /> : null}
                <div className={`max-w-[78%] rounded-2xl px-3 py-1.5 ${mine ? 'bg-gold/20' : mentioned ? 'bg-blood/30' : 'bg-panel'}`}>
                  {!mine ? <p className="text-xs font-semibold" style={{ color: p?.avatar.color }}>{p?.name ?? 'Unknown'}</p> : null}
                  <p className="whitespace-pre-wrap break-words text-[15px]">{m.body}</p>
                  <p className="text-right text-[10px] text-muted">{new Date(m.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</p>
                </div>
              </li>
            );
          })}
        </ul>
        <div ref={bottom} />
      </div>
      {ch.canWrite ? (
        <form onSubmit={send} className="flex gap-2 pt-2">
          <input className="input flex-1" value={body} onChange={(e) => setBody(e.target.value)} maxLength={500} placeholder={`Message ${ch.name}`} aria-label="Message" />
          <button className="btn btn-gold" disabled={sending || !body.trim()}>
            Send
          </button>
        </form>
      ) : (
        <p className="pt-2 text-center text-sm text-muted">{ch.locked ? 'The round table is silent at night.' : 'You can read this channel but not write.'}</p>
      )}
    </div>
  );
}
