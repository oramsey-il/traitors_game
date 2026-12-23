# Traitors — Product Spec & Technical Design

Working title: **Traitors** (repo: `traitors-app`). A mobile-first, multi-game, replayable web app for playing a BBC *The Traitors*-style social deduction game with friends over several days, remote and in person.

---

## 0. How to use this document (instructions for Claude Code)

- Read the whole document before writing code. Everything marked **DEFAULT** is a decision already made; do not ask about it, just build it and keep it configurable where the text says so.
- Build in the milestones in section 18. M1 (MVP) must be fully playable end to end before starting M2.
- Keep the domain engine (section 7) **pure and unit-tested**. All rules live there, never in route handlers or React components.
- The single most important non-functional requirement is **secrecy** (section 8). A leaked role, vote or traitor message ruins the game. Write leak tests early.
- The host is also a player. The host tooling must be **role-blind** (section 8.3).
- Number of players and number of days are **per-game configuration**, not constants. Nothing may hardcode 9 players, 2 traitors or 4 days (section 4). A **1-day single-session game** (one evening) is a first-class format, not a special case (section 4.3b).
- Use TypeScript strict mode everywhere. Validate every external input with zod.

---

## 1. Product summary

### 1.1 Principles

1. **Table-first.** The app replaces the physical props (cards, envelopes, ballot box, murder tap on the shoulder). It does not replace the people.
2. **Secrecy by construction.** Secret data never leaves the server for a client that is not allowed to see it.
3. **Everyone looks equally busy.** In person, phone use must not reveal who is a traitor (section 12).
4. **Dramatic reveals.** Votes, banishments and morning announcements are events with pacing, sound and animation.
5. **Replayable.** Every action is logged. After a game, the full story is replayable and a rematch is one tap.
6. **Flexible.** Any player count (5–20) and any number of days (1–14, from a single evening to a fortnight), with a generated day plan that the host can edit.

### 1.2 Users

| User | Description |
|---|---|
| Player | Joins with a game code on a phone. Plays, chats, votes, does mini-games. |
| Host | A player who also manages the table (approvals, pacing, pause). Cannot see secrets. |
| Platform owner | The person deploying the app (Oliver). Creates games via a passphrase. |
| Table screen | A read-only public display on a TV or laptop (in-person finale). Not a user, a URL. |

### 1.3 Scope

In scope: lobby, roles, phased game engine, chat, voting, night actions, recruitment, endgame, mini-game framework with 3+ games, in-person helpers, PWA with push, replay, rematch, multi-game.
Out of scope for now: native apps, payments, public matchmaking, accounts across games (a stretch goal), voice/video.

---

## 2. Glossary

- **Game**: one playthrough, identified by a short **game code** (e.g. `KQXM7P`).
- **Day**: a calendar day of play, containing ordered **steps**.
- **Step**: one unit of play (mini-game, roundtable, night, etc.) with a state machine and a window (opens/closes).
- **Faithful / Traitor**: the two roles. Traitors are secret.
- **Roundtable**: the daily vote to banish a player.
- **Banished**: removed by vote. Role is revealed (DEFAULT).
- **Murdered**: removed by the traitors overnight. Role is not revealed (DEFAULT).
- **Ghost**: a banished or murdered player. Ghosts keep playing mini-games but cannot vote in roundtables.
- **Pot**: shared prize pool built by mini-games.
- **Table screen**: public display at `/table/:code`.

---

## 3. Canonical game rules

All rules below are enforced by the domain engine. Items marked "configurable" map to `GameConfig` (section 4).

### 3.1 Roles
- On game start the server assigns roles using a CSPRNG. `traitorCount` traitors, everyone else faithful. The host is included in the draw (the host is a player).
- Each traitor learns the identity of the other traitors. Faithful learn nothing.
- Role assignment is committed with a hash (section 8.5) so it can be verified after the game.

### 3.2 Day flow (reference: 9 players, 4 days)

| Day | Steps | Alive at start | Notes |
|---|---|---|---|
| 1 | Intro, Rules, Role Reveal, Mini-game 1 | 9 | Traitors secretly selected. |
| 2 | Mini-game 2, Roundtable 1, Night 1 | 9 | No morning reveal (no prior night). Banish → 8. |
| 3 | Morning (Murder 1 revealed), Mini-game 3, Roundtable 2, Night 2 (+ Recruitment) | 7 | Banish → 6. Murder → 5. |
| 4 (NYE) | Morning (Murder 2 revealed), Mini-game 4, Roundtable 3, Endgame decision | 5 | Banish → 4. End or play on. |

This sequence is just the **generated default** for `players=9, days=4`. The generator (section 4.3) produces the equivalent for any size. A single-evening version of the same arc is defined in section 4.3b.

### 3.3 Roundtable (banishment vote)
- Eligible voters: players who are alive (not ghosts). Ghosts cannot vote (DEFAULT, strict).
- Eligible targets: alive players other than the voter. No abstain (configurable, DEFAULT off).
- Votes are secret and changeable until the window closes. Everyone can see **who has voted** (not for whom). Configurable: `autoCloseWhenAllVoted` (DEFAULT on).
- Resolution: highest count is banished.
- **Tie (DEFAULT, decided by the host):** revote restricted to **only the tied players as targets**. All alive players vote again (tied players may vote, but cannot vote for themselves). If the revote ties again, the server picks **uniformly at random** among the tied players (CSPRNG) and the result is presented as a dramatic reveal. Configurable: `tieBreak.revotes` (DEFAULT 1).
- Reveal sequencing: the host (or a timer) starts the **reveal**. The server then emits one `VOTE_REVEALED` event per vote with pacing (default 2.5s) and finally `PLAYER_BANISHED`. The host sees nothing before everyone else does.
- On banish: the role is revealed publicly (configurable: `revealRoleOnBanish`, DEFAULT true).

### 3.4 Night (murder)
- Happens after the roundtable (per the day plan).
- Alive traitors each choose a target among alive faithful (traitors cannot murder traitors).
- **Murders require consensus (DEFAULT, decided by the host):** the murder happens only if **all alive traitors have an identical, non-null current pick when the night closes**. If they disagree or someone has not picked, **no murder occurs** that night. With a single alive traitor, that traitor decides alone.
- Picks are changeable until close. Traitors see each other's current pick live. Nothing is executed early (so timing never leaks).
- Resolution happens atomically when the NIGHT step closes, at the same instant as the next MORNING step activates. The public reveal is the morning announcement (section 13.5). A "no murder" morning is also announced ("The night passed quietly").
- Murdered players' roles are not revealed (configurable: `revealRoleOnMurder`, DEFAULT false).

### 3.5 Recruitment
- DEFAULT mode `after_murder`: on the configured night(s) (DEFAULT: the night of the second-last day), the traitors may **also** pick one alive faithful to recruit (consensus rule applies). The murder and the recruitment are independent on that night, which keeps your 9-player count at 5.
- Alternative modes (configurable): `instead_of_murder` (one choice per night), `off`.
- The target receives a private **offer** at the next morning with Accept / Decline. No response by the deadline = Decline.
- Accept: role becomes `traitor`, they join the traitors channel and see the other traitors. Nobody else is told.
- Decline: nothing else happens (DEFAULT `onDecline: 'none'`). Option `murder_target` kills the target instead.

### 3.6 Endgame decision
- The final day ends with an **Endgame Decision** step. Alive players secretly choose **END** or **CONTINUE** (changeable until close).
- All END → game ends. Otherwise → the engine appends another loop: Mini-game → Roundtable → Endgame Decision.
- Safety: loops stop when `alive <= 2` or `maxExtraLoops` (DEFAULT 3) is reached, then the game ends.

