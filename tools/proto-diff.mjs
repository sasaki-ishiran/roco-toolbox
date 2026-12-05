/**
 * 原型 vs 实现 对比工具（2026-11-29）
 *
 * 为什么要有：Phase 1 验收时只看了实现截图和文字结构，没拿确认过的原型当基准，
 * 结果「本机采集/私有同步」没删、身份卡少了角色与按钮、采集卡少了历史行——
 * 这些都是肉眼一比就能看出来的。以后 UI 验收必须过这个工具。
 *
 * 2026-11-29 Phase 1.5 升级（原版只做「原型文字前 12 字是否出现在实现里」）：
 *   - 原型里时间 / 数量 / 结果这些值是**样例值**（`11/28 11:28`、`历史 10 条`、`3 待认领`），
 *     实现里是真实值，逐字比对必然对不上 → 改成按锚点声明的验收规则（正则 / 结构 testid）；
 *   - 原型当前状态为空文字的锚点（notice / 收起中的表单 / 展开区）无法比对文字 →
 *     明确标成「跳过」，不计入缺失（报告里单列原因）；
 *   - `--fixture <json>`：用仓库现有 e2e 播种方式（roco-share）注入一份备份，跑「有数据」状态；
 *   - 自动预置「已读教程 / 已读更新日志」，避免首启浮层盖住页面。
 *
 * 用法：
 *   node tools/proto-diff.mjs <原型.html> <实现 URL> --click=我的 [--fixture src/domain/__fixtures__/backup-sample.json] [--out docs/preview/diff]
 *
 * 产出：
 *   1. proto-390.png / impl-390.png        两边同宽全页截图
 *   2. side-by-side.html                   并排打开，肉眼一比
 *   3. report.md                           原型每个 data-ann 锚点的验收规则与结果
 */
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [protoPath, implUrl, ...rest] = process.argv.slice(2);
if (!protoPath || !implUrl) {
  console.error('用法：node tools/proto-diff.mjs <原型.html> <实现 URL> [--click=标签] [--fixture 备份.json] [--out 目录]');
  process.exit(1);
}
const outIdx = rest.indexOf('--out');
const outDir = outIdx >= 0 ? rest[outIdx + 1] : 'docs/preview/diff';
mkdirSync(outDir, { recursive: true });
const fixtureIdx = rest.indexOf('--fixture');
const fixturePath = fixtureIdx >= 0 ? rest[fixtureIdx + 1] : null;

const VIEWPORT = { width: 390, height: 900 };
const CLICK = (rest.find((a) => a.startsWith('--click=')) || '').replace('--click=', '');
const CLICK2 = (rest.find((a) => a.startsWith('--click2=')) || '').replace('--click2=', '');

/**
 * 原型锚点 → 实现验收规则。
 *
 * 通用规则：`text` 里的正则必须命中实现页面可见文字；`testid` 里的 testid 必须存在。
 * 只有原型里是固定文案的锚点才写死文字；数字 / 时间 / 结果这类样例值用正则。
 * 结构型锚点（如角色 chips 行）只校验 testid —— 角色名来自本机数据，不写死。
 */
