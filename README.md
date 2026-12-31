# Traitors

A mobile-first web app for playing a *Traitors*-style social deduction game with friends, over one evening or several days. The full product spec is in [docs/TRAITORS_SPEC.md](docs/TRAITORS_SPEC.md).

**Status (23 Dec 2026):** M0–M4 are built. A complete game is playable on phones: lobby, roles, five missions drawn at random, chat with reactions/replies/mentions/typing, round table with tie revote, nights, recruitment, the endgame, finale and replay, plus a table screen, sounds, host clock speed-up, PWA install and web push. M3 adds room buzzes, an in-person challenge, the live plan editor, cover mode and the Diary. There are no coins: winning a mission earns a secret shield, and game-checked secret missions earn clues (see "Shields and secret missions"). M4 hardens it for the real game: restart recovery, backups, rematch, admin clean-up, request limits, device sign-out and a 20-player soak test (see "Running the real game").

**Update (29 Dec 2026), after the first real game:** launch pages with a Ready-up before every mission and round table, a distinct spoken-style opener for each round table, the murder shortlist, a finish-time tiebreak, two new missions (Timeline and Year Guess), harder question banks, Vault codes no longer revealed on failure, traitors choosing between a true and a false Vault clue, and quiz picks hidden from teammates. See "Launch pages" and "The murder shortlist".

**Update (29 Dec 2026, second round):** voting to continue at the endgame now goes straight to another round table and endgame vote, with no extra mission. Trivia, Atlas, History, Timeline and Year Guess are scored individually: every player's own right answers add to the team's score, shown as a percentage of everything the team could have scored, so teams of different sizes compare fairly. Timeline is longer. Small text boxes are now 16px so iPhones don't zoom in (and scroll sideways) when one is tapped, and the page can never be wider than the phone.

**Update (30 Dec 2026, music round 2):** drums for banishments and role reveals (Faithful: minor; Traitor: major), a harder vote hit, daytime keys and a lighter screen for breakfast and missions, melodies that vary, a full-screen "Up for murder" announcement when the shortlist is set, and clearer captain screens.

**Update (30 Dec 2026, music):** the table screen has a generated background score that follows each scene (see "Music"); audition it at `/sound`.

**Update (30 Dec 2026):** the endgame reveal is in person: each player in turn says their choice out loud and taps "Reveal my choice" to light their flame; the finale turns the roles over one by one before the result; the table screen shrinks any scene that would not fit a 16:9 screen, so nothing crowds the bottom. See "The endgame".

**Update (29 Dec 2026, fourth round):** 4 minutes per question in one-evening games; in the endgame roles stay secret, nothing ends the game early, and two players left ends it; a slower, explained endgame vote with the choices turned over one by one; the murder shortlist says plainly that it applies after that evening's round table; the number of traitors is never shown; breakfast arrivals are slower; the last traitor's ultimatum is answered during the night, so breakfast reports a refusal correctly and the traitors are told the outcome. See "The endgame" and "Recruiting (last traitor)".

**Update (31 Dec 2026, NYE day):** a knock at the door before dinner tops a 7-player game up to 4 players at the endgame (see "The NYE format"), and a 7-player NYE game can now start. The banishment, vote and role reveal sounds are now proper drums.

**Update (30 Dec 2026, fifth round):** the NYE preset is now one evening in person, with a captain trial before each mission and night 2 running through dinner (see "The NYE format"). One-evening nights last 8 minutes, leaving room for an ultimatum. Endgame choices are revealed by name with a green 🔥 (end the game) or red 🔥 (banish again). The table screen is now at `/table/<CODE>` behind a 4-digit table PIN. The public "game started" message no longer gives the traitor count away.

## The NYE format

The NYE preset is one evening: 3 missions, 3 round tables, 2 nights, then the endgame.

| Order | Step |
|---|---|
| 1 | Welcome, rules, roles |
| 2 | Trial 1 (in the room) → Mission 1 → Round table 1 → Night 1 → Breakfast |
| 3 | Trial 2 → Mission 2 → Round table 2 → **Dinner (night 2)** → Breakfast |
| 4 | Trial 3 → Mission 3 → Round table 3 → Endgame |

