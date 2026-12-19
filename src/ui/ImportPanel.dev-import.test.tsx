import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ImportPanel } from './ImportPanel';
import { clearAllSnapshots, listSnapshots, writeSnapshots } from '../storage/snapshots';
import { refreshSnapshots, resetSnapshotCacheForTest } from '../storage/snapshotStore';
import { getLastImportResult, resetLastImportForTest } from '../storage/lastImportStore';
import { resetImportOutcomeForTest } from './importOutcomeStore';
import { getMotherPlan, resetMotherPlanForTest } from './motherPlanStore';
import { resetTargetModeForTest } from './targetModeStore';

/**
 * 「导入 JSON」回归（2026-12-16 用户要求：给 dev 版加上导入 json 的；2026-12-17 起 eavon 离线包也要能导入）。
 *
 * - DEV 或离线构建（VITE_EAVON_OFFLINE=1）显示；其它生产构建（无 flag）不渲染入口；
 * - 支持两种 JSON：小布助手备份（accounts）与抓包 JSON；
 * - 备份走合并导入（本地独有账号保留），并采用备份里的目标模式 / 收集计划。
 */

const captureFixture = JSON.parse(
  readFileSync(resolve(process.cwd(), 'src/domain/__fixtures__/backup-sample.json'), 'utf8'),
);
const pcapFixture = readFileSync(resolve(process.cwd(), 'src/pcap/__fixtures__/synthetic-capture.pcap'));

const localSnapshot = {
  accountName: '本机号',
  gameId: 1000001,
  exportedAt: '2026-12-15T00:00:00.000Z',
  importedAt: '2026-12-15T00:00:00.000Z',
  pets: [],
  eggs: [],
};

const backupJson = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'roco-toolbox-backup',
    version: 1,
    exportedAt: '2026-12-16T00:00:00.000Z',
    catalogVersion: 'test',
    accounts: [
      {
        accountName: '备份号',
        gameId: 2000002,
        exportedAt: '2026-12-14T00:00:00.000Z',
        importedAt: '2026-12-14T00:00:00.000Z',
        pets: [],
        eggs: [],
      },
    ],
    ...overrides,
  });

const pickFile = async (content: string | Uint8Array, name = 'data.json') => {
  const input = screen.getByTestId('import-dev-json-input');
  const part: BlobPart = typeof content === 'string' ? content : new Uint8Array(content).buffer;
  const file = new File([part], name, {
    type: name.endsWith('.json') ? 'application/json' : 'application/vnd.tcpdump.pcap',
  });
  fireEvent.change(input, { target: { files: [file] } });
};

