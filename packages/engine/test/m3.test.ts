import { describe, expect, it } from 'vitest';
import { MINIGAMES, project, seededRng } from '../src';
import { Harness } from './helpers';
import { perturb, simulateGame } from './simulate';

const view = (h: Harness, id: string | null) =>
  project(h.state, id ? { kind: 'player', playerId: id } : { kind: 'table' }, { serverNow: h.now, lastSeq: 0 });

describe('buzz cards', () => {
  it('the host card reaches every phone and the table identically', () => {
    const h = new Harness({ name: 'Buzz', days: 4 }, 2).fill(9).start();
    h.run({ type: 'SyncBuzz', actorId: h.hostId, card: 'Look around the room.' });
    const cards = [...h.alive(), null].map((id) => JSON.stringify(view(h, id).game.buzz));
    expect(new Set(cards).size).toBe(1);
    expect(view(h, null).game.buzz?.card).toBe('Look around the room.');
  });
});

describe('in-person challenge', () => {
  const mod = MINIGAMES.challenge!;
  const teams = [
    { id: 'tA', name: 'Ravens', memberIds: ['h', 't1', 'f1'] },
    { id: 'tB', name: 'Wolves', memberIds: ['f2', 'f3'] },
  ];
  const P = (id: string, traitor = false, isHost = false) => ({ playerId: id, name: id, role: traitor ? ('traitor' as const) : ('faithful' as const), isGhost: false, canSabotage: traitor, isHost });
  const ps = [P('h', false, true), P('t1', true), P('f1'), P('f2'), P('f3')];

  it('only the host runs it; notes are private; winners score', () => {
    const rng = seededRng(1);
    const now = new Date();
    let st = mod.setup({ participants: ps, teams, rng, now, oneDay: true, usedContent: [] });
    const ctx = { now, rng, teams };
    expect('error' in mod.handleAction(st, ps[1]!, { type: 'start_timer' }, ctx)).toBe(true);
    const go = mod.handleAction(st, ps[0]!, { type: 'start_timer' }, ctx);
    if ('error' in go) throw new Error(go.error);
    st = go.state;
    const tView = mod.playerView(st, ps[1]!, teams) as { myNote: string; canJudge: boolean };
    const fView = mod.playerView(st, ps[2]!, teams) as { myNote: string };
    expect(tView.canJudge).toBe(false);
    expect(JSON.stringify(fView)).not.toContain(tView.myNote);
    for (const [teamId, won] of [['tA', true], ['tB', false]] as const) {
      const r = mod.handleAction(st, ps[0]!, { type: 'result', teamId, won }, ctx);
      if ('error' in r) throw new Error(r.error);
      st = r.state;
    }
    expect(mod.isDone(st)).toBe(true);
    expect(mod.result(st).teams).toEqual([
      { teamId: 'tA', success: true, score: 20, finishedAt: expect.any(String) },
      { teamId: 'tB', success: false, score: 0, finishedAt: expect.any(String) },
    ]);
  });

  it('full games with the challenge keep every invariant and leak nothing', () => {
    for (const seed of [11, 12, 13]) {
      const r = simulateGame({
        seed,
        players: 9,
        leakChecksEvery: 15,
        config: { name: 'IRL', days: 1, miniGames: { pool: ['challenge', 'quiz_relay'] }, rehearsal: { enabled: true, speed: 10 } },
      });
      expect(r.errors).toEqual([]);
      expect(r.finished).toBe(true);
      expect(r.state.secretTasks?.length ?? 0).toBeGreaterThan(0);
    }
  });
});

describe('live plan editor', () => {
  const tail = (h: Harness) => h.state.steps.slice(h.state.stepIndex + 1).map((s) => s.kind);
  const keepAll = (h: Harness) => h.state.steps.slice(h.state.stepIndex + 1).map((s) => ({ keep: s.idx }));

  it('lets the host add a round before the endgame and choose its mission', () => {
    const h = new Harness({ name: 'Edit', days: 1, singleDay: { rounds: 1 }, miniGames: { pool: ['vault'] } }, 1).fill(9).start();
    h.advanceTo('MINIGAME');
    const keep = keepAll(h);
    const endIdx = keep.length - 1;
    const steps = [
      ...keep.slice(0, endIdx),
      { kind: 'MINIGAME' as const, module: 'rare_finds' },
      { kind: 'ROUNDTABLE' as const },
      { kind: 'NIGHT' as const },
      { kind: 'MORNING' as const },
      keep[endIdx]!,
    ];
    const before = tail(h);
    h.run({ type: 'EditPlan', actorId: h.hostId, stepIndex: h.state.stepIndex, steps });
    expect(tail(h)).toEqual([...before.slice(0, -1), 'MINIGAME', 'ROUNDTABLE', 'NIGHT', 'MORNING', 'ENDGAME_DECISION']);
    const added = h.state.steps.filter((s) => s.module === 'rare_finds');
    expect(added).toHaveLength(1);
    expect(h.state.steps.map((s) => s.idx)).toEqual(h.state.steps.map((_, i) => i));
    expect(h.events.at(-1)!.type).toBe('PLAN_EDITED');
  });

  it('rejects broken plans, stale edits and non-hosts', () => {
    const h = new Harness({ name: 'Edit', days: 4 }, 2).fill(9).start();
    h.advanceTo('MINIGAME');
    const keep = keepAll(h);
    const at = h.state.stepIndex;
    // A night with no morning after it.
    expect(h.run({ type: 'EditPlan', actorId: h.hostId, stepIndex: at, steps: [...keep.slice(0, -1), { kind: 'NIGHT' }, keep.at(-1)!] }, false).ok).toBe(false);
    // Endgame not last.
    expect(h.run({ type: 'EditPlan', actorId: h.hostId, stepIndex: at, steps: [keep.at(-1)!, ...keep.slice(0, -1)] }, false).ok).toBe(false);
    expect(h.run({ type: 'EditPlan', actorId: h.hostId, stepIndex: at - 1, steps: keep }, false).ok).toBe(false);
    expect(h.run({ type: 'EditPlan', actorId: 'p1', stepIndex: at, steps: keep }, false).ok).toBe(false);
    // Too many nights for the players left.
    const many = Array.from({ length: 6 }, () => [{ kind: 'NIGHT' as const }, { kind: 'MORNING' as const }]).flat();
    const r = h.run({ type: 'EditPlan', actorId: h.hostId, stepIndex: at, steps: [...keep.slice(0, -1), ...many, keep.at(-1)!] }, false);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/left for the final round/);
  });

  it('can remove a round and the game still runs to the end', () => {
    const h = new Harness({ name: 'Edit', days: 1, singleDay: { rounds: 3 }, rehearsal: { enabled: true, speed: 60 } }, 3).fill(12).start();
    h.advanceTo('MINIGAME');
    const keep = h.state.steps.slice(h.state.stepIndex + 1);
    // Drop the second round's mission, round table, night and dawn.
    const secondMission = keep.findIndex((s) => s.kind === 'MINIGAME');
    const drop = new Set(keep.slice(secondMission, secondMission + 4).map((s) => s.idx));
    h.run({ type: 'EditPlan', actorId: h.hostId, stepIndex: h.state.stepIndex, steps: keep.filter((s) => !drop.has(s.idx)).map((s) => ({ keep: s.idx })) });
    for (let i = 0; i < 200 && h.state.status === 'running'; i++) {
      if (h.step.kind === 'ROUNDTABLE') h.finishRoundtableNoVotes();
      else h.advance();
    }
    expect(h.state.status).toBe('finished');
  });
});
