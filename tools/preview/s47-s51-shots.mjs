/**
 * S47–S51 卡片字号/对比度/自适应列 —— 前后对比截图（2026-12-15）
 *
 * 前置：两个 dev server
 *   before: http://127.0.0.1:5401/  （.wt-before-1215 = origin/test）
 *   after : http://127.0.0.1:5173/  （friend/cards-typography-20261215）
 *
 * 用法：
 *   BEFORE_URL=http://127.0.0.1:5401/ AFTER_URL=http://127.0.0.1:5173/ \
 *     node tools/preview/s47-s51-shots.mjs
 *
 * 产出：docs/pr/cards-typography-1215/{before,after}-*.png
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BEFORE = process.env.BEFORE_URL ?? 'http://127.0.0.1:5401/';
const AFTER = process.env.AFTER_URL ?? 'http://127.0.0.1:5173/';
const OUT = path.resolve('docs/pr/cards-typography-1215');
mkdirSync(OUT, { recursive: true });

/** 关掉更新弹窗与新手引导，只看页面本身。 */
async function dismissOverlays(page) {
  const changelogOk = page.locator('[data-testid="changelog-ok"]');
  if (await changelogOk.count()) await changelogOk.first().click().catch(() => {});
  for (let i = 0; i < 14; i += 1) {
    if (!(await page.locator('[data-testid="tour-root"]').count())) return;
    const done = page.locator('[data-testid="tour-done"]');
    const skip = page.locator('[data-testid="tour-skip"]');
    if (await done.count()) await done.first().click().catch(() => {});
    else if (await skip.count()) await skip.first().click().catch(() => {});
    else return;
    await page.waitForTimeout(100);
  }
}

async function open(page, base, tabId) {
  await page.goto(`${base}?mock=group`, { waitUntil: 'load' });
  await page.waitForSelector('nav[data-tour="tab-nav"]', { timeout: 20_000 });
  await dismissOverlays(page);
  if (tabId) {
    await page.locator(`nav[data-tour="tab-nav"] [data-tour="tab-${tabId}"]`).click();
    await page.waitForTimeout(600);
    await dismissOverlays(page);
  }
}

/** 收集页 → 指定子视图（inventory / mothers / studs）。 */
async function openCollection(page, base, kind) {
  await open(page, base, 'collection');
  const btn = page.getByTestId(`collection-kind-${kind}`);
  await btn.waitFor({ timeout: 15_000 });
  await btn.click();
  await page.waitForTimeout(900);
  await dismissOverlays(page);
}

/** 母本卡网格的实际列数与卡片宽度（S51 自适应列的硬证据）。 */
async function gridInfo(page) {
  return page.evaluate(() => {
    const list = document.querySelector('ul[data-testid^="mother-chain-group-list-"]');
    if (!list) return null;
    const cards = [...list.querySelectorAll('li')];
    const widths = [...new Set(cards.map((c) => Math.round(c.getBoundingClientRect().width)))];
    return {
      template: getComputedStyle(list).gridTemplateColumns,
      columns: getComputedStyle(list).gridTemplateColumns.split(' ').filter(Boolean).length,
      cardWidths: widths,
      cardCount: cards.length,
    };
  });
}

/** 记录字体最小字号与对比度相关实测值，作为「证据」而不只是图。 */
async function measure(page) {
  return page.evaluate(() => {
    const mins = [];
    for (const el of document.querySelectorAll('.pc-head, .pc-egg, .pc-voice, .pc-gender, .pc-nature, .pc-footer, .pc-footer-inner')) {
      const fs = parseFloat(getComputedStyle(el).fontSize);
      mins.push({ cls: el.className.slice(0, 40), px: +fs.toFixed(2) });
    }
    const small = [...mins].filter((m) => m.px < 10);
    const parse = (s) => {
      const m = String(s).match(/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\)/);
      return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
    };
    const lum = ({ r, g, b }) => {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (a, b) => {
      const l1 = lum(a), l2 = lum(b);
      const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
      return +((hi + 0.05) / (lo + 0.05)).toFixed(2);
    };
    const bgOf = (el) => {
      let node = el, bg = { r: 255, g: 255, b: 255, a: 1 };
      while (node && node !== document.documentElement) {
        const c = parse(getComputedStyle(node).backgroundColor);
        if (c && c.a > 0.99) { bg = c; break; }
        node = node.parentElement;
      }
      return bg;
    };
    const samples = [];
    for (const el of document.querySelectorAll('[data-testid="pairing-v"], [data-testid="pair-card-stats"], [data-testid="pair-card-header"] span')) {
      const cs = getComputedStyle(el);
      const fg = parse(cs.color);
      if (!fg) continue;
      samples.push({ text: (el.textContent || '').trim().slice(0, 18), px: +parseFloat(cs.fontSize).toFixed(2), ratio: ratio(fg, bgOf(el)) });
    }
    return { under10: small, samples: samples.slice(0, 12) };
  });
}

const browser = await chromium.launch();
const errors = [];
const report = {};

for (const [tag, base] of [['before', BEFORE], ['after', AFTER]]) {
  // 竖屏 375：配窝卡（S48 字号、对比度）
  {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2 });
    page.on('pageerror', (e) => errors.push(`${tag}/375 ${e.message}`));
    await open(page, base, 'groups');
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${OUT}/${tag}-375-swap.png` });
    report[`${tag}-375`] = await measure(page).catch(() => null);
    await page.close();
  }
  // 竖屏 390：母本卡（S51 自适应列、S48 字号）
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    page.on('pageerror', (e) => errors.push(`${tag}/390 ${e.message}`));
    await openCollection(page, base, 'mothers');
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}/${tag}-390-mother.png` });
    report[`${tag}-390-mother-grid`] = await gridInfo(page).catch(() => null);
    await page.close();
  }
  // 横屏 1180：母本卡列数（S51 断点）
  {
    const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => errors.push(`${tag}/1180 ${e.message}`));
    await openCollection(page, base, 'mothers');
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}/${tag}-1180-mother.png` });
    report[`${tag}-1180-mother-grid`] = await gridInfo(page).catch(() => null);
    await page.close();
  }
  // 横屏 1180：精灵背包卡（S49/S50 小字号 + 对比度）
  {
    const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => errors.push(`${tag}/820 ${e.message}`));
    await openCollection(page, base, 'inventory');
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}/${tag}-1180-collection.png` });
    await page.close();
  }
}

await browser.close();
console.log(JSON.stringify({ errors, report }, null, 2));
if (errors.length) process.exitCode = 1;