beforeEach(async () => {
  resetSnapshotCacheForTest();
  resetLastImportForTest();
  resetImportOutcomeForTest();
  resetMotherPlanForTest();
  resetTargetModeForTest();
  window.localStorage.clear();
  await clearAllSnapshots();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('dev 版导入 JSON', () => {
  test('开发版在「导出 / 数据来源」里渲染导入 JSON 入口', () => {
    render(<ImportPanel />);
    expect(screen.getByTestId('import-dev-json')).toBeInTheDocument();
    expect(screen.getByTestId('import-dev-json-button')).toHaveTextContent('选择文件');
    expect(screen.getByTestId('import-dev-json-input')).toHaveAttribute(
      'accept',
      '.json,.pcap,.pcapng,application/json,application/vnd.tcpdump.pcap',
    );
  });

  test('生产构建不出现导入 JSON 入口（反向用例）', () => {
    vi.stubEnv('DEV', false);
    render(<ImportPanel />);
    expect(screen.queryByTestId('import-dev-json')).toBeNull();
    expect(screen.queryByTestId('import-dev-json-input')).toBeNull();
  });

  test('离线构建（DEV=false + VITE_EAVON_OFFLINE=1）出现导入入口，走离线文案，且能导入备份 JSON', async () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    await writeSnapshots([localSnapshot]);
    await refreshSnapshots();
    render(<ImportPanel />);

    const section = screen.getByTestId('import-dev-json');
    expect(section).toHaveTextContent('离线版 · 支持备份 JSON、抓包 JSON 与 .pcap');
    expect(section).not.toHaveTextContent('仅开发版');
    expect(screen.getByTestId('import-dev-json-button')).toHaveTextContent('选择文件');

    // 复用备份夹具：合并导入（本地独有账号保留），采用备份里的目标模式与收集计划
    await pickFile(
      backupJson({ targetMode: 'medal', motherPlan: ['egg:3005'] }),
      '小布助手备份-2026-12-16.json',
    );
    await waitFor(() =>
      expect(screen.getByTestId('import-dev-json-message')).toHaveTextContent('新增 1'),
    );
    const snapshots = await listSnapshots();
    expect(snapshots.map((s) => s.accountName).sort()).toEqual(['备份号', '本机号']);
    expect(window.localStorage.getItem('roco.targetMode')).toBe('medal');
    expect(getMotherPlan()).toEqual(['egg:3005']);

    // 底部导出提示改为离线口径：不再说「不能再导入 / 换设备请用同账号登录同步」
    fireEvent.click(screen.getByTestId('import-more-toggle'));
    const moreBody = screen.getByTestId('import-more-body');
    expect(moreBody).toHaveTextContent('导入请在上方选文件（支持备份 JSON、抓包 JSON 与 .pcap）');
    expect(moreBody).not.toHaveTextContent('本应用不能再导入');
    expect(moreBody).not.toHaveTextContent('换设备请用同账号登录同步');
  });

  test('普通生产构建（DEV=false，flag 未设）导出提示保持原文（反向用例）', () => {
    vi.stubEnv('DEV', false);
    render(<ImportPanel />);
    expect(screen.queryByTestId('import-dev-json')).toBeNull();
    fireEvent.click(screen.getByTestId('import-more-toggle'));
    expect(screen.getByTestId('import-more-body')).toHaveTextContent(
      '本应用不能再导入，换设备请用同账号登录同步',
    );
  });

  test('导入备份 JSON：合并进本地（本地独有账号保留），采用备份里的目标模式与收集计划', async () => {
    await writeSnapshots([localSnapshot]);
    await refreshSnapshots();
    render(<ImportPanel />);

    await pickFile(
      backupJson({ targetMode: 'medal', motherPlan: ['egg:3005'] }),
      '小布助手备份-2026-12-16.json',
    );

    await waitFor(() =>
      expect(screen.getByTestId('import-dev-json-message')).toHaveTextContent('新增 1'),
    );
    const snapshots = await listSnapshots();
    expect(snapshots.map((s) => s.accountName).sort()).toEqual(['备份号', '本机号']);
    expect(window.localStorage.getItem('roco.targetMode')).toBe('medal');
    expect(getMotherPlan()).toEqual(['egg:3005']);
    expect(getLastImportResult()).toBeNull();
  });

  test('导入抓包 JSON：按账号入库并提示账号数', async () => {
    render(<ImportPanel />);

    await pickFile(JSON.stringify(captureFixture), 'capture.json');

    await waitFor(() =>
      expect(screen.getByTestId('import-dev-json-message')).toHaveTextContent('1 个账号'),
    );
    expect((await listSnapshots()).length).toBeGreaterThan(0);
  });

  test('导入 .pcap：按抓包文件解码入库，不报 JSON 解析错误', async () => {
    render(<ImportPanel />);

    await pickFile(new Uint8Array(pcapFixture), 'capture.pcap');

    await waitFor(
      () => expect(screen.getByTestId('import-dev-json-message')).toHaveTextContent('个账号'),
      { timeout: 15000 },
    );
    expect(screen.queryByTestId('import-dev-json-error')).toBeNull();
    expect((await listSnapshots()).length).toBeGreaterThan(0);
  }, 20000);

  test('不是合法 JSON：给出可读错误，不写入数据', async () => {
    render(<ImportPanel />);

    await pickFile('{ not json', 'broken.json');

    await waitFor(() =>
      expect(screen.getByTestId('import-dev-json-error')).toHaveTextContent('JSON'),
    );
    expect(await listSnapshots()).toEqual([]);
  });
});
