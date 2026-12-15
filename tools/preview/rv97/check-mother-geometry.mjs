#!/usr/bin/env node
/** RV-97/102 母本卡几何断言：标题整行对齐、不溢出，3 卡组无空列。 */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = process.env.RV97_BASE ?? 'http://localhost:5245';
const OUT = 'docs/preview/rv97-mother-geometry-2026-12-16';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
let failed = false;
for (const [width, height] of [[390, 844], [844, 390], [1180, 820], [1280, 800]]) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
  await page.goto(`${BASE}/docs/preview/rv97-mother-geometry-2026-12-16/index.html`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="mother-chain-group-title"]');
  await page.waitForTimeout(1500);
  const result = await page.evaluate(() => {
    const sections = [...document.querySelectorAll('[data-testid^="mother-chain-group-"]')]
      .filter((el) => /^mother-chain-group-\d+$/.test(el.getAttribute('data-testid') ?? ''));
    const issues = [];
    const rows = [];
    for (const section of sections) {
      const id = section.getAttribute('data-testid');
      const title = section.querySelector('[data-testid="mother-chain-group-title"]');
      const list = section.querySelector('ul');
      const cards = [...section.querySelectorAll('[data-testid="mother-chain-row"] article')];
      if (!title || !list || !cards.length) continue;
      const sr = section.getBoundingClientRect();
      const tr = title.getBoundingClientRect();
      const lr = list.getBoundingClientRect();
      const cr = cards[0].getBoundingClientRect();
      const widths = cards.map((card) => card.getBoundingClientRect().width);
      const minWidth = Math.min(...widths);
      const lastRight = Math.max(...cards.map((card) => card.getBoundingClientRect().right));
      if (tr.right > sr.right + 1) issues.push(`${id}: title right overflow ${(tr.right - sr.right).toFixed(2)}`);
      if (Math.abs(tr.left - cr.left) > 1) issues.push(`${id}: title left ${tr.left.toFixed(2)} vs card left ${cr.left.toFixed(2)}`);
      if (tr.bottom > cr.top + 1) issues.push(`${id}: title not above cards (${tr.bottom.toFixed(2)} > ${cr.top.toFixed(2)})`);
      if (minWidth < 44) issues.push(`${id}: min card width ${minWidth.toFixed(2)} < 44`);
      if (id === 'mother-chain-group-2' && Math.abs(lastRight - (lr.right - 8)) > 1) {
        issues.push(`${id}: 3-card row right gap ${((lr.right - 8) - lastRight).toFixed(2)}`);
      }
      // RV-106：卡内可见文本节点两两检测，宽/高均 >2px 即算重叠
      const textRects = [];
      for (const card of cards) {
        const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const text = node.textContent?.trim() ?? '';
          if (!text) continue;
          const parent = node.parentElement;
          if (!parent) continue;
          if (parent.closest('[aria-hidden="true"]')) continue;
          const style = getComputedStyle(parent);
          if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          const rect = range.getBoundingClientRect();
          if (rect.width <= 2 || rect.height <= 2) continue;
          textRects.push({ text: text.slice(0, 16), left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
        }
      }
      let overlapPairs = 0;
      for (let i = 0; i < textRects.length; i += 1) {
        for (let j = i + 1; j < textRects.length; j += 1) {
          const a = textRects[i];
          const b = textRects[j];
          const overlapW = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const overlapH = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (overlapW > 2 && overlapH > 2) {
            overlapPairs += 1;
            if (overlapPairs <= 3) issues.push(`${id}: text overlap "${a.text}" x "${b.text}" (${overlapW.toFixed(1)}x${overlapH.toFixed(1)})`);
          }
        }
      }
      rows.push({ id, cards: cards.length, minWidth: Number(minWidth.toFixed(2)), gap: Number(((lr.right - 8) - lastRight).toFixed(2)), overlapPairs });
    }
    return { issues, rows };
  });
  if (result.issues.length) failed = true;
  console.log(`${width}x${height}: ${result.issues.length ? result.issues.join('; ') : 'OK'} ${JSON.stringify(result.rows)}`);
  await page.screenshot({ path: `${OUT}/${width}x${height}-mother.png`, fullPage: true });
  await page.close();
}
await browser.close();
if (failed) process.exitCode = 1;
