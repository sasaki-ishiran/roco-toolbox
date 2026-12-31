import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Collection } from './Collection';
import { resetShinyTargetForTest } from './shinyTargetStore';

const mocks = vi.hoisted(() => ({
  summary: vi.fn((_options?: { shinyOnly?: boolean }) => ({
    loaded: true,
    owned: [],
    motherGroups: [],
    mode: 'perfect',
    mother: { collected: 0, total: 0 },
    stud: { cells: [], groupCount: 14, passedGroups: 0, total: 0, covered: 0, groupSummary: [] },
    coverageByAccount: new Map(),
    plans: [],
    recommendations: [],
  })),
}));
vi.mock('./useCollectionSummary', () => ({ useCollectionSummary: mocks.summary }));
vi.mock('./useMotherSuggestions', () => ({
  useMotherSuggestions: () => ({
    suggestions: new Map(),
    targetLabel: '目标未选',
    bodyMedal: null,
    voiceDb: null,
    weightPercent: null,
  }),
}));
vi.mock('./MotherView', async () => {
  const { CollectionShinyToggle } = await import('./CollectionShinyToggle');
  return {
    MotherView: ({ onOnlyMotherChange }: { onOnlyMotherChange?: (next: boolean) => void }) => (
      <div data-testid="stub-mother-view">
        <CollectionShinyToggle />
        <button type="button" data-testid="stub-only-mother-toggle" onClick={() => onOnlyMotherChange?.(false)}>
          取消仅限母本
        </button>
      </div>
    ),
  };
});
vi.mock('./MyPets', () => ({
  MyPets: ({
    onTotalCountChange,
    filtersOnly,
    simEntry,
  }: {
    onTotalCountChange?: (count: number) => void;
    filtersOnly?: boolean;
    simEntry?: ReactNode;
  }) =>
    filtersOnly ? (
      <div data-testid="stub-mypets-filters" />
    ) : (
      <>
        <div data-testid="stub-mypets" />
        {simEntry}
        <button type="button" onClick={() => onTotalCountChange?.(12)}>
          更新精灵数量
        </button>
      </>
    ),
}));
vi.mock('./Coverage', async () => {
  const { CollectionShinyToggle } = await import('./CollectionShinyToggle');
  return {
    Coverage: ({ shinyOnly }: { shinyOnly?: boolean }) => (
      <div data-testid="stub-coverage" data-shiny-only={shinyOnly ? 'true' : 'false'}>
        <CollectionShinyToggle />
      </div>
    ),
  };
});
vi.mock('./useOwnedPets', () => ({
  useOwnedPets: () => ({ owned: [], all: [], accounts: ['账号甲', '账号乙'] }),
}));
vi.mock('./Pokedex', () => ({
  Pokedex: () => <div data-testid="stub-pokedex" />,
}));

const originalMatchMedia = window.matchMedia;

afterEach(() => {
  window.matchMedia = originalMatchMedia;
});
beforeEach(() => {
  resetShinyTargetForTest();
  mocks.summary.mockClear();
});

let landscapeMqls: Array<{ matches: boolean; listeners: Array<() => void> }> = [];

/** 让 useLandscape 读到指定横竖屏；jsdom 默认没有 matchMedia。 */
function stubLandscape(matches: boolean) {
  landscapeMqls = [];
  window.matchMedia = ((query: string) => {
    const entry = { matches, listeners: [] as Array<() => void> };
    landscapeMqls.push(entry);
    return {
      get matches() {
        return entry.matches;
      },
      media: query,
      onchange: null,
      addEventListener: (_: string, listener: () => void) => entry.listeners.push(listener),
      removeEventListener: (_: string, listener: () => void) => {
        entry.listeners = entry.listeners.filter((item) => item !== listener);
      },
      addListener: (listener: () => void) => entry.listeners.push(listener),
      removeListener: (listener: () => void) => {
        entry.listeners = entry.listeners.filter((item) => item !== listener);
      },
      dispatchEvent: () => false,
    };
  }) as unknown as typeof window.matchMedia;
}

