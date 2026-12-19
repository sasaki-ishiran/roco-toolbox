import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const base = process.argv[2];
const tag = process.argv[3]; // before | after
const outDir = process.argv[4] || path.resolve('media');
const videoTmp = path.resolve('_video-tmp-' + tag);
mkdirSync(outDir, { recursive: true });
mkdirSync(videoTmp, { recursive: true });

const browser = await chromium.launch();
const errors = [];

function watch(page) {
  page.on('pageerror', (e) => errors.push(tag + ' pageerror: ' + String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ' console: ' + m.text()); });
}

async function init(page) {
  // 本机截图/录制专用的两处既有 dev 噪音屏蔽（不改业务代码）：
  // 1) mock=group 无条件把引导已读进度写成旧版本 '3'，导致引导每次弹出；
  // 2) mock=0 时更新弹窗会出现。
  await page.addInitScript(() => {
    try { localStorage.setItem('roco.changelogSeen', '2026-11-28'); } catch {}
    const origSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (typeof k === 'string' && k.startsWith('roco.tourSeen.')) v = '8';
      return origSet.call(this, k, v);
    };
    for (const s of ['start', 'dashboard', 'collection', 'nearby', 'groups', 'home', 'profile']) {
      try { localStorage.setItem('roco.tourSeen.' + s, '8'); } catch {}
    }
  });
  watch(page);
}

async function go(page, query = '?mock=group') {
  await page.goto(base + '/' + query, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
}

const tab = (page, id) => page.locator(`[data-tour="tab-${id}"]`);

async function groups(page) {
  await tab(page, 'groups').click();
  await page.waitForTimeout(400);
}
async function market(page, wait = 900) {
  await groups(page);
  await page.locator('[data-testid="egg-hub-tab-market"]').first().click();
  await page.waitForTimeout(wait);
}
async function collection(page, kind = null, wait = 900) {
  await tab(page, 'collection').click();
  await page.waitForTimeout(500);
  if (kind) {
    await page.locator(`[data-testid="collection-kind-${kind}"]`).click();
    await page.waitForTimeout(wait);
  }
}

async function still(name, viewport, fn, query = '?mock=group') {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await init(page);
  await go(page, query);
  await fn(page);
  await page.screenshot({ path: path.join(outDir, `${tag}-${name}.png`) });
  console.log('still', tag, name);
  await ctx.close();
}

async function video(name, viewport, fn, query = '?mock=group') {
  const ctx = await browser.newContext({
    viewport,
    recordVideo: { dir: videoTmp, size: viewport },
  });
  const page = await ctx.newPage();
  await init(page);
  await go(page, query);
  await fn(page);
  const v = page.video();
  await ctx.close();
  await v.saveAs(path.join(outDir, `${tag}-${name}.webm`));
  console.log('video', tag, name);
}

const V390 = { width: 390, height: 844 };
const V844 = { width: 844, height: 390 };
const V1180 = { width: 1180, height: 820 };

// ---------- stills ----------
if (process.env.ONLY_STILLS !== '0') {
  await still('390-home', V390, async (page) => {
    await tab(page, 'home').click();
    await page.waitForTimeout(900);
  });
  await still('390-profile', V390, async (page) => {
    await tab(page, 'profile').click();
    await page.waitForTimeout(900);
  });
  await still('390-market-browse', V390, async (page) => {
    await market(page);
  });
  await still('390-market-filtered', V390, async (page) => {
    await market(page);
    await page.locator('[data-testid="market-search"]').fill('火');
    await page.waitForTimeout(500);
  });
  await still('390-coverage', V390, async (page) => {
    await collection(page, 'studs');
  });
  await still('390-collection-inventory', V390, async (page) => {
    await collection(page, 'inventory');
  });
  await still('390-mothers', V390, async (page) => {
    await collection(page, 'mothers');
  });
  await still('390-mypets-empty', V390, async (page) => {
    await tab(page, 'collection').click();
    await page.waitForTimeout(500);
    await page.locator('[data-testid="collection-kind-inventory"]').click();
    await page.waitForTimeout(900);
  }, '?mock=0');
  await still('844-collection-rail', V844, async (page) => {
    await collection(page, 'inventory');
  });
  await still('844-market-rail', V844, async (page) => {
    await market(page);
  });
  await still('1180-inventory', V1180, async (page) => {
    await collection(page, 'inventory');
  });
}

// ---------- videos ----------
if (process.env.ONLY_VIDEOS !== '0') {
  // 集市首屏 stagger：从换蛋页点「集市」
  await video('390-market-stagger', V390, async (page) => {
    await groups(page);
    await page.waitForTimeout(300);
    await page.locator('[data-testid="egg-hub-tab-market"]').first().click();
    await page.waitForTimeout(1400);
  });

  // 集市卡片重排 FLIP：搜索「火」过滤，再清空
  await video('390-market-flip', V390, async (page) => {
    await market(page);
    await page.waitForTimeout(300);
    await page.locator('[data-testid="market-search"]').click();
    await page.waitForTimeout(300);
    await page.locator('[data-testid="market-search"]').pressSequentially('火', { delay: 120 });
    await page.waitForTimeout(900);
    await page.locator('[data-testid="market-search"]').fill('');
    await page.waitForTimeout(900);
  });

  // 搜索条聚焦展开：同一输入框聚焦两次
  await video('390-search-expand', V390, async (page) => {
    await market(page);
    await page.waitForTimeout(300);
    await page.locator('[data-testid="market-search"]').click();
    await page.waitForTimeout(900);
    await page.locator('[data-testid="market-browse-filters"]').click({ position: { x: 5, y: 5 } });
    await page.waitForTimeout(300);
    await page.locator('[data-testid="market-search"]').click();
    await page.waitForTimeout(900);
  });

  // 收集·种公 覆盖度矩阵首屏 stagger
  await video('390-coverage-stagger', V390, async (page) => {
    await tab(page, 'collection').click();
    await page.waitForTimeout(500);
    await page.locator('[data-testid="collection-kind-studs"]').click();
    await page.waitForTimeout(1400);
  });

  // 收集页横屏侧栏滑出
  await video('844-collection-rail', V844, async (page) => {
    await collection(page, 'inventory');
    await page.waitForTimeout(400);
    await page.locator('[data-testid="collection-rail-toggle"]').click();
    await page.waitForTimeout(700);
    await page.locator('[data-testid="collection-rail-toggle"]').click();
    await page.waitForTimeout(700);
  });

  // 换蛋·集市横屏筛选侧栏滑出
  await video('844-market-rail', V844, async (page) => {
    await market(page);
    await page.waitForTimeout(400);
    await page.locator('[data-testid="egg-hub-rail-toggle"]').first().click();
    await page.waitForTimeout(700);
    await page.locator('[data-testid="egg-hub-rail-toggle"]').first().click();
    await page.waitForTimeout(700);
  });
}

console.log('errors=', JSON.stringify(errors));
await browser.close();
