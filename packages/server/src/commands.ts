/**
 * Command service (section 5.3): validated command → per-game lock →
 * engine.decide → persist state + events → publish. One of only two modules
 * allowed to import the secrets module.
 */
import { eq } from 'drizzle-orm';
import {
  type Command,
  type GameState,
  botCommand,
  canWrite,
  channelReaders,
  createGame as engineCreateGame,
  decide,
  nextWakeAt,
  stepLabel,
} from '@traitors/engine';
import { type Tx, games, getDb, getMessage, insertEvents, insertMessage, insertPlayer, setPlayerActive, setReaction, gameById } from '@traitors/db';
import { insertState, loadState, loadStateLocked, saveState } from '@traitors/db/secrets';
import type { Audience, Avatar, ChatReplyRef, EngineEvent, StoredEvent } from '@traitors/shared';
import { bus } from './bus';
import { pushForEvents } from './push';
import { clock } from './clock';
import { cryptoRng, hashPin, newGameCode, sha256, uuidv7 } from './crypto';

export type ServiceResult<T = object> = ({ ok: true } & T) | { ok: false; error: string; status: number };

// ---------------------------------------------------------------------------
// Per-game serialisation: in-process queue + Postgres advisory lock inside the
// transaction. Double clicks and vote races become safe by construction.
// ---------------------------------------------------------------------------

const g = globalThis as unknown as { __traitorsLocks?: Map<string, Promise<unknown>> };
const locks = (g.__traitorsLocks ??= new Map());

async function withGameLock<T>(gameId: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(gameId) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  const chained = prev.then(() => mine);
  locks.set(gameId, chained);
  await prev.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(gameId) === chained) locks.delete(gameId);
  }
}

interface Mutation {
  state: GameState;
  events: EngineEvent[];
  /** Chat messages to store; each also becomes a CHAT_MESSAGE event. */
  messages?: Array<{ channel: string; senderId: string | null; body: string; audienceIds: string[] | 'public'; replyTo?: ChatReplyRef | null }>;
  before?: (tx: Tx) => Promise<void>;
}

/** Load (locked), mutate, persist and publish, atomically. */
async function transact(
  gameId: string,
  fn: (state: GameState, now: Date) => Mutation | { ok: false; error: string; status: number } | null,
): Promise<ServiceResult<{ events: StoredEvent[]; state: GameState | null }>> {
  return withGameLock(gameId, async () => {
    const db = await getDb();
    const res = await db.transaction(async (tx) => {
      const state = await loadStateLocked(tx, gameId);
      if (!state) return { ok: false as const, error: 'Game not found', status: 404 };
      const now = clock.now();
      const m = fn(state, now);
      if (m === null) return { ok: true as const, events: [] as StoredEvent[], state };
      if ('ok' in m) return m;
      await m.before?.(tx);
      const [row] = await tx.select({ seq: games.seq }).from(games).where(eq(games.id, gameId));
      let seq = row?.seq ?? 0;
      const createdAt = now.toISOString();
      const stored: StoredEvent[] = [];
      const allMessages = [...(m.messages ?? []), ...systemMessages(m.state, m.events)];
      for (const e of m.events) stored.push({ ...e, seq: ++seq, createdAt });
      for (const msg of allMessages) {
        const id = uuidv7();
        const s = ++seq;
        await insertMessage(tx, { id, gameId, channel: msg.channel, senderId: msg.senderId, body: msg.body, replyTo: msg.replyTo?.id ?? null, seq: s, createdAt: now });
        stored.push({
          type: 'CHAT_MESSAGE',
          audience: msg.audienceIds === 'public' ? { kind: 'public' } : { kind: 'players', ids: msg.audienceIds },
          payload: { id, channel: msg.channel, senderId: msg.senderId, body: msg.body, createdAt, seq: s, replyTo: msg.replyTo ?? null, reactions: {} },
          seq: s,
          createdAt,
        });
      }
      await insertEvents(tx, gameId, stored);
      await saveState(tx, gameId, m.state);
      await tx
        .update(games)
        .set({
          name: m.state.name,
          status: m.state.status,
          stepIndex: m.state.stepIndex,
          stepClosesAt: m.state.stepClosesAt ? new Date(m.state.stepClosesAt) : null,
          nextWakeAt: (() => {
            const w = nextWakeAt(m.state);
            return w ? new Date(w) : null;
          })(),
          seq,
          updatedAt: now,
        })
        .where(eq(games.id, gameId));
      return { ok: true as const, events: stored, state: m.state };
    });
    if (res.ok && res.events.length) {
      bus.publish(gameId, res.events);
      const st = res.state;
      if (st) void pushForEvents(gameId, st.name, st.code, res.events, st.players.filter((p) => p.status !== 'removed').map((p) => ({ id: p.id, name: p.name })));
    }
    return res;
  });
}

