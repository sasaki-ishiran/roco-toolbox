/**
 * `tools/check-backlog.mjs` 单元测试。
 *
 * 跑法：`node --test tools/check-backlog.test.mjs`
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkBacklog, formatBacklogSummary, parseOpenDecisions } from './check-backlog.mjs';

function makeTempDir() {
  return mkdtempSync(path.join(tmpdir(), 'check-backlog-'));
}

function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}

function writeJson(root, relPath, obj) {
  const full = path.join(root, relPath);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

function writeText(root, relPath, text) {
  const full = path.join(root, relPath);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text, 'utf8');
}

function git(args, cwd) {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(run.status, 0, `git ${args.join(' ')} 失败：${run.stderr}`);
  return (run.stdout ?? '').trim();
}

function makeGitRepo() {
  const dir = makeTempDir();
  git(['init', '-q'], dir);
  git(['config', 'user.email', 'test@example.com'], dir);
  git(['config', 'user.name', 'tester'], dir);
  writeText(dir, 'README.md', 'init\n');
  git(['add', '-A'], dir);
  git(['commit', '-qm', 'init'], dir);
  const sha = git(['rev-parse', '--short', 'HEAD'], dir);
  return { dir, sha };
}

test('合法总账通过校验，并输出简洁 3 块总账余额（只列出 open 与 test_ready）', () => {
  const dir = makeTempDir();
  try {
    writeJson(dir, 'docs/backlog.json', {
      version: 1,
      updatedAt: '2027-01-02',
      items: [
        {
          id: 'FB-20270102-01',
          category: 'feedback',
          priority: 'P1',
          title: '待测试站验收项',
          status: 'test_ready',
          source: '实机反馈',
          commit: 'f3b1b5df',
        },
        {
          id: 'FB-20270102-02',
          category: 'feedback',
          priority: 'P1',
          title: '已确认通过项',
          status: 'verified',
          source: '实机反馈',
          commit: '426f4682',
          note: '确认通过',
        },
        {
          id: 'FB-20270102-03',
          category: 'chore',
          priority: 'P2',
          title: '待办排期项',
          status: 'open',
          source: '排期',
        },
      ],
    });
    writeText(
      dir,
      'docs/待决策.md',
      [
        '# 待决策',
        '',
        '| 编号 | 日期 | 一句话问题 | 状态 |',
        '|---|---|---|---|',
        '| Q-20261230-01 | 2026-12-30 | 已关项 | closed（已上线） |',
      ].join('\n'),
    );

    const result = checkBacklog({ root: dir, skipGit: true });
    assert.equal(result.ok, true, result.errors.join('\n'));
    assert.deepEqual(result.counts, {
      open: 1,
      in_progress: 0,
      test_ready: 1,
      verified: 1,
      wontfix: 0,
    });

    const summary = formatBacklogSummary(result);
    assert.match(summary, /open\s*:\s*1/);
    assert.match(summary, /test_ready:\s*1/);
    assert.match(summary, /verified\s*:\s*1/);
    assert.match(summary, /FB-20270102-03 待办排期项/);
    assert.match(summary, /FB-20270102-01 待测试站验收项/);
    assert.doesNotMatch(summary, /FB-20270102-02/);
  } finally {
    cleanup(dir);
  }
});

test('test_ready / verified 缺少 commit 时拦截', () => {
  const dir = makeTempDir();
  try {
    writeJson(dir, 'docs/backlog.json', {
      version: 1,
      updatedAt: '2027-01-02',
      items: [
        {
          id: 'FB-20270102-01',
          category: 'feedback',
          priority: 'P1',
          title: '缺 commit 的 test_ready',
          status: 'test_ready',
          source: '反馈',
        },
        {
          id: 'FB-20270102-02',
          category: 'bug',
          priority: 'P0',
          title: '缺 commit 的 verified',
          status: 'verified',
          source: '反馈',
        },
      ],
    });

    const result = checkBacklog({ root: dir, skipGit: true });
    assert.equal(result.ok, false);
    assert.equal(result.errors.length, 2);
    assert.match(result.errors[0], /FB-20270102-01.*必须填写 commit/);
    assert.match(result.errors[1], /FB-20270102-02.*必须填写 commit/);
  } finally {
    cleanup(dir);
  }
});

test('未合入当前 HEAD 的 commit 必须被 git ancestry 校验拦截', () => {
  const { dir, sha: mainSha } = makeGitRepo();
  try {
    // 切出一个旁支提交，但不合入主分支
    git(['checkout', '-qb', 'side'], dir);
    writeText(dir, 'side.txt', 'side change\n');
    git(['add', '-A'], dir);
    git(['commit', '-qm', 'side commit'], dir);
    const unmergedSha = git(['rev-parse', '--short', 'HEAD'], dir);

    // 切回原分支（HEAD 仍停在 mainSha，不包含 unmergedSha）
    git(['checkout', '-q', '-'], dir);

    writeJson(dir, 'docs/backlog.json', {
      version: 1,
      updatedAt: '2027-01-02',
      items: [
        {
          id: 'FB-20270102-01',
          category: 'feedback',
          priority: 'P1',
          title: '已合入提交',
          status: 'verified',
          source: '反馈',
          commit: mainSha,
        },
        {
          id: 'FB-20270102-02',
          category: 'feedback',
          priority: 'P1',
          title: '旁支未合入提交',
          status: 'test_ready',
          source: '反馈',
          commit: unmergedSha,
        },
      ],
    });

    const failed = checkBacklog({ root: dir });
    assert.equal(failed.ok, false);
    assert.match(failed.errors.join('\n'), new RegExp(`FB-20270102-02.*${unmergedSha}.*未合入当前 HEAD`));

    // 合入旁支后再验，应当通过
    git(['merge', '-q', '--no-edit', 'side'], dir);
    const passed = checkBacklog({ root: dir });
    assert.equal(passed.ok, true, passed.errors.join('\n'));
  } finally {
    cleanup(dir);
  }
});

test('docs/待决策.md 存在未同步的 open 条目时拦截漂移', () => {
  const dir = makeTempDir();
  try {
    writeText(
      dir,
      'docs/待决策.md',
      [
        '# 待决策',
        '',
        '| 编号 | 日期 | 一句话问题 | 状态 |',
        '|---|---|---|---|',
        '| Q-20270102-01 | 2027-01-02 | 新待决策 | open（等拍板） |',
        '| Q-20270102-02 | 2027-01-02 | 已关闭项 | **closed（已定）** |',
      ].join('\n'),
    );

    // 解析器只识别 open
    const parsed = parseOpenDecisions(
      '| 编号 | 状态 |\n|---|---|\n| Q-1 | open（待定） |\n| Q-2 | closed（已定） |\n',
    );
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].id, 'Q-1');

    // 情况 1：backlog.json 未登记 Q-20270102-01
    writeJson(dir, 'docs/backlog.json', {
      version: 1,
      updatedAt: '2027-01-02',
      items: [],
    });
    const missing = checkBacklog({ root: dir, skipGit: true });
    assert.equal(missing.ok, false);
    assert.match(missing.errors.join('\n'), /Q-20270102-01.*未在 docs\/backlog\.json 中登记/);

    // 情况 2：登记了但状态不是 open / in_progress
    writeJson(dir, 'docs/backlog.json', {
      version: 1,
      updatedAt: '2027-01-02',
      items: [
        {
          id: 'Q-20270102-01',
          category: 'decision',
          priority: 'P1',
          title: '新待决策',
          status: 'wontfix',
          source: 'docs/待决策.md',
        },
      ],
    });
    const wrongStatus = checkBacklog({ root: dir, skipGit: true });
    assert.equal(wrongStatus.ok, false);
    assert.match(wrongStatus.errors.join('\n'), /Q-20270102-01.*应为 open 或 in_progress/);

    // 情况 3：状态为 open 时通过
    writeJson(dir, 'docs/backlog.json', {
      version: 1,
      updatedAt: '2027-01-02',
      items: [
        {
          id: 'Q-20270102-01',
          category: 'decision',
          priority: 'P1',
          title: '新待决策',
          status: 'open',
          source: 'docs/待决策.md',
        },
      ],
    });
    const synced = checkBacklog({ root: dir, skipGit: true });
    assert.equal(synced.ok, true, synced.errors.join('\n'));
  } finally {
    cleanup(dir);
  }
});

test('--strict 拦截 P0 open / in_progress，非 strict 放行，P1 open 在 strict 下放行', () => {
  const dir = makeTempDir();
  try {
    writeJson(dir, 'docs/backlog.json', {
      version: 1,
      updatedAt: '2027-01-02',
      items: [
        {
          id: 'BUG-20270102-01',
          category: 'bug',
          priority: 'P0',
          title: '未闭环 P0 故障',
          status: 'open',
          source: '线上监控',
        },
        {
          id: 'BUG-20270102-02',
          category: 'bug',
          priority: 'P0',
          title: '修复中 P0 故障',
          status: 'in_progress',
          source: '线上监控',
        },
        {
          id: 'FB-20270102-09',
          category: 'feedback',
          priority: 'P1',
          title: '常规 P1 优化',
          status: 'open',
          source: '反馈',
        },
      ],
    });

    const relaxed = checkBacklog({ root: dir, skipGit: true, strict: false });
    assert.equal(relaxed.ok, true, relaxed.errors.join('\n'));

    const strictRes = checkBacklog({ root: dir, skipGit: true, strict: true });
    assert.equal(strictRes.ok, false);
    assert.equal(strictRes.errors.length, 2);
    assert.match(strictRes.errors[0], /--strict 拦截.*BUG-20270102-01/);
    assert.match(strictRes.errors[1], /--strict 拦截.*BUG-20270102-02/);
  } finally {
    cleanup(dir);
  }
});

test('重复 id 与非法枚举值被拦截', () => {
  const dir = makeTempDir();
  try {
    writeJson(dir, 'docs/backlog.json', {
      version: 1,
      updatedAt: '2027-01-02',
      items: [
        {
          id: 'DUP-1',
          category: 'invalid_cat',
          priority: 'P9',
          title: '项 1',
          status: 'unknown_status',
          source: '测试',
        },
        {
          id: 'DUP-1',
          category: 'chore',
          priority: 'P1',
          title: '项 2',
          status: 'open',
          source: '测试',
        },
      ],
    });

    const result = checkBacklog({ root: dir, skipGit: true });
    assert.equal(result.ok, false);
    const joined = result.errors.join('\n');
    assert.match(joined, /存在重复 id：DUP-1/);
    assert.match(joined, /category 非法/);
    assert.match(joined, /priority 非法/);
    assert.match(joined, /status 非法/);
  } finally {
    cleanup(dir);
  }
});
