#!/usr/bin/env node
/**
 * 网页发版唯一入口（防复发，2026-11-10 正式站被误顶事故后新增）。
 *
 * 约定（重要）：
 *   1. 正式站（--branch main）只读：只有用户明确说「放量 / 发正式」时才允许部署，
 *      并且必须显式带 --approve-production，否则脚本直接中止。
 *   2. 部署前必须打印并核对 bundle 文件名与 SHA-256；可加 --expect-hash 做严格比对。
 *   3. 已下线功能的文案（如「收集计划」）不允许出现在任何通道的 bundle 里；
 *      凡是主线功能不该进正式的，都在这里加一条断言，不要靠记忆。
 *   4. 任何一条断言不通过，脚本以非 0 退出，不会调用 wrangler。
 *
 * 用法：
 *   node scripts/deploy-web.mjs --branch test
 *   node scripts/deploy-web.mjs --branch main --approve-production
 *   node scripts/deploy-web.mjs --branch main --approve-production --dry-run
 *   node scripts/deploy-web.mjs --branch main --approve-production --expect-hash <sha256>
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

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
if (!existsSync(join(DIST, 'index.html'))) {
  fail('dist/index.html 不存在，先跑 npm run build。');
}

const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const bundleRel = (html.match(/\/assets\/(index-[A-Za-z0-9_-]+\.js)/) || [])[1];
if (!bundleRel) fail('dist/index.html 里找不到 /assets/index-*.js，构建产物不完整。');

const bundlePath = join(DIST, 'assets', bundleRel);
if (!existsSync(bundlePath)) fail(`找不到构建产物 ${bundlePath}。`);

const bundle = readFileSync(bundlePath);
const hash = createHash('sha256').update(bundle).digest('hex');
const text = bundle.toString('utf8');

const checks = [
  { name: '切服桥 RocoServer', ok: text.includes('RocoServer'), need: true },
  // 收集计划已下线（2026-11-17 起 test 线不再带该功能），两个通道都不应再出现这四个字
  { name: '已下线的「收集计划」文案', ok: !text.includes('收集计划'), need: true },
];

// 正式清单校验（2026-11-11）：清单跟着 dist 一起发，所以每次发正式都必须确认
// 两份清单存在、可解析、版本一致，且 apkUrl 只指向正式下载源（不能混内测/测试站）。
// 2026-12-06 起允许第二个正式源：用户自己的服务器 https://xbzs.fun（实测比 Pages 快 7~20 倍），
// 同一个固定名包，不是内测位置；内测站与 /internal/ 依然拒绝。
const PROD_APK_URLS = [
  'https://roco-toolbox-downloads.pages.dev/android/roco-toolbox-latest.apk',
  'https://xbzs.fun/dl/android/roco-toolbox-latest.apk',
];
const PROD_APK_HINT = `允许的正式地址：${PROD_APK_URLS.join('、')}`;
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
    const warn = ref === 'origin/test' && Number(behind) > 0
      ? `  ← 落后 test ${behind} 个提交，可能把别人的改动回退掉`
      : '';
    console.log(`${ref.padEnd(14)}: 领先 ${ahead} / 落后 ${behind}${warn}`);
  }
  if (branch === 'main') {
    const behindTest = git(['rev-list', '--count', `HEAD..origin/test`]);
    if (behindTest && Number(behindTest) > 0) {
      if (!allowBehindTest) {
        fail(`这份产物落后 origin/test ${behindTest} 个提交：用旧分支发正式会把已经上线的改动回退。先合回 test 再发（或加 --allow-behind-test 恢复已知良好构建）。`);
      } else {
        console.warn(`[警告] --allow-behind-test：允许落后 origin/test ${behindTest} 个提交发正式，仅用于恢复已知良好构建，事后必须说明原因。`);
    }
    const aheadRelease = git(['rev-list', '--count', `origin/release..HEAD`]);
    if (aheadRelease && Number(aheadRelease) > 0 && !allowBehindTest) {
      fail(`HEAD 有 ${aheadRelease} 个 origin/release 没有的提交：正式站必须从 release 构建，先把改动合进 release 再发。`);
      }
    }
  }
} else {
  console.log('--- 构建源 ---\n（读不到 git，跳过构建源检查）');
}
for (const c of checks) {
  console.log(`${c.ok === c.need ? '✓' : '✗'} ${c.name}: ${c.ok ? '存在' : '不存在'}（要求${c.need ? '存在' : '不存在'}）`);
}
if (branch === 'main') {
  console.log('--- 正式清单 ---');
  for (const m of manifestInfo) {
    console.log(`✓ dist/android/${m.name}: ${m.versionName} (${m.versionCode}) -> ${m.apkUrl}`);
  }
  for (const problem of manifestProblems) console.log(`✗ ${problem}`);
}

if (expectHash && expectHash !== hash) {
  fail(`bundle 哈希与 --expect-hash 不一致：\n  实际 ${hash}\n  期望 ${expectHash}`);
}
const bad = checks.filter((c) => c.ok !== c.need);
if (bad.length) {
  fail(`内容断言未通过：${bad.map((c) => c.name).join('、')}。正式站不接受内测批次构建。`);
}
if (manifestProblems.length) {
  fail(`正式清单断言未通过：\n - ${manifestProblems.join('\n - ')}`);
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
