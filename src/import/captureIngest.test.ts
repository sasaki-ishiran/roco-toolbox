import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { getImportOutcome, resetImportOutcomeForTest } from '../ui/importOutcomeStore';
import { resetLastImportForTest } from '../storage/lastImportStore';
import { clearAllSnapshots, listSnapshots } from '../storage/snapshots';
import { resetSnapshotCacheForTest } from '../storage/snapshotStore';
import { consumePendingShares, ingestCaptureFiles } from './captureIngest';
import { decodeUrlInWorker } from '../pcap/decodeInWorker';
import { takeNativeShare } from '../share/nativeShare';

vi.mock('../api/analytics', () => ({
  track: vi.fn(),
  analyticsEnabled: () => false,
  setAnalyticsEnabled: vi.fn(),
}));

vi.mock('../pcap/decodeInWorker', () => ({ decodeUrlInWorker: vi.fn() }));

vi.mock('../share/nativeShare', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../share/nativeShare')>();
  return { ...actual, takeNativeShare: vi.fn() };
});

const fixture = JSON.parse(
  readFileSync(resolve(process.cwd(), 'src/domain/__fixtures__/backup-sample.json'), 'utf8'),
);
const COLLECTOR_URL = 'https://roco-share.invalid/collector/12345678-1234-1234-1234-123456789abc';

beforeEach(async () => {
  await clearAllSnapshots();
  resetSnapshotCacheForTest();
  resetImportOutcomeForTest();
  resetLastImportForTest();
  vi.mocked(takeNativeShare).mockReturnValue(null);
  vi.mocked(decodeUrlInWorker).mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  window.__rocoPendingShare = undefined;
});

describe('采集入库（壳内采集与文件导入共用）', () => {
  test('壳内采集数据经 roco-share 注入后：解码 → 写库 → 结果到 saved', async () => {
    vi.mocked(takeNativeShare).mockReturnValue({
      kind: 'capture',
      name: 'capture-1.pcap',
      url: COLLECTOR_URL,
    });
    vi.mocked(decodeUrlInWorker).mockResolvedValue({ payload: fixture } as never);

    await consumePendingShares((file, label, readFile) =>
      ingestCaptureFiles({ files: [file], snapshots: [], sourceLabel: label, readFile }),
    );

    // 走的是 Worker 解码（元数据留在 UI 线程，字节在 Worker 里读）
    expect(decodeUrlInWorker).toHaveBeenCalledTimes(1);

    const stored = await listSnapshots();
    expect(stored).toHaveLength(1);
    expect(stored[0].gameId).toBe(1000001);

    const outcome = getImportOutcome();
    expect(outcome.local).toBe('saved');
    expect(outcome.cloud).toBe('not-enabled');
    expect(outcome.message).toContain('已解析并导入本机采集数据（capture-1.pcap）');
  });

  test('入库函数自己也能写库（桌面「解析并导入」走同一条路）', async () => {
    const file = new File([JSON.stringify(fixture)], 'capture.json', { type: 'application/json' });

    const imported = await ingestCaptureFiles({ files: [file], snapshots: [] });

    expect(imported).toHaveLength(1);
    expect(imported?.[0].accountName).toBeTruthy();
    expect(await listSnapshots()).toHaveLength(1);
    expect(getImportOutcome().local).toBe('saved');
  });

  test('离线自持包：文本分享（备份 JSON / 抓包 JSON）包成 application/json 的 File 交给回调，带来源文案', async () => {
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    const text = JSON.stringify({ type: 'roco-toolbox-backup', accounts: [] });
    vi.mocked(takeNativeShare).mockReturnValue({ kind: 'text', name: 'backup.json', text });
    const received: Array<{ file: File; label: string; readFile?: unknown }> = [];

    await consumePendingShares(async (file, label, readFile) => {
      received.push({ file, label, readFile });
      return [];
    });

    expect(received).toHaveLength(1);
    expect(received[0].file).toBeInstanceOf(File);
    expect(received[0].file.name).toBe('backup.json');
    expect(received[0].file.type).toBe('application/json');
    expect(await received[0].file.text()).toBe(text);
    expect(received[0].label).toBe('已导入分享进来的数据（backup.json）');
    // 文本分享没有壳内 collector URL 的 Worker readFile
    expect(received[0].readFile).toBeUndefined();
  });

  test('离线自持包：文本分享没给文件名时兜底 shared.json', async () => {
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    vi.mocked(takeNativeShare).mockReturnValue({ kind: 'text', name: '', text: '{"x":1}' });
    const names: string[] = [];
    const labels: string[] = [];

    await consumePendingShares(async (file, label) => {
      names.push(file.name);
      labels.push(label);
      return [];
    });

    expect(names).toEqual(['shared.json']);
    expect(labels).toEqual(['已导入分享进来的数据（shared.json）']);
  });

  test('非离线：takeNativeShare 对文本返回 null → 不调用回调（旧行为）', async () => {
    vi.mocked(takeNativeShare).mockReturnValue(null);
    const ingest = vi.fn(async () => null);
    await consumePendingShares(ingest);
    expect(ingest).not.toHaveBeenCalled();
  });
});
