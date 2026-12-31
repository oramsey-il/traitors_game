'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { stepLabel } from '@traitors/engine';
import type { EndgameView, MiniGameStepView, MorningView, PublicPlayer, RoundtableView, ViewerState } from '@traitors/shared';
import { formatRemaining, useNow } from '@/lib/client';
import { MISSION_QUICK, prizeLine, roundtableSpeech } from '@/lib/narrative';
import { sfx } from '@/lib/sound';
import { musicPref, score, type Mood } from '@/lib/score';
import { finaleProgress } from '@/lib/finale';
import { Flame } from './Flame';

/**
 * Table screen (section 12.6): a TV or laptop in the room, the centre of the game.
 * It is a public-only viewer, so it shows exactly what everyone may see, and narrates
 * it: what is happening, what to do on your phone, and what comes next. Reveals are
 * staged in step with the engine (the banished player's role, the morning arrivals).
 */
export function TableScreen({ code, token, onDenied }: { code: string; token: string; onDenied?: () => void }) {
  const [s, setS] = useState<ViewerState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [soundOn, setSoundOn] = useState(false);
  const [musicVol, setMusicVol] = useState(() => musicPref.get());
  // When the murder shortlist is set, the table announces it for a while, whatever else is on screen.
  const [shortlistAt, setShortlistAt] = useState<number | null>(null);
  // The knock at the door before dinner: announced in full, before anything else.
  const [knockAt, setKnockAt] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSeq = useRef(0);
  const q = `t=${encodeURIComponent(token)}`;

  const refetch = useCallback(async () => {
    const res = await fetch(`/api/games/${code}/table?${q}`, { cache: 'no-store' }).catch(() => null);
    if (!res) return;
    if (res.status === 401 && onDenied) return onDenied();
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return setError(body.error ?? 'Could not load the game.');
    }
    const data = (await res.json()) as ViewerState;
    setOffset(new Date(data.serverNow).getTime() - Date.now());
    lastSeq.current = Math.max(lastSeq.current, data.lastSeq);
    setS(data);
  }, [code, q, onDenied]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch of an external system (the game server)
    void refetch();
  }, [refetch]);

  const ready = !!s;
  useEffect(() => {
    if (!ready) return;
    const es = new EventSource(`/api/games/${code}/table/stream?${q}&since=${lastSeq.current}`);
    es.addEventListener('game', (msg) => {
      const e = JSON.parse((msg as MessageEvent).data) as { seq: number; type: string; payload?: Record<string, unknown> };
      lastSeq.current = Math.max(lastSeq.current, e.seq);
      if (e.type === 'SHORTLIST_SET') setShortlistAt(Date.now());
      if (e.type === 'GUESTS_RETURNED') setKnockAt(Date.now());
      if (soundOn) {
        sfx.forEvent(e.type, e.payload ?? {});
        score.forEvent(e.type);
      }
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void refetch(), 150);
    });
    const poll = setInterval(() => void refetch(), 15_000);
    return () => {
      es.close();
      clearInterval(poll);
    };
  }, [ready, code, q, refetch, soundOn]);

  const now = useNow(offset);

  // The background score follows the scene; a countdown running down raises the tension.
  const mood = moodOf(s, now);
  const tension = s ? Math.round(tensionOf(s, now) * 20) / 20 : 0;
  const flipped = s?.outcome ? (finaleProgress(s, now)?.shown ?? 0) : 0;
  useEffect(() => {
    if (!soundOn || musicVol === 0) return score.stop();
    score.start(musicVol);
    score.setVolume(musicVol);
    score.setMood(mood);
  }, [soundOn, musicVol, mood]);
  useEffect(() => score.setTension(tension), [tension]);
  useEffect(() => {
    if (soundOn && flipped > 0) score.hit('flip');
  }, [soundOn, flipped]);
  useEffect(() => () => score.stop(), []);

  if (error) return <Centered>{error}</Centered>;
  if (!s) return <Centered>Lighting the candles…</Centered>;

  const scene = sceneOf(s);
  const tone = toneOf(s);
  return (
    <main className={`tv ${tone}`}>
      {tone === 'tv-night' ? <Stars /> : null}
      <Header
        s={s}
        now={now}
        soundOn={soundOn}
        toggleSound={() => setSoundOn((x) => !x)}
        musicVol={musicVol}
        setMusic={(v) => {
          setMusicVol(v);
          musicPref.set(v);
        }}
      />
      <section className="relative z-10 min-h-0">
        <Fit>
          <div key={scene} className="tv-in flex w-full flex-col items-center">
            <Stage s={s} now={now} />
          </div>
        </Fit>
      </section>
      <Footer s={s} />
      {s.game.paused ? (
        <div className="absolute inset-0 z-40 grid place-items-center bg-black/80">
          <div className="text-center">
            <p className={EYEBROW}>Paused</p>
            <p className="font-display mt-4 text-[clamp(2.5rem,5vw,6rem)]">{s.game.pauseReason === 'outage' ? 'One moment…' : 'The host has paused the game'}</p>
          </div>
        </div>
      ) : null}
      {(() => {
        // The knock comes first; a shortlist settled at the same moment waits until it's over.
        const t = now ? now - offset : 0;
        const knocking = !!knockAt && !!t && t - knockAt < KNOCK_MS && !!s.game.returned;
        if (knocking) return <KnockAnnouncement s={s} />;
        const from = shortlistAt && knockAt && knockAt + KNOCK_MS > shortlistAt ? knockAt + KNOCK_MS : shortlistAt;
        return from && t && t >= from && t - from < SHORTLIST_MS && s.shortlist?.names ? <ShortlistAnnouncement s={s} /> : null;
      })()}
      {s.game.buzz && now && now - new Date(s.game.buzz.at).getTime() < BUZZ_MS ? (
        <div className="flash absolute inset-0 z-50 flex items-center justify-center bg-ink p-[6vw] text-center">
          <p className="font-display text-[clamp(3rem,6vw,8rem)] leading-tight text-gold">{s.game.buzz.card ?? 'Look up.'}</p>
        </div>
      ) : null}
    </main>
  );
}

/**
 * The stage fills the space between the header and the footer of a 16:9 screen. If a scene is ever
 * taller than that space, it is scaled down to fit rather than spilling into the footer.
 * `data-fit` records the scale (1 = no shrinking) for the screenshot checks.
 */
