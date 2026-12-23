import { describe, expect, it } from 'vitest';
import { botCommand, seededRng } from '../src';
import { Harness } from './helpers';

const secondsLeft = (h: Harness) => (new Date(h.state.stepClosesAt!).getTime() - h.now.getTime()) / 1000;

describe('sped-up timers keep steps playable', () => {
  it('fast timers ×30 still give 90 s nights and votes and 3 min missions', () => {
    const h = new Harness({ name: 'Fast', days: 1, rehearsal: { enabled: true, speed: 30 } }, 3).fill(9).start();
    h.advanceTo('MINIGAME');
    expect(secondsLeft(h)).toBeGreaterThanOrEqual(180);
    h.advanceTo('ROUNDTABLE');
    expect(secondsLeft(h)).toBeGreaterThanOrEqual(90);
    h.advanceTo('NIGHT');
    expect(secondsLeft(h)).toBeGreaterThanOrEqual(90);
  });

  it('the host speeding up mid-night never cuts the night below 90 s', () => {
    const h = new Harness({ name: 'Speed', days: 1 }, 4).fill(9).start();
    h.advanceTo('NIGHT');
    h.run({ type: 'HostSetSpeed', actorId: h.hostId, speed: 60 });
    expect(secondsLeft(h)).toBeGreaterThanOrEqual(90);
  });

  it('normal speed is unchanged', () => {
    const h = new Harness({ name: 'Normal', days: 1 }, 5).fill(9).start();
    h.advanceTo('NIGHT');
    expect(secondsLeft(h)).toBe(h.state.config.schedule.relative.durations.NIGHT * 60);
  });
});

describe('bot traitors follow a human traitor', () => {
  it('a human traitor’s pick becomes the murder', () => {
    for (let seed = 1; seed <= 15; seed++) {
      const h = new Harness({ name: 'Bots', days: 1, traitors: { count: 3 } }, seed).fill(15).start();
      expect(h.traitors().length).toBe(3);
      const human = h.traitors().at(-1)!;
      for (const p of h.state.players) p.isBot = p.id !== human;
      h.advanceTo('NIGHT');
      const rng = seededRng(seed);
      const bots = h.state.players.filter((p) => p.isBot).map((p) => p.id);
      const play = () => {
        for (let i = 0; i < 200; i++) {
          const id = bots[rng.int(bots.length)]!;
          const cmd = botCommand(h.state, id, rng);
          if (cmd?.type === 'SubmitNightPick') h.run(cmd, false);
        }
      };
      play(); // bots pick first among themselves
      const victim = h.faithful()[0]!;
      h.run({ type: 'SubmitNightPick', actorId: human, kind: 'murder', targetId: victim });
      play();
      h.advance();
      expect(h.state.players.find((p) => p.id === victim)!.status, `seed ${seed}`).toBe('murdered');
    }
  });
});
