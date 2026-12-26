import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { EggGroupTile, eggGroupOptionColumns } from './EggGroupTile';
import type { ChoiceOption } from './InlineSelect';

/** 母本页实际选项形态：`组名 (N)`，N 为两位数的组最容易在窄列被省略号截掉计数。 */
const OPTIONS: readonly ChoiceOption[] = [
  { value: '1', label: '巨灵组 (30)' },
  { value: '2', label: '昆虫组 (12)' },
  { value: '3', label: '植物组 (9)' },
  { value: '4', label: '动物组 (7)' },
  { value: '5', label: '人形组 (3)' },
];

function rect(width: number, height = 20): DOMRect {
  return {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect;
}

/** 模拟真实布局：.collection-rail 宽度 = 浮窗宽度（EggGroupTile 用 rail 宽度决定浮窗宽度）；其余元素给默认矩形。 */
function mockRailWidth(panelWidth: number) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('collection-rail') ? rect(panelWidth) : rect(30);
  });
}

function renderTile() {
  return render(
    <div className="collection-rail">
      <EggGroupTile
        label="蛋组筛选"
        values={[]}
        options={OPTIONS}
        onValuesChange={() => {}}
        allLabel="全部蛋组"
        testId="mother-egg-group-filter"
        menuTestId="mother-egg-group-options"
        optionTestId={(value) => `mother-egg-filter-option-${value || 'all'}`}
      />
    </div>,
  );
}

