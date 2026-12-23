import { describe, expect, it } from 'vitest';
import { project, seededRng } from '../src';
import { Harness } from './helpers';
import { perturb, simulateGame } from './simulate';

const view = (h: Harness, id: string | null) =>
  project(h.state, id ? { kind: 'player', playerId: id } : { kind: 'table' }, { serverNow: h.now, lastSeq: 0 });

/** A 1-day game whose missions are the host-judged challenge, so tests can pick the winner. */
const challengeGame = (seed: number, extra: Record<string, unknown> = {}) =>
  new Harness({ name: 'Adv', days: 1, miniGames: { pool: ['challenge'], shuffle: false }, ...extra }, seed).fill(9).start();

/** Close voting and play out the reveal; returns false on a tie revote. */
function finishVote(h: Harness) {
  for (let i = 0; i < 20; i++) {
    const rt = h.state.roundtable!;
    if (rt.phase === 'done') return true;
    if (rt.rounds.length > 1) return false;
    if (rt.phase === 'revealing') h.completeReveal();
    else h.advance();
  }
  return h.state.roundtable!.phase === 'done';
}

/** Host marks the first team as the winner and the rest as losers. */
function judge(h: Harness, winnerIdx = 0) {
  const teams = h.state.minigame!.teams;
  teams.forEach((t, i) => h.run({ type: 'MiniGameAction', actorId: h.hostId, action: { type: 'result', teamId: t.id, won: i === winnerIdx } }));
  return teams[winnerIdx]!;
}

describe('secret missions', () => {
  it('everyone gets one at the first mission, at the same moment, and sees only their own', () => {
    const h = challengeGame(1);
    h.advanceTo('MINIGAME');
    const tasks = h.state.secretTasks!;
    expect(new Set(tasks.map((t) => t.playerId))).toEqual(new Set(h.alive()));
    for (const id of h.alive()) {
      const mine = view(h, id).secretMissions!;
      expect(mine).toHaveLength(1);
      expect(mine[0]!.text).toBe(tasks.find((t) => t.playerId === id)!.text);
      expect(Object.keys(mine[0]!).sort()).toEqual(['checkAt', 'id', 'reward', 'status', 'text']);
    }
    expect(view(h, null).secretMissions).toBeNull();
    const assigned = h.events.filter((e) => e.type === 'SECRET_MISSION_ASSIGNED');
    expect(assigned.every((e) => e.audience.kind === 'players' && e.audience.ids.length === 1)).toBe(true);
    expect(h.events.some((e) => e.type === 'SECRET_MISSIONS_DEALT' && e.audience.kind === 'public')).toBe(true);
  });

  it('every player gets at least one and at most two over a whole game', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const r = simulateGame({ seed, players: 10, config: { name: 'Count', days: 4, rehearsal: { enabled: true, speed: 30 } } });
      expect(r.errors).toEqual([]);
      const counts = new Map<string, number>();
      for (const t of r.state.secretTasks ?? []) counts.set(t.playerId, (counts.get(t.playerId) ?? 0) + 1);
      const plan = r.state.secretPlan ?? {};
      for (const id of Object.keys(plan)) {
        expect(plan[id]!.length).toBeGreaterThanOrEqual(1);
        expect(plan[id]!.length).toBeLessThanOrEqual(2);
      }
      for (const n of counts.values()) expect(n).toBeLessThanOrEqual(2);
      if (r.state.missionDeals) expect(counts.size).toBe(Object.keys(plan).length);
    }
  });

  it('a "vote for X" mission is checked at the round table; a Faithful earns a true clue, a traitor shield intel', () => {
    for (const seed of [3, 4, 5, 6, 7]) {
      const h = challengeGame(seed);
      h.advanceTo('MINIGAME');
      judge(h);
      const faithful = h.faithful()[0]!;
      const traitor = h.traitors()[0]!;
      const target = h.alive().find((id) => id !== faithful && id !== traitor)!;
      for (const id of [faithful, traitor]) {
        const t = h.state.secretTasks!.find((x) => x.playerId === id)!;
        Object.assign(t, { kind: 'vote_for', targetId: target, checkAt: 'ROUNDTABLE', status: 'active', text: 'Vote for them.' });
      }
      h.advanceTo('ROUNDTABLE');
      // Everyone else votes out a scapegoat, so the mission holders survive the table.
      const scapegoat = h.alive().find((id) => ![faithful, traitor, target].includes(id))!;
      for (const id of h.alive()) {
        const pick = id === faithful || id === traitor ? target : id === scapegoat ? target : scapegoat;
        h.run({ type: 'CastVote', actorId: id, round: 1, targetId: pick });
      }
      if (!finishVote(h)) continue; // a tie revote: not what this test is about
      h.advance(); // close the round table
      const ft = h.state.secretTasks!.find((x) => x.playerId === faithful)!;
      const tt = h.state.secretTasks!.find((x) => x.playerId === traitor)!;
      expect(ft.status).toBe('succeeded');
      expect(tt.status).toBe('succeeded');
      expect(ft.reward).toMatch(/^Clue: /);
      expect(tt.reward).toMatch(/^Intel: /);
      // The clue is true.
      const traitors = h.traitors();
      const names = (ids: string[]) => ids.map((id) => h.state.players.find((p) => p.id === id)!.name);
      if (ft.reward!.includes('voted for')) {
        const votes = h.state.roundtable!.rounds[0]!.votes;
        const named = h.state.players.find((p) => ft.reward!.includes(`voted for ${p.name} `))!;
        expect(traitors.some((t) => votes[t] === named.id)).toBe(true);
      } else if (ft.reward!.includes('At least one of')) {
        expect(names(traitors).some((n) => ft.reward!.includes(n))).toBe(true);
      } else {
        const team = h.state.minigame!.teams.find((t) => ft.reward!.includes(t.name))!;
        expect(team.memberIds.some((id) => traitors.includes(id))).toBe(true);
      }
      // Results go only to their owner.
      for (const e of h.events.filter((e) => e.type === 'SECRET_MISSION_RESOLVED')) expect(e.audience.kind === 'players' && e.audience.ids.length === 1).toBe(true);
      return;
    }
    throw new Error('every seed tied');
  });

  it('a failed mission gives nothing; dead players fail', () => {
    const h = challengeGame(8);
    h.advanceTo('MINIGAME');
    const id = h.faithful()[0]!;
    const t = h.state.secretTasks!.find((x) => x.playerId === id)!;
    Object.assign(t, { kind: 'few_votes', targetId: null, checkAt: 'ROUNDTABLE' });
    judge(h);
    h.advanceTo('ROUNDTABLE');
    for (const v of h.alive()) if (v !== id) h.run({ type: 'CastVote', actorId: v, round: 1, targetId: id });
    finishVote(h);
    h.advance();
    const after = h.state.secretTasks!.find((x) => x.playerId === id)!;
    expect(after.status).toBe('failed');
    expect(after.reward).toBeNull();
  });

  it('can be switched off', () => {
    const h = challengeGame(9, { advantages: { secretMissions: false } });
    h.advanceTo('MINIGAME');
    expect(h.state.secretTasks ?? []).toHaveLength(0);
  });
});