/** Run an engine command against a game. */
export async function runCommand(gameId: string, cmd: Command, before?: (tx: Tx, state: GameState) => Promise<void>) {
  const res = await transact(gameId, (state, now) => {
    const r = decide(state, cmd, { now, rng: cryptoRng, sha256 });
    if (!r.ok) return r;
    if (r.events.length === 0) return null; // nothing happened (e.g. a stale advance or an idle tick)
    return { state: r.state, events: r.events, before: before ? (tx) => before(tx, r.state) : undefined };
  });
  // Rejected or removed players free their names for reuse.
  if (res.ok) {
    for (const e of res.events) {
      if ((e.type === 'PLAYER_REJECTED' || e.type === 'PLAYER_REMOVED') && res.state?.status === 'lobby') {
        await setPlayerActive(await getDb(), String(e.payload.playerId), false);
      }
    }
  }
  return res;
}

// ---------------------------------------------------------------------------
// Creation and joining
// ---------------------------------------------------------------------------

export async function createGame(input: {
  config: unknown;
  host: { name: string; pin: string; avatar: Avatar };
}): Promise<ServiceResult<{ gameId: string; code: string; hostPlayerId: string }>> {
  const db = await getDb();
  const gameId = uuidv7();
  const hostPlayerId = uuidv7();
  let code = newGameCode();
  for (let i = 0; i < 5; i++) {
    const existing = await db.select({ id: games.id }).from(games).where(eq(games.code, code));
    if (existing.length === 0) break;
    code = newGameCode();
  }
  const now = clock.now();
  let state: GameState;
  try {
    state = engineCreateGame({ id: gameId, code, config: input.config, host: { id: hostPlayerId, name: input.host.name, avatar: input.host.avatar }, now });
  } catch (e) {
    return { ok: false, error: `Invalid settings: ${e instanceof Error ? e.message.slice(0, 300) : 'unknown'}`, status: 400 };
  }
  const pinHash = await hashPin(input.host.pin);
  await db.transaction(async (tx) => {
    await tx.insert(games).values({ id: gameId, code, name: state.name, status: 'lobby', seq: 1, createdAt: now, updatedAt: now });
    await insertState(tx, gameId, state);
    await insertPlayer(tx, {
      id: hostPlayerId,
      gameId,
      displayName: input.host.name,
      nameLower: input.host.name.toLowerCase(),
      pinHash,
      isHost: true,
      createdAt: now,
    });
    await insertEvents(tx, gameId, [
      { seq: 1, type: 'GAME_CREATED', audience: { kind: 'public' }, payload: { code, name: state.name }, createdAt: now.toISOString() },
    ]);
  });
  return { ok: true, gameId, code, hostPlayerId };
}

export async function joinGame(
  gameId: string,
  input: { name: string; pin: string; avatar: Avatar; isBot?: boolean },
): Promise<ServiceResult<{ playerId: string }>> {
  const playerId = uuidv7();
  const pinHash = await hashPin(input.pin);
  const res = await runCommand(gameId, { type: 'JoinGame', playerId, name: input.name, avatar: input.avatar, isBot: input.isBot }, async (tx) => {
    await insertPlayer(tx, {
      id: playerId,
      gameId,
      displayName: input.name,
      nameLower: input.name.toLowerCase(),
      pinHash,
      isBot: input.isBot ?? false,
    });
  });
  if (!res.ok) return res;
  return { ok: true, playerId };
}

// ---------------------------------------------------------------------------
// Chat (section 10)
// ---------------------------------------------------------------------------

const chatRate = new Map<string, number[]>();

const audienceOf = (readers: string[] | 'public'): Audience => (readers === 'public' ? { kind: 'public' } : { kind: 'players', ids: readers });

export async function sendChat(gameId: string, playerId: string, channel: string, body: string, replyToId?: string | null) {
  let replyTo: ChatReplyRef | null = null;
  if (replyToId) {
    const target = await getMessage(await getDb(), gameId, replyToId);
    if (!target || target.channel !== channel) return { ok: false as const, error: 'That message is gone.', status: 404 };
    replyTo = { id: target.id, senderId: target.senderId, body: target.body.slice(0, 120) };
  }
  const key = `${gameId}:${playerId}`;
  const now = Date.now();
  const recent = (chatRate.get(key) ?? []).filter((t) => now - t < 10_000);
  if (recent.length >= 5) return { ok: false as const, error: 'Slow down a little.', status: 429 };
  recent.push(now);
  chatRate.set(key, recent);

  return transact(gameId, (state) => {
    if (!canWrite(state, playerId, channel)) return { ok: false, error: 'You cannot post here right now.', status: 403 };
    const readers = channelReaders(state, channel);
    return { state, events: [], messages: [{ channel, senderId: playerId, body, audienceIds: readers, replyTo }] };
  });
}

