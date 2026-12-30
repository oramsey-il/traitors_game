import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { StoredEvent } from '@traitors/shared';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;

const svc = await import('../src');
const AV = { emoji: '🦊', color: '#b91c1c' };

let gameId = '';
let hostId = '';
const ids: string[] = [];

beforeAll(async () => {
  const res = await svc.createGame({ config: { name: 'Service test', days: 1 }, host: { name: 'Oliver', pin: '1234', avatar: AV } });
  if (!res.ok) throw new Error(res.error);
  gameId = res.gameId;
  hostId = res.hostPlayerId;
  ids.push(hostId);
  for (let i = 1; i < 9; i++) {
    const j = await svc.joinGame(gameId, { name: `Friend ${i}`, pin: '0000', avatar: AV });
    if (!j.ok) throw new Error(j.error);
    ids.push(j.playerId);
    const a = await svc.runCommand(gameId, { type: 'ApprovePlayer', actorId: hostId, playerId: j.playerId });
    if (!a.ok) throw new Error(a.error);
  }
});

describe('auth', () => {
  it('logs in with name + PIN and locks after 5 failures', async () => {
    const ok = await svc.login(gameId, 'friend 1', '0000');
    expect(ok.ok).toBe(true);
    for (let i = 0; i < 5; i++) expect((await svc.login(gameId, 'Friend 2', '9999')).ok).toBe(false);
    const locked = await svc.login(gameId, 'Friend 2', '0000');
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.status).toBe(429);
  });

  it('rejects a duplicate name', async () => {
    const dup = await svc.joinGame(gameId, { name: 'friend 3', pin: '1111', avatar: AV });
    expect(dup.ok).toBe(false);
  });

  it('sessions round-trip', async () => {
    const token = await svc.createSession(gameId, ids[1]!, 'test');
    expect(await svc.sessionFromToken(token)).toEqual({ gameId, playerId: ids[1] });
    expect(await svc.sessionFromToken('nope')).toBeNull();
  });
});

