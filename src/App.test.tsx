import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import App from './App';
import { CHANGELOG } from './data/changelog';
import type { AccountSnapshot } from './domain/parseBackup';
import { resetSnapshotCacheForTest } from './storage/snapshotStore';
import { clearAllSnapshots, saveSnapshot } from './storage/snapshots';
import { TOUR_SEGMENT_ORDER, TOUR_VERSION } from './ui/tour';

/**
 * 让「收集」页在指定用例里抛错，模拟页面子树崩溃 —— 验证页面级错误边界（摘取 PR #24）。
 * 其余用例该标志为 null，走的仍是真实 Collection 实现。
 */
const collectionBoom = vi.hoisted(() => ({ error: null as Error | null }));

vi.mock('./ui/Collection', async () => {
  const actual = await vi.importActual<typeof import('./ui/Collection')>('./ui/Collection');
  function CollectionWithBoomGuard(props: Parameters<typeof actual.Collection>[0]) {
    if (collectionBoom.error) throw collectionBoom.error;
    return <actual.Collection {...props} />;
  }
  return { ...actual, Collection: CollectionWithBoomGuard };
});

const snapshot = (accountName: string): AccountSnapshot => ({
  accountName,
  gameId: 1,
  exportedAt: '',
  importedAt: new Date().toISOString(),
  pets: [],
  eggs: [],
});

/** 把首启弹窗 / 各页引导标为已读，避免它们挡在页面中间 */
const presetFirstRunSeen = () => {
  for (const segment of TOUR_SEGMENT_ORDER) {
    window.localStorage.setItem(`roco.tourSeen.${segment}`, TOUR_VERSION);
  }
  if (CHANGELOG[0]) window.localStorage.setItem('roco.changelogSeen', CHANGELOG[0].id);
};

afterEach(async () => {
  window.localStorage.clear();
  await clearAllSnapshots();
  resetSnapshotCacheForTest();
});

describe('App', () => {
  test('首页显示看板标题', () => {
    presetFirstRunSeen();
    render(<App />);
    expect(screen.getByRole('heading', { name: '小布助手' })).toBeDefined();
  });

  test('顶部有手动刷新按钮（卡在旧缓存时的兜底）', () => {
    presetFirstRunSeen();
    render(<App />);
    expect(screen.getByTestId('app-refresh')).toHaveTextContent('刷新');
  });

  test('重开应用回到上次停留的页签（关后台不会掉回导入页）', () => {
    presetFirstRunSeen();
    window.localStorage.setItem('roco.lastTab', 'swap');
    render(<App />);
    expect(screen.getByTestId('collection-groups')).toBeTruthy();
  });

  test('壳把采集内容注入时自动切到「我的」（否则分享会被静默搁置）', async () => {
    presetFirstRunSeen();
    await saveSnapshot(snapshot('账号甲'));
    resetSnapshotCacheForTest();

    render(<App />);
    // 2026-10-25：导入后不再自动跳看板，首次打开也停在「我的」
    await waitFor(() => expect(screen.getByTestId('profile-home')).toBeDefined());

    fireEvent(window, new Event('roco-share'));

    await waitFor(() => expect(screen.getByTestId('profile-home')).toBeDefined());
    // 文件导入 UI 已删除；分享消费改由首页级的 captureIngest 监听接管
    expect(screen.queryByTestId('import-input')).toBeNull();
  });

  test('没有蛋仓数据时换蛋页给中性落点，点按钮回「我的 · 游戏数据」', async () => {
    presetFirstRunSeen();
    await saveSnapshot(snapshot('账号甲'));
    resetSnapshotCacheForTest();
    window.localStorage.setItem('roco.lastTab', 'swap');
    window.localStorage.setItem('roco.swapView', 'sharing');

    render(<App />);
    // 2026-12-08 S35 小组下线：换蛋页不再引导去「我的 · 小组」
    const hint = screen.getByTestId('group-feed-hint');
    expect(hint).toHaveTextContent('集市 · 蛋仓');
    expect(screen.queryByTestId('group-login-hint')).toBeNull();
    fireEvent.click(screen.getByTestId('group-go-profile'));
    await waitFor(() => expect(screen.getByTestId('profile-home')).toBeTruthy());
    expect(screen.queryByTestId('personal-eggs')).toBeNull();
    expect(screen.queryByTestId('group-personal')).toBeNull();
  });

  test('全站渲染文本不出现「小组 / 组内广场 / 我的收集」（反向用例）', async () => {
    presetFirstRunSeen();
    render(<App />);
    for (const label of ['看板', '家园', '收集', '换蛋', '我的']) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      await waitFor(() => expect(screen.getByRole('heading', { name: '小布助手' })).toBeTruthy());
      const text = document.body.textContent ?? '';
      expect(text, `${label} 页`).not.toContain('小组');
      expect(text, `${label} 页`).not.toContain('组内广场');
      expect(text, `${label} 页`).not.toContain('我的收集');
    }
  });

  test('顶部「教程」重播当前页引导，关闭后仍停在原页面', () => {
    presetFirstRunSeen();
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '收集' }));
    fireEvent.click(screen.getByTestId('collection-kind-studs'));
    expect(screen.getByTestId('collection-kind-studs')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('guide-open'));
    expect(screen.getByTestId('tour-root')).toBeDefined();
    // 分页教程没有首启收尾步，一次跳过即关闭。
    fireEvent.click(screen.getByTestId('tour-skip'));

    expect(screen.queryByTestId('tour-root')).toBeNull();
    // 页面没有被卸载重挂：仍是收集页（引导首步会把子视图切回母本）
    expect(screen.getByTestId('collection-kinds')).toBeTruthy();
  });

  test('受限存储（读页签键抛错）不白屏', () => {
    const realGetItem = Storage.prototype.getItem;
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
      if (key === 'roco.lastTab' || key === 'roco.swapView') throw new Error('storage disabled');
      return realGetItem.call(this, key);
    });
    try {
      render(<App />);
      expect(screen.getByRole('heading', { name: '小布助手' })).toBeDefined();
    } finally {
      spy.mockRestore();
    }
  });

  /**
   * 2026-12-08 S35：删掉「我的 · 身份 / 积分」二级分区的滚动恢复用例。
   * 2026-12-08 起这两个入口都改成悬浮窗（`40141bd`），App 里「open-profile 到非 data 分区」
   * 已经没有任何界面入口；这条用例从那天起就点不动了（点身份卡不再切分区）。
   * 纯函数的滚动口径仍由 `src/ui/profileScroll.test.ts` 覆盖；以后若恢复二级分区再补回。
   */
});

