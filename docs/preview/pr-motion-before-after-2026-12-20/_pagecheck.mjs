import { chromium } from 'playwright';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
const bad = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('response', (r) => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url()); });
await page.goto('http://127.0.0.1:5374/docs/preview/pr-motion-before-after-2026-12-20/index.html', { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
await page.screenshot({ path: 'D:/roco-build/motion-explore/page-390-top.png' });
console.log('title=', await page.title());
console.log('videos=', await page.locator('video').count(), 'imgs=', await page.locator('img').count());
console.log('errors=', JSON.stringify(errors));
console.log('bad=', JSON.stringify(bad));
// 逐段滚动，让 lazy 图加载，确认没有坏链
for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 900); await page.waitForTimeout(60); }
await page.waitForTimeout(1200);
console.log('bad-after-scroll=', JSON.stringify(bad));
const imgs = await page.locator('img').evaluateAll((els) => els.map((e) => ({ src: e.getAttribute('src'), ok: e.complete && e.naturalWidth > 0 })));
console.log('img-not-ok=', JSON.stringify(imgs.filter((x) => !x.ok)));
await page.screenshot({ path: 'D:/roco-build/motion-explore/page-390-bottom.png' });
await ctx.close();
await browser.close();