- **Captain trials** (lobby: "Captain trials"). Each mission opens with the trial. Run any challenge you like in the room, then tap the winner on your phone (or "No winner: draw random teams"). Only the captain is told which mission it is; everyone else's phone and the table hide it. The captain then has 3 minutes to pick their team (as many players as the biggest team holds); any empty places are filled at random. Everyone else is split into the other teams at random, then the normal briefing follows. The mission clock doesn't run during the trial or the pick. Your Advance button skips the trial or fills the captain's team at random.
- **The dinner night** (lobby: "Dinner night"). When round table 2 ends, night falls and dinner starts. There's no clock: the traitors can murder (or the last traitor can recruit, and the ultimatum letter goes out) at any point during the meal. When dinner is over, press 👑 → **Dinner's over: resume the game** and breakfast follows. If an ultimatum is still unanswered when you resume, the night waits up to 2 minutes for it.
- **The murder shortlist** follows mission 2, so it binds the dinner night.
- **A knock at the door** (lobby: "A knock at the door…", on in the NYE preset). As the dinner night falls, eliminated players come back so that 4 players reach the endgame (at most 2 come back; with 8 or more players usually nobody does).
  - Eliminated Faithful come back first, earliest out first. A banished traitor comes back only if there aren't enough Faithful to bring back, and stays a traitor (they have seen the traitors' chat).
  - Each returning Faithful has a 1 in 3 chance of being dealt traitor. Two returners never both turn, and nobody turns if traitors would then be more than a third of the living. With two Faithful returners it's one third each: nobody, the first, or the second.
  - The table shows "A knock at the door" with the returners' faces; their new roles are secret. A returner sees their new role on their phone (tap to show, tap again to hide). A returner who turns traitor joins the traitors' chat straight away and takes part in that night's murder; if the last traitor was due to recruit, a new traitor partner cancels that.
  - Honour system: eliminated players can still see the public game, so ask them not to read anything they shouldn't before they return.
- Timings are the one-evening ones (8-minute night 1, 4 minutes per question). The preset is timed; switch Pacing to player-paced in the lobby if you prefer.

## Missions

Each game draws its missions at random from the pool ticked in the lobby (never the same one twice in a row), and each mission draws fresh questions, avoiding any already used in that game. Upcoming missions stay hidden until they start.

| Mission | What happens | How a traitor sabotages |
|---|---|---|
| The Vault | Crack a 4-digit code from everyone's clues. A failed team is never shown the code, so a lie can't be traced afterwards | Is offered one true and one false clue and chooses which to share; wastes guesses |
| Trivia Relay | General-knowledge quiz (160 questions). Everyone answers every question; each right answer scores for the team. Score = share of all the team's answers that were right; 50% succeeds. Nobody sees teammates' picks, only how many have answered, so the team confers in chat | Privately shown the correct answer to one question, to steer the chat convincingly |
| Atlas Relay | Same, geography (140 questions) | Same |
| History Relay | Same, history (150 questions) | Same |
| Rare Finds | Name things that fit a prompt; rarer answers score more, each counts once per team (45 harder prompts) | Doubles up or gives a near-miss |
| Timeline | Five events per round, five rounds (six over several days); each member orders them privately. 2 points per event each member puts in the right place; 40% of the possible points succeeds. Rounds wait 90 s for stragglers in a 1-day game | Privately knows the year of one event |
| Year Guess | Each member guesses the year of an event and scores for the team: spot on 10, within 2 years 7, 5 years 5, 10 years 3, 25 years 1. 30% of the possible points succeeds | Privately knows the year of one event |
| In-person Challenge | A physical team challenge in the room (10 cards, e.g. Human Knot). The host starts a countdown on every phone and the table screen, then marks each team Won or Lost | A private note tells each traitor to fumble without being seen |

The in-person challenge is not in the default pool. Tick it in the lobby, or switch a mission to it from **Host controls → Edit plan**.

Question banks are in `packages/engine/src/content/`: `trivia.ts`, `geography.ts`, `history2.ts`, `rare2.ts` and `dated.ts` (260 dated events shared by Timeline and Year Guess). The older, easier banks (`quiz.ts`, `history.ts`, `rare.ts`) are kept only so games already in progress still resolve; new games draw from the harder ones. Add more in the same format; `pnpm test` checks them.

