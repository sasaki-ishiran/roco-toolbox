#!/usr/bin/env node
/**
 * 网页发版唯一入口（防复发，2026-11-10 正式站被误顶事故后新增）。
 *
 * 约定（重要）：
 *   1. 正式站（--branch main）只读：只有用户明确说「放量 / 发正式」时才允许部署，
 *      并且显式带 --approve-production 和 --expect-commit <完整提交 SHA>。
 *   2. 部署前必须打印并核对 bundle 文件名与 SHA-256；可加 --expect-hash 做严格比对。
 *   3. 已下线功能的文案（如「收集计划」）不允许出现在任何通道的 bundle 里；
 *      凡是主线功能不该进正式的，都在这里加一条断言，不要靠记忆。
 *   4. 任何一条断言不通过，脚本以非 0 退出，不会调用 wrangler。
 *
 * 用法：
 *   node scripts/deploy-web.mjs --branch test
 *   node scripts/deploy-web.mjs --branch test --annotator      # 显式要求带标注工具（test 默认即要求）
 *   node scripts/deploy-web.mjs --branch test --no-annotator   # 例外：这次 test 不带标注工具
 *   node scripts/deploy-web.mjs --branch main --approve-production --expect-commit <commit-sha>
 *   node scripts/deploy-web.mjs --branch main --approve-production --expect-commit <commit-sha> --dry-run
 *   node scripts/deploy-web.mjs --branch main --approve-production --expect-commit <commit-sha> --expect-hash <sha256>
 *
 * 标注工具（S22，2026-12-06）：test 通道默认要求产物里有标注工具，正式站（main）反过来
 * 断言产物里一处都不能有 —— 带 `VITE_ANNOTATOR=1` 的构建只能发 test。
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { reportChecklists } from '../tools/checklist-freshness.mjs';
import { checkReleaseCommit, readExpectedCommit } from '../tools/release-commit.mjs';
import { checkBacklog, formatBacklogSummary } from '../tools/check-backlog.mjs';

const ROOT = process.cwd();
const PROJECT = 'roco-toolbox';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const DIST = resolve(ROOT, value('--dist') ?? 'dist');
const branch = value('--branch');
const dryRun = flag('--dry-run');
const approveProduction = flag('--approve-production');
const allowBehindTest = flag('--allow-behind-test');
const expectHash = value('--expect-hash');
const annotatorFlag = flag('--annotator');
const noAnnotator = flag('--no-annotator');
if (allowBehindTest) {
  console.warn('[提示] --allow-behind-test 已不再需要：正式发版只看 release 血缘，落后 test 只警告（2026-12-06 起）。');
}

const fail = (message) => {
  console.error(`\n[发版中止] ${message}\n`);
  process.exit(1);
};

if (branch !== 'test' && branch !== 'main') {
  fail('必须显式指定 --branch test 或 --branch main（不带默认值，避免误发正式）。');
}
if (branch === 'main' && !approveProduction) {
  fail('正式站只读：没有用户明确的「放量 / 发正式」指令时，不允许部署 main。\n' +
    '确认要发时重新执行并加 --approve-production。');
}
const releaseChecks = branch === 'main' ? checkReleaseCommit(ROOT, readExpectedCommit(args)) : [];
const releaseProblems = releaseChecks.filter((check) => !check.ok);
if (releaseProblems.length) fail(releaseProblems.map((check) => check.detail).join('\n'));
if (!existsSync(join(DIST, 'index.html'))) {
  fail('dist/index.html 不存在，先跑 npm run build。');
}

if (annotatorFlag && noAnnotator) {
  fail('--annotator 与 --no-annotator 不能同时出现。');
}
if (branch === 'main' && annotatorFlag) {
  fail('正式站禁止注入标注工具：main 通道不接受 --annotator。');
}
// test 通道默认要求带标注工具（VITE_ANNOTATOR=1 构建），--no-annotator 是给排障留的逃生阀
const wantAnnotator = branch === 'test' && !noAnnotator;

const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const bundleRel = (html.match(/\/assets\/(index-[A-Za-z0-9_-]+\.js)/) || [])[1];
if (!bundleRel) fail('dist/index.html 里找不到 /assets/index-*.js，构建产物不完整。');

const bundlePath = join(DIST, 'assets', bundleRel);
if (!existsSync(bundlePath)) fail(`找不到构建产物 ${bundlePath}。`);

const bundle = readFileSync(bundlePath);
const hash = createHash('sha256').update(bundle).digest('hex');
const assetsDir = join(DIST, 'assets');
const allJsText = existsSync(assetsDir)
  ? readdirSync(assetsDir)
      .filter((f) => f.endsWith('.js'))
      .map((f) => readFileSync(join(assetsDir, f), 'utf8'))
      .join('\n')
  : bundle.toString('utf8');

/**
 * 必需字符串断言（扫描全部 dist/assets/*.js，兼容按需懒加载拆分后的子 chunk）
 * 最近核对：2026-12-27
 * 核对方式：`rg -n "RocoServer|收集计划" src/ functions/`
 * 下次核对：切服桥或下线功能文案变更后，或每季度
 */