/** Toggle an emoji reaction. Readers of the channel see it live. */
export async function reactChat(gameId: string, playerId: string, channel: string, messageId: string, emoji: string, on: boolean) {
  const target = await getMessage(await getDb(), gameId, messageId);
  if (!target || target.channel !== channel) return { ok: false as const, error: 'That message is gone.', status: 404 };
  return transact(gameId, (state) => {
    if (!canWrite(state, playerId, channel)) return { ok: false, error: 'You cannot react here right now.', status: 403 };
    return {
      state,
      events: [{ type: 'CHAT_REACTION', audience: audienceOf(channelReaders(state, channel)), payload: { channel, messageId, emoji, playerId, on } }],
      before: (tx) => setReaction(tx, { messageId, gameId, playerId, emoji }, on),
    };
  });
}

const typingRate = new Map<string, number>();

/** "X is typing…": ephemeral, never stored, sent only to the channel's readers. */
export async function typingSignal(gameId: string, playerId: string, channel: string) {
  const key = `${gameId}:${playerId}:${channel}`;
  const now = Date.now();
  if (now - (typingRate.get(key) ?? 0) < 2000) return { ok: true as const };
  typingRate.set(key, now);
  const state = await loadState(await getDb(), gameId);
  if (!state) return { ok: false as const, error: 'Game not found', status: 404 };
  if (!canWrite(state, playerId, channel)) return { ok: false as const, error: 'Not allowed', status: 403 };
  bus.publishEphemeral(gameId, { type: 'typing', audience: audienceOf(channelReaders(state, channel)), payload: { channel, playerId } });
  return { ok: true as const };
}

// ---------------------------------------------------------------------------
// Inline system messages in the public channel, derived ONLY from public events.
// ---------------------------------------------------------------------------

function systemMessages(state: GameState, events: EngineEvent[]): NonNullable<Mutation['messages']> {
  const name = (id: unknown) => state.players.find((p) => p.id === id)?.name ?? 'Someone';
  const out: string[] = [];
  for (const e of events) {
    if (e.audience.kind !== 'public') continue;
    const p = e.payload;
    switch (e.type) {
      case 'GAME_STARTED':
        out.push(`The game has begun. ${p.playerCount} players, ${p.traitorCount} traitor${p.traitorCount === 1 ? '' : 's'} among you.`);
        break;
      case 'STEP_OPENED': {
        const label = stepLabel({ kind: p.kind as never, variant: p.variant as string | null });
        if (p.kind === 'NIGHT') out.push('🌙 Night falls. The round table is silent until morning.');
        else if (p.kind === 'ROUNDTABLE') out.push('🕯️ The round table is open.');
        else if (p.kind === 'MINIGAME') out.push('🎯 A new mission has begun.');
        else if (p.kind === 'ENDGAME_DECISION') out.push('⚖️ The endgame: end the game, or banish again?');
        else if (p.kind !== 'FINALE' && p.kind !== 'MORNING') out.push(`— ${label} —`);
        break;
      }
      case 'TIE_REVOTE_STARTED':
        out.push(`It's a tie between ${(p.tiedIds as string[]).map(name).join(' and ')}. Vote again, for one of them only.`);
        break;
      case 'RANDOM_TIEBREAK':
        out.push(`Still tied. Fate has chosen ${name(p.chosenId)}.`);
        break;
      case 'PLAYER_BANISHED':
        out.push(p.role ? `${name(p.playerId)} has been banished. They were a ${p.role === 'traitor' ? 'TRAITOR' : 'Faithful'}.` : `${name(p.playerId)} has been banished.`);
        break;
      case 'NO_BANISHMENT':
        out.push('Nobody was banished.');
        break;
      case 'MORNING_ANNOUNCEMENT':
        out.push(p.victimId ? `☀️ ${name(p.victimId)} was murdered in the night.` : '☀️ The night passed quietly. Nobody was murdered.');
        break;
      case 'PLAYER_MURDERED':
        out.push(`${name(p.playerId)} has been murdered.`);
        break;
      case 'PLAYER_REMOVED':
        if (state.status !== 'lobby') out.push(`${name(p.playerId)} has left the game.`);
        break;
      case 'GAME_FINISHED':
        out.push(p.winner === 'faithful' ? '🏆 The game is over. The Faithful win!' : '🗡️ The game is over. The Traitors win!');
        break;
      default:
        break;
    }
  }
  return out.map((body) => ({ channel: 'public', senderId: null, body, audienceIds: 'public' as const }));
}

/**
 * Dev bots: let one random bot act. Runs through the same engine path as a
 * human command; lives here because choosing an action needs the full state.
 */
export async function runBotTurn(gameId: string, rngSeed = Math.random()) {
  return transact(gameId, (state, now) => {
    const bots = state.players.filter((p) => p.isBot);
    if (bots.length === 0 || state.status !== 'running') return null;
    const start = Math.floor(rngSeed * bots.length);
    for (let i = 0; i < bots.length; i++) {
      const bot = bots[(start + i) % bots.length]!;
      const cmd = botCommand(state, bot.id, cryptoRng);
      if (!cmd) continue;
      const r = decide(state, cmd, { now, rng: cryptoRng, sha256 });
      if (r.ok && r.events.length) return { state: r.state, events: r.events };
    }
    return null;
  });
}

export async function gameExists(gameId: string) {
  return !!(await gameById(await getDb(), gameId));
}
