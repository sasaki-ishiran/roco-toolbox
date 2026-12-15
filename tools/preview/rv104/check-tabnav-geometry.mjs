#!/usr/bin/env node
/** RV-104：887x361 横屏下分段按钮实测高度 ≥44px。前置：dev server 5246。 */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = process.env.RV104_BASE ?? 'http://localhost:5246';
const OUT = 'docs/preview/rv104-tabnav-geometry-2026-12-16';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 887, height: 361 }, deviceScaleFactor: 2 });
await page.goto(`${BASE}/docs/preview/rv104-tabnav-geometry-2026-12-16/index.html`, { waitUntil: 'networkidle' });
await page.waitForSelector('nav[data-tour="tab-nav"] button');
const metrics = await page.evaluate(() => {
  const buttons = [...document.querySelectorAll('nav[data-tour="tab-nav"] button')];
  return buttons.map((button) => {
    const rect = button.getBoundingClientRect();
    return { h: Number(rect.height.toFixed(2)), minH: getComputedStyle(button).minHeight };
  });
});
console.log(JSON.stringify(metrics));
await page.screenshot({ path: `${OUT}/887x361-tabnav.png` });
await browser.close();
if (metrics.some((m) => m.h < 44)) process.exit(1);
