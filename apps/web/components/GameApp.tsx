'use client';

import { useEffect, useState } from 'react';
import { stepLabel } from '@traitors/engine';
import { api, buzz, formatRemaining, useGame, useNow } from '@/lib/client';
import { ChannelTabs, ChatPane } from './Chat';
import { HostPanel } from './HostPanel';
import { JoinForm } from './JoinForm';
import { BuzzOverlay, CoverScreen, Diary, SecretMissionCard, useTripleTap } from './InPerson';
import { Lobby } from './Lobby';
import { Notes, Players } from './Players';
import { DeviceSettings, useServiceWorker } from './DeviceSettings';
import { sfx, soundPref } from '@/lib/sound';
import { RulesText } from './Rules';
import { StepCard } from './StepCard';
import { Card, Title, Toaster } from './ui';

type Tab = 'game' | 'chat' | 'players' | 'notes' | 'rules' | 'diary';

export function GameApp({ code }: { code: string }) {
  const g = useGame(code);
  const onEvent = g.onEvent;
  const { state: s, status } = g;
  const [tab, setTab] = useState<Tab>('game');
  const [channel, setChannel] = useState('public');
  const [hostOpen, setHostOpen] = useState(false);
  const [flash, setFlash] = useState(0);
  const [cover, setCover] = useState(false);
  const coverTap = useTripleTap(() => setCover(true));
  const now = useNow(g.serverOffset);
  useServiceWorker();

  // Synchronised buzz and big moments: every phone reacts identically (section 12).
  useEffect(
    () =>
      onEvent((e) => {
        // Sounds only for public moments: every phone in the room plays the same cue.
        if (soundPref.get()) sfx.forEvent(e.type, e.payload);
        if (e.type === 'SYNC_BUZZ' || e.type === 'STEP_OPENED' || e.type === 'PLAYER_BANISHED' || e.type === 'MORNING_ANNOUNCEMENT') {
          buzz(e.type === 'SYNC_BUZZ' ? [200, 80, 200] : [80]);
          setFlash((x) => x + 1);
        }
        if (e.type === 'STEP_OPENED') setTab((t) => (t === 'diary' ? t : 'game'));
      }),
    [onEvent],
  );

  if (status === 'loading') return <Center>Loading…</Center>;
  if (status === 'notfound') return <Center>No game with code {code}.</Center>;
  if (status === 'signedout') return <JoinForm code={code} onDone={() => void g.refetch()} />;
  if (status === 'error' || !s) return <Center>Can’t reach the server. Retrying…</Center>;

  if (!s.me || s.me.publicStatus === 'removed') {
    return (
      <Center>
        <p>You are not in this game.</p>
        <button className="btn btn-ghost mt-3" onClick={async () => { await api(`/api/games/${code}/logout`, {}); location.reload(); }}>
          Use a different name
        </button>
      </Center>
    );
  }

  const lobby = s.game.status === 'lobby';
  const step = s.game.steps[s.game.stepIndex];
  const remaining = s.game.closesAt && now ? new Date(s.game.closesAt).getTime() - now : null;
  const unreadTotal = s.channels.filter((c) => c.id !== 'traitors').reduce((a, c) => a + (g.unread[c.id] ?? 0), 0);
  const activeMissions = (s.secretMissions ?? []).filter((m) => m.status === 'active');
  const chatChannels = s.channels.filter((c) => c.id !== 'traitors' || s.game.status === 'finished');

  const tabs: Array<{ id: Tab; label: string; icon: string; badge?: number }> = [
    { id: 'game', label: lobby ? 'Lobby' : 'Game', icon: '🏰' },
    { id: 'chat', label: 'Chat', icon: '💬', badge: unreadTotal },
    ...(lobby ? [] : [{ id: 'players' as Tab, label: 'Players', icon: '👥' }]),
    ...(lobby ? [] : [{ id: 'notes' as Tab, label: 'Notes', icon: '📝' }]),
    { id: 'rules', label: 'Rules', icon: '📜' },
    // Same tab, name and icon on every phone, and never a badge, so a glance reveals nothing (section 12.3).
    ...(!lobby && s.game.status !== 'finished' ? [{ id: 'diary' as Tab, label: 'Diary', icon: '📔' }] : []),
  ];

  return (
    <div className="mx-auto flex min-h-dvh max-w-lg flex-col">
      <Toaster />
      <header key={flash} className={`sticky top-0 z-30 border-b border-edge bg-ink/95 px-4 py-2 backdrop-blur ${flash ? 'flash' : ''}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <button type="button" onClick={coverTap} className="font-display block max-w-full truncate text-left text-lg text-gold">
              {s.game.name}
            </button>
            <p className="truncate text-xs text-muted">
              {lobby
                ? `Lobby · ${s.game.code}`
                : `${s.game.oneDay ? `Round ${s.game.round ?? 1}` : `Day ${s.game.day}`} · ${step ? stepLabel(step) : ''}${s.game.paused ? ' · PAUSED' : ''}`}
            </p>
          </div>
          <div className="flex items-center gap-3 text-right">
            {!lobby && s.game.status !== 'finished' ? (
              <div className="text-xs">
                {remaining !== null ? <p className="font-mono text-base text-parchment">
                    {s.game.speed > 1 && !s.game.paused ? <span className="mr-1 rounded bg-gold/20 px-1 text-xs text-gold">⏩{s.game.speed}×</span> : null}
                    {s.game.paused ? '⏸' : formatRemaining(remaining)}
                  </p> : null}
                <p className="text-muted">
                  {s.game.aliveCount} alive
                </p>
              </div>
            ) : null}
            {s.me.isHost ? (
              <button className="btn btn-ghost px-3" onClick={() => setHostOpen(true)} aria-label="Host controls">
                👑
              </button>
            ) : null}
          </div>
        </div>
        {s.game.rehearsal ? <p className="mt-1 rounded bg-amber-700/40 px-2 text-center text-xs tracking-widest">FAST TIMERS</p> : null}
        {!g.connected ? <p className="mt-1 text-center text-[11px] text-muted">Reconnecting…</p> : null}
      </header>

      <main className="flex-1 px-4 pb-28 pt-4">
        {tab === 'game' && s.game.pauseReason === 'outage' ? (
          <Card className="mb-3 border-gold/60">
            <Title sub={s.me.isHost ? 'The server was down past a deadline, so the game paused itself. Nothing was lost. Press 👑 → Resume when everyone is back; the missed step gets a fresh minute.' : 'The server was down past a deadline, so the game paused itself. Nothing was lost. The host will resume it.'}>
              ⏸ Paused after a restart
            </Title>
          </Card>
        ) : null}
        {tab === 'game' && !lobby ? activeMissions.map((m) => <SecretMissionCard key={m.id} m={m} />) : null}
        {tab === 'game' ? lobby ? <Lobby s={s} g={g} /> : <StepCard s={s} g={g} openChannel={(id) => { setChannel(id); setTab('chat'); }} openDiary={() => setTab('diary')} /> : null}
        {tab === 'chat' ? (
          <div className="flex flex-col gap-2">
            <ChannelTabs channels={chatChannels} active={chatChannels.some((c) => c.id === channel) ? channel : 'public'} onPick={setChannel} unread={g.unread} />
            <ChatPane s={s} g={g} channel={chatChannels.some((c) => c.id === channel) ? channel : 'public'} />
          </div>
        ) : null}
        {tab === 'players' ? <Players s={s} /> : null}
        {tab === 'notes' ? <Notes s={s} /> : null}
        {tab === 'rules' ? (
          <div className="flex flex-col gap-3">
            <Card>
              <Title>Rules</Title>
              <RulesText s={s} />
            </Card>
            <DeviceSettings code={s.game.code} />
          </div>
        ) : null}
        {tab === 'diary' ? <Diary s={s} g={g} /> : null}
      </main>

      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-edge bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-lg">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`relative flex min-h-[56px] flex-1 flex-col items-center justify-center text-xs ${tab === t.id ? 'text-gold' : 'text-muted'}`}
              aria-current={tab === t.id}
            >
              <span className="text-lg" aria-hidden>
                {t.icon}
              </span>
              {t.label}
              {t.badge ? <span className="absolute right-[22%] top-1.5 h-2.5 w-2.5 rounded-full bg-blood" aria-label="unread" /> : null}
            </button>
          ))}
        </div>
      </nav>
      <BuzzOverlay s={s} offset={g.serverOffset} />
      {cover ? <CoverScreen onExit={() => setCover(false)} /> : null}
      {s.host ? <HostPanel s={s} g={g} open={hostOpen} onClose={() => setHostOpen(false)} /> : null}
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <main className="flex min-h-dvh flex-col items-center justify-center p-6 text-center text-muted">{children}</main>;
}
