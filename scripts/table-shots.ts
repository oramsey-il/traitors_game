/**
 * Plays a player-paced evening with bots and screenshots the table screen at every new scene
 * (TV size), plus a phone at the key moments. Fails on any console or page error.
 * Needs DEV_TOOLS=1 on the server (bots, time warp).
 * Usage: tsx scripts/table-shots.ts <baseUrl> <platformKey> <outDir> [width=1920] [height=1080]
 */
import { type Page, chromium, devices } from '@playwright/test';

const [base = 'http://localhost:3000', key = '', out = './shots', w = '1920', h = '1080'] = process.argv.slice(2);
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const watch = (page: Page, label: string) => {
  page.on('console', (m) => m.type() === 'error' && errors.push(`${label} console: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`));
};

const phoneCtx = await browser.newContext({ ...devices['iPhone 13'] });
const phone = await phoneCtx.newPage();
watch(phone, 'phone');
const headers = { 'x-platform-key': key, origin: base };
const created = await phone.request.post(`${base}/api/games`, {
  headers,
  data: {
    config: { name: 'The Castle', days: 1, schedule: { mode: 'player_paced' }, singleDay: { rounds: 2, openingMiniGames: 1, captains: true, dinnerNight: 2, returns: true }, traitors: { count: 2 }, miniGames: { pool: ['quiz_relay', 'challenge', 'timeline'], shuffle: false } },
    host: { name: 'Oliver', pin: '1234', avatar: { emoji: '🦊', color: '#1d4ed8' } },
  },
});
if (!created.ok()) throw new Error(`create: ${await created.text()}`);
const { code } = (await created.json()) as { code: string };

// The table screen: the host reads the table PIN, the TV opens the short link and types it once.
const pinRes = await phone.request.get(`${base}/api/games/${code}/table-pin`, { headers });
if (!pinRes.ok()) throw new Error(`table pin: ${await pinRes.text()}`);
const { path, pin } = (await pinRes.json()) as { path: string; pin: string };
const tv = await (await browser.newContext({ viewport: { width: Number(w), height: Number(h) } })).newPage();
watch(tv, 'table');
await tv.goto(`${base}${path}`);
await tv.locator('input[aria-label="Table PIN"]').fill(pin);
await tv.locator('input[aria-label="Table PIN"]').waitFor({ state: 'detached' });
await phone.goto(`${base}/g/${code}`);
await phone.request.post(`${base}/api/dev`, { headers, data: { op: 'fill', code, count: 6 } });
await tv.getByRole('button', { name: /Sound off/ }).click(); // play the whole game with the score and effects on
await tv.waitForTimeout(2500);
await tv.screenshot({ path: `${out}/tv-00-lobby.png` });
await phone.request.post(`${base}/api/games/${code}/host`, { headers, data: { type: 'StartGame' } });

type S = {
  game: { status: string; stepIndex: number; paced: boolean };
  me: { id: string; publicStatus: string; role: string | null; pendingOffer: { id: string } | null };
  step: Record<string, unknown> & { kind: string; phase?: string; status?: string; announced?: boolean; ended?: boolean; acked?: boolean; briefing?: { iAmReady: boolean } | null };
  gate: { iAmReady: boolean; requiredIds: string[] } | null;
  players: Array<{ id: string; publicStatus: string }>;
  outcome: unknown;
};
const state = async () => (await (await phone.request.get(`${base}/api/games/${code}/state`)).json()) as S;
const act = (data: Record<string, unknown>) => phone.request.post(`${base}/api/games/${code}/action`, { headers, data });
const host = (data: Record<string, unknown>) => phone.request.post(`${base}/api/games/${code}/host`, { headers, data });
const warp = (minutes: number) => phone.request.post(`${base}/api/dev`, { headers, data: { op: 'warp', minutes } });

const keyOf = (s: S) => {
  if (s.outcome) return 'finale';
  const st = s.step;
  const rounds = st.rounds as Array<{ round: number; revealed: unknown[] }> | undefined;
  const extra =
    st.kind === 'ROUNDTABLE'
      ? `${st.phase}${st.phase === 'revealing' ? `-${Math.min(3, rounds?.at(-1)?.revealed.length ?? 0)}` : ''}-${rounds?.at(-1)?.round}`
      : st.kind === 'MINIGAME'
        ? `${st.phase}-${st.status}`
        : st.kind === 'MORNING'
          ? `${st.announced}`
          : st.kind === 'NIGHT'
            ? `${st.ended}`
            : st.kind === 'ENDGAME_DECISION'
              ? `${st.phase}-${(st.revealed as unknown[] | undefined)?.length ?? 0}-${(st.result as { decision?: string } | null)?.decision ?? ''}`
              : '';
  return `${s.game.stepIndex}-${st.kind}-${extra}`;
};

