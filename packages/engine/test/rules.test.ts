import { describe, expect, it } from 'vitest';
import { project } from '../src';
import { Harness } from './helpers';

const oneDay = { name: 'Test', days: 1, rehearsal: { enabled: false, speed: 1 } } as const;

function toRoundtable(h: Harness) {
  h.advanceTo('ROUNDTABLE');
  expect(h.state.roundtable?.phase).toBe('voting');
}

describe('start and roles', () => {
  it('assigns the right number of traitors and tells traitors about each other', () => {
    const h = new Harness(oneDay).fill(9).start();
    expect(h.traitors()).toHaveLength(2);
    expect(h.state.commitment?.hash).toMatch(/^[0-9a-f]{64}$/);
    const t = h.traitors();
    const reveal = h.events.find((e) => e.type === 'TRAITORS_REVEALED_TO_TRAITORS')!;
    expect(reveal.audience).toEqual({ kind: 'role', role: 'traitor', ids: expect.arrayContaining(t) });
    expect(h.step.kind).toBe('INTRO');
  });

  it('refuses to start with too few players', () => {
    const h = new Harness(oneDay).fill(4);
    const res = h.run({ type: 'StartGame', actorId: 'p0' }, false);
    expect(res.ok).toBe(false);
  });

  it('only the host can start or advance', () => {
    const h = new Harness(oneDay).fill(9);
    expect(h.run({ type: 'StartGame', actorId: 'p1' }, false).ok).toBe(false);
    h.start();
    expect(h.run({ type: 'HostAdvance', actorId: 'p1', stepIndex: 0 }, false).ok).toBe(false);
  });

  it('a stale advance is a no-op', () => {
    const h = new Harness(oneDay).fill(9).start();
    h.advance();
    const before = h.state.stepIndex;
    h.run({ type: 'HostAdvance', actorId: 'p0', stepIndex: 0 });
    expect(h.state.stepIndex).toBe(before);
  });
});