/**
 * 2026-11-29 R12：桌面壳没有应用内悬浮球。
 *
 * 用户原话「电脑版不要悬浮球，只要悬浮窗」。这里用采集中的桥证明：同样是采集中，
 * 普通网页 / 安卓壳仍然画球（手机功能不受影响），只有带 `window.rocoDesktop` 的桌面壳不画。
 */
describe('桌面壳不要应用内悬浮球（R12）', () => {
  const capturingBridge = () => {
    const stateJson = JSON.stringify({
      version: 1, supported: true, phase: 'capturing', message: '',
      packets: 1, bytes: 1, files: [], progressVersion: 1,
      fileId: 'capture-1.pcap', savedBytes: 1,
    });
    window.RocoCapture = { getState: () => stateJson } as unknown as Window['RocoCapture'];
  };

  afterEach(() => {
    delete window.RocoCapture;
    delete window.rocoDesktop;
  });

  test('采集中：网页照旧画球，桌面壳不画', async () => {
    presetFirstRunSeen();
    capturingBridge();

    // 普通网页 / 安卓壳：采集进行中照旧有应用内悬浮球
    const web = render(<App />);
    await waitFor(() => expect(screen.getByTestId('battle-hud-orb')).toBeTruthy());
    web.unmount();

    // 桌面壳：有 window.rocoDesktop，采集进行中也不渲染悬浮球（改由置顶小窗显示）
    window.rocoDesktop = {
      platform: 'win32',
      version: '1',
      updateNearbyOverlay: vi.fn(() => ''),
    };
    render(<App />);
    // 等悬浮球自己的状态轮询跑完，确认不是「还没读到采集状态」才没有球
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
    expect(screen.queryByTestId('battle-hud-orb')).toBeNull();
    expect(window.RocoCapture).toBeTruthy();
  });
});
/**
 * 页面级错误边界（摘取 friend PR #24）：
 * 某一页子树抛错时显示兜底而不是整页白屏；顶部标题 / 页签（全局导航）不受影响；
 * 点「重新载入」清掉错误态即可恢复；切到别的页签也会自动复位。
 */
