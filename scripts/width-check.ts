/**
 * Side-scrolling check: walks a game through every kind of screen on narrow
 * phones and fails if anything is wider than the screen.
 * Needs DEV_TOOLS=1 on the server (bots).
 * Usage: tsx scripts/width-check.ts <baseUrl> <platformKey> [outDir]
 */
import { type Page, chromium } from '@playwright/test';

const [base = 'http://localhost:3000', key = '', out = ''] = process.argv.slice(2);
const WIDTHS = [320, 360];
const problems: string[] = [];

/** Elements whose right edge passes the viewport, plus whether the page itself scrolls sideways. */
async function measure(page: Page, label: string) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const scroll = document.documentElement.scrollWidth;
    const offenders: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) continue;
      if (b.right > vw + 1 || b.left < -1) {
        // Skip children of an element already reported, and things inside a deliberate horizontal scroller.
        let p = el.parentElement;
        let inScroller = false;
        while (p && p !== document.body && p !== document.documentElement) {
          const ox = getComputedStyle(p).overflowX;
          if (ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') inScroller = true;
          p = p.parentElement;
        }
        if (inScroller) continue;
        const cls = typeof el.className === 'string' ? el.className.slice(0, 80) : '';
        offenders.push(`${el.tagName.toLowerCase()}.${cls} [${Math.round(b.left)}–${Math.round(b.right)}] "${(el.textContent ?? '').trim().slice(0, 40)}"`);
      }
    }
    return { vw, scroll, offenders: offenders.slice(0, 6) };
  });
  if (r.scroll > r.vw + 1 || r.offenders.length) problems.push(`${label}: page ${r.scroll}px in ${r.vw}px\n    ${r.offenders.join('\n    ')}`);
}

const browser = await chromium.launch();
for (const width of WIDTHS) {
  const ctx = await browser.newContext({ viewport: { width, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const headers = { 'x-platform-key': key, origin: base };
  const shot = async (name: string) => {
    await page.getByLabel('Dismiss').click({ timeout: 1200 }).catch(() => {});
    await page.waitForTimeout(300);
    await measure(page, `${width}px ${name}`);
    if (out) await page.screenshot({ path: `${out}/w${width}-${name}.png`, fullPage: true });
  };
  for (const path of ['/', '/admin']) {
    await page.goto(`${base}${path}`);
    await page.waitForTimeout(800);
    await shot(path === '/' ? 'home' : 'admin');
  }
  const created = await page.request.post(`${base}/api/games`, {
    headers,
    data: {
      config: { name: 'A rather long game name for narrow phones', days: 1, miniGames: { pool: ['vault', 'quiz_relay', 'timeline', 'year_guess', 'rare_finds'], shuffle: false } },
      host: { name: 'Bartholomew Feathers', pin: '1234', avatar: { emoji: '🦊', color: '#1d4ed8' } },
    },
  });
  if (!created.ok()) throw new Error(`create: ${await created.text()}`);
  const { code } = (await created.json()) as { code: string };
  await page.request.post(`${base}/api/dev`, { headers, data: { op: 'fill', code, count: 11 } });
  // Long unbroken text is the classic cause of sideways scrolling: a pasted link in chat.
  await page.request.post(`${base}/api/games/${code}/chat/public`, {
    headers,
    data: { body: 'https://www.example.com/a-very-long-link-that-someone-pasted-into-the-chat/with/no/spaces/at/all?x=1' },
  });
  await page.request.post(`${base}/api/games/${code}/chat/public`, { headers, data: { body: 'Supercalifragilisticexpialidociousandthensomemoretext' } });
  await page.goto(`${base}/g/${code}`);
  await page.waitForTimeout(1200);
  await shot('lobby');
  await page.getByRole('button', { name: /Chat/ }).last().click({ timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(600);
  await shot('lobby-chat');
  await page.getByRole('button', { name: /Game|Lobby/ }).last().click({ timeout: 2000 }).catch(() => {});
  await page.request.post(`${base}/api/games/${code}/host`, { headers, data: { type: 'StartGame' } });

  const seen = new Set<string>();
  for (let i = 0; i < 60; i++) {
    const s = await (await page.request.get(`${base}/api/games/${code}/state`)).json();
    if (s.game.status === 'finished') break;
    const tag = `${s.step?.kind}-${s.step?.phase ?? ''}-${s.step?.module ?? ''}`;
    if (!seen.has(tag)) {
      seen.add(tag);
      await page.goto(`${base}/g/${code}`);
      await page.waitForTimeout(1000);
      await shot(tag.replace(/-+$/, ''));
      for (const tab of ['Chat', 'Players', 'Rules', 'Diary']) {
        if (seen.has(`tab-${tab}`) && tab !== 'Diary') continue;
        seen.add(`tab-${tab}`);
        await page.getByRole('button', { name: new RegExp(tab) }).last().click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(500);
        await shot(`tab-${tab}-${tag}`);
      }
      await page.getByRole('button', { name: /Game/ }).last().click({ timeout: 2000 }).catch(() => {});
      if (!seen.has('host')) {
        seen.add('host');
        await page.getByRole('button', { name: 'Host controls' }).click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(500);
        await shot('host-panel');
        await page.keyboard.press('Escape');
      }
    }
    await page.request.post(`${base}/api/games/${code}/host`, { headers, data: { type: 'HostAdvance', stepIndex: s.game.stepIndex } });
    await page.waitForTimeout(500);
  }
  await page.goto(`${base}/g/${code}`);
  await page.waitForTimeout(1200);
  await shot('finale');
  await page.goto(`${base}/g/${code}/replay`);
  await page.waitForTimeout(1200);
  await shot('replay');
  await ctx.close();
}
await browser.close();
if (problems.length) {
  console.error(`${problems.length} screens wider than the phone:\n${problems.join('\n')}`);
  process.exit(1);
}
console.log('width check OK: nothing wider than 320px or 360px screens');
