/**
 * Kill/restart test (M4 acceptance). Starts its own server on a fresh local
 * database, plays a 1-day game with bots, hard-kills the server mid-night and
 * checks that it comes back exactly where it was; then kills it again and
 * starts it "an hour later" to check the game pauses instead of racing on.
 * Finally plays the game to the end.
 *
 * Needs a production build first (pnpm build). Local PGlite only.
 * Usage: tsx scripts/restart-test.ts [port=3210]
 */
import { type ChildProcess, execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ViewerState } from '../packages/shared/src';

const PORT = Number(process.argv[2] ?? 3210);
const base = `http://localhost:${PORT}`;
const KEY = 'restart-test-key';
const root = path.resolve(import.meta.dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'traitors-restart-'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let server: ChildProcess | null = null;

function fail(m: string): never {
  console.error('FAIL:', m);
  kill();
  process.exit(1);
}

function kill() {
  if (!server?.pid) return;
  try {
    if (process.platform === 'win32') execSync(`taskkill /PID ${server.pid} /T /F`, { stdio: 'ignore' });
    else process.kill(-server.pid, 'SIGKILL');
  } catch {
    // already gone
  }
  server = null;
}

async function start(clockOffsetMs = 0) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PLATFORM_KEY: KEY,
    DEV_TOOLS: '1',
    PGLITE_DIR: dataDir,
    OUTAGE_PAUSE_AFTER_MS: '5000',
    CLOCK_OFFSET_MS: String(clockOffsetMs),
    NEXT_TELEMETRY_DISABLED: '1',
  };
  delete env.DATABASE_URL;
  server = spawn('npx', ['next', 'start', '-p', String(PORT)], { cwd: path.join(root, 'apps', 'web'), env, shell: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  server.stdout!.on('data', (d) => (log += d));
  server.stderr!.on('data', (d) => (log += d));
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const ok = await fetch(`${base}/healthz`).then((r) => r.ok, () => false);
    if (ok && log.includes('[tick] worker started')) return log;
  }
  fail(`server did not start:\n${log}`);
}

class Client {
  cookie = '';
  async req(p: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(base + p, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), cookie: this.cookie, origin: base, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // A cookie jar, like a browser: one cookie per game.
    const jar = new Map(this.cookie ? this.cookie.split('; ').map((c) => c.split('=') as [string, string]) : []);
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const [k, v] = pair!.split('=') as [string, string];
      if (v) jar.set(k, v);
      else jar.delete(k);
    }
    this.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    return { status: res.status, data: (await res.json().catch(() => ({}))) as any };
  }
}

const host = new Client();
let code = '';
const state = async () => {
  const r = await host.req(`/api/games/${code}/state`);
  if (r.status !== 200) fail(`state returned ${r.status}: ${JSON.stringify(r.data)}`);
  return r.data as ViewerState;
};
const hostCmd = (body: object) => host.req(`/api/games/${code}/host`, body);
const snapshot = (s: ViewerState) =>
  JSON.stringify({ step: s.game.stepIndex, status: s.game.status, closesAt: s.game.closesAt, players: s.players.map((p) => [p.id, p.publicStatus]), lastSeq: s.lastSeq, me: s.me, lair: s.lair });

/** Collect SSE events for the host from `since` until stopped. */
function listen(since: number) {
  const events: Array<{ seq: number; type: string }> = [];
  const ac = new AbortController();
  void (async () => {
    const res = await fetch(`${base}/api/games/${code}/stream?since=${since}`, { headers: { cookie: host.cookie }, signal: ac.signal }).catch(() => null);
    if (!res?.body) return;
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true as const }));
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const data = buf.slice(0, i).split('\n').find((l) => l.startsWith('data: '));
        buf = buf.slice(i + 2);
        if (data) {
          const e = JSON.parse(data.slice(6));
          if (typeof e.seq === 'number') events.push({ seq: e.seq, type: e.type });
        }
      }
    }
  })();
  return { events, stop: () => ac.abort() };
}

/** Move the game on as the host until `done` says stop. */
async function drive(done: (s: ViewerState) => boolean, limitMs: number) {
  const t0 = Date.now();
  while (Date.now() - t0 < limitMs) {
    const s = await state();
    if (done(s)) return s;
    if (s.step && 'acked' in s.step && !s.step.acked) await host.req(`/api/games/${code}/action`, { type: 'Ack', stepIndex: s.game.stepIndex });
    if (s.step?.kind === 'ENDGAME_DECISION' && s.step.phase === 'voting' && s.me?.publicStatus === 'alive' && !s.step.myChoice)
      await host.req(`/api/games/${code}/action`, { type: 'CastEndgameVote', choice: 'END' });
    if (s.game.status === 'running') await hostCmd({ type: 'HostAdvance', stepIndex: s.game.stepIndex });
    await sleep(700);
  }
  fail('the game did not get there in time');
}

