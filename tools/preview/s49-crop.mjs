/**
 * S49/S50/S51 单卡放大对比（2026-12-15）
 *
 * 产出 docs/pr/cards-typography-1215/crop-{before,after}-*.png
 * 前置：before=5401（origin/test）、after=5173（修复分支）
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BEFORE = process.env.BEFORE_URL ?? 'http://127.0.0.1:5401/';
const AFTER = process.env.AFTER_URL ?? 'http://127.0.0.1:5173/';
const OUT = path.resolve('docs/pr/cards-typography-1215');
mkdirSync(OUT, { recursive: true });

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

async function openCollection(page, base, kind) {
  await page.goto(`${base}?mock=group`, { waitUntil: 'load', timeout: 30_000 });
  await page.waitForSelector('nav[data-tour="tab-nav"]', { timeout: 20_000 });
  await dismissOverlays(page);
  await page.locator('nav[data-tour="tab-nav"] [data-tour="tab-collection"]').click();
  await page.waitForTimeout(500);
  const btn = page.getByTestId(`collection-kind-${kind}`);
  await btn.waitFor({ timeout: 15_000 });
  await btn.click();
  await page.waitForTimeout(900);
  await dismissOverlays(page);
}

/** 卡片里最靠下的次要文字实测：字号 + 前景色 + WCAG 对比度。 */
async function cardTextProbe(page) {
  return page.evaluate(() => {
    const parse = (s) => {
      const m = String(s).match(/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\)/);
      return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
    };
    const lum = ({ r, g, b }) => {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const over = (fg, bg) => ({
      r: fg.r * fg.a + bg.r * (1 - fg.a),
      g: fg.g * fg.a + bg.g * (1 - fg.a),
      b: fg.b * fg.a + bg.b * (1 - fg.a),
      a: 1,
    });
    const bgOf = (el) => {
      const stack = [];
      let node = el;
      while (node && node !== document.documentElement) {
        const c = parse(getComputedStyle(node).backgroundColor);
        if (c && c.a > 0) { stack.push(c); if (c.a >= 1) break; }
        node = node.parentElement;
      }
      let base = { r: 255, g: 255, b: 255, a: 1 };
      for (let i = stack.length - 1; i >= 0; i -= 1) base = over(stack[i], base);
      return base;
    };
    const ratio = (a, b) => {
      const l1 = lum(a), l2 = lum(b);
      const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
      return +((hi + 0.05) / (lo + 0.05)).toFixed(2);
    };
    const out = [];
    for (const el of document.querySelectorAll('.pet-card-inventory span, .pet-card-inventory div')) {
      const text = (el.textContent || '').trim();
      if (!text || text.length > 24) continue;
      if (el.children.length) continue;
      const cs = getComputedStyle(el);
      const fg = parse(cs.color);
      if (!fg) continue;
      out.push({ text, px: +parseFloat(cs.fontSize).toFixed(2), ratio: ratio(fg, bgOf(el)) });
    }
    const seen = new Set();
    return out.filter((s) => (seen.has(s.text) ? false : seen.add(s.text))).slice(0, 14);
  });
}

const browser = await chromium.launch();
const report = {};

for (const [tag, base] of [['before', BEFORE], ['after', AFTER]]) {
  // 1280×800 = 16:10，命中横屏卡「16/10」媒体查询；卡宽约 119px，命中 @container(max-width:128px)
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 4 });
  await openCollection(page, base, 'inventory');
  await page.waitForTimeout(500);
  const card = page.locator('.pet-card-inventory').first();
  await card.waitFor({ timeout: 10_000 });
  await card.screenshot({ path: `${OUT}/crop-${tag}-card.png` });
  // 只截卡底部两行文字（账号/盒位 + 身高体重），差异集中在这里
  const footer = card.locator('[data-testid="pet-card-footer"]');
  if (await footer.count()) {
    await footer.screenshot({ path: `${OUT}/crop-${tag}-footer.png` }).catch(() => {});
  }
  report[tag] = await cardTextProbe(page);
  await page.close();
}

await browser.close();
console.log(JSON.stringify(report, null, 2));