const ANCHOR_RULES = {
  // 家园 · 母本详情悬浮窗（2026-12-05）
  'home-pair-card': { testid: ['home-pair-card'] },
  'home-pair-mother-clickable': { testid: ['home-pair-mother-clickable'] },
  'home-mother-dialog': { testid: ['home-mother-dialog'] },
  'home-mother-dialog-pair': { testid: ['home-mother-dialog-pair'] },
  'home-mother-dialog-pending': { testid: ['home-mother-dialog-pending'], text: /待补母本/ },
  'home-mother-dialog-close': { testid: ['home-mother-dialog-close'] },
  'mother-sort-bar': { testid: ['mother-sort-bar'] },
  'mother-sort-group': { text: /按蛋组/ },
  'mother-sort-number': { text: /按图鉴号/ },
  'mother-fill-summary': { testid: ['mother-fill-summary'] },
  'mother-chain-list': { testid: ['mother-chain-row'] },
  'egg-group-row': { testid: ['mother-egg-group-row'] },
  'egg-group-label': { testid: ['mother-chain-group-title'] },
  'mother-chain-card': { testid: ['mother-chain-row'] },
  'identity-card': { testid: ['profile-header'], text: /本机模式 · 未登录|已登录/ },
  'identity-avatar': { testid: ['profile-header-avatar'] },
  'identity-name': { testid: ['profile-header-name'], text: /本机模式 · 未登录|已登录/ },
  'identity-register': { text: /注册/ },
  'identity-login': { text: /登录/ },
  'identity-roles': { testid: ['profile-header-roles'] },
  'egg-card': { testid: ['profile-egg-card'], text: /我的蛋仓/ },
  'egg-title': { text: /我的蛋仓/ },
  'egg-badge': { text: /待认领/ },
  'egg-sub': { text: /换蛋 · 蛋仓/ },
  'group-card': { testid: ['profile-group-card'], text: /我的小组/ },
  'group-title': { text: /我的小组/ },
  'group-badge': { text: /待确认/ },
  'group-sub': { text: /换蛋与共享/ },
  'collect-card': { testid: ['profile-collect-card'], text: /采集/, },
  'collect-title': { text: /采集/ },
  'collect-chip': { text: /已停止|采集中|已导入/ },
  'collect-meta': { text: /上次/ },
  'collect-data': { text: /暂无采集记录|已导入|已保存|采集失败/ },
  'collect-history': { testid: ['profile-collect-history'], text: /历史 \d+ 条/ },
  'collect-start': { text: /单次采集/ },
  'near-card': { testid: ['profile-nearby-card'], text: /附近精灵/ },
  'near-title': { text: /附近精灵/ },
  'near-more': { text: /完整列表 ›/ },
  'near-num': { testid: ['profile-nearby-count'], text: /\d+\s*只/ },
  'near-meta': { text: /稀有 \d+ · 目标 \d+ 只/ },
  'near-seg': { text: /战斗 .*跑图/ },
  'near-live': { text: /持续采集/ },
  rows: { testid: ['profile-guide', 'profile-settings-more', 'profile-settings-clear'], text: /新手引导/ },
  'row-guide': { text: /新手引导 .*重看一遍/ },
  'row-export': { text: /导出 \/ 数据来源 .*设置/ },
  'row-stats': { text: /使用统计[\s\S]*已开启/ },
  'row-wipe': { text: /清空本机数据 .*不可撤销/ },
  version: { text: /版本 / },

  // 看板（极简工作室皮肤）2026-12-02
  'tab-nav': { text: /看板[\s\S]*家园[\s\S]*收集[\s\S]*换蛋[\s\S]*我的/ },
  'dashboard-page': { testid: ['dashboard-page'] },
  'target-mode': { testid: ['target-mode'] },
  'dashboard-account-summary': { testid: ['dashboard-account-summary'] },
  'dashboard-target-mode': { testid: ['target-mode-perfect', 'target-mode-medal'] },
  'dashboard-target-help': { testid: ['dashboard-target-help'] },
  'dashboard-target-combinations': { testid: ['dashboard-target-combinations'] },
  'target-grade-dawan': { testid: ['dashboard-target-grade-大婉'] },
  'target-grade-dacu': { testid: ['dashboard-target-grade-大粗'] },
  'target-grade-xiaowan': { testid: ['dashboard-target-grade-小婉'] },
  'target-grade-xiaocu': { testid: ['dashboard-target-grade-小粗'] },
  'dashboard-progress': { text: /种公全收集[\s\S]*母本全收集/ },
  'progress-card-action-stud': { testid: ['progress-card-action-stud'] },
  'progress-card-action-mother': { testid: ['progress-card-action-mother'] },
  'import-addition-card': { text: /本次新增/ },
  'import-result-account': { testid: ['import-result-account'] },
  'import-result-stud': { testid: ['import-result-stud'] },
  'dashboard-action-switch': { testid: ['dashboard-action-switch'] },
  'nest-summary': { testid: ['nest-summary'] },
};

/** 原型当前状态里 text 为空的锚点：没有可比的文字，单列原因、不计缺失。 */
const SKIPPED_ANCHORS = {
  'identity-notice': '原型默认隐藏（notice 为空）',
  'account-form-card': '原型默认收起（卡下表单为空）',
  'row-body': '原型默认收起（展开区为空）',
};

/** 首启 / 教程 / 更新日志都是「盖一层」的浮层：截实现前先按 e2e 的预置口径标已读。 */
function readSeenStorage() {
  const root = process.cwd();
  const entries = [];
  try {
    const tourSource = readFileSync(join(root, 'src', 'ui', 'tour.ts'), 'utf8');
    const matched = tourSource.match(/TOUR_VERSION\s*=\s*'([^']+)'/);
    const version = matched ? matched[1] : '';
    if (version) {
      for (const segment of ['start', 'dashboard', 'collection', 'groups', 'home', 'profile']) {
        entries.push({ name: `roco.tourSeen.${segment}`, value: version });
      }
    }
  } catch {
    // 读不到就不预置；最坏是多一张引导浮层，报告里能看出来
  }
  try {
    const changelog = JSON.parse(readFileSync(join(root, 'src', 'data', 'changelog.json'), 'utf8'));
    const latest = changelog?.entries?.[0]?.id;
    if (latest) entries.push({ name: 'roco.changelogSeen', value: latest });
  } catch {
    // 同上
  }
  return entries;
}
const SEEN_STORAGE = readSeenStorage();