try {
  await start();
  console.log('server up on', base, 'data', dataDir);

  const created = await host.req('/api/games', { config: { name: 'Restart test', days: 1 }, host: { name: 'Hosty', pin: '1234', avatar: { emoji: '🦊', color: '#b91c1c' } } }, { 'x-platform-key': KEY });
  if (created.status !== 200) fail(`create: ${JSON.stringify(created.data)}`);
  code = created.data.code;
  const fill = await host.req('/api/dev', { op: 'fill', code, count: 8 }, { 'x-platform-key': KEY });
  if (fill.status !== 200) fail(`fill: ${JSON.stringify(fill.data)}`);
  const started = await hostCmd({ type: 'StartGame' });
  if (started.status !== 200) fail(`start: ${JSON.stringify(started.data)}`);
  console.log('game', code);

  // 1. Crash mid-night and come straight back.
  let s = await drive((x) => x.step?.kind === 'NIGHT', 4 * 60_000);
  if (s.lair?.night && s.me?.role === 'traitor') {
    // The host is a traitor: pick, so the bots follow and a murder is due.
    await host.req(`/api/games/${code}/action`, { type: 'SubmitNightPick', kind: 'murder', targetId: s.lair.night.murderTargets[0] });
  }
  await sleep(4000); // let the bot traitors pick
  const before = await state();
  kill();
  console.log('killed mid-night at step', before.game.stepIndex, 'seq', before.lastSeq);
  await start();
  const after = await state(); // the session cookie survives the restart
  if (snapshot(after) !== snapshot(before)) fail(`state changed across the restart:\n${snapshot(before)}\n${snapshot(after)}`);
  if (after.game.paused) fail('a quick restart must not pause the game');
  console.log('restart 1: state identical, session kept, game running');

  // SSE picks up from the last seen event: what arrives live after the restart must
  // equal what a fresh stream replays from the same point (nothing lost, nothing twice).
  const live = listen(before.lastSeq);
  await hostCmd({ type: 'HostAdvance', stepIndex: after.game.stepIndex });
  await sleep(2500);
  const morning = await state();
  if (morning.game.stepIndex <= after.game.stepIndex) fail('the night did not end after the restart');
  // Theatre mornings gather everyone first; the host's advance announces the news at once.
  if (morning.step?.kind === 'MORNING' && !morning.step.announced) {
    await hostCmd({ type: 'HostAdvance', stepIndex: morning.game.stepIndex });
    await sleep(1500);
  }
  const replayed = listen(before.lastSeq);
  await sleep(1500);
  live.stop();
  replayed.stop();
  const a = live.events.map((e) => e.seq).join();
  const b = replayed.events.map((e) => e.seq).join();
  if (!live.events.length || a !== b) fail(`SSE after restart differs from replay:\nlive   ${a}\nreplay ${b}`);
  if (new Set(live.events.map((e) => e.seq)).size !== live.events.length) fail('SSE delivered an event twice');
  if (live.events.some((e) => e.seq <= before.lastSeq)) fail('SSE re-sent an event the client already had');
  if (!live.events.some((e) => e.type === 'MORNING_ANNOUNCEMENT')) fail(`no morning announcement on the stream: ${live.events.map((e) => e.type).join()}`);
  console.log(`night ended after restart; SSE resumed after seq ${before.lastSeq} and matches the replay (${live.events.length} events)`);

  // 2. Down past a deadline: come back "an hour later".
  s = await state();
  const closes = s.game.closesAt ? new Date(s.game.closesAt).getTime() : null;
  if (!closes) fail('expected a deadline on the current step');
  const offset = closes - new Date(s.serverNow).getTime() + 60 * 60_000;
  kill();
  await start(offset);
  const paused = await state();
  if (!paused.game.paused || paused.game.pauseReason !== 'outage') fail(`expected an outage pause, got ${paused.game.status} / ${paused.game.pauseReason}`);
  if (paused.game.stepIndex !== s.game.stepIndex) fail('the game raced on while down');
  const resumed = await hostCmd({ type: 'HostResume' });
  if (resumed.status !== 200) fail(`resume: ${JSON.stringify(resumed.data)}`);
  const r = await state();
  const left = (new Date(r.game.closesAt!).getTime() - new Date(r.serverNow).getTime()) / 1000;
  if (r.game.status !== 'running' || left < 50 || left > 61) fail(`after resume: ${r.game.status}, ${left}s left`);
  console.log(`restart 2 (an hour late): paused at step ${paused.game.stepIndex}; resumed with ${Math.round(left)}s left`);

  // 3. Play on to the end.
  const end = await drive((x) => x.game.status === 'finished', 6 * 60_000);
  if (!end.outcome?.commitment?.verified) fail('role commitment did not verify');
  console.log(`game finished (${end.outcome.winner}); commitment verified`);

  // 4. Rematch: same people, same PINs, fresh lobby; asking twice gives the same game.
  const oldCode = code;
  const r1 = await host.req(`/api/games/${oldCode}/rematch`, { op: 'create' });
  if (r1.status !== 200) fail(`rematch: ${JSON.stringify(r1.data)}`);
  const r2 = await host.req(`/api/games/${oldCode}/rematch`, { op: 'create' });
  if (r2.data.code !== r1.data.code) fail(`a second rematch call made another game: ${JSON.stringify(r1.data)} ${r2.status} ${JSON.stringify(r2.data)}`);
  code = r1.data.code;
  const lobby = await state();
  if (lobby.game.status !== 'lobby' || !lobby.me?.isHost) fail(`rematch lobby: ${lobby.game.status}, host ${lobby.me?.isHost}`);
  if (lobby.players.length !== end.players.length) fail(`rematch has ${lobby.players.length} players, expected ${end.players.length}`);
  if (lobby.host?.pending.length) fail('rematch players should already be approved');
  const relog = new Client();
  const again = await relog.req(`/api/games/${code}/login`, { name: 'Hosty', pin: '1234' });
  if (again.status !== 200) fail(`old PIN does not work in the rematch: ${JSON.stringify(again.data)}`);
  code = oldCode;
  if ((await state()).game.rematchCode !== r1.data.code) fail('the old game does not point at the rematch');
  const restarted = await host.req(`/api/games/${r1.data.code}/host`, { type: 'StartGame' });
  if (restarted.status !== 200) fail(`rematch start: ${JSON.stringify(restarted.data)}`);
  console.log(`OK: rematch ${r1.data.code} with all ${lobby.players.length} players and their PINs; it starts`);

  // 5. Devices: the second login shows up, and "sign out everywhere else" ends it.
  code = r1.data.code;
  const devs = await host.req(`/api/games/${code}/devices`);
  if (devs.status !== 200 || devs.data.devices.length < 2) fail(`devices: ${JSON.stringify(devs.data)}`);
  const out = await host.req(`/api/games/${code}/devices`, {});
  if (out.data.signedOut < 1) fail('sign-out of other devices did nothing');
  if ((await relog.req(`/api/games/${code}/state`)).status !== 401) fail('the other device is still signed in');
  if ((await host.req(`/api/games/${code}/state`)).status !== 200) fail('signing out others signed this device out too');
  console.log('devices: listed, others signed out, this one kept');

  // 6. Admin: purge keeps games in play; delete removes the old game for good.
  const admin = (body: object) => host.req('/api/admin/games', body, { 'x-platform-key': KEY });
  const purge = await admin({ op: 'purge', days: 1 });
  if (purge.status !== 200 || purge.data.deleted.length) fail(`purge removed recent games: ${JSON.stringify(purge.data)}`);
  const del = await admin({ op: 'delete', code: oldCode });
  if (del.status !== 200) fail(`delete: ${JSON.stringify(del.data)}`);
  if ((await host.req(`/api/games/${oldCode}/state`)).status === 200) fail('the deleted game still answers');
  if ((await host.req(`/api/games/${code}/state`)).status !== 200) fail('deleting the old game hurt the rematch');
  const wrong = await host.req('/api/admin/games', { op: 'delete', code }, { 'x-platform-key': 'wrong' });
  if (wrong.status !== 401) fail('admin delete without the key was not refused');
  console.log('admin: purge kept recent games, delete removed the old game, wrong key refused');
  console.log('OK: restart, recovery, rematch, devices and admin all pass');
} finally {
  kill();
  await sleep(500);
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
}
