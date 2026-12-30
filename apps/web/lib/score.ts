'use client';

/**
 * The table screen's background score, synthesised live with Web Audio: no recordings, so there is
 * nothing to license. It is built from a few layers that each scene sets differently:
 *
 *  - a drone (detuned low oscillators through a slowly breathing low-pass filter)
 *  - a pad (five string-like voices that glide between chords in D minor)
 *  - a pulse (a heartbeat at the round table, a ticking clock in missions)
 *  - bells (sparse, cold, inharmonic tones through a long reverb, mostly at night)
 *  - wind (filtered noise)
 *
 * The game drives it with three calls: `setMood` when the scene changes, `setTension` as a countdown
 * runs down (faster pulse, brighter drone), and `hit` for a moment (a vote revealed, a role unmasked).
 *
 * It only ever runs on the table screen, never on a phone: anything a phone played differently
 * (say, for traitors at night) could give a player away. Its inputs are public game state only.
 */

export type Mood =
  | 'silent'
  | 'lobby'
  | 'deal'
  | 'brief'
  | 'mission'
  | 'council'
  | 'vote'
  | 'verdict'
  | 'night'
  | 'dinner'
  | 'dawn'
  | 'endgame'
  | 'flames'
  | 'finale'
  | 'resolve-faithful'
  | 'resolve-traitors';

export type Hit = 'swell' | 'drop' | 'sting' | 'flip';

type Pulse = { kind: 'heart' | 'tick'; bpm: [number, number] } | null;
type Spec = {
  /** Drone level, 0–1. */
  drone: number;
  /** Drone filter cutoff in Hz, before tension brightens it. */
  cutoff: number;
  /** Drone root as a MIDI note. */
  root: number;
  /** Pad level, 0–1. */
  pad: number;
  chords: number[][];
  /** Seconds each chord is held. */
  chordSecs: number;
  pulse: Pulse;
  /** Average seconds between bells; 0 for none. */
  bells: number;
  /** Notes the bells pick from. */
  bellNotes?: number[];
  wind: number;
};

// Chord voicings (MIDI). D minor, with the flat second (E flat) for dread.
const DM = [50, 57, 62, 65];
const BB = [46, 53, 58, 62];
const GM = [43, 50, 55, 58];
const A7 = [45, 52, 57, 61];
const EB = [51, 55, 58, 63];
const DM9 = [50, 57, 64, 65];
const DMAJ = [50, 57, 62, 66, 69];
const GMAJ = [43, 55, 59, 62, 67];
const AMAJ = [45, 57, 61, 64, 69];
const DARK_BELLS = [74, 77, 79, 81, 84, 86];
const BRIGHT_BELLS = [74, 78, 81, 83, 86, 90];

