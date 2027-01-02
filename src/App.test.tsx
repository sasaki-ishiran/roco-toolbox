import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import App from './App';
import { CHANGELOG } from './data/changelog';
import type { AccountSnapshot } from './domain/parseBackup';
import { resetSnapshotCacheForTest } from './storage/snapshotStore';
import { clearAllSnapshots, saveSnapshot } from './storage/snapshots';
import { BACK_STACK_STATE_KEY, resetBackStack } from './ui/historyBackStack';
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
  cleanup();
  resetBackStack();
  window.history.replaceState({}, '');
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

  test('重开应用回到上次停留的页签（关后台不会掉回导入页）', async () => {
    presetFirstRunSeen();
    window.localStorage.setItem('roco.lastTab', 'swap');
    render(<App />);
    expect(await screen.findByTestId('collection-groups', {}, { timeout: 10000 })).toBeTruthy();
  });

  test('壳把采集内容注入时自动切到「我的」（否则分享会被静默搁置）', async () => {
    presetFirstRunSeen();
    await saveSnapshot(snapshot('账号甲'));
    resetSnapshotCacheForTest();

    render(<App />);
    // 2026-10-25：导入后不再自动跳看板，首次打开也停在「我的」
    await waitFor(() => expect(screen.getByTestId('profile-home')).toBeDefined(), {
      timeout: 10000,
    });

    fireEvent(window, new Event('roco-share'));

    await waitFor(() => expect(screen.getByTestId('profile-home')).toBeDefined(), {
      timeout: 10000,
    });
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
    const hint = await screen.findByTestId('group-feed-hint');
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
    for (const label of ['首页', '看板', '收集', '换蛋']) {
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

      fireEvent.click(screen.getByRole('button', { name: '首页' }));

      await waitFor(() => expect(screen.queryByTestId('page-error-boundary')).toBeNull());
      expect(screen.getByTestId('profile-header')).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('方案 A：一级 4 主页保留主 Tab，二级小功能页独立全屏且有单层返回顶栏', () => {
  test('一级 4 主页（首页 / 看板 / 收集 / 换蛋）始终保留顶部通栏与 4 主 Tab', async () => {
    presetFirstRunSeen();
    render(<App />);
    for (const label of ['首页', '看板', '收集', '换蛋']) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      await waitFor(() => expect(screen.getByTestId('app-chrome')).toBeTruthy());
      expect(screen.getByTestId('tab-nav-segments')).toBeTruthy();
      expect(screen.getByTestId('app-refresh')).toBeTruthy();
    }
  });

  test('进入附近雷达（nearby）：保留「小布助手」通栏，TabNav 保持挂载不卸载并由浮层覆盖，点返回回首页', async () => {
    presetFirstRunSeen();
    render(<App />);
    const nearbyEntry = await screen.findByTestId('profile-nearby-more', {}, { timeout: 10000 });
    const tabNavEl = screen.getByTestId('tab-nav-segments');
    fireEvent.click(nearbyEntry);

    await waitFor(() => expect(screen.getByTestId('nearby-page')).toBeTruthy());
    expect(screen.queryByTestId('app-chrome')).toBeNull();
    expect(screen.getByTestId('app-topbar')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '小布助手' })).toBeTruthy();
    // TabNav 保持同一 DOM 实例不卸载（杜绝退出时 44px 高度跳动），仅标记 aria-hidden 并由 z-40 浮层覆盖
    expect(screen.getByTestId('tab-nav-segments')).toBe(tabNavEl);
    expect(tabNavEl.closest('nav[data-tour="tab-nav"]')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('nearby-back-home')).toBeTruthy();
    // 附近页独立于 profile-page 之外；原首页留在下方保活层不设 display:none，避免返回重排闪烁
    expect(screen.getByTestId('profile-page').contains(screen.getByTestId('nearby-page'))).toBe(false);
    expect(screen.getByTestId('profile-keepalive-shell')).toHaveAttribute('aria-hidden', 'true');

    fireEvent.click(screen.getByTestId('nearby-back-home'));
    await waitFor(() => expect(screen.getByTestId('profile-keepalive-shell')).not.toHaveAttribute('aria-hidden'));
    expect(screen.getByTestId('profile-home')).toBeTruthy();
    expect(screen.getByTestId('app-chrome')).toBeTruthy();
    expect(screen.getByTestId('tab-nav-segments')).toBe(tabNavEl);
    expect(tabNavEl.closest('nav[data-tour="tab-nav"]')).not.toHaveAttribute('aria-hidden');
  });

  test('6+4：家园记录 / 精灵赐福仍是独立页（留通栏藏 Tab）；背包 / 图鉴 / 蛋仓回页内（通栏和 Tab 都在）', async () => {
    presetFirstRunSeen();
    render(<App />);
    await screen.findByTestId('profile-home', {}, { timeout: 10000 });

    // 1) 家园记录（扩展玩法：统一 ExtensionOverlay 浮层，保留小布助手通栏，TabNav 保持挂载由浮层覆盖）
    fireEvent.click(screen.getByTestId('home-extra-tile-homeland'));
    await waitFor(() => expect(screen.getByTestId('home-page')).toBeTruthy());
    expect(screen.queryByTestId('app-chrome')).toBeNull();
    expect(screen.getByTestId('app-topbar')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '小布助手' })).toBeTruthy();
    expect(
      screen.getByTestId('tab-nav-segments').closest('nav[data-tour="tab-nav"]'),
    ).toHaveAttribute('aria-hidden', 'true');
    fireEvent.click(screen.getByTestId('home-back-to-profile'));
    await waitFor(() => expect(screen.getByTestId('app-chrome')).toBeTruthy());

    // 2) 精灵背包（核心常用：收集页内子视图，不再套独立页壳）
    fireEvent.click(screen.getByTestId('home-grid-tile-inventory'));
    await waitFor(() => expect(screen.getByTestId('collection-kind-inventory')).toBeTruthy());
    expect(screen.getByTestId('app-chrome')).toBeTruthy();
    expect(screen.getByTestId('tab-nav-segments')).toBeTruthy();
    expect(screen.queryByTestId('collection-back-to-profile')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '首页' }));
    await waitFor(() => expect(screen.getByTestId('app-chrome')).toBeTruthy());

    // 3) 精灵图鉴（核心常用：收集页内子视图）
    fireEvent.click(screen.getByTestId('home-grid-tile-pokedex'));
    await screen.findByTestId('pokedex', {}, { timeout: 10000 });
    expect(screen.getByTestId('app-chrome')).toBeTruthy();
    expect(screen.getByTestId('tab-nav-segments')).toBeTruthy();
    expect(screen.queryByTestId('collection-back-to-profile')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '首页' }));
    await screen.findByTestId('profile-home', {}, { timeout: 10000 });

    // 4) 我的蛋仓（核心常用：换蛋页内子视图）
    fireEvent.click(screen.getByTestId('home-grid-tile-egg-stock'));
    await waitFor(() => expect(screen.getByTestId('app-chrome')).toBeTruthy());
    expect(screen.queryByTestId('egg-stock-subpage')).toBeNull();
    expect(screen.getByTestId('tab-nav-segments')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '首页' }));
    await screen.findByTestId('profile-home', {}, { timeout: 10000 });

    // 5) 精灵赐福（扩展玩法：统一 ExtensionOverlay 浮层，保留小布助手通栏，TabNav 保持挂载由浮层覆盖）
    fireEvent.click(screen.getByTestId('home-extra-tile-blessing'));
    await waitFor(() => expect(screen.getByTestId('blessing-subpage')).toBeTruthy());
    expect(screen.queryByTestId('app-chrome')).toBeNull();
    expect(screen.getByTestId('app-topbar')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '小布助手' })).toBeTruthy();
    expect(
      screen.getByTestId('tab-nav-segments').closest('nav[data-tour="tab-nav"]'),
    ).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('blessing-back-to-profile')).toBeTruthy();
    fireEvent.click(screen.getByTestId('blessing-back-to-profile'));
    await waitFor(() => expect(screen.getByTestId('app-chrome')).toBeTruthy());
  });

  test('进入珍稀日历：保留顶部小布助手通栏、TabNav 保持挂载由浮层覆盖并使用统一返回顶栏', async () => {
    presetFirstRunSeen();
    render(<App />);
    await screen.findByTestId('profile-home', {}, { timeout: 10000 });
    const tabNavEl = screen.getByTestId('tab-nav-segments');

    fireEvent.click(screen.getByTestId('home-extra-tile-rare-calendar'));
    await waitFor(() => expect(screen.getByTestId('rare-calendar-overlay')).toBeTruthy());
    await waitFor(() => expect(screen.queryByTestId('app-chrome')).toBeNull());
    expect(screen.getByTestId('app-topbar')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '小布助手' })).toBeTruthy();
    expect(screen.getByTestId('tab-nav-segments')).toBe(tabNavEl);
    expect(tabNavEl.closest('nav[data-tour="tab-nav"]')).toHaveAttribute('aria-hidden', 'true');
    const closeBtn = screen.getByTestId('rare-calendar-close');
    expect(closeBtn.getAttribute('aria-label')).toBe('返回');
    expect(closeBtn.textContent?.trim()).toBe('');

    fireEvent.click(closeBtn);
    await waitFor(() => expect(screen.queryByTestId('rare-calendar-overlay')).toBeNull());
    await waitFor(() => expect(screen.getByTestId('app-chrome')).toBeTruthy());
    expect(screen.getByTestId('tab-nav-segments')).toBe(tabNavEl);
    expect(tabNavEl.closest('nav[data-tour="tab-nav"]')).not.toHaveAttribute('aria-hidden');
  });

  test('historyBackStack 侧滑 / 安卓返回键可从二级页逐层退回首页并恢复主 Tab', async () => {
    presetFirstRunSeen();
    render(<App />);
    await screen.findByTestId('profile-home', {}, { timeout: 10000 });

    fireEvent.click(screen.getByTestId('home-extra-tile-blessing'));
    await waitFor(() => expect(screen.getByTestId('blessing-subpage')).toBeTruthy());
    expect((window.history.state as Record<string, unknown>)[BACK_STACK_STATE_KEY]).toBe(1);

    act(() => {
      window.history.replaceState({}, '');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    await waitFor(() => expect(screen.getByTestId('profile-home')).toBeTruthy());
    expect(screen.getByTestId('app-chrome')).toBeTruthy();
    expect(screen.getByTestId('tab-nav-segments')).toBeTruthy();
  });

  test('首页保活（Keep-Alive）：进出附近奇遇 / 家园记录 / 精灵赐福再返回首页时，Profile 同一个实例不卸载重挂', async () => {
    presetFirstRunSeen();
    render(<App />);
    const initialHome = await screen.findByTestId('profile-home', {}, { timeout: 10000 });
    const shell = screen.getByTestId('profile-keepalive-shell');
    expect(shell).not.toHaveAttribute('aria-hidden');

    // 1) 附近奇遇
    fireEvent.click(screen.getByTestId('profile-nearby-more'));
    await waitFor(() => expect(screen.getByTestId('nearby-page')).toBeTruthy());
    expect(shell).toHaveAttribute('aria-hidden', 'true');
    expect(shell).not.toHaveAttribute('hidden');
    expect(screen.getByTestId('profile-home')).toBe(initialHome);
    fireEvent.click(screen.getByTestId('nearby-back-home'));
    await waitFor(() => expect(shell).not.toHaveAttribute('aria-hidden'));
    expect(screen.getByTestId('profile-home')).toBe(initialHome);

    // 2) 家园记录
    fireEvent.click(screen.getByTestId('home-extra-tile-homeland'));
    await waitFor(() => expect(screen.getByTestId('home-page')).toBeTruthy());
    expect(shell).toHaveAttribute('aria-hidden', 'true');
    expect(shell).not.toHaveAttribute('hidden');
    expect(screen.getByTestId('profile-home')).toBe(initialHome);
    fireEvent.click(screen.getByTestId('home-back-to-profile'));
    await waitFor(() => expect(shell).not.toHaveAttribute('aria-hidden'));
    expect(screen.getByTestId('profile-home')).toBe(initialHome);

    // 3) 精灵赐福
    fireEvent.click(screen.getByTestId('home-extra-tile-blessing'));
    await waitFor(() => expect(screen.getByTestId('blessing-subpage')).toBeTruthy());
    expect(shell).toHaveAttribute('aria-hidden', 'true');
    expect(shell).not.toHaveAttribute('hidden');
    expect(screen.getByTestId('profile-home')).toBe(initialHome);
    fireEvent.click(screen.getByTestId('blessing-back-to-profile'));
    await waitFor(() => expect(shell).not.toHaveAttribute('aria-hidden'));
    expect(screen.getByTestId('profile-home')).toBe(initialHome);
  });

  test('首页保活滚动恢复：从首页滚到下方进拓展玩法再返回时，恢复离开前的 scrollY', async () => {
    presetFirstRunSeen();
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const scrollHeightDesc = Object.getOwnPropertyDescriptor(document.documentElement, 'scrollHeight');
    const scrollYDesc = Object.getOwnPropertyDescriptor(window, 'scrollY');
    Object.defineProperty(document.documentElement, 'scrollHeight', { value: 2000, configurable: true });
    Object.defineProperty(window, 'scrollY', { value: 460, configurable: true });
    try {
      render(<App />);
      await screen.findByTestId('profile-home', {}, { timeout: 10000 });
      scrollToSpy.mockClear();

      fireEvent.click(screen.getByTestId('home-extra-tile-homeland'));
      await waitFor(() => expect(screen.getByTestId('home-page')).toBeTruthy());
      // 拓展玩法以 fixed 独立浮层覆盖，绝不重置底层 window 滚动位
      expect(scrollToSpy).not.toHaveBeenCalled();

      scrollToSpy.mockClear();
      fireEvent.click(screen.getByTestId('home-back-to-profile'));
      await waitFor(() => expect(screen.getByTestId('profile-keepalive-shell')).not.toHaveAttribute('aria-hidden'));
      // 返回首页时底层 window 原本就在 460，不额外调用 scrollTo(0)
      expect(scrollToSpy).not.toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'auto' });
    } finally {
      scrollToSpy.mockRestore();
      if (scrollHeightDesc) Object.defineProperty(document.documentElement, 'scrollHeight', scrollHeightDesc);
      if (scrollYDesc) Object.defineProperty(window, 'scrollY', scrollYDesc);
    }
  });

  test('ExtensionOverlay 统一浮层：4 个拓展玩法进出全程 TabNav 与首页均不卸载、不调用 scrollTo(0)、顶栏与滚动区隔离', async () => {
    presetFirstRunSeen();
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const scrollHeightDesc = Object.getOwnPropertyDescriptor(document.documentElement, 'scrollHeight');
    const scrollYDesc = Object.getOwnPropertyDescriptor(window, 'scrollY');
    Object.defineProperty(document.documentElement, 'scrollHeight', { value: 2000, configurable: true });
    Object.defineProperty(window, 'scrollY', { value: 320, configurable: true });
    try {
      render(<App />);
      const initialHome = await screen.findByTestId('profile-home', {}, { timeout: 10000 });
      const initialTabNav = screen.getByTestId('tab-nav-segments');
      const tabNavWrapper = initialTabNav.closest('nav[data-tour="tab-nav"]');
      scrollToSpy.mockClear();

      const cases = [
        {
          name: '珍稀刷新日历',
          triggerId: 'home-extra-tile-rare-calendar',
          overlayId: 'rare-calendar-overlay',
          contentId: 'rare-calendar',
          backId: 'rare-calendar-close',
          headerId: 'rare-calendar-header',
        },
        {
          name: '附近奇遇',
          triggerId: 'profile-nearby-more',
          overlayId: 'nearby-overlay',
          contentId: 'nearby-page',
          backId: 'nearby-back-home',
          headerId: 'nearby-topbar',
        },
        {
          name: '精灵赐福',
          triggerId: 'home-extra-tile-blessing',
          overlayId: 'blessing-overlay',
          contentId: 'blessing-subpage',
          backId: 'blessing-back-to-profile',
          headerId: 'subpage-header',
        },
        {
          name: '家园记录',
          triggerId: 'home-extra-tile-homeland',
          overlayId: 'home-overlay',
          contentId: 'home-page',
          backId: 'home-back-to-profile',
          headerId: 'subpage-header',
        },
      ] as const;

      for (const item of cases) {
        fireEvent.click(screen.getByTestId(item.triggerId));
        await waitFor(() => expect(screen.getByTestId(item.contentId)).toBeTruthy());

        // 1. 浮层通过 Portal 挂在 document.body 下，顶栏与正文滚动容器隔离
        const overlay = screen.getByTestId(item.overlayId);
        expect(overlay.parentElement).toBe(document.body);
        const header = screen.getByTestId(item.headerId);
        const scrollArea = screen.getByTestId(`${item.overlayId}-scroll`);
        expect(header.textContent).toContain(item.name);
        expect(scrollArea.contains(header)).toBe(false);
        expect(scrollArea.contains(screen.getByTestId(item.contentId))).toBe(true);

        // 2. 附近奇遇顶栏只显示纯标题，分段滑块位于正文最上方
        if (item.triggerId === 'profile-nearby-more') {
          const switcher = screen.getByTestId('nearby-mode-switcher');
          expect(header.contains(switcher)).toBe(false);
          expect(scrollArea.contains(switcher)).toBe(true);
        }

        // 3. TabNav 与 profile-home 均保持同一 DOM 实例不卸载、不触发 scrollTo(0)
        expect(screen.getByTestId('tab-nav-segments')).toBe(initialTabNav);
        expect(tabNavWrapper).toHaveAttribute('aria-hidden', 'true');
        expect(screen.getByTestId('profile-home')).toBe(initialHome);
        expect(document.documentElement.classList.contains('extension-overlay-open')).toBe(true);
        expect(scrollToSpy).not.toHaveBeenCalled();

        // 4. 退出浮层后恢复原状，依然不触发 scrollTo(0)
        fireEvent.click(screen.getByTestId(item.backId));
        await waitFor(() => expect(screen.queryByTestId(item.overlayId)).toBeNull());
        expect(screen.getByTestId('tab-nav-segments')).toBe(initialTabNav);
        expect(tabNavWrapper).not.toHaveAttribute('aria-hidden');
        expect(screen.getByTestId('profile-home')).toBe(initialHome);
        expect(document.documentElement.classList.contains('extension-overlay-open')).toBe(false);
        expect(scrollToSpy).not.toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'auto' });
      }
    } finally {
      scrollToSpy.mockRestore();
      if (scrollHeightDesc) Object.defineProperty(document.documentElement, 'scrollHeight', scrollHeightDesc);
      if (scrollYDesc) Object.defineProperty(window, 'scrollY', scrollYDesc);
    }
  });
});
