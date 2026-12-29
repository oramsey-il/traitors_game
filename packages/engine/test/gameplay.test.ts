import { describe, expect, it } from 'vitest';
import { type GameConfigInput, project } from '../src';
import { Harness } from './helpers';

/** The staged flow and last-traitor recruitment, as new games get them. */
const staged = (extra: Partial<GameConfigInput> = {}) =>
  ({ name: 'Test', days: 1, rehearsal: { enabled: false, speed: 1 }, theatre: true, recruitment: { mode: 'last_traitor' }, ...extra }) as GameConfigInput;

const view = (h: Harness, id: string) => project(h.state, { kind: 'player', playerId: id }, { serverNow: h.now, lastSeq: 0 });

/** At a round table: skip the discussion, everyone votes for `target`, then reveal. Ends on the farewell (or done). */
function voteOut(h: Harness, target: string) {
  expect(h.step.kind).toBe('ROUNDTABLE');
  if (h.state.roundtable!.phase === 'debate') h.advance();
  const alive = h.alive();
  const other = alive.find((id) => id !== target)!;
  for (const id of alive) h.run({ type: 'CastVote', actorId: id, round: h.state.roundtable!.rounds.at(-1)!.round, targetId: id === target ? other : target });
  if (h.state.roundtable!.phase === 'awaiting_reveal') h.advance();
  h.completeReveal();
}

/** Host-advance to the n-th round table (1-based), with nobody banished on the way. */
function toRoundtable(h: Harness, n: number) {
  for (let seen = 0; ; ) {
    h.advanceTo('ROUNDTABLE');
    if (++seen === n) return;
    h.finishRoundtableNoVotes();
  }
}

