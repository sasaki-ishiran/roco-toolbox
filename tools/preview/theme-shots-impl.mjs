import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const APP = process.env.APP_URL || 'http://127.0.0.1:5199/';
const OUT = path.join(root, 'docs/preview');
const fixturePath = process.env.FIXTURE || path.join(root, 'src/domain/__fixtures__/backup-sample.json');
const themes = [
  ['editorial', '暗黑刊物'],
  ['gamify', '多巴胺闯关'],
  ['limeclub', '酸柠露营社'],
];

const tour = readFileSync(path.join(root, 'src/ui/tour.ts'), 'utf8');
const version = (tour.match(/TOUR_VERSION\s*=\s*'([^']+)'/) || [])[1] || '';
const seen = ['start', 'dashboard', 'collection', 'groups', 'home', 'profile'].map((s) => ({
  name: `roco.tourSeen.${s}`,
  value: version,
}));
const changelog = JSON.parse(readFileSync(path.join(root, 'src/data/changelog.json'), 'utf8'));
seen.push({ name: 'roco.changelogSeen', value: changelog.entries[0].id });

const browser = await chromium.launch();
const errors = [];
const checks = [];

async function seed(page) {
  const body = readFileSync(fixturePath);
  const url = `https://roco-share.invalid/theme-shot/${Date.now()}.json`;
  await page.route(url, (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/octet-stream',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body,
    }),
  );
  await page.evaluate(
    ({ captureUrl, fileName }) => {
      window.__rocoPendingShare = { kind: 'capture', name: fileName, url: captureUrl };
      window.dispatchEvent(new Event('roco-share'));
    },
    { captureUrl: url, fileName: 'theme-fixture.json' },
  );
  await page
    .waitForFunction(() => document.body.innerText.includes('已保存到本机'), null, { timeout: 30000 })
    .catch(() => console.log('  (播种未等到「已保存到本机」，继续截图)'));
  await page.waitForTimeout(1000);
}

for (const [id, name] of themes) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await ctx.addInitScript(
    ({ entries, theme }) => {
      for (const e of entries) window.localStorage.setItem(e.name, e.value);
      window.localStorage.setItem('roco.theme', theme);
    },
    { entries: seen, theme: id },
  );
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${id}: ${String(e)}`));
  await page.goto(APP, { waitUntil: 'networkidle' }).catch(() => {});
  await page.waitForTimeout(1400);
  await seed(page);
  await page.waitForTimeout(600);

  const applied = await page.evaluate(() => ({
    attr: document.documentElement.getAttribute('data-theme'),
    stored: window.localStorage.getItem('roco.theme'),
  }));
  checks.push({ id, applied });

  await page.getByRole('button', { name: '看板', exact: true }).first().click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(OUT, `实机2-${name}-看板-390.png`) });
  await page.getByRole('button', { name: '收集', exact: true }).first().click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUT, `实机2-${name}-收集-390.png`) });
  await page.getByRole('button', { name: '我的', exact: true }).first().click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(OUT, `实机2-${name}-我的-390.png`) });
  await page.getByText('外观画风', { exact: false }).first().click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, `实机2-${name}-画风弹层-390.png`) });

  const optionCount = await page.locator('[data-testid^="theme-option-"]').count();
  const dialogScroll = await page.evaluate(() => {
    const box = document.querySelector('[data-testid="theme-options"]')?.parentElement;
    return box ? { clientHeight: box.clientHeight, scrollHeight: box.scrollHeight } : null;
  });
  checks.push({ id, optionCount, dialogScroll });
  await ctx.close();
}

// 切档立刻生效：从暗黑刊物的弹层里点「酸柠露营社」
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await ctx.addInitScript((entries) => {
  for (const e of entries) window.localStorage.setItem(e.name, e.value);
  window.localStorage.setItem('roco.theme', 'editorial');
}, seen);
const page = await ctx.newPage();
await page.goto(APP, { waitUntil: 'networkidle' }).catch(() => {});
await page.waitForTimeout(1400);
await page.getByRole('button', { name: '我的', exact: true }).first().click();
await page.waitForTimeout(700);
await page.getByText('外观画风', { exact: false }).first().click();
await page.waitForTimeout(500);
await page.getByTestId('theme-option-limeclub').click();
await page.waitForTimeout(700);
const afterSwitch = await page.evaluate(() => ({
  attr: document.documentElement.getAttribute('data-theme'),
  stored: window.localStorage.getItem('roco.theme'),
  rowText: document.body.innerText.includes('外观画风 酸柠露营社'),
}));
await page.screenshot({ path: path.join(OUT, '实机2-切到酸柠-弹层-390.png') });
checks.push({ switched: afterSwitch });
await ctx.close();

await browser.close();
console.log(JSON.stringify({ checks, errors }, null, 2));