const browser = await chromium.launch();

/** 用 e2e 同一条「壳内采集」路径注入备份：route 掉分享地址 → 派发 roco-share 事件。 */
async function seedFixture(page, file) {
  const body = readFileSync(resolve(file));
  const url = `https://roco-share.invalid/proto-diff/${Date.now()}.json`;
  await page.route(url, (route) =>
    route.fulfill({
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
    { captureUrl: url, fileName: 'proto-diff-fixture.json' },
  );
  await page
    .waitForFunction(() => document.body.innerText.includes('已保存到本机'), null, {
      timeout: 30_000,
    })
    .catch(() => console.log('  (fixture 播种未等到「已保存到本机」，继续截图)'));
  await page.waitForTimeout(800);
}

async function shoot(url, file, { seed = null } = {}) {
  // 原型是给人看的桌面页（手机壳 + 右侧标注栏），390 视口会把手机挤出屏幕
  // → 原型用宽视口渲染，再只截 `#phone` 这一列；实现是本应用的 390 页面。
  const isProto = /\.html?(?:$|\?)/.test(url) || url.startsWith('file:');
  const ctx = await browser.newContext({
    viewport: isProto ? { width: 1280, height: 1000 } : VIEWPORT,
    deviceScaleFactor: 2,
  });
  if (SEEN_STORAGE.length > 0) {
    await ctx.addInitScript((items) => {
      for (const item of items) window.localStorage.setItem(item.name, item.value);
    }, SEEN_STORAGE);
  }
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'networkidle' }).catch(() => {});
  await page.waitForTimeout(1800);
  if (seed) await seedFixture(page, seed);
  if (CLICK) {
    try {
      await page.getByText(CLICK, { exact: false }).first().click({ timeout: 3000 });
      await page.waitForTimeout(1200);
    } catch {
      console.log('  (click failed, screenshot current page)');
    }
  }
  if (CLICK2) {
    try {
      await page.getByText(CLICK2, { exact: false }).first().click({ timeout: 3000 });
      await page.waitForTimeout(1200);
    } catch {
      console.log('  (click2 failed, screenshot current page)');
    }
  }
  // 把可滚动容器展开，拍全页（原型是内部滚动，不是 body 滚动）
  await page.evaluate(() => {
    // dev 模式会注入标注工具（#roco-annotate-host）：它不属于页面，截图前摘掉
    document.getElementById('roco-annotate-host')?.remove();
    for (const el of document.querySelectorAll('*')) {
      const cs = getComputedStyle(el);
      if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 8) {
        el.style.height = 'auto';
        el.style.maxHeight = 'none';
        el.style.overflow = 'visible';
      }
    }
    if (document.body) document.body.style.overflow = 'visible';
    // 原型是「手机壳 + 内部滚动」：把壳撑开、内部滚动改静态，只截手机这一列（不带标注工具栏）
    const phone = document.querySelector('#phone');
    if (phone) {
      for (const chrome of document.querySelectorAll('.topbar, .side')) {
        chrome.remove();
      }
      phone.style.height = 'auto';
      phone.style.overflow = 'visible';
      const chrome = phone.querySelector('.chrome');
      if (chrome) chrome.style.position = 'static';
      const scroll = phone.querySelector('.scroll');
      if (scroll) {
        scroll.style.position = 'static';
        scroll.style.height = 'auto';
        scroll.style.maxHeight = 'none';
        scroll.style.overflow = 'visible';
      }
      const wrap = phone.closest('.phone-wrap');
      if (wrap) {
        wrap.style.padding = '0';
        wrap.style.display = 'block';
      }
      const center = phone.closest('.center');
      if (center) {
        center.style.display = 'block';
        center.style.padding = '0';
        center.style.overflow = 'visible';
      }
      const shell = phone.closest('.shell');
      if (shell) {
        shell.style.display = 'block';
        shell.style.height = 'auto';
      }
    }
  });
  await page.waitForTimeout(400);
  const phoneEl = await page.$('#phone');
  if (phoneEl) await phoneEl.screenshot({ path: resolve(outDir, file) });
  else await page.screenshot({ path: resolve(outDir, file), fullPage: true });
  const collected = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('[data-ann]')) {
      out.push({
        ann: el.getAttribute('data-ann'),
        text: (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40),
      });
    }
    const testids = new Set();
    for (const el of document.querySelectorAll('[data-testid]')) testids.add(el.getAttribute('data-testid'));
    return {
      anchors: out,
      testids: [...testids],
      text: (document.body.innerText || '').replace(/\s+/g, ' '),
    };
  });
  await ctx.close();
  return collected;
}

