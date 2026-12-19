import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ImportOutcomeNotice } from './ImportOutcomeNotice';
import { beginImport, resetImportOutcomeForTest, updateImportOutcome } from './importOutcomeStore';

beforeEach(() => {
  resetImportOutcomeForTest();
  localStorage.clear();
});

const withOutcome = (patch: Parameters<typeof updateImportOutcome>[1]) => {
  act(() => {
    const operationId = beginImport();
    updateImportOutcome(operationId, { local: 'saved', ...patch });
  });
};

describe('ImportOutcomeNotice（小组下线后只剩本机 / 私有云两行）', () => {
  test('空闲时不渲染', () => {
    render(<ImportOutcomeNotice />);
    expect(screen.queryByTestId('import-outcome')).toBeNull();
  });

  test('本机已保存 + 未开启同步：只给两行事实，没有第三行小组状态', () => {
    withOutcome({ cloud: 'not-enabled' });
    render(<ImportOutcomeNotice onOpenSync={() => undefined} />);
    expect(screen.getByTestId('import-outcome-local')).toHaveTextContent('已保存到本机');
    expect(screen.getByTestId('import-outcome-sync')).toHaveTextContent('去开启');
    expect(screen.queryByTestId('import-outcome-group')).toBeNull();
    expect(screen.queryByText(/小组/)).toBeNull();
  });

  test('导入失败：写失败原因，不显示同步动作', () => {
    act(() => {
      const operationId = beginImport();
      updateImportOutcome(operationId, { local: 'failed', message: '解析失败' });
    });
    render(<ImportOutcomeNotice />);
    expect(screen.getByTestId('import-outcome-local')).toHaveTextContent('导入失败 · 解析失败');
  });

  test('私有云同步失败：给「去处理」并回调 onOpenSync', () => {
    let opened = 0;
    withOutcome({ cloud: 'failed' });
    render(<ImportOutcomeNotice onOpenSync={() => { opened += 1; }} />);
    screen.getByTestId('import-outcome-sync').click();
    expect(opened).toBe(1);
    expect(screen.getByTestId('import-outcome-sync')).toHaveTextContent('去处理');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test('离线自持包（VITE_EAVON_OFFLINE=1）：只显示本机那一行，不渲染「未开启私有同步」同步行', () => {
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    withOutcome({ cloud: 'not-enabled' });
    render(<ImportOutcomeNotice onOpenSync={() => undefined} />);

    expect(screen.getByTestId('import-outcome-local')).toHaveTextContent('已保存到本机');
    expect(screen.queryByTestId('import-outcome-sync')).toBeNull();
    expect(screen.getByTestId('import-outcome')).not.toHaveTextContent('未开启私有同步');
    expect(screen.getByTestId('import-outcome').children).toHaveLength(1);
  });

  test('离线自持包：导入失败只显示本机失败原因，不附带私有云 / 云端文案', () => {
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    act(() => {
      const operationId = beginImport();
      updateImportOutcome(operationId, { local: 'failed', message: '解析失败' });
    });
    render(<ImportOutcomeNotice />);
    expect(screen.getByTestId('import-outcome-local')).toHaveTextContent('导入失败 · 解析失败');
    const text = screen.getByTestId('import-outcome').textContent ?? '';
    expect(text).not.toContain('未开启私有同步');
    expect(text).not.toContain('私有云');
  });
});
