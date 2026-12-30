import { bigint, boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

/**
 * Storage design (see docs/ARCHITECTURE.md):
 * - `games` holds only public, queryable columns (code, status, deadlines).
 * - `game_state` holds the full engine state, including every secret. It is
 *   read and written ONLY through src/secrets.ts.
 * - `events` is the append-only audit log and the SSE sync source.
 */

export const games = pgTable('games', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  status: text('status').notNull(), // lobby | running | paused | finished | abandoned
  stepIndex: integer('step_index').notNull().default(-1),
  stepClosesAt: timestamp('step_closes_at', { withTimezone: true }),
  nextWakeAt: timestamp('next_wake_at', { withTimezone: true }),
  seq: bigint('seq', { mode: 'number' }).notNull().default(0),
  hasBots: boolean('has_bots').notNull().default(false),
  rematchOf: text('rematch_of'),
  /** sha256 of the table-screen token (public-only viewer); null until the host makes one. */
  tableTokenHash: text('table_token_hash'),
  /** 4-digit PIN that unlocks the table screen at /table/CODE. Plain text: the table view is public-only and the host must see it again. */
  tablePin: text('table_pin'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const gameState = pgTable('game_state', {
  gameId: text('game_id')
    .primaryKey()
    .references(() => games.id, { onDelete: 'cascade' }),
  state: jsonb('state').notNull(),
});

export const players = pgTable(
  'players',
  {
    id: text('id').primaryKey(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    nameLower: text('name_lower').notNull(),
    pinHash: text('pin_hash').notNull(),
    pinAttempts: integer('pin_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    isHost: boolean('is_host').notNull().default(false),
    isBot: boolean('is_bot').notNull().default(false),
    active: boolean('active').notNull().default(true), // false once rejected/removed so the name can be reused
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('players_game_idx').on(t.gameId), index('players_name_idx').on(t.gameId, t.nameLower)],
);

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    playerId: text('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeen: timestamp('last_seen', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('sessions_token_idx').on(t.tokenHash)],
);

export const events = pgTable(
  'events',
  {
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    type: text('type').notNull(),
    audience: jsonb('audience').notNull(),
    payload: jsonb('payload').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.seq] })],
);

export const messages = pgTable(
  'messages',
  {
    id: text('id').primaryKey(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(),
    senderId: text('sender_id'),
    body: text('body').notNull(),
    replyTo: text('reply_to'),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('messages_channel_idx').on(t.gameId, t.channel, t.seq)],
);

export const messageReactions = pgTable(
  'message_reactions',
  {
    messageId: text('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    playerId: text('player_id').notNull(),
    emoji: text('emoji').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.playerId, t.emoji] }), index('reactions_game_idx').on(t.gameId)],
);

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    endpoint: text('endpoint').primaryKey(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    playerId: text('player_id').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('push_game_idx').on(t.gameId)],
);
