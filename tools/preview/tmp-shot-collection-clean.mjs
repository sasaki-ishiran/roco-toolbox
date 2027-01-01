#!/usr/bin/env node
import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2 });
await page.goto('http://localhost:5174/', { waitUntil: 'load' });
await page.waitForSelector('nav[data-tour="tab-nav"]', { timeout: 20000 });
for (let i = 0; i < 20; i++) {
  const ok = page.locator('[data-testid="changelog-ok"]');
  const skip = page.locator('[data-testid="tour-skip"]');
  const done = page.locator('[data-testid="tour-done"]');
  if (await ok.count()) { await ok.first().click().catch(()=>{}); continue; }
  if (await skip.count()) { await skip.first().click().catch(()=>{}); continue; }
  if (await done.count()) { await done.first().click().catch(()=>{}); continue; }
  break;
}
await page.getByRole('button', { name: '收集' }).first().click();
await page.waitForTimeout(600);
// 再清一次引导（收集页可能有分段引导）
for (let i = 0; i < 10; i++) {
  const skip = page.locator('[data-testid="tour-skip"]');
  const done = page.locator('[data-testid="tour-done"]');
  if (await skip.count()) { await skip.first().click().catch(()=>{}); continue; }
  if (await done.count()) { await done.first().click().catch(()=>{}); continue; }
  break;
}
await page.waitForTimeout(300);
await page.screenshot({ path: 'docs/preview/tmp-collection-clean-5174.png' });
// 量几张卡片
const m = await page.evaluate(() => {
  const cards = [...document.querySelectorAll('.collection-layout article')].slice(0, 3);
  return cards.map(c => ({ h: c.getBoundingClientRect().height, w: c.getBoundingClientRect().width,
    html: c.className.slice(0, 90) }));
});
console.log(JSON.stringify(m, null, 2));
await browser.close();