### 3.7 Win conditions
- If the game ends (by endgame decision or safety stop): **Faithful win** if no traitor is alive, otherwise **Traitors win**.
- **End early** (configurable `onAllTraitorsEliminated`): `end` (DEFAULT) ends immediately with a Faithful win; `continue_games_only` keeps playing mini-games for the pot with no more roundtables/nights.
- Optional `parityWin` (DEFAULT false): traitors win if alive traitors >= alive faithful.
- Pot payout (section 11.5): faithful win → pot split between alive faithful; traitor win → pot to alive traitors. The pot is points/bragging rights; the app only tracks a ledger. (Optional forfeits or prizes are a host matter.)

### 3.8 Ghosts
- Ghosts continue in mini-games as ordinary participants, with **no sabotage abilities** (DEFAULT `ghostTraitorsSabotage: false`) and **no roundtable/endgame votes**. Their results count toward the pot (configurable).
- Chat access for ghosts: see section 10.2.
- Ghosts agree to a **code of conduct**, shown in the rules: do not reveal anything you know to living players.

---

## 4. Configurable players and days

### 4.1 GameConfig

```ts
// packages/engine/src/config.ts
export const GameConfig = z.object({
  name: z.string().min(1).max(60),
  theme: z.enum(['castle', 'noir', 'neon']).default('castle'),

  players: z.object({
    min: z.number().int().min(5).default(5),
    max: z.number().int().max(20).default(20),
    target: z.number().int().min(5).max(20).default(9),   // used for plan preview before start
  }),

  days: z.number().int().min(1).max(14).default(4),     // 1 = single-session game, see section 4.3b

  singleDay: z.object({                                  // only used when days === 1
    rounds: z.union([z.literal('auto'), z.number().int().min(1).max(4)]).default('auto'),
    openingMiniGames: z.number().int().min(1).max(2).default(1),   // 2 = more evidence before the first banishment
  }),

  traitors: z.object({
    count: z.union([z.literal('auto'), z.number().int().min(1)]).default('auto'),
    // 'auto' => see deriveTraitorCount()
  }),

  voting: z.object({
    revealRoleOnBanish: z.boolean().default(true),
    revealRoleOnMurder: z.boolean().default(false),
    allowAbstain: z.boolean().default(false),
    autoCloseWhenAllVoted: z.boolean().default(true),
    tieBreak: z.object({ revotes: z.number().int().min(0).max(3).default(1), final: z.literal('random').default('random') }),
    revealPacingMs: z.number().int().default(2500),
  }),

  night: z.object({
    murderConsensus: z.literal('unanimous').default('unanimous'),
    noConsensusOutcome: z.literal('no_murder').default('no_murder'),
  }),

  recruitment: z.object({
    mode: z.enum(['off', 'after_murder', 'instead_of_murder']).default('after_murder'),
    nightDays: z.union([z.literal('auto'), z.array(z.number().int())]).default('auto'), // auto => second-last day (1-day games: the last night; values are then round numbers)
    onDecline: z.enum(['none', 'murder_target']).default('none'),
    offerTimeoutMinutes: z.number().int().default(600),   // 1-day games default to 10
  }),

  endgame: z.object({
    maxExtraLoops: z.number().int().default(3),
    onAllTraitorsEliminated: z.enum(['end', 'continue_games_only']).default('end'),
    parityWin: z.boolean().default(false),
  }),

  ghosts: z.object({
    canVote: z.literal(false).default(false),
    traitorGhostsSabotage: z.boolean().default(false),
    countTowardPot: z.boolean().default(true),
  }),

  pot: z.object({ enabled: z.boolean().default(true), unitLabel: z.string().default('coins') }),

  chat: ChatConfig,                 // section 10
  schedule: ScheduleConfig,         // section 4.5
  miniGames: z.object({
    pool: z.array(z.string()).default(['vault', 'coin_pool', 'quiz_relay']),
    teamSize: z.object({ target: z.number().int().default(3), min: z.number().int().default(2) }),
    traitorPlacement: z.enum(['spread', 'random', 'together']).default('spread'),
  }),

  planOverrides: z.record(z.string(), z.array(StepSpec)).optional(),   // dayIndex -> custom step list
  rehearsal: z.object({ enabled: z.boolean().default(false), speed: z.number().default(1) }),
});
```

### 4.2 Derived values

```ts
deriveTraitorCount(n) => Math.max(1, Math.round(n / 4.5))   // 5→1, 7→2, 9→2, 12→3, 16→4, 20→4
```
- The host can override with an explicit number. Validation: `1 <= traitors <= floor((n-1)/2)`.
- `n` is fixed at **StartGame** to the number of approved players. Before that, the lobby shows a plan preview for `players.target`.

### 4.3 Day plan generator

The plan is a flat ordered list of `StepSpec`s grouped by day.

```ts
type StepKind =
  | 'INTRO' | 'RULES' | 'ROLE_REVEAL'
  | 'MORNING' | 'MINIGAME' | 'ROUNDTABLE' | 'NIGHT'
  | 'ENDGAME_DECISION' | 'FINALE';

interface StepSpec {
  kind: StepKind;
  day: number;                 // 1-based
  round?: number;              // 1-based round within the day (set for 1-day games)
  config?: Record<string, unknown>;   // e.g. { module: 'vault' } for MINIGAME
  window?: { opensAt?: string; closesAt?: string };  // resolved from schedule
}
```

Algorithm `generatePlan(config, n)`:

```
plan = []
if days == 1: return generateSingleDayPlan(config, n)      // section 4.3b
day 1: INTRO, RULES, ROLE_REVEAL, MINIGAME
for d in 2 .. days-1:
    if night exists on day d-1: MORNING            // day 2 has none, day 3+ does
    MINIGAME, ROUNDTABLE, NIGHT
day = days (final):
    if night exists on day days-1: MORNING
    MINIGAME, ROUNDTABLE, ENDGAME_DECISION
then FINALE (auto-appended when the game ends)
apply config.planOverrides[day] if present (host edits)
assign MINIGAME modules from the pool without repeating until the pool is exhausted
```

Notes:
- With `days = 2` there are no nights, so traitors can never act. The setup screen warns "Traitors will have no power with 2 days; consider `nightOnDay1`". Add optional `nightOnDay1: boolean` (DEFAULT false) which adds a NIGHT to day 1 and a MORNING to day 2.
- Recruitment is not a separate step. It is an **action type inside NIGHT** (section 7.4) enabled on the configured night(s). Offers are answered during the following day.
- Extra endgame loops are appended dynamically (section 3.6).
- The host can edit the generated plan in the lobby (add/remove/reorder steps, change modules). Rules: the first steps must stay INTRO→ROLE_REVEAL; every ROUNDTABLE must be preceded by at least one MINIGAME in the same day; a NIGHT requires a following MORNING on the next day. The validator enforces these.

### 4.3b Single-day (1-day) games

`days = 1` plays the whole arc in one sitting (an evening or afternoon), in person, remote, or mixed.

**Concept: a round** is `[MINIGAME, ROUNDTABLE, NIGHT, MORNING]`. A multi-day game has one round per day. A 1-day game packs several rounds into day 1, separated by a short MORNING step labelled "Dawn" (`config.variant = 'dawn'`; same engine behaviour as a normal MORNING: it reveals the murder and delivers recruit offers).

