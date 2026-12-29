'use client';

import { useEffect, useRef, useState } from 'react';
import { type ChannelView, type ChatMessageView, REACTION_EMOJIS, type ViewerState } from '@traitors/shared';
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
  const [selected, setSelected] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<ChatMessageView | null>(null);
  const lastTyping = useRef(0);
  const bottom = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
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
  const typers = Object.keys(g.typing[channel] ?? {})
    .filter((id) => id !== s.me?.id)
    .map((id) => byId(id)?.name)
    .filter(Boolean);
  const mention = /(^|\s)@([^@\s]*)$/.exec(body);
  const suggestions = mention
    ? s.players.filter((p) => p.id !== s.me?.id && p.publicStatus !== 'removed' && p.name.toLowerCase().startsWith(mention[2]!.toLowerCase())).slice(0, 5)
    : [];

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = body.trim();
    if (!text) return;
    setSending(true);
    const r = await api(`/api/games/${s.game.code}/chat/${encodeURIComponent(channel)}`, { body: text, replyTo: replyTo?.id ?? null });
    setSending(false);
    if (!r.ok) return toast(r.error);
    setBody('');
    setReplyTo(null);
  }

  function onType(v: string) {
    setBody(v);
    const now = Date.now();
    if (v && now - lastTyping.current > 3000) {
      lastTyping.current = now;
      void fetch(`/api/games/${s.game.code}/chat/${encodeURIComponent(channel)}/typing`, { method: 'POST' }).catch(() => undefined);
    }
  }

  async function react(m: ChatMessageView, emoji: string) {
    const mine = !!s.me && (m.reactions?.[emoji] ?? []).includes(s.me.id);
    setSelected(null);
    const r = await api(`/api/games/${s.game.code}/chat/${encodeURIComponent(channel)}/react`, { messageId: m.id, emoji, on: !mine });
    if (!r.ok) toast(r.error);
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
            const reactions = Object.entries(m.reactions ?? {}).filter(([, ids]) => ids.length);
            return (
              <li key={m.id} className={`flex gap-2 ${mine ? 'flex-row-reverse' : ''}`}>
                {p ? <Avatar p={p} size={28} /> : null}
                <div className={`flex min-w-0 max-w-[78%] flex-col ${mine ? 'items-end' : 'items-start'}`}>
                  <button
                    type="button"
                    onClick={() => setSelected(selected === m.id ? null : m.id)}
                    className={`max-w-full rounded-2xl px-3 py-1.5 text-left [overflow-wrap:anywhere] ${mine ? 'bg-gold/20' : mentioned ? 'bg-blood/30' : 'bg-panel'} ${selected === m.id ? 'ring-1 ring-gold' : ''}`}
                  >
                    {!mine ? (
                      <p className="text-xs font-semibold" style={{ color: p?.avatar.color }}>
                        {p?.name ?? 'Unknown'}
                      </p>
                    ) : null}
                    {m.replyTo ? (
                      <p className="mb-1 border-l-2 border-gold/50 pl-2 text-xs text-muted">
                        <b>{byId(m.replyTo.senderId)?.name ?? 'Someone'}</b>: {m.replyTo.body}
                      </p>
                    ) : null}
                    <p className="whitespace-pre-wrap break-words text-[15px]">{m.body}</p>
                    <p className="text-right text-[10px] text-muted">{new Date(m.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</p>
                  </button>
                  {reactions.length ? (
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {reactions.map(([emoji, ids]) => (
                        <button
                          key={emoji}
                          type="button"
                          disabled={!ch.canWrite}
                          onClick={() => react(m, emoji)}
                          title={ids.map((id) => byId(id)?.name).join(', ')}
                          className={`rounded-full px-1.5 text-xs ${s.me && ids.includes(s.me.id) ? 'bg-gold/30' : 'bg-black/40'}`}
                        >
                          {emoji} {ids.length}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {selected === m.id && ch.canWrite ? (
                    <div className="mt-1 flex items-center gap-1 rounded-full bg-black/60 px-2 py-1">
                      {REACTION_EMOJIS.map((e) => (
                        <button key={e} type="button" className="px-1 text-lg active:scale-125" onClick={() => react(m, e)} aria-label={`React ${e}`}>
                          {e}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="ml-1 rounded-full bg-white/10 px-2 text-xs"
                        onClick={() => {
                          setReplyTo(m);
                          setSelected(null);
                          input.current?.focus();
                        }}
                      >
                        Reply
                      </button>
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
        <div ref={bottom} />
      </div>
      <p className="h-4 text-xs italic text-muted">{typers.length ? `${typers.join(', ')} ${typers.length === 1 ? 'is' : 'are'} typing…` : ''}</p>
      {ch.canWrite ? (
        <div className="pt-1">
          {replyTo ? (
            <div className="mb-1 flex items-center justify-between rounded-lg bg-black/30 px-2 py-1 text-xs">
              <span className="truncate">
                ↩ Replying to <b>{byId(replyTo.senderId)?.name}</b>: {replyTo.body}
              </span>
              <button type="button" className="px-2 text-muted" onClick={() => setReplyTo(null)} aria-label="Cancel reply">
                ✕
              </button>
            </div>
          ) : null}
          {suggestions.length ? (
            <div className="mb-1 flex flex-wrap gap-1">
              {suggestions.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="flex items-center gap-1 rounded-full bg-black/40 px-2 py-1 text-xs"
                  onClick={() => {
                    setBody(body.replace(/@([^@\s]*)$/, `@${p.name} `));
                    input.current?.focus();
                  }}
                >
                  <Avatar p={p} size={16} /> {p.name}
                </button>
              ))}
            </div>
          ) : null}
          <form onSubmit={send} className="flex gap-2">
            <input ref={input} className="input flex-1" value={body} onChange={(e) => onType(e.target.value)} maxLength={500} placeholder={`Message ${ch.name}`} aria-label="Message" />
            <button className="btn btn-gold" disabled={sending || !body.trim()}>
              Send
            </button>
          </form>
        </div>
      ) : (
        <p className="pt-2 text-center text-sm text-muted">{ch.locked ? 'The round table is silent at night.' : 'You can read this channel but not write.'}</p>
      )}
    </div>
  );
}
