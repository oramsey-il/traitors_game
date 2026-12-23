# Traitors

A mobile-first web app for playing a *Traitors*-style social deduction game with friends, over one evening or several days. The full product spec is in [docs/TRAITORS_SPEC.md](docs/TRAITORS_SPEC.md).

**Status (23 Dec 2026):** M0 and M1 are built. A complete game is playable on phones: lobby, roles, the Vault mission, chat, round table with tie revote, nights, recruitment, the endgame, finale and replay. M2–M4 are not started (see "Not built yet").

## Run it locally

Needs Node 22+ and pnpm 10 (`npm i -g pnpm`). No Docker or Postgres needed: without `DATABASE_URL` the app uses embedded PGlite (real Postgres in WASM), stored in `.data/pglite`.

```sh
pnpm install
pnpm dev                 # http://localhost:3000
```

1. Open `/admin`, pick a format, enter your name and PIN, and create the game. Locally no platform key is needed.
2. To rehearse alone, open `/dev`, enter the game code and press **Fill with 8 bots**. Bots vote, plot and play missions by themselves.
3. Start the game from the lobby. Use the 👑 button for host controls.
4. To see another player's screen, use `/dev` → **Become** in a private window.

Friends on the same Wi-Fi can join at `http://<your-ip>:3000`.

## Checks

```sh
pnpm test                # unit, rules, leak and simulation tests (engine + server on in-memory PGlite)
pnpm typecheck
pnpm lint
pnpm sim 300             # 300 random bot games through the engine; fails on any invariant or leak
pnpm build && PLATFORM_KEY=k DEV_TOOLS=1 pnpm start   # then, in another shell:
npx tsx scripts/http-bots.ts http://localhost:3000 4 k   # 9 HTTP clients play a 4-day game end to end
npx tsx scripts/ui-smoke.ts http://localhost:3000 k ./shots   # drives the real UI in Chromium, screenshots each step
```

## Deploy (Railway)

One web service plus the Postgres plugin, **one replica** (the event bus and tick worker are in-process).

1. Push this repo to GitHub and create a Railway project from it. `railway.json` sets the build, start command and `/healthz` health check.
2. Add the Postgres plugin and set `DATABASE_URL` on the web service (Railway's reference variable).
3. Set `PLATFORM_KEY` to a long random string. Leave `DEV_TOOLS` unset on the real game.
4. Migrations run automatically at boot. To run them by hand: `pnpm db:migrate`.
5. Before NYE, turn on Railway Postgres backups and take a `pg_dump` the night before.

## How it is built

```
packages/shared   types: events and audiences, ViewerState, API schemas
packages/engine   PURE rules: config, plan generator, decide(), projection, Vault, bots
packages/db       Drizzle schema + migrations, repos, secrets.ts (the only reader of game state)
packages/server   command service (lock → decide → persist → publish), auth, chat, SSE bus, tick worker
apps/web          Next.js 16: thin API routes, mobile UI
```

- **All rules live in `engine.decide(state, command, ctx)`**, a pure function with injected clock and RNG. Routes and components hold no rules.
- **Secrecy:** clients only ever receive `engine.project(state, viewer)` (an allowlist that builds every DTO from scratch) and events filtered by audience. The leak test is *non-interference*: for every viewer it randomly rewrites every secret that viewer must not know (other roles, votes, picks, offers) and asserts their projection is byte-identical. It runs inside hundreds of random full games.
- **Host-blind:** the host's panel is built from the host's own projection, which holds counts only. Host routes import the command service and `host-repo.ts`, never `secrets.ts`. A test scans imports, and ESLint blocks it in the web app.
- **Concurrency:** every command for a game runs under an in-process queue plus `pg_advisory_xact_lock`, so double clicks and vote races are safe. Advance carries the step index, so a stale click is a no-op.

## Where this differs from the spec, and why

- **Storage:** the full engine state lives as one JSONB row (`game_state`), reachable only through `secrets.ts`, instead of the normalised `player_secrets` / `votes` / `night_picks` tables. Public columns (`games`), auth (`players`, `sessions`), `events` and `messages` are proper tables. This keeps `decide()` pure and atomic. The `events` table is still the full audit log for the replay.
- **PIN hashing:** scrypt (built into Node) instead of argon2id/bcrypt, so there is no native build step. It is comparably strong.
- **Chat channels** are string ids (`public`, `traitors`, `graveyard`, `team:<id>`), not a `channels` table.
- **Reveal and revote order:** round 1 is revealed vote by vote; on a tie the revote opens, then it is revealed the same way. The spec text allows either order; this reads better at the table.
- **Roundtable in multi-day games** opens for discussion when the mission ends, and **voting** opens at the template's `roundtableOpens` (20:00). The host can open voting early.
- **Unvoted endgame:** an alive, active player who does not vote counts as not choosing END, so the game continues (bounded by `maxExtraLoops`).
- **NYE preset day 4** times (game 19:00–20:00, round table 20:00–21:30, endgame by 23:00) are my guess. Change them in the lobby settings or the preset. In host-driven mode you press Advance anyway; deadlines are only a backstop.
- **Traitor count** is shown publicly (in the lobby and the intro), as in the plan preview.

## Not built yet (M2–M4)

Animations beyond CSS, sound (Howler), web push and PWA install, table screen (`/table/:code`), reactions, replies and typing indicators, Coin Pool and Quiz Relay, decoy missions, cover mode, in-person challenge shell, live plan editor, rematch, admin delete and data purge, rate-limit hardening beyond the basics, and Sentry.