const proto = await shoot(pathToFileURL(resolve(protoPath)).href, 'proto-390.png');
const impl = await shoot(implUrl, 'impl-390.png', { seed: fixturePath });

const implText = impl.text || '';
const testidSet = new Set(impl.testids);
const rows = proto.anchors.map((anchor) => {
  if (SKIPPED_ANCHORS[anchor.ann]) {
    return { ann: anchor.ann, text: anchor.text, rule: `跳过：${SKIPPED_ANCHORS[anchor.ann]}`, hit: true, skipped: true };
  }
  const rule = ANCHOR_RULES[anchor.ann];
  if (!rule) {
    // 新锚点没有登记规则：退回「原型文字前 12 字（数字归一）」命中，至少不放水
    const key = anchor.text.slice(0, 12).replace(/\d+/g, '#');
    const hit = key.length > 0 && implText.replace(/\d+/g, '#').includes(key);
    return { ann: anchor.ann, text: anchor.text, rule: '未登记规则（退回文字包含）', hit };
  }
  const parts = [];
  let hit = true;
  for (const id of rule.testid || []) {
    const found = testidSet.has(id);
    parts.push(`${found ? '有' : '缺'} [data-testid=${id}]`);
    if (!found) hit = false;
  }
  if (rule.text) {
    const found = rule.text.test(implText);
    parts.push(`${found ? '命中' : '未命中'} ${rule.text}`);
    if (!found) hit = false;
  }
  return { ann: anchor.ann, text: anchor.text, rule: parts.join('；'), hit };
});

const skipped = rows.filter((r) => r.skipped);
const checked = rows.filter((r) => !r.skipped);
const missing = checked.filter((r) => !r.hit);

const report = [
  `# 原型 vs 实现 对比（${new Date().toLocaleString('zh-CN')}）`,
  '',
  `- 原型：\`${protoPath}\``,
  `- 实现：${implUrl}${fixturePath ? `（已播种 \`${fixturePath}\`）` : '（无数据状态）'}`,
  `- 宽度：390（deviceScaleFactor 2）`,
  '',
  '## 汇总',
  '',
  `- 原型锚点 ${rows.length} 个：可文本/结构比对 ${checked.length} 个，**缺失 ${missing.length} 个**，跳过 ${skipped.length} 个（原型当前状态为空文字）`,
  '',
  '## 逐项对齐表',
  '',
  '| data-ann | 原型文字 | 实现验收规则 | 结果 |',
  '| --- | --- | --- | --- |',
  ...rows.map(
    (r) => `| \`${r.ann}\` | ${(r.text || '(空)').replace(/\|/g, '\\|')} | ${r.rule} | ${r.skipped ? '跳过' : r.hit ? '✓' : '✗ 缺失'} |`,
  ),
  '',
  missing.length
    ? '## 缺失/不一致\n\n' + missing.map((r) => `- \`${r.ann}\`：${r.rule}`).join('\n')
    : '## 缺失：无',
  '',
  '> 文本命中只说明「有这几个字 / 结构在」；卡片布局、背景、按钮是否同排仍需看并排图：`side-by-side.html`',
  '',
].join('\n');
writeFileSync(resolve(outDir, 'report.md'), report, 'utf8');

writeFileSync(
  resolve(outDir, 'side-by-side.html'),
  `<!doctype html><meta charset="utf-8"><title>原型 vs 实现</title>
<style>body{margin:0;font:13px -apple-system,"PingFang SC",sans-serif;background:#0f172a;color:#e2e8f0}
.wrap{display:flex;gap:12px;padding:12px}.col{flex:1;min-width:0}
h2{font-size:13px;margin:0 0 6px;color:#94a3b8}img{width:100%;display:block;border-radius:8px;background:#fff}</style>
<div class="wrap">
  <div class="col"><h2>原型（${basename(protoPath)}）</h2><img src="proto-390.png"></div>
  <div class="col"><h2>实现（${implUrl}）${fixturePath ? ' · 有数据' : ' · 无数据'}</h2><img src="impl-390.png"></div>
</div>`,
  'utf8',
);

await browser.close();
console.log(
  `原型锚点 ${rows.length} 个：可比 ${checked.length} 个，缺失 ${missing.length} 个，跳过 ${skipped.length} 个`,
);
if (missing.length) for (const m of missing) console.log(`  ✗ ${m.ann}：${m.rule}`);
console.log(`产出：${outDir}/proto-390.png、impl-390.png、side-by-side.html、report.md`);
