import { describe, expect, it } from 'vitest';
import { nextWakeAt, project } from '../src';
import { Harness } from './helpers';

const TWO_MIN = 120_000;

describe('recovering after the server was down', () => {
  it('a deadline missed by more than the threshold pauses the game instead of racing on', () => {
    const h = new Harness({ name: 'Down', days: 1 }, 11).fill(9).start();
    h.advanceTo('NIGHT');
    const victim = h.faithful()[0]!;
    for (const t of h.traitors()) h.run({ type: 'SubmitNightPick', actorId: t, kind: 'murder', targetId: victim });
    const step = h.state.stepIndex;
    const due = new Date(nextWakeAt(h.state)!).getTime();

    // The server comes back an hour after the night should have ended.
    h.now = new Date(due + 60 * 60_000);
    h.run({ type: 'RecoverAfterOutage', thresholdMs: TWO_MIN });
    expect(h.state.status).toBe('paused');
    expect(h.state.stepIndex).toBe(step);
    expect(h.events.at(-1)).toMatchObject({ type: 'GAME_PAUSED', audience: { kind: 'public' }, payload: { reason: 'outage' } });
    expect(project(h.state, { kind: 'player', playerId: h.hostId }, { serverNow: h.now, lastSeq: 0 }).game.pauseReason).toBe('outage');

    // Ticks while paused change nothing; the picks are kept.
    h.tick(10_000);
    expect(h.state.stepIndex).toBe(step);

    // The host resumes 5 minutes later: the night has one fresh minute, then the murder happens.
    h.now = new Date(h.now.getTime() + 5 * 60_000);
    h.run({ type: 'HostResume', actorId: h.hostId });
    expect(h.state.status).toBe('running');
    expect(h.state.pauseReason).toBeNull();
    expect(new Date(h.state.stepClosesAt!).getTime() - h.now.getTime()).toBe(60_000);
    h.tick(30_000);
    expect(h.state.stepIndex).toBe(step);
    h.tick(31_000);
    expect(h.state.players.find((p) => p.id === victim)!.status).toBe('murdered');
  });

  it('a short blip or a deadline still ahead changes nothing', () => {
    const h = new Harness({ name: 'Blip', days: 1 }, 12).fill(9).start();
    h.advanceTo('ROUNDTABLE');
    const before = JSON.stringify(h.state);
    h.run({ type: 'RecoverAfterOutage', thresholdMs: TWO_MIN });
    expect(JSON.stringify(h.state)).toBe(before);
    const due = new Date(nextWakeAt(h.state)!).getTime();
    h.now = new Date(due + 30_000);
    h.run({ type: 'RecoverAfterOutage', thresholdMs: TWO_MIN });
    expect(h.state.status).toBe('running');
  });

  it('a game the host paused stays paused, with its own reason', () => {
    const h = new Harness({ name: 'Held', days: 1 }, 13).fill(9).start();
    h.run({ type: 'HostPause', actorId: h.hostId });
    h.now = new Date(h.now.getTime() + 24 * 3600_000);
    h.run({ type: 'RecoverAfterOutage', thresholdMs: TWO_MIN });
    expect(h.state.pauseReason).toBe('host');
  });
});
