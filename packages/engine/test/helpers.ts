import { createHash } from 'node:crypto';
import type { EngineEvent } from '@traitors/shared';
import {
  type Command,
  type Ctx,
  type GameConfigInput,
  type GameState,
  checkEventAudiences,
  checkInvariants,
  createGame,
  decide,
  seededRng,
} from '../src';

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const AV = { emoji: '🦊', color: '#b91c1c' };

export class Harness {
  state: GameState;
  now: Date;
  ctx: Ctx;
  events: EngineEvent[] = [];
  hostId = 'p0';

  constructor(config: GameConfigInput, seed = 1, start = new Date('2026-12-28T09:00:00Z')) {
    this.now = start;
    const rng = seededRng(seed);
    this.ctx = { now: this.now, rng, sha256 };
    // Launch pages, the shortlist, the staged flow and last-traitor recruitment change the flow;
    // tests opt in to them explicitly (older tests keep the scheduled recruitment night).
    const c = config as GameConfigInput & { advantages?: Record<string, unknown>; recruitment?: Record<string, unknown> };
    config = {
      briefings: false,
      theatre: false,
      ...c,
      advantages: { shortlist: false, ...(c.advantages ?? {}) },
      recruitment: { mode: 'after_murder', ...(c.recruitment ?? {}) },
    } as GameConfigInput;
    this.state = createGame({ id: 'g1', code: 'TESTGM', config, host: { id: this.hostId, name: 'Host', avatar: AV }, now: start });
  }

  run(cmd: Command, expectOk = true) {
    this.ctx.now = this.now;
    const res = decide(this.state, cmd, this.ctx);
    if (!res.ok) {
      if (expectOk) throw new Error(`${cmd.type} failed: ${res.error}`);
      return res;
    }
    const inv = checkInvariants(res.state);
    if (inv.length) throw new Error(`Invariant failure after ${cmd.type}: ${inv.join('; ')}`);
    const aud = checkEventAudiences(res.events);
    if (aud.length) throw new Error(`Audience failure after ${cmd.type}: ${aud.join('; ')}`);
    this.state = res.state;
    this.events.push(...res.events);
    return res;
  }

  fill(n: number) {
    for (let i = 1; i < n; i++) {
      const id = `p${i}`;
      this.run({ type: 'JoinGame', playerId: id, name: `Player ${i}`, avatar: AV });
      this.run({ type: 'ApprovePlayer', actorId: this.hostId, playerId: id });
    }
    return this;
  }

  start() {
    this.run({ type: 'StartGame', actorId: this.hostId });
    return this;
  }

  advance() {
    return this.run({ type: 'HostAdvance', actorId: this.hostId, stepIndex: this.state.stepIndex });
  }

  tick(ms = 0) {
    this.now = new Date(this.now.getTime() + ms);
    return this.run({ type: 'Tick' });
  }

  get step() {
    return this.state.steps[this.state.stepIndex]!;
  }

  /** Advance the host through steps until the current step is of `kind`. */
  advanceTo(kind: string, max = 50) {
    for (let i = 0; i < max && this.step.kind !== kind; i++) {
      if (this.step.kind === 'ROUNDTABLE') this.finishRoundtableNoVotes();
      else this.advance();
    }
    if (this.step.kind !== kind) throw new Error(`never reached ${kind}, at ${this.step.kind}`);
  }

  finishRoundtableNoVotes() {
    // Closing with no votes = no banishment; then continue.
    while (this.state.roundtable && this.state.roundtable.phase !== 'done') {
      if (this.state.roundtable.phase === 'revealing') this.tick(60_000);
      else this.advance();
    }
    this.advance();
  }

  /** Complete a paced reveal by ticking time forward. */
  completeReveal() {
    for (let i = 0; i < 100 && this.state.roundtable?.phase === 'revealing'; i++) this.tick(this.state.config.voting.revealPacingMs);
  }

  alive() {
    return this.state.players.filter((p) => p.status === 'alive').map((p) => p.id);
  }
  traitors() {
    return this.alive().filter((id) => this.state.roles[id]?.role === 'traitor');
  }
  faithful() {
    return this.alive().filter((id) => this.state.roles[id]?.role === 'faithful');
  }
}