describe('App 页面级错误边界', () => {
  afterEach(() => {
    collectionBoom.error = null;
  });

  test('页面子树抛错时显示兜底而不是白屏，顶部导航仍在', async () => {
    presetFirstRunSeen();
    collectionBoom.error = new Error('收集页渲染爆炸');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(<App />);
      fireEvent.click(screen.getByRole('button', { name: '收集' }));

      await waitFor(() => expect(screen.getByTestId('page-error-boundary')).toBeTruthy());
      expect(screen.getByTestId('page-error-boundary')).toHaveTextContent('收集页刚刚出错了');
      // 全局导航在错误边界外面：标题与页签照常可用，不是白屏
      expect(screen.getByRole('heading', { name: '小布助手' })).toBeDefined();
      expect(screen.getByRole('button', { name: '看板' })).toBeDefined();
      expect(screen.getByRole('button', { name: '收集' })).toBeDefined();
    } finally {
      spy.mockRestore();
    }
  });

  test('点「重新载入」后恢复页面内容', async () => {
    presetFirstRunSeen();
    collectionBoom.error = new Error('第一次渲染爆炸');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(<App />);
      fireEvent.click(screen.getByRole('button', { name: '收集' }));
      await waitFor(() => expect(screen.getByTestId('page-error-boundary')).toBeTruthy());

      collectionBoom.error = null;
      fireEvent.click(screen.getByTestId('page-error-retry'));

      await waitFor(() => expect(screen.getByTestId('collection-kinds')).toBeTruthy());
      expect(screen.queryByTestId('page-error-boundary')).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  test('切到别的页签会复位错误态（错误不会传染到其他页）', async () => {
    presetFirstRunSeen();
    collectionBoom.error = new Error('收集页渲染爆炸');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(<App />);
      fireEvent.click(screen.getByRole('button', { name: '收集' }));
      await waitFor(() => expect(screen.getByTestId('page-error-boundary')).toBeTruthy());

      fireEvent.click(screen.getByRole('button', { name: '我的' }));

      await waitFor(() => expect(screen.queryByTestId('page-error-boundary')).toBeNull());
      expect(screen.getByTestId('profile-header')).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('离线自持包（VITE_EAVON_OFFLINE=1）', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test('旧书签落在换蛋页：离线改落看板，页签没有「换蛋」，顶栏没有「教程」，没有引导浮层', () => {
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    window.localStorage.setItem('roco.lastTab', 'swap');
    render(<App />);

    expect(screen.getByTestId('dashboard-page')).toBeTruthy();
    expect(screen.queryByTestId('collection-groups')).toBeNull();
    expect(screen.getByRole('button', { name: '看板' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('button', { name: '换蛋' })).toBeNull();
    expect(screen.getByRole('button', { name: '我的' })).toBeTruthy();
    expect(screen.queryByTestId('guide-open')).toBeNull();
    expect(screen.queryByTestId('tour-root')).toBeNull();
  });

  test('「我的」页：隐藏四入口与新手引导行，身份卡纯本机模式（无注册/登录/同步/切换），点名字与头像不弹登录相关入口', () => {
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    presetFirstRunSeen();
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '我的' }));

    expect(screen.getByTestId('profile-home')).toBeTruthy();
    expect(screen.queryByTestId('profile-quick-entries')).toBeNull();
    expect(screen.queryByTestId('profile-guide')).toBeNull();
    expect(screen.queryByTestId('profile-header-register')).toBeNull();
    expect(screen.queryByTestId('profile-header-action')).toBeNull();
    expect(screen.queryByTestId('profile-header-sync')).toBeNull();
    expect(screen.queryByTestId('profile-header-switch')).toBeNull();
    const name = screen.getByTestId('profile-header-name');
    expect(name).toHaveTextContent('本机模式');
    expect(name.textContent ?? '').not.toContain('未登录');
    expect(screen.getByTestId('profile-header-avatar').tagName).toBe('SPAN');

    fireEvent.click(screen.getByTestId('profile-header-avatar'));
    expect(screen.queryByText('登录后才能设置头像')).toBeNull();
    expect(screen.queryByTestId('profile-identity-panel')).toBeNull();
    expect(screen.queryByTestId('avatar-options')).toBeNull();
    // 采集卡仍在
    expect(screen.getByTestId('profile-collect-card')).toBeTruthy();
  });
});
