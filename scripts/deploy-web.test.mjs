/**
 * `scripts/deploy-web.mjs` 回归测试（2026-12-06，S12；对应复审 RV-6）。
 *
 * 跑法：`node --test scripts/deploy-web.test.mjs`
 *
 * 背景：旧代码把 `aheadRelease`（HEAD 必须在 origin/release 上）嵌在
 * `if (behindTest > 0)` 里，从 test 构建时整段跳过，正式站血缘校验等于没生效。
 * 这两条用例锁住「release 校验独立判断」「落后 test 只警告」两个行为。
 *
 * 用例在 `os.tmpdir()` 造临时 git 仓库 + 假 dist，用 `--dry-run` 跑真实脚本，
 * 不联网、不调用 wrangler。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEPLOY = path.join(here, 'deploy-web.mjs');

function git(args, cwd) {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(run.status, 0, `git ${args.join(' ')} 失败：${run.stderr}`);
  return (run.stdout ?? '').trim();
}

/** 临时仓库：一个 base 提交；返回 base（清理用）、root、sha。 */
function makeRepo() {
  const base = mkdtempSync(path.join(tmpdir(), 'deploy-web-'));
  const root = path.join(base, 'repo');
  mkdirSync(root, { recursive: true });
  git(['init', '-q'], root);
  git(['config', 'user.email', 'deploy@example.com'], root);
  git(['config', 'user.name', 'deploy'], root);
  writeFileSync(path.join(root, 'README.md'), 'base\n', 'utf8');
  mkdirSync(path.join(root, 'docs'), { recursive: true });
  writeFileSync(
    path.join(root, 'docs', 'backlog.json'),
    JSON.stringify({ version: 1, updatedAt: '2027-01-02', items: [] }, null, 2) + '\n',
    'utf8',
  );
  git(['add', '-A'], root);
  git(['commit', '-qm', 'base'], root);
  return { base, root, sha: git(['rev-parse', 'HEAD'], root) };
}

/** 假 dist：bundle 含 RocoServer、不含已下线的「收集计划」；两份正式清单合法。 */
function writeDist(root) {
  mkdirSync(path.join(root, 'dist', 'assets'), { recursive: true });
  mkdirSync(path.join(root, 'dist', 'android'), { recursive: true });
  writeFileSync(
    path.join(root, 'dist', 'index.html'),
    '<script type="module" src="/assets/index-abc.js"></script>\n',
    'utf8',
  );
  writeFileSync(path.join(root, 'dist', 'assets', 'index-abc.js'), 'console.log("RocoServer");\n', 'utf8');
  const manifest = JSON.stringify({
    versionCode: 50,
    versionName: '1.6.5',
    apkUrl: 'https://xbzs.fun/dl/android/roco-toolbox-latest.apk',
  });
  writeFileSync(path.join(root, 'dist', 'android', 'version.json'), manifest, 'utf8');
  writeFileSync(path.join(root, 'dist', 'android', 'version-18.json'), manifest, 'utf8');
}

function runDeploy(root, commit, extra = []) {
  const run = spawnSync(
    process.execPath,
    [
      DEPLOY, '--branch', 'main', '--approve-production', '--dry-run',
      ...(commit === undefined ? [] : ['--expect-commit', commit]),
      ...extra,
    ],
    { cwd: root, encoding: 'utf8' },
  );
  return { status: run.status, stdout: run.stdout ?? '', stderr: run.stderr ?? '' };
}

function cleanup(base) {
  rmSync(base, { recursive: true, force: true, maxRetries: 3 });
}

test('RV-6：从 test 构建（test 领先 release）→ aheadRelease 必须拦住', () => {
  const { base, root, sha: releaseSha } = makeRepo();
  try {
    writeFileSync(path.join(root, 'later.txt'), 'later\n', 'utf8');
    git(['add', '-A'], root);
    git(['commit', '-qm', 'later'], root);
    const testSha = git(['rev-parse', 'HEAD'], root);
    git(['update-ref', 'refs/remotes/origin/release', releaseSha], root);
    git(['update-ref', 'refs/remotes/origin/test', testSha], root);
    writeDist(root);

    const run = runDeploy(root, testSha);
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stderr, /origin\/release 没有的提交：正式站必须从 release 构建/);
    // 这个场景 behindTest = 0；旧代码整段跳过 release 校验，会误放行
    assert.doesNotMatch(run.stderr, /落后 origin\/test \d+ 个提交/);
  } finally {
    cleanup(base);
  }
});

