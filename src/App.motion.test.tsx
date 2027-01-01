import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import App from './App';
import { CHANGELOG } from './data/changelog';
import { resetSnapshotCacheForTest } from './storage/snapshotStore';
import { clearAllSnapshots } from './storage/snapshots';
import { TOUR_SEGMENT_ORDER, TOUR_VERSION } from './ui/tour';

/**
 * 材质与动效（T-20261222-01）· 页面方向转场：
 * App 在 `key={navigation.page}` 的 `.roco-page-in` 容器上输出 `data-nav-dir`，
 * 主导航顺序 = 首页 → 看板 → 收集 → 换蛋；序号变大 forward，变小 backward。
 */

/** 把首启弹窗 / 各页引导标为已读，避免它们挡在页面中间 */
const presetFirstRunSeen = () => {
  for (const segment of TOUR_SEGMENT_ORDER) {
    window.localStorage.setItem(`roco.tourSeen.${segment}`, TOUR_VERSION);
  }
  if (CHANGELOG[0]) window.localStorage.setItem('roco.changelogSeen', CHANGELOG[0].id);
};

/** 从指定旧页签键启动（不传 = 首启默认落点「首页」） */
const renderAppAt = (lastTab?: 'dashboard' | 'home' | 'swap' | 'myPets' | 'coverage') => {
  presetFirstRunSeen();
  if (lastTab) window.localStorage.setItem('roco.lastTab', lastTab);
  return render(<App />);
};

afterEach(async () => {
  window.localStorage.clear();
  await clearAllSnapshots();
  resetSnapshotCacheForTest();
});

const pageIn = (): HTMLElement => {
  const el = document.querySelector<HTMLElement>('.roco-page-in');
  expect(el, '.roco-page-in 容器应存在').not.toBeNull();
  return el as HTMLElement;
};

const TAB_ORDER = ['首页', '看板', '收集', '换蛋'] as const;

const tabButton = (name: (typeof TAB_ORDER)[number]) =>
  within(screen.getByRole('tablist', { name: '主导航' })).getByRole('button', { name });

describe('App 页面方向转场（data-nav-dir）', () => {
  test('首启默认落在「首页」，初始方向默认 forward', () => {
    renderAppAt();
    expect(tabButton('首页')).toHaveAttribute('aria-pressed', 'true');
    expect(pageIn()).toHaveAttribute('data-nav-dir', 'forward');
  });

  test('初始页默认 forward；看板→收集（序号变大）为 forward', () => {
    renderAppAt('dashboard');
    expect(pageIn()).toHaveAttribute('data-nav-dir', 'forward');

    fireEvent.click(tabButton('收集'));
    expect(pageIn()).toHaveAttribute('data-nav-dir', 'forward');
  });

  test('收集→看板（序号变小）为 backward', () => {
    renderAppAt('dashboard');
    fireEvent.click(tabButton('收集'));
    expect(pageIn()).toHaveAttribute('data-nav-dir', 'forward');

    fireEvent.click(tabButton('看板'));
    expect(pageIn()).toHaveAttribute('data-nav-dir', 'backward');
  });

  test('同页重复点击不误判：初始页再点看板仍为 forward', () => {
    renderAppAt('dashboard');
    fireEvent.click(tabButton('看板'));
    expect(pageIn()).toHaveAttribute('data-nav-dir', 'forward');
  });

  test('同页重复点击不误判：backward 落地后再点当前页仍保持 backward，不重播反向', () => {
    renderAppAt('dashboard');
    fireEvent.click(tabButton('收集'));
    fireEvent.click(tabButton('看板'));
    expect(pageIn()).toHaveAttribute('data-nav-dir', 'backward');

    // 已在看板，再点看板：状态机返回新对象触发重渲染，但页面没变，方向不应被重置为 forward
    fireEvent.click(tabButton('看板'));
    expect(pageIn()).toHaveAttribute('data-nav-dir', 'backward');
  });

  test('页签按钮顺序与方向顺序一致：相邻前进全为 forward，逐级回退全为 backward', () => {
    renderAppAt();
    const nav = screen.getByRole('tablist', { name: '主导航' });
    const buttonLabels = within(nav)
      .getAllByRole('button')
      .map((button) => (button.textContent ?? '').replace(/\d+/g, '').trim());
    expect(buttonLabels).toEqual([...TAB_ORDER]);

    for (let i = 1; i < TAB_ORDER.length; i += 1) {
      fireEvent.click(tabButton(TAB_ORDER[i]));
      expect(pageIn(), `${TAB_ORDER[i - 1]}→${TAB_ORDER[i]}`).toHaveAttribute(
        'data-nav-dir',
        'forward',
      );
    }
    for (let i = TAB_ORDER.length - 2; i >= 0; i -= 1) {
      fireEvent.click(tabButton(TAB_ORDER[i]));
      expect(pageIn(), `${TAB_ORDER[i + 1]}→${TAB_ORDER[i]}`).toHaveAttribute(
        'data-nav-dir',
        'backward',
      );
    }
  });

  test('跨多级跳转按序号比较：看板→换蛋为 forward，换蛋→收集为 backward', () => {
    renderAppAt('dashboard');
    fireEvent.click(tabButton('换蛋'));
    expect(pageIn()).toHaveAttribute('data-nav-dir', 'forward');

    fireEvent.click(tabButton('收集'));
    expect(pageIn()).toHaveAttribute('data-nav-dir', 'backward');
  });
});
