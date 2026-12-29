import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { project, seededRng } from '../src';
import { Harness } from './helpers';
import { leakCheck, perturb, simulateGame } from './simulate';

describe('full bot games (M1 acceptance, engine level)', () => {
  it('9 players, 4 days, rehearsal: runs to the end with no invariant failures or leaks', () => {
    for (const seed of [1, 2, 3]) {
      const r = simulateGame({ seed, players: 9, config: { name: 'NYE', days: 4, rehearsal: { enabled: true, speed: 60 } } });
      expect(r.errors).toEqual([]);
      expect(r.finished).toBe(true);
    }
  });

  it('9 players, 1 day, rehearsal: runs to the end with no invariant failures or leaks', () => {
    for (const seed of [4, 5, 6]) {
      const r = simulateGame({ seed, players: 9, config: { name: 'Evening', days: 1, rehearsal: { enabled: true, speed: 10 } } });
      expect(r.errors).toEqual([]);
      expect(r.finished).toBe(true);
    }
  });
});

describe('property: random configurations', () => {
  it('any player count and day count keeps every invariant and leaks nothing', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 5, max: 20 }),
        fc.integer({ min: 1, max: 8 }),
        fc.boolean(),
        fc.constantFrom('last_traitor', 'last_traitor', 'after_murder', 'instead_of_murder', 'off'),
        fc.constantFrom('end', 'continue_games_only'),
        fc.constantFrom('none', 'murder_target'),
        fc.boolean(),
        (seed, players, days, nightOnDay1, recruitMode, onAll, onDecline, playerPaced) => {
          const r = simulateGame({
            seed,
            players,
            leakChecksEvery: 60,
            maxCommands: 8000,
            config: {
              name: 'Prop',
              days,
              nightOnDay1,
              singleDay: { rounds: 'auto' },
              recruitment: { mode: recruitMode as 'off', onDecline: onDecline as 'none' },
              endgame: { onAllTraitorsEliminated: onAll as 'end' },
              players: { max: 20 },
              rehearsal: { enabled: true, speed: 30 },
              ...(playerPaced ? { schedule: { mode: 'player_paced' as const } } : {}),
            },
          });
          if (r.errors.length) throw new Error(r.errors.slice(0, 5).join('\n'));
        },
      ),
      { numRuns: 40 },
    );
  });
});

describe('the leak detector itself', () => {
  it('passes a clean state and catches a deliberately leaky projection', () => {
    const h = new Harness({ name: 'x', days: 1 }, 77).fill(9).start();
    expect(leakCheck(h.state, seededRng(1), h.now)).toEqual([]);
    const leaky: typeof project = (s, v, o) => ({ ...project(s, v, o), name: JSON.stringify(s.roles) }) as never;
    expect(leakCheck(h.state, seededRng(1), h.now, leaky).length).toBeGreaterThan(0);
    const leakyVotes: typeof project = (s, v, o) => ({ ...project(s, v, o), votes: s.roundtable?.rounds.map((r) => r.votes) }) as never;
    h.advanceTo('ROUNDTABLE');
    const [a, b, c] = h.alive();
    h.run({ type: 'CastVote', actorId: a!, round: 1, targetId: b! });
    h.run({ type: 'CastVote', actorId: b!, round: 1, targetId: c! });
    expect(leakCheck(h.state, seededRng(1), h.now)).toEqual([]);
    expect(leakCheck(h.state, seededRng(1), h.now, leakyVotes).length).toBeGreaterThan(0);
    expect(perturb(h.state, a!, seededRng(2)).roundtable!.rounds[0]!.votes[a!]).toBe(b);
  });
});
