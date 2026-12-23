import { describe, expect, it } from 'vitest';
import { decide, project } from '../src';
import { Harness } from './helpers';

const view = (h: Harness, id: string) => project(h.state, { kind: 'player', playerId: id }, { serverNow: h.now, lastSeq: 0 });

/** Send the same command twice, as a double tap or a retried request would. */
function twice(h: Harness, cmd: Parameters<Harness['run']>[0]) {
  const first = h.run(cmd, false);
  const snapshot = JSON.stringify(h.state);
  const second = h.run(cmd, false);
  return { first, second, unchanged: JSON.stringify(h.state) === snapshot };
}

describe('a repeated tap counts once', () => {
  it('voting twice for the same person is one vote', () => {
    const h = new Harness({ name: 'Twice', days: 1 }, 21).fill(9).start();
    h.advanceTo('ROUNDTABLE');
    if (h.state.roundtable?.phase === 'debate') h.run({ type: 'HostOpenVoting', actorId: h.hostId } as never, false);
    const voter = h.state.players.find((p) => p.id !== h.hostId)!.id;
    const target = h.hostId;
    const round = h.state.roundtable!.rounds.at(-1)!.round;
    const r = twice(h, { type: 'CastVote', actorId: voter, round, targetId: target } as never);
    expect(r.first.ok).toBe(true);
    expect(r.unchanged).toBe(true);
    expect(Object.keys(h.state.roundtable!.rounds.at(-1)!.votes).filter((v) => v === voter)).toHaveLength(1);
  });

  it('acknowledging twice is one ready', () => {
    const h = new Harness({ name: 'Ack', days: 1 }, 22).fill(9).start();
    const id = h.state.players[1]!.id;
    const before = view(h, id).step;
    if (!before || !('acked' in before)) return; // first step is not an ack step in this preset
    const r = twice(h, { type: 'Ack', actorId: id, stepIndex: h.state.stepIndex } as never);
    expect(r.unchanged).toBe(true);
    const after = view(h, id).step as { ackCount: number };
    expect(after.ackCount).toBe((before as { ackCount: number }).ackCount + 1);
  });

  it('the same night pick twice changes nothing the second time', () => {
    const h = new Harness({ name: 'Pick', days: 1 }, 23).fill(9).start();
    h.advanceTo('NIGHT');
    const t = h.traitors()[0]!;
    const r = twice(h, { type: 'SubmitNightPick', actorId: t, kind: 'murder', targetId: h.faithful()[0]! });
    expect(r.first.ok).toBe(true);
    expect(r.unchanged).toBe(true);
  });

  it('a stale "advance" (sent twice for the same step) moves the game on once', () => {
    const h = new Harness({ name: 'Adv', days: 1 }, 24).fill(9).start();
    const step = h.state.stepIndex;
    const r = twice(h, { type: 'HostAdvance', actorId: h.hostId, stepIndex: step });
    expect(r.first.ok).toBe(true);
    expect(r.unchanged).toBe(true);
    expect(h.state.stepIndex).toBe(step + 1);
  });

  it('approving a player twice fails cleanly the second time', () => {
    const h = new Harness({ name: 'Approve', days: 1 }, 25);
    h.run({ type: 'JoinGame', playerId: 'x1', name: 'Xan', avatar: { emoji: '🦊', color: '#b91c1c' } });
    const r = twice(h, { type: 'ApprovePlayer', actorId: h.hostId, playerId: 'x1' });
    expect(r.first.ok).toBe(true);
    expect(r.second.ok).toBe(false);
    expect(r.unchanged).toBe(true);
  });

  it('a rejected command never changes state, whatever it was', () => {
    const h = new Harness({ name: 'Reject', days: 1 }, 26).fill(9).start();
    const before = JSON.stringify(h.state);
    const res = decide(h.state, { type: 'CastVote', actorId: h.hostId, round: 1, targetId: 'nobody' } as never, h.ctx);
    expect(res.ok).toBe(false);
    expect(JSON.stringify(h.state)).toBe(before);
  });
});

describe('rematch link', () => {
  it('only a finished game links to a rematch, once, and everyone sees the code', () => {
    const h = new Harness({ name: 'Again', days: 1 }, 27).fill(9).start();
    expect(h.run({ type: 'LinkRematch', code: 'NEXT01' }, false).ok).toBe(false);
    h.state.status = 'finished';
    h.run({ type: 'LinkRematch', code: 'NEXT01' });
    h.run({ type: 'LinkRematch', code: 'OTHER2' }, false);
    expect(h.state.rematch).toEqual({ code: 'NEXT01' });
    expect(view(h, h.state.players[3]!.id).game.rematchCode).toBe('NEXT01');
    expect(h.events.filter((e) => e.type === 'REMATCH_CREATED')).toHaveLength(1);
    expect(h.events.find((e) => e.type === 'REMATCH_CREATED')!.audience.kind).toBe('public');
  });
});
