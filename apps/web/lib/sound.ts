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

let clip: Float32Array | null = null;
/** A soft clipping curve: drives the drum into harmonics that small speakers can actually play. */
function softClip(): Float32Array {
  if (!clip) {
    clip = new Float32Array(1024);
    for (let i = 0; i < clip.length; i++) {
      const x = (i / (clip.length - 1)) * 2 - 1;
      clip[i] = Math.tanh(x * 2.2) / Math.tanh(2.2);
    }
  }
  return clip;
}

/**
 * A big cinematic drum. Most of its weight sits where laptop and TV speakers can reproduce it:
 * a membrane sweeping down from about 170 Hz, driven through a soft clipper for harmonics; a thick
 * low-mid thud of filtered noise; a crack on top; a sub tail for big speakers; and a long hall.
 * `size` 0–1 sets depth and length, `level` the loudness.
 */
function drum(t: number, size = 0.8, level = 1) {
  const { ctx, noise } = audio();
  const len = 1.1 + size * 1.9;
  const low = 58 - size * 10;
  // the membrane, driven
  const drive = ctx.createGain();
  drive.gain.value = 3;
  const shaper = ctx.createWaveShaper();
  shaper.curve = softClip() as Float32Array<ArrayBuffer>;
  shaper.oversample = '2x';
  const body = ctx.createGain();
  body.gain.setValueAtTime(0.0001, t);
  body.gain.exponentialRampToValueAtTime(level * 0.55, t + 0.004);
  body.gain.exponentialRampToValueAtTime(level * 0.25, t + 0.18);
  body.gain.exponentialRampToValueAtTime(0.0001, t + len);
  drive.connect(shaper).connect(body);
  voice(body, 0.55);
  for (const [type, mult, amt] of [
    ['sine', 1, 1],
    ['triangle', 1.52, 0.45],
  ] as const) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(175 * mult, t);
    o.frequency.exponentialRampToValueAtTime(95 * mult, t + 0.06);
    o.frequency.exponentialRampToValueAtTime(low * mult, t + 0.5 + size * 0.5);
    const g = ctx.createGain();
    g.gain.value = amt;
    o.connect(g).connect(drive);
    o.start(t);
    o.stop(t + len + 0.1);
  }
  // the thud: the skin's low-mid weight
  const thud = ctx.createBufferSource();
  thud.buffer = noise;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(220, t);
  bp.frequency.exponentialRampToValueAtTime(110, t + 0.3);
  bp.Q.value = 1.1;
  const tg = ctx.createGain();
  tg.gain.setValueAtTime(0.0001, t);
  tg.gain.exponentialRampToValueAtTime(level * 0.9, t + 0.003);
  tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.35 + size * 0.25);
  thud.connect(bp).connect(tg);
  voice(tg, 0.7);
  thud.start(t, 0, 0.7);
  // the crack of the stick
  const crack = ctx.createBufferSource();
  crack.buffer = noise;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 1600;
  const cg = ctx.createGain();
  cg.gain.setValueAtTime(0.0001, t);
  cg.gain.exponentialRampToValueAtTime(level * 0.35, t + 0.002);
  cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  crack.connect(hp).connect(cg);
  voice(cg, 0.4);
  crack.start(t, 0.3, 0.08);
  // the sub tail, for speakers that can play it
  const sub = ctx.createOscillator();
  sub.frequency.setValueAtTime(low, t);
  sub.frequency.exponentialRampToValueAtTime(low * 0.8, t + len);
  const sg = ctx.createGain();
  sg.gain.setValueAtTime(0.0001, t);
  sg.gain.exponentialRampToValueAtTime(level * 0.35, t + 0.02);
  sg.gain.exponentialRampToValueAtTime(0.0001, t + len * 1.2);
  sub.connect(sg);
  voice(sg, 0.2);
  sub.start(t);
  sub.stop(t + len * 1.2 + 0.1);
}

/** A low brass-like stab under a vote: the filter snaps open then closes. */
function stab(t: number, midis: number[], level: number) {
  const { ctx } = audio();
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.Q.value = 2;
  f.frequency.setValueAtTime(200, t);
  f.frequency.exponentialRampToValueAtTime(1800, t + 0.05);
  f.frequency.exponentialRampToValueAtTime(300, t + 1.2);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(level, t + 0.03);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
  f.connect(g);
  voice(g, 0.8);
  for (const m of midis) {
    for (const det of [-8, 8]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.detune.value = det;
      o.frequency.value = mtof(m);
      const vg = ctx.createGain();
      vg.gain.value = 1 / midis.length;
      o.connect(vg).connect(f);
      o.start(t);
      o.stop(t + 1.9);
    }
  }
}

/** Three heavy knocks on an old wooden door. */
function knocks(t: number) {
  const { ctx, noise } = audio();
  [0, 0.42, 0.84].forEach((d, i) => {
    const at = t + d;
    const lvl = 0.9 - i * 0.05;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(190, at);
    o.frequency.exponentialRampToValueAtTime(120, at + 0.08);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, at);
    og.gain.exponentialRampToValueAtTime(lvl * 0.7, at + 0.003);
    og.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
    o.connect(og);
    voice(og, 0.6);
    o.start(at);
    o.stop(at + 0.25);
    const n = ctx.createBufferSource();
    n.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 520;
    bp.Q.value = 2.5;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, at);
    ng.gain.exponentialRampToValueAtTime(lvl, at + 0.002);
    ng.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
    n.connect(bp).connect(ng);
    voice(ng, 0.7);
    n.start(at, i * 0.1, 0.15);
  });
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
  drum(t, 0.75 + build * 0.25, 0.75 + build * 0.25);
  stab(t + 0.005, DREAD.map((m) => m + Math.round(build * 2)), 0.1 + build * 0.08);
  // the last vote lands twice
  if (build >= 1 && total > 1) drum(t + 0.32, 1, 0.9);
}

/** Banished: one great drum, then silence for the last words. */
function banished() {
  const { ctx } = audio();
  const t = ctx.currentTime + 0.02;
  drum(t, 1, 1);
  drum(t + 0.03, 0.9, 0.5); // a second skin, for width
}

/** The banished player's role. Faithful: two grave drums and a minor chord. Traitor: a gathering roll, a great drum and a major chord. */
function unmasked(role: string | undefined) {
  const { ctx } = audio();
  const t = ctx.currentTime + 0.02;
  if (role === 'traitor') {
    // the roll: hits closing in, building to a great one
    [0, 0.22, 0.4, 0.54, 0.65, 0.74, 0.82].forEach((d, i) => drum(t + d, 0.5 + i * 0.05, 0.45 + i * 0.07));
    drum(t + 1.0, 1, 1);
    drum(t + 1.03, 0.9, 0.55);
    chord(t + 1.05, MAJOR, 6, 0.22, 2600);
    gong(t + 1.05, 62, 0.14);
  } else {
    drum(t, 1, 1);
    drum(t + 0.75, 1, 1);
    drum(t + 0.78, 0.9, 0.5);
    chord(t + 0.85, MINOR, 6.5, 0.2, 1100);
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
      case 'knock':
        knocks(t);
        return chord(t + 1.4, [38, 45, 50, 53], 5, 0.12, 900);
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
      case 'GUESTS_RETURNED':
        return play('knock');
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
