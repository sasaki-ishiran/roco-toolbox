#!/usr/bin/env node
/**
 * AC-M5/M6 几何断言：状态条左右/底部贴卡片内缘（容差 1px 边框）。
 * 前置：npm run dev -- --port 5237 --strictPort
 */
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 300 }, deviceScaleFactor: 2 });
await page.goto('http://localhost:5237/docs/preview/s30-market-2026-12-13/group-card.html', { waitUntil: 'networkidle' });
await page.waitForSelector('[data-testid="stock-group-card"]');
const metrics = await page.evaluate(() => {
  const card = document.querySelector('[data-testid="stock-group-card"]').getBoundingClientRect();
  const status = document.querySelector('[data-testid="stock-group-status"]').getBoundingClientRect();
  return {
    left: status.left - card.left,
    right: card.right - status.right,
    bottom: card.bottom - status.bottom,
  };
});
console.log(`left=${metrics.left.toFixed(1)} right=${metrics.right.toFixed(1)} bottom=${metrics.bottom.toFixed(1)}`);
await browser.close();
if (metrics.left > 1 || metrics.right > 1 || metrics.bottom > 1) process.exit(1);
