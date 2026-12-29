import { describe, expect, it } from 'vitest';
import { type GameState, MINIGAMES, missionWinner, project, seededRng } from '../src';
import { DATED } from '../src/content/dated';
import { median, yearPoints } from '../src/minigames/yearguess';
import { Harness } from './helpers';
import { simulateGame } from './simulate';

const ctxFor = (seed = 1) => ({ now: new Date(), rng: seededRng(seed), sha256: (x: string) => x });

function briefed(extra: Record<string, unknown> = {}, players = 6, seed = 1) {
  return new Harness({ name: 'Brief', days: 1, briefings: true, miniGames: { pool: ['quiz_relay'], shuffle: false }, ...extra }, seed).fill(players).start();
}

describe('launch pages (briefings)', () => {
  it('a mission waits on its briefing with the clock stopped, refuses moves, and starts when everyone is ready', () => {
    const h = briefed();
    h.advanceTo('MINIGAME');
    // advanceTo stops on arrival, so the briefing is still up.
    expect(h.state.minigame!.phase).toBe('briefing');
    expect(h.state.minigame!.state).toBeNull();
    expect(h.state.stepClosesAt).toBeNull();
    const me = h.state.minigame!.teams[0]!.memberIds[0]!;
    expect(h.run({ type: 'MiniGameAction', actorId: me, action: { type: 'answer', option: 0 } }, false).ok).toBe(false);

    const view = project(h.state, { kind: 'player', playerId: me }, { serverNow: h.now, lastSeq: 0 });
    const step = view.step as { kind: string; phase: string; briefing: { requiredIds: string[] }; view: unknown; prize: string; ordinal: number };
    expect(step.phase).toBe('briefing');
    expect(step.view).toBeNull();
    expect(step.ordinal).toBe(1);
    expect(step.briefing.requiredIds.length).toBe(6);

    const ids = h.state.minigame!.teams.flatMap((t) => t.memberIds);
    for (const id of ids.slice(0, -1)) h.run({ type: 'Ack', actorId: id, stepIndex: h.state.stepIndex });
    expect(h.state.minigame!.phase).toBe('briefing');
    h.run({ type: 'Ack', actorId: ids.at(-1)!, stepIndex: h.state.stepIndex });
    expect(h.state.minigame!.phase).toBe('live');
    expect(h.state.minigame!.state).not.toBeNull();
    expect(h.state.stepClosesAt).not.toBeNull();
    expect(h.run({ type: 'MiniGameAction', actorId: me, action: { type: 'answer', option: 0 } }).ok).toBe(true);
  });

  it('the host can start a mission before everyone is ready; an inactive player is not waited for', () => {
    const h = briefed();
    h.advanceTo('MINIGAME');
    h.advance();
    expect(h.state.minigame!.phase).toBe('live');

    const h2 = briefed({}, 6, 2);
    h2.advanceTo('MINIGAME');
    const ids = h2.state.minigame!.teams.flatMap((t) => t.memberIds);
    const absent = ids.find((id) => id !== h2.hostId)!;
    for (const id of ids.filter((x) => x !== absent)) h2.run({ type: 'Ack', actorId: id, stepIndex: h2.state.stepIndex });
    expect(h2.state.minigame!.phase).toBe('briefing');
    h2.run({ type: 'SetInactive', actorId: h2.hostId, playerId: absent, inactive: true });
    expect(h2.state.minigame!.phase).toBe('live');
  });

  it('a round table opens on its briefing, then goes straight to voting when everyone is ready', () => {
    const h = briefed();
    h.advanceTo('ROUNDTABLE');
    expect(h.state.roundtable!.phase).toBe('briefing');
    const view = project(h.state, { kind: 'player', playerId: 'p1' }, { serverNow: h.now, lastSeq: 0 });
    const step = view.step as { ordinal: number; isFinal: boolean; endgameNext: boolean };
    expect(step.ordinal).toBe(1);
    expect(step.isFinal).toBe(false);
    expect(h.run({ type: 'CastVote', actorId: 'p1', round: 1, targetId: 'p2' }, false).ok).toBe(false);
    for (const id of h.alive()) h.run({ type: 'Ack', actorId: id, stepIndex: h.state.stepIndex });
    expect(h.state.roundtable!.phase).toBe('voting');
    expect(h.run({ type: 'CastVote', actorId: 'p1', round: 1, targetId: 'p2' }).ok).toBe(true);
  });

  it('scheduled games end the briefing by themselves', () => {
    const h = new Harness({ name: 'Sched', days: 4, briefings: true }, 3).fill(9).start();
    for (let i = 0; i < 40 && h.step.kind !== 'MINIGAME'; i++) {
      h.run({ type: 'HostSkip', actorId: h.hostId, stepIndex: h.state.stepIndex });
    }
    expect(h.state.minigame!.phase).toBe('briefing');
    const ends = h.state.minigame!.briefingEndsAt!;
    expect(ends).toBeTruthy();
    h.now = new Date(new Date(ends).getTime() + 1000);
    h.tick();
    expect(h.state.minigame!.phase).toBe('live');
  });

  it('full bot games with briefings and the shortlist keep every invariant and leak nothing', () => {
    for (const [seed, days, players] of [
      [21, 1, 6],
      [22, 1, 9],
      [23, 4, 10],
      [24, 1, 14],
    ] as const) {
      const r = simulateGame({ seed, players, config: { name: 'Tweaks', days, rehearsal: { enabled: true, speed: 30 } } });
      expect(r.errors).toEqual([]);
      expect(r.state.status).toBe('finished');
    }
  });
});

