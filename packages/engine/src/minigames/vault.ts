import { type Rng, pick, shuffle } from '../rng';
import type { Team } from '../state';
import type { MiniGameModule, ModuleEvent, ViewerInfo } from './types';

/**
 * The Vault (section 11.3.1). Each team opens a vault with an L-digit code.
 * Every member holds clues; together the true clues pin down a single code.
 * A saboteur on the team holds, for one of their clues, the true version and a
 * subtly false one, and chooses which to tell the team. A failed vault never
 * reveals its code, so nobody can work out afterwards whose clue was false.
 */

export type Clue =
  | { t: 'parity'; i: number; odd: boolean }
  | { t: 'gt'; i: number; k: number }
  | { t: 'lt'; i: number; k: number }
  | { t: 'sum'; i: number; j: number; s: number }
  | { t: 'cmp'; i: number; j: number }
  | { t: 'norep'; v: boolean }
  | { t: 'has'; d: number; v: boolean }
  | { t: 'total'; s: number };

const ORD = ['1st', '2nd', '3rd', '4th', '5th'];

export function evalClue(c: Clue, d: number[]): boolean {
  switch (c.t) {
    case 'parity':
      return d[c.i]! % 2 === (c.odd ? 1 : 0);
    case 'gt':
      return d[c.i]! > c.k;
    case 'lt':
      return d[c.i]! < c.k;
    case 'sum':
      return d[c.i]! + d[c.j]! === c.s;
    case 'cmp':
      return d[c.i]! > d[c.j]!;
    case 'norep':
      return new Set(d).size === d.length ? c.v : !c.v;
    case 'has':
      return d.includes(c.d) === c.v;
    case 'total':
      return d.reduce((a, b) => a + b, 0) === c.s;
  }
}

export function clueText(c: Clue): string {
  switch (c.t) {
    case 'parity':
      return `The ${ORD[c.i]} digit is ${c.odd ? 'odd' : 'even'}.`;
    case 'gt':
      return `The ${ORD[c.i]} digit is greater than ${c.k}.`;
    case 'lt':
      return `The ${ORD[c.i]} digit is less than ${c.k}.`;
    case 'sum':
      return `The ${ORD[c.i]} and ${ORD[c.j]} digits add up to ${c.s}.`;
    case 'cmp':
      return `The ${ORD[c.i]} digit is bigger than the ${ORD[c.j]} digit.`;
    case 'norep':
      return c.v ? 'No digit appears twice.' : 'At least one digit appears more than once.';
    case 'has':
      return c.v ? `The code contains a ${c.d}.` : `There is no ${c.d} anywhere in the code.`;
    case 'total':
      return `All the digits add up to ${c.s}.`;
  }
}

function allCodes(len: number): number[][] {
  const out: number[][] = [];
  const total = 10 ** len;
  for (let x = 0; x < total; x++) {
    const s = x.toString().padStart(len, '0');
    out.push([...s].map(Number));
  }
  return out;
}

function trueClues(code: number[], rng: Rng): Clue[] {
  const L = code.length;
  const pool: Clue[] = [];
  for (let i = 0; i < L; i++) {
    const d = code[i]!;
    pool.push({ t: 'parity', i, odd: d % 2 === 1 });
    const gts = [1, 2, 3, 4, 5, 6, 7].filter((k) => d > k);
    const lts = [2, 3, 4, 5, 6, 7, 8].filter((k) => d < k);
    if (gts.length) pool.push({ t: 'gt', i, k: pick(gts, rng) });
    if (lts.length) pool.push({ t: 'lt', i, k: pick(lts, rng) });
    for (let j = i + 1; j < L; j++) {
      pool.push({ t: 'sum', i, j, s: d + code[j]! });
      if (d !== code[j]) pool.push(d > code[j]! ? { t: 'cmp', i, j } : { t: 'cmp', i: j, j: i });
    }
  }
  pool.push({ t: 'norep', v: new Set(code).size === L });
  for (let x = 0; x <= 9; x++) pool.push({ t: 'has', d: x, v: code.includes(x) });
  pool.push({ t: 'total', s: code.reduce((a, b) => a + b, 0) });
  return shuffle(pool, rng);
}

/** Greedy, randomised selection of true clues until exactly one code fits. */
export function generateClues(code: number[], minClues: number, rng: Rng): Clue[] {
  let candidates = allCodes(code.length);
  const pool = trueClues(code, rng);
  const chosen: Clue[] = [];
  while (candidates.length > 1 && pool.length > 0) {
    const scored = pool.map((c, idx) => ({ idx, left: candidates.filter((d) => evalClue(c, d)).length }));
    const useful = scored.filter((s) => s.left < candidates.length).sort((a, b) => a.left - b.left);
    if (useful.length === 0) break;
    const choice = useful[rng.int(Math.min(3, useful.length))]!;
    const [clue] = pool.splice(choice.idx, 1);
    chosen.push(clue!);
    candidates = candidates.filter((d) => evalClue(clue!, d));
  }
  // Pad with redundant (still true) clues so every member holds at least one.
  while (chosen.length < minClues && pool.length > 0) chosen.push(pool.shift()!);
  return shuffle(chosen, rng);
}