```
generateSingleDayPlan(config, n):
  T = traitorCount(n)
  R = singleDay.rounds == 'auto' ? autoRounds(n, T) : singleDay.rounds
  autoRounds(n, T) = clamp(floor((n - T - 3) / 2), 1, 2)
      // each full round removes 2 players (banish + murder); keep >= T+3 alive for the final round;
      // capped at 2 so the session stays around two hours
  day 1:
    INTRO, RULES, ROLE_REVEAL
    MINIGAME x singleDay.openingMiniGames          // default 1
    for r in 1..R:
        (if r > 1: MINIGAME)
        ROUNDTABLE, NIGHT, MORNING(dawn)
        // round 1 reuses the opening mini-game(s); later rounds start with a new mini-game
    MINIGAME, ROUNDTABLE, ENDGAME_DECISION          // final round
  tag each step with `round`
```

Notes:
- Rule semantics are identical to the multi-day game: unanimous murder, tie revote then random, recruitment, ghosts, endgame loops.
- **Recruitment** (`nightDays: 'auto'`) lands on the **last night** (round R). Offers expire after 10 minutes by default, so they are answered before the next roundtable.
- **Scheduling** defaults to `relative` mode (section 4.5): durations in minutes, host-driven with deadlines as a safety net.
- **Public chat locking** during NIGHT still applies. NIGHT is short (about 6 minutes) and every phone shows the same "Night falls" screen with a synchronised buzz (section 12, item 9).
- Mini-games use their `singleDay` duration (section 11.1).
- `nightOnDay1` is ignored when `days = 1` (rounds decide the nights).
- The viability checker (4.4) applies unchanged and will warn for tiny player counts (e.g. 5 players leaves only 3 alive for the final round).

**Default step durations (relative mode, minutes):**

| Step | Default | Notes |
|---|---|---|
| INTRO | 3 | |
| RULES | 3 | |
| ROLE_REVEAL | 5 | Host waits for everyone's ack |
| MINIGAME | 15 | Module can override |
| ROUNDTABLE | 15 | About 10 debate + 5 voting; the paced reveal adds about 3 |
| NIGHT | 6 | Fixed length so timing leaks nothing |
| MORNING (dawn) | 3 | |
| ENDGAME_DECISION | 5 | |
| FINALE | open | |

**Worked example: 9 players, 1 day, 2 traitors (R = 2), about 2 hours:**
Intro, Rules, Role reveal → Game 1 → Roundtable 1 → Night 1 → Dawn → Game 2 → Roundtable 2 → Night 2 (+ recruitment) → Dawn → Game 3 → Roundtable 3 → Endgame decision → Finale.
Alive: 9 → 8 (RT1) → 7 (N1) → 6 (RT2) → 5 (N2) → 4 (RT3). The final round starts with 5 alive, the same as your NYE game.

### 4.4 Viability checker

Run in the setup screen and again at start. It simulates the best and worst case with exact arithmetic.

```
roundtables = number of ROUNDTABLE steps in the plan
nights      = number of NIGHT steps (each can remove one player)
aliveAtFinalRoundStart = n - (roundtables - 1) - nights     // worst case for faithful: every murder lands
aliveAtEndgame         = aliveAtFinalRoundStart - 1          // after the final roundtable
// Works for any plan shape, including 1-day games. Check: 9 players, 4 days: 9 - 2 - 2 = 5.
```
Warnings (non-blocking unless marked):
- `aliveAtFinalRoundStart < traitors + 3` → "Too few survivors for a good finale" (blocking if `< traitors + 2`).
- `traitors > floor((n-1)/2)` → blocking.
- `nights == 0` → "No nights, traitors are powerless" (e.g. a 2-day game without `nightOnDay1`).
- Show a table for the host: day-by-day alive counts for "all banishments hit faithful and all murders succeed" (the baseline).

### 4.5 ScheduleConfig (real-time pacing over days)

```ts
ScheduleConfig = {
  timezone: 'Europe/London',
  mode: 'host_driven' | 'scheduled' | 'relative',   // DEFAULT 'host_driven'; 1-day games default to 'relative'
  startDate: '2026-12-28',               // day 1 date; day d = startDate + (d-1)
  template: {
    morning:   '09:00',     // MORNING opens (murder revealed here)
    gameOpens: '10:00',
    gameCloses:'18:00',
    roundtableOpens: '20:00',
    roundtableCloses:'21:30',
    nightOpens: '21:30',
    nightCloses:'08:30',     // next day
  },
  perDay: { '4': { gameOpens: '12:00', ... } }   // overrides, e.g. NYE in person
}
```
- **host_driven**: the host presses **Advance** to move the table on. Each step still has a `closesAt` deadline: when it passes, the server **auto-advances** (so the game keeps moving if the host is busy).
- **scheduled**: steps open and close strictly by the clock.
- **relative**: each step has a duration in minutes (`schedule.relative.durations`, defaults in 4.3b) counted from when it opens. The host still presses Advance, and the deadline auto-advances if they do not. Built for single-session games where wall-clock times are meaningless. Pause shifts deadlines as usual.
- The host can **Extend** the current step (+15m, +1h), **Pause** (freezes all timers, shifts deadlines when resumed) and **Skip**.
- All time comes through an injected `Clock` so tests and rehearsal (section 16) can warp time.

### 4.6 Worked examples (what the generator should produce)

**9 players, 4 days (the NYE game):** exactly the table in section 3.2. 2 traitors.

**7 players, 3 days:**
Day 1: Intro, Rules, Role Reveal, Game 1. Day 2: Game 2, Roundtable 1, Night 1. Day 3: Morning, Game 3, Roundtable 2, Endgame. Alive: 7 → 6 (RT1) → 5 (N1) → 4 (RT2). 2 traitors. Recruitment on Day 2's night.

**12 players, 6 days:**
Day 1 intro. Days 2–5: Game, Roundtable, Night (Mornings from day 3). Day 6: Morning, Game, Roundtable, Endgame. Banishments before final: 4, nights: 4 → alive at start of day 6 = 12 − 4 − 4 = 4. The checker warns because that is below `traitors(3) + 3`. The host should lower nights (e.g. nights only on alternate days via plan overrides) or add players. This is exactly what the checker is for.

### 4.7 Presets

The create-game page offers presets that pre-fill `GameConfig`; everything stays editable. Stored in `game_templates`.

