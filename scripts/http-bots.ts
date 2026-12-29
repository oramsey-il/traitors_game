/**
 * Plays a full game against a running server over HTTP, as 9 separate players
 * with their own session cookies. Checks secrecy from the outside as it goes.
 *
 * Usage: tsx scripts/http-bots.ts [baseUrl=http://localhost:3000] [days=1] [platformKey] [players=9]
 */
import type { ViewerState } from '../packages/shared/src';

const base = process.argv[2] ?? 'http://localhost:3000';
const days = Number(process.argv[3] ?? 1);
const key = process.argv[4] ?? process.env.PLATFORM_KEY ?? '';
const N = Number(process.argv[5] ?? 9);
const timings: number[] = [];

class Client {
  cookie = '';
  constructor(public name: string) {}
  async req(path: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
    const t = performance.now();
    const res = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), cookie: this.cookie, ...extraHeaders },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) this.cookie = c.split(';')[0]!;
    const data = await res.json().catch(() => ({}));
    timings.push(performance.now() - t);
    return { status: res.status, data: data as any };
  }
}

const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]!;
const fail = (m: string) => {
  console.error('FAIL:', m);
  process.exit(1);
};

const host = new Client('Host');
const created = await host.req(
  '/api/games',
  { config: { name: `HTTP bots ${days}d`, days, rehearsal: { enabled: true, speed: 60 } }, host: { name: 'Hosty', pin: '1234', avatar: { emoji: '🦊', color: '#b91c1c' } } },
  { 'x-platform-key': key },
);
if (created.status !== 200) fail(`create: ${JSON.stringify(created.data)}`);
const code = created.data.code as string;
console.log('game', code);

const players: Client[] = [host];
for (let i = 1; i < N; i++) {
  const c = new Client(`P${i}`);
  const r = await c.req(`/api/games/${code}/join`, { name: `Player ${i}`, pin: '0000', avatar: { emoji: '🦉', color: '#1d4ed8' } });
  if (r.status !== 200) fail(`join: ${JSON.stringify(r.data)}`);
  players.push(c);
}
// a non-host cannot approve or start
const forbidden = await players[1]!.req(`/api/games/${code}/host`, { type: 'StartGame' });
if (forbidden.status !== 403) fail(`non-host start returned ${forbidden.status}`);

let st = (await host.req(`/api/games/${code}/state`)).data as ViewerState;
for (const p of st.host!.pending) await host.req(`/api/games/${code}/host`, { type: 'ApprovePlayer', playerId: p.id });
const start = await host.req(`/api/games/${code}/host`, { type: 'StartGame' });
if (start.status !== 200) fail(`start: ${JSON.stringify(start.data)}`);

// SSE: one faithful-or-traitor client listens and must never get system events
const sse = await fetch(`${base}/api/games/${code}/stream?since=0`, { headers: { cookie: players[2]!.cookie } });
let sseEvents = 0;
const sseTypes = new Set<string>();
void (async () => {
  const reader = sse.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = chunk.split('\n').find((l) => l.startsWith('data: '));
      if (data) {
        const e = JSON.parse(data.slice(6));
        sseEvents++;
        sseTypes.add(e.type);
      }
    }
  }
})();

// Every other phone keeps a stream open too, as at a real game.
const streams = { open: 0, events: 0 };
for (const c of players) {
  if (c === players[2]) continue;
  void fetch(`${base}/api/games/${code}/stream?since=0`, { headers: { cookie: c.cookie } }).then(async (res) => {
    streams.open++;
    const reader = res.body!.getReader();
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
      if (done) break;
      streams.events += (new TextDecoder().decode(value).match(/\ndata: /g) ?? []).length;
    }
  }, () => undefined);
}