/** A plausible-looking variant of a clue that is false for the real code. */
export function falsify(c: Clue, code: number[], others: Clue[], rng: Rng): Clue {
  const variants: Clue[] = [];
  switch (c.t) {
    case 'parity':
      variants.push({ ...c, odd: !c.odd });
      break;
    case 'gt':
      variants.push({ t: 'lt', i: c.i, k: c.k });
      break;
    case 'lt':
      variants.push({ t: 'gt', i: c.i, k: c.k });
      break;
    case 'sum':
      for (const delta of [-2, -1, 1, 2]) if (c.s + delta >= 0 && c.s + delta <= 18) variants.push({ ...c, s: c.s + delta });
      break;
    case 'cmp':
      variants.push({ t: 'cmp', i: c.j, j: c.i });
      break;
    case 'norep':
      variants.push({ t: 'norep', v: !c.v });
      break;
    case 'has':
      variants.push({ ...c, v: !c.v });
      break;
    case 'total':
      for (const delta of [-3, -2, -1, 1, 2, 3]) if (c.s + delta >= 0) variants.push({ t: 'total', s: c.s + delta });
      break;
  }
  const falseOnes = variants.filter((v) => !evalClue(v, code));
  if (falseOnes.length === 0) return c;
  // Prefer a lie that still leads the team to some (wrong) code rather than to a contradiction.
  const codes = allCodes(code.length);
  const misleading = falseOnes.filter((v) => codes.some((d) => evalClue(v, d) && others.every((o) => evalClue(o, d))));
  return pick(misleading.length ? misleading : falseOnes, rng);
}

interface VaultClue {
  holderId: string;
  clue: Clue;
  /** Legacy (games started before the choice): the holder's clue itself is the lie. */
  isFalse: boolean;
  /** A saboteur's false alternative to this (true) clue; they choose which to share. */
  alt?: Clue;
}

interface VaultTeam {
  code: string;
  clues: VaultClue[];
  guesses: Array<{ by: string; guess: string; correct: boolean; inPlace: number; at: string }>;
  attemptsLeft: number;
  solved: boolean;
  failed: boolean;
  /** When the vault opened (or the last attempt failed): the tiebreak between equal scores. */
  finishedAt?: string | null;
}

export interface VaultState {
  codeLength: number;
  attempts: number;
  successPot: number;
  failPenalty: number;
  teams: Record<string, VaultTeam>;
}

const teamOf = (teams: Team[], playerId: string) => teams.find((t) => t.memberIds.includes(playerId)) ?? null;

