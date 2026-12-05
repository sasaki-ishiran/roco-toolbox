import { chromium } from 'playwright';
import path from 'node:path';

const root = process.cwd();
const url = 'file://' + path.join(root, '原型/画风切换-全站-2026-12-02.html');
const out = path.join(root, 'docs/preview');
const themes = ['native','calm','waylight','hera','studio','pureai','paper'];
const names = {native:'原生',calm:'柔光治愈',waylight:'雾蓝寻光',hera:'纯净画廊',studio:'极简工作室',pureai:'纯净轻灰',paper:'磨砂收纳'};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
await page.goto(url);

for (const t of themes) {
  await page.evaluate((th) => document.documentElement.setAttribute('data-theme', th), t);
  await page.waitForTimeout(150);
  await page.locator('[data-ann="dashboard-page"]').screenshot({ path: path.join(out, `画风-${names[t]}-看板-390.png`) });
}

for (const t of ['native','studio','waylight']) {
  await page.evaluate((th) => document.documentElement.setAttribute('data-theme', th), t);
  await page.waitForTimeout(150);
  await page.locator('[data-ann="profile-page"]').screenshot({ path: path.join(out, `画风-${names[t]}-设置-390.png`) });
}

await browser.close();
console.log('done');