const checks = [
  { name: '切服桥 RocoServer', ok: allJsText.includes('RocoServer'), need: true },
  // 收集计划已下线（2026-11-17 起 test 线不再带该功能），两个通道都不应再出现这四个字
  { name: '已下线的「收集计划」文案', ok: !allJsText.includes('收集计划'), need: true },
];

/**
 * 测试站注入标记（S10 mobile-annotator 的稳定字面量，minify 不会改字符串）
 * 最近核对：2026-12-08
 * 核对方式：`rg -n "MobileAnnotator|roco.annot.test.v1|ma-root" tools/annotator src/`
 * 下次核对：注入模块改名/升级后，或每季度
 */
const ANNOTATOR_MARKERS = ['MobileAnnotator', 'roco.annot.test.v1', 'ma-root'];

/** 扫整个产物目录，返回命中标注工具的文件与命中标记（Grep 范围只到 js/html/css）。 */
function scanAnnotator(dir) {
  const hits = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(js|mjs|html|css)$/i.test(entry.name)) continue;
      const content = readFileSync(full, 'utf8');
      const found = ANNOTATOR_MARKERS.filter((marker) => content.includes(marker));
      if (found.length) {
        hits.push({ file: relative(dir, full).split(sep).join('/'), markers: found });
      }
    }
  };
  walk(dir);
  return hits;
}

const annotatorHits = scanAnnotator(DIST);
const annotatorFiles = annotatorHits.map((hit) => hit.file);

// 正式清单校验（2026-11-11）：清单跟着 dist 一起发，所以每次发正式都必须确认
// 两份清单存在、可解析、版本一致，且 apkUrl 只指向正式下载源（不能混内测/测试站）。
// 2026-12-06 起允许第二个正式源：用户自己的服务器 https://xbzs.fun（实测比 Pages 快 7~20 倍），
// 同一个固定名包，不是内测位置；内测站与 /internal/ 依然拒绝。
/**
 * 正式 APK 地址白名单（允许发 main 的下载源；内测站 / internal 仍拒绝）
 * 最近核对：2026-12-08
 * 核对方式：`rg -n "roco-toolbox-latest.apk" docs/发版与更新规范.md public/ scripts/`
 * 下次核对：下载站或正式源变更后，或每季度
 */
const PROD_APK_URLS = [
  'https://roco-toolbox-downloads.pages.dev/android/roco-toolbox-latest.apk',
  'https://xbzs.fun/dl/android/roco-toolbox-latest.apk',
];
const PROD_APK_HINT = `允许的正式地址：${PROD_APK_URLS.join('、')}`;

/**
 * deploy-web 的硬编码清单汇总（启动时检查新鲜度与路径；见 docs/流程/闸门检查.md「清单维护」）
 * 最近核对：2026-12-08
 */