const seen = new Set<string>();
const crowded: string[] = [];
let n = 1;
const phoneShots = new Set(['MINIGAME-trial', 'MINIGAME-captain', 'ENDGAME_DECISION-revealing', 'ROUNDTABLE-debate', 'ROUNDTABLE-voting', 'ROUNDTABLE-farewell', 'MORNING-false', 'NIGHT-true']);
const started = Date.now();
let lastKey = '';
let sameSince = Date.now();
while (Date.now() - started < 14 * 60_000) {
  const s = await state();
  const k = keyOf(s);
  if (k !== lastKey) {
    lastKey = k;
    sameSince = Date.now();
  }
  if (s.shortlist?.status === 'set' && !seen.has('shortlist')) {
    // The announcement covers the table for 16 seconds once the names are set.
    seen.add('shortlist');
    await tv.waitForTimeout(5500);
    await tv.screenshot({ path: `${out}/tv-shortlist.png` });
  }
  const back = (s.game as { returned?: { stepIndex: number } | null }).returned;
  if (back && back.stepIndex === s.game.stepIndex && !seen.has('knock')) {
    // The knock: the announcement with the returners' faces plays from about 6.5 s into the dinner night.
    seen.add('knock');
    await tv.waitForTimeout(Math.max(0, sameSince + 15_000 - Date.now()));
    await tv.screenshot({ path: `${out}/tv-knock.png` });
    await phone.reload();
    await phone.waitForTimeout(1500);
    await phone.screenshot({ path: `${out}/phone-knock.png`, fullPage: true });
  }
  if (!seen.has(k)) {
    seen.add(k);
    // Let the scene's entrance and narration play before the picture.
    await tv.waitForTimeout(k.includes('revealing') ? 900 : k.includes('MORNING-false') ? 7000 : 4500);
    const label = k.replace(/[^a-z0-9-]/gi, '_');
    await tv.screenshot({ path: `${out}/tv-${String(n).padStart(2, '0')}-${label}.png` });
    // 16:9 spacing: the stage shrinks a scene that would not fit; flag any that needed much shrinking.
    const fit = Number((await tv.locator('[data-fit]').first().getAttribute('data-fit').catch(() => '1')) ?? '1');
    if (fit < 0.9) crowded.push(`${label} (${fit})`);
    const short = `${s.step.kind}-${s.step.phase ?? s.step.announced ?? s.step.ended ?? ''}`;
    if (phoneShots.has(short)) {
      await phone.reload();
      await phone.waitForTimeout(1500);
      await phone.getByLabel('Dismiss').click({ timeout: 1500 }).catch(() => {});
      await phone.screenshot({ path: `${out}/phone-${String(n).padStart(2, '0')}-${label}.png`, fullPage: true });
      phoneShots.delete(short);
    }
    n++;
  }
  if (s.outcome) break;
  if (s.game.status !== 'running') {
    await tv.waitForTimeout(500);
    continue;
  }
  const st = s.step;
  const idx = s.game.stepIndex;
  const alive = s.me.publicStatus === 'alive';
  // The host plays as a person: ready, seated, ready to vote, votes, reveals, moves on.
  if (s.me.pendingOffer) await act({ type: 'RespondRecruitOffer', offerId: s.me.pendingOffer.id, accept: true });
  else if (s.gate && !s.gate.iAmReady && s.gate.requiredIds.includes(s.me.id)) await act({ type: 'Ack', stepIndex: idx, stage: 'next' });
  else if (['INTRO', 'RULES', 'ROLE_REVEAL'].includes(st.kind) && !st.acked) await act({ type: 'Ack', stepIndex: idx });
  else if (st.briefing && !st.briefing.iAmReady && alive) await act({ type: 'Ack', stepIndex: idx });
  else if (st.kind === 'ROUNDTABLE' && st.phase === 'debate' && alive) await act({ type: 'Ack', stepIndex: idx, stage: 'discuss' });
  else if (st.kind === 'ROUNDTABLE' && st.phase === 'voting' && alive && !st.myVote) {
    const round = st.rounds as Array<{ round: number; allowedTargets: string[] | null }>;
    const r = round.at(-1)!;
    const target = (r.allowedTargets ?? s.players.filter((p) => p.publicStatus === 'alive').map((p) => p.id)).find((id) => id !== s.me.id);
    if (target) await act({ type: 'CastVote', round: r.round, targetId: target });
  } else if (st.kind === 'ROUNDTABLE' && st.phase === 'farewell' && (st.outcome as { banishedId: string }).banishedId === s.me.id) await act({ type: 'RevealMyRole', stepIndex: idx });
  // The trial: the host names themselves captain, then picks a team (once each scene has been captured).
  else if (st.kind === 'MINIGAME' && st.phase === 'trial' && Date.now() - sameSince > 5000) await host({ type: 'ChooseCaptain', stepIndex: idx, playerId: s.me.id });
  else if (st.kind === 'MINIGAME' && st.phase === 'captain' && st.captain?.id === s.me.id && Date.now() - sameSince > 5000) {
    const need = (st.captain.teamSize ?? 1) - 1;
    const others = (st.candidates as string[]).filter((id) => id !== s.me.id).slice(0, need);
    await act({ type: 'PickCaptainTeam', stepIndex: idx, memberIds: others });
  } else if (st.kind === 'NIGHT' && st.dinner && !st.ended && Date.now() - sameSince > (seen.has('knock') ? 34_000 : 7000)) await host({ type: 'HostAdvance', stepIndex: idx });
  else if (st.kind === 'ENDGAME_DECISION' && st.phase === 'revealing' && st.revealTurn?.playerId === s.me.id && Date.now() - sameSince > 3000)
    await act({ type: 'RevealEndgameChoice', stepIndex: idx }); // the host's turn to light their flame
  else if (st.kind === 'ENDGAME_DECISION' && st.phase === 'intro' && alive && st.intro && !st.intro.iAmReady) await act({ type: 'Ack', stepIndex: idx, stage: 'discuss' });
  else if (st.kind === 'ENDGAME_DECISION' && st.phase === 'voting' && alive && !st.myChoice) await act({ type: 'CastEndgameVote', choice: st.continued ? 'END' : 'CONTINUE' }); // banish again once, to show a secret banishment
  // The in-room challenge (mission 2): the host starts the clock and marks the first team as winners, so the shortlist gets chosen.
  if (st.kind === 'MINIGAME' && st.phase === 'live' && st.module === 'challenge' && st.status === 'active' && Date.now() - sameSince > 5000) {
    const v = st.view as { timerEndsAt: string | null; results: Array<{ teamId: string; won: boolean | null }> };
    const open = v.results.find((r) => r.won === null);
    if (!v.timerEndsAt) await act({ type: 'MiniGameAction', action: { type: 'start_timer' } });
    else if (open) await act({ type: 'MiniGameAction', action: { type: 'result', teamId: open.teamId, won: open === v.results[0] } });
  }
  // Missions and nights run on a clock: jump ahead once the scene is captured. Anything stuck: the host moves it on.
  if (st.kind === 'MINIGAME' && st.phase === 'live' && st.status === 'active' && Date.now() - sameSince > 6000) await warp(16);
  if (st.kind === 'NIGHT' && !st.ended && Date.now() - sameSince > 6000) await warp(8);
  if (Date.now() - sameSince > 40_000) {
    await host({ type: 'HostAdvance', stepIndex: idx });
    sameSince = Date.now();
  }
  await tv.waitForTimeout(500);
}
// The finale: the secret roles are turned over one by one, then the result.
if ((await state()).outcome) {
  for (const [i, wait] of [2_000, 9_000, 12_000, 30_000].entries()) {
    await tv.waitForTimeout(wait);
    await tv.screenshot({ path: `${out}/tv-finale-${i}.png` });
    const fit = Number((await tv.locator('[data-fit]').first().getAttribute('data-fit').catch(() => '1')) ?? '1');
    if (fit < 0.9) crowded.push(`finale-${i} (${fit})`);
    if (i === 0 || i === 3) await phone.screenshot({ path: `${out}/phone-finale-${i}.png`, fullPage: true });
  }
}
console.log(`scenes: ${seen.size}, game ${code}`);
console.log(crowded.length ? `crowded scenes (shrunk to fit): ${crowded.join(', ')}` : 'every scene fits 16:9 without shrinking');
if (!(await state()).outcome) console.log('note: the game had not finished when the time limit ran out');
await browser.close();
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log('table shots OK, no console errors');