let rounds = 0;
const t0 = Date.now();
const limitMs = Math.max(10, Math.ceil((25 * N) / 9)) * 60_000;
let lastLog = 0;
while (Date.now() - t0 < limitMs) {
  rounds++;
  const states = await Promise.all(players.map(async (c) => ({ c, s: (await c.req(`/api/games/${code}/state`)).data as ViewerState })));
  const hs = states[0]!.s;
  if (hs.game.status === 'finished') break;
  if (Date.now() - lastLog > 60_000) {
    lastLog = Date.now();
    console.log(`  ${Math.round((Date.now() - t0) / 1000)}s: step ${hs.game.stepIndex}/${hs.game.steps.length} ${hs.step?.kind ?? ''}, ${hs.game.aliveCount} alive`);
  }

  // External secrecy checks on every snapshot
  const keys = (o: object) => Object.keys(o).sort().join();
  for (const { s } of states) {
    if (keys(s) !== keys(hs)) fail('snapshot shapes differ between players');
    if (s.me!.role === 'faithful' && (s.traitors !== null || s.lair !== null)) fail('faithful sees traitor data');
    const others = s.players.filter((p) => p.id !== s.me!.id && p.revealedRole && !['banished', 'murdered'].includes(p.publicStatus));
    if (s.me!.role === 'faithful' && others.length) fail('faithful sees a living player’s role');
    if ((s.secretMissions?.length ?? 0) > 2) fail('more than 2 secret missions');
  }
  // Shields and secret missions are private: nobody's snapshot mentions anyone else's.
  const shieldsSeen = states.filter(({ s }) => s.myShield).length;
  if (shieldsSeen > 3) fail(`implausible shield count ${shieldsSeen}`);
  if (hs.host && JSON.stringify(hs.host).includes('traitor')) fail('host panel mentions traitor');

  for (const { c, s } of states) {
    const me = s.me!;
    const step = s.step;
    if (me.pendingOffer) await c.req(`/api/games/${code}/action`, { type: 'RespondRecruitOffer', offerId: me.pendingOffer.id, accept: Math.random() < 0.5 });
    if (!step) continue;
    if ('acked' in step && !step.acked) await c.req(`/api/games/${code}/action`, { type: 'Ack', stepIndex: s.game.stepIndex });
    // Launch pages: most players tap Ready; the host sometimes starts without the stragglers.
    if ('briefing' in step && step.briefing && !step.briefing.iAmReady && step.briefing.requiredIds.includes(me.id) && Math.random() < 0.7)
      await c.req(`/api/games/${code}/action`, { type: 'Ack', stepIndex: s.game.stepIndex });
    // The shortlist: picks are visible only to the choosing team.
    const sl = s.shortlist;
    if (sl && !sl.memberIds.includes(me.id) && sl.picks) fail('shortlist picks shown outside the team');
    if (sl?.canPick && sl.picks) {
      const alive = s.players.filter((p) => p.publicStatus === 'alive').map((p) => p.id);
      const lead = Object.entries(sl.picks).find(([id, x]) => id !== me.id && x.length === Math.min(3, alive.length))?.[1];
      const mine = sl.picks[me.id] ?? [];
      const want = lead ?? (mine.length ? null : [...alive].sort(() => Math.random() - 0.5).slice(0, 3));
      if (want && [...want].sort().join() !== [...mine].sort().join()) await c.req(`/api/games/${code}/action`, { type: 'SubmitShortlist', targetIds: want });
    }
    if (step.kind === 'NIGHT' && s.lair?.night?.shortlistOnly && sl?.names && s.lair.night.murderTargets.some((id) => !sl.names!.includes(id)) && s.lair.night.murderTargets.some((id) => sl.names!.includes(id)))
      fail('shortlist night offers an off-list murder target');
    if (step.kind === 'ROUNDTABLE' && step.phase === 'voting' && me.publicStatus === 'alive' && !step.myVote) {
      const r = step.rounds.at(-1)!;
      const targets = s.players.filter((p) => p.publicStatus === 'alive' && p.id !== me.id && (!r.allowedTargets || r.allowedTargets.includes(p.id)));
      if (targets.length) await c.req(`/api/games/${code}/action`, { type: 'CastVote', round: r.round, targetId: pick(targets).id });
    }
    if (step.kind === 'NIGHT' && s.lair?.night?.recruitOnly && s.lair.canAct) {
      // The last traitor sends the ultimatum (once); the night waits for the answer.
      const n = s.lair.night;
      const faithful = s.players.filter((p) => p.publicStatus === 'alive' && !s.lair!.traitorIds.includes(p.id));
      if (!n.ultimatum && faithful.length && Math.random() < 0.5) await c.req(`/api/games/${code}/action`, { type: 'SubmitNightPick', kind: 'recruit', targetId: pick(faithful).id });
    } else if (step.kind === 'NIGHT' && s.lair?.night && s.lair.canAct) {
      const n = s.lair.night;
      const partner = Object.entries(n.picks.murder).find(([id, t]) => id !== me.id && t)?.[1];
      const target = partner ?? pick(n.murderTargets);
      if (n.picks.murder[me.id] !== target) await c.req(`/api/games/${code}/action`, { type: 'SubmitNightPick', kind: 'murder', targetId: target });
      if (n.recruitEnabled) {
        const rp = Object.entries(n.picks.recruit).find(([id, t]) => id !== me.id && t)?.[1] ?? n.murderTargets.find((x) => x !== target);
        if (rp && n.picks.recruit[me.id] !== rp) await c.req(`/api/games/${code}/action`, { type: 'SubmitNightPick', kind: 'recruit', targetId: rp });
      }
    }
    if (step.kind === 'ENDGAME_DECISION' && step.phase === 'voting' && me.publicStatus === 'alive' && !step.myChoice)
      await c.req(`/api/games/${code}/action`, { type: 'CastEndgameVote', choice: Math.random() < 0.8 ? 'END' : 'CONTINUE' });
    if (step.kind === 'MINIGAME' && step.status === 'active' && step.view && Math.random() < 0.5) {
      const act = (action: unknown) => c.req(`/api/games/${code}/action`, { type: 'MiniGameAction', action });
      const v = step.view as Record<string, any>;
      if (step.module === 'vault' && v.attemptsLeft && !v.solved) await act({ type: 'guess', code: String(Math.floor(Math.random() * 10000)).padStart(4, '0') });
      if ((step.module === 'quiz_relay' || step.module === 'atlas_relay' || step.module === 'history_relay') && v.current && v.current.myAnswer === null) await act({ type: 'answer', option: Math.floor(Math.random() * 4) });
      if (step.module === 'rare_finds' && v.current && !v.current.myAnswer) await act({ type: 'answer', text: pick(['France', 'Spain', 'Mars', 'Red', 'Paris']) });
      if (step.module === 'timeline' && v.current && !v.current.myOrder) await act({ type: 'order', order: [...v.current.events.map((e: { id: string }) => e.id)].sort(() => Math.random() - 0.5) });
      if (step.module === 'year_guess' && v.current && v.current.myGuess === null) await act({ type: 'guess', year: 1800 + Math.floor(Math.random() * 220) });
    }
    if (Math.random() < 0.1) await c.req(`/api/games/${code}/chat/public`, { body: `hello from ${me.name}` });
  }

  // Host paces the table
  const fresh = (await host.req(`/api/games/${code}/state`)).data as ViewerState;
  const label = fresh.host?.advanceLabel;
  const st2 = fresh.step;
  const everyoneDone =
    !st2 ||
    ('acked' in st2 && st2.ackCount >= st2.total) ||
    st2.kind === 'NIGHT' ||
    st2.kind === 'MORNING' ||
    (st2.kind === 'MINIGAME' && (st2.status === 'done' || rounds % 4 === 0)) ||
    st2.kind === 'ROUNDTABLE' ||
    st2.kind === 'ENDGAME_DECISION';
  if (label && everyoneDone) await host.req(`/api/games/${code}/host`, { type: 'HostAdvance', stepIndex: fresh.game.stepIndex });
  await new Promise((r) => setTimeout(r, 400));
}

