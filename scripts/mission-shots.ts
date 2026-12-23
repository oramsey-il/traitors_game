/**
 * Screenshots of each mission on a phone, plus the table screen on a laptop.
 * Fails on any console or page error. Needs DEV_TOOLS=1 on the server (bots).
 * Usage: tsx scripts/mission-shots.ts <baseUrl> <platformKey> <outDir>
 */
import { type Page, chromium, devices } from '@playwright/test';

const [base = 'http://localhost:3000', key = '', out = './shots'] = process.argv.slice(2);
const MODULES = ['quiz_relay', 'atlas_relay', 'rare_finds', 'coin_pool'];
const errors: string[] = [];
const browser = await chromium.launch();
const watch = (page: Page, label: string) => {
  page.on('console', (m) => m.type() === 'error' && errors.push(`${label} console: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`));
};

for (const mod of MODULES) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await ctx.newPage();
  watch(page, mod);
  const headers = { 'x-platform-key': key, origin: base };
  const created = await page.request.post(`${base}/api/games`, {
    headers,
    data: { config: { name: `Shots ${mod}`, days: 1, miniGames: { pool: [mod], shuffle: false } }, host: { name: 'Oliver', pin: '1234', avatar: { emoji: '🦊', color: '#1d4ed8' } } },
  });
  if (!created.ok()) throw new Error(`create: ${await created.text()}`);
  const { code } = (await created.json()) as { code: string };
  await page.request.post(`${base}/api/dev`, { headers, data: { op: 'fill', code, count: 8 } });
  await page.request.post(`${base}/api/games/${code}/host`, { headers, data: { type: 'StartGame' } });
  for (let i = 0; i < 10; i++) {
    const s = await (await page.request.get(`${base}/api/games/${code}/state`)).json();
    if (s.step?.kind === 'MINIGAME') break;
    await page.request.post(`${base}/api/games/${code}/host`, { headers, data: { type: 'HostAdvance', stepIndex: s.game.stepIndex } });
  }
  await page.goto(`${base}/g/${code}`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/${mod}-1.png` });

  // Play one move through the real UI.
  if (mod === 'quiz_relay' || mod === 'atlas_relay') await page.locator('button:has(span.font-mono)').first().click();
  if (mod === 'rare_finds') {
    await page.getByLabel('Your answer').fill('France');
    await page.getByRole('button', { name: /Send|Change/ }).click();
  }
  if (mod === 'coin_pool') await page.getByRole('button', { name: /Put \d+ in the pool/ }).click();
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${out}/${mod}-2.png` });

  if (mod === 'quiz_relay') {
    // Table screen for this game, at laptop size.
    const link = await page.request.post(`${base}/api/games/${code}/table-token`, { headers, data: {} });
    const { path } = (await link.json()) as { path: string };
    const tv = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    watch(tv, 'table');
    await tv.goto(`${base}${path}`);
    await tv.waitForTimeout(2000);
    await tv.screenshot({ path: `${out}/table-mission.png` });
    // Chat with a reply and a reaction.
    await page.getByRole('button', { name: /Chat/ }).click();
    await page.getByLabel('Message').fill('Who picked D? @Ada');
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${out}/chat-mention.png` });
    await page.getByRole('button', { name: 'Send' }).click();
    await page.waitForTimeout(800);
    await page.locator('li button.rounded-2xl').last().click();
    await page.getByRole('button', { name: 'React 🤔' }).click();
    await page.waitForTimeout(800);
    await page.locator('li button.rounded-2xl').last().click();
    await page.getByRole('button', { name: 'Reply' }).click();
    await page.getByLabel('Message').fill('Me. Sorry.');
    await page.getByRole('button', { name: 'Send' }).click();
    await page.waitForTimeout(1000);
    await page.screenshot({ path: `${out}/chat-reply.png` });
    await page.getByRole('button', { name: /Rules/ }).click();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/settings.png` });
    await page.getByRole('button', { name: 'Host controls' }).click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/host-speed.png` });
  }
  await ctx.close();
}

await browser.close();
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log('mission shots OK, no console errors');
