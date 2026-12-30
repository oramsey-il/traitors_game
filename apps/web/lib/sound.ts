'use client';

/**
 * Synthesised sound effects (section 13.2), no audio files needed.
 * Opt-in: nothing plays until the user turns sound on, and browsers only
 * allow audio after a tap, which that toggle provides.
 *
 * Every cue is driven by a public event, so every phone in the room (and the table)
 * plays the same thing: a sound can never single out a traitor.
 */

type Note = { f: number; t: number; d: number; type?: OscillatorType; g?: number };

/** Small, simple cues: a few notes each. */
const CUES: Record<string, Note[]> = {
  message: [{ f: 880, t: 0, d: 0.08, g: 0.12 }],
  buzz: [
    { f: 180, t: 0, d: 0.12, type: 'square', g: 0.12 },
    { f: 180, t: 0.18, d: 0.12, type: 'square', g: 0.12 },
  ],
};

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let hall: ConvolverNode | null = null;
let noise: AudioBuffer | null = null;

/** The shared audio graph: a gentle compressor, and a hall reverb for the big moments. */
function audio(): { ctx: AudioContext; out: GainNode; hall: ConvolverNode; noise: AudioBuffer } {
  if (!ctx) {
    ctx = new AudioContext();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 5;
    comp.connect(ctx.destination);
    out = ctx.createGain();
    out.gain.value = 0.6;
    out.connect(comp);
    hall = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 3);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.8);
    }
    hall.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.45;
    hall.connect(wet).connect(out);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const nd = noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return { ctx, out: out!, hall: hall!, noise: noise! };
}

/** Routes a voice to the speakers, with some of it into the hall. */
function voice(g: GainNode, wet: number) {
  const a = audio();
  g.connect(a.out);
  if (wet > 0) {
    const s = a.ctx.createGain();
    s.gain.value = wet;
    g.connect(s).connect(a.hall);
  }
}

function notes(list: Note[]) {
  const { ctx } = audio();
  const start = ctx.currentTime + 0.02;
  for (const n of list) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = n.type ?? 'sine';
    osc.frequency.value = n.f;
    const peak = n.g ?? 0.25;
    gain.gain.setValueAtTime(0.0001, start + n.t);
    gain.gain.exponentialRampToValueAtTime(peak, start + n.t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + n.t + n.d);
    osc.connect(gain);
    voice(gain, 0);
    osc.start(start + n.t);
    osc.stop(start + n.t + n.d + 0.05);
  }
}

/**
 * A big drum: a pitched membrane that drops in pitch, a slap of filtered noise for the
 * attack, and a long tail in the hall. `size` 0–1 sets depth and length.
 */
function drum(t: number, size = 0.7, level = 0.9) {
  const { ctx, noise } = audio();
  const body = ctx.createOscillator();
  const bg = ctx.createGain();
  const top = 70 + 70 * (1 - size);
  body.frequency.setValueAtTime(top * 1.8, t);
  body.frequency.exponentialRampToValueAtTime(top, t + 0.04);
  body.frequency.exponentialRampToValueAtTime(top * 0.55, t + 0.6 + size * 0.6);
  const len = 0.9 + size * 1.4;
  bg.gain.setValueAtTime(0.0001, t);
  bg.gain.exponentialRampToValueAtTime(level, t + 0.006);
  bg.gain.exponentialRampToValueAtTime(0.0001, t + len);
  body.connect(bg);
  voice(bg, 0.5);
  body.start(t);
  body.stop(t + len + 0.1);
  // the skin
  const slap = ctx.createBufferSource();
  slap.buffer = noise;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 900;
  const sg = ctx.createGain();
  sg.gain.setValueAtTime(0.0001, t);
  sg.gain.exponentialRampToValueAtTime(level * 0.55, t + 0.003);
  sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
  slap.connect(lp).connect(sg);
  voice(sg, 0.6);
  slap.start(t, 0, 0.2);
}

