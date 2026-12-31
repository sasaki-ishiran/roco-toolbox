import { useState } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { TabNav, type TabId } from './TabNav';

/**
 * 横屏左侧标题栏竖排回归用例（2026-12-14，方案 A / orientation 属性）。
 * AC 表见 docs/验收/横屏左侧标题栏竖排-验收用例-2026-12-14.md。
 * 2026-12-15：TabNav 是受控组件，测试用 useState Harness 让按钮点击真的推动 active。
 */
const h = vi.hoisted(() => ({
  landscape: false,
}));

vi.mock('./useWideLandscape', () => ({
  useWideLandscape: () => false,
  useLandscape: () => h.landscape,
  useTabletLandscape: () => false,
}));

beforeEach(() => {
  h.landscape = false;
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function Harness({ initial = 'profile' as TabId }: { initial?: TabId }) {
  const [active, setActive] = useState<TabId>(initial);
  return <TabNav active={active} onChange={setActive} />;
}

const tablist = () => screen.getByTestId('tab-nav-segments');
const slider = () => screen.getByTestId('tab-nav-slider');

describe('横屏左侧主导航竖排（orientation=vertical）', () => {
  test('AC-1：横屏时 tablist 为 flex column，4 个按钮纵向一列', () => {
    h.landscape = true;
    render(<Harness />);
    const list = tablist();
    expect(list).toHaveClass('flex');
    expect(list).toHaveClass('flex-col');
    expect(list).not.toHaveClass('grid');
    // inline gridTemplateColumns 在 vertical 下必须不存在
    expect(list.style.gridTemplateColumns).toBe('');
    expect(within(list).getAllByRole('button')).toHaveLength(4);
    // 按钮整宽 + 最小高度，沿用 index.css 竖排视觉
    const buttons = within(list).getAllByRole('button');
    for (const button of buttons) {
      expect(button).toHaveClass('w-full');
      expect(button).toHaveClass('min-h-[2.9rem]');
    }
    expect(list).toHaveClass('[&>button]:min-h-[44px]');
  });

  test('AC-3：横屏切换页签时滑块按 Y 轴 translateY，不再用 translateX', () => {
    h.landscape = true;
    render(<Harness />);
    expect(slider().style.width).toBe('100%');
    expect(slider().style.height).toBe('25%');
    expect(slider().style.transform).toBe('translateY(0%)');

    fireEvent.click(screen.getByRole('button', { name: '看板' }));
    expect(screen.getByTestId('tab-nav-slider').style.transform).toBe('translateY(100%)');
    fireEvent.click(screen.getByRole('button', { name: '换蛋' }));
    expect(screen.getByTestId('tab-nav-slider').style.transform).toBe('translateY(300%)');
    expect(screen.getByTestId('tab-nav-slider').style.transform).not.toContain('translateX');
  });

  test('AC-4：横屏 4 个页签顺序与竖屏一致', () => {
    h.landscape = true;
    render(<Harness />);
    expect(within(tablist()).getAllByRole('button').map((b) => b.textContent)).toEqual([
      '首页',
      '看板',
      '收集',
      '换蛋',
    ]);
  });
});

describe('竖屏主导航横排（默认 orientation=horizontal，反向用例）', () => {
  test('AC-5：竖屏时 tablist 保持 grid 横排，滑块 translateX', () => {
    h.landscape = false;
    render(<Harness initial="dashboard" />);
    const list = tablist();
    expect(list).toHaveClass('grid');
    expect(list).not.toHaveClass('flex-col');
    expect(list.style.gridTemplateColumns).toBe('repeat(4, minmax(0, 1fr))');
    expect(slider().style.width).toBe('25%');
    expect(slider().style.height).toBe('');
    expect(slider().style.transform).toBe('translateX(100%)');

    fireEvent.click(screen.getByRole('button', { name: '收集' }));
    expect(screen.getByTestId('tab-nav-slider').style.transform).toBe('translateX(200%)');
  });

  test('AC-R1：竖屏不得出现竖排类（flex-col / w-full / min-h-[2.9rem]）', () => {
    h.landscape = false;
    render(<Harness />);
    expect(tablist()).not.toHaveClass('flex-col');
    for (const button of within(tablist()).getAllByRole('button')) {
      expect(button).not.toHaveClass('w-full');
      expect(button).not.toHaveClass('min-h-[2.9rem]');
    }
  });

  test('RV-104 横屏导航按钮 CSS 最小高度为 44px，不再被 2.9rem 覆盖', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');
    const navButton = css.match(/nav\[data-tour="tab-nav"\]\s*>\s*\[role="tablist"\]\s*>\s*button\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(navButton).toContain('min-height: 44px');
    expect(navButton).not.toContain('min-height: 2.9rem');
  });
});
