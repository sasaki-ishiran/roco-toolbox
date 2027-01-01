#!/usr/bin/env node
import { chromium } from 'playwright';

const BASE = process.env.BASE ?? 'http://localhost:5174/';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('PAGEERROR:', e.message));
await page.goto(BASE, { waitUntil: 'load' });
await page.waitForSelector('nav[data-tour="tab-nav"]', { timeout: 20000 });
// 跳过引导
for (let i = 0; i < 15; i++) {
  const skip = page.locator('[data-testid="tour-skip"]');
  const done = page.locator('[data-testid="tour-done"]');
  const ok = page.locator('[data-testid="changelog-ok"]');
  if (await ok.count()) { await ok.first().click().catch(() => {}); continue; }
  if (await skip.count()) { await skip.first().click().catch(() => {}); continue; }
  if (await done.count()) { await done.first().click().catch(() => {}); continue; }
  break;
}
// 点收集页签
await page.getByRole('button', { name: '收集' }).first().click().catch((e) => console.log('click收集:', e.message));
await page.waitForTimeout(800);
await page.screenshot({ path: 'docs/preview/tmp-collection-5174.png', fullPage: false });
// 读取关键锚点
const info = await page.evaluate(() => ({
  title: document.title,
  url: location.href,
  hasCollection: !!document.querySelector('.collection-scope'),
  tabNavOrientation: document.querySelector('[data-testid="tab-nav-segments"]')?.getAttribute('data-orientation'),
  gridCols: document.querySelector('.collection-layout [class*="grid-cols"]')?.className?.match(/grid-cols-\d+/)?.[0] ?? null,
  version: document.querySelector('[data-testid="app-version"]')?.textContent?.trim(),
}));
console.log(JSON.stringify(info, null, 2));
await browser.close();