describe('mission shields', () => {
  it('one random living member of the winning team gets a secret shield', () => {
    const h = challengeGame(11);
    h.advanceTo('MINIGAME');
    const team = judge(h, 1);
    expect(h.state.minigame!.result!.winnerTeamId).toBe(team.id);
    expect(h.state.shields).toHaveLength(1);
    const holder = h.state.shields![0]!.playerId;
    expect(team.memberIds).toContain(holder);
    for (const id of h.alive()) expect(view(h, id).myShield).toBe(id === holder);
    expect(view(h, null).myShield).toBe(false);
    const granted = h.events.filter((e) => e.type === 'SHIELD_GRANTED');
    expect(granted).toHaveLength(1);
    expect(granted[0]!.audience).toMatchObject({ kind: 'players', ids: [holder] });
    expect(h.events.find((e) => e.type === 'SHIELD_AWARDED')!.payload).toEqual({ stepIndex: h.state.minigame!.stepIdx, teamId: team.id });
  });

  it('no team succeeds: no shield', () => {
    const h = challengeGame(12);
    h.advanceTo('MINIGAME');
    for (const t of h.state.minigame!.teams) h.run({ type: 'MiniGameAction', actorId: h.hostId, action: { type: 'result', teamId: t.id, won: false } });
    expect(h.state.minigame!.result!.winnerTeamId).toBeNull();
    expect(h.state.shields ?? []).toHaveLength(0);
  });

  it('blocks the murder; the morning looks like any quiet night; only traitors learn why; shields expire', () => {
    for (const seed of [13, 14, 15, 16, 17, 18]) {
      const h = challengeGame(seed);
      h.advanceTo('MINIGAME');
      judge(h);
      const holder = h.state.shields![0]!.playerId;
      if (h.state.roles[holder]!.role === 'traitor') continue; // traitors cannot be murdered anyway
      h.advanceTo('NIGHT');
      for (const t of h.traitors()) h.run({ type: 'SubmitNightPick', actorId: t, kind: 'murder', targetId: holder });
      h.advance();
      expect(h.state.players.find((p) => p.id === holder)!.status).toBe('alive');
      expect(h.state.morning!.victimId).toBeNull();
      expect(h.state.shields).toEqual([]);
      const blocked = h.events.filter((e) => e.type === 'MURDER_BLOCKED');
      expect(blocked).toHaveLength(1);
      expect(blocked[0]!.audience.kind).toBe('role');
      expect(view(h, h.traitors()[0]!).lair!.lastBlocked).toEqual({ targetId: holder });
      expect(view(h, holder).lair).toBeNull();
      expect(view(h, holder).myShield).toBe(false);
      // The public morning is identical in shape to a no-agreement night.
      expect(h.events.filter((e) => e.type === 'MORNING_ANNOUNCEMENT').at(-1)!.payload).toMatchObject({ victimId: null });
      return;
    }
    throw new Error('every shield went to a traitor');
  });

  it('can be switched off', () => {
    const h = challengeGame(19, { advantages: { shields: false } });
    h.advanceTo('MINIGAME');
    judge(h);
    expect(h.state.shields ?? []).toHaveLength(0);
  });

  it('a perturbed shield, secret mission or blocked murder never changes anyone else’s view', () => {
    const h = challengeGame(20);
    h.advanceTo('MINIGAME');
    judge(h);
    const rng = seededRng(2);
    for (const id of [...h.alive(), null]) {
      const before = JSON.stringify(view(h, id));
      const p = perturb(h.state, id, rng);
      const after = JSON.stringify(project(p, id ? { kind: 'player', playerId: id } : { kind: 'table' }, { serverNow: h.now, lastSeq: 0 }));
      expect(after).toBe(before);
    }
  });
});
