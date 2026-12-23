// Renders the PWA icons into apps/web/public. Usage: npx tsx scripts/make-icons.ts apps/web/public
import { chromium } from '@playwright/test';
const out = process.argv[2];
const html = (size) => `<html><body style="margin:0;background:#0b0a0c">
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">
  <defs><radialGradient id="g" cx="50%" cy="40%" r="60%"><stop offset="0" stop-color="#2a1f14"/><stop offset="1" stop-color="#0b0a0c"/></radialGradient></defs>
  <rect width="100" height="100" fill="url(#g)"/>
  <circle cx="50" cy="50" r="38" fill="none" stroke="#c9a24a" stroke-width="2.5" opacity=".7"/>
  <path d="M50 16 L55 56 L50 64 L45 56 Z" fill="#e8d5a3"/>
  <rect x="36" y="56" width="28" height="5" rx="2" fill="#c9a24a"/>
  <rect x="47.5" y="61" width="5" height="16" rx="1.5" fill="#7a5a2a"/>
  <circle cx="50" cy="80" r="3.5" fill="#c9a24a"/>
</svg></body></html>`;
const browser = await chromium.launch();
for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(html(size));
  await page.screenshot({ path: `${out}/${name}`, clip: { x: 0, y: 0, width: size, height: size } });
}
await browser.close();
