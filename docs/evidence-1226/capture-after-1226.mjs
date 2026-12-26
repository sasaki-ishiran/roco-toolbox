import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const ROOT = 'D:/roco-build/wt-test-pr20-1226';
const OUT = join(ROOT, 'docs', 'evidence-1226');
const BASE = 'https://test.roco-toolbox.pages.dev/';
const changelogId = JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'changelog.json'), 'utf8')).entries[0].id;
const fixtureBody = readFileSync(join(ROOT, 'src', 'domain', '__fixtures__', 'backup-sample.json'));
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'zh-CN' });
const page = await ctx.newPage();
const consoleErrors = [];
page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
page.on('pageerror', e => consoleErrors.push('pageerror: ' + String(e).slice(0, 300)));
await page.addInitScript((arg) => {
  localStorage.clear();
  localStorage.setItem('roco.changelogSeen', arg.changelog);
  for (const s of ['start','dashboard','home','collection','groups','profile','nearby']) localStorage.setItem('roco.tourSeen.' + s, '8');
}, { changelog: changelogId });
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(1200);
await page.addStyleTag({ content: '#ma-root{display:none!important}' });
const fixtureUrl = 'https://roco-share.invalid/after-deploy/backup-sample.json';
await page.route(fixtureUrl, (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { 'Access-Control-Allow-Origin': '*' }, body: fixtureBody }));
await page.evaluate((url) => { window.__rocoPendingShare = { kind: 'capture', name: 'backup-sample.json', url }; window.dispatchEvent(new Event('roco-share')); }, fixtureUrl);
await page.waitForTimeout(1800);
const outcome = await page.getByTestId('import-outcome').innerText().catch(() => 'no-outcome');
await page.addStyleTag({ content: '#ma-root{display:none!important}' });
for (const name of ['我知道了','关闭','跳过','完成']) {
  const btn = page.getByRole('button', { name, exact: true });
  if (await btn.count()) { try { await btn.first().click({ timeout: 600 }); await page.waitForTimeout(200); } catch {} }
}
const shot = async (name) => page.screenshot({ path: join(OUT, name), fullPage: false });
const info = { base: BASE, outcome, steps: {} };

await page.getByRole('button', { name: '收集', exact: true }).click();
await page.waitForTimeout(600);
await page.getByTestId('collection-kind-mothers').click();
await page.waitForTimeout(900);
await shot('after-mother-390.png');
info.steps.mothers = await page.evaluate(() => ({
  text: document.body.innerText.slice(0, 420),
  rows: document.querySelectorAll('[data-testid="mother-chain-row"]').length,
  groupTitles: document.querySelectorAll('[data-testid="mother-chain-group-title"]').length,
  hasList: !!document.querySelector('[data-testid="mother-chain-list"]'),
  scrollW: document.documentElement.scrollWidth,
  clientW: document.documentElement.clientWidth,
}));

await page.getByTestId('collection-kind-pokedex').click();
await page.waitForTimeout(900);
await shot('after-pokedex-list-390.png');
info.steps.pokedexList = await page.evaluate(() => ({
  cards: document.querySelectorAll('[data-testid^="pokedex-card-"]').length,
  progress: document.querySelector('[data-testid="pokedex-progress"]')?.textContent ?? null,
  toolbar: document.querySelector('[data-testid="pokedex-list-toolbar"]')?.textContent ?? null,
  attribution: document.querySelector('[data-testid="pokedex-attribution"]')?.textContent ?? null,
  scrollW: document.documentElement.scrollWidth,
  clientW: document.documentElement.clientWidth,
  bodyTextStart: document.body.innerText.slice(0, 600),
}));

const firstCard = page.locator('[data-testid^="pokedex-card-"]').first();
info.steps.firstCardTestId = await firstCard.getAttribute('data-testid');
await firstCard.click();
await page.waitForTimeout(700);
await shot('after-pokedex-detail-390.png');
info.steps.pokedexDetail = await page.evaluate(() => ({
  hasDetail: !!document.querySelector('[data-testid="pokedex-detail"]'),
  stats: document.querySelectorAll('[data-testid^="pokedex-stat-"]').length,
  hasBack: !!document.querySelector('[data-testid="pokedex-detail-back"]'),
  hasGoNest: !!document.querySelector('[data-testid="pokedex-go-nest"]'),
  hasGoGroups: !!document.querySelector('[data-testid="pokedex-go-groups"]'),
  textStart: document.body.innerText.slice(0, 500),
  scrollW: document.documentElement.scrollWidth,
  clientW: document.documentElement.clientWidth,
}));
await page.getByTestId('pokedex-detail-back').click();
await page.waitForTimeout(500);
await page.getByTestId('pokedex-open-filters').click();
await page.waitForTimeout(500);
await shot('after-pokedex-filter-390.png');
info.steps.pokedexFilter = await page.evaluate(() => ({
  hasFilter: !!document.querySelector('[data-testid="pokedex-filter-page"]'),
  hasSearch: !!document.querySelector('[data-testid="pokedex-search"]'),
  hasAdvanced: !!document.querySelector('[data-testid="pokedex-advanced-toggle"]'),
  textStart: document.body.innerText.slice(0, 600),
  scrollW: document.documentElement.scrollWidth,
  clientW: document.documentElement.clientWidth,
}));
await page.getByTestId('pokedex-search').fill('喵');
await page.waitForTimeout(700);
info.steps.pokedexSearch = await page.evaluate(() => ({
  text: document.body.innerText.slice(0, 500),
  hasDone: !!document.querySelector('[data-testid="pokedex-filter-done"]'),
}));
await page.getByTestId('pokedex-filter-done').click().catch(() => {});
await page.waitForTimeout(600);
info.steps.pokedexAfterSearch = await page.evaluate(() => ({
  cards: document.querySelectorAll('[data-testid^="pokedex-card-"]').length,
  progress: document.querySelector('[data-testid="pokedex-progress"]')?.textContent ?? null,
}));
info.consoleErrors = consoleErrors;
writeFileSync(join(OUT, 'after-deploy-check-390.json'), JSON.stringify(info, null, 2));
console.log(JSON.stringify(info, null, 2));
await browser.close();
