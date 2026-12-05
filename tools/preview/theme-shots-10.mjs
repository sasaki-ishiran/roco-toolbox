import { chromium } from 'playwright';
import path from 'node:path';

const root = process.cwd();
const url = 'file://' + path.join(root, '原型/画风切换-全站-10档-2026-12-02.html');
const out = path.join(root, 'docs/preview');
const add = [
  ['editorial', '暗黑刊物'],
  ['gamify', '多巴胺闯关'],
  ['limeclub', '酸柠露营社'],
];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
await page.goto(url);

for (const [id, name] of add) {
  await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), id);
  await page.waitForTimeout(180);
  await page.locator('[data-ann="dashboard-page"]').screenshot({ path: path.join(out, `画风-${name}-看板-390.png`) });
  await page.locator('[data-ann="profile-page"]').screenshot({ path: path.join(out, `画风-${name}-设置-390.png`) });
}

await browser.close();
console.log('done');