describe('game through the service', () => {
  it('starts, persists, and serves viewer-scoped state and events', async () => {
    const seen: StoredEvent[] = [];
    const unsub = svc.bus.subscribe(gameId, (e) => seen.push(e));
    const start = await svc.runCommand(gameId, { type: 'StartGame', actorId: hostId });
    expect(start.ok).toBe(true);
    unsub();
    expect(seen.length).toBeGreaterThan(3);
    // seqs are strictly increasing
    seen.forEach((e, i) => i > 0 && expect(e.seq).toBeGreaterThan(seen[i - 1]!.seq));

    const states = await Promise.all(ids.map((id) => svc.viewerState(gameId, { kind: 'player', playerId: id })));
    const traitors = states.filter((s) => s!.me!.role === 'traitor');
    expect(traitors).toHaveLength(2);
    // Faithful see no traitor list; traitors see each other
    for (const s of states) {
      if (s!.me!.role === 'faithful') {
        expect(s!.traitors).toBeNull();
        expect(s!.lair).toBeNull();
      } else expect(s!.traitors).toHaveLength(2);
    }
    // Same keys for traitor and faithful snapshots (section 8.4)
    const keys = (o: object) => Object.keys(o).sort().join(',');
    expect(keys(traitors[0]!)).toBe(keys(states.find((s) => s!.me!.role === 'faithful')!));

    // Event filtering: a faithful never receives role-audience or system events
    const faithfulId = states.find((s) => s!.me!.role === 'faithful')!.me!.id;
    const fe = await svc.visibleEventsSince(gameId, { kind: 'player', playerId: faithfulId }, 0);
    expect(fe.some((e) => e.type === 'TRAITORS_REVEALED_TO_TRAITORS')).toBe(false);
    expect(fe.filter((e) => e.type === 'ROLE_ASSIGNED')).toHaveLength(1);
    const te = await svc.visibleEventsSince(gameId, { kind: 'table' }, 0);
    expect(te.every((e) => e.audience.kind === 'public')).toBe(true);
  });

  it('host advance is idempotent per step index', async () => {
    const before = await svc.viewerState(gameId, { kind: 'player', playerId: hostId });
    const idx = before!.game.stepIndex;
    await Promise.all([
      svc.runCommand(gameId, { type: 'HostAdvance', actorId: hostId, stepIndex: idx }),
      svc.runCommand(gameId, { type: 'HostAdvance', actorId: hostId, stepIndex: idx }),
      svc.runCommand(gameId, { type: 'HostAdvance', actorId: hostId, stepIndex: idx }),
    ]);
    const after = await svc.viewerState(gameId, { kind: 'player', playerId: hostId });
    expect(after!.game.stepIndex).toBe(idx + 1);
  });

  it('chat permissions: traitors channel hidden from faithful, public locked at night', async () => {
    const states = await Promise.all(ids.map((id) => svc.viewerState(gameId, { kind: 'player', playerId: id })));
    const t = states.find((s) => s!.me!.role === 'traitor')!.me!.id;
    const f = states.find((s) => s!.me!.role === 'faithful')!.me!.id;
    expect((await svc.sendChat(gameId, f, 'traitors', 'let me in')).ok).toBe(false);
    expect((await svc.sendChat(gameId, t, 'traitors', 'psst')).ok).toBe(true);
    expect((await svc.sendChat(gameId, f, 'public', 'hello all')).ok).toBe(true);
    const fh = await svc.chatHistory(gameId, f, 'traitors', null);
    expect(fh.ok).toBe(false);
    const th = await svc.chatHistory(gameId, t, 'traitors', null);
    expect(th.ok && th.messages.map((m) => m.body)).toEqual(['psst']);
    const fe = await svc.visibleEventsSince(gameId, { kind: 'player', playerId: f }, 0);
    expect(fe.some((e) => e.type === 'CHAT_MESSAGE' && e.payload.body === 'psst')).toBe(false);

    // Advance to the night and check the lock
    for (let i = 0; i < 20; i++) {
      const s = await svc.viewerState(gameId, { kind: 'player', playerId: hostId });
      if (s!.step?.kind === 'NIGHT') break;
      if (s!.step?.kind === 'ROUNDTABLE' && s!.step.phase === 'revealing') {
        svc.warpClock(60_000);
        await svc.runCommand(gameId, { type: 'Tick' });
        continue;
      }
      await svc.runCommand(gameId, { type: 'HostAdvance', actorId: hostId, stepIndex: s!.game.stepIndex });
    }
    const night = await svc.viewerState(gameId, { kind: 'player', playerId: f });
    expect(night!.step?.kind).toBe('NIGHT');
    const alive = night!.players.find((p) => p.id === f)!.publicStatus === 'alive';
    if (alive) expect((await svc.sendChat(gameId, f, 'public', 'anyone awake?')).ok).toBe(false);
  });

  it('replies, reactions and typing stay inside the channel audience', async () => {
    const states = await Promise.all(ids.map((id) => svc.viewerState(gameId, { kind: 'player', playerId: id })));
    const t = states.find((s) => s!.me!.role === 'traitor')!.me!.id;
    const f = states.find((s) => s!.me!.role === 'faithful')!.me!.id;
    const hist = await svc.chatHistory(gameId, t, 'traitors', null);
    const first = hist.ok ? hist.messages[0]! : null;
    expect(first).not.toBeNull();
    expect((await svc.sendChat(gameId, t, 'traitors', 'agreed', first!.id)).ok).toBe(true);
    // A reply must point into the same channel.
    expect((await svc.sendChat(gameId, t, 'graveyard', 'x', first!.id)).ok).toBe(false);
    expect((await svc.reactChat(gameId, t, 'traitors', first!.id, '🗡️', true)).ok).toBe(true);
    expect((await svc.reactChat(gameId, f, 'traitors', first!.id, '👍', true)).ok).toBe(false);
    const th = await svc.chatHistory(gameId, t, 'traitors', null);
    if (!th.ok) throw new Error('history');
    expect(th.messages.at(-1)!.replyTo?.id).toBe(first!.id);
    expect(th.messages[0]!.reactions).toEqual({ '🗡️': [t] });
    const fe = await svc.visibleEventsSince(gameId, { kind: 'player', playerId: f }, 0);
    expect(fe.some((e) => e.type === 'CHAT_REACTION')).toBe(false);

    const got: Array<{ audience: unknown }> = [];
    const unsub = svc.bus.subscribeEphemeral(gameId, (sig) => got.push(sig));
    expect((await svc.typingSignal(gameId, f, 'traitors')).ok).toBe(false);
    expect((await svc.typingSignal(gameId, t, 'traitors')).ok).toBe(true);
    unsub();
    expect(got).toHaveLength(1);
    const { canSee } = await import('@traitors/shared');
    const sig = got[0] as { audience: Parameters<typeof canSee>[0] };
    expect(canSee(sig.audience, { kind: 'player', playerId: f })).toBe(false);
    expect(canSee(sig.audience, { kind: 'player', playerId: t })).toBe(true);
    expect(canSee(sig.audience, { kind: 'table' })).toBe(false);
  });

  it('push texts are generic and mentions reach only readers', () => {
    const players = [
      { id: 'a', name: 'Ann' },
      { id: 'b', name: 'Bob' },
    ];
    const ev = (type: string, audience: StoredEvent['audience'], payload: Record<string, unknown>): StoredEvent => ({ type: type as never, audience, payload, seq: 1, createdAt: '' });
    const notes = svc.notificationsFor(
      [
        ev('STEP_OPENED', { kind: 'public' }, { kind: 'NIGHT' }),
        ev('CHAT_MESSAGE', { kind: 'players', ids: ['a'] }, { senderId: 'a', body: 'hey @bob' }),
        ev('CHAT_MESSAGE', { kind: 'players', ids: ['a', 'b'] }, { senderId: 'a', body: 'hey @Bob' }),
        ev('MURDER_RESOLVED', { kind: 'system' }, { victimId: 'b' }),
      ],
      players,
    );
    expect(notes).toEqual([
      { body: 'Night falls.', to: null, tag: 'step' },
      { body: 'Someone mentioned you in chat.', to: ['b'], tag: 'mention' },
    ]);
  });

  it('table tokens: only the current token works', async () => {
    const a = await svc.createTableToken(gameId);
    const { gameById, getDb } = await import('@traitors/db');
    const row1 = await gameById(await getDb(), gameId);
    expect(svc.tableTokenOk(row1!.tableTokenHash, a)).toBe(true);
    const b = await svc.createTableToken(gameId);
    const row2 = await gameById(await getDb(), gameId);
    expect(svc.tableTokenOk(row2!.tableTokenHash, a)).toBe(false);
    expect(svc.tableTokenOk(row2!.tableTokenHash, b)).toBe(true);
    expect(svc.tableTokenOk(row2!.tableTokenHash, null)).toBe(false);
    const view = await svc.viewerState(gameId, { kind: 'table' });
    expect(view!.me).toBeNull();
    expect(view!.lair).toBeNull();
  });

  it('table PIN: made at creation, unlocks only with the right PIN, a new PIN signs old screens out', async () => {
    const { gameById, getDb } = await import('@traitors/db');
    const row = (await gameById(await getDb(), gameId))!;
    expect(row.tablePin).toMatch(/^\d{4}$/);
    expect(await svc.tablePinFor(gameId)).toBe(row.tablePin);
    const wrong = row.tablePin === '0000' ? '0001' : '0000';
    expect(svc.unlockTable(row, wrong)).toBeNull();
    expect(svc.unlockTable(row, '12345')).toBeNull();
    expect(svc.unlockTable(row, '')).toBeNull();
    const t = svc.unlockTable(row, row.tablePin!)!;
    expect(t).toMatch(/^p\./);
    expect(t).not.toContain(row.tablePin);
    expect(svc.tableAccessOk(row, t)).toBe(true);
    expect(svc.tableAccessOk(row, 'p.forged')).toBe(false);
    expect(svc.tableAccessOk(row, null)).toBe(false);
    // The older random link token keeps working alongside.
    const legacy = await svc.createTableToken(gameId);
    const row2 = (await gameById(await getDb(), gameId))!;
    expect(svc.tableAccessOk(row2, legacy)).toBe(true);
    expect(svc.tableAccessOk(row2, t)).toBe(true);
    // A new PIN invalidates PIN-made tokens, and the new PIN works.
    const fresh = await svc.regenerateTablePin(gameId);
    expect(fresh).toMatch(/^\d{4}$/);
    expect(fresh).not.toBe(row.tablePin);
    const row3 = (await gameById(await getDb(), gameId))!;
    expect(row3.tablePin).toBe(fresh);
    expect(svc.tableAccessOk(row3, t)).toBe(false);
    expect(svc.unlockTable(row3, row.tablePin!)).toBeNull();
    expect(svc.tableAccessOk(row3, svc.unlockTable(row3, fresh))).toBe(true);
    expect(svc.tableAccessOk(row3, legacy)).toBe(true);
  });

  it('table PIN: older games without one get one on first ask', async () => {
    const { gameById, getDb, games } = await import('@traitors/db');
    const { eq } = await import('drizzle-orm');
    const res = await svc.createGame({ config: { name: 'Old game', days: 1 }, host: { name: 'Host', pin: '1234', avatar: AV } });
    if (!res.ok) throw new Error(res.error);
    const db = await getDb();
    await db.update(games).set({ tablePin: null }).where(eq(games.id, res.gameId));
    expect((await gameById(db, res.gameId))!.tablePin).toBeNull();
    const pin = await svc.tablePinFor(res.gameId);
    expect(pin).toMatch(/^\d{4}$/);
    expect(await svc.tablePinFor(res.gameId)).toBe(pin);
    expect((await gameById(db, res.gameId))!.tablePin).toBe(pin);
  });

  it('bots can play a whole 1-day game to the finale through the service', async () => {
    const res = await svc.createGame({ config: { name: 'Bots', days: 1, rehearsal: { enabled: true, speed: 60 } }, host: { name: 'Host', pin: '1234', avatar: AV } });
    if (!res.ok) throw new Error(res.error);
    const filled = await svc.fillBots(res.gameId, 8);
    expect(filled.added).toBe(8);
    expect((await svc.runCommand(res.gameId, { type: 'StartGame', actorId: res.hostPlayerId })).ok).toBe(true);
    for (let i = 0; i < 3000; i++) {
      const s = await svc.viewerState(res.gameId, { kind: 'player', playerId: res.hostPlayerId });
      if (s!.game.status === 'finished') break;
      await svc.runBotTurn(res.gameId, Math.random());
      if (i % 5 === 0) {
        // the host is a human here: advance sometimes, and let time pass
        svc.warpClock(20_000);
        await svc.runCommand(res.gameId, { type: 'Tick' });
      }
      if (i % 17 === 0 && s!.host?.advanceLabel) await svc.runCommand(res.gameId, { type: 'HostAdvance', actorId: res.hostPlayerId, stepIndex: s!.game.stepIndex });
    }
    const end = await svc.viewerState(res.gameId, { kind: 'player', playerId: res.hostPlayerId });
    expect(end!.game.status).toBe('finished');
    expect(end!.outcome?.commitment?.verified).toBe(true);
    const rep = await svc.replay(res.gameId);
    expect(rep.ok && rep.events.some((e) => e.type === 'VOTE_CAST')).toBe(true);
  });
});

describe('secrecy by construction (section 8.3)', () => {
  it('only the server adapters import the secrets module', () => {
    const root = path.resolve(__dirname, '../../..');
    const allowed = new Set([
      path.join(root, 'packages/server/src/commands.ts'),
      path.join(root, 'packages/server/src/views.ts'),
      path.join(root, 'packages/db/src/index.ts'),
    ]);
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        if (f === 'node_modules' || f === '.next' || f.startsWith('.')) continue;
        const p = path.join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(f) && !p.includes(`${path.sep}test${path.sep}`)) {
          const src = readFileSync(p, 'utf8');
          if (/from ['"](@traitors\/db\/secrets|\.\/secrets|\.\.\/secrets)['"]/.test(src) && !allowed.has(p) && !p.endsWith('secrets.ts')) offenders.push(p);
        }
      }
    };
    walk(path.join(root, 'apps'));
    walk(path.join(root, 'packages'));
    expect(offenders).toEqual([]);
    // and db/index.ts must not re-export it
    expect(readFileSync(path.join(root, 'packages/db/src/index.ts'), 'utf8')).not.toContain('secrets');
  });
});