describe('roundtable', () => {
  it('plurality banishes and reveals the role; reveal is paced', () => {
    const h = new Harness(oneDay, 3).fill(9).start();
    toRoundtable(h);
    const alive = h.alive();
    const victim = alive[1]!;
    for (const id of alive) {
      const target = id === victim ? alive[2]! : victim;
      h.run({ type: 'CastVote', actorId: id, round: 1, targetId: target });
    }
    // auto-closed when everyone voted, awaiting the host's reveal
    expect(h.state.roundtable!.phase).toBe('awaiting_reveal');
    // No vote targets are visible before the reveal
    const view = project(h.state, { kind: 'player', playerId: alive[3]! }, { serverNow: h.now, lastSeq: 0 });
    expect(view.step && 'rounds' in view.step ? view.step.rounds[0]!.revealed : null).toEqual([]);
    h.run({ type: 'StartReveal', actorId: 'p0' });
    expect(h.state.roundtable!.phase).toBe('revealing');
    h.tick(1500);
    expect(h.state.roundtable!.rounds[0]!.revealShown).toBe(1);
    h.completeReveal();
    expect(h.state.roundtable!.phase).toBe('done');
    expect(h.state.players.find((p) => p.id === victim)!.status).toBe('banished');
    const banished = h.events.find((e) => e.type === 'PLAYER_BANISHED')!;
    expect(banished.payload.role).toBe(h.state.roles[victim]!.role);
  });

  it('tie → revote among tied only → second tie → random', () => {
    const h = new Harness({ ...oneDay, endgame: { onAllTraitorsEliminated: 'continue_games_only' } }, 5).fill(8).start();
    toRoundtable(h);
    const [a, b, ...rest] = h.alive();
    // 8 voters: 4 for a, 4 for b
    const voters = h.alive();
    voters.forEach((id, i) => {
      let target = i % 2 === 0 ? a! : b!;
      if (target === id) target = target === a ? b! : a!;
      h.run({ type: 'CastVote', actorId: id, round: 1, targetId: target });
    });
    const tally = h.state.roundtable!.rounds[0]!.tally!;
    expect(tally[a!]).toBe(tally[b!]);
    h.run({ type: 'StartReveal', actorId: 'p0' });
    h.completeReveal();
    const rt = h.state.roundtable!;
    expect(rt.rounds).toHaveLength(2);
    expect(rt.rounds[1]!.allowedTargets?.sort()).toEqual([a, b].sort());
    expect(rt.phase).toBe('voting');
    // Cannot vote for a non-tied player in the revote
    expect(h.run({ type: 'CastVote', actorId: a!, round: 2, targetId: rest[0]! }, false).ok).toBe(false);
    // Tied players cannot vote for themselves
    expect(h.run({ type: 'CastVote', actorId: a!, round: 2, targetId: a! }, false).ok).toBe(false);
    voters.forEach((id, i) => {
      let target = i % 2 === 0 ? a! : b!;
      if (target === id) target = target === a ? b! : a!;
      h.run({ type: 'CastVote', actorId: id, round: 2, targetId: target });
    });
    h.run({ type: 'StartReveal', actorId: 'p0' });
    h.completeReveal();
    expect(h.events.some((e) => e.type === 'RANDOM_TIEBREAK')).toBe(true);
    const out = h.state.roundtable!.outcome!;
    expect(out.method).toBe('random');
    expect([a, b]).toContain(out.banishedId);
  });

  it('ghosts cannot vote', () => {
    const h = new Harness(oneDay, 7).fill(9).start();
    toRoundtable(h);
    const alive = h.alive();
    const victim = alive[4]!;
    alive.forEach((id) => h.run({ type: 'CastVote', actorId: id, round: 1, targetId: id === victim ? alive[0]! : victim }));
    h.run({ type: 'StartReveal', actorId: 'p0' });
    h.completeReveal();
    h.advance(); // → NIGHT
    h.advanceTo('ROUNDTABLE');
    const res = h.run({ type: 'CastVote', actorId: victim, round: 1, targetId: h.alive()[0]! }, false);
    expect(res.ok).toBe(false);
  });

  it('the deadline closes voting and starts the reveal automatically', () => {
    const h = new Harness(oneDay, 9).fill(9).start();
    toRoundtable(h);
    const alive = h.alive();
    h.run({ type: 'CastVote', actorId: alive[0]!, round: 1, targetId: alive[1]! });
    h.tick(16 * 60_000);
    expect(['revealing', 'done']).toContain(h.state.roundtable!.phase);
    h.completeReveal();
    expect(h.state.roundtable!.outcome!.banishedId).toBe(alive[1]);
  });
});

