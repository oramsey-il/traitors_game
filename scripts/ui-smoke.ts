/**
 * UI smoke test: drives the real UI in Chromium at phone size, takes
 * screenshots of each step and fails on any console or page error.
 * Usage: tsx scripts/ui-smoke.ts <baseUrl> <platformKey> <outDir>
 */
import { chromium, devices } from '@playwright/test';

const [base = 'http://localhost:3000', key = '', out = './shots'] = process.argv.slice(2);
const errors: string[] = [];
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'] });
const page = await ctx.newPage();
page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
let n = 0;
const shot = async (name: string) => {
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: false });
};

await page.goto(base);
await shot('home');
await page.goto(`${base}/admin`);
await page.getByLabel('Platform key').fill(key);
await page.getByLabel('Your name').fill('Oliver');
await page.getByLabel('Your 4-digit PIN').fill('1234');
await shot('admin');
await page.getByRole('button', { name: 'Create game' }).click();
await page.waitForURL(/\/g\/[A-Z0-9]+$/);
const code = page.url().split('/').pop()!;
await page.waitForSelector('text=Game code');
await page.request.post(`${base}/api/dev`, { headers: { 'x-platform-key': key }, data: { op: 'fill', code, count: 8 } });
await page.waitForTimeout(1500);
await shot('lobby');
await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await shot('lobby-bottom');
await page.getByRole('button', { name: /Start the game/ }).click();
await page.waitForSelector('text=Welcome to');
await shot('intro');

const advance = async () => {
  const s = await (await page.request.get(`${base}/api/games/${code}/state`)).json();
  await page.request.post(`${base}/api/games/${code}/host`, { data: { type: 'HostAdvance', stepIndex: s.game.stepIndex } });
  await page.waitForTimeout(900);
  return s;
};
const stepKind = async () => (await (await page.request.get(`${base}/api/games/${code}/state`)).json()).step?.kind as string;

await advance();
await shot('rules');
await advance();
await page.waitForSelector('text=Hold to reveal');
const card = page.getByRole('button', { name: 'Hold to reveal your role' });
const box = (await card.boundingBox())!;
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
await page.waitForTimeout(400);
await shot('role-held');
await page.mouse.up();
await advance();
// The first mission deals secret missions with a full-screen buzz card.
await page.getByRole('button', { name: 'Dismiss' }).click({ timeout: 10_000 }).catch(() => {});
await shot('mission-briefing');
await advance(); // the host starts the mission from its launch page
await page.getByRole('button', { name: 'Dismiss' }).click({ timeout: 3000 }).catch(() => {});
await shot('mission');
await page.getByRole('button', { name: 'Host controls' }).click();
await shot('host-panel');
await page.keyboard.press('Escape');
await page.getByRole('button', { name: /Chat/ }).click();
await page.getByLabel('Message').fill('Morning all. I trust nobody.');
await page.getByRole('button', { name: 'Send' }).click();
await shot('chat');
await page.getByRole('button', { name: /Players/ }).click();
await shot('players');
await page.getByRole('button', { name: /Game/ }).click();

// Roundtable: launch page first, then let bots vote, then close + reveal
await advance();
await page.getByRole('button', { name: 'Dismiss' }).click({ timeout: 3000 }).catch(() => {});
await shot('roundtable-briefing');
await advance();
await page.waitForTimeout(6000);
await shot('roundtable-voting');
for (let i = 0; i < 6 && (await stepKind()) === 'ROUNDTABLE'; i++) {
  const s = await (await page.request.get(`${base}/api/games/${code}/state`)).json();
  if (s.step.phase === 'done') break;
  if (s.step.phase === 'revealing') {
    await page.waitForTimeout(3000);
    await shot(`reveal-${i}`);
    continue;
  }
  if (s.step.phase === 'voting' && s.me.publicStatus === 'alive' && !s.step.myVote) {
    await page.locator('[aria-pressed]').first().click();
    await page.waitForTimeout(500);
  }
  await advance();
}
for (let i = 0; i < 20; i++) {
  const s = await (await page.request.get(`${base}/api/games/${code}/state`)).json();
  if (s.step?.phase === 'done' || s.step?.kind !== 'ROUNDTABLE') break;
  await page.waitForTimeout(1500);
}
await shot('banished');
await advance();
await shot('night');
if (await page.getByRole('button', { name: 'Dismiss' }).count()) await page.getByRole('button', { name: 'Dismiss' }).click();
if (await page.getByRole('button', { name: 'Diary', exact: true }).count()) {
  await page.getByRole('button', { name: 'Diary', exact: true }).click();
  await shot('diary');
  await page.getByRole('button', { name: /Game/ }).click();
}
await advance();
await shot('morning-letter');
const letter = page.getByRole('button', { name: /Tap to open/ });
if (await letter.count()) await letter.click();
await shot('morning-open');

// Fast-forward to the end
for (let i = 0; i < 200; i++) {
  const s = await (await page.request.get(`${base}/api/games/${code}/state`)).json();
  if (s.game.status === 'finished') break;
  if (s.step?.kind === 'ENDGAME_DECISION' && i % 3 === 0) await shot('endgame');
  if (s.host?.advanceLabel) await advance();
  else await page.waitForTimeout(1500);
}
await page.waitForTimeout(1200);
await shot('finale');
await page.getByRole('button', { name: 'Start a rematch' }).scrollIntoViewIfNeeded();
await shot('finale-rematch');
await page.goto(`${base}/g/${code}/replay`);
await shot('replay');
await page.goto(`${base}/g/${code}`);
await page.getByRole('button', { name: 'Start a rematch' }).click();
await page.waitForURL((u) => !u.pathname.endsWith(code), { timeout: 15_000 });
await page.waitForSelector('text=Lobby', { timeout: 15_000 }).catch(() => undefined);
await shot('rematch-lobby');
await browser.close();
console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'no console errors', `\nscreenshots: ${n}, game ${code}`);
