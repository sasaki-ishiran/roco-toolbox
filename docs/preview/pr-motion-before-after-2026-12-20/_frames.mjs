import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
const files = process.argv.slice(3);
const browser = await chromium.launch();
for (const f of files) {
  const b64 = readFileSync(path.join(dir, f)).toString('base64');
  const page = await browser.newPage({ viewport: { width: 1200, height: 600 } });
  await page.setContent('<canvas id="c"></canvas>');
  const info = await page.evaluate(async (data) => {
    const v = document.createElement('video');
    v.muted = true;
    v.src = 'data:video/webm;base64,' + data;
    await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('video error')); });
    const cols = 6, rows = 3, count = cols * rows;
    const tw = 190, th = Math.round(v.videoWidth ? (v.videoHeight / v.videoWidth) * tw : 260);
    const c = document.getElementById('c');
    c.width = cols * tw; c.height = rows * th;
    const g = c.getContext('2d');
    for (let i = 0; i < count; i++) {
      const t = (v.duration * (i + 0.5)) / count;
      v.currentTime = t;
      await new Promise((res) => { v.onseeked = res; });
      g.drawImage(v, (i % cols) * tw, Math.floor(i / cols) * th, tw, th);
    }
    return { duration: v.duration, w: v.videoWidth, h: v.videoHeight };
  }, b64);
  const out = path.join(dir, 'sheet-' + f.replace(/\.webm$/, '.png'));
  await page.locator('#c').screenshot({ path: out });
  console.log(f, info);
  await page.close();
}
await browser.close();
