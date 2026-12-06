/**
 * 桌面采集的「数量软上限」测试（2026-12-06）。
 *
 * 对齐安卓壳 CapturePrune.java：满 10 个时开始采集先自动清理最旧的，只留最新 3 个，
 * 不再把用户拦在「请先删除旧的再开始」上；正在写 / 未完成的原包不许删。
 *
 * 跑法：node --test desktop/capture/manager.test.cjs
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { CaptureManager, MAX_FILES, KEEP_NEWEST } = require('./manager.cjs');

const CAP_MESSAGE = `最多保留 ${MAX_FILES} 个原包，请先删除旧的再开始`;
const NAME_PATTERN = /^capture-\d+\.pcap$/;

/** 临时采集目录，测试结束后整个删掉 */
function makeDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roco-capture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * 造一个原包文件。bytes > 24 = 已完成；bytes === 24 = 只有 pcap 头（写入中断，对应安卓 .incomplete）。
 * 文件名里的时间戳就是排序依据：stamp 越大越新。
 */
function seed(dir, stamp, bytes = 64) {
  const name = `capture-${stamp}.pcap`;
  fs.writeFileSync(path.join(dir, name), Buffer.alloc(bytes));
  return name;
}

function names(dir) {
  return fs.readdirSync(dir).filter((name) => NAME_PATTERN.test(name)).sort();
}

function stamps(count, from = 1_000) {
  return Array.from({ length: count }, (_, index) => from + index);
}

/** 绕开 Npcap：只测数量上限与清理逻辑，不真开网卡 */
function makeManager(dir, t) {
  const manager = new CaptureManager({ dir, settingsFile: path.join(dir, 'settings.json') });
  Object.defineProperty(manager, 'supported', { value: true });
  manager.devicesToOpen = () => ({ devices: ['fake-nic'], error: '' });
  t.after(() => {
    try {
      manager.worker?.terminate();
    } catch {
      /* 已退出 */
    }
  });
  return manager;
}

test('常量与安卓 CapturePrune 同口径', () => {
  assert.equal(MAX_FILES, 10);
  assert.equal(KEEP_NEWEST, 3);
});

test('满 10 个时开始采集：自动删到最新 3 个，不再被拦住', (t) => {
  const dir = makeDir(t);
  const list = stamps(MAX_FILES);
  for (const stamp of list) seed(dir, stamp);
  const manager = makeManager(dir, t);

  const result = manager.start();

  assert.notEqual(result, CAP_MESSAGE, '满 10 个时不能再拦用户');
  const parsed = JSON.parse(result);
  assert.equal(parsed.pruned.length, MAX_FILES - KEEP_NEWEST);
  assert.ok(parsed.pruned.every((name) => NAME_PATTERN.test(name)));
  // 采集确实开始了（activeId 已指向新文件），旧的最新的 3 个原包留在盘上
  assert.match(manager.activeId, NAME_PATTERN);
  assert.deepEqual(names(dir), list.slice(-KEEP_NEWEST).map((stamp) => `capture-${stamp}.pcap`).sort());
});

test('未完成 / 正在写的原包不自动删', (t) => {
  const dir = makeDir(t);
  const list = stamps(MAX_FILES);
  for (const stamp of list) seed(dir, stamp);
  // 只有 pcap 头的半截文件：刚开始写就中断了
  const incomplete = seed(dir, 900, 24);
  const manager = makeManager(dir, t);

  const parsed = JSON.parse(manager.start());

  assert.ok(!parsed.pruned.includes(incomplete), '未完成的原包不能删');
  assert.ok(fs.existsSync(path.join(dir, incomplete)));
  assert.deepEqual(names(dir), [
    ...list.slice(-KEEP_NEWEST).map((stamp) => `capture-${stamp}.pcap`),
    incomplete,
  ].sort());
});

test('正在写的原包不自动删', (t) => {
  const dir = makeDir(t);
  const list = stamps(MAX_FILES);
  for (const stamp of list) seed(dir, stamp);
  const manager = makeManager(dir, t);
  // 上次中断后留在 activeId 上的文件：正在写，任何情况下都不许自动清
  const active = `capture-${list[0]}.pcap`;
  manager.activeId = active;

  const removed = manager.pruneOldest();

  assert.ok(!removed.includes(active));
  assert.ok(fs.existsSync(path.join(dir, active)));
  // 完成文件 9 个，未到软上限 → 一个都不删
  assert.equal(removed.length, 0);
});

test('不足 10 个时一个都不删', (t) => {
  const dir = makeDir(t);
  const list = stamps(MAX_FILES - 1);
  for (const stamp of list) seed(dir, stamp);
  const manager = makeManager(dir, t);

  assert.deepEqual(manager.pruneOldest(), []);
  assert.equal(manager.start(), '', '没有需要清理的不该返回任何东西');
  assert.deepEqual(names(dir), list.map((stamp) => `capture-${stamp}.pcap`).sort());
});

test('单个删除失败只跳过它，其余照删，不阻塞开始', (t) => {
  const dir = makeDir(t);
  const list = stamps(MAX_FILES);
  for (const stamp of list) seed(dir, stamp);
  const manager = makeManager(dir, t);
  const locked = `capture-${list[0]}.pcap`; // 最旧的那个，模拟被占用
  const realUnlink = fs.unlinkSync;
  const realWarn = console.warn;
  const warnings = [];
  fs.unlinkSync = (file) => {
    if (path.basename(String(file)) === locked) {
      const error = new Error('EBUSY: resource busy or locked');
      error.code = 'EBUSY';
      throw error;
    }
    return realUnlink(file);
  };
  console.warn = (...args) => warnings.push(args.join(' '));
  t.after(() => {
    fs.unlinkSync = realUnlink;
    console.warn = realWarn;
  });

  const result = manager.start();

  assert.notEqual(result, CAP_MESSAGE, '单个删不掉不能把用户拦住');
  const parsed = JSON.parse(result);
  assert.equal(parsed.pruned.length, MAX_FILES - KEEP_NEWEST - 1);
  assert.ok(!parsed.pruned.includes(locked));
  assert.equal(warnings.length, 1, '删不掉的文件要留一条日志');
  assert.match(warnings[0], /EBUSY/);
  // 保留最新 3 个 + 删不掉的 1 个
  assert.equal(names(dir).length, KEEP_NEWEST + 1);
});