describe('recruitment when one traitor is left', () => {
  it('a traitor banished before the endgame leaves the last one recruiting that night: the letter goes out at once', () => {
    const h = new Harness(staged(), 21).fill(9).start();
    const [t1, t2] = h.traitors();
    toRoundtable(h, 1);
    voteOut(h, t1!);
    h.run({ type: 'RevealMyRole', actorId: t1!, stepIndex: h.state.stepIndex });
    expect(h.state.forcedRecruit).not.toBeNull();
    h.advanceTo('NIGHT');
    expect(h.state.night!.recruitOnly).toBe(true);
    // The traitor sees it; nobody else can tell tonight is different.
    expect(view(h, t2!).lair!.night!.recruitOnly).toBe(true);
    expect(view(h, t2!).lair!.night!.murderTargets).toEqual([]);
    const f = h.faithful()[0]!;
    const g = h.faithful()[1]!;
    const nv = view(h, f).step as { recruitOnly: boolean | null };
    expect(nv.recruitOnly).toBeNull();
    expect(JSON.stringify(view(h, f))).not.toContain('recruitOnly":true');
    expect(h.run({ type: 'SubmitNightPick', actorId: t2!, kind: 'murder', targetId: f }, false).ok).toBe(false);
    h.run({ type: 'SubmitNightPick', actorId: t2!, kind: 'recruit', targetId: f });
    // The letter reaches the target during the night, and the choice is final.
    expect(view(h, f).me!.pendingOffer).toMatchObject({ ultimatum: true });
    expect(view(h, g).me!.pendingOffer).toBeNull();
    expect(view(h, t2!).lair!.night!.ultimatum).toEqual({ targetId: f, status: 'pending' });
    expect(h.run({ type: 'SubmitNightPick', actorId: t2!, kind: 'recruit', targetId: g }, false).ok).toBe(false);
    // The night can't end while the target is deciding.
    h.advance();
    expect(h.step.kind).toBe('NIGHT');
    const offer = h.state.offers.at(-1)!;
    h.run({ type: 'RespondRecruitOffer', actorId: f, offerId: offer.id, accept: true });
    expect(h.state.roles[f]!.role).toBe('traitor');
    h.advance(); // night → breakfast
    expect(h.step.kind).toBe('MORNING');
    expect(h.state.morning!.victimId).toBeNull();
    h.tick(60_000); // everyone has come down: the news
    expect((view(h, g).step as { victimId: string | null }).victimId).toBeNull();
    // The traitors (the new one included) learn it worked; nobody else is told anything.
    expect((view(h, t2!).step as { recruitResult: unknown }).recruitResult).toEqual({ targetId: f, joined: true });
    expect((view(h, f).step as { recruitResult: unknown }).recruitResult).toEqual({ targetId: f, joined: true });
    expect((view(h, g).step as { recruitResult: unknown }).recruitResult).toBeNull();
  });

  it('no pick by the end of the night: the game picks, the night waits, and a refusal is announced at breakfast', () => {
    const h = new Harness(staged(), 22).fill(9).start();
    const [t1, t2] = h.traitors();
    toRoundtable(h, 1);
    voteOut(h, t1!);
    h.advance(); // reveal by the host
    h.advanceTo('NIGHT');
    h.advance(); // nobody picked: the game sends the letter, and the night waits
    expect(h.step.kind).toBe('NIGHT');
    const offer = h.state.offers.at(-1)!;
    expect(offer.ultimatum).toBe(true);
    expect(h.state.roles[offer.targetId]!.role).toBe('faithful');
    h.run({ type: 'RespondRecruitOffer', actorId: offer.targetId, offerId: offer.id, accept: false });
    // Death comes at dawn, with everyone else's news.
    expect(h.state.players.find((p) => p.id === offer.targetId)!.status).toBe('alive');
    h.advance();
    expect(h.step.kind).toBe('MORNING');
    const other = h.faithful().find((id) => id !== offer.targetId)!;
    // While everyone comes down to breakfast, the victim still looks alive.
    expect(view(h, other).players.find((p) => p.id === offer.targetId)!.publicStatus).toBe('alive');
    h.tick(60_000);
    expect(h.events.some((e) => e.type === 'MORNING_ANNOUNCEMENT' && e.payload.victimId === offer.targetId)).toBe(true);
    expect(h.state.players.find((p) => p.id === offer.targetId)!.status).toBe('murdered');
    expect((view(h, t2!).step as { recruitResult: unknown }).recruitResult).toEqual({ targetId: offer.targetId, joined: false });
  });

  it('an ultimatum left unanswered expires as murder, announced at breakfast', () => {
    const h = new Harness(staged(), 23).fill(9).start();
    toRoundtable(h, 1);
    voteOut(h, h.traitors()[0]!);
    h.advance();
    h.advanceTo('NIGHT');
    h.advance();
    const offer = h.state.offers.at(-1)!;
    h.tick(3 * 60_000); // the letter runs out
    expect(h.state.offers.at(-1)!.status).toBe('expired');
    if (h.step.kind === 'NIGHT') h.advance(); // host-driven nights wait for the host
    expect(h.step.kind).toBe('MORNING');
    h.tick(60_000);
    expect(h.state.players.find((p) => p.id === offer.targetId)!.status).toBe('murdered');
    expect(h.events.some((e) => e.type === 'MORNING_ANNOUNCEMENT' && e.payload.victimId === offer.targetId)).toBe(true);
  });

  it('two or more traitors left: no recruitment', () => {
    const h = new Harness(staged(), 24).fill(13).start();
    expect(h.traitors().length).toBe(3);
    toRoundtable(h, 1);
    voteOut(h, h.traitors()[0]!);
    h.advance();
    expect(h.state.forcedRecruit ?? null).toBeNull();
    h.advanceTo('NIGHT');
    expect(h.state.night!.recruitEnabled).toBe(false);
  });

  it('a traitor banished at the final round table (the endgame) leaves no recruitment', () => {
    const h = new Harness(staged(), 25).fill(9).start();
    toRoundtable(h, 3);
    expect(h.state.steps[h.state.stepIndex + 1]!.kind).toBe('ENDGAME_DECISION');
    voteOut(h, h.traitors()[0]!);
    h.advance();
    expect(h.state.forcedRecruit ?? null).toBeNull();
  });

  it('once the players vote to continue, a banished traitor cannot trigger recruitment either', () => {
    const h = new Harness(staged(), 26).fill(9).start();
    toRoundtable(h, 3);
    h.finishRoundtableNoVotes();
    endgameVote(h, () => 'CONTINUE');
    h.advance();
    expect(h.step.kind).toBe('ROUNDTABLE');
    voteOut(h, h.traitors()[0]!);
    expect(h.state.forcedRecruit ?? null).toBeNull();
  });
});

/** Run an endgame vote through its explanation and the staged reveal. */
function endgameVote(h: Harness, choice: (id: string) => 'END' | 'CONTINUE') {
  expect(h.step.kind).toBe('ENDGAME_DECISION');
  if (h.state.endgame!.phase === 'intro') h.advance();
  for (const id of h.alive()) h.run({ type: 'CastEndgameVote', actorId: id, choice: choice(id) });
  for (let i = 0; i < 50 && !h.state.endgame!.result; i++) h.tick(2_500);
  expect(h.state.endgame!.result).not.toBeNull();
}