/** 点击触发按钮展开浮窗（portal 到 body），返回选项网格 div。 */
function openOptionGrid(): HTMLElement {
  fireEvent.click(screen.getByTestId('mother-egg-group-filter'));
  const panel = screen.getByTestId('mother-egg-group-options');
  const grid = panel.querySelector<HTMLElement>('.grid');
  if (!grid) throw new Error('展开后未找到选项网格 .grid');
  return grid;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('eggGroupOptionColumns', () => {
  test('213 → 2 列（1000px 视口下 213px 浮窗，三列每列仅 62.83px 会截掉计数）', () => {
    expect(eggGroupOptionColumns(213)).toBe(2);
  });

  test('259 → 2 列；260 → 3 列（窄/宽面板的阈值边界）', () => {
    expect(eggGroupOptionColumns(259)).toBe(2);
    expect(eggGroupOptionColumns(260)).toBe(3);
  });

  test('320 → 3 列（宽面板保持三列）', () => {
    expect(eggGroupOptionColumns(320)).toBe(3);
  });
});

describe('EggGroupTile 选项列数随浮窗宽度', () => {
  test('213px 窄浮窗：选项网格为两列，且「巨灵组 (30)」按钮文本完整', () => {
    mockRailWidth(213);
    renderTile();
    const grid = openOptionGrid();

    expect(grid.style.gridTemplateColumns).toBe('repeat(2, minmax(0, 1fr))');
    expect(grid.className).toContain('grid');
    expect(grid.className).not.toContain('grid-cols-3');

    const option = screen.getByTestId('mother-egg-filter-option-1');
    expect(option.textContent).toBe('巨灵组 (30)');
    expect(screen.getByRole('button', { name: '巨灵组 (30)' })).toBe(option);
  });

  test('300px 宽浮窗：选项网格保持三列，且「巨灵组 (30)」按钮文本完整', () => {
    mockRailWidth(300);
    renderTile();
    const grid = openOptionGrid();

    expect(grid.style.gridTemplateColumns).toBe('repeat(3, minmax(0, 1fr))');
    expect(grid.className).not.toContain('grid-cols-3');

    const option = screen.getByTestId('mother-egg-filter-option-1');
    expect(option.textContent).toBe('巨灵组 (30)');
    expect(screen.getByRole('button', { name: '巨灵组 (30)' })).toBe(option);
  });
});

describe('EggGroupTile 可选图标扩展（图鉴系别瓦片复用）', () => {
  const renderIcon = (option: ChoiceOption) => (
    <span aria-hidden="true" data-testid={`test-icon-${option.value}`} />
  );

  test('默认不传 renderOptionIcon：选项与摘要保持原输出（无图标包裹）', () => {
    mockRailWidth(300);
    renderTile();
    openOptionGrid();
    const option = screen.getByTestId('mother-egg-filter-option-1');
    expect(option.textContent).toBe('巨灵组 (30)');
    expect(option.children).toHaveLength(0);
    expect(option.querySelector('[data-testid^="test-icon-"]')).toBeNull();
    const trigger = screen.getByTestId('mother-egg-group-filter');
    expect(trigger.textContent?.replace(/\s+/g, '')).toBe('全部蛋组▼');
    expect(trigger.querySelector('[data-testid^="test-icon-"]')).toBeNull();
  });

  test('传入 renderOptionIcon：每个选项文本前渲染图标，已选单项摘要也带图标', () => {
    mockRailWidth(300);
    function IconTileHarness() {
      const [values, setValues] = useState<string[]>(['2']);
      return (
        <div className="collection-rail">
          <EggGroupTile
            label="蛋组筛选"
            values={values}
            options={OPTIONS}
            onValuesChange={setValues}
            allLabel="全部蛋组"
            testId="icon-egg-filter"
            menuTestId="icon-egg-options"
            optionTestId={(value) => `icon-egg-option-${value || 'all'}`}
            renderOptionIcon={renderIcon}
          />
        </div>
      );
    }
    render(<IconTileHarness />);
    const trigger = screen.getByTestId('icon-egg-filter');
    // 已选单项摘要：图标 + 名称
    expect(within(trigger).getByTestId('test-icon-2')).toBeTruthy();
    expect(trigger.textContent?.replace(/\s+/g, '')).toBe('昆虫组(12)▼');

    fireEvent.click(trigger);
    const option = screen.getByTestId('icon-egg-option-1');
    expect(option.querySelector('[data-testid="test-icon-1"]')).toBeTruthy();
    expect(option.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
    expect(option.firstElementChild?.querySelector('[data-testid="test-icon-1"]')).toBeTruthy();
    expect(option.textContent).toBe('巨灵组 (30)');
    // 图标 aria-hidden，不污染按钮可访问名
    expect(screen.getByRole('button', { name: '巨灵组 (30)' })).toBe(option);
    expect(screen.getByTestId('icon-egg-option-all').querySelector('[data-testid="test-icon-"]')).toBeNull();

    // 点掉已选项 → 摘要回到全部蛋组，无图标
    fireEvent.click(screen.getByTestId('icon-egg-option-2'));
    expect(trigger.textContent?.replace(/\s+/g, '')).toBe('全部蛋组▼');
    expect(within(trigger).queryByTestId(/^test-icon-/)).toBeNull();
  });

  test('无 rail 时浮窗宽度/左右按视口 clamp 并限制最大高度；rail 模式保持筛选栏宽度', () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 320, configurable: true });
    try {
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement,
      ) {
        if (this.classList.contains('collection-rail')) return rect(213);
        return rect(80);
      });
      render(
        <EggGroupTile
          label="系别筛选"
          values={[]}
          options={OPTIONS}
          onValuesChange={() => {}}
          allLabel="全部系别"
          testId="clamp-filter"
          menuTestId="clamp-options"
        />,
      );
      fireEvent.click(screen.getByTestId('clamp-filter'));
      const panel = screen.getByTestId('clamp-options');
      // 触发宽 80 → max(200, 80*3)=240；left 0 → clamp 到 8；右缘 248 ≤ 320
      expect(panel.style.width).toBe('240px');
      expect(panel.style.left).toBe('8px');
      expect(Number.parseFloat(panel.style.maxHeight)).toBeGreaterThan(0);
      expect(panel.style.maxHeight).toMatch(/^\d+(\.\d+)?px$/);
      cleanup();

      // rail 模式（母本页）：宽度=筛选栏宽度、left=rail.left，不加内联 maxHeight
      renderTile();
      fireEvent.click(screen.getByTestId('mother-egg-group-filter'));
      const railPanel = screen.getByTestId('mother-egg-group-options');
      expect(railPanel.style.width).toBe('213px');
      expect(railPanel.style.left).toBe('0px');
      expect(railPanel.style.maxHeight).toBe('');
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: originalWidth, configurable: true });
    }
  });
});
