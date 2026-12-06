/**
 * 精细选择实测（S22，2026-12-06）：在真页面上点一个没有 data-testid 的小 span，
 * 保存后看选择器，再刷新看还能不能定位。
 *
 * 用法（提前起好带 VITE_ANNOTATOR=1 的 dist 静态服务）：
 *   node tools/annotator/fine-select-check.mjs http://127.0.0.1:4173/
 */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const url = process.argv[2] || 'http://127.0.0.1:4173/';
const latestChangelogId = JSON.parse(readFileSync('src/data/changelog.json', 'utf8')).entries[0].id;

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  serviceWorkers: 'block',
});
await context.addInitScript((changelogId) => {
  for (const segment of ['start', 'dashboard', 'home', 'collection', 'nearby', 'groups', 'profile']) {
    window.localStorage.setItem(`roco.tourSeen.${segment}`, '7');
  }
  window.localStorage.setItem('roco.changelogSeen', changelogId);
}, latestChangelogId);

const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

const boot = await page.evaluate(() => ({
  root: !!document.querySelector('#ma-root'),
  stamped: document.querySelectorAll('[data-testid][data-ann]').length,
  fine: (document.querySelector('#ma-fine') || {}).textContent || '',
  parentBtn: !!document.querySelector('#ma-parent'),
}));
if (!boot.root) throw new Error('S10 没有挂载');
console.log(`注入后：S10 已挂载 · 预打 data-ann=${boot.stamped} 个 · 精细按钮「${boot.fine}」· 选中父级按钮=${boot.parentBtn}`);

const picked = await page.evaluate(() => {
  const spans = Array.from(document.querySelectorAll('span:not([data-testid])'));
  let fallback = null;
  for (const span of spans) {
    const text = (span.textContent || '').trim();
    if (!text) continue;
    const rect = span.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    const anchorEl = span.closest('[data-testid]');
    const candidate = {
      text: text.slice(0, 12),
      anchor: anchorEl ? anchorEl.getAttribute('data-testid') : '',
      hadAnn: span.hasAttribute('data-ann'),
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
    };
    // 优先选「所在块有 data-testid」的 span：选择器能用稳定祖先，最能代表这次修复
    if (anchorEl) return candidate;
    if (!fallback) fallback = candidate;
  }
  return fallback;
});
if (!picked) throw new Error('找不到可点的 span');
console.log(`点击 span「${picked.text}」（所属块 data-testid=${picked.anchor || '（无）'} · 本身无 data-testid · 无 data-ann=${!picked.hadAnn}）`);

await page.locator('#ma-mode').click();
await page.mouse.click(picked.x, picked.y);
await page.waitForTimeout(300);
if (!(await page.locator('#ma-drawer.ma-show').count())) throw new Error('精细选择没有打开批注抽屉');
const title = (await page.locator('#ma-title').textContent())?.trim();
await page.locator('#ma-note').fill('精细选择：这个小标签选得中');
await page.locator('#ma-save').click();
await page.waitForTimeout(300);

const saved = await page.evaluate(() => {
  const list = JSON.parse(localStorage.getItem('roco.annot.test.v1') || '[]');
  return list[list.length - 1] || null;
});
if (!saved) throw new Error('没有保存到标注');
const hitText = await page.evaluate((selector) => {
  const el = document.querySelector(selector);
  return el ? (el.textContent || '').trim().slice(0, 12) : null;
}, saved.sel);
console.log(`批注标题：${title}`);
console.log(`保存的选择器：${saved.sel}`);
console.log(`选择器当前命中：${hitText}`);

await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1800);
const after = await page.evaluate((selector) => {
  const el = document.querySelector(selector);
  return {
    hit: !!el,
    text: el ? (el.textContent || '').trim().slice(0, 12) : null,
    stamped: document.querySelectorAll('[data-testid][data-ann]').length,
  };
}, saved.sel);
console.log(`刷新后：querySelector 命中=${after.hit} · 文本=${after.text} · 预打属性=${after.stamped} 个`);

await browser.close();
if (!after.hit || after.text !== hitText) {
  throw new Error(`刷新后定位失败：命中=${after.hit} 文本=${after.text} 期望=${hitText}`);
}
if (errors.length) console.log(`页面错误 ${errors.length} 条：${errors.join(' | ')}`);
console.log('PASS：精细选择能选中 span，刷新后仍能定位');