describe('mission tiebreak', () => {
  it('equal scores go to the team that finished first; a dead heat is drawn', () => {
    const t = (id: string, score: number, at: string | null) => ({ teamId: id, success: true, score, finishedAt: at });
    const win = missionWinner([t('a', 10, '2026-12-28T10:05:00Z'), t('b', 10, '2026-12-28T10:03:00Z'), t('c', 4, '2026-12-28T10:01:00Z')], ctxFor());
    expect(win).toEqual({ teamId: 'b', tiebreak: { tiedIds: ['a', 'b'], by: 'time' } });
    const clear = missionWinner([t('a', 12, null), t('b', 10, null)], ctxFor());
    expect(clear).toEqual({ teamId: 'a', tiebreak: null });
    const heat = missionWinner([t('a', 10, '2026-12-28T10:05:00Z'), t('b', 10, '2026-12-28T10:05:00Z')], ctxFor());
    expect(heat!.tiebreak!.by).toBe('random');
  });
});

describe('murder shortlist', () => {
  function shortlistGame(seed = 1) {
    const h = new Harness({ name: 'SL', days: 1, advantages: { shortlist: true }, miniGames: { pool: ['challenge'], shuffle: false } }, seed).fill(6).start();
    return h;
  }
  const missionIdx = (s: GameState) => s.steps.filter((x) => x.kind === 'MINIGAME').map((x) => x.idx);

  it('in a short game the last mission before the final night decides it; the winners name three and that night only they can die, shields or not', () => {
    const h = shortlistGame(4);
    const target = missionIdx(h.state).filter((i) => h.state.steps.some((x) => x.kind === 'NIGHT' && x.idx > i)).at(-1)!;
    // Play through to the shortlist mission, judging every challenge so team A wins.
    for (let i = 0; i < 60 && !(h.step.kind === 'MINIGAME' && h.step.idx === target); i++) {
      if (h.step.kind === 'ROUNDTABLE') h.finishRoundtableNoVotes();
      else h.advance();
    }
    expect(h.step.idx).toBe(target);
    const mg = h.state.minigame!;
    const [a, b] = mg.teams;
    h.run({ type: 'MiniGameAction', actorId: h.hostId, action: { type: 'result', teamId: a!.id, won: true } });
    h.run({ type: 'MiniGameAction', actorId: h.hostId, action: { type: 'result', teamId: b!.id, won: false } });
    expect(h.state.minigame!.status).toBe('done');
    const sl = h.state.shortlist!;
    expect(sl.status).toBe('choosing');
    expect(sl.teamId).toBe(a!.id);
    // No shield is handed out for this mission.
    expect((h.state.shields ?? []).filter((x) => x.grantedAtStep === target)).toEqual([]);

    // Pick three: one faithful outsider at least, so the restriction bites.
    const faithfulOut = h.faithful().filter((id) => !sl.memberIds.includes(id));
    const names = [...faithfulOut, ...h.alive()].filter((x, i, xs) => xs.indexOf(x) === i).slice(0, 3);
    // An outsider cannot pick.
    const outsider = h.alive().find((id) => !sl.memberIds.includes(id))!;
    expect(h.run({ type: 'SubmitShortlist', actorId: outsider, targetIds: names }, false).ok).toBe(false);
    // Outsiders do not see the picks; members do.
    for (const m of sl.memberIds) h.run({ type: 'SubmitShortlist', actorId: m, targetIds: m === sl.memberIds[0] ? [...names].reverse() : names });
    expect(h.state.shortlist!.status).toBe('set');
    expect(h.state.shortlist!.method).toBe('agreed');
    const outView = project(h.state, { kind: 'player', playerId: outsider }, { serverNow: h.now, lastSeq: 0 });
    expect(outView.shortlist!.picks).toBeNull();
    expect([...outView.shortlist!.names!].sort()).toEqual([...names].sort());

    // A shield on a shortlisted faithful does not count tonight.
    const victim = names.find((id) => h.state.roles[id]?.role === 'faithful')!;
    h.state.shields = [{ playerId: victim, grantedAtStep: 0 }];
    h.advanceTo('NIGHT');
    expect(h.state.shortlist!.nightStepIdx).toBe(h.step.idx);
    const traitors = h.traitors();
    const offList = h.faithful().find((id) => !names.includes(id));
    if (offList) expect(h.run({ type: 'SubmitNightPick', actorId: traitors[0]!, kind: 'murder', targetId: offList }, false).ok).toBe(false);
    for (const t of traitors) h.run({ type: 'SubmitNightPick', actorId: t, kind: 'murder', targetId: victim });
    const lair = project(h.state, { kind: 'player', playerId: traitors[0]! }, { serverNow: h.now, lastSeq: 0 }).lair!;
    expect(lair.night!.shortlistOnly).toBe(true);
    expect(lair.night!.murderTargets.every((id) => names.includes(id))).toBe(true);
    h.advance();
    expect(h.state.players.find((p) => p.id === victim)!.status).toBe('murdered');
    expect(h.state.shortlist!.status).toBe('used');
  });

  it('if the team never agrees, nightfall settles it on the most-picked names', () => {
    const h = shortlistGame(5);
    const target = missionIdx(h.state).filter((i) => h.state.steps.some((x) => x.kind === 'NIGHT' && x.idx > i)).at(-1)!;
    for (let i = 0; i < 60 && !(h.step.kind === 'MINIGAME' && h.step.idx === target); i++) {
      if (h.step.kind === 'ROUNDTABLE') h.finishRoundtableNoVotes();
      else h.advance();
    }
    const [a, b] = h.state.minigame!.teams;
    h.run({ type: 'MiniGameAction', actorId: h.hostId, action: { type: 'result', teamId: a!.id, won: true } });
    h.run({ type: 'MiniGameAction', actorId: h.hostId, action: { type: 'result', teamId: b!.id, won: false } });
    const sl = h.state.shortlist!;
    const alive = h.alive();
    h.run({ type: 'SubmitShortlist', actorId: sl.memberIds[0]!, targetIds: alive.slice(0, 3) });
    if (sl.memberIds[1]) h.run({ type: 'SubmitShortlist', actorId: sl.memberIds[1]!, targetIds: [alive[0]!, alive[1]!, alive[4]!] });
    expect(h.state.shortlist!.status).toBe('choosing');
    h.advanceTo('NIGHT');
    expect(h.state.shortlist!.status).toBe('set');
    expect(h.state.shortlist!.method).toBe('fallback');
    expect(h.state.shortlist!.names).toHaveLength(3);
    expect(h.state.shortlist!.names).toEqual(expect.arrayContaining([alive[0], alive[1]]));
  });
});

