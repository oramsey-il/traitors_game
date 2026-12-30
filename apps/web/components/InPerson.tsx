'use client';

import { useEffect, useRef, useState } from 'react';
import type { ViewerState } from '@traitors/shared';
import { type GameHook, buzz, useLocal, useNow } from '@/lib/client';
import { Lair } from './Lair';
import { Card, PlayerPicker, Title } from './ui';

type Mission = NonNullable<ViewerState['secretMissions']>[number];

/**
 * A secret mission card. Tap to show the text, tap again to hide it, so a glance over a shoulder
 * reveals nothing; it also hides itself after 20 seconds in case the phone is put down. The game
 * checks the mission by itself.
 */
export function SecretMissionCard({ m }: { m: Mission }) {
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), []);
  const toggle = () => {
    if (timer.current) clearTimeout(timer.current);
    if (shown) return setShown(false);
    setShown(true);
    timer.current = setTimeout(() => setShown(false), 20_000);
  };
  const when = m.checkAt === 'MINIGAME' ? 'when this mission ends' : 'at the next round table';
  const sub =
    m.status === 'active'
      ? `Tap to read. The game checks it ${when}. Succeed and you earn a secret clue.`
      : m.status === 'succeeded'
        ? 'Done! Tap to read what you earned.'
        : 'Not this time. No clue.';
  return (
    <Card className={m.status === 'active' ? 'border-gold/50' : ''}>
      <Title sub={sub}>{m.status === 'succeeded' ? 'Secret mission complete' : m.status === 'failed' ? 'Secret mission failed' : 'Secret mission'}</Title>
      <button
        type="button"
        aria-label={shown ? 'Hide your secret mission' : 'Show your secret mission'}
        aria-pressed={shown}
        className="flex min-h-[96px] w-full select-none flex-col items-center justify-center gap-3 rounded-xl bg-black/40 p-4 text-center"
        onClick={toggle}
      >
        {shown ? (
          <>
            <span className={`font-display text-xl leading-snug ${m.status === 'failed' ? 'text-muted line-through' : ''}`}>{m.text}</span>
            {m.reward ? <span className="font-display text-lg leading-snug text-gold">{m.reward}</span> : null}
            <span className="text-xs text-muted">Tap to hide</span>
          </>
        ) : (
          <span className="text-muted">🤫 Tap to read</span>
        )}
      </button>
    </Card>
  );
}

/** Your shield, inside the Diary so the Game tab looks the same on every phone. */
function ShieldNote() {
  return (
    <Card className="border-faithful/60">
      <Title sub="Only you know. If the traitors choose you tonight, you survive. It ends when the night is over.">🛡️ You hold a shield</Title>
    </Card>
  );
}

/** Full-screen buzz card, identical on every phone (section 12.1). */
export function BuzzOverlay({ s, offset }: { s: ViewerState; offset: number }) {
  const b = s.game.buzz;
  const [seen, setSeen] = useLocal<string | null>(`traitors:buzz:${s.game.code}`, null);
  const now = useNow(offset);
  const fresh = !!b && s.game.status !== 'finished' && now > 0 && b.id !== seen && now - new Date(b.at).getTime() < 120_000;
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
      {s.myShield ? <ShieldNote /> : null}
      {s.lair ? <Lair s={s} g={g} /> : <Hunches s={s} />}
      {missions.length ? (
        <Card className="border-traitor/40">
          <Title sub="Hold a card to read it again. Clues are true, but they never name a traitor outright.">Your secret missions</Title>
          <div className="flex flex-col gap-3">
            {missions.map((m) => (
              <SecretMissionCard key={m.id} m={m} />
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
