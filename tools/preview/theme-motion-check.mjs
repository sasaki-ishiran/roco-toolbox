// 真机验证：切档过渡是否真的在跑（中间帧不等于终点），以及首屏 / 减少动效不跑。
// 用法：先起 dev（node node_modules/vite/bin/vite.js --port 5180），再
//   BASE=http://127.0.0.1:5180 node tools/preview/theme-motion-check.mjs
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:5180';
const viewport = { width: 390, height: 844 };

function toRgb(s) {
  const m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

async function openThemeDialog(page) {
  await page.locator('[data-tour="tab-profile"]').click();
  const row = page.locator('[data-testid="profile-settings-theme"]');
  await row.scrollIntoViewIfNeeded();
  await row.click();
  await page.locator('[data-testid="theme-dialog"]').waitFor({ state: 'visible' });
}

const browser = await chromium.launch();
const result = {};

// ---- 1. 普通环境：应有过渡 ----
{
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  result.firstPaintMotion = await page.evaluate(() =>
    document.documentElement.hasAttribute('data-theme-motion'),
  );
  result.initialTheme = await page.evaluate(() =>
    document.documentElement.getAttribute('data-theme'),
  );

  await openThemeDialog(page);
  const before = toRgb(await page.evaluate(() => getComputedStyle(document.body).backgroundColor));

  await page.locator('[data-testid="theme-option-waylight"]').click();
  const at0 = await page.evaluate(() => ({
    motion: document.documentElement.hasAttribute('data-theme-motion'),
    theme: document.documentElement.getAttribute('data-theme'),
    bg: getComputedStyle(document.body).backgroundColor,
  }));
  await page.waitForTimeout(120);
  const at120 = await page.evaluate(() => ({
    motion: document.documentElement.hasAttribute('data-theme-motion'),
    bg: getComputedStyle(document.body).backgroundColor,
  }));
  await page.waitForTimeout(600);
  const atEnd = await page.evaluate(() => ({
    motion: document.documentElement.hasAttribute('data-theme-motion'),
    bg: getComputedStyle(document.body).backgroundColor,
    stored: window.localStorage.getItem('roco.theme'),
  }));

  result.transition = {
    before,
    at0,
    at120,
    atEnd,
    midFrameChanged: toRgb(at120.bg)?.join() !== toRgb(atEnd.bg)?.join(),
    midFrameNotStart: toRgb(at120.bg)?.join() !== before?.join(),
  };
  await ctx.close();
}

// ---- 2. 减少动效：不应有过渡 ----
{
  const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await openThemeDialog(page);
  const before = toRgb(await page.evaluate(() => getComputedStyle(document.body).backgroundColor));
  await page.locator('[data-testid="theme-option-paper"]').click();
  const rightAfter = await page.evaluate(() => ({
    motion: document.documentElement.hasAttribute('data-theme-motion'),
    bg: getComputedStyle(document.body).backgroundColor,
    theme: document.documentElement.getAttribute('data-theme'),
  }));
  result.reducedMotion = { before, rightAfter, instant: toRgb(rightAfter.bg)?.join() === '238,241,247' };
  await ctx.close();
}

await browser.close();
console.log(JSON.stringify(result, null, 2));
const t = result.transition;
const ok =
  result.firstPaintMotion === false &&
  t.at0.motion === true &&
  t.at0.theme === 'waylight' &&
  t.midFrameChanged &&
  t.midFrameNotStart &&
  t.atEnd.motion === false &&
  result.reducedMotion.rightAfter.motion === false &&
  result.reducedMotion.instant;
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
