import { chromium } from '@playwright/test';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const ROOT = 'D:/roco-build/wt-lead-1220';
const OUT = join(ROOT, 'docs', 'evidence-1226');
mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE_URL || 'https://test.roco-toolbox.pages.dev/';
const PREFIX = process.env.SHOT_PREFIX || 'pr154-before';
const width = Number(process.env.W || 390);
const height = Number(process.env.H || 844);
const changelogId = JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'changelog.json'), 'utf8')).entries[0].id;
const fixtureBody = readFileSync(join(ROOT, 'src', 'domain', '__fixtures__', 'backup-sample.json'));
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: 'zh-CN' });
const page = await ctx.newPage();
const logs = [];
page.on('console', m => { if (m.type() === 'error') logs.push('console.error: ' + m.text().slice(0, 300)); });
page.on('pageerror', e => logs.push('pageerror: ' + String(e).slice(0, 300)));
await page.addInitScript((arg) => {
  localStorage.clear();
  localStorage.setItem('roco.changelogSeen', arg.changelog);
  for (const s of ['start','dashboard','home','collection','groups','profile','nearby']) localStorage.setItem('roco.tourSeen.' + s, '8');
}, { changelog: changelogId });
await page.goto(BASE.replace(/\/$/, '') + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(1200);
await page.addStyleTag({ content: '#ma-root{display:none!important}' });
const url = 'https://roco-share.invalid/pr154-fixture/backup-sample.json';
await page.route(url, (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { 'Access-Control-Allow-Origin': '*' }, body: fixtureBody }));
await page.evaluate((captureUrl) => {
  window.__rocoPendingShare = { kind: 'capture', name: 'backup-sample.json', url: captureUrl };
  window.dispatchEvent(new Event('roco-share'));
}, url);
await page.waitForTimeout(2000);
const outcome = await page.getByTestId('import-outcome').innerText().catch(() => 'no-outcome');
await page.addStyleTag({ content: '#ma-root{display:none!important}' });
// close any modal left by import/tour
for (const name of ['我知道了', '关闭', '跳过', '完成']) {
  const btn = page.getByRole('button', { name, exact: true });
  if (await btn.count()) { try { await btn.first().click({ timeout: 800 }); await page.waitForTimeout(250); } catch {} }
}
await page.getByRole('button', { name: '收集', exact: true }).click();
await page.waitForTimeout(600);
await page.getByTestId('collection-kind-mothers').click();
await page.waitForTimeout(1000);
for (const name of ['我知道了', '关闭', '跳过', '完成']) {
  const btn = page.getByRole('button', { name, exact: true });
  if (await btn.count()) { try { await btn.first().click({ timeout: 800 }); await page.waitForTimeout(250); } catch {} }
}
await page.addStyleTag({ content: '#ma-root{display:none!important}' });
await page.waitForTimeout(500);
const body = await page.locator('body').innerText();
const info = await page.evaluate(() => ({
  title: document.title,
  bodyTextStart: document.body.innerText.slice(0, 700),
  scrollW: document.documentElement.scrollWidth,
  clientW: document.documentElement.clientWidth,
  bodyScrollW: document.body.scrollWidth,
  motherChainRows: document.querySelectorAll('[data-testid="mother-chain-row"]').length,
  motherGroupTitles: document.querySelectorAll('[data-testid="mother-chain-group-title"]').length,
  hasList: !!document.querySelector('[data-testid="mother-chain-list"]'),
  seeAlso: /开始补|未收集|母本/.test(document.body.innerText),
}));
const shot = join(OUT, `${PREFIX}-${width}.png`);
await page.screenshot({ path: shot, fullPage: false });
writeFileSync(join(OUT, `${PREFIX}-${width}.json`), JSON.stringify({ BASE, outcome, info, logs }, null, 2));
console.log(JSON.stringify({ shot, BASE, outcome, info, logs: logs.slice(0, 8) }, null, 2));
await browser.close();
