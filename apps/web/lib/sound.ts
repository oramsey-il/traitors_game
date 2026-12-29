'use client';

/**
 * Small synthesised sound effects (section 13.2), no audio files needed.
 * Opt-in: nothing plays until the user turns sound on, and browsers only
 * allow audio after a tap, which that toggle provides.
 */

type Note = { f: number; t: number; d: number; type?: OscillatorType; g?: number };

const CUES: Record<string, Note[]> = {
  // bright two-note chime
  step: [
    { f: 660, t: 0, d: 0.18 },
    { f: 990, t: 0.12, d: 0.3 },
  ],
  // low drum for each revealed vote
  reveal: [{ f: 110, t: 0, d: 0.25, type: 'triangle', g: 0.5 }],
  // stinger: banishment
  banish: [
    { f: 220, t: 0, d: 0.5, type: 'sawtooth', g: 0.15 },
    { f: 165, t: 0.25, d: 0.9, type: 'sawtooth', g: 0.15 },
  ],
  // eerie falling night tone
  night: [
    { f: 392, t: 0, d: 0.8, type: 'sine', g: 0.2 },
    { f: 294, t: 0.5, d: 1.2, type: 'sine', g: 0.2 },
  ],
  morning: [
    { f: 523, t: 0, d: 0.2 },
    { f: 659, t: 0.15, d: 0.2 },
    { f: 784, t: 0.3, d: 0.5 },
  ],
  buzz: [
    { f: 180, t: 0, d: 0.12, type: 'square', g: 0.12 },
    { f: 180, t: 0.18, d: 0.12, type: 'square', g: 0.12 },
  ],
  win: [
    { f: 523, t: 0, d: 0.2 },
    { f: 659, t: 0.18, d: 0.2 },
    { f: 784, t: 0.36, d: 0.2 },
    { f: 1047, t: 0.54, d: 0.7 },
  ],
  message: [{ f: 880, t: 0, d: 0.08, g: 0.12 }],
  // the banished player's role: a low swell, then the verdict
  unmask: [
    { f: 98, t: 0, d: 1.2, type: 'triangle', g: 0.35 },
    { f: 147, t: 0.6, d: 1.0, type: 'triangle', g: 0.3 },
    { f: 196, t: 1.1, d: 1.6, type: 'sawtooth', g: 0.12 },
  ],
  // a soft knock as each survivor arrives for breakfast
  gather: [{ f: 330, t: 0, d: 0.3, type: 'triangle', g: 0.25 }],
};

let ctx: AudioContext | null = null;

function play(name: keyof typeof CUES | string) {
  const notes = CUES[name];
  if (!notes || typeof window === 'undefined') return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    const start = ctx.currentTime + 0.02;
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type ?? 'sine';
      osc.frequency.value = n.f;
      const peak = n.g ?? 0.25;
      gain.gain.setValueAtTime(0.0001, start + n.t);
      gain.gain.exponentialRampToValueAtTime(peak, start + n.t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + n.t + n.d);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start + n.t);
      osc.stop(start + n.t + n.d + 0.05);
    }
  } catch {
    // audio is a nicety; never break the game for it
  }
}

/** Map public game events to cues. Only events the viewer received are passed in. */
function forEvent(type: string) {
  switch (type) {
    case 'STEP_OPENED':
      return play('step');
    case 'VOTE_REVEALED':
      return play('reveal');
    case 'PLAYER_BANISHED':
      return play('banish');
    case 'ROLE_REVEALED':
      return play('unmask');
    case 'MORNING_GATHERING':
      return play('gather');
    case 'NIGHT_ENDED':
      return play('night');
    case 'MORNING_ANNOUNCEMENT':
      return play('morning');
    case 'SYNC_BUZZ':
      return play('buzz');
    case 'GAME_FINISHED':
      return play('win');
  }
}

export const sfx = { play, forEvent };

const KEY = 'traitors:sound';
export const soundPref = {
  get: () => typeof window !== 'undefined' && window.localStorage.getItem(KEY) === '1',
  set: (on: boolean) => window.localStorage.setItem(KEY, on ? '1' : '0'),
};
