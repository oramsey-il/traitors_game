import { describe, expect, it } from 'vitest';
import { seededRng } from '../src';
import { evalClue, falsify, generateClues, vault } from '../src/minigames/vault';

function solutions(clues: ReturnType<typeof generateClues>, len = 4) {
  const out: string[] = [];
  for (let x = 0; x < 10 ** len; x++) {
    const d = [...x.toString().padStart(len, '0')].map(Number);
    if (clues.every((c) => evalClue(c, d))) out.push(d.join(''));
  }
  return out;
}

describe('vault clue generator', () => {
  it('true clues pin down exactly the secret code', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rng = seededRng(seed);
      const code = Array.from({ length: 4 }, () => rng.int(10));
      const clues = generateClues(code, 3, rng);
      expect(clues.length).toBeGreaterThanOrEqual(3);
      expect(solutions(clues)).toEqual([code.join('')]);
    }
  });

  it('a falsified clue is false for the code', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rng = seededRng(seed);
      const code = Array.from({ length: 4 }, () => rng.int(10));
      const clues = generateClues(code, 3, rng);
      const lie = falsify(clues[0]!, code, clues.slice(1), rng);
      expect(evalClue(lie, code)).toBe(false);
    }
  });
});

describe('vault module', () => {
  const teams = [
    { id: 'tA', name: 'Ravens', memberIds: ['f1', 't1', 'f2'] },
    { id: 'tB', name: 'Wolves', memberIds: ['f3', 'f4'] },
  ];
  const participants = [
    { playerId: 'f1', name: 'F1', role: 'faithful' as const, isGhost: false, canSabotage: false },
    { playerId: 't1', name: 'T1', role: 'traitor' as const, isGhost: false, canSabotage: true },
    { playerId: 'f2', name: 'F2', role: 'faithful' as const, isGhost: false, canSabotage: false },
    { playerId: 'f3', name: 'F3', role: 'faithful' as const, isGhost: true, canSabotage: false },
    { playerId: 'f4', name: 'F4', role: 'faithful' as const, isGhost: false, canSabotage: false },
  ];

  it('gives the saboteur a true and a false clue to choose from, and tells only them', () => {
    const state = vault.setup({ participants, teams, rng: seededRng(4), now: new Date(), oneDay: true, usedContent: [] });
    const choices = state.teams.tA!.clues.filter((c) => c.alt);
    expect(choices.map((c) => c.holderId)).toEqual(['t1']);
    expect(state.teams.tA!.clues.some((c) => c.isFalse)).toBe(false);
    expect(state.teams.tB!.clues.some((c) => c.isFalse || c.alt)).toBe(false);
    const tView = vault.playerView(state, participants[1]!, teams) as { sabotageNote: string | null; clueChoice: { trueClue: string; falseClue: string } | null };
    const fView = vault.playerView(state, participants[0]!, teams) as Record<string, unknown>;
    expect(tView.sabotageNote).toBeTruthy();
    expect(tView.clueChoice?.trueClue).toBeTruthy();
    expect(tView.clueChoice?.falseClue).toBeTruthy();
    expect(tView.clueChoice!.trueClue).not.toBe(tView.clueChoice!.falseClue);
    expect(fView.sabotageNote).toBeNull();
    expect(fView.clueChoice).toBeNull();
    // Same shape for traitor and faithful
    expect(Object.keys(fView).sort()).toEqual(Object.keys(tView).sort());
    // A faithful view never contains the code, other holders' clues, or falsity flags
    const json = JSON.stringify(fView);
    expect(json).not.toContain(state.teams.tA!.code);
    expect(json).not.toContain('isFalse');
    for (const c of state.teams.tA!.clues.filter((c) => c.holderId !== 'f1')) expect(json).not.toContain(JSON.stringify(c.clue));
  });

  it('never reveals the code to a team that failed', () => {
    let state = vault.setup({ participants, teams, rng: seededRng(5), now: new Date(), oneDay: true, usedContent: [] });
    const ctx = { now: new Date(), rng: seededRng(1), teams };
    const code = state.teams.tA!.code;
    const wrongs = ['0000', '1111', '2222', '3333'].filter((c) => c.slice(0, code.length) !== code).map((c) => c.slice(0, code.length));
    for (let i = 0; i < 3; i++) {
      const r = vault.handleAction(state, participants[0]!, { type: 'guess', code: wrongs[i]! }, ctx);
      if ('error' in r) throw new Error(r.error);
      state = r.state;
    }
    expect(state.teams.tA!.failed).toBe(true);
    for (const p of participants) {
      const v = vault.playerView(state, p, teams) as { revealedCode: string | null };
      expect(v.revealedCode).toBeNull();
    }
  });

  it('guesses: right code solves, wrong codes use attempts and cost the pot', () => {
    let state = vault.setup({ participants, teams, rng: seededRng(5), now: new Date(), oneDay: true, usedContent: [] });
    const ctx = { now: new Date(), rng: seededRng(1), teams };
    const wrong = state.teams.tA!.code === '0000' ? '1111' : '0000';
    let res = vault.handleAction(state, participants[0]!, { type: 'guess', code: wrong }, ctx);
    if ('error' in res) throw new Error(res.error);
    state = res.state;
    expect(state.teams.tA!.attemptsLeft).toBe(2);
    res = vault.handleAction(state, participants[0]!, { type: 'guess', code: state.teams.tA!.code }, ctx);
    if ('error' in res) throw new Error(res.error);
    state = res.state;
    expect(state.teams.tA!.solved).toBe(true);
    expect(vault.isDone(state)).toBe(false);
    for (let i = 0; i < 3; i++) {
      const r = vault.handleAction(state, participants[4]!, { type: 'guess', code: state.teams.tB!.code === '9999' ? '8888' : '9999' }, ctx);
      if ('error' in r) throw new Error(r.error);
      state = r.state;
    }
    expect(state.teams.tB!.failed).toBe(true);
    expect(vault.isDone(state)).toBe(true);
    expect(vault.result(state).teams.find((t) => t.teamId === 'tB')!.score).toBe(-15);
  });
});