const SPECS: Record<Mood, Spec> = {
  silent: { drone: 0, cutoff: 300, root: 38, pad: 0, chords: [DM], chordSecs: 20, pulse: null, bells: 0, wind: 0 },
  lobby: { drone: 0.25, cutoff: 420, root: 38, pad: 0.35, chords: [DM, BB, GM, A7], chordSecs: 9, pulse: null, bells: 11, wind: 0.05 },
  deal: { drone: 0.4, cutoff: 300, root: 38, pad: 0.3, chords: [DM, EB], chordSecs: 7, pulse: null, bells: 6, wind: 0.08 },
  brief: { drone: 0.3, cutoff: 480, root: 38, pad: 0.35, chords: [DM, BB, GM, A7], chordSecs: 8, pulse: null, bells: 0, wind: 0 },
  mission: { drone: 0.35, cutoff: 600, root: 38, pad: 0.2, chords: [DM, DM, BB, A7], chordSecs: 6, pulse: { kind: 'tick', bpm: [92, 150] }, bells: 0, wind: 0 },
  council: { drone: 0.45, cutoff: 340, root: 38, pad: 0.3, chords: [DM, GM, EB, A7], chordSecs: 10, pulse: { kind: 'heart', bpm: [52, 58] }, bells: 0, wind: 0.05 },
  vote: { drone: 0.5, cutoff: 440, root: 38, pad: 0.25, chords: [DM, EB], chordSecs: 6, pulse: { kind: 'heart', bpm: [60, 88] }, bells: 0, wind: 0 },
  verdict: { drone: 0.55, cutoff: 300, root: 38, pad: 0.22, chords: [DM, EB], chordSecs: 8, pulse: null, bells: 0, wind: 0.06 },
  night: { drone: 0.3, cutoff: 220, root: 38, pad: 0.15, chords: [DM9, GM], chordSecs: 14, pulse: null, bells: 5, wind: 0.28 },
  dinner: { drone: 0.12, cutoff: 260, root: 38, pad: 0.14, chords: [DM, BB, GM, A7], chordSecs: 14, pulse: null, bells: 14, wind: 0.08 },
  dawn: { drone: 0.15, cutoff: 260, root: 38, pad: 0.1, chords: [DM9], chordSecs: 12, pulse: null, bells: 0, wind: 0.12 },
  endgame: { drone: 0.5, cutoff: 500, root: 38, pad: 0.35, chords: [DM, BB, GM, A7], chordSecs: 7, pulse: { kind: 'heart', bpm: [58, 82] }, bells: 0, wind: 0 },
  flames: { drone: 0.55, cutoff: 420, root: 38, pad: 0.32, chords: [A7, EB], chordSecs: 12, pulse: { kind: 'heart', bpm: [64, 64] }, bells: 0, wind: 0.04 },
  finale: { drone: 0.55, cutoff: 600, root: 38, pad: 0.35, chords: [DM, EB, GM, A7], chordSecs: 5, pulse: { kind: 'heart', bpm: [72, 72] }, bells: 0, wind: 0 },
  'resolve-faithful': { drone: 0.2, cutoff: 900, root: 38, pad: 0.45, chords: [DMAJ, GMAJ, DMAJ, AMAJ], chordSecs: 8, pulse: null, bells: 7, bellNotes: BRIGHT_BELLS, wind: 0 },
  'resolve-traitors': { drone: 0.5, cutoff: 300, root: 38, pad: 0.4, chords: [DM, EB], chordSecs: 9, pulse: { kind: 'heart', bpm: [48, 48] }, bells: 9, wind: 0.1 },
};

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const VOICES = 5;
const LOOKAHEAD = 0.5; // seconds of events scheduled ahead of the clock

class Engine {
  private ctx: AudioContext;
  private out: GainNode;
  private music: GainNode;
  private reverb: ConvolverNode;
  private noise: AudioBuffer;
  private droneOsc: OscillatorNode[] = [];
  private droneFilter: BiquadFilterNode;
  private droneGain: GainNode;
  private voices: Array<{ a: OscillatorNode; b: OscillatorNode }> = [];
  private padFilter: BiquadFilterNode;
  private padGain: GainNode;
  private windFilter: BiquadFilterNode;
  private windGain: GainNode;
  private spec: Spec = SPECS.silent;
  private mood: Mood = 'silent';
  private tension = 0;
  private chordIx = 0;
  private nextChord = 0;
  private nextBeat = 0;
  private beatN = 0;
  private nextBell = 0;
  private timer: ReturnType<typeof setInterval>;