describe('night', () => {
  function toNight(seed: number, players = 9) {
    const h = new Harness(oneDay, seed).fill(players).start();
    h.advanceTo('NIGHT');
    return h;
  }

  it('murder requires unanimous traitors', () => {
    const h = toNight(11);
    const [t1, t2] = h.traitors();
    const [f1, f2] = h.faithful();
    h.run({ type: 'SubmitNightPick', actorId: t1!, kind: 'murder', targetId: f1! });
    h.run({ type: 'SubmitNightPick', actorId: t2!, kind: 'murder', targetId: f2! });
    h.advance(); // → MORNING
    expect(h.step.kind).toBe('MORNING');
    expect(h.state.morning!.victimId).toBeNull();
    expect(h.events.filter((e) => e.type === 'MORNING_ANNOUNCEMENT').at(-1)!.payload.victimId).toBeNull();
  });

  it('agreement murders; role hidden by default', () => {
    const h = toNight(12);
    const [t1, t2] = h.traitors();
    const [f1] = h.faithful();
    h.run({ type: 'SubmitNightPick', actorId: t1!, kind: 'murder', targetId: f1! });
    h.run({ type: 'SubmitNightPick', actorId: t2!, kind: 'murder', targetId: f1! });
    // Nothing happens early
    expect(h.state.players.find((p) => p.id === f1)!.status).toBe('alive');
    h.advance();
    expect(h.state.players.find((p) => p.id === f1)!.status).toBe('murdered');
    const ann = h.events.filter((e) => e.type === 'MORNING_ANNOUNCEMENT').at(-1)!;
    expect(ann.payload).toMatchObject({ victimId: f1, role: null });
  });

  it('traitors cannot target traitors; faithful cannot pick', () => {
    const h = toNight(13);
    const [t1, t2] = h.traitors();
    const [f1] = h.faithful();
    expect(h.run({ type: 'SubmitNightPick', actorId: t1!, kind: 'murder', targetId: t2! }, false).ok).toBe(false);
    expect(h.run({ type: 'SubmitNightPick', actorId: f1!, kind: 'murder', targetId: t1! }, false).ok).toBe(false);
  });

  it('night does not auto-close when traitors agree (timing never leaks)', () => {
    const h = toNight(14);
    const [t1, t2] = h.traitors();
    const [f1] = h.faithful();
    h.run({ type: 'SubmitNightPick', actorId: t1!, kind: 'murder', targetId: f1! });
    h.run({ type: 'SubmitNightPick', actorId: t2!, kind: 'murder', targetId: f1! });
    expect(h.step.kind).toBe('NIGHT');
    h.tick(7 * 60_000);
    expect(h.step.kind).toBe('NIGHT');
    h.tick(2 * 60_000); // nights last 8 minutes
    expect(h.step.kind).toBe('MORNING');
  });

  it('recruitment on the last night: offer, accept, join the traitors', () => {
    const h = new Harness(oneDay, 15).fill(9).start();
    // Go to the second night (recruitment night for 1-day, R = 2)
    h.advanceTo('NIGHT');
    h.advance();
    h.advanceTo('NIGHT');
    expect(h.state.night!.recruitEnabled).toBe(true);
    const [t1, t2] = h.traitors();
    const [f1, f2] = h.faithful();
    for (const t of [t1!, t2!]) {
      h.run({ type: 'SubmitNightPick', actorId: t, kind: 'murder', targetId: f1! });
      h.run({ type: 'SubmitNightPick', actorId: t, kind: 'recruit', targetId: f2! });
    }
    h.advance();
    const offer = h.state.offers.find((o) => o.targetId === f2)!;
    expect(offer.status).toBe('pending');
    const offered = h.events.find((e) => e.type === 'RECRUIT_OFFERED')!;
    expect(offered.audience).toEqual({ kind: 'players', ids: [f2] });
    // Only the target sees the offer
    const other = project(h.state, { kind: 'player', playerId: h.faithful().find((x) => x !== f2)! }, { serverNow: h.now, lastSeq: 0 });
    expect(other.me!.pendingOffer).toBeNull();
    const mine = project(h.state, { kind: 'player', playerId: f2! }, { serverNow: h.now, lastSeq: 0 });
    expect(mine.me!.pendingOffer?.id).toBe(offer.id);
    h.run({ type: 'RespondRecruitOffer', actorId: f2!, offerId: offer.id, accept: true });
    expect(h.state.roles[f2!]!.role).toBe('traitor');
    expect(h.state.roles[f2!]!.originalRole).toBe('faithful');
    const after = project(h.state, { kind: 'player', playerId: f2! }, { serverNow: h.now, lastSeq: 0 });
    expect(after.traitors?.sort()).toEqual([t1, t2, f2].sort());
  });

  it('an unanswered offer expires as a decline', () => {
    const h = new Harness(oneDay, 16).fill(9).start();
    h.advanceTo('NIGHT');
    h.advance();
    h.advanceTo('NIGHT');
    const [t1, t2] = h.traitors();
    const [, f2] = h.faithful();
    for (const t of [t1!, t2!]) h.run({ type: 'SubmitNightPick', actorId: t, kind: 'recruit', targetId: f2! });
    h.advance();
    h.tick(11 * 60_000);
    expect(h.state.offers[0]!.status).toBe('expired');
    expect(h.state.roles[f2!]!.role).toBe('faithful');
  });
});

