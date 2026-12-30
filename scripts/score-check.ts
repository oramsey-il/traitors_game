/**
 * Checks the synthesised score in a real browser: each mood on /sound must make sound (and silence
 * must be silent), at a level that neither whispers nor clips.
 * Usage: tsx scripts/score-check.ts <baseUrl>
 */
import { chromium } from '@playwright/test';

const base = process.argv[2] ?? 'http://localhost:3100';
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
const errors: string[] = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));

// Tap every connection into the speakers with an analyser, so we can measure what would be heard.
await page.addInitScript(() => {
  const w = window as unknown as { __meters: AnalyserNode[] };
  w.__meters = [];
  const orig = AudioNode.prototype.connect as (this: AudioNode, ...a: unknown[]) => unknown;
  AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
    const dest = args[0];
    if (dest instanceof AudioDestinationNode) {
      const an = this.context.createAnalyser();
      an.fftSize = 2048;
      orig.call(this, an);
      w.__meters.push(an);
    }
    return orig.apply(this, args);
  } as typeof AudioNode.prototype.connect;
});

await page.goto(`${base}/sound`);
await page.getByRole('button', { name: /Start the music/ }).click();

async function level(ms: number) {
  return page.evaluate(async (ms) => {
    const w = window as unknown as { __meters: AnalyserNode[] };
    const an = w.__meters[w.__meters.length - 1];
    if (!an) return { rms: 0, peak: 0 };
    const buf = new Float32Array(an.fftSize);
    let sum = 0;
    let n = 0;
    let peak = 0;
    const end = performance.now() + ms;
    while (performance.now() < end) {
      an.getFloatTimeDomainData(buf);
      for (const v of buf) {
        sum += v * v;
        peak = Math.max(peak, Math.abs(v));
      }
      n += buf.length;
      await new Promise((r) => setTimeout(r, 40));
    }
    return { rms: Math.sqrt(sum / n), peak };
  }, ms);
}

const moods = await page.locator('[data-mood]').evaluateAll((els) => els.map((e) => e.getAttribute('data-mood')!));
let failed = false;
for (const m of moods) {
  await page.locator(`[data-mood="${m}"]`).click();
  await page.waitForTimeout(m === 'silent' ? 7000 : 3500); // let the cross-fade settle
  const { rms, peak } = await level(4000);
  const ok = m === 'silent' ? rms < 0.003 : rms > 0.004 && peak < 0.99;
  if (!ok) failed = true;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${m.padEnd(17)} rms ${rms.toFixed(4)}  peak ${peak.toFixed(3)}`);
}
// Moments and tension must not throw.
await page.locator('[data-mood="vote"]').click();
for (const h of ['swell', 'drop', 'sting', 'flip']) {
  await page.locator(`[data-hit="${h}"]`).click();
  await page.waitForTimeout(600);
}
await page.locator('input[type=range]').first().fill('1');
const hot = await level(3000);
console.log(`vote at full tension: rms ${hot.rms.toFixed(4)}  peak ${hot.peak.toFixed(3)}`);
// Every sound effect plays without error, and none of them clips (they have their own audio graph, the newest meter).
await page.getByRole('button', { name: /Stop/ }).click();
for (const k of await page.locator('[data-sfx]').evaluateAll((els) => els.map((e) => e.getAttribute('data-sfx')!))) {
  await page.locator(`[data-sfx="${k}"]`).click();
  const { peak } = await level(2500);
  const ok = peak > 0.02 && peak < 0.99;
  if (!ok) failed = true;
  console.log(`${ok ? 'ok  ' : 'FAIL'} sfx ${k.padEnd(10)} peak ${peak.toFixed(3)}`);
}
await browser.close();
if (errors.length) console.log('console errors:', errors);
console.log(failed || errors.length ? 'score check FAILED' : 'score check OK');
process.exit(failed || errors.length ? 1 : 0);