/** 模拟转屏：改掉当前 matches 并通知所有监听者。 */
function rotateTo(matches: boolean) {
  for (const entry of landscapeMqls) {
    entry.matches = matches;
    for (const listener of [...entry.listeners]) listener();
  }
}

describe('Collection（收集）', () => {
  test('母本不再在顶部重复「未收集 / 已收集」：列表内那个控件是唯一入口', () => {
    const onNavigate = vi.fn();
    render(
      <Collection
        location={{ kind: 'mothers', status: 'missing' }}
        onNavigate={onNavigate}
      />,
    );
    expect(screen.getByTestId('stub-mother-view')).toBeTruthy();
    expect(screen.queryByTestId('mother-status-missing')).toBeNull();
    expect(screen.queryByTestId('mother-status-collected')).toBeNull();
    expect(screen.getByTestId('collection-kinds').children[0]).toBe(screen.getByTestId('account-filter'));
    expect(screen.getByTestId('collection-kinds').children[1]).toBe(
      screen.getByTestId('collection-kind-inventory'),
    );
  });

  test('种公只保留覆盖矩阵，求蛋入口已迁到小组', () => {
    const onNavigate = vi.fn();
    render(
      <Collection
        location={{ kind: 'studs', view: 'coverage' }}
        onNavigate={onNavigate}
      />,
    );
    expect(screen.getByTestId('stub-coverage')).toBeTruthy();
    expect(screen.queryByTestId('stud-tool-eggs')).not.toBeInTheDocument();
    expect(screen.queryByTestId('stub-swap')).not.toBeInTheDocument();
    expect(screen.getByTestId('collection-kinds').children[0]).toBe(screen.getByTestId('account-filter'));
    expect(screen.getByTestId('collection-kinds').children[1]).toBe(
      screen.getByTestId('collection-kind-inventory'),
    );
  });

  test('精灵背包移除副标题和代表档位入口', () => {
    const onNavigate = vi.fn();
    render(
      <Collection
        location={{ kind: 'inventory' }}
        onNavigate={onNavigate}
      />,
    );
    expect(screen.getByTestId('stub-mypets')).toBeTruthy();
    expect(screen.queryByTestId('inventory-view-all')).toBeNull();
    expect(screen.queryByTestId('inventory-view-stud')).toBeNull();
    expect(screen.queryByTestId('inventory-grade-toggle')).toBeNull();
    expect(screen.queryByTestId('mypets-mode')).toBeNull();
    expect(screen.getByTestId('account-filter')).toBeInTheDocument();
    expect(screen.queryByTestId('account-filter-options')).toBeNull();
    expect(screen.getByTestId('collection-kinds').children[0]).toBe(screen.getByTestId('account-filter'));
    expect(screen.getByTestId('collection-kind-inventory')).toHaveTextContent('共 0 只');

    fireEvent.click(screen.getByRole('button', { name: '更新精灵数量' }));
    expect(screen.getByTestId('collection-kind-inventory')).toHaveTextContent('共 12 只');
  });

  test('顶部三张卡居中显示并可互相切换', () => {
    const onNavigate = vi.fn();
    render(
      <Collection
        location={{ kind: 'mothers', status: 'missing' }}
        onNavigate={onNavigate}
      />,
    );
    expect(screen.getByTestId('collection-kind-inventory')).toHaveTextContent('精灵背包');
    expect(screen.getByTestId('collection-kind-mothers')).toHaveTextContent('母本');
    expect(screen.getByTestId('collection-kind-studs')).toHaveTextContent('种公');
    expect(screen.getByTestId('collection-kind-inventory')).toHaveClass('text-center');
    expect(screen.getByTestId('collection-kind-mothers')).toHaveClass('text-center');
    expect(screen.getByTestId('collection-kind-studs')).toHaveClass('text-center');

    fireEvent.click(screen.getByTestId('collection-kind-studs'));
    expect(onNavigate).toHaveBeenCalledWith({
      type: 'open-collection',
      location: { kind: 'studs', view: 'coverage' },
    });
    fireEvent.click(screen.getByTestId('collection-kind-inventory'));
    expect(onNavigate).toHaveBeenCalledWith({
      type: 'open-collection',
      location: { kind: 'inventory' },
    });
  });

  test('图鉴入口：点击顶部图鉴卡进入收集页图鉴视图', () => {
    const onNavigate = vi.fn();
    render(<Collection location={{ kind: 'mothers', status: 'missing' }} onNavigate={onNavigate} />);
    const kindGrid = screen.getByTestId('collection-kinds');
    expect(kindGrid.children[0]).toBe(screen.getByTestId('account-filter'));
    expect(kindGrid.children[1]).toBe(screen.getByTestId('collection-kind-inventory'));
    const pokedexTab = screen.getByTestId('collection-kind-pokedex');
    expect(pokedexTab).toHaveTextContent('图鉴');
    expect(pokedexTab).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(pokedexTab);
    expect(onNavigate).toHaveBeenCalledWith({
      type: 'open-collection',
      location: { kind: 'pokedex' },
    });
  });

  test('图鉴视图：顶部图鉴卡高亮，渲染 Pokedex 且不渲染其他子视图', async () => {
    const onNavigate = vi.fn();
    render(<Collection location={{ kind: 'pokedex' }} onNavigate={onNavigate} />);
    const pokedexTab = screen.getByTestId('collection-kind-pokedex');
    expect(pokedexTab).toHaveTextContent('图鉴');
    expect(pokedexTab).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('collection-kind-inventory')).toHaveAttribute('aria-pressed', 'false');
    expect(await screen.findByTestId('stub-pokedex')).toBeInTheDocument();
    expect(screen.queryByTestId('stub-mother-view')).toBeNull();
    expect(screen.queryByTestId('stub-mypets')).toBeNull();
    expect(screen.getByTestId('collection-kinds').children[0]).toBe(screen.getByTestId('account-filter'));
  });

  test('仿真背包收起筛选只隐藏筛选栏，仿真页和顶部 / 分页保留', () => {
    stubLandscape(true);
    const onNavigate = vi.fn();
    render(<Collection location={{ kind: 'inventory' }} onNavigate={onNavigate} />);

    fireEvent.click(screen.getByTestId('collection-sim-backpack'));
    expect(screen.getByTestId('sim-backpack')).toBeInTheDocument();
    expect(screen.getByTestId('stub-mypets-filters')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('collection-rail-toggle'));
    expect(screen.getByTestId('sim-backpack')).toBeInTheDocument();
    // 收起后筛选页常驻 DOM 做滑出动画并加 inert，不再卸载
    expect(screen.getByTestId('sim-filter-rail')).toHaveAttribute('data-open', 'false');
    expect(screen.getByTestId('sim-filter-rail')).toHaveAttribute('inert');
    expect(screen.getByTestId('sim-shell')).toHaveClass('is-expanded');
    expect(screen.queryByTestId('stub-mypets')).toBeNull();
    expect(screen.getByTestId('stub-mypets-filters')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('collection-rail-toggle'));
    expect(screen.getByTestId('sim-backpack')).toBeInTheDocument();
    expect(screen.getByTestId('sim-filter-rail')).toHaveAttribute('data-open', 'true');
    expect(screen.getByTestId('sim-filter-rail')).not.toHaveAttribute('inert');
    expect(screen.getByTestId('stub-mypets-filters')).toBeInTheDocument();
  });

  test('仿真背包只在横屏出现；转到竖屏直接回到精灵背包', () => {
    stubLandscape(true);
    const onNavigate = vi.fn();
    render(<Collection location={{ kind: 'inventory' }} onNavigate={onNavigate} />);
    expect(screen.getByTestId('collection-sim-backpack')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('collection-sim-backpack'));
    expect(screen.getByTestId('sim-backpack')).toBeInTheDocument();
    expect(screen.getByText('还没有导入精灵数据')).toBeInTheDocument();
    expect(screen.queryByTestId('stub-mypets')).toBeNull();
    expect(screen.getByTestId('stub-mypets-filters')).toBeInTheDocument();

    // 2026-12-06 用户口径：仿真页不再有自己的账号栏，改用右侧标题栏切换
    expect(screen.getByTestId('sim-account-switch')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sim-account-switch-btn'));
    fireEvent.click(screen.getByTestId('sim-account-option-账号乙'));
    expect(screen.getByTestId('sim-account-switch-btn')).toHaveTextContent('账号乙');

    // 2026-12-06 用户口径：转回竖屏时直接回到精灵背包，入口保留但只提示横屏
    act(() => rotateTo(false));
    expect(screen.getByTestId('stub-mypets')).toBeInTheDocument();
    expect(screen.queryByTestId('sim-backpack')).toBeNull();
    const entry = screen.getByTestId('collection-sim-backpack');
    expect(entry).toBeInTheDocument();
    fireEvent.click(entry);
    expect(screen.getByTestId('sim-orientation-hint')).toHaveTextContent('横屏');
    expect(screen.queryByTestId('sim-backpack')).toBeNull();
  });

  test('种公页常驻异色开关只当条件传给原种公页，不搬看板或异色收集内容', () => {
    const onNavigate = vi.fn();
    const { rerender } = render(
      <Collection location={{ kind: 'studs', view: 'coverage' }} onNavigate={onNavigate} />,
    );
    const toggle = screen.getByTestId('collection-shiny-toggle');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(toggle).toHaveAccessibleName('异色');
    expect(screen.getByTestId('stub-coverage')).toHaveAttribute('data-shiny-only', 'false');
    expect(screen.queryByTestId('shiny-matrix')).toBeNull();
    expect(screen.queryByTestId('shiny-nest-panel')).toBeNull();
    expect(screen.queryByTestId('shiny-target-controls')).toBeNull();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('stub-coverage')).toHaveAttribute('data-shiny-only', 'true');
    // 仍是原来的种公覆盖矩阵：没有换成异色矩阵、看板迭代面板或看板式条件奖牌控件
    expect(screen.queryByTestId('shiny-matrix')).toBeNull();
    expect(screen.queryByTestId('shiny-nest-panel')).toBeNull();
    expect(screen.queryByTestId('shiny-target-controls')).toBeNull();
    expect(screen.queryByTestId('shiny-current-target')).toBeNull();

    // 切去母本页，异色条件保持常开，并传给原母本页
    rerender(<Collection location={{ kind: 'mothers', status: 'missing' }} onNavigate={onNavigate} />);
    expect(screen.getByTestId('collection-shiny-toggle')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('stub-mother-view')).toBeInTheDocument();
    expect(mocks.summary).toHaveBeenLastCalledWith({ shinyOnly: true });
  });

  test('母本页常驻异色开关只当条件传给原母本页，不搬看板或异色图鉴', () => {
    render(<Collection location={{ kind: 'mothers', status: 'missing' }} onNavigate={vi.fn()} />);
    const toggle = screen.getByTestId('collection-shiny-toggle');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('stub-mother-view')).toBeInTheDocument();
    expect(mocks.summary).toHaveBeenLastCalledWith({ shinyOnly: false });
    expect(screen.queryByTestId('shiny-dex-summary')).toBeNull();
    expect(screen.queryByTestId('shiny-matrix')).toBeNull();
    expect(screen.queryByTestId('shiny-nest-panel')).toBeNull();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('stub-mother-view')).toBeInTheDocument();
    expect(mocks.summary).toHaveBeenLastCalledWith({ shinyOnly: true });
    expect(screen.queryByTestId('shiny-dex-summary')).toBeNull();
    expect(screen.queryByTestId('shiny-matrix')).toBeNull();
    expect(screen.getByTestId('collection-shiny-fill')).toBeInTheDocument();
    expect(screen.queryByTestId('shiny-target-controls')).toBeNull();
    expect(screen.queryByTestId('shiny-current-target')).toBeNull();
  });

  test('取消仅限母本后，上方母本页签改名精灵收集 / 异色收集', () => {
    render(<Collection location={{ kind: 'mothers', status: 'missing' }} onNavigate={vi.fn()} />);
    const tab = screen.getByTestId('collection-kind-mothers');
    expect(tab).toHaveTextContent('母本');

    fireEvent.click(screen.getByTestId('stub-only-mother-toggle'));
    expect(tab).toHaveTextContent('精灵收集');

    fireEvent.click(screen.getByTestId('collection-shiny-toggle'));
    expect(tab).toHaveTextContent('异色收集');
  });
});
