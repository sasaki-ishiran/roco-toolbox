/**
 * 注入桥的「无 data-testid 小元素」持久化实测（S22，2026-12-06）。
 *
 * 用法（先起一个带 VITE_ANNOTATOR=1 的静态服务）：
 *   python -m http.server 4174 --bind 127.0.0.1 --directory .tmp-dist-bridge
 *   node tools/annotator/bridge-persistence.mjs http://127.0.0.1:4174/
 *
 * 验证：
 *   1. 注入后页面没有预打 data-ann（原始 DOM 不被整体改写）；
 *   2. 选一个没有 data-testid 的 span，bridge.selectorOf 生成稳定选择器；
 *   3. bridge.anchor 只给这个 span 补唯一 data-ann 并记进本机；
 *   4. 刷新后 querySelector(选择器) 仍命中，且 data-ann 被补回。
 */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const url = (process.argv[2] || 'http://127.0.0.1:4174/').replace(/\/?$/, '/');
const latestChangelogId = JSON.parse(readFileSync('src/data/changelog.json', 'utf8')).entries[0].id;

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
await context.addInitScript((changelogId) => {
  for (const segment of ['start', 'dashboard', 'home', 'collection', 'nearby', 'groups', 'profile']) {
    window.localStorage.setItem(`roco.tourSeen.${segment}`, '7');
  }
  window.localStorage.setItem('roco.changelogSeen', changelogId);
}, latestChangelogId);
const page = await context.newPage();
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

const bridgeReady = await page.evaluate(() => !!window.__ROCO_ANN_BRIDGE__);
if (!bridgeReady) throw new Error('注入桥没有加载');

const before = await page.evaluate(() => ({
  root: !!document.querySelector('#ma-root'),
  stamped: document.querySelectorAll('[data-testid][data-ann]').length,
  totalTestids: document.querySelectorAll('[data-testid]').length,
}));
console.log(`注入后：S10 已挂载=${before.root} · 预打 data-ann=${before.stamped} 个（全页 data-testid 共 ${before.totalTestids} 个）`);

// 找一个没有 data-testid、但位于 data-testid 块里的可见 span
const picked = await page.evaluate(() => {
  const spans = Array.from(document.querySelectorAll('span:not([data-testid])'));
  for (const span of spans) {
    const text = (span.textContent || '').trim();
    if (!text) continue;
    const anchor = span.closest('[data-testid]');
    if (!anchor) continue;
    const rect = span.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    return { text: text.slice(0, 20), testid: anchor.getAttribute('data-testid'), hadAnn: span.hasAttribute('data-ann') };
  }
  return null;
});
if (!picked) throw new Error('页面上找不到可测的无 data-testid span');
console.log(`选中 span「${picked.text}」（data-testid=${picked.testid}，本身无 data-testid，当前 data-ann=${picked.hadAnn}）`);

const anchored = await page.evaluate(({ testid, text }) => {
  const span = Array.from(document.querySelectorAll(`[data-testid="${testid}"] span:not([data-testid])`)).find(
    (node) => (node.textContent || '').trim().startsWith(text),
  );
  if (!span) return null;
  const selector = window.__ROCO_ANN_BRIDGE__.selectorOf(span);
  const result = window.__ROCO_ANN_BRIDGE__.anchor(span);
  return {
    selector,
    ann: result.ann,
    liveAnn: span.getAttribute('data-ann'),
    located: document.querySelector(selector) === span,
  };
}, { testid: picked.testid, text: picked.text });
if (!anchored) throw new Error('找不到选中的 span');
console.log(`选择器：${anchored.selector}`);
console.log(`锚点：${anchored.ann} · 当前 DOM data-ann=${anchored.liveAnn} · querySelector 命中=${anchored.located}`);

await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1800);

const after = await page.evaluate((selector) => {
  if (!window.__ROCO_ANN_BRIDGE__) return { bridge: false };
  window.__ROCO_ANN_BRIDGE__.rehydrate();
  const el = document.querySelector(selector);
  return { bridge: true, hit: !!el, ann: el ? el.getAttribute('data-ann') : null, stamped: document.querySelectorAll('[data-testid][data-ann]').length };
}, anchored.selector);

console.log(`刷新后：bridge=${after.bridge} · querySelector 命中=${after.hit} · data-ann=${after.ann} · 预打属性=${after.stamped} 个`);
await browser.close();

if (!after.hit || after.ann !== anchored.ann) {
  throw new Error(`刷新后定位失败：命中=${after.hit} ann=${after.ann} 期望=${anchored.ann}`);
}
console.log('PASS：刷新后仍能按选择器定位，且 data-ann 已补回');
