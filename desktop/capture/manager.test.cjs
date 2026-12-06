/**
 * 桌面采集的「数量软上限」测试（2026-12-06）。
 *
 * 对齐安卓壳 CapturePrune.java + CaptureFiles.java：满 10 个时开始采集先自动清理，
 * 只清到 9 个（随后新采集补回一个，见 CaptureFiles.create()），不再把用户拦在
 * 「请先删除旧的再开始」上。清理顺序与安卓同一套：
 *   1. 先删最旧的「已导入」原包（`.imported` sidecar，数据已进工具箱，原包可丢）；
 *   2. 还不够再删最旧的未导入原包，但永远保留最新 3 个；
 *   3. 正在写 / 未完成（只有 pcap 头）的原包一律不删。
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

test('满 10 个时开始采集：只删最旧的 1 个（删到 9 个），不再被拦住', (t) => {
  const dir = makeDir(t);
  const list = stamps(MAX_FILES);
  for (const stamp of list) seed(dir, stamp);
  const manager = makeManager(dir, t);

  const result = manager.start();

  assert.notEqual(result, CAP_MESSAGE, '满 10 个时不能再拦用户');
  const parsed = JSON.parse(result);
  // 与 CapturePruneTest.atTenDeletesOldestCleanFile 一致：只删到 9 个，新采集再补回 10 个
  assert.deepEqual(parsed.pruned, [`capture-${list[0]}.pcap`]);
  assert.match(manager.activeId, NAME_PATTERN, '采集确实开始了');
  assert.deepEqual(names(dir), list.slice(1).map((stamp) => `capture-${stamp}.pcap`).sort());
});

test('未完成 / 正在写的原包不自动删', (t) => {
  const dir = makeDir(t);
  const list = stamps(MAX_FILES);
  for (const stamp of list) seed(dir, stamp);
  // 只有 pcap 头的半截文件：刚开始写就中断了
  const incomplete = seed(dir, 900, 24);
  const manager = makeManager(dir, t);

  const parsed = JSON.parse(manager.start());

  assert.deepEqual(parsed.pruned, [`capture-${list[0]}.pcap`], '只删最旧的那个已完成文件');
  assert.ok(!parsed.pruned.includes(incomplete), '未完成的原包不能删');
  assert.ok(fs.existsSync(path.join(dir, incomplete)));
  assert.deepEqual(names(dir), [
    ...list.slice(1).map((stamp) => `capture-${stamp}.pcap`),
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

test('没有已导入时，删最旧的未导入文件', (t) => {
  const dir = makeDir(t);
  const list = stamps(MAX_FILES);
  for (const stamp of list) seed(dir, stamp);
  const manager = makeManager(dir, t);

  assert.deepEqual(manager.pruneOldest(), [`capture-${list[0]}.pcap`]);
  assert.deepEqual(names(dir), list.slice(1).map((stamp) => `capture-${stamp}.pcap`).sort());
});

test('有已导入时先删它们：更旧的未导入文件留着', (t) => {
  const dir = makeDir(t);
  const list = stamps(MAX_FILES); // 1000 最旧 … 1009 最新
  for (const stamp of list) seed(dir, stamp);
  const manager = makeManager(dir, t);
  // 标记「第二旧」为已导入：它比最旧的那个新，但删的时候排在前面
  // （对应 CapturePruneTest.oldestImportedFileGoesFirst 的第二段）
  const imported = `capture-${list[1]}.pcap`;
  assert.equal(manager.markImported(imported), '');

  const removed = manager.pruneOldest();

  assert.deepEqual(removed, [imported], '已导入的先删');
  assert.ok(fs.existsSync(path.join(dir, `capture-${list[0]}.pcap`)), '更旧的未导入不该被删');
  assert.ok(!fs.existsSync(path.join(dir, `${imported}.imported`)), '标记要跟原包一起清掉');
});

test('已导入的原包即使是最新的也先删（与安卓 importedFileIsDeletedEvenIfItIsTheNewest 一致）', (t) => {
  const dir = makeDir(t);
  const list = stamps(MAX_FILES);
  for (const stamp of list) seed(dir, stamp);
  const manager = makeManager(dir, t);
  const imported = `capture-${list[list.length - 1]}.pcap`; // 最新的那个
  assert.equal(manager.markImported(imported), '');

  assert.deepEqual(manager.pruneOldest(), [imported]);
  // 其余 9 个原封不动
  assert.equal(names(dir).length, MAX_FILES - 1);
});

test('已导入不够时再删最旧的未导入（12 个 → 删 3 个，顺序：已导入最旧 → 已导入次旧 → 未导入最旧）', (t) => {
  const dir = makeDir(t);
  const list = stamps(MAX_FILES + 2); // 1000 最旧 … 1011 最新
  for (const stamp of list) seed(dir, stamp);
  const manager = makeManager(dir, t);
  const importedOldest = `capture-${list[0]}.pcap`;
  const importedMiddle = `capture-${list[3]}.pcap`; // 第 4 旧，不在容忍范围内
  for (const name of [importedOldest, importedMiddle]) assert.equal(manager.markImported(name), '');

  const removed = manager.pruneOldest();

  // 对应 CapturePruneTest.importedOldestFirstThenCleanFiles
  assert.deepEqual(removed, [importedOldest, importedMiddle, `capture-${list[1]}.pcap`]);
  assert.equal(names(dir).length, MAX_FILES - 1);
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
  // 最旧的删不掉 → 继续删下一个，凑够「降到 10 以下」就停
  assert.deepEqual(parsed.pruned, [`capture-${list[1]}.pcap`]);
  assert.equal(warnings.length, 1, '删不掉的文件要留一条日志');
  assert.match(warnings[0], /EBUSY/);
  assert.ok(fs.existsSync(path.join(dir, locked)), '删不掉的还在');
  assert.equal(names(dir).length, MAX_FILES - 1);
});

test('标记写入 / 读取幂等，删原包时连带清标记', (t) => {
  const dir = makeDir(t);
  const list = stamps(3);
  for (const stamp of list) seed(dir, stamp);
  const manager = makeManager(dir, t);
  const id = `capture-${list[0]}.pcap`;

  assert.equal(manager.imported(id), false);
  assert.equal(manager.markImported(id), '');
  assert.equal(manager.markImported(id), '', '重复标记不报错');
  assert.equal(manager.imported(id), true);
  assert.deepEqual(
    fs.readdirSync(dir).filter((name) => name.endsWith('.imported')),
    [`${id}.imported`],
    '重复标记只留一个 sidecar',
  );
  assert.equal(manager.importedPath(id), path.join(dir, `${id}.imported`));

  assert.equal(manager.markImported('capture-1.pcap'), '采集文件不存在');
  assert.equal(manager.markImported('../escape.pcap'), '无效的采集文件');

  assert.equal(manager.delete(id), '');
  assert.equal(fs.existsSync(path.join(dir, `${id}.imported`)), false, '侧车标记要一起删');
});
