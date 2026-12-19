import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const base = process.argv[2];
const outDir = process.argv[3];
const tmp = path.resolve('_video-tmp-stack');
mkdirSync(outDir, { recursive: true });
mkdirSync(tmp, { recursive: true });
const browser = await chromium.launch();
const errors = [];
for (const on of ['0', '1']) {
  const tag = on === '1' ? 'after' : 'before';
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, recordVideo: { dir: tmp, size: { width: 390, height: 844 } } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base + '?on=' + on, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(outDir, `${tag}-stack-primitive-top-390.png`) });
  for (let i = 0; i < 26; i++) {
    await page.mouse.wheel(0, 180);
    await page.waitForTimeout(90);
  }
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, `${tag}-stack-primitive-mid-390.png`) });
  const v = page.video();
  await ctx.close();
  await v.saveAs(path.join(outDir, `${tag}-stack-primitive-390.webm`));
  console.log('done', tag);
}
console.log('errors=', JSON.stringify(errors));
await browser.close();