describe('the endgame', () => {
  it('explains first, locks votes in, then turns the choices over one by one with no names', () => {
    const h = new Harness(staged(), 41).fill(9).start();
    toRoundtable(h, 3);
    h.finishRoundtableNoVotes();
    expect(h.state.endgame!.phase).toBe('intro');
    const [a, b] = h.alive();
    expect(h.run({ type: 'CastEndgameVote', actorId: a!, choice: 'END' }, false).ok).toBe(false);
    h.tick(61_000); // timed games: the vote opens after the explanation
    expect(h.state.endgame!.phase).toBe('voting');
    h.run({ type: 'CastEndgameVote', actorId: a!, choice: 'END' });
    expect(h.run({ type: 'CastEndgameVote', actorId: a!, choice: 'CONTINUE' }, false).ok).toBe(false);
    for (const id of h.alive().filter((x) => x !== a)) h.run({ type: 'CastEndgameVote', actorId: id, choice: id === b ? 'CONTINUE' : 'END' });
    expect(h.state.endgame!.phase).toBe('revealing');
    const ev = () => view(h, a!).step as { phase: string; revealed: string[]; revealTotal: number; result: unknown };
    expect(ev().revealed).toEqual([]);
    expect(ev().result).toBeNull();
    h.tick(3_000);
    expect(ev().revealed.length).toBe(1);
    // Only the choices are shown, never who made them.
    expect(ev().revealed.every((x) => x === 'END' || x === 'CONTINUE')).toBe(true);
    for (let i = 0; i < 20 && !h.state.endgame!.result; i++) h.tick(2_500);
    expect(ev()).toMatchObject({ phase: 'done', revealTotal: 9, result: { end: 8, cont: 1, decision: 'continue' } });
    expect(ev().revealed.filter((x) => x === 'CONTINUE').length).toBe(1);
  });

  it('roles stay secret once the endgame begins, and losing the last traitor does not end the game', () => {
    const h = new Harness(staged(), 42).fill(9).start();
    const [t1, t2] = h.traitors();
    const f = h.faithful()[0]!;
    toRoundtable(h, 3);
    h.finishRoundtableNoVotes();
    endgameVote(h, () => 'CONTINUE');
    h.advance();
    voteOut(h, t1!);
    expect(h.state.roundtable!.phase).toBe('done');
    expect((view(h, f).step as { outcome: { role: unknown; secret: boolean } }).outcome).toMatchObject({ role: null, secret: true });
    expect(view(h, f).players.find((p) => p.id === t1)!.revealedRole).toBeNull();
    expect(JSON.stringify(h.events.filter((e) => e.audience.kind === 'public').slice(-3))).not.toContain('"traitor"');
    h.advance();
    endgameVote(h, () => 'CONTINUE');
    h.advance();
    voteOut(h, t2!);
    // No traitors left, but nobody can know that: the game goes on.
    expect(h.state.status).toBe('running');
    h.advance();
    expect(h.step.kind).toBe('ENDGAME_DECISION');
    endgameVote(h, () => 'END');
    h.advance();
    expect(h.state.status).toBe('finished');
    expect(h.state.outcome!.winner).toBe('faithful');
    expect(view(h, f).players.find((p) => p.id === t1)!.revealedRole).toBe('traitor');
  });

  it('down to two players, the game ends without another vote', () => {
    const h = new Harness(staged({ endgame: { maxExtraLoops: 20 } } as Partial<GameConfigInput>), 43).fill(6).start();
    toRoundtable(h, 1);
    const keep = h.traitors()[0]!;
    // Banish Faithful (and any other traitor) until two remain, then the endgame can't vote again.
    for (let i = 0; i < 20 && h.state.status === 'running'; i++) {
      if (h.step.kind === 'ROUNDTABLE') {
        const target = h.alive().find((id) => id !== keep)!;
        voteOut(h, target);
        if (h.state.roundtable?.phase === 'farewell') h.advance();
        h.advance();
      } else if (h.step.kind === 'ENDGAME_DECISION') {
        endgameVote(h, () => 'CONTINUE');
        h.advance();
      } else if (h.step.kind === 'NIGHT') {
        h.advance();
      } else h.advance();
    }
    expect(h.state.status).toBe('finished');
    expect(h.state.players.filter((p) => p.status === 'alive').length).toBe(2);
    expect(h.state.outcome!.reason).toBe('final_two');
    expect(h.state.outcome!.winner).toBe('traitors');
  });

  it('nobody is told how many traitors there are', () => {
    const h = new Harness(staged(), 44).fill(9).start();
    for (const id of h.alive()) expect(view(h, id).game.traitorCount).toBeNull();
  });
});