describe('Timeline and Year Guess', () => {
  const participants = ['f1', 't1', 'f2', 'f3'].map((id) => ({ playerId: id, name: id, role: id.startsWith('t') ? ('traitor' as const) : ('faithful' as const), isGhost: false, canSabotage: id.startsWith('t') }));
  const teams = [
    { id: 'tA', name: 'A', memberIds: ['f1', 't1'] },
    { id: 'tB', name: 'B', memberIds: ['f2', 'f3'] },
  ];

  it('Timeline: hidden orders, combined by average place; points per event in the right place; only a traitor sees a year', () => {
    const mod = MINIGAMES.timeline!;
    let state = mod.setup({ participants, teams, rng: seededRng(3), now: new Date(), oneDay: true, usedContent: [] });
    const ctx = { now: new Date(), rng: seededRng(1), teams };
    const v = mod.playerView(state, participants[0]!, teams) as { current: { events: Array<{ id: string }>; insight: unknown } };
    expect(v.current.events).toHaveLength(5);
    expect(v.current.insight).toBeNull();
    expect(JSON.stringify(v)).not.toMatch(/"year"/);
    const order = v.current.events.map((e) => e.id);
    for (const p of ['f1', 't1']) {
      const r = mod.handleAction(state, participants.find((x) => x.playerId === p)!, { type: 'order', order }, ctx);
      if ('error' in r) throw new Error(r.error);
      expect(JSON.stringify(r.events)).not.toContain(order[0]);
      state = r.state;
    }
    const after = mod.playerView(state, participants[0]!, teams) as { history: Array<{ mine: number; teamPlaces: number; teamPossible: number; truth: unknown[] }> };
    expect(after.history).toHaveLength(1);
    expect(after.history[0]!.truth).toHaveLength(5);
    // Both submitted the same order, so the team scores exactly twice what each scored.
    expect(after.history[0]!.teamPlaces).toBe(after.history[0]!.mine * 2);
    expect(after.history[0]!.teamPossible).toBe(10);
    expect('error' in mod.handleAction(state, participants[0]!, { type: 'order', order: order.slice(0, 4) }, ctx)).toBe(true);
  });

  it('Year Guess: every guess scores for the team by closeness; you see only your own guess', () => {
    expect(median([1900, 2000, 1950])).toBe(1950);
    expect(median([1900, 2000])).toBe(1900);
    expect([0, 1, 2, 4, 5, 9, 10, 20, 25, 26].map(yearPoints)).toEqual([10, 7, 7, 5, 5, 3, 3, 1, 1, 0]);
    const mod = MINIGAMES.year_guess!;
    let state = mod.setup({ participants, teams, rng: seededRng(3), now: new Date(), oneDay: true, usedContent: [] });
    const ctx = { now: new Date(), rng: seededRng(1), teams };
    expect('error' in mod.handleAction(state, participants[0]!, { type: 'guess', year: 1999.5 }, ctx)).toBe(true);
    const truth = (state as { teams: Record<string, { eventIds: string[] }> }).teams.tA!.eventIds[0]!;
    const year = DATED.find((e) => e.id === truth)!.year;
    for (const [p, y] of [['f1', year], ['t1', year + 7]] as const) {
      const r = mod.handleAction(state, participants.find((x) => x.playerId === p)!, { type: 'guess', year: y }, ctx);
      if ('error' in r) throw new Error(r.error);
      state = r.state;
    }
    const v = mod.playerView(state, participants[0]!, teams) as { history: Array<{ myGuess: string; myPoints: number; teamPoints: number; teamPossible: number }>; teamRight: number };
    expect(v.history[0]!.myPoints).toBe(10);
    expect(v.history[0]!.teamPoints).toBe(10 + 3);
    expect(v.history[0]!.teamPossible).toBe(20);
    expect(JSON.stringify(v)).not.toContain(String(year + 7));
    expect(mod.result(state).teams.find((t) => t.teamId === 'tA')!.score).toBe(Math.round((100 * 13) / (20 * (state as { teams: Record<string, { eventIds: string[] }> }).teams.tA!.eventIds.length)));
  });
});
