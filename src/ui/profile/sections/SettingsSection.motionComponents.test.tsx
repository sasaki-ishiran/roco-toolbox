import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { SettingsSection } from './SettingsSection';
import { makeCtx } from '../testContext';
import {
  MOTION_COMPONENTS,
  applyMotion,
  applyMotionComponents,
  getMotion,
  readMotionComponents,
} from '../../theme/themeStore';
import { resetNestCardLayoutForTest } from '../../nestCardLayoutStore';

const clearKeys = () => {
  window.localStorage.removeItem('roco.motion');
  window.localStorage.removeItem('roco.motion.components');
  window.localStorage.removeItem('roco.nestCardLayout.v1');
  applyMotion('full');
  applyMotionComponents(readMotionComponents());
  resetNestCardLayoutForTest();
};

beforeEach(clearKeys);

afterEach(() => {
  cleanup();
  clearKeys();
});

function openMotionDialog() {
  render(<SettingsSection ctx={makeCtx()} />);
  fireEvent.click(screen.getByTestId('profile-settings-motion'));
  expect(screen.getByTestId('motion-dialog')).toBeInTheDocument();
}

describe('动效弹窗 · 组件动效开关（可选可关）与响应式布局', () => {
  test('弹窗内「组件动效」按七个有内容的分类分组：二十一类组件各一个开关，默认全开', () => {
    openMotionDialog();
    const group = screen.getByTestId('motion-components');
    expect(group).toBeInTheDocument();
    // 分类分组按动廊顺序渲染，每组标题 + 说明
    const sections = [...group.querySelectorAll('[data-testid^="motion-component-group-"]')];
    expect(sections.map((el) => el.getAttribute('data-testid'))).toEqual([
      'motion-component-group-entrance',
      'motion-component-group-loading',
      'motion-component-group-pointer',
      'motion-component-group-text',
      'motion-component-group-scroll',
      'motion-component-group-feedback',
      'motion-component-group-layout',
    ]);
    expect(sections.map((el) => el.querySelector('p span')?.textContent)).toEqual([
      '入场与退场',
      '加载与状态',
      '悬停与指针',
      '文字',
      '滚动',
      '点击与反馈',
      '页面与布局',
    ]);
    const switches = [...group.querySelectorAll('[role="switch"]')];
    expect(switches.map((el) => el.getAttribute('data-testid'))).toEqual(
      MOTION_COMPONENTS.map((c) => `motion-component-${c.id}`),
    );
    expect(switches.map((el) => el.getAttribute('aria-label'))).toEqual([
      '弹窗动效',
      '下拉框动效',
      '卡片错峰动效',
      '模糊到清晰动效',
      '加载流光动效',
      '平滑进度条动效',
      '悬停上浮动效',
      '下划线展开动效',
      '文字扫光动效',
      '滚动堆叠动效',
      '下滑隐藏顶栏动效',
      '按钮动效',
      '搜索框动效',
      '滑块动效',
      '页面页签动效',
      '点击涟漪动效',
      '抖动提示动效',
      '导航栏动效',
      '展开收起动效',
      '翻页动效',
      '平滑重排动效',
    ]);
    for (const el of switches) {
      expect(el).toHaveAttribute('aria-checked', 'true');
      expect(el).toHaveAttribute('data-state', 'on');
      expect(el).not.toBeDisabled();
    }
  });

  test('完整档下点开关即关：自动切到「自定义」，只停该组件（aria-checked=false、data-motion-off 含该 id），其余保持开；再点恢复', () => {
    openMotionDialog();
    const dropdown = screen.getByTestId('motion-component-dropdown');
    fireEvent.click(dropdown);
    expect(screen.getByTestId('motion-option-custom')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('motion-option-full')).toHaveAttribute('aria-pressed', 'false');
    // data-motion 写的是有效档（自定义在未开启减少动态效果时等同完整），偏好本身记在 getMotion / 存储里
    expect(getMotion()).toBe('custom');
    expect(window.localStorage.getItem('roco.motion')).toBe('custom');
    expect(dropdown).toHaveAttribute('aria-checked', 'false');
    expect(dropdown).toHaveAttribute('data-state', 'off');
    expect(document.documentElement.getAttribute('data-motion-off')).toBe('dropdown');
    expect(screen.getByTestId('motion-component-button')).toHaveAttribute('aria-checked', 'true');
    expect(JSON.parse(window.localStorage.getItem('roco.motion.components') ?? '{}')).toMatchObject({
      dropdown: false,
    });

    fireEvent.click(dropdown);
    expect(dropdown).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement.hasAttribute('data-motion-off')).toBe(false);
  });

  test('自定义档：新增的六类动效也能逐项关闭（滚动堆叠 / 平滑重排 / 卡片错峰等）', () => {
    openMotionDialog();
    fireEvent.click(screen.getByTestId('motion-option-custom'));
    expect(getMotion()).toBe('custom');
    for (const id of ['stagger', 'collapse', 'stack', 'skeleton', 'pageTurn', 'flip']) {
      const el = screen.getByTestId(`motion-component-${id}`);
      expect(el).toHaveAttribute('aria-checked', 'true');
      fireEvent.click(el);
      expect(el).toHaveAttribute('aria-checked', 'false');
    }
    expect(document.documentElement.getAttribute('data-motion-off')).toBe(
      'stagger skeleton stack collapse pageTurn flip',
    );
    expect(screen.getByTestId('motion-component-button')).toHaveAttribute('aria-checked', 'true');
    expect(JSON.parse(window.localStorage.getItem('roco.motion.components') ?? '{}')).toMatchObject({
      stack: false,
      flip: false,
      stagger: false,
    });
  });

  test('关闭后重新打开弹窗仍记住；多个开关互不影响', async () => {
    openMotionDialog();
    fireEvent.click(screen.getByTestId('motion-component-modal'));
    fireEvent.click(screen.getByTestId('motion-component-navbar'));
    expect(document.documentElement.getAttribute('data-motion-off')).toBe('modal navbar');
    fireEvent.click(screen.getByTestId('motion-close'));
    await waitFor(() => expect(screen.queryByTestId('motion-dialog')).toBeNull());
    fireEvent.click(screen.getByTestId('profile-settings-motion'));
    expect(screen.getByTestId('motion-component-modal')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('motion-component-navbar')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('motion-component-search')).toHaveAttribute('aria-checked', 'true');
  });

  test('看板配窝卡布局在动效弹窗内：平铺 / 堆叠两项，默认平铺；点堆叠写存储并切换 aria，再点平铺切回，不影响 roco.motion', () => {
    openMotionDialog();
    const group = screen.getByTestId('nest-layout-options');
    expect(group).toHaveTextContent('看板配窝卡布局');
    expect(group).toHaveTextContent('看板页生效：种公推荐与母本缺口的配窝卡片。');
    expect(screen.getAllByTestId(/^nest-layout-option-/).map((el) => el.getAttribute('data-testid'))).toEqual([
      'nest-layout-option-flat',
      'nest-layout-option-stack',
    ]);
    const flat = screen.getByTestId('nest-layout-option-flat');
    const stack = screen.getByTestId('nest-layout-option-stack');
    expect(flat).toHaveTextContent('平铺');
    expect(stack).toHaveTextContent('堆叠');
    expect(flat).toHaveAttribute('aria-pressed', 'true');
    expect(flat).toHaveAttribute('data-selected', 'true');
    expect(flat).toHaveTextContent('已选');
    expect(stack).toHaveAttribute('aria-pressed', 'false');
    expect(stack).toHaveAttribute('data-selected', 'false');
    expect(stack).not.toHaveTextContent('已选');

    fireEvent.click(stack);
    expect(window.localStorage.getItem('roco.nestCardLayout.v1')).toBe('"stack"');
    expect(stack).toHaveAttribute('aria-pressed', 'true');
    expect(stack).toHaveAttribute('data-selected', 'true');
    expect(stack).toHaveTextContent('已选');
    expect(flat).toHaveAttribute('aria-pressed', 'false');
    expect(flat).toHaveAttribute('data-selected', 'false');
    expect(flat).not.toHaveTextContent('已选');
    // 布局与动效总档互不干扰：切布局不写 roco.motion
    expect(window.localStorage.getItem('roco.motion')).toBeNull();
    expect(screen.getByTestId('motion-option-full')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(flat);
    expect(window.localStorage.getItem('roco.nestCardLayout.v1')).toBe('"flat"');
    expect(flat).toHaveAttribute('aria-pressed', 'true');
    expect(flat).toHaveAttribute('data-selected', 'true');
    expect(stack).toHaveAttribute('aria-pressed', 'false');
    expect(stack).toHaveAttribute('data-selected', 'false');
    expect(window.localStorage.getItem('roco.motion')).toBeNull();
  });

  test('总档选「关闭」：组件开关全部显示为关且不可点，并给出提示；切回「完整」全部恢复为开', () => {
    openMotionDialog();
    fireEvent.click(screen.getByTestId('motion-component-search'));
    fireEvent.click(screen.getByTestId('motion-option-off'));
    for (const c of MOTION_COMPONENTS) {
      const el = screen.getByTestId(`motion-component-${c.id}`);
      expect(el).toHaveAttribute('aria-checked', 'false');
      expect(el).toBeDisabled();
    }
    expect(screen.getByTestId('motion-components-hint')).toHaveTextContent('总档已关闭');

    fireEvent.click(screen.getByTestId('motion-option-full'));
    expect(screen.getByTestId('motion-component-search')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('motion-component-search')).not.toBeDisabled();
    expect(screen.getByTestId('motion-component-button')).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement.hasAttribute('data-motion-off')).toBe(false);
  });

  test('响应式布局：面板在窄屏全宽、≥sm 加宽；档位与翻页三列、组件开关两列', () => {
    openMotionDialog();
    const panel = screen.getByTestId('motion-dialog').querySelector('.roco-modal-panel') as HTMLElement;
    expect(panel.className).toContain('w-full');
    expect(panel.className).toContain('max-w-md');
    expect(panel.className).toContain('sm:max-w-xl');

    const grid = screen.getByTestId('motion-component-grid');
    // 外层按分类纵向分组；每个分类内部的开关网格仍是窄屏一列、≥sm 两列
    const grids = [...grid.querySelectorAll('section > div')];
    expect(grids).toHaveLength(7);
    for (const g of grids) {
      expect(g.className).toContain('grid-cols-1');
      expect(g.className).toContain('sm:grid-cols-2');
    }

    const motionRow = screen.getByTestId('motion-option-full').parentElement as HTMLElement;
    expect(motionRow.className).toContain('grid-cols-1');
    expect(motionRow.className).toContain('sm:grid-cols-3');
    const pageTurnRow = screen.getByTestId('page-turn-option-scroll').parentElement as HTMLElement;
    expect(pageTurnRow.className).toContain('sm:grid-cols-3');
  });
});