describe('the farewell: a banished player reveals their own role', () => {
  it('the role stays hidden until they tap, then everyone sees it at once', () => {
    const h = new Harness(staged(), 31).fill(9).start();
    toRoundtable(h, 1);
    const target = h.faithful()[0]!;
    voteOut(h, target);
    expect(h.state.roundtable!.phase).toBe('farewell');
    const other = h.alive()[0]!;
    expect(view(h, other).players.find((p) => p.id === target)!.revealedRole).toBeNull();
    expect((view(h, other).step as { outcome: { role: unknown } }).outcome.role).toBeNull();
    expect(h.run({ type: 'RevealMyRole', actorId: other, stepIndex: h.state.stepIndex }, false).ok).toBe(false);
    h.run({ type: 'RevealMyRole', actorId: target, stepIndex: h.state.stepIndex });
    expect(h.events.at(-1)).toMatchObject({ type: 'ROLE_REVEALED', payload: { playerId: target, role: 'faithful' } });
    expect(view(h, other).players.find((p) => p.id === target)!.revealedRole).toBe('faithful');
  });

  it('in a timed game it reveals itself after 30 seconds', () => {
    const h = new Harness(staged(), 32).fill(9).start();
    toRoundtable(h, 1);
    voteOut(h, h.faithful()[0]!);
    h.tick(29_000);
    expect(h.state.roundtable!.phase).toBe('farewell');
    h.tick(2_000);
    expect(h.state.roundtable!.phase).toBe('done');
  });

  it('banishing the last traitor ends the game only after the reveal', () => {
    const h = new Harness(staged({ traitors: { count: 1 } }), 33).fill(9).start();
    toRoundtable(h, 1);
    const t = h.traitors()[0]!;
    voteOut(h, t);
    expect(h.state.status).toBe('running');
    h.run({ type: 'RevealMyRole', actorId: t, stepIndex: h.state.stepIndex });
    expect(h.state.status).toBe('finished');
  });
});

describe('discussion before voting', () => {
  it('timed: voting opens after a third of the round table, not before', () => {
    const h = new Harness(staged(), 41).fill(9).start();
    toRoundtable(h, 1);
    const rt = h.state.roundtable!;
    expect(rt.phase).toBe('debate');
    expect(new Date(rt.votingOpensAt!).getTime() - h.now.getTime()).toBe(5 * 60_000);
    const [a, b] = h.alive();
    expect(h.run({ type: 'CastVote', actorId: a!, round: 1, targetId: b! }, false).ok).toBe(false);
    h.tick(5 * 60_000);
    expect(h.state.roundtable!.phase).toBe('voting');
    h.run({ type: 'CastVote', actorId: a!, round: 1, targetId: b! });
    // Votes are locked in.
    expect(h.run({ type: 'CastVote', actorId: a!, round: 1, targetId: h.alive()[2]! }, false).ok).toBe(false);
  });
});

describe('staged mornings', () => {
  it('the living arrive first; the news is announced once they have', () => {
    const h = new Harness(staged(), 51).fill(9).start();
    toRoundtable(h, 1);
    h.finishRoundtableNoVotes();
    const [t1, t2] = h.traitors();
    const victim = h.faithful()[0]!;
    for (const t of [t1!, t2!]) h.run({ type: 'SubmitNightPick', actorId: t, kind: 'murder', targetId: victim });
    h.advance();
    expect(h.step.kind).toBe('MORNING');
    const m = view(h, h.alive()[0]!).step as { announced: boolean; victimId: string | null; arrivalOrder: string[]; announceAt: string };
    expect(m.announced).toBe(false);
    expect(m.victimId).toBeNull();
    expect(m.arrivalOrder).not.toContain(victim);
    // Until the news, the victim still looks alive, even on their own phone.
    expect(view(h, h.alive()[0]!).players.find((p) => p.id === victim)!.publicStatus).toBe('alive');
    expect(view(h, victim).me!.publicStatus).toBe('alive');
    h.tick(new Date(m.announceAt).getTime() - h.now.getTime());
    const after = view(h, h.alive()[0]!).step as { announced: boolean; victimId: string | null };
    expect(after).toMatchObject({ announced: true, victimId: victim });
  });
});