If teams tie on points, the team that finished first wins; if they finished at the same moment it's drawn at random. The result card says which.

## Run it locally

Needs Node 22+ and pnpm 10 (`npm i -g pnpm`). No Docker or Postgres needed: without `DATABASE_URL` the app uses embedded PGlite (real Postgres in WASM), stored in `.data/pglite`.

```sh
pnpm install
pnpm dev                 # http://localhost:3000
```

1. Open `/admin`, pick a format, enter your name and PIN, and create the game. Locally no platform key is needed.
2. To rehearse alone, open `/dev`, enter the game code and press **Fill with 8 bots**. Bots vote, plot and play missions by themselves.
3. Start the game from the lobby. Use the 👑 button for host controls: Advance, Extend, Pause, Buzz, the **game clock** (1×–60×, for rehearsals or a game running late) and the **table screen** link and PIN for a TV.
4. To see another player's screen, use `/dev` → **Become** in a private window.

Friends on the same Wi-Fi can join at `http://<your-ip>:3000`.

## Shields and secret missions

Both can be switched off in the lobby settings.

- **Shields:** when a mission ends, the best-scoring team that succeeded wins (a tie is drawn at random). One random *living* member of that team gets a secret 🛡️ shield, seen only in their Diary. If the traitors all pick that player that night, nobody dies. The morning says nothing more than "nobody was murdered" (which can also mean the traitors did not agree). Only the traitors are told their target was shielded; the holder is not. Every shield expires when the next night is over.
- **Secret missions:** everyone alive gets one when the first mission starts, so having one proves nothing. About half the players get a second one at a later mission; nobody gets more than two. The game checks each one by itself, either when that mission ends ("make sure your team wins this mission") or at the next round table ("vote to banish X", "get at least N people to vote for X", "make sure nobody votes for X", "vote for the same person as X", "get no more than one vote against you"). You must still be alive when it is checked.
- **Rewards:** a Faithful who succeeds gets a true clue about a living traitor: how one traitor voted at the round table, which team one traitor was on in the last mission, or "at least one of A, B and C is a traitor". A traitor who succeeds learns who holds a shield (or that nobody does).

## Pacing: timed or player-paced

Pick **Player-paced (everyone taps Ready)** under Pacing in the lobby to let the room set the speed. In this mode:

- The game starts once every player has tapped through the intro, the rules and their role.
- Each mission and round table starts when everyone taps Ready on its launch page.
- Voting closes, and the reveal starts, as soon as every living player has locked in a vote.
- Missions keep their clock. The night is a fixed length; when it runs out, picks lock and every phone shows "I'm ready for the next day". The murder only takes effect once everyone has tapped it, so nothing is visible before breakfast.
- Every gate shows who is ready and who we're waiting for. The host can move on at any time from Host controls, so one absent phone can't stall the room.

The timed formats work as before.

## Round table theatre

New games, in both pacing modes, use these (switch off with "Theatre" in the lobby settings):

- **Discussion before voting.** Once everyone is seated, every phone says "The time has come to discuss…". In a timed game voting opens after a third of the round table's time (at least 20 seconds); a multi-day schedule with its own voting time keeps that time. In a player-paced game everyone taps "I'm ready to begin voting".
- **Locked-in votes.** You choose, then lock in; a locked vote can't change.
- **Last words and the reveal.** The banished player's name goes up first, with a pause for their last words. They tap "Reveal who I am" and their role appears on every screen at once. Timed games reveal it by themselves after 30 seconds; the host can force it. The game can only end after the reveal.
- **Breakfast.** In the morning the survivors "arrive" one by one on the table screen and phones (a 5-second pause, then one every 2.8 seconds) before the news. Whoever doesn't come down was murdered.

## Recruiting (last traitor)

The default recruitment rule is now **When one traitor is left (ultimatum)**:

