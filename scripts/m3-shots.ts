/**
 * M3 screenshots: in-person challenge (host view and table), host buzz cards,
 * plan editor, secret mission card, Diary and cover mode. Fails on any
 * console or page error. Needs DEV_TOOLS=1 on the server (bots).
 * Usage: tsx scripts/m3-shots.ts <baseUrl> <platformKey> <outDir>
 */
import { type Page, chromium, devices } from '@playwright/test';

const [base = 'http://localhost:3000', key = '', out = './shots'] = process.argv.slice(2);
const errors: string[] = [];
const browser = await chromium.launch();
const watch = (page: Page, label: string) => {
  page.on('console', (m) => m.type() === 'error' && errors.push(`${label} console: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`));
};
const headers = { 'x-platform-key': key, origin: base };

const ctx = await browser.newContext({ ...devices['iPhone 13'] });
const page = await ctx.newPage();
watch(page, 'host');
const created = await page.request.post(`${base}/api/games`, {
  headers,
  data: { config: { name: 'Castle night', days: 1, miniGames: { pool: ['challenge'], shuffle: false } }, host: { name: 'Oliver', pin: '1234', avatar: { emoji: '🦊', color: '#1d4ed8' } } },
});
if (!created.ok()) throw new Error(`create: ${await created.text()}`);
const { code } = (await created.json()) as { code: string };
const host = (data: unknown) => page.request.post(`${base}/api/games/${code}/host`, { headers, data });
const state = async () => (await page.request.get(`${base}/api/games/${code}/state`)).json();
await page.request.post(`${base}/api/dev`, { headers, data: { op: 'fill', code, count: 9 } });
await host({ type: 'StartGame' });
for (let i = 0; i < 10; i++) {
  const s = await state();
  if (s.step?.kind === 'MINIGAME') break;
  await host({ type: 'HostAdvance', stepIndex: s.game.stepIndex });
}
// Past the mission's launch page.
{
  const s = await state();
  if (s.step?.phase === 'briefing') await host({ type: 'HostAdvance', stepIndex: s.game.stepIndex });
}

// Challenge: host view, start timer, table screen.
await page.goto(`${base}/g/${code}`);
await page.waitForTimeout(1500);
if (await page.getByRole('button', { name: 'Dismiss' }).count()) await page.getByRole('button', { name: 'Dismiss' }).click();
await page.screenshot({ path: `${out}/m3-challenge-host.png` });
// Secret mission handed out with the first mission.
const card = page.getByRole('button', { name: /Show your secret mission/ }).first();
if (!(await card.count())) errors.push('no secret mission card at the first mission');
else {
  // Tap to show, tap again to hide.
  await card.click();
  await page.waitForTimeout(400);
  if (!(await page.getByText('Tap to hide').count())) errors.push('secret mission did not show on tap');
  await page.screenshot({ path: `${out}/m3-secret-card-shown.png` });
  await page.getByRole('button', { name: /Hide your secret mission/ }).first().click();
  await page.waitForTimeout(300);
  if (await page.getByText('Tap to hide').count()) errors.push('secret mission did not hide on the second tap');
}
await page.getByRole('button', { name: /countdown/ }).click();
await page.waitForTimeout(600);
await page.getByRole('button', { name: 'Dismiss' }).click();
await page.getByRole('button', { name: 'Won' }).first().click();
await page.waitForTimeout(800);
await page.screenshot({ path: `${out}/m3-challenge-running.png` });
const link = await page.request.post(`${base}/api/games/${code}/table-token`, { headers, data: {} });
const { path } = (await link.json()) as { path: string };
const tv = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
watch(tv, 'table');
await tv.goto(`${base}${path}`);
await tv.waitForTimeout(16_000); // let the "Go!" buzz card clear
await tv.screenshot({ path: `${out}/m3-table-challenge.png` });

// Host panel: buzz cards and plan editor.
await page.getByRole('button', { name: 'Host controls' }).click();
await page.waitForTimeout(500);
await page.getByText('every phone buzzes').scrollIntoViewIfNeeded();
await page.screenshot({ path: `${out}/m3-host-room.png` });
await page.getByRole('button', { name: 'Stand next to someone you trust.' }).click();
await page.waitForTimeout(800);
await tv.waitForTimeout(500);
await tv.screenshot({ path: `${out}/m3-table-buzz.png` });
await page.getByRole('button', { name: 'Dismiss' }).click();
await page.getByRole('button', { name: 'Edit plan' }).click();
await page.waitForTimeout(500);
await page.getByRole('button', { name: '+ Mission' }).click();
await page.screenshot({ path: `${out}/m3-plan-editor.png` });
await page.getByRole('button', { name: 'Save plan' }).click();
await page.waitForTimeout(800);
const after = await state();
if (!after.game.steps.some((x: { idx: number; kind: string }) => x.idx > after.game.stepIndex && x.kind === 'MINIGAME')) errors.push('plan edit did not add a mission');
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
// Judge the other teams: the mission ends, the winners get a shield.
for (const i of [1, 2]) {
  const lost = page.getByRole('button', { name: 'Lost' }).nth(i);
  if (await lost.count()) await lost.click();
  await page.waitForTimeout(300);
}
await page.waitForTimeout(800);
await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await page.screenshot({ path: `${out}/m3-mission-result.png` });
await tv.screenshot({ path: `${out}/m3-table-result.png` });

// Finish the challenge and go to night: secret mission card.
for (let i = 0; i < 90; i++) {
  const s = await state();
  if (s.step?.kind === 'NIGHT') break;
  if (s.step?.phase !== 'revealing') await host({ type: 'HostAdvance', stepIndex: s.game.stepIndex });
  await page.waitForTimeout(1000);
}
await page.waitForTimeout(1500);
if (await page.getByRole('button', { name: 'Dismiss' }).count()) await page.getByRole('button', { name: 'Dismiss' }).click();
await page.screenshot({ path: `${out}/m3-night.png` });
await page.getByRole('button', { name: 'Diary', exact: true }).click();
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/m3-diary.png` });

// Cover mode: triple-tap the game name, then triple-tap "Notes" to return.
const title = page.getByRole('button', { name: 'Castle night' });
for (let i = 0; i < 3; i++) await title.click();
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/m3-cover.png` });
const notes = page.locator('div.fixed.inset-0 button', { hasText: 'Notes' }).first();
for (let i = 0; i < 3; i++) await notes.click();
await page.waitForTimeout(400);
if (await page.locator('textarea[aria-label="Notes"]').count()) errors.push('cover mode did not close');

await browser.close();
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log('m3 shots OK, no console errors');