const CHECKLISTS = [
  {
    name: '必需字符串断言',
    checkedAt: '2026-12-08',
    items: [{ text: 'RocoServer' }, { text: '收集计划' }],
  },
  {
    name: '测试站注入标记',
    checkedAt: '2026-12-08',
    items: ANNOTATOR_MARKERS.map((text) => ({ text })),
  },
  { name: '正式 APK 地址白名单', checkedAt: '2026-12-08', items: PROD_APK_URLS },
  {
    name: '正式清单源文件',
    checkedAt: '2026-12-08',
    items: ['public/android/version.json', 'public/android/version-18.json'],
  },
];
const freshness = reportChecklists(CHECKLISTS, { strict: flag('--strict'), root: ROOT });
if (freshness.shouldExit) fail('清单有过期项（--strict）');
const backlogResult = checkBacklog({ root: ROOT, strict: branch === 'main' });
const manifestProblems = [];
const manifestInfo = [];
if (branch === 'main') {
  for (const name of ['version.json', 'version-18.json']) {
    const file = join(DIST, 'android', name);
    if (!existsSync(file)) {
      manifestProblems.push(`缺少正式清单 dist/android/${name}`);
      continue;
    }
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      manifestProblems.push(`dist/android/${name} 不是合法 JSON：${error.message}`);
      continue;
    }
    if (!Number.isInteger(manifest.versionCode)
      || typeof manifest.versionName !== 'string'
      || typeof manifest.apkUrl !== 'string') {
      manifestProblems.push(`dist/android/${name} 缺少 versionCode / versionName / apkUrl`);
      continue;
    }
    if (!PROD_APK_URLS.includes(manifest.apkUrl)) {
      const isInternal = /test\.roco-toolbox\.pages\.dev|\/internal\//i.test(manifest.apkUrl);
      manifestProblems.push(
        isInternal
          ? `dist/android/${name} 的 apkUrl 指向内测：${manifest.apkUrl}（${PROD_APK_HINT}）`
          : `dist/android/${name} 的 apkUrl 不是正式包：${manifest.apkUrl}（${PROD_APK_HINT}）`,
      );
    }
    manifestInfo.push({
      name,
      versionName: manifest.versionName,
      versionCode: manifest.versionCode,
      apkUrl: manifest.apkUrl,
    });
  }
  if (manifestInfo.length === 2) {
    const [first, second] = manifestInfo;
    if (first.versionCode !== second.versionCode
      || first.versionName !== second.versionName
      || first.apkUrl !== second.apkUrl) {
      manifestProblems.push('version.json 与 version-18.json 不一致（版本号或 apkUrl）');
    }
  }
}

console.log('=== 网页发版检查 ===');
console.log(`目标分支 : ${branch}${dryRun ? '（演练，不部署）' : ''}`);
console.log(`产物目录 : ${DIST}`);
console.log(`bundle   : ${bundleRel}`);
console.log(`SHA-256  : ${hash}`);
console.log(`大小     : ${bundle.length} 字节`);