function Fit({ children }: { children: React.ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(1);
  useLayoutEffect(() => {
    const o = outer.current;
    const i = inner.current;
    if (!o || !i) return;
    // The observer also fires once straight away, which takes the first measurement.
    const ro = new ResizeObserver(() => {
      const avail = o.clientHeight;
      const need = i.offsetHeight; // unaffected by the scale transform
      setK(need > avail && need > 0 ? Math.max(0.55, (avail / need) * 0.98) : 1);
    });
    ro.observe(o);
    ro.observe(i);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={outer} className="absolute inset-0 flex items-center justify-center overflow-hidden px-[5vw] py-[1vh]">
      <div ref={inner} data-fit={k.toFixed(2)} className="flex w-full max-w-[110rem] flex-col items-center" style={{ transform: k < 1 ? `scale(${k})` : undefined, transformOrigin: 'center' }}>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Typography and small parts
// ---------------------------------------------------------------------------

/** How long the knock at the door holds the table screen (the first 6 seconds under the buzz card). */
const KNOCK_MS = 32_000;

/** Full screen: the eliminated players who have come back before dinner. */
function KnockAnnouncement({ s }: { s: ViewerState }) {
  const byId = byIdOf(s);
  const people = (s.game.returned?.playerIds ?? []).map((id) => byId(id)).filter((p): p is PublicPlayer => !!p);
  const base = 6.5; // after the buzz card
  return (
    <div className="tv-candle-dark absolute inset-0 z-40 flex flex-col items-center justify-center px-[6vw] text-center">
      <p className={`${EYEBROW} tv-in`} style={{ animationDelay: `${base}s` }}>
        Before dinner
      </p>
      <h1 className={`${HEADLINE} tv-in mt-[1.6vh]`} style={{ animationDelay: `${base + 0.4}s` }}>
        A knock at the door
      </h1>
      <p className={`${NARRATION} tv-in mt-[1.8vh] max-w-[70vw]`} style={{ animationDelay: `${base + 1.4}s` }}>
        The castle is not finished with {people.length === 1 ? 'one of you' : 'everyone'} you left behind.
      </p>
      <div className="mt-[4.5vh] flex justify-center gap-[5vw]">
        {people.map((p, i) => (
          <div key={p.id} className="tv-pop flex flex-col items-center gap-[1.4vh]" style={{ animationDelay: `${base + 3.5 + i * 2.5}s` }}>
            <Face p={p} size="clamp(6rem,11vw,13rem)" ring="gold" />
            <span className="font-display text-[clamp(1.6rem,2.8vw,3.6rem)]">{p.name}</span>
          </div>
        ))}
      </div>
      <p className={`${NARRATION} tv-in mt-[4vh] max-w-[72vw]`} style={{ animationDelay: `${base + 4.5 + people.length * 2.5}s` }}>
        {people.length === 1 ? `${people[0]!.name} returns` : 'They return'} to the game, alive. Their roles have been dealt again, in secret. Faithful… or not.
      </p>
    </div>
  );
}

/** How long the murder shortlist announcement holds the table screen. */
const SHORTLIST_MS = 16_000;

/** Full screen: the three players up for murder tonight. */
function ShortlistAnnouncement({ s }: { s: ViewerState }) {
  const byId = byIdOf(s);
  const sl = s.shortlist!;
  const names = (sl.names ?? []).map((id) => byId(id)).filter((p): p is PublicPlayer => !!p);
  return (
    <div className="tv-blood absolute inset-0 z-40 flex flex-col items-center justify-center px-[6vw] text-center">
      <p className={`${EYEBROW} tv-in`}>The murder shortlist</p>
      <h1 className={`${HEADLINE} tv-in mt-[1.6vh]`} style={{ animationDelay: '0.4s' }}>
        Up for murder
      </h1>
      <p className={`${NARRATION} tv-in mt-[1.8vh] max-w-[70vw]`} style={{ animationDelay: '1s' }}>
        {sl.method === 'fallback' ? `The ${sl.teamName} couldn’t agree, so their most-picked names stand.` : `The ${sl.teamName} have chosen.`}{' '}
        {s.step?.kind === 'NIGHT' ? 'Tonight' : 'After tonight’s round table'}, the traitors must murder one of these {names.length === 3 ? 'three' : names.length}. No shield will save them.
      </p>
      <div className="mt-[4.5vh] flex justify-center gap-[4vw]">
        {names.map((p, i) => (
          <div key={p.id} className="tv-pop flex flex-col items-center gap-[1.4vh]" style={{ animationDelay: `${2 + i * 1.1}s` }}>
            <Face p={p} size="clamp(6rem,11vw,13rem)" ring="blood" />
            <span className="font-display text-[clamp(1.6rem,2.8vw,3.6rem)]">{p.name}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** How long a buzz card covers the table screen. Phones keep their own, longer card. */
const BUZZ_MS = 6_000;

const EYEBROW = 'text-[clamp(0.85rem,1.25vw,1.5rem)] uppercase tracking-[0.45em] text-gold';
const HEADLINE = 'font-display text-center text-[clamp(2.6rem,5.4vw,6.8rem)] leading-[1.04]';
const NARRATION = 'font-display text-center italic text-[clamp(1.15rem,1.9vw,2.3rem)] leading-snug text-stone-200/90';
const BODY = 'text-[clamp(1rem,1.35vw,1.7rem)] leading-snug';

function Centered({ children }: { children: React.ReactNode }) {
  return <main className="tv grid place-items-center p-8 text-center font-display text-3xl text-muted">{children}</main>;
}

const GLOW = {
  gold: '0 0 0 0.16em #d4a64a, 0 0 1.2em rgb(212 166 74 / 0.6)',
  blood: '0 0 0 0.16em #d03a4f, 0 0 1.4em rgb(208 58 79 / 0.7)',
  faithful: '0 0 0 0.16em #5b8def, 0 0 1.4em rgb(91 141 239 / 0.6)',
} as const;

function Face({ p, size, dim = false, ring, className = '' }: { p: Pick<PublicPlayer, 'avatar' | 'name'>; size: string; dim?: boolean; ring?: keyof typeof GLOW; className?: string }) {
  return (
    <span
      aria-hidden
      className={`tv-face ${className}`}
      style={{ '--s': size, background: p.avatar.color, opacity: dim ? 0.32 : 1, filter: dim ? 'grayscale(1)' : undefined, boxShadow: ring ? GLOW[ring] : undefined } as React.CSSProperties}
    >
      {p.avatar.emoji}
    </span>
  );
}

function Stars() {
  // A fixed sky: no randomness during render.
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      {Array.from({ length: 70 }, (_, i) => (
        <span key={i} className="tv-star" style={{ left: `${(i * 37.7) % 100}%`, top: `${(i * 19.3) % 62}%`, animationDelay: `${(i % 9) * 0.45}s` }} />
      ))}
    </div>
  );
}

/** Players light up as they become ready. */
function ReadyMeter({ s, ready, required, label }: { s: ViewerState; ready: string[]; required: string[]; label: string }) {
  const people = required.map((id) => s.players.find((p) => p.id === id)).filter(Boolean) as PublicPlayer[];
  return (
    <div className="mt-[3vh] flex flex-col items-center gap-3">
      <div className="flex max-w-[80vw] flex-wrap justify-center gap-[0.8vw]">
        {people.map((p) => (
          <Face key={p.id} p={p} size="clamp(2rem,3.2vw,4rem)" dim={!ready.includes(p.id)} ring={ready.includes(p.id) ? 'gold' : undefined} />
        ))}
      </div>
      <p className={`${BODY} text-muted`}>
        <b className="text-parchment">{ready.filter((id) => required.includes(id)).length}</b> of {required.length} {label}
      </p>
    </div>
  );
}

function Pips({ count, total, label }: { count: number; total: number; label: string }) {
  return (
    <div className="mt-[3vh] flex flex-col items-center gap-3">
      <div className="flex gap-2">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={`h-[0.9vw] min-h-2 w-[0.9vw] min-w-2 rounded-full transition-colors duration-500 ${i < count ? 'bg-gold shadow-[0_0_0.8vw_rgb(212_166_74/0.7)]' : 'bg-white/15'}`} />
        ))}
      </div>
      <p className={`${BODY} text-muted`}>
        <b className="text-parchment">{count}</b> of {total} {label}
      </p>
    </div>
  );
}

const byIdOf = (s: ViewerState) => (id: string | null | undefined) => (id ? s.players.find((p) => p.id === id) : undefined);

function GateMeter({ s, label }: { s: ViewerState; label: string }) {
  return s.gate ? <ReadyMeter s={s} ready={s.gate.readyIds} required={s.gate.requiredIds} label={label} /> : null;
}

// ---------------------------------------------------------------------------
// Scene selection: a new scene animates in
// ---------------------------------------------------------------------------

function sceneOf(s: ViewerState): string {
  if (s.game.status === 'lobby') return 'lobby';
  if (s.outcome) return 'finale';
  const st = s.step;
  if (!st) return `step-${s.game.stepIndex}`;
  const base = `${s.game.stepIndex}:${st.kind}`;
  switch (st.kind) {
    case 'ROUNDTABLE': {
      const r = st.rounds.at(-1)!;
      const p = st.phase === 'awaiting_reveal' || st.phase === 'revealing' ? 'reveal' : st.phase;
      return `${base}:${p}:${r.round}`;
    }
    case 'MINIGAME':
      return `${base}:${st.phase}:${st.status}`;
    case 'MORNING':
      return `${base}:${st.announced}`;
    case 'NIGHT':
      return `${base}:${st.ended}`;
    case 'ENDGAME_DECISION':
      return `${base}:${st.phase}`;
    default:
      return base;
  }
}

function toneOf(s: ViewerState): string {
  const st = s.step;
  if (s.outcome || s.game.status === 'lobby') return '';
  if (st?.kind === 'NIGHT') return 'tv-night';
  // Daytime: breakfast and missions are lighter. The round table and the endgame return to candlelight.
  if (st?.kind === 'MORNING' || st?.kind === 'MINIGAME') return 'tv-day';
  if (st?.kind === 'ROUNDTABLE' && (st.phase === 'farewell' || st.phase === 'done') && st.outcome?.banishedId) return 'tv-blood';
  if (st?.kind === 'ROUNDTABLE' || st?.kind === 'ENDGAME_DECISION') return 'tv-candle-dark';
  return '';
}

// ---------------------------------------------------------------------------
// Header and footer: where we are, the clock, what to do, what's next
// ---------------------------------------------------------------------------

function Header({
  s,
  now,
  soundOn,
  toggleSound,
  musicVol,
  setMusic,
}: {
  s: ViewerState;
  now: number;
  soundOn: boolean;
  toggleSound: () => void;
  musicVol: number;
  setMusic: (v: number) => void;
}) {
  const step = s.game.steps[s.game.stepIndex];
  const lobby = s.game.status === 'lobby';
  const clock = clockOf(s);
  const remaining = clock && now ? Math.max(0, new Date(clock.end).getTime() - now) : null;
  const total = clock?.start ? new Date(clock.end).getTime() - new Date(clock.start).getTime() : null;
  const frac = remaining !== null && total ? Math.max(0, Math.min(1, remaining / total)) : null;
  return (
    <header className="relative z-10 flex items-center justify-between gap-6 px-[3vw] pt-[2.4vh]">
      <div className="min-w-0">
        <p className="font-display truncate text-[clamp(1.2rem,2vw,2.6rem)] text-gold">{s.game.name}</p>
        <p className="text-[clamp(0.8rem,1.1vw,1.35rem)] uppercase tracking-[0.3em] text-muted">
          {lobby ? 'Gathering' : s.outcome ? 'The end' : `${s.game.oneDay ? `Round ${s.game.round ?? 1}` : `Day ${s.game.day}`} · ${step ? stepLabel(step) : ''}`}
          {s.game.paced && !lobby && !s.outcome ? ' · player-paced' : ''}
        </p>
      </div>
      <div className="flex items-center gap-[2vw]">
        {!lobby && !s.outcome ? (
          <div className="text-right">
            <p className="font-display text-[clamp(1.4rem,2.4vw,3rem)] leading-none">{s.game.aliveCount}</p>
            <p className="text-[clamp(0.7rem,0.9vw,1.1rem)] uppercase tracking-[0.3em] text-muted">still in</p>
          </div>
        ) : null}
        {remaining !== null && !s.game.paused && s.game.status === 'running' ? <ClockRing remaining={remaining} frac={frac} label={clock!.label} speed={s.game.speed} /> : null}
        <div className="flex items-center gap-2">
          {soundOn ? (
            <label className="flex items-center gap-1.5 text-xs text-muted opacity-50 transition-opacity hover:opacity-100" title="Music volume (0 = music off, sound effects stay on)">
              🎻
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={musicVol}
                onChange={(e) => setMusic(Number(e.target.value))}
                className="w-20 accent-[var(--color-gold)]"
                aria-label="Music volume"
              />
            </label>
          ) : null}
          <button className="rounded-full border border-white/15 px-3 py-1 text-xs text-muted hover:text-parchment" onClick={toggleSound}>
            {soundOn ? '🔊 Sound on' : '🔈 Sound off'}
          </button>
        </div>
      </div>
    </header>
  );
}

function ClockRing({ remaining, frac, label, speed }: { remaining: number; frac: number | null; label: string; speed: number }) {
  const r = 44;
  const c = 2 * Math.PI * r;
  const urgent = remaining < 30_000;
  return (
    <div className="flex items-center gap-3">
      <div className="relative h-[clamp(4rem,6.5vw,8rem)] w-[clamp(4rem,6.5vw,8rem)]">
        <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
          <circle cx="50" cy="50" r={r} fill="none" stroke="rgb(255 255 255 / 0.1)" strokeWidth="5" />
          {frac !== null ? (
            <circle
              cx="50"
              cy="50"
              r={r}
              fill="none"
              stroke={urgent ? '#d03a4f' : '#d4a64a'}
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray={c}
              strokeDashoffset={c * (1 - frac)}
              style={{ transition: 'stroke-dashoffset 1s linear' }}
            />
          ) : null}
        </svg>
        <span className={`absolute inset-0 grid place-items-center font-mono text-[clamp(0.9rem,1.5vw,1.9rem)] tabular-nums ${urgent ? 'text-traitor' : ''}`}>{formatRemaining(remaining)}</span>
      </div>
      <p className="max-w-[9rem] text-[clamp(0.7rem,0.9vw,1.1rem)] uppercase leading-tight tracking-[0.2em] text-muted">
        {label}
        {speed > 1 ? <span className="block text-gold">⏩ {speed}×</span> : null}
      </p>
    </div>
  );
}

/** Which countdown matters right now. */
/** Which piece of the score fits what the room is looking at. Public state only. */
function moodOf(s: ViewerState | null, now: number): Mood {
  if (!s) return 'silent';
  if (s.outcome) {
    const fp = finaleProgress(s, now);
    if (fp && !fp.done) return 'finale';
    return s.outcome.winner === 'faithful' ? 'resolve-faithful' : 'resolve-traitors';
  }
  if (s.game.status === 'lobby') return 'lobby';
  if (s.game.paused) return 'silent';
  const st = s.step;
  if (!st) return 'lobby';
  switch (st.kind) {
    case 'INTRO':
      return 'lobby';
    case 'RULES':
      return 'brief';
    case 'ROLE_REVEAL':
      return 'deal';
    case 'MINIGAME':
      return st.phase === 'live' && st.status !== 'done' ? 'mission' : 'brief';
    case 'ROUNDTABLE':
      return st.phase === 'voting' ? 'vote' : st.phase === 'briefing' || st.phase === 'debate' ? 'council' : 'verdict';
    case 'NIGHT':
      return st.dinner && !st.ended ? 'dinner' : 'night';
    case 'MORNING':
      return 'dawn';
    case 'ENDGAME_DECISION':
      return st.phase === 'revealing' ? 'flames' : st.phase === 'done' ? 'verdict' : 'endgame';
    default:
      return 'brief';
  }
}

/** 0 at the start of a countdown, 1 as it runs out. Without a known start, the last minute ramps up. */
function tensionOf(s: ViewerState, now: number): number {
  const clock = clockOf(s);
  if (!clock || !now || s.game.paused) return 0;
  const end = new Date(clock.end).getTime();
  const remaining = Math.max(0, end - now);
  if (clock.start) {
    const total = end - new Date(clock.start).getTime();
    if (total > 0) return Math.max(0, Math.min(1, 1 - remaining / total));
  }
  return Math.max(0, Math.min(1, 1 - remaining / 60_000));
}

function clockOf(s: ViewerState): { start: string | null; end: string; label: string } | null {
  const st = s.step;
  if (st?.kind === 'ROUNDTABLE') {
    if (st.phase === 'debate' && st.votingOpensAt) return { start: null, end: st.votingOpensAt, label: 'until voting opens' };
    if (st.phase === 'farewell' && st.revealRoleAt) return { start: null, end: st.revealRoleAt, label: 'last words' };
    if (st.phase !== 'voting') return null;
  }
  if (st?.kind === 'MORNING' && !st.announced) return null;
  if (st?.kind === 'ENDGAME_DECISION') {
    if (st.phase === 'intro' && st.votingOpensAt) return { start: null, end: st.votingOpensAt, label: 'until you decide' };
    if (st.phase !== 'voting') return null;
  }
  if (st?.kind === 'MINIGAME' && st.phase === 'captain' && st.captain?.endsAt) return { start: null, end: st.captain.endsAt, label: 'for the captain to pick' };
  if (st?.kind === 'MINIGAME' && (st.phase !== 'live' || st.status === 'done')) return null;
  if (st?.kind === 'NIGHT' && st.dinner && !st.ended) return null;
  if (!s.game.closesAt) return null;
  const label = st?.kind === 'NIGHT' ? 'until dawn' : st?.kind === 'ROUNDTABLE' ? 'to vote' : st?.kind === 'ENDGAME_DECISION' ? 'to decide' : 'left';
  return { start: s.game.openedAt, end: s.game.closesAt, label };
}

function Footer({ s }: { s: ViewerState }) {
  const lobby = s.game.status === 'lobby';
  const next = s.game.steps[s.game.stepIndex + 1];
  const aid = aidOf(s);
  const roster = s.players.filter((p) => p.publicStatus !== 'removed' && p.publicStatus !== 'pending');
  const showNext = !!next && !s.outcome && !lobby;
  // The voting ring and the endgame's flame cards already show everyone, so the strip would only crowd them.
  const voting =
    (s.step?.kind === 'ROUNDTABLE' && s.step.phase === 'voting') || (s.step?.kind === 'ENDGAME_DECISION' && (s.step.phase === 'revealing' || s.step.phase === 'done'));
  return (
    <footer className="relative z-10 px-[3vw] pb-[2.2vh]">
      {!lobby && !s.outcome && !voting ? (
        <div className="mb-[1.6vh] flex flex-wrap items-end justify-center gap-x-[1.4vw] gap-y-2">
          {roster.map((p) => {
            const out = p.publicStatus === 'banished' || p.publicStatus === 'murdered';
            return (
              <div key={p.id} className="flex w-[clamp(3.2rem,5vw,6.5rem)] flex-col items-center gap-1 text-center">
                <div className="relative">
                  <Face p={p} size="clamp(1.8rem,2.6vw,3.4rem)" dim={out} />
                  {out ? <span className="absolute -right-1 -top-1 text-[clamp(0.7rem,1vw,1.2rem)]">{p.publicStatus === 'murdered' ? '🗡️' : '⚖️'}</span> : null}
                </div>
                <span className={`w-full truncate text-[clamp(0.65rem,0.9vw,1.1rem)] ${out ? 'text-muted line-through decoration-white/30' : ''}`}>{p.name}</span>
                {out && p.revealedRole ? (
                  <span className={`text-[clamp(0.55rem,0.7vw,0.9rem)] font-bold uppercase tracking-wider ${p.revealedRole === 'traitor' ? 'text-traitor' : 'text-faithful'}`}>{p.revealedRole}</span>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
      {aid || showNext ? (
        <div className="tv-glass flex items-center justify-between gap-6 px-[1.6vw] py-[1.2vh]">
          <p className={`${BODY} min-w-0`}>
            {aid ? (
              <>
                <span className="mr-3 text-[0.75em] uppercase tracking-[0.3em] text-gold">📱 On your phone</span>
                {aid}
              </>
            ) : null}
          </p>
          {showNext ? (
            <p className="shrink-0 text-[clamp(0.75rem,1vw,1.25rem)] uppercase tracking-[0.25em] text-muted">
              Next: <span className="text-parchment">{stepLabel(next)}</span>
            </p>
          ) : null}
        </div>
      ) : null}
    </footer>
  );
}

/** One plain line: what everyone should be doing on their phone right now. */
function aidOf(s: ViewerState): string | null {
  if (s.game.status === 'lobby' || s.outcome) return null;
  const st = s.step;
  if (s.gate) {
    const next = s.game.steps[s.game.stepIndex + 1]?.kind;
    const what = st?.kind === 'NIGHT' ? 'for the next day' : st?.kind === 'MORNING' ? 'for the day' : next === 'ROUNDTABLE' ? 'for the round table' : next === 'NIGHT' ? 'for nightfall' : next === 'MINIGAME' ? 'for the mission' : 'to continue';
    // Mirrors the phone's button label (GateBar in Ready.tsx).
    return `When you’re ready, tap “I’m ready ${what}”. We move on when everyone has.`;
  }
  switch (st?.kind) {
    case 'INTRO':
      return 'Read the welcome and tap “I’m ready”.';
    case 'RULES':
      return 'Read the rules and tap “I understand”.';
    case 'ROLE_REVEAL':
      return 'Shield your screen and look at your role. Then tap “I’ve seen my role”.';
    case 'MINIGAME':
      if (st.phase === 'trial') return 'Phones down. The host explains the trial, then names the winner.';
      if (st.phase === 'captain') return 'The captain is picking their team on their phone. Everyone else waits to be drawn.';
      if (st.phase === 'briefing') return 'Read the briefing: your team, the rules and what’s at stake. Then tap “I’m ready”.';
      if (st.status === 'done') return 'Mission over. Check the result.';
      return st.module === 'challenge' ? 'Put your phones down. This one happens in the room.' : 'Play on your phone. Talk it through in your team chat.';
    case 'ROUNDTABLE':
      switch (st.phase) {
        case 'briefing':
          return 'Tap “Take my seat” when you’re at the table.';
        case 'debate':
          return st.discussion ? 'Discuss. When you’ve heard enough, tap “I’m ready to begin voting”.' : 'Discuss. Voting opens on your phones when the clock runs out.';
        case 'voting':
          return 'Choose who to banish and lock in your vote. Once it’s locked, it can’t change.';
        case 'awaiting_reveal':
        case 'revealing':
          return 'Eyes up. The votes are read out one by one.';
        case 'farewell': {
          const name = s.players.find((p) => p.id === st.outcome?.banishedId)?.name ?? 'The banished player';
          return `${name}: say your last words, then tap “Reveal who I am”.`;
        }
        default:
          return null;
      }
    case 'NIGHT':
      if (st.dinner && !st.ended) return 'Enjoy your dinner. The traitors may act at any moment. The host resumes the game when dinner is over.';
      return st.ended ? null : 'Open your Diary. Write down your hunches. Say nothing.';
    case 'MORNING':
      return st.announced ? 'Tap to open the morning letter.' : null;
    case 'ENDGAME_DECISION':
      if (st.phase === 'intro') return st.intro ? 'Listen to how the endgame works. Then tap “I’m ready to decide”.' : 'Listen to how the endgame works. The vote opens on your phones shortly.';
      if (st.phase === 'voting') return 'On your phone, choose “End the game” or “Banish again”, then lock it in.';
      if (st.phase === 'revealing') {
        const who = st.revealTurn ? s.players.find((p) => p.id === st.revealTurn!.playerId)?.name : null;
        return who ? `${who}: say your choice out loud, then tap “Reveal my choice”.` : 'Eyes up. Every choice is revealed by the one who made it.';
      }
      return null;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// The stage
// ---------------------------------------------------------------------------

function Stage({ s, now }: { s: ViewerState; now: number }) {
  if (s.game.status === 'lobby') return <Lobby s={s} />;
  if (s.outcome) return <Finale s={s} now={now} />;
  const st = s.step;
  switch (st?.kind) {
    case 'INTRO':
      return (
        <Scene eyebrow="Welcome" title={`Welcome to ${s.game.name}`}>
          <Lines
            lines={[
              'There are traitors among you. How many? Nobody will say.',
              'By night, they murder. By day, they sit beside you and lie.',
              'The Faithful have one weapon: the round table.',
            ]}
          />
          <Pips count={st.ackCount} total={st.total} label="ready" />
        </Scene>
      );
    case 'RULES':
      return (
        <Scene eyebrow="How it works" title="The rules of the castle">
          <div className="mt-[3vh] grid w-full grid-cols-5 gap-[1.2vw]">
            {[
              ['🎯', 'Missions', 'Win as a team. One winner secretly gets a shield against murder.'],
              ['🕯️', 'Round table', 'Discuss, vote, banish. The banished reveal who they were, until the endgame.'],
              ['🌙', 'Night', 'The traitors murder. They must all agree.'],
              ['✉️', 'Recruitment', 'Left alone, the last traitor must recruit: join, or die.'],
              ['⚖️', 'The endgame', 'Roles stay hidden. The game ends only when everyone chooses to end it, or two remain. Even one traitor left, and the traitors win.'],
            ].map(([icon, t, d], i) => (
              <div key={t} className="tv-glass tv-in flex flex-col items-center gap-2 p-[1.4vw] text-center" style={{ animationDelay: `${0.25 + i * 0.18}s` }}>
                <span className="text-[clamp(2rem,3.4vw,4.2rem)]">{icon}</span>
                <p className="font-display text-[clamp(1.1rem,1.7vw,2.2rem)] text-gold">{t}</p>
                <p className="text-[clamp(0.85rem,1.1vw,1.4rem)] leading-snug text-stone-300">{d}</p>
              </div>
            ))}
          </div>
          <Pips count={st.ackCount} total={st.total} label="understand" />
        </Scene>
      );
    case 'ROLE_REVEAL':
      return (
        <Scene eyebrow="The roles are dealt" title="Look at your phone">
          <div className="tv-candle my-[1.5vh] text-[clamp(4rem,7vw,8rem)] leading-none">✉️</div>
          <Lines lines={['Only your phone. Shield the screen and read it once.', 'Then look up, and smile as if nothing has changed.']} />
          <Pips count={st.ackCount} total={st.total} label="have seen their role" />
        </Scene>
      );
    case 'MINIGAME':
      return <Mission s={s} st={st} now={now} />;
    case 'ROUNDTABLE':
      return <Roundtable s={s} rt={st} />;
    case 'NIGHT':
      return <Night s={s} ended={st.ended} dinner={st.dinner} />;
    case 'MORNING':
      return <Morning s={s} m={st} now={now} />;
    case 'ENDGAME_DECISION':
      return <Endgame s={s} st={st} />;
    default:
      return <Scene eyebrow="" title={s.game.steps[s.game.stepIndex] ? stepLabel(s.game.steps[s.game.stepIndex]!) : ''} />;
  }
}

function Scene({ eyebrow, title, children }: { eyebrow: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex w-full flex-col items-center">
      {eyebrow ? <p className={EYEBROW}>{eyebrow}</p> : null}
      <h1 className={`${HEADLINE} mt-[1.6vh]`}>{title}</h1>
      {children}
    </div>
  );
}

/** Narration, one line after another. */
function Lines({ lines, delay = 0.5, step = 1.4 }: { lines: string[]; delay?: number; step?: number }) {
  return (
    <div className="mt-[2.4vh] flex max-w-[75vw] flex-col gap-[1.2vh]">
      {lines.map((l, i) => (
        <p key={i} className={`${NARRATION} tv-in`} style={{ animationDelay: `${delay + i * step}s` }}>
          {l}
        </p>
      ))}
    </div>
  );
}

function Lobby({ s }: { s: ViewerState }) {
  const origin = typeof window === 'undefined' ? '' : window.location.origin.replace(/^https?:\/\//, '');
  const joined = s.players.filter((p) => p.publicStatus !== 'removed');
  return (
    <div className="flex w-full flex-col items-center">
      <p className={EYEBROW}>Tonight, at the castle</p>
      <h1 className={`${HEADLINE} mt-[1.6vh]`}>{s.game.name}</h1>
      <p className={`${NARRATION} mt-[2vh]`}>Some of you are not who you say you are.</p>
      <div className="tv-glass mt-[4vh] flex items-center gap-[3vw] px-[3vw] py-[3vh]">
        <div className="text-left">
          <p className="text-[clamp(0.8rem,1.1vw,1.4rem)] uppercase tracking-[0.3em] text-muted">On your phone, open</p>
          <p className="font-display text-[clamp(1.4rem,2.6vw,3.2rem)]">{origin}</p>
        </div>
        <div className="text-left">
          <p className="text-[clamp(0.8rem,1.1vw,1.4rem)] uppercase tracking-[0.3em] text-muted">and enter the code</p>
          <p className="font-mono text-[clamp(3rem,7vw,8.5rem)] leading-none tracking-[0.25em] text-gold">{s.game.code}</p>
        </div>
      </div>
      <div className="mt-[4vh] flex max-w-[85vw] flex-wrap justify-center gap-[1.2vw]">
        {joined.map((p) => (
          <div key={p.id} className="tv-pop flex flex-col items-center gap-1">
            <Face p={p} size="clamp(2.6rem,4.2vw,5.4rem)" dim={p.publicStatus === 'pending'} />
            <span className="text-[clamp(0.75rem,1vw,1.3rem)]">{p.name}</span>
          </div>
        ))}
      </div>
      <p className={`${BODY} mt-[2vh] text-muted`}>{joined.length} at the table</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Missions
// ---------------------------------------------------------------------------

const PERCENT = new Set(['quiz_relay', 'atlas_relay', 'history_relay', 'timeline', 'year_guess']);

function Mission({ s, st, now }: { s: ViewerState; st: MiniGameStepView; now: number }) {
  const byId = byIdOf(s);
  const quick = MISSION_QUICK[st.module ?? ''] ?? [st.description ?? ''];
  if (st.phase === 'trial') {
    return (
      <Scene eyebrow={`Mission ${st.ordinal} · The trial`} title="The trial">
        <div className="tv-candle my-[2.4vh] text-[clamp(4rem,8vw,10rem)] leading-none">👑</div>
        <Lines
          lines={[
            'Before the mission, a challenge in the room.',
            'Whoever wins becomes captain. They alone will learn what the mission is, and they will choose who joins them.',
            'Everyone else will be drawn into teams at random.',
          ]}
          step={1.8}
        />
        <p className={`${BODY} tv-in mt-[3vh] text-muted`} style={{ animationDelay: '6s' }}>
          Phones down. The host will explain the challenge.
        </p>
      </Scene>
    );
  }
  if (st.phase === 'captain') {
    const cap = st.captain?.id ? byId(st.captain.id) : undefined;
    return (
      <Scene eyebrow={`Mission ${st.ordinal} · The captain`} title={cap ? `👑 ${cap.name} is captain` : 'The captain'}>
        {cap ? <Face p={cap} size="clamp(5rem,9vw,11rem)" ring="gold" className="tv-in mt-[2.4vh]" /> : null}
        <div className="tv-glass tv-in mt-[3vh] px-[3vw] py-[2vh]" style={{ animationDelay: '0.8s' }}>
          <p className="text-[clamp(0.8rem,1.1vw,1.4rem)] uppercase tracking-[0.3em] text-gold">Happening now</p>
          <p className="font-display mt-[0.8vh] text-[clamp(1.5rem,2.8vw,3.4rem)] leading-tight">
            {cap ? cap.name : 'The captain'} is choosing {Math.max(0, (st.captain?.teamSize ?? 1) - 1)} teammates on their phone
          </p>
        </div>
        <Lines
          lines={[
            'They won the trial. Only they know what the mission is.',
            'Everyone not picked will be drawn into the other teams at random.',
          ]}
          delay={1.6}
          step={1.6}
        />
      </Scene>
    );
  }
  if (st.phase === 'briefing') {
    return (
      <Scene eyebrow={`Mission ${st.ordinal}`} title={st.name ?? 'Mission'}>
        <div className="mt-[3vh] grid w-full grid-cols-3 gap-[1.4vw]">
          {quick.map((q, i) => (
            <div key={i} className="tv-glass tv-in flex items-start gap-[1vw] p-[1.4vw]" style={{ animationDelay: `${0.3 + i * 0.25}s` }}>
              <span className="font-display text-[clamp(1.8rem,3vw,3.8rem)] leading-none text-gold">{i + 1}</span>
              <p className={`${BODY} text-stone-200`}>{q}</p>
            </div>
          ))}
        </div>
        <p className={`${NARRATION} tv-in mt-[2.6vh] not-italic`} style={{ animationDelay: '1.2s' }}>
          <span className="mr-3">{st.prize === 'shortlist' ? '🎯' : st.prize === 'shield' ? '🛡️' : '🏆'}</span>
          {prizeLine(st.prize)}
        </p>
        <Teams s={s} st={st} />
        {st.briefing ? <ReadyMeter s={s} ready={st.briefing.readyIds} required={st.briefing.requiredIds} label="ready" /> : null}
      </Scene>
    );
  }
  if (st.module === 'challenge' && !st.result) {
    const v = st.view as { title: string; instructions: string; seconds: number; timerEndsAt: string | null; results: Array<{ teamId: string; won: boolean | null }> };
    const left = v.timerEndsAt && now ? new Date(v.timerEndsAt).getTime() - now : null;
    return (
      <Scene eyebrow={`Mission ${st.ordinal} · in the room`} title={v.title}>
        <p className={`${NARRATION} mt-[2vh] max-w-[70vw] not-italic`}>{v.instructions}</p>
        <p className="mt-[3vh] font-mono text-[clamp(5rem,13vw,15rem)] leading-none tabular-nums">{left === null ? formatRemaining(v.seconds * 1000) : left > 0 ? formatRemaining(left) : 'Time!'}</p>
        <div className="mt-[3vh] flex flex-wrap justify-center gap-[1.4vw]">
          {v.results.map((r) => (
            <span key={r.teamId} className="tv-glass px-[1.6vw] py-[1vh] font-display text-[clamp(1.2rem,2vw,2.6rem)]">
              {st.teams.find((t) => t.id === r.teamId)?.name}: {r.won === null ? '…' : r.won ? '🏆 won' : 'lost'}
            </span>
          ))}
        </div>
      </Scene>
    );
  }
  const summary = ((st.view as { summary?: Array<Record<string, unknown>> } | null)?.summary ?? []) as Array<Record<string, unknown> & { teamId: string }>;
  const result = st.result;
  const winner = result?.winnerTeamId ? st.teams.find((t) => t.id === result.winnerTeamId) : undefined;
  const unit = PERCENT.has(st.module ?? '') ? '%' : ' pts';
  return (
    <div className="flex w-full flex-col items-center">
      <p className={EYEBROW}>
        Mission {st.ordinal} · {st.name}
      </p>
      {result ? (
        <>
          <h1 className={`${HEADLINE} mt-[1.6vh]`}>{winner ? `${winner.name} win` : 'No team made it'}</h1>
          <p className={`${NARRATION} mt-[1.6vh]`}>
            {winner
              ? st.prize === 'shortlist'
                ? `The ${winner.name} now choose three players for the murder shortlist. After tonight’s round table, the traitors must murder one of them.`
                : st.prize === 'shield'
                  ? 'One of them now holds a shield. Only they know who.'
                  : 'Pride, and nothing more.'
              : st.prize === 'shortlist'
                ? 'Nobody reached the target, so there is no murder shortlist: tonight the traitors may choose anyone.'
                : 'Nobody reached the target. No shield is won this time.'}
            {result.tiebreak ? ` (Tied on points: ${result.tiebreak.by === 'time' ? 'they finished first' : 'settled at random'}.)` : ''}
          </p>
        </>
      ) : null}
      <div className={`mt-[3.2vh] grid w-full gap-[1.6vw] ${result ? '' : 'grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)]'}`}>
        {!result ? (
          <div className="tv-glass flex flex-col gap-[1.4vh] p-[1.6vw]">
            <p className="text-[clamp(0.75rem,1vw,1.25rem)] uppercase tracking-[0.3em] text-gold">The rules</p>
            {quick.map((q, i) => (
              <p key={i} className={`${BODY} text-stone-200`}>
                <span className="mr-2 font-display text-gold">{i + 1}.</span>
                {q}
              </p>
            ))}
            <p className={`${BODY} mt-auto border-t border-white/10 pt-[1.4vh] text-muted`}>
              {st.prize === 'shortlist' ? '🎯 ' : st.prize === 'shield' ? '🛡️ ' : ''}
              {prizeLine(st.prize)}
            </p>
          </div>
        ) : null}
        <div className="grid auto-rows-fr gap-[1.2vw]" style={{ gridTemplateColumns: `repeat(${Math.min(st.teams.length, result ? 4 : 2)}, minmax(0, 1fr))` }}>
          {st.teams.map((t) => {
            const sm = summary.find((x) => x.teamId === t.id);
            const res = result?.teams.find((x) => x.teamId === t.id);
            const pct = res && unit === '%' ? res.score : typeof sm?.percent === 'number' ? sm.percent : null;
            const won = result?.winnerTeamId === t.id;
            return (
              <div key={t.id} className={`tv-glass flex flex-col gap-[1vh] p-[1.4vw] ${won ? 'border-gold shadow-[0_0_3vw_rgb(212_166_74/0.35)]' : ''}`}>
                <div className="flex items-center justify-between gap-2">
                  <p className="font-display text-[clamp(1.3rem,2.2vw,2.8rem)] text-gold">
                    {won ? '🏆 ' : ''}
                    {t.name}
                  </p>
                  <p className="font-display text-[clamp(1.6rem,3vw,3.8rem)] tabular-nums">{res ? `${res.score}${unit}` : teamProgress(sm)}</p>
                </div>
                <div className="flex flex-wrap gap-[0.5vw]">
                  {t.memberIds.map((id) => {
                    const p = byId(id);
                    return p ? <Face key={id} p={p} size="clamp(1.8rem,2.8vw,3.6rem)" /> : null;
                  })}
                </div>
                {pct !== null ? (
                  <div className="mt-auto h-[0.9vh] min-h-1.5 rounded-full bg-white/10">
                    <div className={`h-full rounded-full ${won ? 'bg-gold' : 'bg-gold/60'} transition-all duration-700`} style={{ width: `${Math.max(2, Math.min(100, pct))}%` }} />
                  </div>
                ) : null}
                {res ? <p className="text-[clamp(0.75rem,1vw,1.2rem)] text-muted">{res.success ? 'Reached the target' : 'Missed the target'}</p> : null}
              </div>
            );
          })}
        </div>
      </div>
      <GateMeter s={s} label="ready to move on" />
    </div>
  );
}

function Teams({ s, st }: { s: ViewerState; st: MiniGameStepView }) {
  const byId = byIdOf(s);
  return (
    <div className="mt-[3vh] flex flex-wrap justify-center gap-[1.4vw]">
      {st.teams.map((t, i) => (
        <div key={t.id} className="tv-glass tv-in px-[1.6vw] py-[1.4vh]" style={{ animationDelay: `${1.5 + i * 0.2}s` }}>
          <p className="font-display text-center text-[clamp(1.2rem,2vw,2.6rem)] text-gold">
            {t.name}
            {st.captain?.id && t.memberIds.includes(st.captain.id) ? (
              <span className="ml-[0.6vw] align-middle font-sans text-[clamp(0.6rem,0.85vw,1.05rem)] uppercase tracking-[0.2em] text-muted">👑 hand-picked</span>
            ) : null}
          </p>
          <div className="mt-2 flex flex-wrap justify-center gap-[0.6vw]">
            {t.memberIds.map((id) => {
              const p = byId(id);
              return p ? (
                <div key={id} className="flex w-[clamp(3rem,4.6vw,6rem)] flex-col items-center gap-1">
                  <Face p={p} size="clamp(1.8rem,2.8vw,3.6rem)" ring={id === st.captain?.id ? 'gold' : undefined} />
                  <span className="w-full truncate text-center text-[clamp(0.65rem,0.9vw,1.1rem)]">
                    {id === st.captain?.id ? '👑 ' : ''}
                    {p.name}
                  </span>
                </div>
              ) : null;
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function teamProgress(sm: Record<string, unknown> | undefined): string {
  if (!sm) return '';
  if (typeof sm.percent === 'number') return `${sm.percent}%`;
  if (sm.done === true) return 'Finished';
  if (typeof sm.correct === 'number') return `${sm.correct}/${sm.answered} right`;
  if (typeof sm.points === 'number') return `${sm.points} pts`;
  if (sm.solved === true) return 'Cracked';
  if (sm.failed === true) return 'Failed';
  if (typeof sm.attemptsLeft === 'number') return `${sm.attemptsLeft} tries left`;
  return '';
}

// ---------------------------------------------------------------------------
// The round table
// ---------------------------------------------------------------------------

function Roundtable({ s, rt }: { s: ViewerState; rt: RoundtableView }) {
  const byId = byIdOf(s);
  const round = rt.rounds[rt.rounds.length - 1]!;
  switch (rt.phase) {
    case 'briefing': {
      const { title, lines, tally } = roundtableSpeech(s, rt);
      return (
        <div className="flex w-full flex-col items-center">
          <p className={`${EYEBROW} tv-candle`}>🕯️ Round table {rt.ordinal} 🕯️</p>
          <h1 className={`${HEADLINE} mt-[1.6vh]`}>{title}</h1>
          <Lines lines={lines} delay={0.8} step={2.2} />
          {tally ? (
            <p className={`${BODY} tv-in mt-[2.4vh] text-muted`} style={{ animationDelay: `${0.8 + lines.length * 2.2}s` }}>
              {tally}
            </p>
          ) : null}
          {rt.briefing ? <ReadyMeter s={s} ready={rt.briefing.readyIds} required={rt.briefing.requiredIds} label="seated" /> : null}
        </div>
      );
    }
    case 'debate':
      return (
        <div className="flex w-full flex-col items-center">
          <p className={`${EYEBROW} tv-candle`}>🕯️ Round table {rt.ordinal} 🕯️</p>
          <h1 className={`${HEADLINE} mt-[1.6vh]`}>The time has come to discuss</h1>
          <Lines lines={['Who do you trust?', 'Who do you want to hear more from?', 'The time for discussion is now. We vote shortly.']} delay={0.6} step={1.6} />
          {rt.discussion ? <ReadyMeter s={s} ready={rt.discussion.readyIds} required={rt.discussion.requiredIds} label="ready to vote" /> : null}
          {s.shortlist?.names && s.shortlist.status !== 'used' ? <ShortlistStrip s={s} /> : null}
        </div>
      );
    case 'voting':
      return (
        <div className="flex w-full flex-col items-center">
          <p className={EYEBROW}>{round.round > 1 ? 'A tie' : `Round table ${rt.ordinal}`}</p>
          <h1 className={`${HEADLINE} mt-[1.2vh]`}>{round.round > 1 ? 'Vote again' : 'Cast your votes'}</h1>
          <p className={`${NARRATION} mt-[1.2vh]`}>
            {round.allowedTargets ? `Only ${round.allowedTargets.map((id) => byId(id)?.name).join(' or ')} can be banished now.` : 'In secret. Locked in. No changing your mind.'}
          </p>
          <SeatRing s={s} rt={rt} />
        </div>
      );
    case 'awaiting_reveal':
      return (
        <Scene eyebrow={`Round table ${rt.ordinal}`} title="Every vote is in">
          <Lines lines={['The votes will now be read, one by one.', 'Watch their faces.']} />
        </Scene>
      );
    case 'revealing':
      return <Reveal s={s} rt={rt} />;
    case 'farewell':
      return <Farewell s={s} rt={rt} />;
    case 'done':
      return <Verdict s={s} rt={rt} />;
  }
}

/** Seats around an oval table; a seat lights up when its player locks in (never who for). */
function SeatRing({ s, rt }: { s: ViewerState; rt: RoundtableView }) {
  const byId = byIdOf(s);
  const round = rt.rounds.at(-1)!;
  const seats = rt.eligibleVoterIds.map((id) => byId(id)).filter(Boolean) as PublicPlayer[];
  const n = seats.length;
  return (
    <div className="relative mt-[3vh] h-[44vh] w-[min(80vw,130vh)]">
      <div className="absolute inset-[18%_14%] rounded-[50%] border border-gold/30 bg-[radial-gradient(ellipse_at_center,#3a2a18_0%,#1c140c_70%)] shadow-[inset_0_0_4vw_rgb(0_0_0/0.7),0_0_4vw_rgb(212_166_74/0.12)]" />
      <div className="absolute inset-0 grid place-items-center">
        <div className="text-center">
          <p className="font-display text-[clamp(2.4rem,5vw,6rem)] leading-none">
            {round.votedIds.length}
            <span className="text-muted">/{rt.eligibleVoterIds.length}</span>
          </p>
          <p className="text-[clamp(0.75rem,1vw,1.3rem)] uppercase tracking-[0.3em] text-muted">locked in</p>
        </div>
      </div>
      {seats.map((p, i) => {
        const a = (i / n) * 2 * Math.PI - Math.PI / 2;
        const locked = round.votedIds.includes(p.id);
        const tied = round.allowedTargets?.includes(p.id);
        return (
          <div
            key={p.id}
            className="absolute flex w-[8vw] -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 text-center"
            style={{ left: `${50 + 46 * Math.cos(a)}%`, top: `${50 + 44 * Math.sin(a)}%` }}
          >
            <div className="relative">
              <Face p={p} size="clamp(2.4rem,4vw,5rem)" ring={tied ? 'blood' : locked ? 'gold' : undefined} dim={!locked && !tied} />
              {locked ? <span className="tv-pop absolute -bottom-1 -right-1 text-[clamp(0.9rem,1.4vw,1.8rem)]">🔒</span> : null}
            </div>
            <span className={`w-full truncate text-[clamp(0.7rem,1vw,1.3rem)] ${locked ? '' : 'text-muted'}`}>{p.name}</span>
          </div>
        );
      })}
    </div>
  );
}

function Reveal({ s, rt }: { s: ViewerState; rt: RoundtableView }) {
  const byId = byIdOf(s);
  const round = rt.rounds.at(-1)!;
  const last = round.revealed.at(-1);
  const tally = new Map<string, number>();
  for (const v of round.revealed) if (v.targetId) tally.set(v.targetId, (tally.get(v.targetId) ?? 0) + 1);
  const rows = [...tally.entries()].sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...tally.values());
  const voter = byId(last?.voterId);
  const target = byId(last?.targetId);
  return (
    <div className="grid w-full grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] items-center gap-[4vw]">
      <div className="flex flex-col items-center">
        <p className={EYEBROW}>
          {round.round > 1 ? 'The revote' : 'The votes'} · {round.revealed.length} of {round.revealTotal ?? '?'}
        </p>
        {last ? (
          <div key={round.revealed.length} className="tv-flip mt-[3vh] flex w-full items-center justify-center gap-[2.4vw]">
            <div className="flex flex-col items-center gap-2">
              {voter ? <Face p={voter} size="clamp(4rem,8vw,10rem)" /> : null}
              <p className="font-display text-[clamp(1.2rem,2.2vw,2.8rem)]">{voter?.name}</p>
            </div>
            <div className="flex flex-col items-center">
              <span className="text-[clamp(0.8rem,1.1vw,1.4rem)] uppercase tracking-[0.35em] text-muted">votes for</span>
              <span className="font-display text-[clamp(2rem,4vw,5rem)] leading-none text-gold">→</span>
            </div>
            <div className="flex flex-col items-center gap-2">
              {target ? <Face p={target} size="clamp(5rem,10vw,13rem)" ring="blood" /> : <span className="text-[clamp(1.5rem,3vw,3.5rem)]">no one</span>}
              <p className="font-display text-[clamp(1.6rem,3.2vw,4rem)]">{target?.name ?? 'Abstained'}</p>
            </div>
          </div>
        ) : (
          <p className={`${NARRATION} tv-breathe mt-[6vh]`}>The first vote…</p>
        )}
      </div>
      <ul className="flex flex-col gap-[1.4vh]">
        {rows.map(([id, n], i) => {
          const p = byId(id);
          return (
            <li key={id} className="flex items-center gap-[1vw]">
              {p ? <Face p={p} size="clamp(2rem,3.2vw,4rem)" ring={i === 0 ? 'blood' : undefined} /> : null}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[clamp(0.85rem,1.2vw,1.5rem)]">{p?.name}</p>
                <div className="mt-1 h-[1.4vh] min-h-2 rounded-full bg-white/10">
                  <div className="h-full rounded-full bg-gradient-to-r from-blood to-traitor transition-all duration-700" style={{ width: `${(n / max) * 100}%` }} />
                </div>
              </div>
              <span className="w-[3vw] text-right font-display text-[clamp(1.4rem,2.6vw,3.2rem)] tabular-nums">{n}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Farewell({ s, rt }: { s: ViewerState; rt: RoundtableView }) {
  const p = byIdOf(s)(rt.outcome?.banishedId);
  return (
    <div className="tv-spot flex w-full flex-col items-center py-[2vh]">
      <p className={EYEBROW}>{rt.outcome?.method === 'random' ? 'Fate has decided' : 'The table has decided'}</p>
      {p ? <Face p={p} size="clamp(7rem,15vw,19rem)" className="tv-pop mt-[3vh]" /> : null}
      <h1 className={`${HEADLINE} mt-[2.4vh]`}>{p?.name}</h1>
      <p className={`${NARRATION} mt-[1vh] not-italic text-traitor`}>has been banished</p>
      <p className={`${NARRATION} tv-breathe mt-[4vh]`}>Their last words…</p>
    </div>
  );
}

function Verdict({ s, rt }: { s: ViewerState; rt: RoundtableView }) {
  const p = byIdOf(s)(rt.outcome?.banishedId);
  const role = rt.outcome?.role;
  if (!rt.outcome?.banishedId || !p) {
    return (
      <Scene eyebrow={`Round table ${rt.ordinal}`} title="Nobody is banished">
        <Lines lines={['The table could not agree.', 'Somewhere, the traitors are breathing a little easier.']} />
        <GateMeter s={s} label="ready to move on" />
      </Scene>
    );
  }
  return (
    <div className="flex w-full flex-col items-center">
      <div className="flex items-center gap-[3vw]">
        <Face p={p} size="clamp(5rem,10vw,13rem)" dim />
        <div>
          <p className="font-display text-[clamp(2rem,4vw,5rem)] leading-none">{p.name}</p>
          <p className="mt-2 text-[clamp(1rem,1.6vw,2rem)] text-muted">was</p>
        </div>
      </div>
      {!role && rt.outcome.secret ? <p className="tv-breathe mt-[3vh] font-display text-[clamp(4rem,11vw,14rem)] leading-none text-muted">?</p> : null}
      {role ? (
        <p
          className={`tv-flip mt-[3vh] font-display text-[clamp(4rem,11vw,14rem)] leading-none tracking-[0.06em] ${role === 'traitor' ? 'text-traitor [text-shadow:0_0_4vw_rgb(208_58_79/0.75)]' : 'text-faithful [text-shadow:0_0_4vw_rgb(91_141_239/0.6)]'}`}
        >
          {role === 'traitor' ? 'A TRAITOR' : 'FAITHFUL'}
        </p>
      ) : null}
      <p className={`${NARRATION} tv-in mt-[3vh]`} style={{ animationDelay: '1.6s' }}>
        {role === 'traitor'
          ? 'The Faithful have caught a traitor. But are they the only one?'
          : role === 'faithful'
            ? 'An innocent has been banished. The traitors are still among you, and tonight, they will strike again.'
            : rt.outcome.secret
              ? 'This is the endgame. They leave with their secret, and it stays a secret until the very end.'
              : 'They leave the castle with their secret.'}
      </p>
      {rt.endgameNext && s.game.aliveCount <= 2 ? (
        <p className={`${NARRATION} tv-in mt-[2vh] text-gold`} style={{ animationDelay: '3s' }}>
          Only two remain. Nobody else can be banished. The game is over.
        </p>
      ) : null}
      <GateMeter s={s} label="ready to move on" />
    </div>
  );
}

function ShortlistStrip({ s }: { s: ViewerState }) {
  const byId = byIdOf(s);
  const names = s.shortlist?.names ?? [];
  return (
    <div className="tv-glass mt-[3vh] flex items-center gap-[1.6vw] px-[1.8vw] py-[1.4vh]">
      <p className="text-[clamp(0.8rem,1.1vw,1.4rem)] uppercase tracking-[0.3em] text-gold">🎯 Tonight’s murder shortlist</p>
      {names.map((id) => {
        const p = byId(id);
        return p ? (
          <span key={id} className="flex items-center gap-2">
            <Face p={p} size="clamp(1.8rem,2.8vw,3.6rem)" ring="blood" />
            <span className="font-display text-[clamp(1rem,1.6vw,2rem)]">{p.name}</span>
          </span>
        ) : null;
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Night, morning, endgame, finale
// ---------------------------------------------------------------------------

function Night({ s, ended, dinner }: { s: ViewerState; ended: boolean; dinner: boolean }) {
  if (dinner && !ended) {
    return (
      <div className="flex w-full flex-col items-center">
        <div className="tv-candle text-[clamp(4.5rem,9vw,11rem)] leading-none">🍷</div>
        <p className={`${EYEBROW} mt-[2vh]`}>The last supper</p>
        <h1 className={`${HEADLINE} mt-[1.6vh]`}>Dinner is served</h1>
        <Lines
          lines={[
            'Eat, drink, and enjoy each other’s company.',
            'But night has already fallen. Somewhere at this table, the traitors are choosing.',
            'Not everyone who sits down to dinner will come down to breakfast.',
          ]}
          delay={0.6}
          step={2}
        />
        {s.game.returned?.stepIndex === s.game.stepIndex ? (
          <p className={`${BODY} mt-[2.4vh] text-muted`}>
            🚪 Back at the table:{' '}
            <span className="text-gold">
              {s.game.returned.playerIds
                .map((id) => byIdOf(s)(id)?.name)
                .filter(Boolean)
                .join(' and ')}
            </span>
          </p>
        ) : null}
        {s.shortlist?.activeTonight && s.shortlist.names ? <ShortlistStrip s={s} /> : null}
      </div>
    );
  }
  if (ended) {
    return (
      <Scene eyebrow="Before dawn" title="The night is over">
        <Lines lines={['Whatever was done in the dark is done.', 'Tomorrow, someone may not come down to breakfast.']} />
        <GateMeter s={s} label="ready for the new day" />
      </Scene>
    );
  }
  return (
    <div className="flex w-full flex-col items-center">
      <div className="tv-candle text-[clamp(4.5rem,9vw,11rem)] leading-none">🌙</div>
      <h1 className={`${HEADLINE} mt-[2vh]`}>Night falls</h1>
      <Lines lines={['The castle sleeps.', 'Somewhere in the dark, the traitors are meeting.', 'Sleep with one eye open.']} delay={0.6} step={1.8} />
      {s.shortlist?.activeTonight && s.shortlist.names ? <ShortlistStrip s={s} /> : null}
    </div>
  );
}

/** Matches MORNING_ARRIVAL_MS in the engine. */
const ARRIVAL_MS = 2800;

function Morning({ s, m, now }: { s: ViewerState; m: MorningView; now: number }) {
  const byId = byIdOf(s);
  if (!m.announced) {
    const order = m.arrivalOrder ?? [];
    const end = m.announceAt ? new Date(m.announceAt).getTime() : 0;
    const shown = now ? order.filter((_, i) => now >= end - (order.length - i) * ARRIVAL_MS) : [];
    return (
      <div className="flex w-full flex-col items-center">
        <p className={EYEBROW}>{m.variant === 'dawn' ? 'Dawn' : 'Morning'}</p>
        <h1 className={`${HEADLINE} mt-[1.6vh]`}>Breakfast</h1>
        <p className={`${NARRATION} mt-[1.6vh]`}>One by one, the survivors come down…</p>
        <div className="mt-[4vh] flex min-h-[22vh] max-w-[85vw] flex-wrap content-center justify-center gap-[1.6vw]">
          {shown.map((id) => {
            const p = byId(id);
            return p ? (
              <div key={id} className="tv-pop flex w-[clamp(4rem,7vw,9rem)] flex-col items-center gap-2">
                <Face p={p} size="clamp(3rem,5.5vw,7rem)" />
                <span className="w-full truncate text-center text-[clamp(0.8rem,1.2vw,1.5rem)]">{p.name}</span>
              </div>
            ) : null;
          })}
        </div>
        <p className={`${NARRATION} tv-breathe mt-[3vh]`}>{shown.length < order.length ? 'Who will walk through the door next?' : 'Is that everyone?'}</p>
      </div>
    );
  }
  const victim = byId(m.victimId);
  if (!victim) {
    return (
      <Scene eyebrow={m.variant === 'dawn' ? 'Dawn' : 'Morning'} title="Everyone came down to breakfast">
        <Lines lines={['Nobody was murdered in the night.', 'A failed plan? A shield? Or are the traitors simply playing a longer game?']} />
        <GateMeter s={s} label="ready for the day" />
      </Scene>
    );
  }
  return (
    <div className="flex w-full flex-col items-center">
      <p className={EYEBROW}>{m.variant === 'dawn' ? 'Dawn' : 'Morning'}</p>
      <div className="relative mt-[3vh]">
        <Face p={victim} size="clamp(7rem,14vw,18rem)" dim className="tv-pop" />
        <span className="tv-pop absolute -right-[1vw] -top-[1vw] text-[clamp(2.5rem,5vw,6rem)]" style={{ animationDelay: '0.8s' }}>
          🗡️
        </span>
      </div>
      <h1 className={`${HEADLINE} mt-[2.4vh]`}>{victim.name}</h1>
      <p className={`${NARRATION} mt-[1vh] not-italic text-traitor`}>was murdered in the night</p>
      {victim.revealedRole ? (
        <p className={`${NARRATION} mt-[1.6vh]`}>They were {victim.revealedRole === 'traitor' ? 'a traitor' : 'Faithful'}.</p>
      ) : (
        <p className={`${NARRATION} tv-in mt-[2vh]`} style={{ animationDelay: '1.4s' }}>
          Their seat at the table is empty. The traitors are still here.
        </p>
      )}
      <GateMeter s={s} label="ready for the day" />
    </div>
  );
}

function Endgame({ s, st }: { s: ViewerState; st: EndgameView }) {
  const first = st.continued === 0;
  if (st.phase === 'intro') {
    return (
      <Scene eyebrow={first ? 'The endgame' : `The endgame · decision ${st.continued + 1}`} title={first ? 'Is it over?' : 'Is it over now?'}>
        <Lines
          lines={[
            `${st.alive} of you remain. Each of you will now choose: “End the game” or “Banish again”. Nobody sees your choice until the vote closes. Then every choice is revealed, by name.`,
            'If every one of you chooses to end the game, it is over and every role is revealed. No traitors left: the Faithful win. Even one traitor left: the traitors take it all.',
            'If even one of you chooses to banish again, you return to the round table, banish someone else, and then decide again.',
            'From now on, the banished leave with their secret. No role is revealed until the very end, and the game will not end by itself. When only two of you remain, it ends automatically.',
          ]}
          step={2.2}
        />
        {st.intro ? <ReadyMeter s={s} ready={st.intro.readyIds} required={st.intro.requiredIds} label="ready to decide" /> : null}
      </Scene>
    );
  }
  if (st.phase === 'revealing' || st.phase === 'done') {
    const ends = st.revealed.filter((c) => c.choice === 'END').length;
    const doubters = st.revealed.filter((c) => c.choice === 'CONTINUE').length;
    const turn = st.revealTurn ? byIdOf(s)(st.revealTurn.playerId) : undefined;
    // Every player has a card from the start, in speaking order; older games show anonymous cards.
    const cards: Array<{ playerId: string | null; choice: 'END' | 'CONTINUE' | null }> = st.revealOrderIds
      ? st.revealOrderIds.map((id) => ({ playerId: id, choice: st.revealed.find((c) => c.playerId === id)?.choice ?? null }))
      : Array.from({ length: Math.max(st.revealTotal ?? 0, st.revealed.length) }, (_, i) => ({ playerId: st.revealed[i]?.playerId ?? null, choice: st.revealed[i]?.choice ?? null }));
    return (
      <div className="flex w-full flex-col items-center">
        <p className={EYEBROW}>The endgame</p>
        <h1 className={`${HEADLINE} mt-[1.2vh]`}>{st.result ? (st.result.decision === 'end' ? 'Unanimous' : 'Not unanimous') : turn ? `${turn.name}, it’s your turn` : 'The choices'}</h1>
        <p key={turn?.id ?? 'x'} className={`${NARRATION} tv-in mt-[1.4vh]`}>
          {st.result
            ? `${ends} to end the game, ${doubters} to banish again.`
            : turn
              ? 'Tell everyone what you chose. Then light your flame: green to end the game, red to banish again.'
              : 'Every choice, revealed by the one who made it.'}
        </p>
        <div className="mt-[3vh] flex max-w-[88vw] flex-wrap justify-center gap-[1.4vw]">
          {cards.map((c, i) => {
            const p = c.playerId ? byIdOf(s)(c.playerId) : undefined;
            const current = !!turn && c.playerId === turn.id;
            return (
              <div
                key={`${c.playerId ?? i}:${c.choice ?? ''}`}
                className={`${c.choice ? 'tv-flip' : current ? 'tv-breathe' : ''} flex h-[clamp(7rem,12.5vw,15rem)] w-[clamp(5.5rem,9.5vw,12rem)] flex-col items-center justify-center gap-[0.8vh] rounded-2xl border-2 p-2 text-center ${
                  c.choice === 'END' ? 'border-green-500/70 bg-green-500/10' : c.choice === 'CONTINUE' ? 'border-traitor bg-traitor/15' : current ? 'border-gold bg-gold/10' : 'border-white/15 bg-black/40'
                }`}
              >
                <Flame choice={c.choice} size="clamp(2rem,3.4vw,4.2rem)" />
                {p ? <Face p={p} size="clamp(1.5rem,2.2vw,2.8rem)" ring={current ? 'gold' : undefined} /> : null}
                <span className="w-full truncate font-display text-[clamp(0.9rem,1.5vw,1.9rem)] leading-tight">{p ? p.name : '?'}</span>
                <span className={`text-[clamp(0.6rem,0.85vw,1.05rem)] uppercase tracking-[0.2em] ${c.choice === 'END' ? 'text-green-400' : c.choice === 'CONTINUE' ? 'text-traitor' : 'text-muted'}`}>
                  {c.choice === 'END' ? 'End the game' : c.choice === 'CONTINUE' ? 'Banish again' : current ? 'speaking…' : 'waiting'}
                </span>
              </div>
            );
          })}
        </div>
        {st.result ? (
          <>
            <p className={`${NARRATION} tv-in mt-[2.4vh]`} style={{ animationDelay: '0.8s' }}>
              {st.result.decision === 'end'
                ? 'It’s time to reveal who you really are.'
                : st.alive <= 3
                  ? 'Back to the round table. After this banishment, only two will remain, and the game will end.'
                  : 'Not everyone is convinced. Back to the round table for another banishment.'}
            </p>
            <GateMeter s={s} label="ready" />
          </>
        ) : null}
      </div>
    );
  }
  return (
    <div className="flex w-full flex-col items-center">
      <p className={EYEBROW}>The endgame</p>
      <h1 className={`${HEADLINE} mt-[1.6vh]`}>End the game, or banish again?</h1>
      <div className="mt-[4vh] grid w-full max-w-[80vw] grid-cols-2 gap-[3vw]">
        <div className="tv-glass p-[2vw] text-center">
          <p className="font-display text-[clamp(1.8rem,3.4vw,4.4rem)] text-gold">End the game</p>
          <p className={`${BODY} mt-2 text-stone-300`}>Only if every one of you chooses it. Then every role is revealed: if a single traitor is left, the traitors win it all.</p>
        </div>
        <div className="tv-glass p-[2vw] text-center">
          <p className="font-display text-[clamp(1.8rem,3.4vw,4.4rem)] text-traitor">Banish again</p>
          <p className={`${BODY} mt-2 text-stone-300`}>One doubter is enough. Back to the round table for another banishment, with roles kept secret.</p>
        </div>
      </div>
      <ReadyMeter s={s} ready={st.votedIds} required={st.eligibleVoterIds} label="have locked in" />
    </div>
  );
}

function Finale({ s, now }: { s: ViewerState; now: number }) {
  const f = finaleProgress(s, now);
  if (f && !f.done) return <FinaleReveal s={s} order={f.order} shown={f.shown} />;
  return <FinaleResult s={s} />;
}

/** The moment of truth: every role that was still secret is turned over, one at a time. */
function FinaleReveal({ s, order, shown }: { s: ViewerState; order: string[]; shown: number }) {
  const byId = byIdOf(s);
  const o = s.outcome!;
  const latest = shown > 0 ? byId(order[shown - 1]!) : undefined;
  const latestRole = latest ? o.roles[latest.id]?.role : undefined;
  return (
    <div className="flex w-full flex-col items-center">
      <p className={EYEBROW}>The moment of truth</p>
      <h1 className={`${HEADLINE} mt-[1.2vh]`}>Who you really are</h1>
      <p key={latest?.id ?? 'none'} className={`${NARRATION} tv-in mt-[1.4vh] min-h-[1.5em]`}>
        {latest ? (
          <>
            {latest.name} was{' '}
            <span className={`not-italic font-bold ${latestRole === 'traitor' ? 'text-traitor' : 'text-faithful'}`}>{latestRole === 'traitor' ? 'a TRAITOR' : 'FAITHFUL'}</span>.
          </>
        ) : (
          'One by one, every secret comes out.'
        )}
      </p>
      <div className="mt-[3vh] flex max-w-[90vw] flex-wrap justify-center gap-[1.4vw]">
        {order.map((id, i) => {
          const p = byId(id);
          const r = o.roles[id];
          if (!p || !r) return null;
          const open = i < shown;
          const traitor = r.role === 'traitor';
          return (
            <div
              key={`${id}:${open}`}
              className={`${open ? 'tv-flip' : i === shown ? 'tv-breathe' : ''} flex h-[clamp(8rem,14vw,16rem)] w-[clamp(6rem,10vw,12rem)] flex-col items-center justify-center gap-[1vh] rounded-2xl border-2 p-2 text-center ${
                open ? (traitor ? 'border-traitor bg-traitor/20' : 'border-faithful bg-faithful/15') : i === shown ? 'border-gold/70 bg-black/40' : 'border-white/15 bg-black/40'
              }`}
            >
              <Face p={p} size="clamp(2.4rem,4vw,5rem)" ring={open ? (traitor ? 'blood' : 'faithful') : undefined} dim={!open} />
              <span className="w-full truncate font-display text-[clamp(0.9rem,1.5vw,1.9rem)] leading-tight">{p.name}</span>
              <span className={`text-[clamp(0.6rem,0.9vw,1.1rem)] font-bold uppercase tracking-[0.2em] ${open ? (traitor ? 'text-traitor' : 'text-faithful') : 'text-muted'}`}>
                {open ? (traitor ? 'Traitor' : 'Faithful') : '?'}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function FinaleResult({ s }: { s: ViewerState }) {
  const byId = byIdOf(s);
  const o = s.outcome!;
  const traitors = Object.entries(o.roles)
    .filter(([, r]) => r.role === 'traitor' || r.originalRole === 'traitor')
    .map(([id, r]) => ({ p: byId(id), recruited: r.originalRole !== 'traitor' }))
    .filter((x): x is { p: PublicPlayer; recruited: boolean } => !!x.p);
  return (
    <div className="flex w-full flex-col items-center">
      <p className={EYEBROW}>The game is over</p>
      <h1 className={`${HEADLINE} mt-[1.6vh] ${o.winner === 'faithful' ? 'text-faithful' : 'text-traitor'}`}>{o.winner === 'faithful' ? 'The Faithful win' : 'The Traitors win'}</h1>
      <p className={`${NARRATION} mt-[2vh]`}>
        {o.reason === 'final_two'
          ? o.winner === 'faithful'
            ? 'Two remain, and neither is a traitor.'
            : 'Two remain, and a traitor is among them.'
          : o.winner === 'faithful'
            ? 'Every traitor has been found.'
            : 'They hid in plain sight, and they got away with it.'}
      </p>
      <p className={`${EYEBROW} tv-in mt-[5vh]`} style={{ animationDelay: '1.4s' }}>
        The traitors were
      </p>
      <div className="mt-[2.4vh] flex flex-wrap justify-center gap-[3vw]">
        {traitors.map(({ p, recruited }, i) => (
          <div key={p.id} className="tv-flip flex flex-col items-center gap-2" style={{ animationDelay: `${2.4 + i * 1.6}s` }}>
            <Face p={p} size="clamp(5rem,9vw,11rem)" ring="blood" />
            <p className="font-display text-[clamp(1.4rem,2.6vw,3.2rem)]">{p.name}</p>
            {recruited ? <p className="text-[clamp(0.75rem,1vw,1.2rem)] uppercase tracking-[0.3em] text-muted">recruited</p> : null}
          </div>
        ))}
      </div>
      {o.winners.length ? (
        <p className={`${BODY} tv-in mt-[4vh] text-muted`} style={{ animationDelay: `${3 + traitors.length * 1.6}s` }}>
          Winners: {o.winners.map((id) => byId(id)?.name).filter(Boolean).join(', ')}
        </p>
      ) : null}
    </div>
  );
}