test('RV-6：HEAD 就在 release 上、落后 test → 放行且只警告', () => {
  const { base, root, sha: releaseSha } = makeRepo();
  try {
    writeFileSync(path.join(root, 'later.txt'), 'later\n', 'utf8');
    git(['add', '-A'], root);
    git(['commit', '-qm', 'later'], root);
    const testSha = git(['rev-parse', 'HEAD'], root);
    git(['reset', '--hard', releaseSha], root);
    git(['update-ref', 'refs/remotes/origin/release', releaseSha], root);
    git(['update-ref', 'refs/remotes/origin/test', testSha], root);
    writeDist(root);

    const run = runDeploy(root, releaseSha);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /演练通过，未执行部署/);
    assert.match(run.stderr, /\[警告\] HEAD 落后 origin\/test 1 个提交/);
    assert.doesNotMatch(run.stderr, /发版中止/);
  } finally {
    cleanup(base);
  }
});

test('部署演练拒绝 release 祖先与不同的批准 SHA，并报告预期和实际', () => {
  const { base, root, sha: actual } = makeRepo();
  try {
    git(['commit', '--allow-empty', '-qm', 'approved'], root);
    const expected = git(['rev-parse', 'HEAD'], root);
    git(['update-ref', 'refs/remotes/origin/release', expected], root);
    git(['update-ref', 'refs/remotes/origin/test', expected], root);
    git(['checkout', '--detach', actual], root);
    writeDist(root);

    const run = runDeploy(root, expected);
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stderr, /expect-commit/);
    assert.ok(run.stderr.includes(actual) && run.stderr.includes(expected), run.stderr);
    assert.doesNotMatch(run.stdout, /演练通过/);
  } finally {
    cleanup(base);
  }
});

test('部署演练需要完整批准 SHA，审批标志不能代替', () => {
  const { base, root, sha } = makeRepo();
  try {
    git(['update-ref', 'refs/remotes/origin/release', sha], root);
    git(['update-ref', 'refs/remotes/origin/test', sha], root);
    writeDist(root);

    for (const invalid of [undefined, sha.slice(0, 12), 'z'.repeat(40)]) {
      const run = runDeploy(root, invalid);
      assert.equal(run.status, 1, run.stdout + run.stderr);
      assert.match(run.stderr, /expect-commit/);
    }

    const duplicate = runDeploy(root, sha, ['--expect-commit', sha]);
    assert.equal(duplicate.status, 1, duplicate.stdout + duplicate.stderr);
    assert.match(duplicate.stderr, /expect-commit/);
  } finally {
    cleanup(base);
  }
});

test('部署演练在无法读取 release 时关闭', () => {
  const { base, root, sha } = makeRepo();
  try {
    writeDist(root);

    const run = runDeploy(root, sha);
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stderr, /origin\/release/);
  } finally {
    cleanup(base);
  }
});

test('部署演练在无法读取 HEAD 时关闭', () => {
  const base = mkdtempSync(path.join(tmpdir(), 'deploy-web-no-head-'));
  try {
    writeDist(base);

    const run = runDeploy(base, '0'.repeat(40));
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stderr, /HEAD/);
  } finally {
    cleanup(base);
  }
});

test('正式发版演练开启 backlog --strict：存在 P0 open 时必须拦住', () => {
  const { base, root } = makeRepo();
  try {
    writeFileSync(
      path.join(root, 'docs', 'backlog.json'),
      JSON.stringify({
        version: 1,
        updatedAt: '2027-01-02',
        items: [
          {
            id: 'BUG-20270102-01',
            category: 'bug',
            priority: 'P0',
            title: '阻塞正式站的 P0 问题',
            status: 'open',
            source: '回归测试',
          },
        ],
      }, null, 2) + '\n',
      'utf8',
    );
    git(['add', '-A'], root);
    git(['commit', '-qm', 'add p0 open'], root);
    const sha = git(['rev-parse', 'HEAD'], root);
    git(['update-ref', 'refs/remotes/origin/release', sha], root);
    git(['update-ref', 'refs/remotes/origin/test', sha], root);
    writeDist(root);

    const run = runDeploy(root, sha);
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stderr, /待办总账检查未通过/);
    assert.match(run.stderr, /BUG-20270102-01/);
  } finally {
    cleanup(base);
  }
});