describe('player-paced games', () => {
  const pacedCfg = staged({ schedule: { mode: 'player_paced' }, briefings: true });

  const readyAll = (h: Harness, stage?: 'discuss' | 'next', ids = h.alive()) => {
    const idx = h.state.stepIndex;
    for (const id of ids) if (h.state.stepIndex === idx) h.run({ type: 'Ack', actorId: id, stepIndex: idx, ...(stage ? { stage } : {}) });
  };

  it('moves only when everyone is ready; missions and nights run on a clock', () => {
    const h = new Harness(pacedCfg, 61).fill(9).start();
    // Welcome, rules and roles: the game begins when everyone has acknowledged them.
    for (const kind of ['INTRO', 'RULES', 'ROLE_REVEAL']) {
      expect(h.step.kind).toBe(kind);
      expect(h.state.stepClosesAt).toBeNull();
      h.tick(60 * 60_000);
      expect(h.step.kind).toBe(kind);
      readyAll(h);
    }
    // Mission: a ready-up, then its clock; when it ends, everyone says when to move on.
    expect(h.step.kind).toBe('MINIGAME');
    readyAll(h);
    expect(h.state.stepClosesAt).not.toBeNull();
    h.tick(16 * 60_000);
    expect(h.state.minigame!.status).toBe('done');
    expect(h.step.kind).toBe('MINIGAME');
    expect(view(h, h.alive()[0]!).gate).toMatchObject({ readyIds: [], iAmReady: false });
    readyAll(h, 'next');
    // Round table: seats, then discussion until everyone is ready to vote.
    expect(h.step.kind).toBe('ROUNDTABLE');
    readyAll(h);
    expect(h.state.roundtable!.phase).toBe('debate');
    h.tick(60 * 60_000);
    expect(h.state.roundtable!.phase).toBe('debate');
    const [first, ...rest] = h.alive();
    h.run({ type: 'Ack', actorId: first!, stepIndex: h.state.stepIndex, stage: 'discuss' });
    expect((view(h, first!).step as { discussion: { readyIds: string[] } }).discussion.readyIds).toEqual([first]);
    readyAll(h, 'discuss', rest);
    expect(h.state.roundtable!.phase).toBe('voting');
    // Voting closes and the reveal starts the moment the last vote is locked in.
    const target = h.faithful()[0]!;
    const alive = h.alive();
    for (const id of alive) h.run({ type: 'CastVote', actorId: id, round: 1, targetId: id === target ? alive.find((x) => x !== target)! : target });
    expect(h.state.roundtable!.phase).toBe('revealing');
    h.completeReveal();
    expect(h.state.roundtable!.phase).toBe('farewell');
    expect(h.state.roundtable!.revealRoleAt).toBeNull();
    h.tick(60 * 60_000);
    expect(h.state.roundtable!.phase).toBe('farewell');
    h.run({ type: 'RevealMyRole', actorId: target, stepIndex: h.state.stepIndex });
    readyAll(h, 'next');
    // Night: a fixed time, then a button for the next day.
    expect(h.step.kind).toBe('NIGHT');
    expect(h.state.stepClosesAt).not.toBeNull();
    const [t1, t2] = h.traitors();
    const victim = h.faithful()[0]!;
    for (const t of [t1!, t2!]) h.run({ type: 'SubmitNightPick', actorId: t, kind: 'murder', targetId: victim });
    h.tick(7 * 60_000);
    expect(h.step.kind).toBe('NIGHT');
    expect((view(h, victim).step as { ended: boolean }).ended).toBe(true);
    // The murder waits for the day: nobody can tell who it was from the roster or the ready count.
    expect(view(h, first!).players.find((p) => p.id === victim)!.publicStatus).toBe('alive');
    expect(view(h, first!).gate!.requiredIds).toContain(victim);
    expect(h.run({ type: 'SubmitNightPick', actorId: t1!, kind: 'murder', targetId: h.faithful()[1]! }, false).ok).toBe(false);
    readyAll(h, 'next');
    expect(h.step.kind).toBe('MORNING');
    expect(h.state.players.find((p) => p.id === victim)!.status).toBe('murdered');
    // The murdered never hold anything up.
    expect(view(h, h.alive()[0]!).gate).toBeNull();
    h.tick(60_000);
    expect(view(h, h.alive()[0]!).gate!.requiredIds).not.toContain(victim);
  });

  it('the host can always move things on', () => {
    const h = new Harness(pacedCfg, 62).fill(9).start();
    for (let i = 0; i < 3; i++) h.advance();
    expect(h.step.kind).toBe('MINIGAME');
    h.advance(); // start the mission
    h.advance(); // end it and move on
    expect(h.step.kind).toBe('ROUNDTABLE');
  });
});