- If a banishment leaves exactly one traitor and a night still comes before the endgame vote, that night is a recruit night: there is no murder.
- The last traitor picks a Faithful to recruit, and the letter goes out the moment they choose (they confirm first; it can't be taken back).
- The chosen player gets the ultimatum during the night: join the traitors, or be murdered. They have 2 minutes in a one-evening game (30 minutes over several days). Saying no, or letting it run out, means murder. A shield doesn't help.
- **The night doesn't end until they answer** (or the letter runs out), so the morning always tells the truth: a refusal is announced as that night's murder at breakfast. If the last traitor never chose, the game picks a living Faithful when the night ends, and the night waits for that answer too.
- In the morning the traitors (including a new recruit) get a private card: accepted, or refused.
- If two or more traitors remain, nobody is recruited. Nobody is recruited once the endgame has started, meaning no night is left before the endgame vote, or the players have already voted to continue.

"Off" is still available in the lobby. Games saved with the older recruitment rules keep them.

## The endgame

The endgame begins when the first endgame vote opens (after the final round table).

- **Roles stay secret.** From then on a banished player's role isn't revealed (no farewell reveal, a "?" on the table screen), and nothing ends the game early: not even banishing the last traitor. Every role is revealed at the finale.
- **Down to two, it's over.** If only two players are left when an endgame vote would open, the game ends straight away and every role is revealed. Traitors win if one of the two is a traitor.
- **Slower, with explanation.** Each endgame vote has three stages:
  1. An explanation on the table screen and phones of what each choice means. Timed games open the vote after a minute; player-paced games when everyone taps "I'm ready to decide"; the host can open it early.
  2. The vote: choose "End the game" or "Banish again", then lock it in.
  3. The reveal, in person. The players take turns in a random order shown on the table. On your turn the table and your phone say so; you tell the room what you chose, then tap **Reveal my choice** to light your flame on the table: a green 🔥 for "End the game", a red 🔥 for "Banish again". If someone doesn't tap within 2 minutes (faster with the game clock sped up), their flame lights by itself, and the host's Advance reveals the current player's choice straight away. After the last flame comes the verdict, with what happens next. Without theatre, every named choice shows as soon as the vote closes.
- **The finale.** When the game ends, every role that wasn't already public is turned over one at a time on the table and the phones (the eliminated first, the survivors last, about 3.5 seconds each), then the result. The chat and the notification only say the game is over, so they don't spoil it. When everyone votes to end, the verdict reads "It's time to reveal who you really are."

## The table screen

Open `/table/<CODE>` on a TV or laptop (for example `traitors.inside-line.co.uk/table/ABC123`) and type the game's 4-digit **table PIN**. The host sees the link and the PIN in the lobby and under 👑 → Table screen, with Copy and Open buttons. The TV or laptop remembers the PIN, so it only asks once; **New PIN** signs out every table screen using the old one, and they ask again. Wrong PINs are limited to 10 per connection per game every 10 minutes (a whole party shares one Wi-Fi address). Older links with `?t=` in them still work. The table screen is designed as the centre of the room. It narrates each stage and shows what to do "On your phone", with a countdown ring when a step is timed and a ready meter when it's player-paced. Missions show quick rules, the prize and live team scores. Round tables show the opening speech, discussion prompts, a ring of seats that light up as votes lock in, the vote-by-vote reveal, the farewell and the role reveal. Nights, breakfast, the endgame and the finale each have their own scene. The player strip along the bottom shows who is out and, once revealed, what they were.


### Music

The table screen has a background score that is generated live in the browser (`apps/web/lib/score.ts`). There are no recordings, so there is nothing to license. Tap **🔈 Sound off** on the table to switch on both the music and the effects. A 🎻 slider next to it sets the music volume, and 0 turns the music off while keeping the effects. The setting is remembered on that screen. The music follows the game:
- **Lobby:** a slow minor-key pad.
- **Mission briefings and missions (daytime):** higher and brighter, in A minor. Missions add a ticking clock that speeds up as time runs out, with plucked-string phrases.
- **Round table:** a heartbeat under a dark drone. It quickens during the vote, swells as each vote is read out, and goes quiet for a moment when someone is banished or unmasked.
- **Night:** cold wind and distant bells.
- **Dinner night:** a quieter version, so it doesn't intrude on the meal.
- **Breakfast (daytime):** higher and lighter, in F major, with a flute and soft bells, and a sting as each player arrives.
- **Endgame and finale:** a held, rising chord with a heartbeat, a swell for each flame and each role card.
- **The result:** a major-key resolve if the Faithful win, a dark one if the Traitors win.
- **Paused:** silence.

Each scene also has a solo voice: cello at the round table and endgame, flute by day, glass-like tones at night. It plays short phrases made up fresh each time from the scene's scale and fitted to the chord underneath. The chord progressions also vary from one time round to the next, so it doesn't loop.

**Sound effects** (they play with sound on, even at music volume 0):
- **Next stage:** a low gong.
- **Each vote revealed:** a big, deep drum (a pitched membrane with a thud, a crack and a long sub tail, through a hall reverb) with a brass-like stab; the music ducks under it. The last vote hits twice.
- **Banished:** two layered drums.
- **Role reveal:** a Faithful gets a drum, a second grave drum and a minor chord; a Traitor gets a building drum roll into a great drum, a major chord and a gong. The music goes quiet for it.
- **Murder shortlist:** a drum and a dark chord.
- **A knock at the door:** three wooden knocks and a dark chord.
- **Game over:** a drum and a chord that gives nothing away; the finale reveal follows.

**Screen tone:** breakfast and missions are warmer and lighter (day); the round table and endgame go darker (night). Nights keep the blue, starry screen.

To hear each scene and sound effect without running a game, open `/sound`. The music only ever plays on the table screen, never on phones, and it only reacts to public game state.

## Launch pages

Before every mission and every round table each phone shows a launch page, and everyone taps Ready. It starts by itself when every required player is ready (mission team members, or living voters), or when the host presses **Start now** in Host controls. A player marked inactive isn't waited for. In one-evening games the step's timer only starts when the launch page ends. In multi-day games the launch page ends by itself after 30 minutes, or before the next deadline.

- **Mission:** the rules, your team and teammates, a link to team chat, what's at stake (shield or shortlist), the tiebreak rule, and a reminder if you hold a secret mission.
- **Round table:** a different opener for round tables 1 to 5, a generic one after that, a special final one, and another for when the players have voted to continue. All are original text. It also gives the tally so far (murdered, traitors caught, Faithful wrongly banished), how voting and ties work, and before the endgame what ending and continuing mean.

Switch them off in the lobby settings ("Launch pages"). Games started before this update carry on without them.

## The murder shortlist

Once a game, the winning team of the 3rd mission gets no shield. Instead its living members agree three names in their team chat (which stays open for them until the names are settled) and each submits the same three. The names are announced to everyone. That night, after the round table, the traitors can only murder one of those three, and shields don't count. If one of them is banished at the round table, the traitors choose from the others; if none of the three is Faithful, the traitors can pick anyone. Every screen now calls it the "murder shortlist" and says it applies after that evening's round table.

- In a short game with fewer than three missions before the final night (a 6-player evening has two), the last mission before the final night is the shortlist mission.
- If no team reaches the mission's target, the highest-scoring team chooses anyway.
- If the team hasn't agreed by nightfall, the three most-picked names are used. Empty places are filled at random from all living players, never by role.

Switch it off in the lobby settings. Games started before this update don't have it.

## In the room (M3)

From **Host controls**:

- **Buzz cards:** every phone vibrates and shows the same full-screen card ("Look around the room.", your own text…). The table screen shows it too.
- **Edit plan:** reorder, remove or add upcoming missions, round tables and nights, and choose which mission comes next. The server re-checks the plan rules and refuses edits that would leave too few players.

On every phone: the **Diary** tab (local hunches and a mission log for everyone; the lair for traitors, so the tab itself gives nothing away), and **cover mode**: triple-tap the game name to show a plain notes page, triple-tap "Notes" to come back.

## Checks

```sh
pnpm test                # unit, rules, leak and simulation tests (engine + server on in-memory PGlite)
pnpm typecheck
pnpm lint
pnpm sim 300             # 300 random bot games through the engine; fails on any invariant or leak
pnpm build && PLATFORM_KEY=k DEV_TOOLS=1 pnpm start   # then, in another shell:
npx tsx scripts/http-bots.ts http://localhost:3000 4 k   # 9 HTTP clients play a 4-day game end to end
npx tsx scripts/http-bots.ts http://localhost:3000 1 k 20   # soak: 20 players, every phone streaming, reports request times
npx tsx scripts/restart-test.ts                             # own server: kill mid-night, restart, outage pause, rematch, devices, admin
npx tsx scripts/ui-smoke.ts http://localhost:3000 k ./shots   # drives the real UI in Chromium, screenshots each step
npx tsx scripts/mission-shots.ts http://localhost:3000 k ./shots   # each remote mission + table screen + chat
npx tsx scripts/m3-shots.ts http://localhost:3000 k ./shots        # challenge, secret mission, shield result, buzz, plan editor, Diary, cover mode
npx tsx scripts/width-check.ts http://localhost:3000 k ./shots     # every screen at 320px and 360px wide; fails if anything scrolls sideways
npx tsx scripts/table-shots.ts http://localhost:3000 k ./shots    # a player-paced game played through; table screen (1920x1080) at every scene, plus phone shots
```

## Deploy (Railway)

One web service plus the Postgres plugin, **one replica** (the event bus and tick worker are in-process).

1. Push this repo to GitHub and create a Railway project from it. `railway.json` sets the build, start command and `/healthz` health check.
2. Add the Postgres plugin and set `DATABASE_URL` on the web service (Railway's reference variable).
3. Set `PLATFORM_KEY` to a long random string. `DEV_TOOLS=1` turns on `/dev` (bots, force advance, time warp, Become), which then also asks for the platform key. Use it for testing, then **remove it before the real game**: time warp moves the clock for every game on the server, and Become shows any player's role.
4. Optional, for notifications: run `npx web-push generate-vapid-keys` once and set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (`mailto:` you). Players turn notifications on under Rules → This phone. On iPhone they must add the game to the Home Screen first.
5. Migrations run automatically at boot. To run them by hand: `pnpm db:migrate`.
6. Backups: see "Running the real game" below.
7. Custom domain (`traitors.inside-line.co.uk`): in Railway open the web service → *Settings* → *Networking* → *Custom Domain*, add the domain, then add the CNAME record Railway shows at your DNS provider. Railway issues the HTTPS certificate. No code change is needed: the app only uses relative links and the browser's own origin, and the Origin check compares against the request's host. Table PIN tokens are signed with a key derived from `PLATFORM_KEY`, so changing `PLATFORM_KEY` makes table screens ask for the PIN again.

## Running the real game

- **Remove `DEV_TOOLS`** on Railway before the dress rehearsal.
- **Backups.** In Railway, open the Postgres service → *Variables* and copy `DATABASE_PUBLIC_URL`. Then, on your PC in this folder:
  ```sh
  DATABASE_URL="<that url>" npx tsx scripts/backup.ts backup        # writes backups/traitors-<time>.json.gz
  ```
  Do it before the game starts and each evening. The file holds every role and vote, so don't open it while you play. To restore into an **empty** database (for example a new Railway Postgres): `DATABASE_URL="<new url>" npx tsx scripts/backup.ts restore <file>`. Restore refuses a database that already has games. Railway may also offer its own volume backups depending on your plan; this script works whatever the plan.
- **Redeploys and crashes.** Game state lives in Postgres, so a restart loses nothing and everyone's phone reconnects and catches up. During a Railway redeploy the old and new copies overlap; the new one waits for the old to hand over the timer worker. If the server was down past a deadline (more than 2 minutes), the game **pauses itself** rather than racing through steps nobody could play. Everyone sees "Paused after a restart"; press 👑 → **Resume** when people are back, and the missed step gets a fresh minute.
- **Health:** `/healthz` reports the database and how many seconds ago the timer worker last ran (`tickAgeSeconds`; more than a few seconds means it has stopped).
- **Logs** are one JSON object per line in production (`level`, `msg`, `gameId`, …), searchable in Railway's log view. They never contain roles, votes or picks.
- **Rematch:** on the final screen the host taps **Start a rematch**. Everyone who played is already in the new lobby with the same name and PIN; the others tap **Join the rematch**.
- **Clean-up:** `/admin` lists games with **Delete** (asks first; warns if the game is in play) and **Clean up**, which deletes finished or never-started games untouched for 7 days.
- **PIN reset** (host panel) now also signs that player out on every device. Players can see where they are signed in, and sign out other devices, under Rules → This phone.
- **Request limits** allow a whole party on one Wi-Fi: 60 joins and 40 logins a minute per address, 40 game actions per 10 seconds per player, 5 chat messages per 10 seconds, and 10 wrong platform keys per 10 minutes per address.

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
- **Continuing after the endgame** adds only a round table and another endgame vote, no mission (your feedback after the first game).
- **Individual scoring as a percentage:** quiz-style missions, Timeline and Year Guess score each member's answers, and the team score is the percentage of the maximum, because teams can differ in size by one. Members who don't answer score nothing for that round. Targets: 50% quizzes, 40% Timeline, 30% Year Guess.
- **Discussion length:** a third of the round table's time, at least 20 seconds and never more than a third of the time left. Votes lock in in every mode, not only player-paced.
- **Ultimatum bots** accept 3 times in 4, so bot games still see recruits.
- **Player-paced nights:** the murder resolves when everyone is ready for the day, not when the night clock runs out, so the gate's "ready" count can't give the victim away.
- **Unvoted endgame:** an alive, active player who does not vote counts as not choosing END, so the game continues (bounded by `maxExtraLoops`).
- **Traitor count is secret.** It isn't shown in the intro, the rules, the lobby or the plan warnings. A host who picks a fixed number sees it in their own settings; with "Auto" (the default) nobody is told. Note that "Auto" always gives the same number for the same player count, so a regular group could work it out.
- **Fast timers floor:** the lobby's "Fast timers" option (formerly "Rehearsal mode") and the host clock speed-up never shorten a night or vote below 1½ minutes, a mission below 3 minutes or a revote below 1 minute. At ×30 a night used to last 12 seconds, too short for traitors to pick. Leave fast timers off for real games, including the dress rehearsal.
- **Bot traitors** copy a human traitor's murder pick, so one person can play traitor with bots.
- **Host clock speed-up** rescales every running timer and divides later step durations; while sped up, a strict schedule behaves like timed steps. Everyone sees the ⏩ badge.
- **Question clock:** in one-evening games every question (or Timeline/Year Guess round, or Rare Finds prompt) stays open for 4 minutes, or until everyone on the team has answered. The mission clock stretches to fit every question's full time. Multi-day games keep the old rule: a round locks 10 minutes after a majority has answered, so one absent player can't stall a team. The Vault and the in-person challenge have no per-question clock.
- **No coins or pot.** Missions keep points only to pick the winning team; the prize for winning is a shield, and the game ends with a winning side rather than a payout. Coin Pool was replaced by History Relay. Games saved earlier that still name Coin Pool fall back to The Vault.
- **Push texts are identical for every role** ("Night falls.", "Someone mentioned you in chat."). Recruit offers do not push; the morning push covers them. Sounds and haptics fire only for public events, so a traitor's phone never makes a noise anyone else's doesn't.
- **Notes** stay on the phone (local storage), not synced to the server.
- **Diary tab replaces the Lair tab** for everyone. Faithful see private hunches and a mission log; traitors see the lair there too. Everyone has the same tab and no badge, so a glance at someone's screen gives nothing away. Hunches are local only.
- **Secret missions replace the M3 decoy cards.** They are dealt automatically with missions in every game format; the host's "Send secret missions" button is gone. A player banished at the round table that checks their mission fails it.
- **Plan edits** check viability with the public traitor count only (the host stays role-blind), so the server may refuse an edit that would leave too few players.
- **Old saved games:** games created before shields and secret missions existed get both, from their next mission on (missions are only planned at the start, so such a game deals none). One game failing a tick no longer stops other games' timers.

## Not built (M4 leftovers, not needed for NYE)

- **Saved settings templates.** The lobby presets cover the formats; a rematch reuses the last game's settings.
- **Sentry.** Errors go to Railway's logs as structured JSON instead. Adding Sentry needs a Sentry account and DSN.
