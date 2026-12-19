import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { SettingsSection } from './SettingsSection';
import { makeCtx } from '../testContext';
import { clearLocalData } from '../../clearLocalData';
import { THEMES } from '../../theme/themeStore';

vi.mock('../../clearLocalData', () => ({
  clearLocalData: vi.fn().mockResolvedValue(undefined),
}));

afterEach(() => {
  cleanup();
  delete window.RocoCapture;
  vi.mocked(clearLocalData).mockClear();
  vi.unstubAllEnvs();
});

describe('更多与设置区块', () => {
  test('设置行收敛成 5 条，外观画风在第一行', () => {
    const onStartTour = vi.fn();
    render(<SettingsSection ctx={makeCtx({ onStartTour })} />);

    const list = screen.getByTestId('profile-settings-list');
    expect(list.firstElementChild).toHaveAttribute('data-testid', 'profile-settings-theme');
    expect(screen.getByTestId('profile-settings-theme')).toHaveTextContent('外观画风');

    fireEvent.click(screen.getByTestId('profile-guide'));
    expect(onStartTour).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('profile-settings-more')).toHaveTextContent('导出 / 数据来源');
    expect(screen.getByTestId('settings-analytics')).toHaveTextContent('使用统计');
    expect(screen.getByTestId('profile-settings-clear')).toHaveTextContent('清空本机数据');
  });

  test('「服务器地址」入口只在测试构建（VITE_ANNOTATOR=1）出现，点了打开地址面板', () => {
    vi.stubEnv('VITE_ANNOTATOR', '0');
    render(<SettingsSection ctx={makeCtx()} />);
    expect(screen.queryByTestId('profile-settings-server')).toBeNull();
    cleanup();

    vi.stubEnv('VITE_ANNOTATOR', '1');
    render(<SettingsSection ctx={makeCtx()} />);
    expect(screen.getByTestId('profile-settings-server')).toHaveTextContent('服务器地址');
    fireEvent.click(screen.getByTestId('profile-settings-server'));
    expect(screen.getByTestId('server-address-editor')).toBeInTheDocument();
  });

  test('「我的身份」「附近精灵」两行已从设置里删掉（入口在卡片 / 身份卡上）', () => {
    render(<SettingsSection ctx={makeCtx()} />);
    expect(screen.queryByTestId('profile-section-identity')).toBeNull();
    expect(screen.queryByTestId('data-view-nearby')).toBeNull();
  });

  test('使用统计在设置分组里可直接关闭（隐私开关不藏进弹层）', () => {
    window.localStorage.removeItem('roco.analyticsOff');
    render(<SettingsSection ctx={makeCtx()} />);

    const toggle = screen.getByTestId('analytics-toggle');
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(window.localStorage.getItem('roco.analyticsOff')).toBe('1');
  });

  test('清空本机数据：二次确认写清「云端还在 / 不可撤销」，确认后关闭弹层', async () => {
    render(<SettingsSection ctx={makeCtx()} />);

    fireEvent.click(screen.getByTestId('profile-settings-clear'));
    expect(screen.getByTestId('clear-local-dialog')).toBeInTheDocument();
    const body = screen.getByTestId('clear-local-body');
    expect(body).toHaveTextContent('云端那份还在');
    expect(body).toHaveTextContent('此操作不可撤销');
    expect(body).toHaveTextContent('先同步一次');

    fireEvent.click(screen.getByTestId('clear-local-confirm'));
    await waitFor(() => expect(clearLocalData).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId('clear-local-dialog')).toBeNull());
  });

  test('诊断导出原包只在测试站出现，正式站不渲染', () => {
    render(<SettingsSection ctx={makeCtx()} hostname="test.roco-toolbox.pages.dev" />);
    expect(screen.getByTestId('diagnostic-capture-export')).toBeInTheDocument();
    cleanup();
    render(<SettingsSection ctx={makeCtx()} hostname="roco-toolbox.pages.dev" />);
    expect(screen.queryByTestId('diagnostic-capture-export')).toBeNull();
  });

  test('点导出调用 shareCapture(最新文件) 并回显结果', async () => {
    const file = { id: 'capture-123.pcap', name: 'capture-123.pcap', size: 1234, createdAt: 123, valid: true };
    const shareCapture = vi.fn(() => '');
    window.RocoCapture = {
      getState: () => JSON.stringify({
        version: 1, supported: true, phase: 'idle', message: '', packets: 0, bytes: 0, files: [file],
      }),
      shareCapture,
    };
    render(<SettingsSection ctx={makeCtx()} hostname="test.roco-toolbox.pages.dev" />);
    fireEvent.click(screen.getByTestId('diagnostic-export-capture'));
    await waitFor(() => expect(shareCapture).toHaveBeenCalledWith(file.id));
    await waitFor(() => expect(screen.getByTestId('diagnostic-export-message')).toHaveTextContent(file.name));
  });

  test('没有采集文件时给出明确提示', async () => {
    window.RocoCapture = {
      getState: () => JSON.stringify({
        version: 1, supported: true, phase: 'idle', message: '', packets: 0, bytes: 0, files: [],
      }),
      shareCapture: vi.fn(() => ''),
    };
    render(<SettingsSection ctx={makeCtx()} hostname="test.roco-toolbox.pages.dev" />);
    fireEvent.click(screen.getByTestId('diagnostic-export-capture'));
    await waitFor(() => expect(screen.getByTestId('diagnostic-export-message')).toHaveTextContent('还没有本机采集文件'));
  });

  test('外观画风：3:1 卡片网格，10 档各自带本档底色，点一下就切档', () => {
    render(<SettingsSection ctx={makeCtx()} />);
    fireEvent.click(screen.getByTestId('profile-settings-theme'));

    const cards = screen.getAllByTestId(/^theme-option-/);
    expect(cards).toHaveLength(THEMES.length);
    expect(screen.getByTestId('theme-grid')).toHaveClass('grid-cols-2');
    for (const card of cards) expect(card.className).toContain('aspect-[3/1]');

    // 卡底直接用该档的页底色，深色档自动转白字
    expect(cards[0]).toHaveStyle({ backgroundColor: 'rgb(248, 250, 252)' });
    const dark = screen.getByTestId('theme-option-editorial');
    expect(dark).toHaveStyle({ backgroundColor: 'rgb(20, 18, 15)' });
    expect(dark).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(dark);
    expect(screen.getByTestId('theme-option-editorial')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('profile-settings-theme')).toHaveTextContent('暗黑刊物');

    // 收尾切回默认，避免污染其它用例
    fireEvent.click(screen.getByTestId('theme-option-native'));
  });

  test('横屏时外观卡一行最多三个', () => {
    const backup = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('landscape'),
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      render(<SettingsSection ctx={makeCtx()} />);
      fireEvent.click(screen.getByTestId('profile-settings-theme'));
      expect(screen.getByTestId('theme-grid')).toHaveClass('grid-cols-3');
    } finally {
      window.matchMedia = backup;
    }
  });

  test('离线自持包（VITE_EAVON_OFFLINE=1）：不渲染「新手引导」行；清空弹层只说本机，不提云端 / 重新登录同步', () => {
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    render(<SettingsSection ctx={makeCtx()} />);

    expect(screen.queryByTestId('profile-guide')).toBeNull();
    expect(screen.queryByText('新手引导')).toBeNull();
    // 其余行照常：外观画风 / 导出 / 使用统计 / 清空本机数据
    expect(screen.getByTestId('profile-settings-theme')).toBeTruthy();
    expect(screen.getByTestId('profile-settings-more')).toBeTruthy();
    expect(screen.getByTestId('settings-analytics')).toBeTruthy();
    expect(screen.getByTestId('profile-settings-clear')).toBeTruthy();

    fireEvent.click(screen.getByTestId('profile-settings-clear'));
    const body = screen.getByTestId('clear-local-body');
    expect(body).toHaveTextContent('此操作不可撤销');
    expect(body).toHaveTextContent('导出备份');
    expect(body).not.toHaveTextContent('云端');
    expect(body).not.toHaveTextContent('重新登录');
    expect(body).not.toHaveTextContent('同步一次');
  });
});
