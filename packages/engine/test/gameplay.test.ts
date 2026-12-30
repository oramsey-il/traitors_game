import { describe, expect, it } from 'vitest';
import { type GameConfigInput, PRESETS, generatePlan, parseConfig, project, shortlistMissionIdx } from '../src';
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
  // Each player in turn lights their flame, then the verdict follows.
  for (let i = 0; i < 50 && !h.state.endgame!.result; i++) {
    const eg = h.state.endgame!;
    const turn = eg.revealVoterIds?.[eg.revealShown ?? 0];
    if (turn) h.run({ type: 'RevealEndgameChoice', actorId: turn, stepIndex: h.state.stepIndex });
    else h.tick(3_000);
  }
  expect(h.state.endgame!.result).not.toBeNull();
}

describe('the endgame', () => {
  it('explains first, locks votes in, then each player in turn lights their own flame', () => {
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
    // Nobody sees anyone else's choice while the vote is open.
    expect(JSON.stringify(view(h, b!).step)).not.toContain('"END"');
    for (const id of h.alive().filter((x) => x !== a)) h.run({ type: 'CastEndgameVote', actorId: id, choice: id === b ? 'CONTINUE' : 'END' });
    expect(h.state.endgame!.phase).toBe('revealing');
    type Shown = { playerId: string | null; choice: string };
    const ev = () => view(h, a!).step as unknown as { phase: string; revealed: Shown[]; revealTotal: number; result: unknown };
    expect(ev().revealed).toEqual([]);
    expect(ev().result).toBeNull();
    // Players take turns: only the one whose turn it is can light their flame.
    const order = (view(h, a!).step as unknown as { revealOrderIds: string[] }).revealOrderIds;
    expect(order.length).toBe(9);
    expect((view(h, a!).step as unknown as { revealTurn: { playerId: string } }).revealTurn.playerId).toBe(order[0]);
    expect(h.run({ type: 'RevealEndgameChoice', actorId: order[1]!, stepIndex: h.state.stepIndex }, false).ok).toBe(false);
    h.tick(60_000); // nothing happens by itself for a while: they announce it out loud first
    expect(ev().revealed).toEqual([]);
    h.run({ type: 'RevealEndgameChoice', actorId: order[0]!, stepIndex: h.state.stepIndex });
    expect(ev().revealed.length).toBe(1);
    // Each choice is turned over with the name of the player who made it.
    const first = ev().revealed[0]!;
    expect(first.playerId).toBe(order[0]);
    expect(first.choice).toBe(first.playerId === b ? 'CONTINUE' : 'END');
    // The host can light the next one; a turn that runs out (2 minutes) is lit by the game.
    h.advance();
    expect(ev().revealed.map((x) => x.playerId)).toEqual(order.slice(0, 2));
    h.tick(2 * 60_000 + 1_000);
    expect(ev().revealed.length).toBe(3);
    for (const id of order.slice(3)) h.run({ type: 'RevealEndgameChoice', actorId: id, stepIndex: h.state.stepIndex });
    expect(ev().result).toBeNull(); // a moment after the last flame, then the verdict
    h.tick(3_000);
    expect(ev()).toMatchObject({ phase: 'done', revealTotal: 9, result: { end: 8, cont: 1, decision: 'continue' } });
    expect(ev().revealed.filter((x) => x.choice === 'CONTINUE').map((x) => x.playerId)).toEqual([b]);
    expect(new Set(ev().revealed.map((x) => x.playerId)).size).toBe(9);
  });

  it('the finale turns over the secret roles one at a time: the eliminated first, the survivors last', () => {
    const h = new Harness(staged(), 45).fill(9).start();
    toRoundtable(h, 1);
    const out = h.faithful()[0]!;
    voteOut(h, out);
    if (h.state.roundtable!.phase === 'farewell') h.advance(); // their role is revealed at the table
    h.advance();
    toRoundtable(h, 2);
    h.finishRoundtableNoVotes();
    endgameVote(h, () => 'END');
    h.advance();
    expect(h.state.status).toBe('finished');
    const o = view(h, h.alive()[0]!).outcome!;
    expect(o.finishedAt).not.toBeNull();
    expect(o.revealOrder).not.toContain(out); // already known
    const alive = new Set(h.alive());
    const firstAlive = o.revealOrder.findIndex((id) => alive.has(id));
    expect(o.revealOrder.slice(firstAlive).every((id) => alive.has(id))).toBe(true);
    expect(o.revealOrder.filter((id) => alive.has(id)).length).toBe(alive.size);
    // Every screen gets the same order.
    expect(view(h, h.hostId).outcome!.revealOrder).toEqual(o.revealOrder);
  });

  it('without theatre, every player’s choice is named as soon as the vote settles', () => {
    const h = new Harness(staged({ theatre: false }), 44).fill(9).start();
    toRoundtable(h, 3);
    h.finishRoundtableNoVotes();
    const [a] = h.alive();
    for (const id of h.alive()) h.run({ type: 'CastEndgameVote', actorId: id, choice: id === a ? 'CONTINUE' : 'END' });
    h.advance();
    const result = h.events.find((e) => e.type === 'ENDGAME_RESULT')!;
    const choices = result.payload.choices as Array<{ playerId: string; choice: string }>;
    expect(choices.length).toBe(9);
    expect(choices.find((c) => c.playerId === a)!.choice).toBe('CONTINUE');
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
    h.tick(9 * 60_000); // nights last 8 minutes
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

describe('the NYE format: captain trials and the dinner night', () => {
  const captains = (extra: Partial<GameConfigInput> = {}) => staged({ singleDay: { rounds: 2, openingMiniGames: 1, captains: true }, ...extra });
  type MissionStep = { module: string | null; name: string | null; phase: string; captain: { id: string | null; teamSize: number | null } | null; teams: Array<{ memberIds: string[] }> };
  const mission = (h: Harness, id: string) => view(h, id).step as unknown as MissionStep;

  it('the NYE preset is one evening: 3 missions, 3 round tables, and the second night runs through dinner', () => {
    const plan = generatePlan(parseConfig(PRESETS.nye!.config), 9, ['vault', 'quiz']);
    expect(plan.map((p) => p.kind)).toEqual([
      'INTRO', 'RULES', 'ROLE_REVEAL',
      'MINIGAME', 'ROUNDTABLE', 'NIGHT', 'MORNING',
      'MINIGAME', 'ROUNDTABLE', 'NIGHT', 'MORNING',
      'MINIGAME', 'ROUNDTABLE', 'ENDGAME_DECISION',
    ]);
    expect(plan.filter((p) => p.kind === 'NIGHT').map((p) => !!p.dinner)).toEqual([false, true]);
    const h = new Harness({ ...PRESETS.nye!.config, advantages: { shortlist: true } } as GameConfigInput, 50).fill(9).start();
    // The murder shortlist follows mission 2, so it binds the dinner night.
    const missions = h.state.steps.filter((x) => x.kind === 'MINIGAME').map((x) => x.idx);
    expect(shortlistMissionIdx(h.state)).toBe(missions[1]);
  });

  it('one-evening nights last 8 minutes', () => {
    expect(parseConfig({ name: 'x' }).schedule.relative.durations.NIGHT).toBe(8);
  });

  it('the host names the trial winner, who alone learns the mission and picks their team', () => {
    const h = new Harness(captains(), 51).fill(9).start();
    h.advanceTo('MINIGAME');
    expect(h.state.minigame!.phase).toBe('trial');
    expect(h.state.stepClosesAt).toBeNull(); // no mission clock during the trial
    const ids = h.alive();
    const [cap, other] = [ids[3]!, ids[4]!];
    expect(mission(h, other).module).toBeNull();
    expect(view(h, other).game.steps.find((x) => x.idx === h.state.stepIndex)!.module).toBeNull();
    expect(h.events.filter((e) => e.type === 'STEP_OPENED').at(-1)!.payload.module).toBeNull();
    // Only the host judges the trial.
    expect(h.run({ type: 'ChooseCaptain', actorId: other, stepIndex: h.state.stepIndex, playerId: other }, false).ok).toBe(false);
    h.run({ type: 'ChooseCaptain', actorId: h.hostId, stepIndex: h.state.stepIndex, playerId: cap });
    expect(h.state.minigame!.phase).toBe('captain');
    expect(mission(h, cap).module).not.toBeNull();
    expect(mission(h, other).module).toBeNull();
    expect(mission(h, other).captain).toMatchObject({ id: cap });
    const size = mission(h, cap).captain!.teamSize!;
    expect(size).toBeGreaterThan(1);
    const picks = ids.filter((id) => id !== cap).slice(0, size - 1);
    expect(h.run({ type: 'PickCaptainTeam', actorId: other, stepIndex: h.state.stepIndex, memberIds: picks }, false).ok).toBe(false);
    expect(h.run({ type: 'PickCaptainTeam', actorId: cap, stepIndex: h.state.stepIndex, memberIds: picks.slice(1) }, false).ok).toBe(false);
    h.run({ type: 'PickCaptainTeam', actorId: cap, stepIndex: h.state.stepIndex, memberIds: picks });
    const teams = h.state.minigame!.teams;
    expect(teams[0]!.memberIds.sort()).toEqual([cap, ...picks].sort());
    expect(teams.flatMap((t) => t.memberIds).sort()).toEqual([...ids].sort());
    expect(teams.length).toBeGreaterThan(1);
    expect(mission(h, other).module).not.toBeNull();
    expect(h.state.stepClosesAt).not.toBeNull(); // the mission clock starts once the teams are set
  });

  it('if the captain runs out of time, the empty places are filled at random; skipping the trial draws random teams', () => {
    const h = new Harness(captains(), 52).fill(9).start();
    h.advanceTo('MINIGAME');
    const cap = h.alive()[2]!;
    h.run({ type: 'ChooseCaptain', actorId: h.hostId, stepIndex: h.state.stepIndex, playerId: cap });
    const size = h.state.minigame!.captainTeamSize!;
    h.tick(3 * 60_000 + 1_000);
    expect(h.state.minigame!.phase).not.toBe('captain');
    expect(h.state.minigame!.teams[0]!.memberIds).toContain(cap);
    expect(h.state.minigame!.teams[0]!.memberIds.length).toBe(size);

    const g = new Harness(captains(), 53).fill(9).start();
    g.advanceTo('MINIGAME');
    g.advance(); // skip the trial
    expect(g.state.minigame!.captainId).toBeNull();
    expect(g.state.minigame!.teams.flatMap((t) => t.memberIds).length).toBe(g.alive().length);
  });

  it('the dinner night has no clock: the traitors act during dinner and the host resumes the game', () => {
    const h = new Harness(staged({ singleDay: { rounds: 2, openingMiniGames: 1, dinnerNight: 1 } }), 54).fill(9).start();
    h.advanceTo('NIGHT');
    expect(h.state.night!.dinner).toBe(true);
    expect(h.state.stepClosesAt).toBeNull();
    expect((view(h, h.alive()[0]!).step as { dinner: boolean }).dinner).toBe(true);
    h.tick(3 * 60 * 60_000); // a long dinner
    expect(h.step.kind).toBe('NIGHT');
    const victim = h.faithful()[0]!;
    for (const t of h.traitors()) h.run({ type: 'SubmitNightPick', actorId: t, kind: 'murder', targetId: victim });
    h.advance(); // dinner is over
    expect(h.step.kind).toBe('MORNING');
    for (let i = 0; i < 30 && h.state.morning?.announced === false; i++) h.tick(5_000);
    expect(h.state.players.find((p) => p.id === victim)!.status).not.toBe('alive');
  });

  it('the public start event never gives the traitor count away', () => {
    const h = new Harness(staged(), 55).fill(9).start();
    const started = h.events.find((e) => e.type === 'GAME_STARTED')!;
    expect(started.payload).not.toHaveProperty('traitorCount');
  });
});