describe('endings', () => {
  it('banishing every traitor ends the game with a faithful win', () => {
    const h = new Harness({ ...oneDay, traitors: { count: 1 } }, 21).fill(9).start();
    h.advanceTo('ROUNDTABLE');
    const [t] = h.traitors();
    for (const id of h.alive()) h.run({ type: 'CastVote', actorId: id, round: 1, targetId: id === t ? h.faithful()[0]! : t! });
    h.run({ type: 'StartReveal', actorId: 'p0' });
    h.completeReveal();
    expect(h.state.status).toBe('finished');
    expect(h.state.outcome!.winner).toBe('faithful');
    expect(h.step.kind).toBe('FINALE');
  });

  it('continue_games_only skips the rest of the roundtables and nights', () => {
    const h = new Harness({ ...oneDay, traitors: { count: 1 }, endgame: { onAllTraitorsEliminated: 'continue_games_only' } }, 22).fill(9).start();
    h.advanceTo('ROUNDTABLE');
    const [t] = h.traitors();
    for (const id of h.alive()) h.run({ type: 'CastVote', actorId: id, round: 1, targetId: id === t ? h.faithful()[0]! : t! });
    h.run({ type: 'StartReveal', actorId: 'p0' });
    h.completeReveal();
    expect(h.state.status).toBe('running');
    h.advance();
    expect(h.step.kind).toBe('MINIGAME');
    while (h.state.status === 'running') h.advance();
    expect(h.state.outcome!.winner).toBe('faithful');
    expect(h.state.steps.filter((s) => s.kind === 'NIGHT').every((s) => s.status === 'skipped')).toBe(true);
  });

  it('endgame: all END finishes; the winning side’s survivors are listed', () => {
    const h = new Harness(oneDay, 23).fill(9).start();
    h.advanceTo('ENDGAME_DECISION');
    for (const id of h.alive()) h.run({ type: 'CastEndgameVote', actorId: id, choice: 'END' });
    expect(h.state.endgame!.result!.decision).toBe('end');
    h.advance();
    expect(h.state.status).toBe('finished');
    const winners = h.state.outcome!.winner === 'traitors' ? h.traitors() : h.faithful();
    expect(h.state.outcome!.winners.slice().sort()).toEqual(winners.sort());
  });

  it('endgame: CONTINUE goes straight to another round table (no mission); loops are capped', () => {
    const h = new Harness({ ...oneDay, endgame: { maxExtraLoops: 1 } }, 24).fill(9).start();
    h.advanceTo('ENDGAME_DECISION');
    const n = h.state.steps.length;
    h.run({ type: 'CastEndgameVote', actorId: h.alive()[0]!, choice: 'CONTINUE' });
    h.advance(); // close the vote
    h.advance(); // resolve → loop
    expect(h.state.steps.length).toBe(n + 2);
    expect(h.step.kind).toBe('ROUNDTABLE');
    expect(h.state.steps.slice(n).map((x) => x.kind)).toEqual(['ROUNDTABLE', 'ENDGAME_DECISION']);
    h.advanceTo('ENDGAME_DECISION');
    h.advance();
    h.advance();
    expect(h.state.status).toBe('finished');
    expect(h.state.outcome!.reason).toBe('safety_stop');
  });
});

describe('host controls', () => {
  it('pause freezes deadlines and resume shifts them', () => {
    const h = new Harness(oneDay, 31).fill(9).start();
    const closes = new Date(h.state.stepClosesAt!).getTime();
    h.run({ type: 'HostPause', actorId: 'p0' });
    h.tick(60 * 60_000);
    expect(h.step.kind).toBe('INTRO');
    h.run({ type: 'HostResume', actorId: 'p0' });
    expect(new Date(h.state.stepClosesAt!).getTime()).toBe(closes + 60 * 60_000);
  });

  it('extend pushes the deadline', () => {
    const h = new Harness(oneDay, 32).fill(9).start();
    const closes = new Date(h.state.stepClosesAt!).getTime();
    h.run({ type: 'HostExtend', actorId: 'p0', minutes: 15 });
    expect(new Date(h.state.stepClosesAt!).getTime()).toBe(closes + 15 * 60_000);
  });

  it('host-driven multi-day uses template times', () => {
    const h = new Harness({ name: 'NYE', days: 4, schedule: { startDate: '2026-12-28' } }, 33, new Date('2026-12-28T09:00:00Z')).fill(9).start();
    // INTRO closes at day-1 gameOpens 10:00 London (= 10:00Z in winter)
    expect(h.state.stepClosesAt).toBe('2026-12-28T10:00:00.000Z');
    h.advanceTo('NIGHT');
    expect(h.state.stepClosesAt).toBe('2026-12-30T08:30:00.000Z');
  });
});
