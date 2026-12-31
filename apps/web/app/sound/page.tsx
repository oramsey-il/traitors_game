'use client';

import { useEffect, useState } from 'react';
import { score, musicPref, type Hit, type Mood } from '@/lib/score';
import { sfx } from '@/lib/sound';

/** Audition the table screen's score: every mood and moment, without running a game. */
const MOODS: Array<[Mood, string]> = [
  ['lobby', 'Lobby'],
  ['deal', 'Roles dealt'],
  ['brief', 'Mission briefing'],
  ['mission', 'Mission (ticking)'],
  ['council', 'Round table'],
  ['vote', 'Voting (heartbeat)'],
  ['verdict', 'Votes revealed'],
  ['night', 'Night'],
  ['dinner', 'Dinner night'],
  ['dawn', 'Breakfast'],
  ['endgame', 'Endgame'],
  ['flames', 'Flames revealed'],
  ['finale', 'Finale reveal'],
  ['resolve-faithful', 'Faithful win'],
  ['resolve-traitors', 'Traitors win'],
  ['silent', 'Silence'],
];
/** The sound effects for the big moments, as the game plays them. */
const STINGERS: Array<[string, string, () => void]> = [
  ['vote1', 'First vote revealed', () => sfx.forEvent('VOTE_REVEALED', { index: 0, total: 6 })],
  ['vote6', 'Last vote revealed', () => sfx.forEvent('VOTE_REVEALED', { index: 5, total: 6 })],
  ['banish', 'Banished (drum)', () => sfx.forEvent('PLAYER_BANISHED', { role: null })],
  ['faithful', 'Role: Faithful', () => sfx.forEvent('ROLE_REVEALED', { role: 'faithful' })],
  ['traitor', 'Role: Traitor', () => sfx.forEvent('ROLE_REVEALED', { role: 'traitor' })],
  ['shortlist', 'Murder shortlist', () => sfx.forEvent('SHORTLIST_SET', {})],
  ['knock', 'A knock at the door', () => sfx.forEvent('GUESTS_RETURNED', {})],
  ['step', 'Next stage (gong)', () => sfx.play('step')],
  ['morning', 'Morning', () => sfx.play('morning')],
  ['finished', 'Game over', () => sfx.play('win')],
];
const HITS: Array<[Hit, string]> = [
  ['swell', 'Vote revealed (swell)'],
  ['drop', 'Role unmasked (hush)'],
  ['sting', 'Arrives for breakfast'],
  ['flip', 'Finale card turns'],
];

export default function SoundPage() {
  const [on, setOn] = useState(false);
  const [mood, setMood] = useState<Mood>('lobby');
  const [tension, setTension] = useState(0);
  const [vol, setVol] = useState(() => musicPref.get() || 0.6);

  useEffect(() => {
    if (!on) return score.stop();
    score.start(vol);
    score.setVolume(vol);
    score.setMood(mood);
  }, [on, mood, vol]);
  useEffect(() => score.setTension(tension), [tension]);
  useEffect(() => () => score.stop(), []);

  return (
    <main className="mx-auto max-w-2xl space-y-6 p-6">
      <div>
        <h1 className="font-display text-3xl text-gold">The score</h1>
        <p className="mt-1 text-sm text-muted">
          The table screen’s background music, generated live in the browser: no recordings, nothing to license. Pick a scene to hear it; in a game the table
          switches by itself.
        </p>
      </div>
      <button className="rounded-full border border-gold px-5 py-2 text-gold" onClick={() => setOn((x) => !x)}>
        {on ? '⏹ Stop' : '▶ Start the music'}
      </button>
      <section>
        <h2 className="mb-2 text-sm uppercase tracking-widest text-muted">Scene</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {MOODS.map(([m, label]) => (
            <button
              key={m}
              data-mood={m}
              onClick={() => setMood(m)}
              className={`rounded-lg border px-3 py-2 text-left text-sm ${mood === m ? 'border-gold bg-gold/10 text-gold' : 'border-white/10'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>
      <section>
        <h2 className="mb-2 text-sm uppercase tracking-widest text-muted">Moments</h2>
        <div className="grid grid-cols-2 gap-2">
          {HITS.map(([h, label]) => (
            <button key={h} data-hit={h} onClick={() => score.hit(h)} disabled={!on} className="rounded-lg border border-white/10 px-3 py-2 text-left text-sm disabled:opacity-40">
              {label}
            </button>
          ))}
        </div>
      </section>
      <section>
        <h2 className="mb-2 text-sm uppercase tracking-widest text-muted">Sound effects</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {STINGERS.map(([k, label, fire]) => (
            <button key={k} data-sfx={k} onClick={fire} className="rounded-lg border border-white/10 px-3 py-2 text-left text-sm">
              {label}
            </button>
          ))}
        </div>
      </section>
      <section className="space-y-3">
        <label className="block text-sm">
          Countdown tension: {Math.round(tension * 100)}%
          <input type="range" min={0} max={1} step={0.05} value={tension} onChange={(e) => setTension(Number(e.target.value))} className="block w-full" />
        </label>
        <label className="block text-sm">
          Volume
          <input type="range" min={0.05} max={1} step={0.05} value={vol} onChange={(e) => setVol(Number(e.target.value))} className="block w-full" />
        </label>
      </section>
    </main>
  );
}
