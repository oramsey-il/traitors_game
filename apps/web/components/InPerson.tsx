'use client';

import { useEffect, useRef, useState } from 'react';
import type { ViewerState } from '@traitors/shared';
import { type GameHook, buzz, useLocal, useNow } from '@/lib/client';
import { Lair } from './Lair';
import { Card, PlayerPicker, Title, toast } from './ui';

type Mission = NonNullable<ViewerState['secretMissions']>[number];

/**
 * A secret mission card (section 12.2). Identical on every phone: the text
 * only shows while your finger is down, so a glance over a shoulder reveals
 * nothing, and the card never says whether it is real or a decoy.
 */
export function SecretMissionCard({ m, g }: { m: Mission; g: GameHook }) {
  const [held, setHeld] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hold = () => {
    setHeld(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setHeld(false), 6000);
  };
  const release = () => setHeld(false);
  return (
    <Card className="border-gold/50">
      <Title sub={m.done ? 'Done. Keep it to yourself.' : 'Hold to read. Tap Done when you have finished.'}>Secret mission</Title>
      <button
        type="button"
        aria-label="Hold to read your secret mission"
        className="flex min-h-[96px] w-full select-none items-center justify-center rounded-xl bg-black/40 p-4 text-center"
        onPointerDown={hold}
        onPointerUp={release}
        onPointerLeave={release}
        onContextMenu={(e) => e.preventDefault()}
      >
        {held ? <span className="font-display text-xl leading-snug">{m.text}</span> : <span className="text-muted">🤫 Hold here</span>}
      </button>
      {!m.done ? (
        <button
          className="btn btn-ghost mt-3 w-full"
          onClick={async () => {
            const r = await g.act({ type: 'CompleteSecretMission', batchId: m.batchId });
            if (!r.ok) toast(r.error);
          }}
        >
          Done
        </button>
      ) : null}
    </Card>
  );
}

/** Full-screen buzz card, identical on every phone (section 12.1). */
export function BuzzOverlay({ s, offset }: { s: ViewerState; offset: number }) {
  const b = s.game.buzz;
  const [seen, setSeen] = useLocal<string | null>(`traitors:buzz:${s.game.code}`, null);
  const now = useNow(offset);
  const fresh = !!b && now > 0 && b.id !== seen && now - new Date(b.at).getTime() < 120_000;
  useEffect(() => {
    if (fresh) buzz([200, 80, 200]);
  }, [fresh]);
  if (!b || !fresh) return null;
  return (
    <button
      type="button"
      onClick={() => setSeen(b.id)}
      className="flash fixed inset-0 z-[55] flex flex-col items-center justify-center gap-6 bg-ink/95 p-8 text-center"
      aria-label="Dismiss"
    >
      <span className="text-6xl" aria-hidden>
        🔔
      </span>
      <span className="font-display text-3xl leading-snug text-gold">{b.card ?? 'Look up.'}</span>
      <span className="text-sm text-muted">Tap to close</span>
    </button>
  );
}

/**
 * Cover mode (section 12.3): a plain notes screen. Triple-tap the game name to
 * open it, triple-tap "Notes" to come back.
 */
export function CoverScreen({ onExit }: { onExit: () => void }) {
  const [text, setText] = useLocal('traitors:cover-notes', 'Shopping\n- milk\n- bread\n- batteries\n');
  const taps = useTripleTap(onExit);
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-[#fbfaf7] text-[#222]">
      <div className="flex items-center justify-between border-b border-black/10 px-4 py-3">
        <button type="button" onClick={taps} className="text-xl font-semibold">
          Notes
        </button>
        <span className="text-sm text-black/40">Edited just now</span>
      </div>
      <textarea className="flex-1 resize-none bg-transparent p-4 text-[17px] leading-relaxed outline-none" value={text} onChange={(e) => setText(e.target.value)} aria-label="Notes" />
    </div>
  );
}

export function useTripleTap(fn: () => void) {
  const taps = useRef<number[]>([]);
  return () => {
    const now = Date.now();
    taps.current = [...taps.current.filter((t) => now - t < 800), now];
    if (taps.current.length >= 3) {
      taps.current = [];
      fn();
    }
  };
}

/**
 * The Diary tab: present on every phone with the same name, icon and styling.
 * Traitors find the lair inside; everyone else gets a private hunch picker at
 * night (so phone use at night looks the same) and a journal.
 */
export function Diary({ s, g }: { s: ViewerState; g: GameHook }) {
  const missions = [...(s.secretMissions ?? [])].reverse();
  return (
    <div className="flex flex-col gap-4">
      {s.lair ? <Lair s={s} g={g} /> : <Hunches s={s} />}
      {missions.length ? (
        <Card className="border-traitor/40">
          <Title sub="Hold a card to read it again.">Your secret missions</Title>
          <div className="flex flex-col gap-3">
            {missions.map((m) => (
              <SecretMissionCard key={m.batchId} m={m} g={g} />
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  );
}

function Hunches({ s }: { s: ViewerState }) {
  const night = s.step?.kind === 'NIGHT';
  const key = `traitors:hunch:${s.game.code}:${s.game.stepIndex}`;
  const [pick, setPick] = useLocal<string | null>(key, null);
  const [journal, setJournal] = useLocal(`traitors:journal:${s.game.code}`, '');
  const others = s.players.filter((p) => p.publicStatus === 'alive' && p.id !== s.me?.id);
  return (
    <>
      <Card className="border-traitor/40">
        <Title sub="Only you can see this page.">Diary</Title>
        <p className="text-sm text-muted">Keep track of who you suspect. Nothing here is shared or sent anywhere.</p>
      </Card>
      {night ? (
        <Card className="border-traitor/40">
          <Title sub="Who do you suspect most tonight? Tap again to clear.">Tonight’s hunch</Title>
          <div className="mt-3">
            <PlayerPicker players={others} selected={pick} onPick={(id) => setPick(pick === id ? null : id)} />
          </div>
          <p className="mt-2 rounded-lg bg-black/30 p-2 text-center text-sm text-muted">
            {pick ? `Your hunch: ${s.players.find((p) => p.id === pick)?.name}.` : 'No hunch yet.'}
          </p>
        </Card>
      ) : (
        <p className="text-center text-sm text-muted">At night, note your hunch here while the traitors plot.</p>
      )}
      <Card>
        <textarea className="input min-h-[40dvh] w-full" value={journal} onChange={(e) => setJournal(e.target.value)} placeholder="Thoughts, alliances, slips…" aria-label="Diary" />
      </Card>
    </>
  );
}