export const vault: MiniGameModule<VaultState> = {
  id: 'vault',
  name: 'The Vault',
  description:
    'Your team must crack a 4-digit code. Each of you holds private clues: read yours out in team chat, and together the true clues point to exactly one code. A traitor holds a true and a false version of one clue and chooses which to tell you. You have 3 attempts; every wrong guess costs points. If you fail, the code is never revealed.',
  tags: ['remote', 'in_person'],
  minPlayers: 2,
  maxPlayers: 20,
  durationMinutes: { multiDay: 8 * 60, singleDay: 15 },
  teamSizeRange: [2, 5],

  setup(ctx) {
    const codeLength = 4;
    const state: VaultState = { codeLength, attempts: 3, successPot: 30, failPenalty: 5, teams: {} };
    const byId = new Map(ctx.participants.map((p) => [p.playerId, p]));
    for (const team of ctx.teams) {
      const code = Array.from({ length: codeLength }, () => ctx.rng.int(10));
      const clues = generateClues(code, team.memberIds.length, ctx.rng);
      const holders = shuffle(team.memberIds, ctx.rng);
      const vc: VaultClue[] = clues.map((clue, i) => ({ holderId: holders[i % holders.length]!, clue, isFalse: false }));
      for (const memberId of team.memberIds) {
        if (!byId.get(memberId)?.canSabotage) continue;
        const mine = vc.filter((c) => c.holderId === memberId && !c.isFalse);
        if (mine.length === 0) continue;
        const target = pick(mine, ctx.rng);
        const others = vc.filter((c) => c !== target).map((c) => c.clue);
        const lie = falsify(target.clue, code, others, ctx.rng);
        if (lie !== target.clue) target.alt = lie;
      }
      state.teams[team.id] = { code: code.join(''), clues: vc, guesses: [], attemptsLeft: state.attempts, solved: false, failed: false };
    }
    return state;
  },

  playerView(state, viewer, teams) {
    const summary = teams.map((t) => {
      const vt = state.teams[t.id];
      return { teamId: t.id, solved: vt?.solved ?? false, failed: vt?.failed ?? false, attemptsLeft: vt?.attemptsLeft ?? 0 };
    });
    const team = viewer ? teamOf(teams, viewer.playerId) : null;
    const vt = team ? state.teams[team.id] : undefined;
    if (!viewer || !team || !vt) {
      return { codeLength: state.codeLength, teamId: null, myClues: [], clueChoice: null, sabotageNote: null, guesses: [], attemptsLeft: null, solved: null, failed: null, revealedCode: null, summary };
    }
    const mine = vt.clues.filter((c) => c.holderId === viewer.playerId);
    const holdsLie = mine.some((c) => c.isFalse);
    const choice = mine.find((c) => c.alt);
    return {
      codeLength: state.codeLength,
      teamId: team.id,
      myClues: mine.filter((c) => !c.alt).map((c) => clueText(c.clue)),
      clueChoice: choice?.alt ? { trueClue: clueText(choice.clue), falseClue: clueText(choice.alt) } : null,
      sabotageNote: choice
        ? 'You hold two versions of one clue. Tell your team whichever serves you: the false one sends them to the wrong code, but if they fail nobody will ever see the real code to check.'
        : holdsLie
          ? `${mine.length === 1 ? 'Your clue is' : 'One of your clues is'} a lie. Steer your team towards the wrong code without being caught.`
          : null,
      guesses: vt.guesses.map((g) => ({ by: g.by, guess: g.guess, correct: g.correct, inPlace: g.inPlace, at: g.at })),
      attemptsLeft: vt.attemptsLeft,
      solved: vt.solved,
      failed: vt.failed,
      // Only an opened vault shows its code: a failed one stays secret, so false clues cannot be traced.
      revealedCode: vt.solved ? vt.code : null,
      summary,
    };
  },

  handleAction(state, viewer, action, ctx) {
    const a = action as { type?: unknown; code?: unknown };
    if (a?.type !== 'guess' || typeof a.code !== 'string') return { error: 'Unknown action.' };
    if (!new RegExp(`^\\d{${state.codeLength}}$`).test(a.code)) return { error: `Enter ${state.codeLength} digits.` };
    const team = teamOf(ctx.teams, viewer.playerId);
    if (!team) return { error: 'You are not on a team.' };
    const vt = state.teams[team.id];
    if (!vt || vt.solved || vt.failed) return { error: 'This vault is closed.' };
    const next = structuredClone(state);
    const t = next.teams[team.id]!;
    const correct = a.code === t.code;
    const inPlace = [...a.code].filter((ch, i) => ch === t.code[i]).length;
    t.guesses.push({ by: viewer.playerId, guess: a.code, correct, inPlace, at: ctx.now.toISOString() });
    if (correct) t.solved = true;
    else {
      t.attemptsLeft -= 1;
      if (t.attemptsLeft <= 0) t.failed = true;
    }
    if (t.solved || t.failed) t.finishedAt = ctx.now.toISOString();
    const events: ModuleEvent[] = [
      {
        type: 'MINIGAME_UPDATED',
        audience: { kind: 'team', teamId: team.id, ids: team.memberIds },
        payload: { teamId: team.id, by: viewer.playerId, guess: a.code, correct, inPlace, attemptsLeft: t.attemptsLeft },
      },
    ];
    if (t.solved || t.failed)
      events.push({ type: 'MINIGAME_UPDATED', audience: { kind: 'public' }, payload: { teamId: team.id, solved: t.solved, failed: t.failed } });
    return { state: next, events };
  },

  isDone(state) {
    return Object.values(state.teams).every((t) => t.solved || t.failed);
  },

  result(state) {
    const teams = Object.entries(state.teams).map(([teamId, t]) => {
      const wrong = t.guesses.filter((g) => !g.correct).length;
      return { teamId, success: t.solved, score: (t.solved ? state.successPot : 0) - wrong * state.failPenalty, finishedAt: t.finishedAt ?? null };
    });
    return { teams };
  },

  botAction(state, viewer: ViewerInfo, rng) {
    for (const t of Object.values(state.teams)) {
      if (!t.clues.some((c) => c.holderId === viewer.playerId)) continue;
      if (t.solved || t.failed) return null;
      if (rng.int(3) !== 0) return null; // bots think before guessing
      const honest = !viewer.canSabotage && rng.int(2) === 0;
      const code = honest ? t.code : Array.from({ length: state.codeLength }, () => rng.int(10)).join('');
      return { type: 'guess', code };
    }
    return null;
  },
};
