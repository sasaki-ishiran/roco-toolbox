#!/usr/bin/env node
/**
 * 集市搜索占位 / 蛋仓聚合卡状态条 394·390·375 证据（2026-12-13）。
 * 前置：npm run dev -- --port 5237 --strictPort
 */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = process.env.S30_BASE ?? 'http://localhost:5237/';
const WIDTHS = (process.env.S30_WIDTHS ?? '394,390,375').split(',').map(Number);
const OUT = 'docs/preview/s30-market-2026-12-13';
mkdirSync(OUT, { recursive: true });

async function dismissOverlays(page) {
  const changelogOk = page.locator('[data-testid="changelog-ok"]');
  if (await changelogOk.count()) await changelogOk.first().click().catch(() => {});
  for (let i = 0; i < 12; i++) {
    if (!(await page.locator('[data-testid="tour-root"]').count())) return;
    const done = page.locator('[data-testid="tour-done"]');
    const skip = page.locator('[data-testid="tour-skip"]');
    if (await done.count()) await done.first().click().catch(() => {});
    else if (await skip.count()) await skip.first().click().catch(() => {});
    else return;
    await page.waitForTimeout(100);
  }
}

const browser = await chromium.launch();
const errors = [];
try {
  for (const width of WIDTHS) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, deviceScaleFactor: 2 });
    page.on('pageerror', (error) => errors.push(`${width}: ${error.message}`));
    await page.goto(`${BASE}?mock=group`, { waitUntil: 'load' });
    await page.waitForSelector('nav[data-tour="tab-nav"]', { timeout: 15_000 });
    await dismissOverlays(page);
    await page.addStyleTag({ content: '#ma-fabs,#ma-drawer,#ma-pins,#ma-toast{display:none!important}' });
    await page.locator('nav[data-tour="tab-nav"]').getByRole('button', { name: /换蛋/ }).click();
    await page.getByRole('button', { name: '集市', exact: true }).click();
    await page.waitForSelector('[data-testid="market-page"]');
    await page.waitForTimeout(300);

    await page.screenshot({ path: `${OUT}/${width}-market-search-empty.png` });
    await page.getByTestId('market-search').fill('火');
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${OUT}/${width}-market-search-value.png` });
    await page.getByTestId('market-search').fill('');
    await page.waitForTimeout(150);
    await page.getByRole('button', { name: /^货架/ }).click();
    await page.waitForSelector('[data-testid="shelf-search"]');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}/${width}-market-shelf-search.png` });
    await page.getByRole('button', { name: /^订单/ }).click();
    await page.waitForSelector('[data-testid="orders-search"]');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}/${width}-market-orders-search.png` });
    await page.close();
  }
  console.log(`screenshots: ${OUT}, pageerrors: ${errors.length}`);
  if (errors.length) console.log(errors.join('\n'));
} finally {
  await browser.close();
}