st = (await host.req(`/api/games/${code}/state`)).data as ViewerState;
if (st.game.status !== 'finished') fail(`not finished after ${rounds} rounds (step ${st.game.stepIndex}/${st.game.steps.length} ${st.step?.kind} ${st.step && 'phase' in st.step ? st.step.phase : ''}, ${st.game.aliveCount} alive)`);
const replay = await host.req(`/api/games/${code}/replay`);
if (replay.status !== 200) fail('replay unavailable');
{
  const types = (replay.data.events as Array<{ type: string; payload?: Record<string, unknown> }>).map((e) => e.type);
  const count = (t: string) => types.filter((x) => x === t).length;
  console.log(`briefings ended: ${count('BRIEFING_ENDED')}; shortlist started/set: ${count('SHORTLIST_STARTED')}/${count('SHORTLIST_SET')}; shields: ${count('SHIELD_AWARDED')}; ultimatums: ${count('ULTIMATUM_SENT')}; endgame choices revealed: ${count('ENDGAME_CHOICE_REVEALED')}; secret banishments: ${(replay.data.events as Array<{ type: string; payload?: Record<string, unknown> }>).filter((e) => e.type === 'PLAYER_BANISHED' && e.payload?.secret).length}`);
}
for (const bad of ['VOTE_CAST', 'MURDER_RESOLVED', 'ENDGAME_VOTE_CAST', 'RECRUIT_RESPONDED']) if (sseTypes.has(bad)) fail(`SSE delivered ${bad} to a player`);
const missionCounts = await Promise.all(players.map(async (c) => ((await c.req(`/api/games/${code}/state`)).data as ViewerState).secretMissions?.length ?? 0));
if (missionCounts.some((n) => n < 1 || n > 2)) fail(`secret missions per player out of range: ${missionCounts.join(',')}`);
console.log(
  `secret missions per player: ${missionCounts.join(',')}`,
);
console.log(
  `OK: ${st.outcome!.winner} win (${st.outcome!.reason}) after ${rounds} rounds; commitment verified: ${st.outcome!.commitment?.verified}; SSE events seen by one player: ${sseEvents}; replay events: ${replay.data.events.length}`,
);
const sorted = [...timings].sort((x, y) => x - y);
const pct = (q: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!);
console.log(`${N} players, ${streams.open + 1} live streams (${streams.events} events to the others); ${sorted.length} requests: p50 ${pct(0.5)} ms, p95 ${pct(0.95)} ms, max ${pct(1)} ms`);
if (pct(0.95) > 1500) fail('requests too slow (p95 over 1.5 s)');
process.exit(0);