  constructor(volume: number) {
    const ctx = new AudioContext();
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 4;
    comp.connect(ctx.destination);
    this.out = ctx.createGain();
    this.out.gain.value = volume;
    this.out.connect(comp);
    this.music = ctx.createGain();
    this.music.gain.setValueAtTime(0.0001, ctx.currentTime);
    this.music.gain.exponentialRampToValueAtTime(1, ctx.currentTime + 3); // fade in
    this.music.connect(this.out);

    // A long, dark reverb from decaying stereo noise.
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = impulse(ctx, 4, 2.6);
    const wet = ctx.createGain();
    wet.gain.value = 0.55;
    this.reverb.connect(wet).connect(this.music);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

    // Drone: two detuned saws and a triangle an octave down, through a breathing low-pass.
    this.droneFilter = ctx.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.Q.value = 3;
    this.droneFilter.frequency.value = 300;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 90;
    lfo.connect(lfoDepth).connect(this.droneFilter.frequency);
    lfo.start();
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0;
    this.droneFilter.connect(this.droneGain);
    this.droneGain.connect(this.music);
    this.droneGain.connect(send(ctx, this.reverb, 0.3));
    for (const [type, detune, oct] of [
      ['sawtooth', -7, 0],
      ['sawtooth', 7, 0],
      ['triangle', 0, -12],
    ] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.detune.value = detune;
      o.frequency.value = mtof(38 + oct);
      o.connect(this.droneFilter);
      o.start();
      this.droneOsc.push(o);
    }

    // Pad: five voices of two slightly detuned saws, softened by a low-pass, mostly through the reverb.
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 1100;
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0;
    this.padFilter.connect(this.padGain);
    this.padGain.connect(this.music);
    this.padGain.connect(send(ctx, this.reverb, 0.8));
    for (let i = 0; i < VOICES; i++) {
      const g = ctx.createGain();
      g.gain.value = 0.045;
      g.connect(this.padFilter);
      const a = ctx.createOscillator();
      const b = ctx.createOscillator();
      a.type = b.type = 'sawtooth';
      a.detune.value = -5;
      b.detune.value = 6;
      a.frequency.value = b.frequency.value = mtof(DM[i % DM.length]!);
      a.connect(g);
      b.connect(g);
      a.start();
      b.start();
      this.voices.push({ a, b });
    }

    // Wind: looped noise through a band-pass that wanders.
    const wind = ctx.createBufferSource();
    wind.buffer = this.noise;
    wind.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.Q.value = 1.2;
    this.windFilter.frequency.value = 500;
    const wlfo = ctx.createOscillator();
    wlfo.frequency.value = 0.05;
    const wdepth = ctx.createGain();
    wdepth.gain.value = 300;
    wlfo.connect(wdepth).connect(this.windFilter.frequency);
    wlfo.start();
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    wind.connect(this.windFilter).connect(this.windGain);
    this.windGain.connect(this.music);
    this.windGain.connect(send(ctx, this.reverb, 0.5));
    wind.start();

    this.timer = setInterval(() => this.schedule(), 100);
  }

  resume() {
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setVolume(v: number) {
    this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.3);
  }

  setMood(m: Mood) {
    if (m === this.mood) return;
    this.mood = m;
    this.spec = SPECS[m];
    const t = this.ctx.currentTime;
    const sp = this.spec;
    this.droneGain.gain.setTargetAtTime(sp.drone * 0.1, t, 1.2);
    this.droneOsc.forEach((o, i) => o.frequency.setTargetAtTime(mtof(sp.root + (i === 2 ? -12 : 0)), t, 1.5));
    this.padGain.gain.setTargetAtTime(sp.pad, t, 1.5);
    this.windGain.gain.setTargetAtTime(sp.wind * 0.35, t, 2);
    this.applyCutoff(1.2);
    this.chordIx = 0;
    this.nextChord = t + 0.05;
    this.nextBeat = Math.max(this.nextBeat, t + 0.8);
    this.nextBell = t + (sp.bells ? 1.5 + Math.random() * sp.bells : 0);
  }

  setTension(x: number) {
    const next = Math.max(0, Math.min(1, x));
    if (Math.abs(next - this.tension) < 0.04) return;
    this.tension = next;
    this.applyCutoff(2);
  }