| Preset | Players | Days | Mode | Notes |
|---|---|---|---|---|
| Quick evening | 9 | 1 | relative | About 2 hours, 2 rounds, in person or remote. Best for rehearsals and casual nights. |
| Weekend | 9 | 3 | host_driven | Remote, one round per day, finale on day 3 |
| NYE (Oliver's game) | 9 | 4 | host_driven | `startDate` 2026-12-28, day 4 in person |
| Long haul | 14 | 7 | scheduled | Optional extra nights via plan overrides to avoid too few survivors |

---

## 5. Architecture

### 5.1 Stack (DEFAULT)

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript (strict) everywhere | Shared types between engine, API and UI |
| Web | Next.js (App Router) + React | Oliver already uses it |
| Styling | Tailwind CSS, Framer Motion, Howler.js (sound) | Mobile polish, reveals |
| DB | PostgreSQL (Railway) | Relational + JSONB |
| ORM / migrations | Drizzle ORM + drizzle-kit | Typed SQL, simple migrations |
| Validation | zod | Single source for API and config schemas |
| Realtime | Server-Sent Events (SSE) with `Last-Event-ID` resume; polling fallback | Simple, works on Railway, ideal for ~20 clients |
| Push | `web-push` (VAPID) + service worker (PWA) | Works on Android; iOS 16.4+ when installed to home screen |
| Tests | Vitest (unit), fast-check (property/simulation), Playwright (e2e) | |
| Logging | pino (JSON), optional Sentry | |
| Deploy | Railway: one web service + Postgres plugin, deploy from GitHub | |

One Node process serves the web app, API, SSE and the **tick worker** (deadline checks). That is fine at this scale. Design the event bus behind an interface (`EventBus`) so Postgres `LISTEN/NOTIFY` can replace the in-memory implementation if you ever run more than one replica. **Run a single replica for now** and document it.

### 5.2 Repo layout (monorepo, pnpm workspaces)

```
traitors-app/
  apps/
    web/                       # Next.js app
      app/
        (player)/g/[code]/...   # player screens
        (host)/g/[code]/host/   # host table-management (role-blind)
        table/[code]/           # public table screen
        api/...                 # route handlers (thin)
      lib/                     # client helpers, sse hook, sound, haptics
      components/
      games/                    # mini-game UIs: vault/, coin_pool/, quiz_relay/
      public/sw.js, manifest.webmanifest
  packages/
    engine/                    # PURE domain logic, no IO
      src/config.ts plan.ts rules/ commands/ events.ts projection.ts
      src/minigames/            # mini-game modules (server side logic)
      test/
    db/                        # Drizzle schema, migrations, repositories, secrets module
    shared/                    # zod schemas, DTO types, event types
  scripts/                     # seed, simulate, rehearsal
  docs/TRAITORS_SPEC.md
```

### 5.3 Layered design

```
Route handler  →  Command (zod-validated)  →  CommandHandler (transaction + game lock)
                                               ├─ load GameState
                                               ├─ engine.decide(state, command, ctx) → { events, stateDelta }
                                               ├─ persist state + append events
                                               └─ publish events to EventBus
Client  ←  SSE stream of events *projected per viewer*  ←  EventBus
Client  ←  GET /state snapshot (viewer-scoped)  ← projection(state, viewer)
```

- `engine.decide` is a pure function: `(state, command, now, rng) → events | Error`. Deterministic with a seeded RNG for tests.
- A per-game **advisory lock** (`pg_advisory_xact_lock(hash(game_id))`) serialises commands for a game. Voting races and double-clicks become safe by construction.
- State tables are authoritative for reads; the **events table** is the audit log and sync source.

---

## 6. Data model (PostgreSQL)

Use UUIDv7 primary keys. All tables carry `game_id` for isolation (multiple concurrent games is just "everything is scoped by game_id").

```sql
games(
  id uuid pk, code text unique not null,           -- 6 chars, no ambiguous chars (no 0/O/1/I)
  name text, status text,                           -- lobby | running | paused | finished | abandoned
  config jsonb not null,
  step_index int, step_opened_at timestamptz, step_closes_at timestamptz,
  paused_at timestamptz,
  pot int default 0,
  seq bigint default 0,                             -- last event sequence number
  role_commitment text,                             -- sha256 commit, section 8.5
  rematch_of uuid null, template_name text null,
  host_player_id uuid null,
  created_at timestamptz, started_at timestamptz, finished_at timestamptz
);

players(
  id uuid pk, game_id uuid fk, display_name text, avatar text,
  pin_hash text, pin_attempts int default 0, locked_until timestamptz,
  is_host boolean default false,
  status text,           -- pending | approved | alive | banished | murdered | removed
  eliminated_at_step int null, eliminated_by text null,   -- 'vote' | 'murder'
  joined_at timestamptz,
  unique (game_id, lower(display_name))
);

-- SECRETS: only readable through packages/db/secrets.ts (section 8.3)
player_secrets(
  player_id uuid pk, game_id uuid,
  role text not null,            -- faithful | traitor
  original_role text not null,
  recruited_at_step int null
);

steps(
  id uuid pk, game_id uuid, idx int, day int, kind text, config jsonb,
  status text,           -- pending | active | closing | done | skipped
  opens_at timestamptz null, closes_at timestamptz null,
  started_at timestamptz null, ended_at timestamptz null,
  unique (game_id, idx)
);

vote_rounds(
  id uuid pk, game_id uuid, step_id uuid, round int,           -- round 1, 2 (revote)
  allowed_targets uuid[] null,                                  -- restricted set on revote
  status text, result jsonb,                                    -- { banished, tied[], method }
  unique (step_id, round)
);
votes(
  vote_round_id uuid, voter_id uuid, target_id uuid null, updated_at timestamptz,
  primary key (vote_round_id, voter_id)
);

night_picks(
  step_id uuid, traitor_id uuid, kind text,                     -- murder | recruit
  target_id uuid null, updated_at timestamptz,
  primary key (step_id, traitor_id, kind)
);
recruit_offers(
  id uuid pk, game_id uuid, step_id uuid, target_id uuid,
  status text,                                                  -- pending | accepted | declined | expired
  expires_at timestamptz, responded_at timestamptz
);

endgame_votes(step_id uuid, player_id uuid, choice text, updated_at timestamptz, primary key (step_id, player_id));

channels(id uuid pk, game_id uuid, kind text, name text, team_id uuid null);   -- public|traitors|graveyard|team|dm
messages(id uuid pk, game_id uuid, channel_id uuid, sender_id uuid, body text,
         reply_to uuid null, created_at timestamptz, deleted boolean default false);
message_reactions(message_id uuid, player_id uuid, emoji text, primary key(message_id, player_id, emoji));
channel_reads(channel_id uuid, player_id uuid, last_read_message_id uuid, primary key(channel_id, player_id));

teams(id uuid pk, game_id uuid, minigame_id uuid, name text);
team_members(team_id uuid, player_id uuid, primary key(team_id, player_id));
minigames(
  id uuid pk, game_id uuid, step_id uuid, module text, config jsonb,
  state jsonb,                      -- module-private state, never sent raw to clients
  status text, result jsonb          -- { teamResults[], potDelta }
);
minigame_actions(id uuid pk, minigame_id uuid, player_id uuid, type text, payload jsonb, created_at timestamptz);

missions(                            -- decoy/real prompts (section 12)
  id uuid pk, game_id uuid, step_id uuid, player_id uuid,
  template text, kind text,         -- 'real_sabotage' | 'decoy' (secret)
  payload jsonb, delivered_at timestamptz, completed_at timestamptz
);

pot_ledger(id uuid pk, game_id uuid, minigame_id uuid null, delta int, reason text, created_at timestamptz);

events(
  game_id uuid, seq bigint, type text, audience jsonb,          -- audience descriptor, section 7.3
  payload jsonb, created_at timestamptz,
  primary key (game_id, seq)
);

push_subscriptions(id uuid pk, game_id uuid, player_id uuid, endpoint text unique, keys jsonb, created_at timestamptz);
sessions(id uuid pk, game_id uuid, player_id uuid, token_hash text unique, created_at timestamptz, last_seen timestamptz, user_agent text);
table_tokens(game_id uuid, token_hash text, created_at timestamptz);   -- for /table/:code
game_templates(id uuid pk, name text, config jsonb, created_at timestamptz);
```

Indexes: `events(game_id, seq)`, `messages(channel_id, created_at)`, `votes(vote_round_id)`, `players(game_id)`.

---

## 7. Domain engine

### 7.1 State machine

Game: `lobby → running ⇄ paused → finished` (and `abandoned` after N days idle).

Step: `pending → active → closing → done` (or `skipped`).
- `active`: window open; players can act.
- `closing`: the step is being resolved (votes counted, picks resolved, mini-game scored) inside a single transaction; clients see a short "resolving" state.
- Opening the next step and closing the previous one occur **atomically** in one transaction.

### 7.2 Commands (all idempotent where possible)

| Command | Actor | Notes |
|---|---|---|
| `CreateGame(config)` | platform owner | Generates code, host seat reserved |
| `JoinGame(code, name, pin)` | anyone | Status `pending` until approved |
| `ApprovePlayer / RejectPlayer / RemovePlayer` | host | Only in lobby (remove allowed anytime for no-shows → see 7.6) |
| `EditConfig / EditPlan` | host | Lobby only (plan edit also upcoming steps in M4) |
| `StartGame` | host | Fixes `n`, derives traitors, assigns roles, generates plan, commits hash |
| `AckRoleReveal` | player | Marks the card as seen |
| `SendMessage(channel, body)` | player | Permission matrix, section 10 |
| `CastVote(roundId, targetId)` | alive player | Overwrites previous |
| `SubmitNightPick(kind, targetId)` | alive traitor | Overwrites previous |
| `RespondRecruitOffer(accept)` | target | |
| `CastEndgameVote(choice)` | alive player | |
| `MiniGameAction(minigameId, type, payload)` | participant | Delegated to the module |
| `CompleteMission(missionId)` | player | |
| `HostAdvance / HostExtend / HostPause / HostResume / HostSkip` | host | Role-blind |
| `StartReveal(stepId)` | host or timer | Starts paced reveal |
| `TickDeadlines(now)` | system | Auto-advance, offer expiry, reveal pacing |
| `Rematch(gameId)` | host | Clone config + approved players into a new game |

### 7.3 Events

Append-only. Each event has an `audience` descriptor:

```ts
type Audience =
  | { kind: 'public' }                      // everyone in the game + table screen
  | { kind: 'players', ids: string[] }      // specific players
  | { kind: 'role', role: 'traitor' }       // current traitors (alive; banished per config)
  | { kind: 'ghosts' }                      // graveyard
  | { kind: 'team', teamId: string }
  | { kind: 'system' }                      // server only, revealed in the post-game replay
```

Core event types (non exhaustive; define them as a discriminated union in `packages/shared`):

`GAME_CREATED, PLAYER_JOINED, PLAYER_APPROVED, GAME_STARTED, ROLE_ASSIGNED(player), TRAITORS_REVEALED_TO_TRAITORS, STEP_OPENED, STEP_CLOSED, CHAT_MESSAGE, VOTE_CAST(system), VOTE_PROGRESS(public: who has voted), REVEAL_STARTED, VOTE_REVEALED, TIE_REVOTE_STARTED, RANDOM_TIEBREAK, PLAYER_BANISHED(role?), NIGHT_PICK(traitor audience), MURDER_RESOLVED(system), MORNING_ANNOUNCEMENT(public: victim or none), RECRUIT_OFFERED(player), RECRUIT_RESPONDED(system), ENDGAME_VOTE_CAST(system), ENDGAME_RESULT, MINIGAME_STARTED, MINIGAME_UPDATED(team/player), MINIGAME_RESULT, POT_CHANGED, MISSION_DELIVERED(player), SYNC_BUZZ(public), GAME_PAUSED, GAME_RESUMED, GAME_FINISHED(public, full reveal)`.

The post-game **replay** reads every event including `system` and `role` audiences.

### 7.4 Step behaviours (engine rules)

- **INTRO / RULES**: announcement content (markdown from config + built-in rules). Players tap "I understand" (ack tracked, not blocking).
- **ROLE_REVEAL**: on `StartGame`, roles were assigned. Each player must ack their card; the host sees only "7/9 have seen their role".
- **MINIGAME**: engine creates teams (section 11), instantiates the module, runs until the module reports `done` or the window closes, then records the result and pot delta.
- **ROUNDTABLE**: opens a `vote_round`; on close (deadline, host advance or all voted) it computes the tally; tie → new round with `allowed_targets` (revote), second tie → random pick. Then waits for the reveal to start (the host presses **Start reveal**, or a timer starts it at `revealAt`). Emits the paced reveal and `PLAYER_BANISHED`.
- **NIGHT**: traitors submit `murder` (and `recruit` on enabled nights). On close, resolve with the unanimity rule. Apply murder (status → `murdered`) and create the recruit offer **in the same transaction** that opens the next MORNING. Emit `MORNING_ANNOUNCEMENT`. Ghosts' ability to vote stays disabled; victims are shown the murder card on the morning screen.
- **MORNING**: shows the announcement, any private recruit offer, and the day's agenda.
- **ENDGAME_DECISION**: unanimous END → finale; otherwise append a new loop (section 3.6).
- **FINALE**: reveal roles, outcome, pot payout, replay link, rematch button.

### 7.5 Invariants (assert in tests and in the engine)

1. Alive count only decreases or stays constant. `alive = approved − banished − murdered`.
2. Every alive player appears in exactly one role in `player_secrets`.
3. Traitors never murder traitors. A traitor cannot be both victim and recruit target.
4. A player votes at most once per `vote_round`.
5. A `MURDER_RESOLVED` event only exists if all alive traitors had the same pick.
6. No event with audience `system` or `role` is ever delivered to a non-matching viewer.
7. Step indices are strictly increasing; only one step is `active` at a time.

### 7.6 Real-life resilience
- **No-show players:** host can mark a player `inactive`. Inactive players are skipped for "all voted" auto-close and treated as abstaining. They can come back.
- **Phone swap / lost session:** rejoin with name + PIN. Optional host "reset PIN".
- **Pause:** `HostPause` freezes the clock; resuming shifts all deadlines by the paused duration.
- **Idempotent advance:** `HostAdvance` carries the current `step_index`; a stale click is a no-op.

---

## 8. Secrecy and host-blindness

### 8.1 What is secret
Roles, who the other traitor is, individual votes (until the reveal), night picks, traitor chat, team-private mini-game state, decoy/real mission kind, recruit offers, endgame votes.

### 8.2 Projection layer (the only way clients get data)

`projection(state, viewer) → ViewerState` is the **only** code path that produces data for a client, for both `GET /state` and SSE.
- It builds the viewer's DTO from scratch from an **allowlist** of fields; it never spreads DB rows.
- Other players are always `{id, name, avatar, publicStatus, revealedRole?}`. `role` appears only for: yourself, your fellow traitors (if you are a traitor), banished players (if `revealRoleOnBanish`), or everyone at game end.
- Events are filtered by `audience` before being sent over SSE.

### 8.3 Host-blind
- The host is a normal player with `is_host = true`. Host endpoints live under `/api/games/:code/host/*` and import **only** from `packages/db/host-repo.ts`, which has no access to `player_secrets`, `votes`, `night_picks`, `endgame_votes`, `messages` (non-public) or `missions`.
- ESLint rule (`no-restricted-imports`) forbids importing `secrets.ts` from anything except the engine's server adapters and projection. Add a unit test that scans imports.
- Host panel shows only: approvals, step name and countdown, **counts** ("6/8 voted", "traitors: waiting"), pause/extend/advance/start-reveal, remove/reset PIN. Never who voted for whom, never roles, never traitors chat.
- If the host is a traitor, they play and chat in the traitors channel through the normal player UI; host tooling is unaffected.
- Direct DB access by Oliver is out of scope for protection. He promises not to look.

### 8.4 Notification and metadata leaks
- Push notification text is generic and identical for all roles ("Something stirs…").
- At night start every player receives the same notification and the same "Night falls" screen. Traitors additionally see a clearly separate "Traitors' lair" tab.
- API response timing and shapes for traitors and faithful must be identical for the same endpoints (e.g. `/state` returns the same keys with `null`s).
- Do not log secret payloads at info level.

### 8.5 Commit-reveal for roles (fairness, M4)
At start: `commitment = sha256(canonicalJSON(assignments) + salt)` stored in `games.role_commitment` and displayed to everyone. At game end the assignments and salt are published and the UI shows "verified ✓".

---

## 9. Realtime and API

### 9.1 SSE
- `GET /api/games/:code/stream` (player session cookie required). Sends events filtered per viewer. Supports `Last-Event-ID` (the `seq`) to replay missed events after a reconnect.
- `GET /api/table/:code/stream?token=...` (public events only).
- Heartbeat comment every 20s. Clients auto-reconnect with backoff; on reconnect they fetch `/state` if the gap is too large.
- Polling fallback every 4s if SSE fails (corporate Wi-Fi etc.).

### 9.2 REST (examples)

```
POST /api/games                         create (platform passphrase header)
GET  /api/games/:code/public            game name, status, player count (for the join page)
POST /api/games/:code/join              { name, pin }  -> pending player + session cookie
POST /api/games/:code/login             { name, pin }  -> session cookie (rejoin)
GET  /api/games/:code/state             viewer-scoped snapshot
POST /api/games/:code/vote              { roundId, targetId }
POST /api/games/:code/night             { kind, targetId }
POST /api/games/:code/recruit/respond   { accept }
POST /api/games/:code/endgame           { choice }
POST /api/games/:code/chat/:channelId   { body }
GET  /api/games/:code/chat/:channelId?before=...
POST /api/games/:code/minigame/:id/action  { type, payload }
POST /api/games/:code/missions/:id/complete
POST /api/games/:code/push/subscribe
POST /api/games/:code/host/(approve|reject|remove|reset-pin|start|advance|extend|pause|resume|skip|start-reveal|sync-buzz|table-token)
GET  /api/games/:code/replay            only when status = finished
POST /api/games/:code/rematch           host
```

Rate limits: PIN login (5 attempts then lock 5 min), chat (e.g. 5 msgs / 10s), votes (idempotent).

### 9.3 ViewerState (shape, abbreviated)

```ts
interface ViewerState {
  game: { code, name, status, theme, day, stepIndex, steps: PublicStepSummary[], pot, paused }
  me: { id, name, isHost, publicStatus, role?: 'faithful'|'traitor', canVote: boolean, pendingOffer?: Offer }
  players: Array<{ id, name, avatar, publicStatus, revealedRole?, hasVoted?: boolean }>
  step: ActiveStepView          // discriminated union by kind, viewer-specific
  channels: ChannelSummary[]    // only those you may see, with unread counts
  traitors?: PlayerId[]         // only for traitors
  missions: MissionView[]       // decoy and real look identical
  lastSeq: number
}
```

---

## 10. Chat (a headline feature)

### 10.1 Channels

| Channel | Who exists | Notes |
|---|---|---|
| `public` | Everyone | The main "round table" talk |
| `traitors` | Traitors | Private lair; also shows live murder/recruit picks |
| `graveyard` | Ghosts | Banished and murdered talk here |
| `team:<id>` | Mini-game team members | Created per mini-game, archived after |
| `dm` | Optional, off by default | Pairs of players; `chat.dmsEnabled` |

### 10.2 Permission matrix (DEFAULT, configurable)

| Viewer | public | traitors | graveyard | team |
|---|---|---|---|---|
| Alive faithful | read+write | none | none | own team |
| Alive traitor | read+write | read+write | none | own team |
| Ghost faithful | read only | none | read+write | own team |
| Ghost traitor (banished) | read only | read only | read+write | own team |

- **Chat locking:** public chat can be locked per step kind (DEFAULT: locked during NIGHT, open otherwise; during ROUNDTABLE voting it stays open for heated debate).
- Traitors' lair is never locked.
- Existence of the traitors channel is hidden from non-traitors (no empty tab, no unread dot). Instead faithful see a decoy-free UI: simply no tab.

### 10.3 Features
- Real-time delivery over SSE, optimistic send, unread counts, typing indicator (public channel only, throttled).
- Emoji reactions, replies, `@mentions` with highlight, per-message timestamp.
- **Chat pins** by the host for announcements (host pin does not need secrets).
- **System messages** inline ("X has been banished") with distinct styling.
- Profanity filter off by default. Basic anti-spam (rate limit). Message length 500.
- Image/GIF sending: not in MVP. Stretch: GIF picker (Giphy) and photo drops for in-person challenges.
- Messages are retained and appear in the post-game replay. The traitors channel is revealed to all after the game.

---

## 11. Mini-game framework

### 11.1 Module interface

```ts
// packages/engine/src/minigames/types.ts
export interface MiniGameModule<C = unknown, S = unknown, A = unknown> {
  id: string;                          // 'vault'
  name: string;
  description: string;                 // shown on the intro card
  tags: Array<'remote' | 'in_person'>;
  minPlayers: number; maxPlayers: number;
  durationMinutes: { multiDay: number; singleDay: number };   // default time limits per format (singleDay shorter)
  teamSizeRange: [number, number];
  configSchema: z.ZodType<C>;

  setup(ctx: SetupCtx<C>): { state: S; teams: TeamPlan };       // may use rng; assigns secret knowledge
  playerView(state: S, viewer: ViewerInfo): unknown;             // what THIS player may see (role-aware, never leaks)
  handleAction(state: S, viewer: ViewerInfo, action: A, ctx): { state: S; events: GameEvent[] } | RejectReason;
  onTick?(state: S, now: Date): { state: S; events: GameEvent[] };
  isDone(state: S): boolean;
  result(state: S): { teams: Array<{ teamId; success: boolean; score: number }>; potDelta: number };
}
```

- Each module also ships a React component `games/<id>/PlayerView.tsx` that renders its `playerView` DTO. Register both in a registry keyed by `id`.
- A module declares **how a traitor sabotages**. Sabotage must be deniable: the visible outcome can plausibly come from honest mistakes.
- `ViewerInfo` includes `{ playerId, role, isGhost }`. Ghosts participate but `role` powers are disabled unless `traitorGhostsSabotage`.

### 11.2 Team formation
- `partition(participants, target, min)` splits into near-equal teams (size between `min` and `target+1`).
- `traitorPlacement`: `spread` (traitors on different teams where possible, DEFAULT), `random`, `together`.
- Ghosts are included as regular participants.
- A team chat channel is created and archived at the end.

### 11.3 Catalogue

**1. The Vault (MVP, remote)** — code-breaking with false information
- Each team must open a vault with an `L`-digit code (default L=4).
- The server generates the code and gives each member a **clue** about the code, e.g. "digit 2 is odd", "the sum of digits 1 and 3 is 9", "no digit repeats". The clues, taken together, uniquely determine the code.
- A **traitor on the team receives a clue that is subtly false** (it conflicts with the truth but looks plausible alone).
- Members talk in the team chat and any member can submit a code guess. Limited attempts (DEFAULT 3). Time limit per config.
- Success: pot + `successPot` (e.g. 30 coins per team). Each failed attempt costs coins from the pot.
- Sabotage: the false clue plus the ability to waste attempts by submitting a wrong code.
- Generator: pick the code, create a consistent clue set via constraint solver (brute force over 10^L is fine for L ≤ 5), then derive a false variant for traitors by flipping one clue.

**2. Coin Pool (M2, remote)** — trust and skimming
- Rounds (DEFAULT 3). Each round every member secretly contributes 0–5 coins from a team stash toward the shared pool. Faithful are encouraged to give the maximum. The pool is multiplied (×1.5), then split evenly.
- Traitors can **skim**: secretly contribute less while claiming otherwise in chat. Only the pool total is revealed each round, never who gave what.
- Result: the final pool goes to the pot.

**3. Quiz Relay (M2, remote)** — fast trivia with saboteurs
- A question appears; every member answers privately; the team's answer is the **plurality**.
- Traitors can **jam** once per game: their answer is shown to teammates as an extra "hint" suggesting a wrong option (labelled identically to a normal teammate answer in the UI).
- Result: correct answers add to the pot.

**4. In-Person Challenge shell (M3)** — host-run, phone-assisted
- Generic module: a checklist of physical challenges with phone moments (buzzes, clue reveals, QR scans, countdowns). The host enters the outcome; the module records it.
- Ideas: blindfold maze with phone-delivered instructions, "pass the parcel" with random buzz stops, QR scavenger hunt around the venue, memory chain read aloud.
- Includes decoy mission support (section 12).

**5. Stretch:** Sequence Memory, Word Chain, Photo Hunt (upload photos), Secret Word (traitors know a different word).

### 11.4 Authoring a new game
`pnpm gen:minigame <id>` scaffolds a module (engine), a UI component, a test file and registers it. The test must include a **no-leak test** (`playerView` for a faithful never contains traitor-only data).

### 11.5 Pot
- `pot_ledger` records every delta. `potDelta` comes from `result()` plus any penalties. `GAME_FINISHED` computes payout per section 3.7. Ledger displayed in the finale and replay.

---

## 12. In-person play and phone "ploys"

Problem: in person, anyone checking their phone for a secret action looks suspicious.
Solution: make phone use **constant and uninformative**.

1. **Synchronised buzzes.** Host triggers `SYNC_BUZZ` (or the engine schedules it): all phones vibrate/ping and show a card at the same moment. Some cards are meaningful, most are not. Android uses the Vibration API; iOS does not support it, so use a sound cue and a full-screen flash instead.
2. **Decoy missions.** At chosen steps, **every** player receives a "secret mission" card with identical template, length and timing. Traitors get the real sabotage instruction; faithful get decoy tasks (e.g. "Say 'bananas' within 5 minutes", "Ask someone about their favourite film", "Stand up when X speaks"). The card's UI shows no role information. Completion is a tap. Mission texts come from a configurable bank (`missions` table, `kind` secret).
3. **Identical screens.** The Home screen for traitors and faithful is identical in layout. Traitor-only controls live inside a distinct tab that looks like any other tab to a bystander (neutral icon, dark theme). Provide a **"Cover mode"**: tapping the logo 3 times switches the app to a plain "Notes" decoy screen.
4. **Hold-to-reveal role card.** Role is only visible while a finger holds the card, and auto-hides after 5s. The text is large only on the user's own phone.
5. **Phone-as-prop challenges.** The in-person challenges (11.3-4) require everyone to use their phone, e.g. scanning QR codes or following audio prompts.
6. **Table screen.** A TV/laptop at `/table/:code` shows countdowns, vote reveals, morning announcements and the leaderboard. During big moments players look at the table, not their phones. Host generates a table token (`host/table-token`).
7. **Ghost etiquette.** Ghosts in the room are told in the rules not to reveal things. The in-person NYE steps can optionally place ghosts in "the gallery" (spectator text).
8. **Phone-stack mode (optional):** a challenge where all phones are placed face down and only a buzz and prompt are used.
9. **Single-day night ritual.** In a 1-day game the night is only about 6 minutes and everyone is in the same room. At night start every phone buzzes together and shows "Night falls". Everyone gets a decoy-looking mission or prompt for the full 6 minutes, so traitors picking a target is indistinguishable from everyone else's activity. Optional "eyes closed" mode: the table screen plays a night soundtrack and the host reads a short script.

---

## 13. Frontend UX

Mobile-first (360–430px), dark theme by default, safe-area aware, installable PWA (manifest, icons, service worker). Use semantic HTML and meet WCAG AA contrast. Respect `prefers-reduced-motion`.

### 13.1 Routes / screens
1. **Join** (`/`): enter game code → name, PIN (4 digits), avatar emoji/colour. Status "waiting for host approval".
2. **Lobby**: players with status chips, plan preview for the host, rules summary.
3. **Home (game)**: persistent top bar (Day N, step name, countdown, alive count, pot). Body is the **Step card** (changes by step kind). Bottom tab bar: **Game · Chat · Players · Notes · Rules** (+ **Lair** for traitors).
4. **Role card**: hold-to-reveal, then traitor sees partners.
5. **Chat**: channel list with unread dots, message list, composer, reactions, mentions.
6. **Vote**: grid of alive players with avatars, tap to select, confirm, change until close. "3/8 voted" progress with avatars of those who have voted (not targets).
7. **Reveal** (roundtable): full-screen sequenced vote reveal (cards flip one by one), tally bars, final banishment with role reveal card. Sound and haptics.
8. **Night**: calm "night falls" screen for faithful. Traitors see the lair with a target picker, partner's live pick, a consensus indicator ("You agree on Sam"), and (on enabled nights) a recruit picker.
9. **Morning**: envelope/coffin tap-to-open animation revealing the victim (or "nobody"). Private recruit offer card with Accept/Decline.
10. **Mini-game**: intro card (rules, team, countdown), game UI from the registry, team chat shortcut, result card.
11. **Players**: roster with status, revealed roles, and a **personal suspicion meter** (tap to cycle trust levels) — private to the user.
12. **Notes**: private notebook per game (local + server-synced, never shared).
13. **Endgame**: END / CONTINUE vote with dramatic copy and a tally reveal.
14. **Finale**: winners, role reveal for everyone, pot payout, "view replay", "rematch".
15. **Replay** (`/g/:code/replay`): timeline scrubber showing all events including secrets, vote-by-vote, traitors' chat, night picks. Filter by day.
16. **Host panel** (sheet from the avatar menu when `isHost`): see section 8.3 and 4.5. Includes plan editor, approvals, pace controls, sync-buzz, table screen link, and rehearsal controls in dev.
17. **Table screen** (`/table/:code`): big typography, current step, countdown, public reveals only.

### 13.2 Interaction polish checklist
- Framer Motion for card flips, envelope open, vote reveal stagger.
- Sound design with Howler (opt-in toggle, first tap unlocks audio): ambient night loop, reveal stingers, buzz.
- Haptics via `navigator.vibrate` where available.
- Screen Wake Lock during active steps (opt-in).
- Optimistic UI with rollback on error; offline banner with retry; reconnect indicator.
- Skeletons, no layout shift, 44px minimum touch targets, bottom-sheet pickers.
- Theme tokens (`castle` default) in Tailwind config so the game can be re-skinned.

### 13.3 Hook layer
- `useGame(code)`: loads `/state`, subscribes to SSE, applies events through a reducer, exposes `state` and command helpers. Persist last `seq` in `sessionStorage` for resume.
- `useCountdown(closesAt, serverOffset)`: uses server time offset from `/state` to avoid client clock skew.

---

## 14. Notifications (PWA push)

- Service worker handles `push` and `notificationclick`. VAPID keys in env vars.
- Prompt for permission only after the first user gesture on the Home screen. Explain iOS needs "Add to Home Screen" (show a short guide when iOS Safari is detected).
- Notification catalogue (generic text identical for all roles): step opened, vote closing soon (30 min), morning ready, offer available, mini-game starting, sync buzz, chat mention.
- Dedupe if the app is in the foreground (use `clients.matchAll`).
- Host-assisted fallback: host can copy a pre-written "nudge" message to send over WhatsApp.

---

## 15. Auth and session

- **Platform owner**: `POST /api/games` requires header `x-platform-key` = `PLATFORM_KEY` env var. A small `/admin` page (behind the same key) lists games, closes/deletes them, and creates games from templates.
- **Players**: no accounts. Join with game code + display name + 4-digit PIN. Server hashes the PIN (argon2id or bcrypt) and issues a random session token in an `HttpOnly`, `SameSite=Lax`, `Secure` cookie (store the hash in `sessions`). Rejoin with name + PIN.
- **Host**: the player who created the game (or whom the owner designates). `isHost` is checked server-side on every host route.
- **Join code**: 6 chars from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`. Rate-limit join attempts per IP.
- **CSRF**: same-site cookies plus an `Origin` check on mutations.
- **Privacy**: store only display name, PIN hash, avatar and gameplay data. Provide a host action "delete game data" and an automatic purge N days after finish (DEFAULT 90).

---

## 16. Dev tooling, testing and rehearsal

- **Bots:** `pnpm dev:bots --code ABC123 --n 8` fills a lobby with simulated players that chat, vote and play mini-games with randomised policies. Dev route `/dev` (disabled in production) exposes **bot fill**, **force advance**, **time warp**, **impersonate player**.
- **Clock injection:** `Clock` interface used everywhere; `rehearsal.speed = 60` compresses a day into minutes.
- **Rehearsal mode:** a game flag that scales all windows and shows a banner "REHEARSAL". Full dress rehearsal before NYE with friends is strongly recommended.
- **Unit tests (Vitest):** plan generator for many `(n, days, traitors)` including `days = 1` and every `singleDay.rounds` value, viability checker, vote tally and tie-break (including random fallback with seeded RNG), unanimity rule, recruitment, endgame loops, ghost rules, pot payout.
- **Property/simulation tests (fast-check):** simulate thousands of random full games through the engine with random valid actions; assert all invariants in 7.5.
- **Leak tests:** for each viewer role (faithful, traitor, banished traitor, ghost faithful, host, table) at every step kind, snapshot `ViewerState` and the SSE event stream, and assert forbidden keys/values are absent (e.g. traitor identities, other players' votes, night picks, mission kinds). Fail the build on any leak.
- **E2E (Playwright):** one test launching 9 browser contexts that play a 4-day game on accelerated time via the dev clock, including a tie revote, no-consensus night, recruitment accept, endgame continue, then replay and rematch.
- **CI:** GitHub Actions: typecheck, lint, unit, leak tests, e2e (nightly or on PR).

---

## 17. Deployment (Railway)

- Services: `web` (Next.js, `pnpm build && pnpm start`) and `postgres` plugin. Single replica.
- Env vars: `DATABASE_URL`, `PLATFORM_KEY`, `SESSION_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `APP_ORIGIN`, `NODE_ENV`.
- Migrations: `drizzle-kit migrate` run on deploy (pre-start command). Health check `/healthz` (DB ping). Graceful shutdown that closes SSE streams.
- Tick worker: a single `setInterval(1000)` started in `instrumentation.ts`, guarded by a Postgres advisory lock so accidental double processes do not both tick. Each tick queries games with `step_closes_at <= now() and status = 'running'` and issues `TickDeadlines`.
- Backups: enable Railway's Postgres backups before NYE; export a `pg_dump` the night before.
- Custom domain optional (e.g. `traitors.<yourdomain>`). HTTPS required for PWA and push.
- Production flags: `/dev` disabled, `rehearsal` only if the game says so.

---

## 18. Milestones and acceptance criteria

### M0 — Scaffolding (a couple of hours)
- Monorepo, TS strict, lint, Vitest, Drizzle + migrations, Next.js shell, CI, Railway deploy of a hello-world with DB.
- **Accept:** deploys to Railway; `/healthz` green; CI passes.

### M1 — MVP: a complete game, remotely (target: first full day of work)
- Create game (owner key), join by code + PIN, host approval, lobby, config for players/days (generator + viability checker).
- Start game: role assignment, role reveal (hold-to-reveal), traitors learn partners.
- Phase engine with host Advance/Extend/Pause and deadline auto-advance.
- Public chat + traitors chat + graveyard chat (SSE).
- Roundtable voting with progress, tie revote, random second tie, paced reveal, banishment with role reveal.
- Night with unanimous murder, morning announcement.
- Endgame decision + finale + winners.
- One mini-game (**Vault**) with teams, team chat, pot.
- ViewerState projection + leak tests + invariants + simulation test.
- **Accept:** a 9-player, 4-day bot game **and a 9-player, 1-day bot game** run start to finish in rehearsal mode with no invariant failures and no leaks; a human can play the same on phones.

### M2 — Interactivity and polish
- Animations and sounds, morning envelope, vote reveal cards, haptics.
- Recruitment flow (offers, accept/decline).
- Reactions, replies, mentions, unread counts, typing indicator.
- Players page with suspicion meter, Notes.
- Coin Pool and Quiz Relay.
- PWA install, web push notifications.
- Table screen and token.
- **Accept:** a dress rehearsal with real friends; feedback list captured.

### M3 — In-person features (before NYE)
- Sync buzz, decoy missions + mission bank, cover mode, in-person challenge shell, table screen reveals.
- Plan editor for the host (edit upcoming steps live).
- **Accept:** a mixed in-person/remote test with at least 3 people in a room.

### M4 — Production hardening
- Rate limits, lockouts, PIN reset, session management, input validation audit.
- Pause/resume robustness, idempotency tests, reconnect tests.
- Commit-reveal verification, post-game replay, rematch, templates, admin page.
- Observability (pino, Sentry optional), backups, data purge.
- **Accept:** 20-player bot soak test; kill/restart the server mid-game and recover; all leak tests green.

### M5 — Stretch
- Cross-game player profiles and stats, achievements, more mini-games, photo/GIF chat, DMs, spectators, themes, i18n.

---

## 19. Suggested calendar (Europe/London)

- **Tue 22 Dec**: M0 + most of M1.
- **Wed 23 Dec**: finish M1; first bot full game.
- **Thu 24 – Fri 25 Dec**: M2 (light, it is Christmas).
- **Sat 26 Dec**: dress rehearsal with friends. Use the **Quick evening (1-day)** preset: it plays the whole arc in about two hours. Fix list.
- **Sun 27 Dec**: M3 features and fixes. **Feature freeze** in the evening. Backups on.
- **Mon 28 Dec**: Day 1 (Intro, Rules, role reveal, Game 1).
- **Tue 29 Dec**: Day 2. **Wed 30 Dec**: Day 3. **Thu 31 Dec (NYE)**: Day 4, in person.

Adjust the dates in `schedule.startDate`. The generator works from `startDate` plus the day index.

---

## 20. Decisions already made (do not re-ask)

1. The host is a player; host tools are role-blind.
2. Banished and murdered players keep playing mini-games, do not vote in roundtables.
3. Tie → revote among tied only; second tie → random.
4. Murders require unanimous consensus; otherwise no murder.
5. Remote Days 1–3, in person on NYE; in-person steps can use phones via ploys.
6. In-game chat is a core feature (public, traitors, graveyard, team).
7. Player count and number of days are per-game config (days from 1 to 14); default 9 players, 4 days, 2 traitors.
8. Day plan is generated and host-editable.
9. Banished role revealed; murdered role hidden.
10. Recruitment default: `after_murder` on the second-last day's night; decline has no consequence.
11. A 1-day game is supported: same rules, compressed into rounds (banish, night, dawn) within one session, with relative-time scheduling.

## 21. Defaults taken where the brief was silent (change if you disagree)

- Pot is a points ledger; faithful win splits it between survivors; traitors win takes it for the traitors.
- If all traitors are banished early the game ends with a faithful win (`onAllTraitorsEliminated: 'end'`). **Risk:** a Day 2 double banish ends the game early; consider `continue_games_only`.
- No `parityWin`.
- `autoCloseWhenAllVoted` is on for roundtables and endgame votes, but **off for the night** (so timing never leaks).
- Max 3 extra endgame loops; stop at ≤ 2 alive.
- Ghost traitors cannot sabotage.
- No DMs in MVP.

## 22. Open questions for later (non-blocking)

- Should the host be allowed to "veto" a random tiebreak outcome? (DEFAULT no.)
- Should there be a "Shield" power-up (immune to one murder) won in mini-games? (Stretch, as in the TV show.)
- Prizes/forfeits for the pot: purely social, or integrate a tally for a real prize?
- Theme: castle (TV look) vs custom branding for your friend group.
