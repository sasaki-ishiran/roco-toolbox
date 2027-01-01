import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import App from './App';
import { CHANGELOG } from './data/changelog';
import { TOUR_SEGMENT_ORDER, TOUR_VERSION } from './ui/tour';
import type { AppNavigation, NavigationIntent } from './ui/navigation';

const hook = vi.hoisted(() => ({
  resolve: null as ((current: AppNavigation, intent: NavigationIntent) => AppNavigation) | null,
}));

vi.mock('./ui/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ui/navigation')>();
  return {
    ...actual,
    resolveNavigation: (current: AppNavigation, intent: NavigationIntent) =>
      hook.resolve ? hook.resolve(current, intent) : actual.resolveNavigation(current, intent),
  };
});

const presetFirstRunSeen = () => {
  for (const segment of TOUR_SEGMENT_ORDER) {
    window.localStorage.setItem(`roco.tourSeen.${segment}`, TOUR_VERSION);
  }
  if (CHANGELOG[0]) window.localStorage.setItem('roco.changelogSeen', CHANGELOG[0].id);
};

afterEach(() => {
  hook.resolve = null;
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('lastTab 旧键写回的依赖收敛', () => {
  test('consume-focus / consume-egg-stock 不触发旧键写入，只有落点变化才写', () => {
    presetFirstRunSeen();
    render(<App />);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const legacyWrites = () =>
      setItem.mock.calls.filter(([key]) => key === 'roco.lastTab' || key === 'roco.swapView');

    // 落点不变、只消费聚焦版本：应等价于 consume-focus 后的 navigation 更新
    hook.resolve = (current) => ({
      ...current,
      focusRevision: current.focusRevision + 1,
      consumedFocusRevision: current.consumedFocusRevision + 1,
    });
    fireEvent.click(screen.getByRole('button', { name: '收集' }));
    expect(legacyWrites()).toHaveLength(0);

    // 落点不变、只消费蛋仓提示版本：应等价于 consume-egg-stock 后的 navigation 更新
    setItem.mockClear();
    hook.resolve = (current) => ({
      ...current,
      eggStockRevision: current.eggStockRevision + 1,
      consumedEggStockRevision: current.consumedEggStockRevision + 1,
    });
    fireEvent.click(screen.getByRole('button', { name: '收集' }));
    expect(legacyWrites()).toHaveLength(0);

    // 真正换落点：写回旧键
    setItem.mockClear();
    hook.resolve = null;
    fireEvent.click(screen.getByRole('button', { name: '收集' }));
    expect(legacyWrites().length).toBeGreaterThan(0);
    expect(window.localStorage.getItem('roco.lastTab')).toBe('myPets');
  });
});
