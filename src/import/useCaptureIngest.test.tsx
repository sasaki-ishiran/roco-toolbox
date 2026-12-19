import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useCaptureShareIngest } from './useCaptureIngest';
import { clearAllSnapshots, listSnapshots, writeSnapshots } from '../storage/snapshots';
import { refreshSnapshots, resetSnapshotCacheForTest } from '../storage/snapshotStore';
import { resetLastImportForTest } from '../storage/lastImportStore';
import { getImportMessage, resetImportMessageForTest } from '../ui/importMessageStore';
import { getImportOutcome, resetImportOutcomeForTest } from '../ui/importOutcomeStore';
import { getMotherPlan, resetMotherPlanForTest } from '../ui/motherPlanStore';
import { getTargetMode, resetTargetModeForTest } from '../ui/targetModeStore';

/**
 * 离线自持包（VITE_EAVON_OFFLINE=1）「外部导入」真实链路回归（2026-12-17）：
 * 安卓壳把微信 / QQ / 文件管理器「分享到小布助手 / 用其他应用打开」的内容挂到
 * `window.__rocoPendingShare` 并派发 `roco-share`；首页级 `useCaptureShareIngest`
 * 负责消费：
 * - 备份 JSON（kind='text' 或旧壳无 kind 的 {name,text}）→ 合并导入（本地独有账号保留），
 *   采用备份里的目标模式 / 收集计划，写导入提示与导入结果；
 * - 抓包 JSON 文本 → 走抓包入库（按账号替换），不当作备份合并；
 * - 非离线构建：文本分享仍被丢弃（保持旧行为）。
 */
function ShareIngestHarness() {
  useCaptureShareIngest();
  return <div data-testid="share-ingest-harness" />;
}

const localSnapshot = {
  accountName: '本机号',
  gameId: 1000001,
  exportedAt: '2026-12-15T00:00:00.000Z',
  importedAt: '2026-12-15T00:00:00.000Z',
  pets: [],
  eggs: [],
};

const backupText = JSON.stringify({
  type: 'roco-toolbox-backup',
  version: 1,
  exportedAt: '2026-12-17T00:00:00.000Z',
  catalogVersion: 'test',
  accounts: [
    {
      accountName: '分享备份号',
      gameId: 2000002,
      exportedAt: '2026-12-16T00:00:00.000Z',
      importedAt: '2026-12-16T00:00:00.000Z',
      pets: [],
      eggs: [],
    },
  ],
  targetMode: 'medal',
  motherPlan: ['egg:3005'],
});

const captureFixtureText = readFileSync(
  resolve(process.cwd(), 'src/domain/__fixtures__/backup-sample.json'),
  'utf8',
);

beforeEach(async () => {
  vi.unstubAllEnvs();
  window.localStorage.clear();
  window.__rocoPendingShare = undefined;
  resetSnapshotCacheForTest();
  resetLastImportForTest();
  resetImportOutcomeForTest();
  resetImportMessageForTest();
  resetTargetModeForTest();
  resetMotherPlanForTest();
  await clearAllSnapshots();
});

afterEach(async () => {
  cleanup();
  vi.unstubAllEnvs();
  window.__rocoPendingShare = undefined;
  await clearAllSnapshots();
  resetSnapshotCacheForTest();
});

describe('离线自持包：分享进来的内容由 useCaptureShareIngest 入库', () => {
  test('壳注入 kind="text" 的备份 JSON → 合并入库（本地独有账号保留），采用目标模式 / 收集计划，写导入提示与结果', async () => {
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    await writeSnapshots([localSnapshot]);
    await refreshSnapshots();
    window.__rocoPendingShare = { kind: 'text', name: 'x.json', text: backupText };

    render(<ShareIngestHarness />);

    await waitFor(
      async () => {
        const stored = await listSnapshots();
        expect(stored.map((s) => s.accountName).sort()).toEqual(['分享备份号', '本机号']);
      },
      { timeout: 5000 },
    );

    // 目标模式 / 收集计划跟随备份
    expect(getTargetMode()).toBe('medal');
    expect(window.localStorage.getItem('roco.targetMode')).toBe('medal');
    expect(getMotherPlan()).toEqual(['egg:3005']);

    // 共享导入提示与导入结果（身份卡 ImportOutcomeNotice 据此显示「已保存到本机」）
    const message = getImportMessage();
    // 注：kept 是「备份里与本地冲突时保留本地」的条数；本地独有账号本来就留在合并结果里（上面已断言两条都在）
    expect(message).toContain('已合并 x.json：新增 1 · 更新 0 · 保留本地 0');
    expect(message).toContain('新增计划 1');
    const outcome = getImportOutcome();
    expect(outcome.local).toBe('saved');
    expect(outcome.message).toBe(message);
    expect(outcome.cloud).toBe('not-enabled');
    expect(window.__rocoPendingShare).toBeUndefined();
  });

  test('旧壳文本分享（只有 {name,text}、没有 kind）离线也能导入备份 JSON', async () => {
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    window.__rocoPendingShare = { name: '旧壳备份.json', text: backupText };

    render(<ShareIngestHarness />);

    await waitFor(
      async () => {
        const stored = await listSnapshots();
        expect(stored.map((s) => s.accountName)).toEqual(['分享备份号']);
      },
      { timeout: 5000 },
    );
    expect(getImportMessage()).toContain('已合并 旧壳备份.json：新增 1');
    expect(getImportOutcome().local).toBe('saved');
  });

  test('壳注入抓包 JSON 文本 → 走抓包入库（按账号替换），不当作备份合并', async () => {
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    window.__rocoPendingShare = { kind: 'text', name: 'capture.json', text: captureFixtureText };

    render(<ShareIngestHarness />);

    await waitFor(
      async () => {
        const stored = await listSnapshots();
        expect(stored.length).toBeGreaterThan(0);
      },
      { timeout: 5000 },
    );
    const stored = await listSnapshots();
    expect(stored[0].gameId).toBe(1000001);
    // 抓包分支由 ingestCaptureFiles 写共享提示（来源文案），不是「已合并 …」的备份口径
    expect(getImportMessage()).toContain('已导入分享进来的数据（capture.json）');
    expect(getImportMessage()).not.toContain('已合并');
    expect(getImportOutcome().local).toBe('saved');
  });

  test('非离线构建：壳注入的文本分享保持丢弃，不写库、不写提示（旧行为）', async () => {
    window.__rocoPendingShare = { kind: 'text', name: 'x.json', text: backupText };

    render(<ShareIngestHarness />);
    await act(async () => {
      await new Promise((resolveWait) => setTimeout(resolveWait, 60));
    });

    expect(await listSnapshots()).toEqual([]);
    expect(getImportMessage()).toBeNull();
    expect(getImportOutcome().local).toBe('idle');
    expect(window.__rocoPendingShare).toBeUndefined();
  });
});