// 构建源（2026-11-28 事故后新增）：2026-11-28 用落后的 release 构建发版，
// 一次把 test 的 117 个提交从线上回退，所以这里必须把「这份产物是哪次提交构建的、
// 相对 test / release 领先落后多少」打出来，发版人不看也得看见。
const git = (gitArgs) => {
  try {
    return execFileSync('git', gitArgs, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
};
const headSha = git(['rev-parse', '--short', 'HEAD']);
const headBranch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
if (headSha) {
  console.log('--- 构建源 ---');
  for (const check of releaseChecks) console.log('✓ ' + check.detail);
  // 注意：这里读的是**当前工作目录**的 git 状态。用 `--dist` 指向别的 worktree 构建的
  // 产物时，两者可能不是同一份代码——要在与 dist 同一个 worktree 里执行本脚本，
  // 否则这段数字只代表 cwd，不代表产物（2026-11-28 踩过：在主仓发 worktree 的 dist，
  // 显示「落后 test 5」是假警报）。
  console.log(`HEAD     : ${headSha}${headBranch && headBranch !== 'HEAD' ? `（分支 ${headBranch}）` : '（detached）'}`);
  if (!resolve(DIST).startsWith(resolve(ROOT))) {
    console.log(`dist     : ${DIST}（在当前仓库外，上面的 HEAD 不代表这份产物）`);
  }
  for (const ref of ['origin/test', 'origin/release']) {
    const ahead = git(['rev-list', '--count', `${ref}..HEAD`]);
    const behind = git(['rev-list', '--count', `HEAD..${ref}`]);
    if (ahead === null || behind === null) continue;
    const note = ref === 'origin/test' && Number(behind) > 0
      ? '  ← 落后 test（只警告；正式已核对目标提交和 release 血缘）'
      : '';
    console.log(`${ref.padEnd(14)}: 领先 ${ahead} / 落后 ${behind}${note}`);
  }
  // 正式发版已校验预期提交和 release 血缘。
  // 落后 test 只警告——release 线本来就落后 test，旧规则会把正常发版逼成「加 --allow-behind-test 绕过」。
  if (branch === 'main') {
    const behindTest = git(['rev-list', '--count', `HEAD..origin/test`]);
    if (behindTest && Number(behindTest) > 0) {
      console.warn(`[警告] HEAD 落后 origin/test ${behindTest} 个提交：test 上这些改动不会随本次上线；请核对回执的发布范围。`);
    }
  }
} else {
  console.log('--- 构建源 ---\n（读不到 git，跳过构建源检查）');
}
for (const c of checks) {
  console.log(`${c.ok === c.need ? '✓' : '✗'} ${c.name}: ${c.ok ? '存在' : '不存在'}（要求${c.need ? '存在' : '不存在'}）`);
}
console.log('--- 标注工具 ---');
if (branch === 'test') {
  if (noAnnotator) {
    console.log('（--no-annotator：本次不要求带标注工具）');
  } else if (annotatorHits.length) {
    console.log(`✓ 产物含标注工具：${annotatorFiles.join('、')}`);
  } else {
    console.log('✗ 产物不含标注工具（test 通道要求带；用 VITE_ANNOTATOR=1 构建）');
  }
} else {
  console.log(annotatorHits.length ? `✗ 产物含标注工具：${annotatorFiles.join('、')}` : '✓ 产物不含标注工具');
}
if (branch === 'main') {
  console.log('--- 正式清单 ---');
  for (const m of manifestInfo) {
    console.log(`✓ dist/android/${m.name}: ${m.versionName} (${m.versionCode}) -> ${m.apkUrl}`);
  }
  for (const problem of manifestProblems) console.log(`✗ ${problem}`);
}
console.log(`--- 待办总账${branch === 'main' ? '（--strict）' : ''} ---`);
if (backlogResult.ok) {
  console.log(formatBacklogSummary(backlogResult));
} else {
  for (const err of backlogResult.errors) console.log(`✗ ${err}`);
}

if (expectHash && expectHash !== hash) {
  fail(`bundle 哈希与 --expect-hash 不一致：\n  实际 ${hash}\n  期望 ${expectHash}`);
}
if (branch === 'main' && annotatorHits.length) {
  fail(
    `正式站禁止标注工具：产物里有 ${annotatorHits.length} 处标注工具代码（${annotatorFiles.join('、')}）。\n` +
      '这份 dist 是带 VITE_ANNOTATOR=1 构建的，只能发 test；正式站请用不带该变量的干净构建重发。',
  );
}
if (wantAnnotator && !annotatorHits.length) {
  fail(
    'test 通道产物里没有标注工具。先用 VITE_ANNOTATOR=1 重新构建：\n' +
      "  PowerShell：$env:VITE_ANNOTATOR='1'; npm run build\n" +
      '  bash：VITE_ANNOTATOR=1 npm run build\n' +
      '确实要发不带标注的 test 时，追加 --no-annotator。',
  );
}
const bad = checks.filter((c) => c.ok !== c.need);
if (bad.length) {
  fail(`内容断言未通过：${bad.map((c) => c.name).join('、')}。正式站不接受内测批次构建。`);
}
if (manifestProblems.length) {
  fail(`正式清单断言未通过：\n - ${manifestProblems.join('\n - ')}`);
}
if (!backlogResult.ok) {
  fail(`待办总账检查未通过：\n - ${backlogResult.errors.join('\n - ')}`);
}

if (dryRun) {
  console.log('\n演练通过，未执行部署（去掉 --dry-run 才会调用 wrangler）。');
  process.exit(0);
}

console.log(`\n开始部署到 ${branch} …`);
execFileSync('npx', ['wrangler', 'pages', 'deploy', DIST, '--project-name', PROJECT, '--branch', branch, '--commit-dirty=true'], {
  stdio: 'inherit',
  shell: true,
});
