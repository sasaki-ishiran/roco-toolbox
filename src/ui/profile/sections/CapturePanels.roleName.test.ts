import { describe, expect, test } from 'vitest';
import { captureRoleName } from './CapturePanels';

/**
 * 2026-12-05 用户反馈：单次采集石岚的号，采集卡显示「正在采集 · 昭序」。
 * 根因是角色名取「第一个导入过的快照」，而快照顺序跟导入历史有关、跟这次采集无关。
 * 规则：以当前账号（ctx.accountName）为准，快照名只做兜底。
 */
const snap = (accountName: string, importedAt?: number) =>
  ({ accountName, importedAt } as unknown as { accountName: string; importedAt?: number });

describe('captureRoleName', () => {
  test('当前账号优先，不拿第一个导入过的快照', () => {
    const ctx = {
      accountName: '石岚',
      snapshots: [snap('昭序', 1), snap('石岚', 2)],
    } as never;
    expect(captureRoleName(ctx)).toBe('石岚');
  });

  test('当前账号为空时退回已导入快照的名字', () => {
    const ctx = { accountName: null, snapshots: [snap('昭序', 1)] } as never;
    expect(captureRoleName(ctx)).toBe('昭序');
  });

  test('都取不到时用「本机角色」兜底', () => {
    const ctx = { accountName: null, snapshots: [snap('未导入')] } as never;
    expect(captureRoleName(ctx)).toBe('本机角色');
  });
});
