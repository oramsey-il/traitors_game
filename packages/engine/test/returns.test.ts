import { describe, expect, it } from 'vitest';
import { type GameConfigInput, project } from '../src';
import { Harness } from './helpers';
import { simulateGame } from './simulate';

/** The NYE evening for 7: three missions and round tables, night 2 through dinner, the knock at the door. */
const nye = (extra: Partial<GameConfigInput> = {}) =>
  ({
    name: 'NYE',
    days: 1,
    rehearsal: { enabled: false, speed: 1 },
    theatre: true,
    recruitment: { mode: 'last_traitor' },
    traitors: { count: 2 },
    singleDay: { rounds: 2, openingMiniGames: 1, dinnerNight: 2, returns: true },
    ...extra,
  }) as GameConfigInput;

const view = (h: Harness, id: string) => project(h.state, { kind: 'player', playerId: id }, { serverNow: h.now, lastSeq: 0 });

/** At a round table: everyone votes `target` out, and the banished player reveals who they were. */
function banish(h: Harness, target: string) {
  h.advanceTo('ROUNDTABLE');
  if (h.state.roundtable!.phase === 'briefing') h.advance();
  if (h.state.roundtable!.phase === 'debate') h.advance();
  const alive = h.alive();
  const other = alive.find((id) => id !== target)!;
  for (const id of alive) h.run({ type: 'CastVote', actorId: id, round: h.state.roundtable!.rounds.at(-1)!.round, targetId: id === target ? other : target });
  if (h.state.roundtable!.phase === 'awaiting_reveal') h.advance();
  h.completeReveal();
  if (h.state.roundtable!.phase === 'farewell') h.run({ type: 'RevealMyRole', actorId: target, stepIndex: h.state.stepIndex });
  expect(h.state.players.find((p) => p.id === target)!.status).toBe('banished');
}

/** Tonight the traitors murder `victim`; the night ends and breakfast reports it. */
function murder(h: Harness, victim: string) {
  h.advanceTo('NIGHT');
  for (const t of h.traitors()) h.run({ type: 'SubmitNightPick', actorId: t, kind: 'murder', targetId: victim });
  h.advance();
  for (let i = 0; i < 40 && h.state.morning && !h.state.morning.announced; i++) h.tick(5_000);
  expect(h.state.players.find((p) => p.id === victim)!.status).toBe('murdered');
}