/** A sustained, string-like chord that swells in and fades: the "key" after a drum. */
function chord(t: number, midis: number[], dur = 4, level = 0.16, bright = 1400) {
  const { ctx } = audio();
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.setValueAtTime(bright * 0.4, t);
  filt.frequency.linearRampToValueAtTime(bright, t + dur * 0.35);
  filt.frequency.linearRampToValueAtTime(bright * 0.3, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(level, t + Math.min(0.9, dur * 0.25));
  g.gain.setValueAtTime(level, t + dur * 0.55);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  filt.connect(g);
  voice(g, 0.9);
  for (const m of midis) {
    for (const det of [-6, 5]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.detune.value = det;
      o.frequency.value = mtof(m);
      const vg = ctx.createGain();
      vg.gain.value = 1 / midis.length;
      o.connect(vg).connect(filt);
      o.start(t);
      o.stop(t + dur + 0.1);
    }
  }
}

/** A deep, low bell: the step changing. Calm, not bright. */
function gong(t: number, midi = 38, level = 0.22) {
  const { ctx } = audio();
  const f = mtof(midi);
  for (const [ratio, amp, decay] of [
    [1, 1, 3.5],
    [2.0, 0.4, 2.5],
    [2.76, 0.3, 1.8],
    [5.4, 0.08, 0.9],
  ] as const) {
    const o = ctx.createOscillator();
    o.frequency.value = f * ratio;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level * amp, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    o.connect(g);
    voice(g, 0.7);
    o.start(t);
    o.stop(t + decay + 0.1);
  }
}

/** A soft knock as a survivor walks in for breakfast. */
function knock(t: number) {
  const { ctx } = audio();
  const o = ctx.createOscillator();
  o.type = 'triangle';
  o.frequency.setValueAtTime(220, t);
  o.frequency.exponentialRampToValueAtTime(150, t + 0.12);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.3, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  o.connect(g);
  voice(g, 0.3);
  o.start(t);
  o.stop(t + 0.35);
}

// D minor and D major, voiced low and wide.
const MINOR = [38, 50, 57, 62, 65];
const MAJOR = [38, 50, 57, 62, 66, 69];
const DREAD = [38, 50, 51, 57]; // root, minor second above: the vote's sting

/**
 * A vote is revealed: a heavy hit and a dissonant low stab. Each vote lands a little
 * harder than the one before, so the reveal builds.
 */
function voteHit(index = 0, total = 1) {
  const { ctx } = audio();
  const t = ctx.currentTime + 0.02;
  const build = total > 1 ? Math.min(1, index / (total - 1)) : 1;
  drum(t, 0.55 + build * 0.35, 0.6 + build * 0.35);
  chord(t + 0.01, DREAD.map((m) => m + Math.round(build * 2)), 1.6 + build, 0.08 + build * 0.06, 700 + build * 600);
}

/** Banished: one heavy drum, then silence for the last words. */
function banished() {
  const { ctx } = audio();
  drum(ctx.currentTime + 0.02, 1, 1);
}

/** The banished player's role. Faithful: a grave second drum and a minor chord. Traitor: a triumphant roll and a major chord. */
function unmasked(role: string | undefined) {
  const { ctx } = audio();
  const t = ctx.currentTime + 0.02;
  if (role === 'traitor') {
    // the roll: quick hits building to a big one
    [0, 0.14, 0.28, 0.42].forEach((d, i) => drum(t + d, 0.35 + i * 0.05, 0.45 + i * 0.08));
    drum(t + 0.62, 0.9, 1);
    chord(t + 0.66, MAJOR, 5.5, 0.2, 2600);
    gong(t + 0.66, 62, 0.12);
  } else {
    drum(t, 1, 1);
    chord(t + 0.55, MINOR, 6, 0.18, 1100);
  }
}

/** A morning: something warm and higher, the day returning. */
function morning() {
  const { ctx } = audio();
  const t = ctx.currentTime + 0.02;
  gong(t, 62, 0.14);
  gong(t + 0.35, 69, 0.1);
}

/** The end: one great drum and a low held chord, neither side's colour yet (the roles are about to be revealed). */
function finished() {
  const { ctx } = audio();
  const t = ctx.currentTime + 0.02;
  drum(t, 1, 1);
  chord(t + 0.4, [38, 45, 50, 57], 5, 0.16, 900);
}

function play(name: string) {
  if (typeof window === 'undefined') return;
  try {
    const { ctx } = audio();
    const t = ctx.currentTime + 0.02;
    if (CUES[name]) return notes(CUES[name]!);
    switch (name) {
      case 'step':
        return gong(t);
      case 'reveal':
        return voteHit();
      case 'banish':
        return banished();
      case 'unmask':
        return unmasked('faithful');
      case 'unmask-traitor':
        return unmasked('traitor');
      case 'gather':
        return knock(t);
      case 'morning':
        return morning();
      case 'night':
        return gong(t, 33, 0.25);
      case 'win':
        return finished();
      case 'shortlist':
        drum(t, 0.9, 0.9);
        return chord(t + 0.5, DREAD, 4, 0.12, 900);
    }
  } catch {
    // audio is a nicety; never break the game for it
  }
}

/** Map public game events to cues. Only events the viewer received are passed in. */
function forEvent(type: string, payload: Record<string, unknown> = {}) {
  try {
    switch (type) {
      case 'STEP_OPENED':
        return play('step');
      case 'VOTE_REVEALED':
        return voteHit(Number(payload.index ?? 0), Number(payload.total ?? 1));
      case 'PLAYER_BANISHED':
        // In one go (no theatre) the role comes with the banishment: drum, then the verdict.
        if (typeof payload.role === 'string') {
          banished();
          return setTimeout(() => unmasked(payload.role as string), 1400);
        }
        return banished();
      case 'ROLE_REVEALED':
        return unmasked(payload.role as string | undefined);
      case 'MORNING_GATHERING':
        return play('gather');
      case 'NIGHT_ENDED':
        return play('night');
      case 'MORNING_ANNOUNCEMENT':
        return play('morning');
      case 'SYNC_BUZZ':
        return play('buzz');
      case 'SHORTLIST_SET':
        return play('shortlist');
      case 'GAME_FINISHED':
        return play('win');
    }
  } catch {
    // never break the game for a sound
  }
}

export const sfx = { play, forEvent };

const KEY = 'traitors:sound';
export const soundPref = {
  get: () => typeof window !== 'undefined' && window.localStorage.getItem(KEY) === '1',
  set: (on: boolean) => window.localStorage.setItem(KEY, on ? '1' : '0'),
};
