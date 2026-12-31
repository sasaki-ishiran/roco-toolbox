import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  DEFAULT_HOME_GRID_ORDER,
  normalizeHomeGridOrder,
  readHomeGridOrder,
} from '../homeGridOrderStore';
import { makeCtx } from '../testContext';
import { HomeCommonGridSection } from './HomeCommonGridSection';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('首页游戏功能区（核心常用 6 格 + 扩展玩法 4 格 + 旧缓存平滑迁移）', () => {
  test('扩展玩法包含珍稀日历 / 精灵赐福 / 附近奇遇 / 家园记录，点击正确触发回调', () => {
    const onGoBlessing = vi.fn();
    const onGoNearby = vi.fn();
    const onGoHome = vi.fn();
    render(<HomeCommonGridSection ctx={makeCtx({ onGoBlessing, onGoNearby, onGoHome })} />);

    const blessingTile = screen.getByTestId('home-extra-tile-blessing');
    expect(blessingTile).toHaveTextContent('精灵赐福');
    fireEvent.click(blessingTile);
    expect(onGoBlessing).toHaveBeenCalledTimes(1);

    const nearbyTile = screen.getByTestId('home-extra-tile-nearby');
    expect(nearbyTile).toHaveTextContent('附近奇遇');
    fireEvent.click(nearbyTile);
    expect(onGoNearby).toHaveBeenCalledTimes(1);

    const homelandTile = screen.getByTestId('home-extra-tile-homeland');
    expect(homelandTile).toHaveTextContent('家园记录');
    fireEvent.click(homelandTile);
    expect(onGoHome).toHaveBeenCalledTimes(1);
  });

  test('兼容旧版 9 项 localStorage 排序缓存：过滤已移出核心区的旧项，保留核心项顺序', () => {
    const legacyCustomOrder = [
      'market',
      'egg-stock',
      'rare-calendar',
      'pokedex',
      'inventory',
      'blessing',
      'dashboard',
      'mothers',
      'nearby',
    ];
    window.localStorage.setItem('roco.homeGridOrder.v1', JSON.stringify(legacyCustomOrder));

    const expectedMigrated = [
      'market',
      'egg-stock',
      'pokedex',
      'inventory',
      'dashboard',
      'mothers',
    ];
    expect(readHomeGridOrder()).toEqual(expectedMigrated);
    expect(normalizeHomeGridOrder(legacyCustomOrder)).toEqual(expectedMigrated);
    expect(DEFAULT_HOME_GRID_ORDER).toHaveLength(6);

    render(<HomeCommonGridSection ctx={makeCtx()} />);
    const renderedIds = [...screen.getByTestId('home-common-grid').querySelectorAll('[data-grid-id]')]
      .map((el) => el.getAttribute('data-grid-id'));
    expect(renderedIds).toEqual(expectedMigrated);
  });
});