describe('a knock at the door before dinner', () => {
  it('7 players, a murder on night 1: the Faithful banished and the Faithful murdered come back, and four reach the endgame', () => {
    const h = new Harness(nye(), 71).fill(7).start();
    const [f1, f2, f3] = h.faithful();
    banish(h, f1!);
    murder(h, f2!);
    banish(h, f3!);
    expect(h.alive()).toHaveLength(4);
    h.advanceTo('NIGHT');
    expect(h.state.night!.dinner).toBe(true);
    // Earliest eliminated first: the round-table-1 banishment, then the night-1 murder.
    expect(h.state.returned).toEqual({ stepIdx: h.state.stepIndex, ids: [f1, f2] });
    expect(h.alive()).toHaveLength(6);
    // With two traitors still in, a third would be half the table: both come back Faithful.
    expect(h.state.roles[f1!]!.role).toBe('faithful');
    expect(h.state.roles[f2!]!.role).toBe('faithful');
    expect(h.state.roles[f1!]!.returnedAtStep).toBe(h.state.stepIndex);
    // Everyone is told who came back; nobody is told their new roles.
    const ev = h.events.find((e) => e.type === 'GUESTS_RETURNED')!;
    expect(ev.audience).toEqual({ kind: 'public' });
    expect(ev.payload).toEqual({ stepIndex: h.state.stepIndex, playerIds: [f1, f2] });
    const v = view(h, f3!);
    expect(v.game.returned).toEqual({ stepIndex: h.state.stepIndex, playerIds: [f1, f2] });
    expect(v.players.find((p) => p.id === f1)!.publicStatus).toBe('alive');
    // The returners are players again: no longer ghosts.
    expect(view(h, f1!).me!.isGhost).toBe(false);
    expect(h.state.lastBuzz?.card).toBe('A knock at the door…');

    // Dinner murder, round table 3: four at the endgame.
    const victim = h.faithful()[0]!;
    murder(h, victim);
    banish(h, h.faithful()[0]!);
    h.advanceTo('ENDGAME_DECISION');
    expect(h.alive()).toHaveLength(4);
  });

  it('a returning Faithful turns traitor 1 time in 3 when the traitors are down to one, never both, and joins tonight', () => {
    const tally = { none: 0, first: 0, second: 0 };
    for (let seed = 1; seed <= 90; seed++) {
      const h = new Harness(nye(), 1000 + seed).fill(7).start();
      const [t1] = h.traitors();
      const [f1, f2] = h.faithful();
      banish(h, f1!);
      murder(h, f2!);
      banish(h, t1!); // the last traitor would have to recruit tonight
      h.advanceTo('NIGHT');
      expect(h.state.returned!.ids).toEqual([f1, f2]);
      const turned = [f1, f2].filter((id) => h.state.roles[id!]!.role === 'traitor');
      expect(turned.length).toBeLessThanOrEqual(1);
      if (turned.length === 0) {
        tally.none++;
        expect(h.state.night!.recruitOnly).toBe(true); // still alone: they recruit
      } else {
        tally[turned[0] === f1 ? 'first' : 'second']++;
        // A partner arrives: no forced recruitment, a murder instead, decided together.
        expect(h.state.night!.recruitOnly).toBeFalsy();
        const lair = view(h, turned[0]!).lair!;
        expect(lair.traitorIds).toContain(turned[0]);
        expect(lair.canAct).toBe(true);
        const told = h.events.find((e) => e.type === 'TRAITORS_REVEALED_TO_TRAITORS' && (e.payload as { returnedIds?: string[] }).returnedIds);
        expect(told!.audience.kind).toBe('role');
      }
    }
    // Each outcome about a third of the time.
    for (const n of Object.values(tally)) expect(n).toBeGreaterThan(15);
  });

  it('case (a): recruited on night 1, so the only ghost is the banished traitor; they come back, still a traitor', () => {
    const h = new Harness(nye(), 73).fill(7).start();
    const [t1, t2] = h.traitors();
    banish(h, t1!);
    h.advanceTo('NIGHT');
    expect(h.state.night!.recruitOnly).toBe(true);
    const target = h.faithful()[0]!;
    h.run({ type: 'SubmitNightPick', actorId: t2!, kind: 'recruit', targetId: target });
    const offer = h.state.offers.find((o) => o.targetId === target)!;
    h.run({ type: 'RespondRecruitOffer', actorId: target, offerId: offer.id, accept: true });
    banish(h, h.faithful()[0]!);
    expect(h.alive()).toHaveLength(5);
    h.advanceTo('NIGHT');
    // One Faithful ghost (round table 2) comes back before the banished traitor.
    expect(h.state.returned!.ids).toHaveLength(1);
    expect(h.state.roles[h.state.returned!.ids[0]!]!.originalRole).toBe('faithful');
    expect(h.alive()).toHaveLength(6);
  });

  it('a banished traitor who must come back returns a traitor, never a Faithful who has read the traitors’ chat', () => {
    // 7 players, 2 traitors. Both traitors are banished at round tables 1 and 2, with a recruit in between:
    // the ghosts are two traitors, and the table needs one back.
    const h = new Harness(nye(), 74).fill(7).start();
    const [t1, t2] = h.traitors();
    banish(h, t1!);
    h.advanceTo('NIGHT');
    const target = h.faithful()[0]!;
    h.run({ type: 'SubmitNightPick', actorId: t2!, kind: 'recruit', targetId: target });
    h.run({ type: 'RespondRecruitOffer', actorId: target, offerId: h.state.offers.find((o) => o.targetId === target)!.id, accept: true });
    banish(h, t2!);
    expect(h.alive()).toHaveLength(5);
    h.advanceTo('NIGHT');
    expect(h.state.returned!.ids).toEqual([t1]);
    expect(h.state.roles[t1!]!.role).toBe('traitor');
  });

  it('full 7-player NYE games with the knock keep every rule and leak nothing', () => {
    let knocked = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const r = simulateGame({ seed, players: 7, leakChecksEvery: 10, config: { ...nye(), rehearsal: { enabled: true, speed: 20 } } });
      expect(r.errors).toEqual([]);
      expect(r.finished).toBe(true);
      if (r.state.returned) knocked++;
      // Never two new traitors, and a returner's original role is kept for the fairness proof.
      const back = r.state.returned?.ids ?? [];
      expect(back.filter((id) => r.state.roles[id]!.role === 'traitor' && r.state.roles[id]!.originalRole === 'faithful' && !r.state.roles[id]!.recruitedAtStep).length).toBeLessThanOrEqual(1);
    }
    // Random bots often fail to banish or murder, so plenty are left and nobody needs to come back.
    expect(knocked).toBeGreaterThan(0);
  });

  it('nothing happens when the numbers are already enough, or the knock is switched off', () => {
    const big = new Harness(nye(), 75).fill(10).start();
    big.advanceTo('NIGHT');
    big.advance();
    big.advanceTo('NIGHT');
    expect(big.state.night!.dinner).toBe(true);
    expect(big.state.returned ?? null).toBeNull();

    const offCfg = nye({ singleDay: { rounds: 2, openingMiniGames: 1, dinnerNight: 2, returns: false } });
    // Without the knock, 7 players can't start this evening: only 3 would reach the final round table.
    const seven = new Harness(offCfg, 77).fill(7);
    expect((seven.run({ type: 'StartGame', actorId: seven.hostId }, false) as { error?: string }).error).toMatch(/Only 3 players/);
    const off = new Harness(offCfg, 76).fill(8).start();
    const [f1, f2, f3] = off.faithful();
    banish(off, f1!);
    murder(off, f2!);
    banish(off, f3!);
    off.advanceTo('NIGHT');
    expect(off.state.returned ?? null).toBeNull();
    expect(off.alive()).toHaveLength(5);
  });
});
