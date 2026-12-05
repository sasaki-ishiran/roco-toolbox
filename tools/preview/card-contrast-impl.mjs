/*
 * 暗黑刊物卡片可读性探针（2026-12-02）
 *
 * 目的：三类卡片里**每段文字**的实际前景色 / 实际底色 / WCAG 对比度，
 * 一条条打出来，按严重程度排序。只读计算样式，不改主题、不改数据。
 *
 * 用法（在 ext4 副本里跑，dev server 已起）：
 *   APP_URL=http://127.0.0.1:5221/ TAG=before MOCK=1 node tools/preview/card-contrast-impl.mjs
 *   APP_URL=http://127.0.0.1:5221/ TAG=after  MOCK=1 node tools/preview/card-contrast-impl.mjs
 */
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const APP = process.env.APP_URL || 'http://127.0.0.1:5221/';
const TAG = process.env.TAG || 'before';
const THEME = process.env.THEME || 'editorial';
const MOCK = process.env.MOCK === '1';
const URL = MOCK ? `${APP}?mock=group` : APP;
const OUT = path.join(root, 'docs/preview');
mkdirSync(OUT, { recursive: true });

const tour = readFileSync(path.join(root, 'src/ui/tour.ts'), 'utf8');
const version = (tour.match(/TOUR_VERSION\s*=\s*'([^']+)'/) || [])[1] || '';
const seen = ['start', 'dashboard', 'collection', 'groups', 'home', 'profile'].map((s) => ({
  name: `roco.tourSeen.${s}`,
  value: version,
}));
seen.push({ name: 'roco.changelogSeen', value: JSON.parse(readFileSync(path.join(root, 'src/data/changelog.json'), 'utf8')).entries[0].id });

/** 注入页面：解析颜色、逐层合成底色、算对比度、遍历卡内文字节点。 */
const PROBE = `(() => {
  const parseColor = (s) => {
    const m = String(s).match(/rgba?\\(([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:[,\\s/]+([\\d.]+))?\\)/);
    if (!m) return null;
    return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1]; return (hi + 0.05) / (lo + 0.05); };
  const over = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 });
  const bgOf = (el) => {
    const stack = [];
    let node = el;
    while (node && node !== document.documentElement) {
      const c = parseColor(getComputedStyle(node).backgroundColor);
      if (c && c.a > 0) { stack.push(c); if (c.a >= 1) break; }
      node = node.parentElement;
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = stack.length - 1; i >= 0; i -= 1) base = over(stack[i], base);
    return base;
  };
  const hex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const collect = (label, rootSel) => {
    const roots = [...document.querySelectorAll(rootSel)];
    const out = [];
    for (const cardRoot of roots.slice(0, 24)) {
      for (const el of cardRoot.querySelectorAll('*')) {
        const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(' ').trim();
        if (!own) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) continue;
        const st = getComputedStyle(el);
        if (st.visibility === 'hidden' || st.display === 'none' || +st.opacity === 0) continue;
        const fg = parseColor(st.color);
        if (!fg) continue;
        const bg = bgOf(el);
        const fgOnBg = fg.a < 1 ? over(fg, bg) : fg;
        out.push({
          label,
          cls: (el.className && String(el.className).slice(0, 36)) || el.tagName.toLowerCase(),
          text: own.slice(0, 14),
          px: +parseFloat(st.fontSize).toFixed(1),
          fg: hex(fgOnBg), bg: hex(bg), ratio: +ratio(fgOnBg, bg).toFixed(2),
        });
      }
    }
    return out;
  };
  return [
    ...collect('背包卡-竖屏', '.pet-card-portrait'),
    ...collect('背包卡-横屏', '.pet-card-inventory'),
    ...collect('配窝卡-精灵卡', '[data-testid="breed-pet-card"]'),
  ];
})()`;

const browser = await chromium.launch();
const rows = [];
const errors = [];
let meta = {};

async function visit(width, height, tag2) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
  await ctx.addInitScript(
    ({ entries, theme }) => {
      for (const e of entries) window.localStorage.setItem(e.name, e.value);
      window.localStorage.setItem('roco.theme', theme);
    },
    { entries: seen, theme: THEME },
  );
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'networkidle' }).catch(() => {});
  await page.waitForTimeout(1600);

  const go = async (name) => {
    const btn = page.getByRole('button', { name, exact: true }).first();
    if (await btn.count()) {
      await btn.evaluate((el) => el.click());
      await page.waitForTimeout(900);
    }
  };

  await go('看板');
  const breed = page.locator('[data-testid="breed-pet-card"]');
  if (await breed.count()) await breed.first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  rows.push(...(await page.evaluate(PROBE)));
  await page.screenshot({ path: path.join(OUT, `可读性-${TAG}-${tag2}-看板-配窝卡.png`) });

  await go('家园');
  await page.waitForTimeout(600);
  const breedHome = page.locator('[data-testid="breed-pet-card"]');
  if (await breedHome.count()) await breedHome.first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  rows.push(...(await page.evaluate(PROBE)));
  await page.screenshot({ path: path.join(OUT, `可读性-${TAG}-${tag2}-家园-配窝卡.png`) });

  await go('收集');
  const invTab = page.getByTestId('collection-kind-inventory');
  if (await invTab.count()) {
    await invTab.first().evaluate((el) => el.click());
    await page.waitForTimeout(1000);
  }
  rows.push(...(await page.evaluate(PROBE)));
  await page.screenshot({ path: path.join(OUT, `可读性-${TAG}-${tag2}-精灵背包.png`) });

  meta[tag2] = await page.evaluate(() => ({
    attr: document.documentElement.getAttribute('data-theme'),
    portrait: document.querySelectorAll('.pet-card-portrait').length,
    inventory: document.querySelectorAll('.pet-card-inventory').length,
    breed: document.querySelectorAll('[data-testid="breed-pet-card"]').length,
    cardBg: (() => {
      const c = document.querySelector('.pet-card-portrait');
      return c ? getComputedStyle(c).backgroundColor : null;
    })(),
  }));
  await ctx.close();
}

await visit(390, 844, '竖屏390');
await visit(844, 390, '横屏844');
await browser.close();

const uniq = new Map();
for (const row of rows) {
  const k = [row.label, row.cls, row.fg, row.bg, row.px].join('|');
  if (!uniq.has(k)) uniq.set(k, { ...row, count: 1 });
  else uniq.get(k).count += 1;
}
const all = [...uniq.values()];
const bad = all.filter((r) => r.ratio < 3).sort((a, b) => a.ratio - b.ratio);
const mid = all.filter((r) => r.ratio >= 3 && r.ratio < 4.5).sort((a, b) => a.ratio - b.ratio);
console.log(JSON.stringify({ tag: TAG, theme: THEME, meta, errors, total: all.length, bad, mid, all }, null, 2));