  hit(kind: Hit) {
    const t = this.ctx.currentTime;
    if (kind === 'drop') {
      // A sudden hush, then the music returns: room for the moment itself.
      this.music.gain.cancelScheduledValues(t);
      this.music.gain.setTargetAtTime(0.06, t, 0.08);
      this.music.gain.setTargetAtTime(1, t + 1.8, 0.7);
      return;
    }
    if (kind === 'swell' || kind === 'flip') {
      const f = this.droneFilter.frequency;
      const base = this.cutoff();
      f.cancelScheduledValues(t);
      f.setTargetAtTime(base * (kind === 'swell' ? 2.6 : 1.8), t, 0.25);
      f.setTargetAtTime(base, t + 1.2, 1);
      this.padGain.gain.cancelScheduledValues(t);
      this.padGain.gain.setTargetAtTime(Math.min(0.7, this.spec.pad + 0.25), t, 0.3);
      this.padGain.gain.setTargetAtTime(this.spec.pad, t + 1.4, 1.2);
    }
    if (kind === 'flip') this.bell(t + 0.02, [62, 65, 69, 74][Math.floor(Math.random() * 4)]!, 0.22);
    if (kind === 'sting') {
      this.bell(t + 0.02, 50, 0.3);
      this.whoosh(t);
    }
  }

  stop() {
    clearInterval(this.timer);
    const t = this.ctx.currentTime;
    this.music.gain.cancelScheduledValues(t);
    this.music.gain.setTargetAtTime(0.0001, t, 0.5);
    const ctx = this.ctx;
    setTimeout(() => void ctx.close().catch(() => undefined), 2500);
  }

  private cutoff() {
    return this.spec.cutoff * (1 + this.tension * 0.9);
  }

  private applyCutoff(tc: number) {
    this.droneFilter.frequency.setTargetAtTime(this.cutoff(), this.ctx.currentTime, tc);
  }

  /** Called every 100 ms: queues whatever falls in the next half second. */
  private schedule() {
    const now = this.ctx.currentTime;
    const sp = this.spec;
    if (sp.pad > 0 && this.nextChord < now + LOOKAHEAD) {
      const chord = sp.chords[this.chordIx % sp.chords.length]!;
      this.voices.forEach((v, i) => {
        const f = mtof(chord[i % chord.length]! + (i >= chord.length ? 12 : 0));
        v.a.frequency.setTargetAtTime(f, this.nextChord, 0.9);
        v.b.frequency.setTargetAtTime(f, this.nextChord, 0.9);
      });
      this.chordIx++;
      this.nextChord = Math.max(this.nextChord + sp.chordSecs, now);
    }
    if (sp.pulse) {
      const [lo, hi] = sp.pulse.bpm;
      const bpm = lo + (hi - lo) * this.tension;
      if (this.nextBeat < now) this.nextBeat = now + 0.05; // after a stall (a background tab), don't burst
      while (this.nextBeat < now + LOOKAHEAD) {
        if (sp.pulse.kind === 'heart') this.heartbeat(this.nextBeat);
        else this.tick(this.nextBeat, this.beatN % 4 === 0);
        this.beatN++;
        this.nextBeat += 60 / bpm;
      }
    } else {
      this.nextBeat = now + 0.5;
    }
    if (sp.bells && this.nextBell && this.nextBell < now + LOOKAHEAD) {
      const notes = sp.bellNotes ?? DARK_BELLS;
      this.bell(Math.max(this.nextBell, now), notes[Math.floor(Math.random() * notes.length)]!, 0.12);
      this.nextBell = Math.max(this.nextBell, now) + sp.bells * (0.5 + Math.random());
    }
  }

  private thump(t: number, g: number) {
    const o = this.ctx.createOscillator();
    const e = this.ctx.createGain();
    o.frequency.setValueAtTime(85, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.14);
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(g, t + 0.012);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    o.connect(e).connect(this.music);
    o.start(t);
    o.stop(t + 0.32);
  }

  private heartbeat(t: number) {
    const g = 0.5 + this.tension * 0.3;
    this.thump(t, g);
    this.thump(t + 0.24, g * 0.62);
  }

