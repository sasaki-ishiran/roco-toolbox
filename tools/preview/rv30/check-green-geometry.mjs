#!/usr/bin/env node
/**
 * 绿窝几何断言（2026-12-14）：同一张卡 greenNest true/false，内容区 top 必须相等。
 * 前置：npm run dev -- --port 5237 --strictPort
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = 'docs/preview/green-geometry-2026-12-14';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 300 }, deviceScaleFactor: 2 });
await page.goto('http://localhost:5237/docs/preview/green-geometry-2026-12-14/index.html', { waitUntil: 'networkidle' });
await page.waitForSelector('[data-testid="egg-card-content"]');
let failed = false;
for (const width of [320, 375, 390]) {
  await page.setViewportSize({ width, height: 300 });
  await page.waitForTimeout(100);
  const tops = await page.locator('[data-testid="egg-card-content"]').evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect().top));
  const diff = Math.abs(tops[0] - tops[1]);
  console.log(`${width}: no-green top=${tops[0].toFixed(2)}, green top=${tops[1].toFixed(2)}, diff=${diff.toFixed(2)}`);
  if (diff !== 0) failed = true;
  await page.screenshot({ path: `${OUT}/${width}-green-vs-no-green.png` });
}
await browser.close();
if (failed) process.exit(1);