  private tick(t: number, accent: boolean) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = accent ? 1800 : 2800;
    bp.Q.value = 8;
    const e = this.ctx.createGain();
    const g = (accent ? 0.5 : 0.32) * (0.7 + this.tension * 0.5);
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(g, t + 0.003);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    src.connect(bp).connect(e).connect(this.music);
    src.start(t, Math.random() * 1.5, 0.08);
    if (accent) this.thump(t, 0.22);
  }

  /** A cold bell: inharmonic partials, each decaying at its own rate, mostly into the reverb. */
  private bell(t: number, midi: number, g: number) {
    const f = mtof(midi);
    const dest = send(this.ctx, this.reverb, 1);
    const dry = this.ctx.createGain();
    dry.gain.value = 0.35;
    dry.connect(this.music);
    for (const [ratio, amp, decay] of [
      [1, 1, 4],
      [2.76, 0.45, 2.4],
      [5.4, 0.22, 1.4],
      [8.93, 0.1, 0.9],
    ] as const) {
      const o = this.ctx.createOscillator();
      o.frequency.value = f * ratio;
      const e = this.ctx.createGain();
      e.gain.setValueAtTime(0.0001, t);
      e.gain.exponentialRampToValueAtTime(g * amp, t + 0.006);
      e.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      o.connect(e);
      e.connect(dest);
      e.connect(dry);
      o.start(t);
      o.stop(t + decay + 0.1);
    }
  }

  /** A breath of air rising and falling: someone walks into the room. */
  private whoosh(t: number) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2;
    bp.frequency.setValueAtTime(300, t);
    bp.frequency.exponentialRampToValueAtTime(1400, t + 0.6);
    bp.frequency.exponentialRampToValueAtTime(400, t + 1.4);
    const e = this.ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(0.18, t + 0.5);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
    src.connect(bp).connect(e);
    e.connect(this.music);
    e.connect(send(this.ctx, this.reverb, 0.6));
    src.start(t, 0, 1.6);
  }
}

function send(ctx: AudioContext, reverb: ConvolverNode, amount: number) {
  const g = ctx.createGain();
  g.gain.value = amount;
  g.connect(reverb);
  return g;
}

function impulse(ctx: AudioContext, seconds: number, decay: number) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

let engine: Engine | null = null;

function safely(fn: () => void) {
  try {
    fn();
  } catch {
    // music is a nicety; never break the game for it
  }
}

export const score = {
  /** Starts the score (or wakes it). Call from a tap or after one: browsers block audio until then. */
  start(volume: number) {
    if (typeof window === 'undefined') return;
    safely(() => {
      if (engine) engine.resume();
      else engine = new Engine(volume);
    });
  },
  stop() {
    safely(() => engine?.stop());
    engine = null;
  },
  setVolume: (v: number) => safely(() => engine?.setVolume(v)),
  setMood: (m: Mood) => safely(() => engine?.setMood(m)),
  setTension: (x: number) => safely(() => engine?.setTension(x)),
  hit: (k: Hit) => safely(() => engine?.hit(k)),
  /** Public game events that mark a moment in the music. */
  forEvent(type: string) {
    switch (type) {
      case 'VOTE_REVEALED':
      case 'ENDGAME_CHOICE_REVEALED':
        return score.hit('swell');
      case 'PLAYER_BANISHED':
      case 'ROLE_REVEALED':
      case 'GAME_FINISHED':
        return score.hit('drop');
      case 'MORNING_GATHERING':
        return score.hit('sting');
    }
  },
};

const KEY = 'traitors:music';
/** Music volume on this screen, 0–1 (0 = music off, effects still play). */
export const musicPref = {
  get(): number {
    if (typeof window === 'undefined') return 0.6;
    const v = Number(window.localStorage.getItem(KEY));
    return window.localStorage.getItem(KEY) === null || Number.isNaN(v) ? 0.6 : Math.max(0, Math.min(1, v));
  },
  set: (v: number) => window.localStorage.setItem(KEY, String(v)),
};
