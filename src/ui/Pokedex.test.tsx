import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { OwnedPet } from '../domain/types';
import {
  DEFAULT_POKEDEX_FILTERS,
  POKEDEX_EGG_GROUPS,
  POKEDEX_ENTRIES,
  POKEDEX_SORT_OPTIONS,
  POKEDEX_TYPES,
  filterPokedex,
  sortPokedex,
  type PokedexFilters,
} from '../domain/pokedex';
import { eggGroupNames } from '../data/catalog';
import skillIcons from '../data/skill-icons.json';
import { Pokedex, pokedexTypeLabel } from './Pokedex';
import { Collection } from './Collection';
import { PokedexTypeIcon } from './PokedexTypeIcon';

type MockObserverRecord = {
  callback: IntersectionObserverCallback;
  elements: Set<Element>;
  disconnected: boolean;
};
const observerRecords: MockObserverRecord[] = [];

/** 极简 IntersectionObserver 替身：测试里显式触发“哨兵进入视口”，验证懒加载追加分页。 */
class MockIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null = null;
  readonly rootMargin = '240px 0px';
  readonly thresholds: ReadonlyArray<number> = [0];
  private readonly record: MockObserverRecord;

  constructor(callback: IntersectionObserverCallback) {
    this.record = { callback, elements: new Set(), disconnected: false };
    observerRecords.push(this.record);
  }

  observe(target: Element): void {
    if (this.record.disconnected) throw new Error('observe() called after disconnect()');
    this.record.elements.add(target);
  }

  unobserve(target: Element): void {
    this.record.elements.delete(target);
  }

  disconnect(): void {
    this.record.disconnected = true;
    this.record.elements.clear();
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

const hoisted = vi.hoisted(() => ({
  owned: [] as OwnedPet[],
  excluded: new Set<string>(),
}));

vi.mock('./useOwnedPets', () => ({
  useOwnedPets: () => ({ owned: hoisted.owned, all: hoisted.owned, accounts: ['账号甲', '账号乙'] }),
}));
vi.mock('./accountFilterStore', () => ({
  useAccountFilter: () => ({
    excluded: hoisted.excluded,
    toggleAccount: () => {},
    toggleAllAccounts: () => {},
  }),
}));
vi.mock('./PetAvatar', () => ({
  PetAvatar: ({ name, gameId }: { name: string; gameId: number }) => (
    <span data-testid="stub-avatar">
      {name}
      {gameId}
    </span>
  ),
}));

function pet(partial: Partial<OwnedPet>): OwnedPet {
  return {
    gameId: 3001,
    name: '喵喵',
    gender: '公',
    shinyOnly: false,
    voiceDb: 50,
    medalBody: '',
    isShiny: false,
    account: '账号甲',
    ...partial,
  } as OwnedPet;
}

function setup() {
  render(<Pokedex />);
}

const search = () => screen.getByTestId('pokedex-search');
const cards = () => screen.queryAllByTestId(/^pokedex-card-/);
const card = (key: string) => screen.getByTestId(`pokedex-card-${key}`);
const cardKeys = () => cards().map((el) => el.getAttribute('data-testid')?.replace('pokedex-card-', ''));
const typeQuery = (value: string) =>
  fireEvent.change(search(), { target: { value } });

/** 打开系别浮窗（portal 到 body）；若已打开则直接返回。 */
const openTypePanel = (): HTMLElement => {
  if (!screen.queryByTestId('pokedex-type-options')) {
    fireEvent.click(screen.getByTestId('pokedex-type-filter'));
  }
  return screen.getByTestId('pokedex-type-options');
};

const chooseTypeOption = (type: string) => {
  openTypePanel();
  fireEvent.click(screen.getByTestId(`pokedex-type-option-${type}`));
};
const clearTypePanel = () => {
  const panel = openTypePanel();
  fireEvent.click(within(panel).getByRole('button', { name: '清除' }));
};

const openEggPanel = (): HTMLElement => {
  if (!screen.queryByTestId('pokedex-egg-options')) {
    fireEvent.click(screen.getByTestId('pokedex-egg-filter'));
  }
  return screen.getByTestId('pokedex-egg-options');
};

const chooseEggOption = (value: string) => {
  openEggPanel();
  fireEvent.click(screen.getByTestId(`pokedex-egg-option-${value || 'all'}`));
};
const clearEggPanel = () => {
  const panel = openEggPanel();
  fireEvent.click(within(panel).getByRole('button', { name: '清除' }));
};
const optionButtonsIn = (panel: HTMLElement, prefix: string) =>
  within(panel)
    .getAllByRole('button')
    .filter((button) => button.getAttribute('data-testid')?.startsWith(prefix));

const loadMoreSentinel = () => screen.queryByTestId('pokedex-load-sentinel');
const remainingCount = (): number => Number(loadMoreSentinel()?.getAttribute('data-remaining') ?? 0);

/** 模拟滚动到底：触发当前有效观察器，让哨兵报告进入预加载区。 */
function triggerLazyLoad() {
  const active = [...observerRecords]
    .reverse()
    .find((record) => !record.disconnected && record.elements.size > 0);
  if (!active) throw new Error('没有可触发的懒加载观察器');
  act(() => {
    const entries = [...active.elements].map(
      (target) =>
        ({
          isIntersecting: true,
          target,
          intersectionRatio: 1,
          boundingClientRect: target.getBoundingClientRect(),
          intersectionRect: target.getBoundingClientRect(),
          rootBounds: null,
          time: 0,
        }) as IntersectionObserverEntry,
    );
    active.callback(entries, {} as IntersectionObserver);
  });
}

/** 当前列表可见卡片数 + 懒加载剩余数 = 过滤后总命中数。 */
const shownPlusRemaining = (): number => {
  return cards().length + remainingCount();
};

beforeEach(() => {
  hoisted.owned = [];
  hoisted.excluded = new Set<string>();
  observerRecords.length = 0;
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('S0 无数据 / 空输入 / 空结果', () => {
  test('S0-1 无拥有数据：进度 0/783，首屏 48 张卡全部未拥有', () => {
    setup();
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 783');
    expect(cards()).toHaveLength(48);
    for (const item of cards()) {
      expect(item).toHaveTextContent('未拥有');
      expect(item).not.toHaveTextContent('已拥有');
    }
    // 列表按编号升序：第一条是 No.001 迪莫（pet_000004）
    expect(cardKeys()[0]).toBe('pet_000004');
    expect(card('pet_000004')).toHaveTextContent('迪莫');
    expect(card('pet_000004')).toHaveTextContent('No.001');
  });

  test('S0-2 空结果：无结果的搜索展示空态 + 清除筛选按钮，卡片数为 0', () => {
    setup();
    typeQuery('zzz不存在的精灵');
    expect(cards()).toHaveLength(0);
    expect(screen.getByTestId('pokedex-empty')).toHaveTextContent('没有符合条件的精灵');
    expect(screen.getByTestId('pokedex-clear-filters')).toHaveTextContent('清除筛选');
    expect(screen.queryByTestId('pokedex-load-sentinel')).toBeNull();
  });

  test('S0-3 纯空格查询不筛选、长空白不崩溃；清除搜索词按钮清空输入并恢复全量', () => {
    setup();
    typeQuery('     ');
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 783');
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '735');
    expect(screen.queryByTestId('pokedex-search-clear')).toBeNull();

    typeQuery(' '.repeat(1500));
    expect(cards()).toHaveLength(48);

    typeQuery('喵');
    expect(cards()).toHaveLength(16);
    expect(screen.getByTestId('pokedex-search-clear')).toBeTruthy();
    fireEvent.click(screen.getByTestId('pokedex-search-clear'));
    expect(search()).toHaveValue('');
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '735');
  });

  test('S0-4 默认筛选区：两枚瓦片空态摘要，保留推荐性格瓦片；异色位于首领右侧，排序带字样与方向滑块', () => {
    setup();
    const typeTile = screen.getByTestId('pokedex-type-filter');
    const eggTile = screen.getByTestId('pokedex-egg-filter');
    expect(typeTile).not.toHaveTextContent('全部');
    expect(typeTile).toHaveTextContent('系别');
    expect(eggTile).not.toHaveTextContent('全部');
    expect(eggTile).toHaveTextContent('蛋组');
    for (const tile of [typeTile, eggTile]) {
      expect(tile).toHaveAttribute('aria-expanded', 'false');
    }
    expect(screen.queryByTestId('pokedex-type-options')).toBeNull();
    expect(screen.queryByTestId('pokedex-egg-options')).toBeNull();
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('推荐性格');
    expect(screen.queryByTestId('filter-panel-nature')).toBeNull();
    expect(screen.queryByTestId('filter-opt-nature-踏实')).toBeNull();
    // 旧控件不再渲染
    expect(screen.queryByTestId('pokedex-type-all')).toBeNull();
    for (const type of POKEDEX_TYPES) {
      expect(screen.queryByTestId(`pokedex-type-${type}`)).toBeNull();
    }
    expect(screen.queryByTestId('pokedex-egg-group')).toBeNull();
    expect(screen.queryByTestId('pokedex-nature-all')).toBeNull();
    expect(screen.queryByTestId('pokedex-advanced-toggle')).toBeNull();
    expect(screen.queryByTestId('pokedex-advanced-panel')).toBeNull();
    expect(screen.queryByTestId('pokedex-advanced-clear')).toBeNull();

    const stageFilter = screen.getByTestId('pokedex-stage-filter');
    expect(stageFilter).toBeVisible();
    expect(stageFilter.closest('.pokedex-advanced')).toBeNull();
    expect(within(stageFilter).getByTestId('pokedex-stage-all')).toHaveAttribute('aria-pressed', 'true');
    expect(within(stageFilter).getByTestId('pokedex-stage-4')).toHaveTextContent('首领');
    expect(within(stageFilter).getByTestId('pokedex-stage-4').textContent).not.toContain('4阶');
    const stageGroup = within(stageFilter).getByRole('group', { name: '阶数' });
    const shiny = screen.getByTestId('pokedex-shiny-filter');
    expect(stageGroup.nextElementSibling).toBe(shiny);
    expect(shiny).toHaveTextContent('异色');
    expect(shiny).toHaveAttribute('aria-pressed', 'false');
    const sortControls = screen.getByTestId('pokedex-sort-controls');
    const forms = screen.getByTestId('pokedex-forms-toggle');
    expect(shiny.nextElementSibling).toBe(forms);
    expect(forms.nextElementSibling).toBe(sortControls);
    const sortLabel = sortControls.querySelector('.pokedex-sort-label');
    expect(sortLabel).toHaveTextContent('排序');
    expect(sortLabel?.nextElementSibling).toBe(screen.getByTestId('pokedex-sort-select'));

    // 两枚瓦片与拥有状态 chips 位于同一筛选行
    const filters = document.querySelector('.pokedex-filters');
    expect(filters?.querySelector('.pokedex-type-row')).toBeNull();
    const row = filters?.querySelector('.pokedex-filter-row');
    expect(row).toBeTruthy();
    expect(row).toContainElement(typeTile);
    expect(row).toContainElement(eggTile);
    expect(row).toContainElement(screen.getByTestId('pokedex-owned-all'));
    expect(row).toContainElement(shiny);
  });
  test('S0-5 系别浮窗：18 系 + 多选/双系别切换，无「全部」选项，选项文本去「系」且各带官方图标，未知系兜底不崩', () => {
    setup();
    const panel = openTypePanel();
    const buttons = optionButtonsIn(panel, 'pokedex-type-option-');
    // 标题栏「清除」沿用母本页原语；选项网格只保留 18 系，空态全部由摘要与清除表达
    expect(within(panel).getByRole('button', { name: '清除' })).toBeTruthy();
    expect(buttons).toHaveLength(POKEDEX_TYPES.length);
    expect(buttons).toHaveLength(18);
    expect(screen.queryByTestId('pokedex-type-option-all')).toBeNull();
    expect(buttons.every((button) => button.getAttribute('aria-pressed') === 'false')).toBe(true);
    // 浮窗铺满筛选区（jsdom 默认 rect 为 0，这里只验证滑窗模式按钮与标签均已渲染）
    expect(screen.getByTestId('pokedex-type-mode-multi')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-type-mode-dual')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pokedex-type-mode-dual')).toHaveTextContent('双系别');

    const iconSrcs = new Set<string>();
    for (const type of POKEDEX_TYPES) {
      const short = pokedexTypeLabel(type);
      expect(short).not.toBe(type);
      expect(short.endsWith('系')).toBe(false);
      const option = screen.getByTestId(`pokedex-type-option-${type}`);
      expect(option.textContent).toBe(short);
      expect(option.textContent?.endsWith('系')).toBe(false);
      expect(option).toHaveAccessibleName(short);
      expect(option).toHaveAttribute('aria-pressed', 'false');
      const icon = within(option).getByTestId(`pokedex-type-icon-${type}`);
      expect(icon).toHaveAttribute('data-type-icon', type);
      const img = icon.querySelector('img');
      expect(img).not.toBeNull();
      const src = img?.getAttribute('src') ?? '';
      expect(src).toMatch(/^\/ui\/types\/icon-type-(?:[1-9]|1[0-8])\.png$/);
      iconSrcs.add(src);
    }
    expect(iconSrcs.size).toBe(18);
    for (const option of buttons) {
      expect(option.textContent?.endsWith('系')).toBe(false);
    }
    // 未知系兜底：去系文本仍可用，PokedexTypeIcon 显示 ? 不崩
    expect(pokedexTypeLabel('未知系')).toBe('未知');
    expect(pokedexTypeLabel('草系')).toBe('草');
    const { container } = render(<PokedexTypeIcon type="未知系" />);
    expect(within(container).getByTestId('pokedex-type-icon-未知系')).toHaveTextContent('?');
  });
});

describe('S2 图鉴小卡（手机竖屏一行三张 · 四要素 · 不显示蛋组）', () => {
  beforeEach(() => {
    hoisted.owned = [];
    hoisted.excluded = new Set<string>();
  });

  test('S2-1 卡内左上 No.编号、右上系别图标、中间头像、底部名字', () => {
    setup();
    const first = card('pet_000001');
    expect(first.querySelector('.pokedex-card-no')).toHaveTextContent('No.002');
    const icon = within(first).getByTestId('pokedex-type-icon-草系');
    expect(icon.querySelector('img')).toHaveAttribute('src', '/ui/types/icon-type-1.png');
    expect(within(first).getByTestId('stub-avatar')).toBeTruthy();
    expect(first.querySelector('.pokedex-card-name')).toHaveTextContent('喵喵');
  });

  test('S2-2 蛋组、阶数、拥有状态只留在 sr-only 读屏文本，不占可见版面', () => {
    setup();
    const first = card('pet_000001');
    const meta = within(first).getByTestId('pokedex-mini-meta');
    expect(meta.className).toContain('sr-only');
    expect(meta).toHaveTextContent('1阶');
    expect(meta).toHaveTextContent('草系');
    expect(meta).toHaveTextContent('未拥有');
    const eggLabels = Object.values(eggGroupNames).filter((name) => name && meta.textContent?.includes(name));
    expect(eggLabels.length).toBeGreaterThan(0);

    const visibleText = Array.from(first.children)
      .filter((child) => child !== meta)
      .map((child) => child.textContent ?? '')
      .join('');
    expect(visibleText).not.toContain('未拥有');
    expect(visibleText).not.toContain('已拥有');
    expect(visibleText).not.toContain('1阶');
    for (const label of eggLabels) expect(visibleText).not.toContain(label);
  });

  test('S2-3 十八系别各有独立图标，未知系别不崩', () => {
    const types = ['地系', '草系', '水系', '翼系', '火系', '普通系', '萌系', '毒系', '冰系',
      '幽系', '虫系', '光系', '恶系', '武系', '幻系', '机械系', '电系', '龙系'];
    const { container } = render(
      <div>
        {types.map((type) => (
          <PokedexTypeIcon key={type} type={type} />
        ))}
        <PokedexTypeIcon type="未知系" />
      </div>,
    );
    const icons = Array.from(container.querySelectorAll('[data-type-icon]'));
    expect(icons).toHaveLength(types.length + 1);
    const known = icons.filter((icon) => icon.getAttribute('data-type-icon') !== '未知系');
    const srcs = known.map((icon) => icon.querySelector('img')?.getAttribute('src') ?? '');
    expect(new Set(srcs).size).toBe(types.length);
    expect(srcs.every((src) => /^\/ui\/types\/icon-type-(?:[1-9]|1[0-8])\.png$/.test(src))).toBe(true);
    expect(new Set(srcs).size).toBe(18);
    const unknown = within(container).getByTestId('pokedex-type-icon-未知系');
    expect(unknown.querySelector('img')).toBeNull();
    expect(unknown).toHaveTextContent('?');
  });
});

describe('S1 有数据：拥有状态 / 搜索 / 筛选 / 详情 / 分页', () => {
  test('S1-1 喵喵本来的样子已拥有：进度 1/783，该卡「已拥有 ×1」，其他形态未拥有', () => {
    hoisted.owned = [pet({ form: '本来的样子' })];
    setup();
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 1 / 783');
    expect(card('pet_000001')).toHaveTextContent('已拥有 ×1');
    expect(card('pet_000004')).toHaveTextContent('未拥有');
    expect(card('pet_000715')).toHaveTextContent('未拥有');
    expect(cards()).toHaveLength(48);
  });

  test('S1-2 搜索 喵：按同进化链/同蛋家族命中 16 条，按编号排序', () => {
    setup();
    typeQuery('喵');
    expect(cards()).toHaveLength(16);
    expect(cardKeys()).toEqual([
      'pet_000001',
      'pet_000715',
      'pet_000022',
      'pet_000716',
      'pet_000007',
      'pet_000717',
      'pet_000536',
      'pet_000593',
      'pet_000802',
      'pet_000805',
      'pet_000122',
      'pet_000123',
      'pet_000124',
      'pet_000371',
      'pet_000372',
      'pet_000373',
    ]);
    // 同进化链的魔力猫与化蝶家族也随「喵」命中
    expect(card('pet_000007')).toHaveTextContent('魔力猫');
    expect(card('pet_000372')).toHaveTextContent('化蝶');
    expect(card('pet_000372')).toHaveTextContent('喵喵的样子');
  });

  test('S1-3 搜索编号 002 命中同家族编号 002~004 的 10 个形态', () => {
    setup();
    typeQuery('002');
    expect(cardKeys()).toEqual([
      'pet_000001',
      'pet_000715',
      'pet_000022',
      'pet_000716',
      'pet_000007',
      'pet_000717',
      'pet_000536',
      'pet_000593',
      'pet_000802',
      'pet_000805',
    ]);
    expect(card('pet_000001')).toHaveTextContent('喵喵');
    expect(card('pet_000001')).toHaveTextContent('No.002');
  });

  test('S1-3b 搜索加油蟹/加油海葵/抹茶布丁：同蛋家族形态全部命中', () => {
    setup();
    typeQuery('加油蟹');
    expect(cardKeys()).toEqual(['pet_000486', 'pet_000487', 'pet_000514']);
    expect(card('pet_000486')).toHaveTextContent('加油海葵');
    expect(card('pet_000487')).toHaveTextContent('加油蟹');
    expect(card('pet_000514')).toHaveTextContent('加油蟹');

    typeQuery('加油海葵');
    expect(cardKeys()).toEqual(['pet_000486', 'pet_000487', 'pet_000514']);

    typeQuery('抹茶布丁');
    expect(cardKeys()).toEqual(['pet_000107', 'pet_000413', 'pet_000414', 'pet_000415']);
    expect(card('pet_000107')).toHaveTextContent('果冻');
  });

  test('S1-4 系别瓦片：浮窗 18 个选项去「系」带图标、无「全部」；草系 112 条（首屏 48 + 剩余 64），清除恢复 735', () => {
    setup();
    const panel = openTypePanel();
    // 标题栏「清除」沿用母本页原语；选项网格只保留 18 系（模式切换不算选项）
    expect(within(panel).getByRole('button', { name: '清除' })).toBeTruthy();
    const optionButtons = optionButtonsIn(panel, 'pokedex-type-option-');
    expect(optionButtons).toHaveLength(POKEDEX_TYPES.length);
    expect(screen.queryByTestId('pokedex-type-option-all')).toBeNull();
    const grass = screen.getByTestId('pokedex-type-option-草系');
    expect(grass).toHaveAccessibleName('草');
    expect(grass.textContent).toBe('草');
    expect(grass.textContent?.endsWith('系')).toBe(false);
    expect(within(grass).getByTestId('pokedex-type-icon-草系')).toHaveAttribute('data-type-icon', '草系');
    fireEvent.click(grass);
    expect(grass).toHaveAttribute('aria-pressed', 'true');
    const tile = screen.getByTestId('pokedex-type-filter');
    expect(tile).toHaveAttribute('aria-expanded', 'true');
    expect(tile.textContent).toContain('草');
    expect(tile.textContent).not.toContain('系');
    expect(within(tile).getByTestId('pokedex-type-icon-草系')).toBeTruthy();
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).toContain('草系');
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '64');
    // 进度与筛选无关
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 783');
    clearTypePanel();
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '735');
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pokedex-type-filter').textContent).toContain('系别');
    expect(within(screen.getByTestId('pokedex-type-filter')).queryByTestId(/^pokedex-type-icon-/)).toBeNull();
  });

  test('S1-5 蛋组瓦片：浮窗 15 个选项去「全部」；巨灵组（id=2）118 条（剩余 70），清除恢复 735', () => {
    setup();
    const panel = openEggPanel();
    // 标题栏「清除」沿用母本页原语；选项网格只保留 15 蛋组（模式切换不算选项）
    expect(within(panel).getByRole('button', { name: '清除' })).toBeTruthy();
    const optionButtons = optionButtonsIn(panel, 'pokedex-egg-option-');
    expect(optionButtons).toHaveLength(POKEDEX_EGG_GROUPS.length);
    expect(screen.queryByTestId('pokedex-egg-option-all')).toBeNull();
    const target = screen.getByTestId('pokedex-egg-option-2');
    fireEvent.click(target);
    expect(target).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain('巨灵组');
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).toContain('巨灵组');
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '70');
    clearEggPanel();
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '735');
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain('蛋组');
  });

  test('S1-6 拥有状态三段：已拥有 / 未拥有 / 全部 互斥且过滤正确', () => {
    hoisted.owned = [
      pet({ form: '本来的样子' }),
      pet({ gameId: 3025, name: '喵呜', form: '本来的样子' }),
    ];
    setup();
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 2 / 783');
    const ownedTab = screen.getByTestId('pokedex-owned-owned');
    const unownedTab = screen.getByTestId('pokedex-owned-unowned');

    fireEvent.click(ownedTab);
    expect(ownedTab).toHaveAttribute('aria-pressed', 'true');
    expect(cardKeys()).toEqual(['pet_000001', 'pet_000022']);
    for (const item of cards()) expect(item.textContent).toContain('已拥有');
    expect(screen.queryByTestId('pokedex-load-sentinel')).toBeNull();

    fireEvent.click(unownedTab);
    expect(unownedTab).toHaveAttribute('aria-pressed', 'true');
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).not.toContain('已拥有');
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '733');

    fireEvent.click(screen.getByTestId('pokedex-owned-all'));
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '735');
    expect(card('pet_000001')).toHaveTextContent('已拥有 ×1');
    expect(card('pet_000715')).toHaveTextContent('未拥有');
  });

  test('S1-7 阶数/异色/排序：首领在最右；异色独立切换并与阶数 AND；排序字样在字段前，方向滑块为 switch', () => {
    setup();
    expect(screen.queryByTestId('pokedex-advanced-toggle')).toBeNull();
    expect(screen.queryByTestId('pokedex-advanced-panel')).toBeNull();
    expect(screen.queryByTestId('pokedex-advanced-clear')).toBeNull();
    const stageFilter = screen.getByTestId('pokedex-stage-filter');
    expect(stageFilter).toBeVisible();
    expect(stageFilter.closest('.pokedex-advanced')).toBeNull();
    expect(stageFilter.closest('.pokedex-filter-row')).toBeTruthy();
    expect(screen.getByTestId('pokedex-stage-all')).toHaveAttribute('aria-pressed', 'true');
    for (const stage of [1, 2, 3, 4]) {
      const button = within(stageFilter).getByTestId(`pokedex-stage-${stage}`);
      expect(button).toHaveTextContent(stage === 4 ? '首领' : `${stage}阶`);
      expect(button).toHaveAttribute('aria-pressed', 'false');
    }
    expect(within(stageFilter).getByTestId('pokedex-stage-4').textContent).not.toContain('4阶');
    const stageGroup = within(stageFilter).getByRole('group', { name: '阶数' });
    const stageButtons = within(stageGroup).getAllByRole('button');
    expect(stageButtons[stageButtons.length - 1]).toBe(screen.getByTestId('pokedex-stage-4'));

    // 推荐性格保留在筛选区；异色在首领右侧，排序在异色右侧且字段前带“排序”字样
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('推荐性格');
    expect(screen.queryByTestId('filter-panel-nature')).toBeNull();
    const shiny = screen.getByTestId('pokedex-shiny-filter');
    expect(stageGroup.nextElementSibling).toBe(shiny);
    expect(shiny).toHaveTextContent('异色');
    expect(shiny).toHaveAttribute('aria-pressed', 'false');
    const sortControls = screen.getByTestId('pokedex-sort-controls');
    const forms = screen.getByTestId('pokedex-forms-toggle');
    expect(shiny.nextElementSibling).toBe(forms);
    expect(forms.nextElementSibling).toBe(sortControls);
    const sortLabel = sortControls.querySelector('.pokedex-sort-label');
    expect(sortLabel).toHaveTextContent('排序');
    expect(sortLabel?.nextElementSibling).toBe(screen.getByTestId('pokedex-sort-select'));
    expect(screen.getByTestId('pokedex-sort-direction')).toHaveAttribute('role', 'switch');

    const stage1 = screen.getByTestId('pokedex-stage-1');
    fireEvent.click(stage1);
    expect(stage1).toHaveAttribute('aria-pressed', 'true');
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).toContain('1阶');
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '235');

    // 再开异色：1 阶 + 异色 AND → 117 条
    fireEvent.click(shiny);
    expect(shiny).toHaveAttribute('aria-pressed', 'true');
    const stage1Shiny = filterPokedex(POKEDEX_ENTRIES, {
      ...DEFAULT_POKEDEX_FILTERS,
      stage: 1,
      shinyOnly: true,
    }, () => 0);
    expect(stage1Shiny).toHaveLength(117);
    expect(shownPlusRemaining()).toBe(117);
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '69');

    // 切到首领 + 异色：只剩异色首领，无哨兵
    fireEvent.click(screen.getByTestId('pokedex-stage-4'));
    expect(screen.getByTestId('pokedex-stage-4')).toHaveAttribute('aria-pressed', 'true');
    expect(shiny).toHaveAttribute('aria-pressed', 'true');
    expect(cards()).toHaveLength(21);
    for (const item of cards()) {
      expect(item.textContent).toContain('首领');
      expect(item.textContent).not.toContain('4阶');
    }
    expect(screen.queryByTestId('pokedex-load-sentinel')).toBeNull();

    // 「全部」只清阶数，异色保持 → 293
    fireEvent.click(screen.getByTestId('pokedex-stage-all'));
    expect(shiny).toHaveAttribute('aria-pressed', 'true');
    expect(shownPlusRemaining()).toBe(293);
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '245');

    // 关闭异色 → 回到全量 685
    fireEvent.click(shiny);
    expect(shiny).toHaveAttribute('aria-pressed', 'false');
    expect(shownPlusRemaining()).toBe(783);
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '735');

    // 阶数 + 异色同时存在时，再点已选的 1 阶只取消阶数，异色仍保留
    fireEvent.click(stage1);
    fireEvent.click(shiny);
    expect(stage1).toHaveAttribute('aria-pressed', 'true');
    expect(shiny).toHaveAttribute('aria-pressed', 'true');
    expect(shownPlusRemaining()).toBe(117);
    fireEvent.click(stage1);
    expect(stage1).toHaveAttribute('aria-pressed', 'false');
    expect(shiny).toHaveAttribute('aria-pressed', 'true');
    expect(shownPlusRemaining()).toBe(293);
  });
  test('S1-8 详情页：精灵页展示当前精灵数据，我的精灵在蛋数据下方；技能页展示特性与技能及对应图标', async () => {
    hoisted.owned = [pet({ form: '本来的样子' })];
    setup();
    fireEvent.click(card('pet_000001'));
    const detail = screen.getByTestId('pokedex-detail');
    expect(screen.queryByTestId('pokedex-list')).toBeNull();

    const tag = (id: string) => within(detail).getByTestId(id);
    expect(detail).toHaveTextContent('喵喵');
    expect(detail).toHaveTextContent('No.002');
    expect(detail).not.toHaveTextContent('#002');
    expect(detail).toHaveTextContent('本来的样子');
    expect(detail).toHaveTextContent('草系');
    expect(detail).toHaveTextContent('1阶');
    // 身份区显示此形态拥有状态；背包区域另列同链精灵。
    expect(tag('owned-status')).toHaveTextContent('已拥有');
    expect(detail).not.toHaveTextContent('上线');
    expect(detail).not.toHaveTextContent('2026-03-26');
    expect(detail).not.toHaveTextContent('未拥有');
    expect(detail).toHaveTextContent('猫咪类精灵');
    const typeChip = tag('pokedex-detail-type-草系');
    expect(within(typeChip).getByTestId('pokedex-type-icon-草系')).toHaveAttribute(
      'data-type-icon',
      '草系',
    );
    expect(typeChip).toHaveTextContent('草系');

    // 确认稿顶部放返回和前后切换，精灵/技能页签随内容排列。
    const topbar = tag('pokedex-detail-topbar');
    expect(topbar.firstElementChild).toBe(tag('pokedex-detail-back'));
    expect(tag('pokedex-detail-back')).toHaveTextContent('← 返回图鉴');
    const tabs = tag('pokedex-detail-tabs');
    expect(topbar).toContainElement(tag('prev'));
    expect(topbar).toContainElement(tag('next'));
    expect(tag('pokedex-detail-grid')).toContainElement(tabs);
    expect(tabs).toHaveAttribute('role', 'tablist');
    expect(tabs).toHaveAttribute('data-active', 'pets');
    expect(within(tabs).getAllByRole('tab').map((tab) => tab.getAttribute('data-testid'))).toEqual([
      'pokedex-detail-tab-pets',
      'pokedex-detail-tab-skills',
    ]);
    expect(within(tabs).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['精灵', '技能']);
    expect(tag('pokedex-detail-tab-thumb')).toBeTruthy();
    const petsTab = tag('pokedex-detail-tab-pets');
    const skillsTab = tag('pokedex-detail-tab-skills');
    expect(petsTab).toHaveAttribute('aria-selected', 'true');
    expect(skillsTab).toHaveAttribute('aria-selected', 'false');
    expect(petsTab).toHaveAttribute('aria-controls', 'pokedex-detail-panel-pets');
    expect(skillsTab).toHaveAttribute('aria-controls', 'pokedex-detail-panel-skills');
    const petsPanel = tag('pokedex-pets-panel');
    const detailGrid = tag('pokedex-detail-grid');
    expect(topbar.nextElementSibling).toBe(detailGrid);
    expect(detailGrid).toContainElement(petsPanel);
    expect(petsPanel).toHaveAttribute('role', 'tabpanel');
    expect(petsPanel).toHaveAttribute('aria-labelledby', 'pokedex-detail-tab-pets');
    expect(petsPanel).toHaveTextContent('我的精灵');
    expect(petsPanel).toHaveTextContent('同一进化链');
    expect(screen.queryByTestId('pokedex-skills-panel')).toBeNull();
    expect(screen.queryByTestId('pokedex-detail-trait')).toBeNull();
    expect(screen.queryByTestId('pokedex-detail-side')).toBeNull();

    const statsSection = tag('pokedex-detail-stats');
    expect(statsSection.tagName).toBe('SECTION');
    expect(statsSection).toHaveTextContent('种族值');
    expect(statsSection).not.toHaveTextContent('能力值');

    // 六项种族值之和写在六项上方
    const total = tag('pokedex-stats-total');
    expect(total).toHaveTextContent('六项合计');
    expect(total).toHaveTextContent('370');
    const totalValue = Number(within(total).getByText('370').textContent);
    const statValues = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'].map((key) =>
      Number(within(tag(`pokedex-stat-${key}`)).getByText(/^\d+$/).textContent),
    );
    expect(statValues.reduce((sum, value) => sum + value, 0)).toBe(totalValue);
    expect(total.compareDocumentPosition(within(statsSection).getByTestId('pokedex-stats-grid')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // 种族值六项
    expect(tag('pokedex-stat-hp')).toHaveTextContent('生命');
    expect(tag('pokedex-stat-hp')).toHaveTextContent('65');
    expect(tag('pokedex-stat-atk')).toHaveTextContent('物攻');
    expect(tag('pokedex-stat-atk')).toHaveTextContent('66');
    expect(tag('pokedex-stat-def')).toHaveTextContent('物防');
    expect(tag('pokedex-stat-def')).toHaveTextContent('49');
    expect(tag('pokedex-stat-spa')).toHaveTextContent('魔攻');
    expect(tag('pokedex-stat-spa')).toHaveTextContent('66');
    expect(tag('pokedex-stat-spd')).toHaveTextContent('魔防');
    expect(tag('pokedex-stat-spd')).toHaveTextContent('91');
    expect(tag('pokedex-stat-spe')).toHaveTextContent('速度');
    expect(tag('pokedex-stat-spe')).toHaveTextContent('33');

    // T-20261227-05 普通推荐性格紧跟阶数，孵蛋推荐独立。
    const recommended = tag('pokedex-recommended-natures');
    const profile = detail.querySelector('.pokedex-detail-identity');
    expect(profile).toContainElement(recommended);
    expect(profile).toHaveTextContent('猫咪类精灵');
    expect(recommended.parentElement).toHaveTextContent(/1阶\s*推荐性格[：:]?\s*踏实/);
    expect(recommended).toHaveTextContent('踏实');
    expect(recommended).not.toHaveTextContent('开朗');
    expect(recommended).not.toHaveTextContent('急躁');
    expect(tag('pokedex-egg-recommended-natures').closest('section')).not.toContainElement(
      recommended,
    );
    // 孵蛋推荐性格来自 catalog 的产品设定覆盖（蛋 3001：急躁/开朗/踏实）
    expect(tag('pokedex-egg-recommended-natures')).toHaveTextContent('急躁');
    expect(tag('pokedex-egg-recommended-natures')).toHaveTextContent('踏实');
    expect(tag('pokedex-egg-recommended-natures')).toHaveTextContent('开朗');

    // 繁殖
    expect(tag('pokedex-egg-groups')).toHaveTextContent('动物组');
    expect(tag('pokedex-egg-groups')).toHaveTextContent('拟人组');
    // 蛋组、性别比例只留数据，不再带「蛋组：」「性别比例：」字样
    expect(tag('pokedex-egg-groups').textContent?.trim()).toBe('动物组、拟人组');
    expect(tag('pokedex-egg-groups').textContent).not.toContain('蛋组');
    expect(tag('pokedex-gender-ratio').textContent?.trim()).toBe('公 50% · 母 50%');
    expect(tag('pokedex-gender-ratio').textContent).not.toContain('性别比例');
    expect(tag('pokedex-gender-ratio')).toHaveTextContent('公');
    expect(tag('pokedex-gender-ratio')).toHaveTextContent('50%');
    expect(tag('pokedex-gender-ratio')).toHaveTextContent('母');
    const genderText = tag('pokedex-gender-ratio').textContent ?? '';
    expect(genderText.match(/50%/g)).toHaveLength(2);
    // 布局：移除「繁殖」字样；左侧蛋图 96px；右侧三行依次为 ①蛋组+公母比例同行 ②小不点档 ③大块头档
    const eggSizeEl = tag('pokedex-egg-size');
    const breedingSection = eggSizeEl.closest('section');
    expect(breedingSection).not.toBeNull();
    expect(within(breedingSection as HTMLElement).queryByRole('heading', { name: '繁殖' })).toBeNull();
    expect(breedingSection?.textContent ?? '').not.toContain('繁殖');
    const breedingColumn = tag('pokedex-breeding-column');
    expect(Array.from(breedingColumn.children).map((el) => el.getAttribute('data-testid'))).toEqual([
      'pokedex-breeding-meta',
      'pokedex-egg-size-mini',
      'pokedex-egg-size-huge',
    ]);
    const breedingMeta = tag('pokedex-breeding-meta');
    expect(Array.from(breedingMeta.children).map((el) => el.getAttribute('data-testid'))).toEqual([
      'pokedex-egg-groups',
      'pokedex-gender-ratio',
    ]);
    expect(breedingMeta.className).toContain('flex');
    expect(breedingMeta.className).not.toContain('flex-col');
    expect(tag('pokedex-egg-groups').className).toContain('whitespace-nowrap');
    expect(tag('pokedex-gender-ratio').className).toContain('whitespace-nowrap');
    // 蛋重改为千克区间 + 区间数 + 体型奖牌图标：左→右依次为小不点极限、小不点；大块头、大块头极限；
    // 行首是该精灵的对应蛋图；每档两枚奖牌固定在左右两端，区间与区间数居中写在中间
    const eggSizeText = eggSizeEl.textContent ?? '';
    for (const value of ['1.267', '1.278', '1.829', '1.840']) expect(eggSizeText).toContain(value);
    expect(eggSizeText).toContain('kg');
    expect(eggSizeText).not.toContain('暂无收录');
    expect(eggSizeText).not.toContain('1267');
    expect(eggSizeText).not.toContain('蛋重区间（克）');
    expect(tag('pokedex-egg-size-mini')).toHaveTextContent('1.267 ~ 1.278 kg');
    expect(tag('pokedex-egg-size-huge')).toHaveTextContent('1.829 ~ 1.840 kg');
    const eggMedals = Array.from(
      eggSizeEl.querySelectorAll('[data-testid="pokedex-egg-size-mini"] img, [data-testid="pokedex-egg-size-huge"] img'),
    );
    expect(eggMedals.map((img) => img.getAttribute('src'))).toEqual([
      '/ui/medals/1002-min.png',
      '/ui/medals/1002.png',
      '/ui/medals/1001.png',
      '/ui/medals/1001-max.png',
    ]);
    expect(eggMedals.map((img) => img.getAttribute('alt'))).toEqual(['小不点极限', '小不点', '大块头', '大块头极限']);
    // 每档结构：左侧奖牌 → 居中数据（区间 + 区间数）→ 右侧奖牌（同一行；0.001kg 为 1 区间，首尾都算）
    for (const [tierId, range, count, leftAlt, rightAlt] of [
      ['pokedex-egg-size-mini', '1.267 ~ 1.278 kg', '12区间', '小不点极限', '小不点'],
      ['pokedex-egg-size-huge', '1.829 ~ 1.840 kg', '12区间', '大块头', '大块头极限'],
    ] as const) {
      const tierChildren = Array.from(tag(tierId).children);
      expect(tierChildren).toHaveLength(3);
      expect(tierChildren[0].tagName).toBe('IMG');
      expect(tierChildren[0]).toHaveAttribute('alt', leftAlt);
      expect(tierChildren[1].tagName).toBe('SPAN');
      expect(tierChildren[1]).toHaveTextContent(range);
      expect(tierChildren[1].textContent?.trim()).toBe(`${range} ${count}`);
      expect(tierChildren[1].className).toContain('flex-1');
      expect(tierChildren[1].className).toContain('flex-col');
      expect(tierChildren[1].className).toContain('items-center');
      expect(tierChildren[1].className).toContain('tabular-nums');
      expect(tag(`${tierId}-range`).textContent?.trim()).toBe(range);
      expect(tag(`${tierId}-count`).textContent?.trim()).toBe(count);
      expect(tierChildren[2].tagName).toBe('IMG');
      expect(tierChildren[2]).toHaveAttribute('alt', rightAlt);
      expect(tag(tierId).className).toContain('flex');
      expect(tag(tierId).className).not.toContain('flex-col');
      // 奖牌固定在档位左右两端，不再随中间文本长度向中心聚拢
      expect(tag(tierId).className).toContain('justify-between');
      expect(tag(tierId).className).not.toContain('justify-center');
      expect(tag(tierId).className).toContain('items-center');
      expect(tag(tierId).className).toContain('w-full');
    }
    expect(eggSizeEl.firstElementChild).toBe(tag('pokedex-egg-size-icon'));
    // 蛋图由 48px 放大一倍到 96px，仍是左侧最大图标
    expect(tag('pokedex-egg-size-icon').className).toContain('h-24');
    expect(tag('pokedex-egg-size-icon').className).toContain('w-24');
    expect(tag('pokedex-egg-size-icon').className).not.toContain('h-12');
    // 喵喵收录的蛋素材是 Item_107001.png：行首必须是这张对应蛋图，而不是通用蛋图标
    expect(tag('pokedex-egg-size-icon').tagName).toBe('IMG');
    expect(tag('pokedex-egg-size-icon')).toHaveAttribute(
      'src',
      'https://wiki.biligame.com/nrc/Special:Redirect/file/Item_107001.png',
    );
    expect(tag('pokedex-egg-size-icon')).toHaveAttribute('alt', '喵喵的蛋');
    // 兜底：wiki 文件重定向失败 → 换成按物种映射的直链；再失败 → 不再出图，不留破图
    fireEvent.error(tag('pokedex-egg-size-icon'));
    expect(tag('pokedex-egg-size-icon')).toHaveAttribute(
      'src',
      'https://patchwiki.biligame.com/images/nrc/9/9c/9lvp7f13o390yermaezit4zwlqqdrjj.png',
    );
    fireEvent.error(tag('pokedex-egg-size-icon'));
    expect(within(eggSizeEl).queryByTestId('pokedex-egg-size-icon')).toBeNull();
    // 蛋图失败不影响两档区间照常展示
    expect(tag('pokedex-egg-size-mini')).toHaveTextContent('1.267 ~ 1.278 kg');
    expect(tag('pokedex-egg-size-huge')).toHaveTextContent('1.829 ~ 1.840 kg');
    // 下方成体体型边界、成体身高区间已移除，繁殖区只留蛋组/公母比例与两档蛋重
    expect(within(breedingSection as HTMLElement).queryByTestId('pokedex-body-size')).toBeNull();
    expect(within(breedingSection as HTMLElement).queryByTestId('pokedex-height-size')).toBeNull();
    expect(breedingSection?.textContent ?? '').not.toContain('成体');
    expect(breedingSection?.textContent ?? '').not.toContain('3.639');
    expect(breedingSection?.textContent ?? '').not.toContain('0.53');

    // 生态侧栏整块移除：详情只保留主信息
    for (const legacyId of [
      'pokedex-detail-side',
      'pokedex-detail-ecology',
      'pokedex-description',
      'pokedex-ecology-fruits',
      'pokedex-ecology-eggs',
      'pokedex-ecology-owned-pets',
      'pokedex-ecology-activities',
    ]) {
      expect(within(detail).queryByTestId(legacyId)).toBeNull();
    }
    expect(within(detail).queryByRole('heading', { name: '生态' })).toBeNull();
    expect(detail.querySelector('.pokedex-detail-side')).toBeNull();

    // 「我的精灵」页签展示背包卡
    const ownedCards = within(tag('pokedex-owned-pet-list')).getAllByTestId('pet-card');
    expect(ownedCards).toHaveLength(1);
    expect(within(ownedCards[0]).getByTestId('pet-card-name')).toHaveTextContent('喵喵');

    // 底部跨页跳离按钮已移除
    expect(within(detail).queryByTestId('pokedex-go-nest')).toBeNull();
    expect(within(detail).queryByTestId('pokedex-go-groups')).toBeNull();

    // 精灵页主栏顺序：当前精灵身份 → 种族值 → 蛋数据（繁殖）→ 我的精灵
    const main = tag('pokedex-detail-main');
    const identity = detailGrid.querySelector<HTMLElement>('.pokedex-detail-identity');
    const breedingNode = tag('pokedex-egg-size').closest('section');
    expect(detailGrid).toContainElement(identity);
    expect(main).toContainElement(statsSection);
    for (const [index, child] of [identity, statsSection, breedingNode, petsPanel].entries()) {
      expect(child).toBeInTheDocument();
      const next = [statsSection, breedingNode, petsPanel][index];
      if (next) expect(child!.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    // 切到技能页：特性、技能总览和来源分组来自上游数据
    fireEvent.click(skillsTab);
    const skillsPanel = await within(detail).findByTestId('pokedex-skills-panel');
    expect(within(detail).getByTestId('identity-name')).toHaveTextContent('喵喵');
    expect(within(detail).queryByTestId('pokedex-detail-stats')).toBeNull();
    const trait = await within(skillsPanel).findByTestId('pokedex-trait-card');
    expect(within(skillsPanel).getByTestId('pokedex-detail-trait')).not.toHaveTextContent('特性');
    const directIcon = (file: string) => {
      const url = (skillIcons as Record<string, string>)[file];
      expect(url).toMatch(/^https:\/\/patchwiki\.biligame\.com\/images\/nrc\/.+\.png$/);
      return url;
    };
    expect(within(trait).getByTestId('pokedex-trait-name')).toHaveTextContent('氧循环');
    expect(within(trait).getByTestId('pokedex-trait-desc')).toHaveTextContent(
      '使用草系技能后，回复10%生命。',
    );
    expect(within(trait).getByTestId('pokedex-trait-icon')).toHaveAttribute(
      'src',
      directIcon('Feature_200076.png'),
    );
    expect(within(skillsPanel).getByTestId('pokedex-skills-count')).toHaveTextContent('共 52 个');
    expect(
      within(skillsPanel)
        .getAllByRole('button')
        .filter((button) => button.getAttribute('data-testid')?.startsWith('pokedex-skill-group-'))
        .map((button) => button.textContent?.trim()),
    ).toEqual(['全部 52', '自学 16', '技能石 18', '血脉 18']);

    // 首个技能：图标、系别图标、分类图标、能耗图标、威力与描述齐全；头部与全宽描述分层排布
    const firstSkill = within(skillsPanel).getByTestId('pokedex-skill-skill_000247');
    expect(firstSkill.querySelector('.pokedex-skill-head')).toBeTruthy();
    expect(firstSkill.querySelector(':scope > .pokedex-skill-desc')).toHaveTextContent(
      '造成物伤，自己回复1能量。',
    );
    expect(firstSkill).toHaveAttribute('data-skill-group', 'native');
    expect(firstSkill).toHaveTextContent('抓挠');
    expect(firstSkill).toHaveTextContent('物攻');
    expect(firstSkill).toHaveTextContent('普通系');
    expect(firstSkill).toHaveTextContent(/物攻\s*威力\s*35/);
    expect(firstSkill).toHaveTextContent('35');
    expect(firstSkill).toHaveTextContent('能耗');
    expect(firstSkill).toHaveTextContent('0');
    expect(firstSkill).toHaveTextContent('造成物伤，自己回复1能量。');
    expect(within(firstSkill).getByTestId('pokedex-skill-icon-skill_000247')).toHaveAttribute(
      'src',
      directIcon('Skill_700005.png'),
    );
    expect(
      within(firstSkill).getByTestId('pokedex-skill-category-icon-skill_000247'),
    ).toHaveAttribute('src', directIcon('Stat_Atk.png'));
    expect(
      within(firstSkill).getByTestId('pokedex-skill-category-icon-skill_000247'),
    ).toHaveAttribute('alt', '物攻图标');
    expect(within(firstSkill).getByTestId('pokedex-skill-energy-icon-skill_000247')).toHaveAttribute(
      'src',
      directIcon('Stat_Energy.png'),
    );
    const firstElement = within(firstSkill).getByTestId('pokedex-type-icon-普通系');
    expect(firstElement).toHaveAttribute('data-type-icon', '普通系');
    expect(firstElement.querySelector('img')).toHaveAttribute('src', '/ui/types/icon-type-16.png');

    // 四类技能都使用 Wiki 对应的分类图标
    for (const [id, category, iconFile] of [
      ['skill_000247', '物攻', 'Stat_Atk.png'],
      ['skill_000360', '魔攻', 'Stat_Spa.png'],
      ['skill_000287', '防御', 'Stat_Def.png'],
      ['skill_000274', '状态', 'SkillCat_Status.png'],
    ] as const) {
      const card = within(skillsPanel).getByTestId(`pokedex-skill-${id}`);
      expect(within(card).getByTestId(`pokedex-skill-category-${id}`)).toHaveTextContent(category);
      const categoryIcon = within(card).getByTestId(`pokedex-skill-category-icon-${id}`);
      expect(categoryIcon).toHaveAttribute('src', directIcon(iconFile));
      expect(categoryIcon).toHaveAttribute('alt', `${category}图标`);
      expect(categoryIcon.getAttribute('class')).toContain('rounded-full');
    }
    // 技能系别图标跟系别文字同行；草系技能使用草系图标
    const grassSkill = within(skillsPanel).getByTestId('pokedex-skill-skill_000360');
    expect(grassSkill).toHaveTextContent('草系');
    expect(grassSkill).toHaveTextContent(/魔攻\s*威力\s*100/);
    expect(within(grassSkill).getByTestId('pokedex-type-icon-草系').querySelector('img')).toHaveAttribute(
      'src',
      '/ui/types/icon-type-1.png',
    );
    // 每个技能都有能耗图标，且指数与文本同时存在
    for (const [id, energy, file] of [
      ['skill_000247', 0, 'Skill_700005.png'],
      ['skill_000360', 3, 'Skill_102027.png'],
    ] as const) {
      expect(within(skillsPanel).getByTestId(`pokedex-skill-icon-${id}`)).toHaveAttribute(
        'src',
        directIcon(file),
      );
      const energyWrap = within(skillsPanel).getByTestId(`pokedex-skill-energy-${id}`);
      expect(energyWrap).toHaveTextContent(`能耗 ${energy}`);
      expect(within(energyWrap).getByTestId(`pokedex-skill-energy-icon-${id}`)).toHaveAttribute(
        'src',
        directIcon('Stat_Energy.png'),
      );
    }

    // 署名
    const attribution = tag('pokedex-attribution');
    expect(attribution).toHaveTextContent('洛克王国：世界 Wiki');
    expect(attribution).toHaveTextContent('CC BY-SA 4.0');
    const link = within(attribution).getByRole('link');
    expect(link).toHaveAttribute('href', 'https://wiki.biligame.com/nrc/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel') ?? '').toContain('noreferrer');
  });

  test('S1-8a 页签切换：默认精灵页，切到技能只显示技能页并可按来源分组，返回再进入重置回精灵', async () => {
    hoisted.owned = [
      pet({ form: '本来的样子', account: '账号甲', nature: '踏实', captureId: 'miao-a' }),
    ];
    setup();
    fireEvent.click(card('pet_000001'));
    const detail = screen.getByTestId('pokedex-detail');
    const petsTab = within(detail).getByTestId('pokedex-detail-tab-pets');
    const skillsTab = within(detail).getByTestId('pokedex-detail-tab-skills');
    const tabs = within(detail).getByTestId('pokedex-detail-tabs');

    // 默认精灵页签
    expect(tabs).toHaveAttribute('data-active', 'pets');
    expect(petsTab).toHaveAttribute('aria-selected', 'true');
    expect(skillsTab).toHaveAttribute('aria-selected', 'false');
    const petsPanel = within(detail).getByTestId('pokedex-pets-panel');
    expect(petsPanel.id).toBe(petsTab.getAttribute('aria-controls'));
    expect(within(detail).queryByTestId('pokedex-skills-panel')).toBeNull();
    expect(within(detail).getByTestId('pokedex-owned-pet-list')).toBeTruthy();

    // 切到技能：只显示技能页签面板，精灵页的种族值/繁殖/背包/动作隐藏
    fireEvent.click(skillsTab);
    expect(tabs).toHaveAttribute('data-active', 'skills');
    expect(petsTab).toHaveAttribute('aria-selected', 'false');
    expect(skillsTab).toHaveAttribute('aria-selected', 'true');
    expect(within(detail).queryByTestId('pokedex-pets-panel')).toBeNull();
    expect(within(detail).queryByTestId('pokedex-owned-pet-list')).toBeNull();
    const skillsPanel = within(detail).getByTestId('pokedex-skills-panel');
    expect(skillsPanel.id).toBe(skillsTab.getAttribute('aria-controls'));
    expect(within(detail).getByTestId('identity-name')).toHaveTextContent('喵喵');
    expect(within(detail).queryByTestId('pokedex-detail-stats')).toBeNull();
    expect(within(detail).queryByTestId('pokedex-stats-total')).toBeNull();
    expect(within(detail).queryByTestId('pokedex-go-nest')).toBeNull();
    await within(skillsPanel).findByTestId('pokedex-trait-card');
    expect(within(skillsPanel).getByTestId('pokedex-trait-name')).toHaveTextContent('氧循环');
    // 技能来源分组：全部 → 自学 → 技能石 → 血脉，列表随分组切换
    const group = (key: string) => within(skillsPanel).getByTestId(`pokedex-skill-group-${key}`);
    expect(group('all')).toHaveAttribute('aria-pressed', 'true');
    expect(within(skillsPanel).getByTestId('pokedex-skill-list').children).toHaveLength(52);
    expect(within(skillsPanel).getByTestId('pokedex-skill-skill_000247')).toBeTruthy();

    fireEvent.click(group('native'));
    expect(group('native')).toHaveAttribute('aria-pressed', 'true');
    expect(group('all')).toHaveAttribute('aria-pressed', 'false');
    expect(within(skillsPanel).getByTestId('pokedex-skill-list').children).toHaveLength(16);
    expect(within(skillsPanel).getByTestId('pokedex-skill-skill_000247')).toHaveTextContent(
      '自学 · Lv.1',
    );
    expect(within(skillsPanel).queryByTestId('pokedex-skill-skill_000622')).toBeNull();

    fireEvent.click(group('stone'));
    expect(group('stone')).toHaveAttribute('aria-pressed', 'true');
    expect(within(skillsPanel).getByTestId('pokedex-skill-list').children).toHaveLength(18);
    expect(within(skillsPanel).getByTestId('pokedex-skill-skill_000622')).toHaveAttribute(
      'data-skill-group',
      'stone',
    );
    expect(within(skillsPanel).queryByTestId('pokedex-skill-skill_000247')).toBeNull();

    fireEvent.click(group('blood'));
    expect(group('blood')).toHaveAttribute('aria-pressed', 'true');
    expect(within(skillsPanel).getByTestId('pokedex-skill-list').children).toHaveLength(18);
    expect(within(skillsPanel).getByTestId('pokedex-skill-skill_000307')).toHaveAttribute(
      'data-skill-group',
      'blood',
    );
    expect(within(skillsPanel).getByTestId('pokedex-skill-skill_000307')).toHaveTextContent(
      '血脉 · 普通血脉',
    );
    expect(within(skillsPanel).queryByTestId('pokedex-skill-skill_000247')).toBeNull();

    // 切回精灵：当前精灵数据与背包卡恢复，技能面板隐藏
    fireEvent.click(petsTab);
    expect(tabs).toHaveAttribute('data-active', 'pets');
    expect(petsTab).toHaveAttribute('aria-selected', 'true');
    expect(within(detail).queryByTestId('pokedex-skills-panel')).toBeNull();
    expect(within(detail).getByTestId('pokedex-owned-pet-list')).toBeTruthy();

    // 停在技能页签再返回，重新进入同一只精灵时默认回到精灵页签
    fireEvent.click(skillsTab);
    fireEvent.click(within(detail).getByTestId('pokedex-detail-back'));
    expect(screen.queryByTestId('pokedex-detail')).toBeNull();
    fireEvent.click(card('pet_000001'));
    const reopened = screen.getByTestId('pokedex-detail');
    expect(within(reopened).getByTestId('pokedex-detail-tabs')).toHaveAttribute('data-active', 'pets');
    expect(within(reopened).getByTestId('pokedex-detail-tab-pets')).toHaveAttribute('aria-selected', 'true');
    expect(within(reopened).getByTestId('pokedex-detail-tab-skills')).toHaveAttribute('aria-selected', 'false');
    expect(within(reopened).getByTestId('pokedex-pets-panel')).toBeTruthy();
    expect(within(reopened).queryByTestId('pokedex-skills-panel')).toBeNull();
  });

  test('S1-8b 我的精灵页签展示整条进化链：多形态多账号都展示，其他进化链 / 不匹配形态不混入', () => {
    hoisted.owned = [
      pet({ form: '本来的样子', account: '账号甲', nature: '踏实', captureId: 'miao-a' }),
      pet({ gameId: 3007, name: '魔力猫', form: '本来的样子', account: '账号乙', nature: '开朗', captureId: 'magic-b' }),
      pet({ gameId: 3025, name: '喵呜', form: '本来的样子', account: '账号甲', nature: '急躁', captureId: 'miaowu-a' }),
      pet({ gameId: 5003, name: '叶冕魔力猫', form: '本来的样子', account: '账号甲', nature: '大胆', captureId: 'lord-a' }),
      pet({ gameId: 5061, name: '武斗酷猫', form: '本来的样子', account: '账号乙', nature: '固执', captureId: 'fighter-b' }),
      // 其他进化链：名字同为喵喵/喵呜/魔力猫，但不能混入基础喵喵链
      pet({ gameId: 3891, name: '喵喵', form: '陪伴阿布的样子', account: '账号甲', nature: '勇敢', captureId: 'companion-a' }),
      pet({ gameId: 3892, name: '喵呜', form: '陪伴阿布的样子', account: '账号乙', nature: '冷静', captureId: 'companion-b' }),
      pet({ gameId: 3893, name: '魔力猫', form: '陪伴阿布的样子', account: '账号甲', nature: '天真', captureId: 'companion-c' }),
      // 同链精灵但形态对不上：不能混入
      pet({ form: '不存在的形态', account: '账号甲', nature: '孤僻', captureId: 'miao-wrong-form' }),
      pet({ gameId: 3891, name: '喵喵', form: '本来的样子', account: '账号甲', nature: '慢吞吞', captureId: 'companion-wrong-form' }),
      // 其他物种
      pet({ gameId: 3004, name: '迪莫', form: '', account: '账号甲', nature: '保守', captureId: 'other-species' }),
    ];
    setup();
    fireEvent.click(card('pet_000001'));

    const list = screen.getByTestId('pokedex-owned-pet-list');
    const portraitCards = within(list).getAllByTestId('pet-card');
    expect(portraitCards).toHaveLength(5);
    expect(portraitCards.map((el) => el.getAttribute('aria-label'))).toEqual([
      '喵喵',
      '魔力猫_本来的样子',
      '喵呜_本来的样子',
      '叶冕魔力猫_本来的样子',
      '武斗酷猫_本来的样子',
    ]);
    expect(portraitCards.map((el) => within(el).getByTestId('stub-avatar').textContent)).toEqual([
      '喵喵3001',
      '魔力猫_本来的样子3007',
      '喵呜_本来的样子3025',
      '叶冕魔力猫_本来的样子5003',
      '武斗酷猫_本来的样子5061',
    ]);
    expect(portraitCards.map((el) => within(el).getByTestId('pet-card-natures').textContent)).toEqual([
      '踏实',
      '开朗',
      '急躁',
      '大胆',
      '固执',
    ]);
    expect(within(portraitCards[0]).getByTestId('pet-card-number')).toHaveTextContent('No.002');
    expect(within(portraitCards[1]).getByTestId('pet-card-number')).toHaveTextContent('No.004');
    expect(within(portraitCards[2]).getByTestId('pet-card-number')).toHaveTextContent('No.003');
    for (const excluded of ['勇敢', '冷静', '天真', '孤僻', '慢吞吞', '保守']) {
      expect(list).not.toHaveTextContent(excluded);
    }

    // 切换到其他进化链条目，只看它自己那条链的精灵
    fireEvent.click(screen.getByTestId('pokedex-detail-back'));
    typeQuery('喵喵');
    fireEvent.click(card('pet_000715'));
    const companionList = screen.getByTestId('pokedex-owned-pet-list');
    const companionCards = within(companionList).getAllByTestId('pet-card');
    expect(companionCards).toHaveLength(3);
    expect(companionCards.map((el) => within(el).getByTestId('stub-avatar').textContent)).toEqual([
      '喵喵_陪伴阿布的样子3891',
      '喵呜_陪伴阿布的样子3892',
      '魔力猫_陪伴阿布的样子3893',
    ]);
    expect(companionCards.map((el) => within(el).getByTestId('pet-card-natures').textContent)).toEqual([
      '勇敢',
      '冷静',
      '天真',
    ]);
    for (const excluded of ['踏实', '开朗', '急躁', '大胆', '固执', '孤僻', '慢吞吞', '保守']) {
      expect(companionList).not.toHaveTextContent(excluded);
    }
  });

  test('S1-8c 被账号筛选排除的精灵不展示卡片；全部被排除时不渲染列表并显示空态', () => {
    hoisted.owned = [
      pet({ form: '本来的样子', account: '账号甲', nature: '踏实' }),
      pet({ form: '本来的样子', account: '账号乙', nature: '开朗' }),
    ];
    hoisted.excluded = new Set(['账号乙']);
    setup();
    fireEvent.click(card('pet_000001'));
    const list = screen.getByTestId('pokedex-owned-pet-list');
    expect(within(list).getAllByTestId('pet-card')).toHaveLength(1);
    expect(within(list).getByTestId('pet-card-natures')).toHaveTextContent('踏实');
    expect(list).not.toHaveTextContent('开朗');

    cleanup();
    hoisted.excluded = new Set(['账号甲', '账号乙']);
    setup();
    fireEvent.click(card('pet_000001'));
    expect(screen.getByTestId('pokedex-pets-panel')).toHaveTextContent('我的精灵');
    expect(screen.queryByTestId('pokedex-owned-pet-list')).toBeNull();
    expect(screen.getByTestId('pokedex-pets-empty')).toHaveTextContent('背包里还没有这条进化链的精灵');
    expect(screen.queryByTestId('pokedex-ecology-owned-pets')).toBeNull();
  });

  test('S1-9 详情页不再展示底部「去配窝 / 看能换什么」跨页跳转按钮', () => {
    setup();
    fireEvent.click(card('pet_000004'));
    expect(screen.queryByTestId('pokedex-go-nest')).toBeNull();
    expect(screen.queryByTestId('pokedex-go-groups')).toBeNull();
    expect(screen.queryByRole('button', { name: '去配窝' })).toBeNull();
    expect(screen.queryByRole('button', { name: '看能换什么' })).toBeNull();
  });

  test('S1-10 懒加载分页：48 起步，哨兵每次触发 +48，直到 685 全部可见且无重复', () => {
    setup();
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '735');
    expect(screen.queryByTestId('pokedex-load-more')).toBeNull();
    expect(screen.queryByRole('button', { name: /加载更多/ })).toBeNull();
    triggerLazyLoad();
    expect(cards()).toHaveLength(96);
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '687');
    let guard = 0;
    while (screen.queryByTestId('pokedex-load-sentinel') && guard < 20) {
      triggerLazyLoad();
      guard += 1;
    }
    expect(guard).toBeLessThan(20);
    expect(screen.queryByTestId('pokedex-load-sentinel')).toBeNull();
    expect(cards()).toHaveLength(783);
    expect(new Set(cardKeys()).size).toBe(783);
    // 全部加载完后不再留下哨兵或“加载更多”按钮
    expect(screen.queryByRole('button', { name: /加载更多/ })).toBeNull();
    // 列表底部署名
    expect(screen.getByTestId('pokedex-attribution')).toHaveTextContent('洛克王国：世界 Wiki');
    expect(screen.getByTestId('pokedex-attribution')).toHaveTextContent('CC BY-SA 4.0');
    // 筛选变化重置到首屏 48
    typeQuery('喵');
    expect(cards()).toHaveLength(16);
    fireEvent.click(screen.getByTestId('pokedex-search-clear'));
    expect(cards()).toHaveLength(48);
  });

  test('S1-11 详情缺数据：无蛋尺寸 / 无背包卡的迪莫 → 空态明确；特性与技能展示上游数据', async () => {
    setup();
    typeQuery('迪莫');
    expect(card('pet_000004')).toBeTruthy();
    fireEvent.click(card('pet_000004'));
    const detail = screen.getByTestId('pokedex-detail');
    expect(detail).toHaveTextContent('迪莫');
    expect(within(detail).getByTestId('pokedex-egg-size')).toHaveTextContent('暂无收录');
    expect(within(detail).getByTestId('pokedex-egg-size-empty')).toHaveTextContent('蛋重区间：暂无收录');
    expect(within(detail).getByTestId('pokedex-breeding-meta').children).toHaveLength(2);
    // 迪莫在 s6 上游数据中已收录蛋图，无蛋重尺寸时仍显示暂无收录
    expect(within(detail).getByTestId('pokedex-egg-size-icon')).toBeTruthy();
    // 无蛋重数据时也不展示成体体型、身高数据
    expect(within(detail).queryByTestId('pokedex-body-size')).toBeNull();
    expect(within(detail).queryByTestId('pokedex-height-size')).toBeNull();
    expect(within(detail).getByTestId('pokedex-egg-size').closest('section')?.textContent ?? '').not.toContain('成体');
    // 精灵页只放当前精灵的数据与背包；特性与技能在技能页展示
    expect(within(detail).queryByTestId('pokedex-detail-trait')).toBeNull();
    expect(within(detail).queryByTestId('pokedex-skills-panel')).toBeNull();
    // 种族值：能力名改为种族值，六项相加值显示在上方（120+80+80+105+105+92=582）
    const statsSection = within(detail).getByTestId('pokedex-detail-stats');
    expect(statsSection).toHaveTextContent('种族值');
    expect(statsSection).not.toHaveTextContent('能力值');
    expect(within(statsSection).getByTestId('pokedex-stats-total')).toHaveTextContent('六项合计');
    expect(within(statsSection).getByTestId('pokedex-stats-total')).toHaveTextContent('582');
    // 默认精灵页签：没有可展示的背包卡时显示空态，不渲染列表
    expect(within(detail).getByTestId('pokedex-pets-panel')).toHaveTextContent('我的精灵');
    expect(within(detail).queryByTestId('pokedex-owned-pet-list')).toBeNull();
    expect(within(detail).getByTestId('pokedex-pets-empty')).toHaveTextContent('背包里还没有这条进化链的精灵');
    expect(within(detail).getByTestId('pokedex-gender-ratio')).not.toHaveTextContent('暂无收录');
    expect(within(detail).getByTestId('pokedex-egg-groups')).not.toHaveTextContent('暂无收录');
    expect(within(detail).queryByTestId('pokedex-go-nest')).toBeNull();
    expect(within(detail).queryByTestId('pokedex-go-groups')).toBeNull();
    // 切到技能页签：真实特性/技能与种族值共存，精灵面板隐藏
    const petsTab = within(detail).getByTestId('pokedex-detail-tab-pets');
    const skillsTab = within(detail).getByTestId('pokedex-detail-tab-skills');
    fireEvent.click(skillsTab);
    expect(skillsTab).toHaveAttribute('aria-selected', 'true');
    expect(petsTab).toHaveAttribute('aria-selected', 'false');
    expect(within(detail).getByTestId('pokedex-detail-tabs')).toHaveAttribute('data-active', 'skills');
    expect(within(detail).queryByTestId('pokedex-pets-panel')).toBeNull();
    const skillsPanel = within(detail).getByTestId('pokedex-skills-panel');
    expect(skillsPanel).toHaveAttribute('role', 'tabpanel');
    expect(skillsPanel).toHaveAttribute('aria-labelledby', 'pokedex-detail-tab-skills');
    expect(skillsPanel).toHaveTextContent('技能');
    const trait = await within(skillsPanel).findByTestId('pokedex-trait-card');
    expect(within(skillsPanel).getByTestId('pokedex-detail-trait')).not.toHaveTextContent('特性');
    expect(within(trait).getByTestId('pokedex-trait-name')).toHaveTextContent('最好的伙伴');
    expect(within(trait).getByTestId('pokedex-trait-desc')).toHaveTextContent(
      '造成克制伤害后，获得攻防速+20%，并回复2能量。',
    );
    expect(within(trait).getByTestId('pokedex-trait-icon')).toHaveAttribute(
      'src',
      skillIcons['Feature_200191.png'],
    );
    expect(within(skillsPanel).getByTestId('pokedex-skills-count')).toHaveTextContent('共 53 个');
    expect(within(skillsPanel).queryByTestId('pokedex-skills-empty')).toBeNull();
    const dimoFirst = within(skillsPanel).getByTestId('pokedex-skill-skill_000248');
    expect(dimoFirst).toHaveTextContent('猛烈撞击');
    expect(dimoFirst).toHaveTextContent('物攻');
    expect(dimoFirst).toHaveTextContent('普通系');
    expect(within(skillsPanel).getByTestId('pokedex-skill-group-all')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(detail).queryByTestId('pokedex-stats-total')).toBeNull();
    expect(within(skillsPanel).getByTestId('pokedex-detail-trait')).toHaveTextContent('最好的伙伴');
    // 旧生态内容不再出现
    for (const legacyId of ['pokedex-ecology-fruits', 'pokedex-ecology-eggs', 'pokedex-ecology-activities', 'pokedex-description']) {
      expect(within(detail).queryByTestId(legacyId)).toBeNull();
    }
    expect(within(detail).queryByTestId('pokedex-gender-ratio')).toBeNull();
    expect(within(detail).queryByTestId('pokedex-egg-groups')).toBeNull();
    expect(within(detail).queryByTestId('pokedex-go-nest')).toBeNull();
  });

  test('S1-26 豆粒鹅：两档蛋重写明具体区间（kg），下方不展示成体数据', () => {
    setup();
    typeQuery('豆粒鹅');
    expect(cards().length).toBeGreaterThan(0);
    fireEvent.click(card('pet_000655'));
    const detail = screen.getByTestId('pokedex-detail');
    expect(detail).toHaveTextContent('豆粒鹅');
    expect(within(detail).getByTestId('pokedex-egg-size-mini')).toHaveTextContent('0.280 ~ 0.288 kg');
    expect(within(detail).getByTestId('pokedex-egg-size-huge')).toHaveTextContent('0.656 ~ 0.664 kg');
    // 0.001kg 为 1 区间、首尾都算：0.280~0.288 含 0.280 与 0.288 两端，共 9 区间
    expect(within(detail).getByTestId('pokedex-egg-size-mini-range')).toHaveTextContent('0.280 ~ 0.288 kg');
    expect(within(detail).getByTestId('pokedex-egg-size-mini-count')).toHaveTextContent('9区间');
    expect(within(detail).getByTestId('pokedex-egg-size-huge-range')).toHaveTextContent('0.656 ~ 0.664 kg');
    expect(within(detail).getByTestId('pokedex-egg-size-huge-count')).toHaveTextContent('9区间');
    const breedingSection = within(detail).getByTestId('pokedex-egg-size').closest('section');
    expect(breedingSection?.textContent ?? '').not.toContain('成体');
    expect(breedingSection?.textContent ?? '').not.toContain('体型边界');
    expect(breedingSection?.textContent ?? '').not.toContain('身高区间');
  });
});

describe('筛选区瓦片（系别带图标去系字 / 蛋组 / 性格复用）', () => {
  test('S1-12 系别默认多选：并集、摘要折叠成数量、取消单项与清除回空态，无「全部」选项', () => {
    setup();
    chooseTypeOption('草系');
    const tile = screen.getByTestId('pokedex-type-filter');
    expect(tile.textContent).toContain('草');
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'true');

    chooseTypeOption('水系');
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-type-option-水系')).toHaveAttribute('aria-pressed', 'true');
    expect(tile.textContent).toContain('草');
    expect(tile.textContent).toContain('水');
    expect(within(tile).getByTestId('pokedex-type-icon-草系')).toBeTruthy();
    expect(within(tile).getByTestId('pokedex-type-icon-水系')).toBeTruthy();
    const panel = screen.getByTestId('pokedex-type-options');
    const pressed = optionButtonsIn(panel, 'pokedex-type-option-')
      .filter((b) => b.getAttribute('aria-pressed') === 'true');
    expect(pressed.map((b) => b.getAttribute('data-testid'))).toEqual([
      'pokedex-type-option-草系',
      'pokedex-type-option-水系',
    ]);
    expect(screen.queryByTestId('pokedex-type-option-all')).toBeNull();
    const waterExpected = filterPokedex(POKEDEX_ENTRIES, {
      ...DEFAULT_POKEDEX_FILTERS,
      types: ['草系', '水系'],
    }, () => 0);
    expect(waterExpected.length).toBeGreaterThan(0);
    expect(shownPlusRemaining()).toBe(waterExpected.length);

    // 选第三项后摘要折叠为数量，避免瓦片被撑宽
    chooseTypeOption('火系');
    expect(tile.textContent).toContain('3 个系别');
    const threeExpected = filterPokedex(POKEDEX_ENTRIES, {
      ...DEFAULT_POKEDEX_FILTERS,
      types: ['草系', '水系', '火系'],
    }, () => 0);
    expect(shownPlusRemaining()).toBe(threeExpected.length);

    // 再点已选项 → 只取消这一项
    chooseTypeOption('火系');
    expect(screen.getByTestId('pokedex-type-option-火系')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-type-option-水系')).toHaveAttribute('aria-pressed', 'true');
    expect(tile.textContent).toContain('草');
    expect(tile.textContent).toContain('水');
    expect(shownPlusRemaining()).toBe(waterExpected.length);

    chooseTypeOption('水系');
    expect(screen.getByTestId('pokedex-type-option-水系')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'true');
    const grassOnly = filterPokedex(POKEDEX_ENTRIES, {
      ...DEFAULT_POKEDEX_FILTERS,
      types: ['草系'],
    }, () => 0);
    expect(shownPlusRemaining()).toBe(grassOnly.length);

    chooseTypeOption('草系');
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'false');
    expect(tile.textContent).toContain('系别');
    expect(tile.textContent).not.toContain('全部');
    expect(within(tile).queryByTestId(/^pokedex-type-icon-/)).toBeNull();
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '735');

    // 浮窗「清除」按钮回空态
    chooseTypeOption('光系');
    expect(tile.textContent).toContain('光');
    fireEvent.click(within(panel).getByRole('button', { name: '清除' }));
    expect(screen.getByTestId('pokedex-type-option-光系')).toHaveAttribute('aria-pressed', 'false');
    expect(tile.textContent).toContain('系别');
    expect(tile.textContent).not.toContain('全部');
    expect(within(tile).queryByTestId(/^pokedex-type-icon-/)).toBeNull();
  });

  test('S1-12b 系别切到双系别：已选首项后仅搭配项可选，不搭项灰置禁用；多选切回时自动清洗', () => {
    setup();
    openTypePanel();
    const dualResult = (types: string[]) =>
      filterPokedex(POKEDEX_ENTRIES, {
        ...DEFAULT_POKEDEX_FILTERS,
        types,
        typeMode: 'dual',
      }, () => 0);
    const typeModeDual = screen.getByTestId('pokedex-type-mode-dual');
    expect(typeModeDual).toHaveTextContent('双系别');
    fireEvent.click(typeModeDual);
    expect(typeModeDual).toHaveAttribute('aria-pressed', 'true');
    for (const type of POKEDEX_TYPES) {
      expect(screen.getByTestId(`pokedex-type-option-${type}`)).not.toBeDisabled();
    }

    // 先选草系：火系可搭，电系不可搭 → 变灰禁用
    chooseTypeOption('草系');
    const fireOption = screen.getByTestId('pokedex-type-option-火系');
    const electricOption = screen.getByTestId('pokedex-type-option-电系');
    expect(fireOption).not.toBeDisabled();
    expect(electricOption).toBeDisabled();
    expect(electricOption.getAttribute('title')).toContain('没有可搭配的下一项');
    expect(electricOption.className).toContain('disabled:opacity-40');
    fireEvent.click(electricOption);
    expect(electricOption).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'true');
    expect(shownPlusRemaining()).toBe(dualResult(['草系']).length);

    // 选火系：草+火命中交集；其余未选项全部禁用
    chooseTypeOption('火系');
    expect(fireOption).toHaveAttribute('aria-pressed', 'true');
    expect(electricOption).toBeDisabled();
    expect(screen.getByTestId('pokedex-type-option-光系')).toBeDisabled();
    expect(screen.getByTestId('pokedex-type-option-草系')).not.toBeDisabled();
    expect(shownPlusRemaining()).toBe(dualResult(['草系', '火系']).length);

    // 取消草系只剩火系：水可搭、电仍不可搭；再选水取火+水交集
    chooseTypeOption('草系');
    expect(screen.getByTestId('pokedex-type-option-水系')).not.toBeDisabled();
    expect(electricOption).toBeDisabled();
    chooseTypeOption('水系');
    expect(shownPlusRemaining()).toBe(dualResult(['火系', '水系']).length);

    // 多选模式下全部可选，草+电可同时选中；切回双选自动把不搭的电系清洗掉
    fireEvent.click(screen.getByTestId('pokedex-type-mode-multi'));
    expect(screen.getByTestId('pokedex-type-option-电系')).not.toBeDisabled();
    expect(screen.getByTestId('pokedex-type-option-光系')).not.toBeDisabled();
    clearTypePanel();
    chooseTypeOption('草系');
    chooseTypeOption('电系');
    expect(screen.getByTestId('pokedex-type-option-电系')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('pokedex-type-mode-dual'));
    expect(typeModeDual).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-type-option-电系')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pokedex-type-option-电系')).toBeDisabled();
    expect(shownPlusRemaining()).toBe(dualResult(['草系']).length);
  });
  test('S1-13 蛋组默认多选：并集、取消单项与清除回空态，无「全部」选项', () => {
    setup();
    const groups = POKEDEX_EGG_GROUPS;
    expect(groups.length).toBeGreaterThanOrEqual(2);
    const first = groups[0];
    const second = groups[1];
    const expectedFor = (eggGroups: number[]) =>
      filterPokedex(POKEDEX_ENTRIES, {
        ...DEFAULT_POKEDEX_FILTERS,
        eggGroups,
        stage: null,
      }, () => 0);

    chooseEggOption(String(first.id));
    expect(screen.getByTestId(`pokedex-egg-option-${first.id}`)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain(first.name);

    chooseEggOption(String(second.id));
    expect(screen.getByTestId(`pokedex-egg-option-${first.id}`)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId(`pokedex-egg-option-${second.id}`)).toHaveAttribute('aria-pressed', 'true');
    const tile = screen.getByTestId('pokedex-egg-filter');
    expect(tile.textContent).toContain(first.name);
    expect(tile.textContent).toContain(second.name);
    const panel = screen.getByTestId('pokedex-egg-options');
    const pressed = optionButtonsIn(panel, 'pokedex-egg-option-')
      .filter((b) => b.getAttribute('aria-pressed') === 'true');
    expect(pressed.map((b) => b.getAttribute('data-testid'))).toEqual([
      `pokedex-egg-option-${first.id}`,
      `pokedex-egg-option-${second.id}`,
    ]);
    expect(screen.queryByTestId('pokedex-egg-option-all')).toBeNull();
    const expected = expectedFor([first.id, second.id]);
    expect(expected.length).toBeGreaterThan(0);
    expect(shownPlusRemaining()).toBe(expected.length);

    // 再点已选项 → 取消
    chooseEggOption(String(second.id));
    expect(screen.getByTestId(`pokedex-egg-option-${second.id}`)).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId(`pokedex-egg-option-${first.id}`)).toHaveAttribute('aria-pressed', 'true');
    expect(tile.textContent).toContain(first.name);
    chooseEggOption(String(first.id));
    expect(screen.getByTestId(`pokedex-egg-option-${first.id}`)).toHaveAttribute('aria-pressed', 'false');
    expect(tile.textContent).toContain('蛋组');
    expect(tile.textContent).not.toContain('全部');
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '735');

    // 浮窗「清除」按钮
    chooseEggOption(String(first.id));
    expect(tile.textContent).toContain(first.name);
    fireEvent.click(within(panel).getByRole('button', { name: '清除' }));
    expect(screen.getByTestId(`pokedex-egg-option-${first.id}`)).toHaveAttribute('aria-pressed', 'false');
    expect(tile.textContent).toContain('蛋组');
    expect(tile.textContent).not.toContain('全部');
  });
  test('S1-13b 蛋组切到双蛋组：未发现隐藏，首项后仅共存搭档可选，其余灰置禁用；多选恢复显示', () => {
    setup();
    const eggName = (id: number) => POKEDEX_EGG_GROUPS.find((g) => g.id === id)!.name;
    const eggDualResult = (eggGroups: number[]) =>
      filterPokedex(POKEDEX_ENTRIES, {
        ...DEFAULT_POKEDEX_FILTERS,
        eggGroups,
        eggGroupMode: 'dual',
      }, () => 0);
    // 巨灵组(2) 可搭 两栖组(3) / 动物组(6)，不搭 软体组(10)；未发现(1) 在双蛋组隐藏
    expect(eggName(2)).toContain('巨灵');
    expect(eggName(3)).toContain('两栖');
    expect(eggName(6)).toContain('动物');
    expect(eggName(10)).toContain('软体');

    chooseEggOption('2');
    chooseEggOption('6');
    // 多选模式下未发现蛋组仍然可见、可选
    expect(screen.getByTestId('pokedex-egg-option-1')).toBeTruthy();
    expect(screen.getByTestId('pokedex-egg-option-1')).not.toBeDisabled();
    const eggModeDual = screen.getByTestId('pokedex-egg-mode-dual');
    expect(eggModeDual).toHaveTextContent('双蛋组');
    fireEvent.click(eggModeDual);
    expect(eggModeDual).toHaveAttribute('aria-pressed', 'true');

    // 双蛋组隐藏未发现
    expect(screen.queryByTestId('pokedex-egg-option-1')).toBeNull();
    // 已选满两项：其余未选全部禁用
    const amphibianOption = screen.getByTestId('pokedex-egg-option-3');
    const softOption = screen.getByTestId('pokedex-egg-option-10');
    expect(amphibianOption).toBeDisabled();
    expect(softOption).toBeDisabled();
    fireEvent.click(amphibianOption);
    expect(amphibianOption).toHaveAttribute('aria-pressed', 'false');
    expect(shownPlusRemaining()).toBe(eggDualResult([2, 6]).length);

    // 取消动物组只剩巨灵组：两栖可搭，软体不可搭保持禁用
    fireEvent.click(screen.getByTestId('pokedex-egg-option-6'));
    expect(screen.getByTestId('pokedex-egg-option-6')).toHaveAttribute('aria-pressed', 'false');
    expect(softOption).toBeDisabled();
    expect(softOption.getAttribute('title')).toContain('没有可搭配的下一项');
    expect(softOption.className).toContain('disabled:opacity-40');
    expect(amphibianOption).not.toBeDisabled();
    fireEvent.click(softOption);
    expect(softOption).toHaveAttribute('aria-pressed', 'false');

    // 选两栖 → 巨灵+两栖；其余未选再禁用
    fireEvent.click(amphibianOption);
    expect(amphibianOption).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-egg-option-6')).toBeDisabled();
    expect(shownPlusRemaining()).toBe(eggDualResult([2, 3]).length);

    // 切回多选：未发现重新出现，动物/软体均可选，按并集算
    fireEvent.click(screen.getByTestId('pokedex-egg-mode-multi'));
    expect(screen.getByTestId('pokedex-egg-option-1')).toBeTruthy();
    expect(screen.getByTestId('pokedex-egg-option-10')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('pokedex-egg-option-10'));
    expect(screen.getByTestId('pokedex-egg-option-10')).toHaveAttribute('aria-pressed', 'true');
    const multiExpected = filterPokedex(POKEDEX_ENTRIES, {
      ...DEFAULT_POKEDEX_FILTERS,
      eggGroups: [2, 3, 10],
      eggGroupMode: 'multi',
    }, () => 0);
    expect(shownPlusRemaining()).toBe(multiExpected.length);
  });
  test('S1-14 双系别预测：草系选中后电系变灰禁用、火系可选；双选交集、切回多选并清洗不搭项', () => {
    setup();
    openTypePanel();
    const dualResult = (types: string[]) =>
      filterPokedex(POKEDEX_ENTRIES, {
        ...DEFAULT_POKEDEX_FILTERS,
        types,
        typeMode: 'dual',
      }, () => 0);
    const dual = screen.getByTestId('pokedex-type-mode-dual');
    fireEvent.click(dual);
    expect(dual).toHaveAttribute('aria-pressed', 'true');
    for (const type of POKEDEX_TYPES) {
      expect(screen.getByTestId(`pokedex-type-option-${type}`)).not.toBeDisabled();
    }

    chooseTypeOption('草系');
    const fire = screen.getByTestId('pokedex-type-option-火系');
    const electric = screen.getByTestId('pokedex-type-option-电系');
    expect(fire).not.toBeDisabled();
    expect(electric).toBeDisabled();
    expect(electric.getAttribute('title')).toContain('没有可搭配的下一项');
    fireEvent.click(electric);
    expect(electric).toHaveAttribute('aria-pressed', 'false');
    expect(shownPlusRemaining()).toBe(dualResult(['草系']).length);

    chooseTypeOption('火系');
    expect(fire).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-type-option-光系')).toBeDisabled();
    expect(shownPlusRemaining()).toBe(dualResult(['草系', '火系']).length);

    // 取消草系只剩火系：电系仍不搭（灰置禁用），可补选水系
    chooseTypeOption('草系');
    expect(electric).toBeDisabled();
    expect(screen.getByTestId('pokedex-type-option-水系')).not.toBeDisabled();
    chooseTypeOption('水系');
    expect(shownPlusRemaining()).toBe(dualResult(['火系', '水系']).length);

    // 切回多选：全部可选；草+电同时选中后切回双选，自动清洗掉不搭的电系
    fireEvent.click(screen.getByTestId('pokedex-type-mode-multi'));
    expect(electric).not.toBeDisabled();
    clearTypePanel();
    chooseTypeOption('草系');
    chooseTypeOption('电系');
    expect(electric).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(dual);
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'true');
    expect(electric).toHaveAttribute('aria-pressed', 'false');
    expect(electric).toBeDisabled();
    expect(shownPlusRemaining()).toBe(dualResult(['草系']).length);
  });
  test('S1-15 拥有 + 系别 + 蛋组 + 阶数 AND：命中数与领域层一致', () => {
    hoisted.owned = [pet({ form: '本来的样子' })];
    setup();
    const entry = POKEDEX_ENTRIES.find((e) => e.key === 'pet_000001');
    expect(entry).toBeTruthy();
    const eggGroupId = entry!.eggGroups[0];
    const groupName = POKEDEX_EGG_GROUPS.find((g) => g.id === eggGroupId)!.name;

    fireEvent.click(screen.getByTestId('pokedex-owned-owned'));
    chooseTypeOption('草系');
    chooseEggOption(String(eggGroupId));
    fireEvent.click(screen.getByTestId('pokedex-stage-1'));

    // 瓦片摘要显示每个维度当前选择
    expect(screen.getByTestId('pokedex-type-filter').textContent).toContain('草');
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain(groupName);
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('推荐性格');
    expect(screen.queryByTestId('pokedex-advanced-toggle')).toBeNull();
    expect(screen.getByTestId('pokedex-stage-filter')).toBeVisible();
    expect(screen.getByTestId('pokedex-stage-1')).toHaveAttribute('aria-pressed', 'true');

    const expected = filterPokedex(POKEDEX_ENTRIES, {
      ...DEFAULT_POKEDEX_FILTERS,
      types: ['草系'],
      eggGroups: [eggGroupId],
      owned: 'owned',
      stage: 1,
    }, (key) => (key === 'pet_000001' ? 1 : 0));
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.map((e) => e.key)).toContain('pet_000001');
    expect(shownPlusRemaining()).toBe(expected.length);
    expect(cards()).toHaveLength(expected.length);
    for (const item of cards()) {
      expect(item.textContent).toContain('草系');
      expect(item.textContent).toContain(groupName);
      expect(item.textContent).toContain('1阶');
      expect(item.textContent).toContain('已拥有');
    }
  });
  test('S1-16 清除全部筛选：两枚瓦片回空态摘要与选项取消，异色/阶数复原，恢复全量 685', () => {
    setup();
    chooseTypeOption('草系');
    chooseEggOption('2');
    fireEvent.click(screen.getByTestId('pokedex-shiny-filter'));
    fireEvent.click(screen.getByTestId('pokedex-stage-1'));
    // 无拥有数据时选「已拥有」→ 空态，出现清除筛选按钮
    fireEvent.click(screen.getByTestId('pokedex-owned-owned'));
    expect(screen.getByTestId('pokedex-empty')).toBeTruthy();
    fireEvent.click(screen.getByTestId('pokedex-clear-filters'));

    expect(screen.queryByTestId('pokedex-empty')).toBeNull();
    const typeTile = screen.getByTestId('pokedex-type-filter');
    expect(typeTile.textContent).toContain('系别');
    expect(typeTile.textContent).not.toContain('全部');
    expect(within(typeTile).queryByTestId(/^pokedex-type-icon-/)).toBeNull();
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain('蛋组');
    expect(screen.getByTestId('pokedex-egg-filter').textContent).not.toContain('全部');
    expect(screen.getByTestId('pokedex-shiny-filter')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('推荐性格');
    expect(screen.getByTestId('pokedex-owned-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('pokedex-advanced-toggle')).toBeNull();
    expect(screen.getByTestId('pokedex-stage-filter')).toBeVisible();
    expect(screen.getByTestId('pokedex-stage-all')).toHaveAttribute('aria-pressed', 'true');

    expect(openTypePanel()).toBeTruthy();
    expect(screen.queryByTestId('pokedex-type-option-all')).toBeNull();
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'false');
    expect(openEggPanel()).toBeTruthy();
    expect(screen.queryByTestId('pokedex-egg-option-all')).toBeNull();
    expect(screen.getByTestId('pokedex-egg-option-2')).toHaveAttribute('aria-pressed', 'false');
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '735');
  });
  test('S1-17 详情返回后：两枚瓦片摘要与浮窗选项选中态保持', () => {
    setup();
    const entry = POKEDEX_ENTRIES.find((e) => e.key === 'pet_000001')!;
    const eggGroupId = entry.eggGroups[0];
    const groupName = POKEDEX_EGG_GROUPS.find((g) => g.id === eggGroupId)!.name;
    typeQuery('喵');
    chooseTypeOption('草系');
    chooseEggOption(String(eggGroupId));
    const expected = filterPokedex(POKEDEX_ENTRIES, {
      ...DEFAULT_POKEDEX_FILTERS,
      query: '喵',
      types: ['草系'],
      eggGroups: [eggGroupId],
    }, () => 0);
    expect(expected.map((e) => e.key)).toContain('pet_000001');
    expect(cards().map((el) => el.getAttribute('data-testid'))).toEqual(
      expected.map((e) => `pokedex-card-${e.key}`),
    );

    fireEvent.click(card('pet_000001'));
    expect(screen.getByTestId('pokedex-detail')).toBeTruthy();
    fireEvent.click(screen.getByTestId('pokedex-detail-back'));

    const typeTile = screen.getByTestId('pokedex-type-filter');
    expect(typeTile.textContent).toContain('草');
    expect(typeTile.textContent).not.toContain('系');
    expect(within(typeTile).getByTestId('pokedex-type-icon-草系')).toBeTruthy();
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain(groupName);
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('推荐性格');
    // 返回后浮窗默认收起，重新打开时选中态仍保留
    expect(screen.queryByTestId('pokedex-type-options')).toBeNull();
    expect(screen.queryByTestId('pokedex-egg-options')).toBeNull();
    expect(openTypePanel()).toBeTruthy();
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'true');
    expect(openEggPanel()).toBeTruthy();
    expect(screen.getByTestId(`pokedex-egg-option-${eggGroupId}`)).toHaveAttribute('aria-pressed', 'true');
    expect(cards().map((el) => el.getAttribute('data-testid'))).toEqual(
      expected.map((e) => `pokedex-card-${e.key}`),
    );
  });
  test('S1-18 浮窗点外关闭：系别 / 蛋组', async () => {
    setup();
    fireEvent.click(screen.getByTestId('pokedex-type-filter'));
    expect(screen.getByTestId('pokedex-type-options')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('pokedex-type-options')).toBeNull();
    expect(screen.getByTestId('pokedex-type-filter')).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(screen.getByTestId('pokedex-egg-filter'));
    expect(screen.getByTestId('pokedex-egg-options')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('pokedex-egg-options')).toBeNull();
    expect(screen.getByTestId('pokedex-egg-filter')).toHaveAttribute('aria-expanded', 'false');
  });
  test('S3-1 四阶统一显示「首领」：阶数按钮、卡片读屏文本与详情徽标不再出现「4阶」', () => {
    setup();
    const stage4 = screen.getByTestId('pokedex-stage-4');
    expect(stage4).toHaveTextContent('首领');
    fireEvent.click(stage4);
    const leaders = cards();
    expect(leaders.length).toBeGreaterThan(0);
    for (const item of leaders) {
      expect(item.textContent).toContain('首领');
      expect(item.textContent).not.toContain('4阶');
    }
    fireEvent.click(leaders[0]);
    const detail = screen.getByTestId('pokedex-detail');
    expect(detail).toHaveTextContent('首领');
    expect(detail.textContent).not.toContain('4阶');
  });

  test('S3-2 排序下拉含编号+六维七项；编号倒序、六维倒序/正序的首屏顺序与领域层一致，方向滑块为 switch', () => {
    setup();
    const select = screen.getByTestId('pokedex-sort-select') as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      '编号',
      '生命',
      '物攻',
      '物防',
      '魔攻',
      '魔防',
      '速度',
    ]);
    expect(Array.from(select.options).map((option) => option.value)).toEqual(
      POKEDEX_SORT_OPTIONS.map((option) => option.value),
    );
    expect(select).toHaveValue('number');
    const direction = screen.getByTestId('pokedex-sort-direction');
    expect(direction).toHaveAttribute('role', 'switch');
    expect(direction).toHaveAttribute('aria-checked', 'false');
    expect(direction).toHaveTextContent('升序');

    // 默认编号正序
    expect(cardKeys()).toEqual(POKEDEX_ENTRIES.slice(0, 48).map((entry) => entry.key));

    // 编号倒序
    fireEvent.click(direction);
    expect(direction).toHaveAttribute('aria-checked', 'true');
    expect(direction).toHaveTextContent('降序');
    expect(cardKeys()).toEqual(
      sortPokedex(POKEDEX_ENTRIES, 'number', 'desc').slice(0, 48).map((entry) => entry.key),
    );
    expect(cards()).toHaveLength(48);

    // 切到生命：保持倒序（滑块不重置）
    fireEvent.change(select, { target: { value: 'hp' } });
    expect(select).toHaveValue('hp');
    expect(direction).toHaveAttribute('aria-checked', 'true');
    expect(cardKeys()).toEqual(
      sortPokedex(POKEDEX_ENTRIES, 'hp', 'desc').slice(0, 48).map((entry) => entry.key),
    );

    // 切回正序 → 速度正序
    fireEvent.click(direction);
    expect(direction).toHaveAttribute('aria-checked', 'false');
    expect(cardKeys()).toEqual(
      sortPokedex(POKEDEX_ENTRIES, 'hp', 'asc').slice(0, 48).map((entry) => entry.key),
    );
    fireEvent.change(select, { target: { value: 'spe' } });
    expect(cardKeys()).toEqual(
      sortPokedex(POKEDEX_ENTRIES, 'spe', 'asc').slice(0, 48).map((entry) => entry.key),
    );
  });

  test('S3-3 筛选 + 排序：系别过滤后按速度倒序；切排序字段回第一页；详情返回保持排序状态', () => {
    setup();
    chooseTypeOption('草系');
    const select = screen.getByTestId('pokedex-sort-select');
    const direction = screen.getByTestId('pokedex-sort-direction');
    fireEvent.change(select, { target: { value: 'spe' } });
    fireEvent.click(direction);
    expect(select).toHaveValue('spe');
    expect(direction).toHaveAttribute('aria-checked', 'true');

    const grass = filterPokedex(
      POKEDEX_ENTRIES,
      {
        ...DEFAULT_POKEDEX_FILTERS,
        types: ['草系'],
      },
      () => 0,
    );
    const expected = sortPokedex(grass, 'spe', 'desc');
    expect(grass).toHaveLength(112);
    expect(cardKeys()).toEqual(expected.slice(0, 48).map((entry) => entry.key));
    for (const item of cards()) expect(item.textContent).toContain('草系');

    // 懒加载到 96 再到 112 → 全部出现；切换排序字段后回第一页 48
    triggerLazyLoad();
    expect(cards()).toHaveLength(96);
    triggerLazyLoad();
    expect(cards()).toHaveLength(112);
    expect(cardKeys()).toEqual(expected.map((entry) => entry.key));
    fireEvent.change(select, { target: { value: 'def' } });
    expect(cards()).toHaveLength(48);
    const defenseExpected = sortPokedex(grass, 'def', 'desc');
    expect(cardKeys()).toEqual(defenseExpected.slice(0, 48).map((entry) => entry.key));

    // 进详情再返回：排序字段与方向保持
    fireEvent.click(card(defenseExpected[0].key));
    expect(screen.getByTestId('pokedex-detail')).toBeTruthy();
    fireEvent.click(screen.getByTestId('pokedex-detail-back'));
    expect(screen.getByTestId('pokedex-sort-select')).toHaveValue('def');
    expect(screen.getByTestId('pokedex-sort-direction')).toHaveAttribute('aria-checked', 'true');
    expect(cardKeys()).toEqual(defenseExpected.slice(0, 48).map((entry) => entry.key));
  });

  test('S3-4 筛选浮窗铺满 .pokedex-filters：系别 / 蛋组均对齐筛选栏左右与宽度', () => {
    const rect = (left: number, top: number, width: number, height: number) =>
      ({
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains('pokedex-filters')) return rect(12, 100, 360, 120);
      const testId = this.getAttribute('data-testid');
      if (testId === 'pokedex-type-filter' || this.querySelector('[data-testid="pokedex-type-filter"]')) {
        return rect(20, 104, 85, 32);
      }
      if (testId === 'pokedex-egg-filter' || this.querySelector('[data-testid="pokedex-egg-filter"]')) {
        return rect(110, 104, 85, 32);
      }
      return rect(0, 0, 0, 0);
    });
    try {
      setup();
      const typePanel = openTypePanel();
      expect(typePanel.style.left).toBe('12px');
      expect(typePanel.style.width).toBe('360px');
      expect(typePanel.style.top).toBe('140px');

      const eggPanel = openEggPanel();
      expect(eggPanel.style.left).toBe('12px');
      expect(eggPanel.style.width).toBe('360px');
      expect(eggPanel.style.top).toBe('140px');

    } finally {
      spy.mockRestore();
    }
  });
});

describe('形态折叠（同编号只留当前筛选结果的第一项）', () => {
  /** 测试侧独立按口径计算期望：按 POKEDEX_ENTRIES 原始顺序，同编号只留第一条。 */
  const dedupeByNumber = (entries: typeof POKEDEX_ENTRIES) => {
    const seen = new Set<string>();
    return entries.filter((entry) => {
      if (seen.has(entry.number)) return false;
      seen.add(entry.number);
      return true;
    });
  };
  const defaultFiltered = (patch: Partial<PokedexFilters> = {}) =>
    filterPokedex(
      POKEDEX_ENTRIES,
      {
        ...DEFAULT_POKEDEX_FILTERS,
        owned: 'all',
        stage: null,
        shinyOnly: false,
        ...patch,
      },
      () => 0,
    );

  test('S1-19 默认展开：按钮 aria-pressed=false「折叠其他形态（220）」，全量 48+637，异形态可见', () => {
    setup();
    const toggle = screen.getByTestId('pokedex-forms-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(toggle).toHaveTextContent('折叠其他形态');
    expect(toggle).toHaveTextContent('（220）');
    expect(shownPlusRemaining()).toBe(783);
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '735');
    const keys = cardKeys();
    expect(keys).toContain('pet_000004');
    expect(card('pet_000004')).toHaveTextContent('迪莫');
    expect(card('pet_000558')).toHaveTextContent('圣光迪莫');
    for (const hiddenKey of ['pet_000559', 'pet_000560', 'pet_000561', 'pet_000717', 'pet_000536', 'pet_000033']) {
      expect(keys).toContain(hiddenKey);
    }
    // 188 = 685 − 按编号去重后的 canonical 497
    const canonical = dedupeByNumber(POKEDEX_ENTRIES);
    expect(canonical).toHaveLength(563);
    expect(POKEDEX_ENTRIES.length - canonical.length).toBe(220);
  });

  test('S1-20 点击折叠：aria-pressed=true「展开其他形态（220）」，首屏 48/剩余 449/总数 497，同编号只留第一项', () => {
    setup();
    const toggle = screen.getByTestId('pokedex-forms-toggle');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveTextContent('展开其他形态');
    expect(toggle).toHaveTextContent('（220）');
    const canonical = dedupeByNumber(POKEDEX_ENTRIES);
    const canonicalKeys = canonical.map((entry) => entry.key);
    expect(canonical).toHaveLength(563);
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '515');
    expect(shownPlusRemaining()).toBe(563);
    expect(cardKeys()).toEqual(canonicalKeys.slice(0, 48));

    // 001：迪莫保留，圣光 / 圣草 / 圣火 / 圣水迪莫折叠
    expect(card('pet_000004')).toHaveTextContent('迪莫');
    for (const key of ['pet_000558', 'pet_000559', 'pet_000560', 'pet_000561']) {
      expect(screen.queryByTestId(`pokedex-card-${key}`)).toBeNull();
    }
    // 004：魔力猫保留；陪伴阿布 / 叶冕 / 武斗酷猫折叠
    expect(card('pet_000007')).toHaveTextContent('魔力猫');
    for (const key of ['pet_000717', 'pet_000536', 'pet_000593']) {
      expect(screen.queryByTestId(`pokedex-card-${key}`)).toBeNull();
    }
    // 011：保留原始顺序第一条「蓬松的样子」，其余 11 个同编号形态（含鸭吉吉国王）折叠
    expect(card('pet_000011')).toHaveTextContent('蓬松的样子');
    for (const key of ['pet_000033', 'pet_000353', 'pet_000539', 'pet_000585']) {
      expect(screen.queryByTestId(`pokedex-card-${key}`)).toBeNull();
    }

    // 加载更多基于折叠后的列表：96 张、剩余 401
    triggerLazyLoad();
    expect(cardKeys()).toEqual(canonicalKeys.slice(0, 96));
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '467');
    // 进度口径不变
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 783');
  });

  test('S1-21 再点展开：恢复 48+637 与异形态；切换折叠重置于首屏 48；筛选项变化也重置于 48', () => {
    setup();
    const toggle = screen.getByTestId('pokedex-forms-toggle');
    fireEvent.click(toggle);
    triggerLazyLoad();
    expect(cards()).toHaveLength(96);

    // 96 张后再展开 → visibleCount 重置，首屏 48
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(toggle).toHaveTextContent('折叠其他形态');
    expect(toggle).toHaveTextContent('（220）');
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '735');
    expect(shownPlusRemaining()).toBe(783);
    expect(card('pet_000558')).toHaveTextContent('圣光迪莫');
    expect(card('pet_000033')).toHaveTextContent('紧实的样子');
    expect(card('pet_000717')).toHaveTextContent('陪伴阿布的样子');

    // 折叠 → 加载更多 96 → 修改筛选项 → 重置首屏 48
    fireEvent.click(toggle);
    triggerLazyLoad();
    expect(cards()).toHaveLength(96);
    chooseTypeOption('草系');
    expect(cards()).toHaveLength(48);
    const grassDeduped = dedupeByNumber(defaultFiltered({ types: ['草系'] }));
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute(
      'data-remaining',
      String(grassDeduped.length - 48),
    );
  });

  test('S1-22 折叠 + 草系：先领域过滤再按编号去重；圣草迪莫保留，数量与独立计算一致', () => {
    setup();
    fireEvent.click(screen.getByTestId('pokedex-forms-toggle'));
    chooseTypeOption('草系');
    const toggle = screen.getByTestId('pokedex-forms-toggle');
    const grass = defaultFiltered({ types: ['草系'] });
    const deduped = dedupeByNumber(grass);
    expect(grass).toHaveLength(112);
    const hidden = grass.length - deduped.length;
    expect(toggle).toHaveTextContent('展开其他形态');
    expect(toggle).toHaveTextContent(`（${hidden}）`);
    expect(shownPlusRemaining()).toBe(deduped.length);
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute(
      'data-remaining',
      String(deduped.length - 48),
    );
    expect(cardKeys()).toEqual(deduped.slice(0, 48).map((entry) => entry.key));
    // 草系筛选后 001 只剩圣草迪莫 → 它是该编号第一条，折叠后必须保留；普通迪莫不是草系不出现
    expect(card('pet_000559')).toHaveTextContent('圣草迪莫');
    expect(screen.queryByTestId('pokedex-card-pet_000004')).toBeNull();
    expect(screen.queryByTestId('pokedex-card-pet_000558')).toBeNull();
    for (const item of cards()) expect(item.textContent).toContain('草系');

    // 加载更多后覆盖全部去重条目，与独立计算逐项一致
    triggerLazyLoad();
    expect(cardKeys()).toEqual(deduped.map((entry) => entry.key));
    expect(screen.queryByTestId('pokedex-load-sentinel')).toBeNull();
  });

  test('S1-23 折叠状态下搜索：搜「迪莫」或「圣光迪莫」按同家族命中 5 条、折叠后留第一条并可恢复 497', () => {
    setup();
    const toggle = screen.getByTestId('pokedex-forms-toggle');
    fireEvent.click(toggle);
    typeQuery('圣光迪莫');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveTextContent('展开其他形态');
    expect(toggle).toHaveTextContent('（4）');
    expect(cards()).toHaveLength(1);
    expect(card('pet_000004')).toHaveTextContent('迪莫');
    expect(screen.queryByTestId('pokedex-load-sentinel')).toBeNull();

    // 搜「迪莫」：领域命中 5 条（迪莫 + 4 首领形态）→ 折叠后只剩原始顺序第一条 迪莫
    typeQuery('迪莫');
    expect(defaultFiltered({ query: '迪莫' })).toHaveLength(5);
    expect(cards()).toHaveLength(1);
    expect(card('pet_000004')).toHaveTextContent('迪莫');
    expect(toggle).toHaveTextContent('展开其他形态');
    expect(toggle).toHaveTextContent('（4）');

    // 清空搜索词 → 折叠仍保持，回到 497
    typeQuery('');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(shownPlusRemaining()).toBe(563);
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '515');
  });

  test('S1-24 拥有状态 + 折叠：筛选与折叠叠加，折叠状态保持', () => {
    hoisted.owned = [pet({ form: '本来的样子' })];
    setup();
    const toggle = screen.getByTestId('pokedex-forms-toggle');
    fireEvent.click(toggle);
    fireEvent.click(screen.getByTestId('pokedex-owned-owned'));
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveTextContent('展开其他形态');
    expect(cardKeys()).toEqual(['pet_000001']);
    expect(card('pet_000001')).toHaveTextContent('已拥有 ×1');
    expect(screen.queryByTestId('pokedex-load-sentinel')).toBeNull();

    // 切到未拥有：002 组仍有 pet_000715，仍占一个展示位 → 折叠后仍 497 条（首屏 48 + 剩余 449）
    fireEvent.click(screen.getByTestId('pokedex-owned-unowned'));
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(shownPlusRemaining()).toBe(563);
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '515');
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).not.toContain('已拥有');

    // 切回全部：折叠状态仍保持
    fireEvent.click(screen.getByTestId('pokedex-owned-all'));
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(shownPlusRemaining()).toBe(563);
  });

  test('S1-25 进入详情再返回：折叠状态、数量、首屏保持；折叠中打开迪莫详情正常', () => {
    setup();
    const toggle = screen.getByTestId('pokedex-forms-toggle');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(card('pet_000004'));
    expect(screen.getByTestId('pokedex-detail')).toHaveTextContent('迪莫');
    expect(screen.queryByTestId('pokedex-forms-toggle')).toBeNull();
    fireEvent.click(screen.getByTestId('pokedex-detail-back'));
    const backToggle = screen.getByTestId('pokedex-forms-toggle');
    expect(backToggle).toHaveAttribute('aria-pressed', 'true');
    expect(backToggle).toHaveTextContent('展开其他形态');
    expect(backToggle).toHaveTextContent('（220）');
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '515');
    expect(shownPlusRemaining()).toBe(563);
    expect(card('pet_000004')).toBeTruthy();
    expect(screen.queryByTestId('pokedex-card-pet_000558')).toBeNull();
  });
});

describe('反向断言', () => {
  test('反向-1 被账号筛选排除的拥有精灵不计入进度 / 卡片状态', () => {
    hoisted.owned = [
      pet({ form: '本来的样子', account: '账号乙' }),
      pet({ gameId: 3025, name: '喵呜', form: '本来的样子', account: '账号甲' }),
    ];
    hoisted.excluded = new Set(['账号乙']);
    setup();
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 1 / 783');
    expect(card('pet_000001')).toHaveTextContent('未拥有');
    expect(card('pet_000022')).toHaveTextContent('已拥有 ×1');
  });

  test('反向-1b 账号全部被排除后进度回到 0，所有卡未拥有', () => {
    hoisted.owned = [pet({ form: '本来的样子', account: '账号乙' })];
    hoisted.excluded = new Set(['账号乙']);
    setup();
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 783');
    expect(card('pet_000001')).toHaveTextContent('未拥有');
  });

  test('反向-2 多重条件无结果 → 清除筛选 一次清空搜索词、两枚瓦片、异色与阶数筛选并恢复 685', () => {
    setup();
    typeQuery('zzz不存在');
    chooseTypeOption('草系');
    chooseEggOption('2');
    fireEvent.click(screen.getByTestId('pokedex-shiny-filter'));
    fireEvent.click(screen.getByTestId('pokedex-stage-1'));
    expect(cards()).toHaveLength(0);
    expect(screen.getByTestId('pokedex-empty')).toBeTruthy();
    expect(screen.getByTestId('pokedex-stage-1')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('pokedex-clear-filters'));
    expect(screen.queryByTestId('pokedex-empty')).toBeNull();
    expect(search()).toHaveValue('');
    expect(screen.queryByTestId('pokedex-search-clear')).toBeNull();
    const typeTile = screen.getByTestId('pokedex-type-filter');
    expect(typeTile.textContent).toContain('系别');
    expect(typeTile.textContent).not.toContain('全部');
    expect(typeTile.textContent).not.toContain('草');
    expect(within(typeTile).queryByTestId(/^pokedex-type-icon-/)).toBeNull();
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain('蛋组');
    expect(screen.getByTestId('pokedex-egg-filter').textContent).not.toContain('全部');
    expect(screen.getByTestId('pokedex-shiny-filter')).toHaveAttribute('aria-pressed', 'false');
    expect(openTypePanel()).toBeTruthy();
    expect(screen.queryByTestId('pokedex-type-option-all')).toBeNull();
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'false');
    expect(openEggPanel()).toBeTruthy();
    expect(screen.queryByTestId('pokedex-egg-option-all')).toBeNull();
    expect(screen.getByTestId('pokedex-egg-option-2')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('pokedex-egg-options')).toBeTruthy();
    expect(screen.getByTestId('pokedex-owned-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('pokedex-advanced-toggle')).toBeNull();
    expect(screen.getByTestId('pokedex-stage-filter')).toBeVisible();
    expect(screen.getByTestId('pokedex-stage-1')).toHaveAttribute('aria-pressed', 'false');
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '735');
    expect(card('pet_000004')).toHaveTextContent('未拥有');
  });

  test('反向-3 已拥有但库里没有 → 空态与 0 条，进度不变；清除筛选恢复列表', () => {
    setup();
    fireEvent.click(screen.getByTestId('pokedex-owned-owned'));
    expect(cards()).toHaveLength(0);
    expect(screen.getByTestId('pokedex-empty')).toHaveTextContent('没有符合条件的精灵');
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 783');
    fireEvent.click(screen.getByTestId('pokedex-clear-filters'));
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-owned-all')).toHaveAttribute('aria-pressed', 'true');
  });

  test('反向-4 打开详情再返回：搜索词、系别筛选、阶数筛选、分页位置全部保留', () => {
    setup();
    triggerLazyLoad();
    expect(cards()).toHaveLength(96);

    typeQuery('喵');
    chooseTypeOption('草系');
    fireEvent.click(screen.getByTestId('pokedex-stage-1'));
    const expected = filterPokedex(POKEDEX_ENTRIES, {
      ...DEFAULT_POKEDEX_FILTERS,
      query: '喵',
      types: ['草系'],
      stage: 1,
    }, () => 0);
    expect(cards().length).toBe(expected.length);
    expect(expected.length).toBeGreaterThan(0);
    expect(cards().every((el) => el.textContent?.includes('草系'))).toBe(true);

    fireEvent.click(card('pet_000001'));
    expect(screen.getByTestId('pokedex-detail')).toHaveTextContent('喵喵');
    fireEvent.click(screen.getByTestId('pokedex-detail-back'));

    expect(screen.getByTestId('pokedex-list')).toBeTruthy();
    expect(search()).toHaveValue('喵');
    const typeTile = screen.getByTestId('pokedex-type-filter');
    expect(typeTile.textContent).toContain('草');
    expect(typeTile.textContent).not.toContain('系');
    expect(within(typeTile).getByTestId('pokedex-type-icon-草系')).toBeTruthy();
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain('蛋组');
    expect(screen.getByTestId('pokedex-egg-filter').textContent).not.toContain('全部');
    expect(screen.queryByTestId('pokedex-advanced-toggle')).toBeNull();
    expect(screen.getByTestId('pokedex-stage-filter')).toBeVisible();
    expect(screen.getByTestId('pokedex-stage-1')).toHaveAttribute('aria-pressed', 'true');
    expect(openTypePanel()).toBeTruthy();
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'true');
    expect(openEggPanel()).toBeTruthy();
    expect(screen.queryByTestId('pokedex-egg-option-all')).toBeNull();
    expect(screen.getByTestId('pokedex-egg-options')).toBeTruthy();
    expect(cardKeys()).toEqual(expected.map((entry) => entry.key));
  });
});

describe('横屏右侧筛选栏（收集页同一套右栏）', () => {
  const originalMatchMedia = window.matchMedia;
  const RAIL_COLLAPSED_KEY = 'roco.collectionRailCollapsed';
  let landscapeMqls: Array<{ matches: boolean; listeners: Array<() => void> }> = [];

  /** jsdom 默认没有 matchMedia：useLandscape 读它判定横竖屏。 */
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

  function setupCollection() {
    window.localStorage.removeItem(RAIL_COLLAPSED_KEY);
    const onNavigate = vi.fn();
    render(<Collection location={{ kind: 'pokedex' }} onNavigate={onNavigate} />);
    return { onNavigate };
  }

  const railPanel = () => screen.getByTestId('pokedex-filter-panel');
  const pokedexMain = () =>
    screen.getByTestId('pokedex').querySelector('.pokedex-main') as HTMLElement;

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    window.localStorage.removeItem(RAIL_COLLAPSED_KEY);
  });

  test('横屏-1 列表态：搜索与全部筛选进右侧筛选栏，左主区含进度、卡片网格、分页及署名', async () => {
    stubLandscape(true);
    setupCollection();

    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'false');
    const layout = (await screen.findByTestId('pokedex')).querySelector('.collection-layout');
    expect(layout).not.toBeNull();

    const panel = railPanel();
    expect(panel.className).toContain('sp-panel');
    expect(panel.className).toContain('inventory-filter-only');
    expect(panel).toHaveAttribute('data-side', 'right');
    expect(panel).toHaveAttribute('data-open', 'true');
    expect(panel.closest('.collection-layout')).toBe(layout);

    const rail = within(panel).getByTestId('pokedex-search').closest('.pokedex-filter-rail');
    expect(rail).not.toBeNull();
    expect(rail?.className).toContain('collection-rail');
    for (const id of [
      'pokedex-search',
      'pokedex-type-filter',
      'pokedex-egg-filter',
      'pokedex-shiny-filter',
      'pokedex-owned-all',
      'pokedex-owned-owned',
      'pokedex-owned-unowned',
      'pokedex-forms-toggle',
      'pokedex-stage-filter',
      'pokedex-stage-all',
      'pokedex-stage-1',
    ]) {
      expect(within(panel).getByTestId(id)).toBeTruthy();
    }
    expect(within(panel).queryByTestId('pokedex-advanced-toggle')).toBeNull();
    expect(within(panel).queryByTestId('pokedex-advanced-panel')).toBeNull();
    expect(within(panel).getByTestId('pokedex-stage-filter')).toBeVisible();
    expect(within(panel).getByTestId('pokedex-stage-1')).toBeTruthy();
    expect(within(panel).queryByTestId('pokedex-advanced-clear')).toBeNull();

    const main = pokedexMain();
    expect(main.className).toContain('collection-main');
    expect(main.closest('.collection-layout')).toBe(layout);
    expect(main.contains(panel)).toBe(false);
    expect(within(panel).queryByTestId('pokedex-progress')).toBeNull();
    expect(within(main).getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 783');
    for (const id of [
      'pokedex-search',
      'pokedex-type-filter',
      'pokedex-egg-filter',
      'pokedex-shiny-filter',
      'pokedex-owned-all',
      'pokedex-owned-owned',
      'pokedex-owned-unowned',
      'pokedex-forms-toggle',
      'pokedex-advanced-toggle',
      'pokedex-advanced-panel',
      'pokedex-stage-filter',
      'pokedex-stage-all',
      'pokedex-stage-1',
      'pokedex-filters',
      'pokedex-empty',
    ]) {
      expect(within(main).queryByTestId(id)).toBeNull();
    }
    expect(within(main).getByTestId('pokedex-list')).toBeTruthy();
    expect(within(main).getAllByTestId(/^pokedex-card-/)).toHaveLength(48);
    expect(within(main).getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '735');
    expect(main.querySelector('.pokedex-filters')).toBeNull();
  });

  test('横屏-2 在右栏内搜索 / 选瓦片 / 拥有状态 / 折叠形态 / 阶数筛选，左侧列表结果同步更新', () => {
    stubLandscape(true);
    hoisted.owned = [pet({ form: '本来的样子' })];
    setupCollection();
    const panel = railPanel();
    const main = pokedexMain();

    // 搜索：右栏输入 → 左主区卡片更新（S1-2 同口径 16 条）
    fireEvent.change(within(panel).getByTestId('pokedex-search'), { target: { value: '喵' } });
    expect(within(panel).getByTestId('pokedex-search')).toHaveValue('喵');
    expect(cardKeys()).toEqual([
      'pet_000001',
      'pet_000715',
      'pet_000022',
      'pet_000716',
      'pet_000007',
      'pet_000717',
      'pet_000536',
      'pet_000593',
      'pet_000802',
      'pet_000805',
      'pet_000122',
      'pet_000123',
      'pet_000124',
      'pet_000371',
      'pet_000372',
      'pet_000373',
    ]);
    for (const item of cards()) expect(main.contains(item)).toBe(true);
    fireEvent.click(within(panel).getByTestId('pokedex-search-clear'));
    expect(within(panel).getByTestId('pokedex-search')).toHaveValue('');
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 1 / 783');

    // 系别瓦片：点在右栏瓦片上，选项浮窗仍可用，左列表变成草系 98 条
    fireEvent.click(within(panel).getByTestId('pokedex-type-filter'));
    fireEvent.click(screen.getByTestId('pokedex-type-option-草系'));
    const typeTile = within(panel).getByTestId('pokedex-type-filter');
    expect(typeTile.textContent).toContain('草');
    expect(typeTile.textContent).not.toContain('系');
    const grassExpected = filterPokedex(
      POKEDEX_ENTRIES,
      {
        ...DEFAULT_POKEDEX_FILTERS,
        types: ['草系'],
      },
      () => 0,
    );
    expect(grassExpected.length).toBe(112);
    expect(shownPlusRemaining()).toBe(grassExpected.length);
    for (const item of cards()) {
      expect(main.contains(item)).toBe(true);
      expect(item.textContent).toContain('草系');
    }
    fireEvent.click(within(screen.getByTestId('pokedex-type-options')).getByRole('button', { name: '清除' }));
    expect(within(panel).getByTestId('pokedex-type-filter').textContent).toContain('系别');
    expect(within(panel).getByTestId('pokedex-type-filter').textContent).not.toContain('全部');
    expect(shownPlusRemaining()).toBe(783);

    // 折叠其他形态：右栏按钮 → 左列表 48 + 449 = 497
    const formsToggle = within(panel).getByTestId('pokedex-forms-toggle');
    fireEvent.click(formsToggle);
    expect(within(panel).getByTestId('pokedex-forms-toggle')).toHaveAttribute('aria-pressed', 'true');
    expect(within(panel).getByTestId('pokedex-forms-toggle').textContent).toContain('展开其他形态');
    expect(shownPlusRemaining()).toBe(563);
    fireEvent.click(within(panel).getByTestId('pokedex-forms-toggle'));
    expect(shownPlusRemaining()).toBe(783);

    // 阶数常驻直排在右栏内，无「更多筛选」折叠；选 1 阶后左列表只剩 1 阶
    expect(within(panel).queryByTestId('pokedex-advanced-toggle')).toBeNull();
    expect(within(panel).getByTestId('pokedex-stage-filter')).toBeVisible();
    expect(within(main).queryByTestId('pokedex-stage-filter')).toBeNull();
    fireEvent.click(within(panel).getByTestId('pokedex-stage-1'));
    expect(within(panel).getByTestId('pokedex-stage-1')).toHaveAttribute('aria-pressed', 'true');
    expect(shownPlusRemaining()).toBe(283);
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).toContain('1阶');
    fireEvent.click(within(panel).getByTestId('pokedex-stage-all'));
    expect(within(panel).getByTestId('pokedex-stage-all')).toHaveAttribute('aria-pressed', 'true');
    expect(shownPlusRemaining()).toBe(783);

    // 拥有状态 chips：只看已拥有 → 左列表只剩 1 只（喵喵本来的样子）
    fireEvent.click(within(panel).getByTestId('pokedex-owned-owned'));
    expect(within(panel).getByTestId('pokedex-owned-owned')).toHaveAttribute('aria-pressed', 'true');
    expect(shownPlusRemaining()).toBe(1);
    expect(cardKeys()).toEqual(['pet_000001']);
    expect(card('pet_000001')).toHaveTextContent('已拥有 ×1');
    expect(main.contains(card('pet_000001'))).toBe(true);
  });

  test('横屏-3 底部导航「收起筛选」→ 右栏 data-open=false 且 inert；「展开筛选」恢复', () => {
    stubLandscape(true);
    setupCollection();
    const scope = screen.getByTestId('collection-scope');
    expect(railPanel()).toHaveAttribute('data-open', 'true');
    expect(railPanel()).toHaveAttribute('data-sp-ready');
    expect(railPanel().hasAttribute('inert')).toBe(false);
    expect(screen.getByTestId('collection-rail-toggle')).toHaveTextContent('收起筛选');

    fireEvent.click(screen.getByTestId('collection-rail-toggle'));
    expect(scope).toHaveAttribute('data-rail-collapsed', 'true');
    expect(railPanel()).toHaveAttribute('data-open', 'false');
    expect(railPanel().hasAttribute('inert')).toBe(true);
    expect(screen.getByTestId('collection-rail-toggle')).toHaveTextContent('展开筛选');
    // 收起后左主区仍是 collection-main，卡片网格照常渲染
    expect(pokedexMain().className).toContain('collection-main');
    expect(within(pokedexMain()).getByTestId('pokedex-list')).toBeTruthy();
    expect(within(pokedexMain()).getAllByTestId(/^pokedex-card-/)).toHaveLength(48);

    fireEvent.click(screen.getByTestId('collection-rail-toggle'));
    expect(scope).toHaveAttribute('data-rail-collapsed', 'false');
    expect(railPanel()).toHaveAttribute('data-open', 'true');
    expect(railPanel().hasAttribute('inert')).toBe(false);
    expect(screen.getByTestId('collection-rail-toggle')).toHaveTextContent('收起筛选');
    // 重新展开后右栏内控件依旧可用
    fireEvent.change(within(railPanel()).getByTestId('pokedex-search'), { target: { value: '喵' } });
    expect(cards()).toHaveLength(16);
  });

  test('横屏-4 详情态不渲染右栏（详情全宽）；返回列表后右栏重新接上滑入滑出控制器', () => {
    stubLandscape(true);
    setupCollection();
    fireEvent.click(card('pet_000001'));
    expect(screen.getByTestId('pokedex-detail')).toBeTruthy();
    expect(screen.queryByTestId('pokedex-filter-panel')).toBeNull();
    expect(screen.queryByTestId('collection-rail-toggle')).toBeNull();
    expect(screen.queryByRole('button', { name: '仿真背包' })).toBeNull();
    const detailMain = pokedexMain();
    expect(screen.getByTestId('pokedex').querySelector('.collection-layout')).toBeNull();
    expect(detailMain.contains(screen.getByTestId('pokedex-detail'))).toBe(true);
    expect(within(detailMain).queryByTestId('pokedex-search')).toBeNull();

    fireEvent.click(screen.getByTestId('pokedex-detail-back'));
    const panel = railPanel();
    expect(panel).toHaveAttribute('data-open', 'true');
    expect(panel.hasAttribute('inert')).toBe(false);
    expect(panel).toHaveAttribute('data-sp-ready');
    expect(pokedexMain().className).toContain('collection-main');
    expect(within(panel).getByTestId('pokedex-search')).toBeTruthy();
    expect(within(pokedexMain()).getByTestId('pokedex-list')).toBeTruthy();
  });

  test('横屏-5 S0 空态 / 清除筛选 / 懒加载哨兵都留在左侧主区', () => {
    stubLandscape(true);
    setupCollection();
    const panel = railPanel();
    const main = pokedexMain();
    expect(within(main).getAllByTestId(/^pokedex-card-/)).toHaveLength(48);

    // 懒加载哨兵在主区，触发后主区卡片 48 → 96
    const sentinel = within(main).getByTestId('pokedex-load-sentinel');
    expect(sentinel).toHaveAttribute('data-remaining', '735');
    expect(within(main).queryByRole('button', { name: /加载更多/ })).toBeNull();
    triggerLazyLoad();
    expect(within(main).getAllByTestId(/^pokedex-card-/)).toHaveLength(96);
    expect(within(panel).queryByTestId('pokedex-load-sentinel')).toBeNull();

    // 无结果：空态与「清除筛选」在主区，不在右栏
    fireEvent.change(within(panel).getByTestId('pokedex-search'), { target: { value: 'zzz不存在' } });
    const empty = within(main).getByTestId('pokedex-empty');
    expect(within(panel).queryByTestId('pokedex-empty')).toBeNull();
    expect(within(panel).queryByTestId('pokedex-clear-filters')).toBeNull();
    expect(within(main).queryAllByTestId(/^pokedex-card-/)).toHaveLength(0);

    // 点主区「清除筛选」：搜索词清空、列表恢复首屏 48 + 剩余 637，分页位置重置
    fireEvent.click(within(empty).getByTestId('pokedex-clear-filters'));
    expect(within(main).queryByTestId('pokedex-empty')).toBeNull();
    expect(within(panel).getByTestId('pokedex-search')).toHaveValue('');
    expect(within(main).getAllByTestId(/^pokedex-card-/)).toHaveLength(48);
    expect(within(main).getByTestId('pokedex-load-sentinel')).toHaveAttribute('data-remaining', '735');
    expect(railPanel().contains(within(main).getByTestId('pokedex-list'))).toBe(false);
  });

  test('竖屏-1 反向断言：不渲染右侧筛选栏，搜索与筛选仍在 .pokedex-main 内原位', () => {
    stubLandscape(false);
    setupCollection();
    expect(screen.queryByTestId('collection-filter-compact')).toBeNull();
    expect(screen.queryByTestId('pokedex-filter-panel')).toBeNull();
    const main = pokedexMain();
    expect(main.className).not.toContain('collection-main');
    expect(screen.getByTestId('pokedex').querySelector('.collection-layout')).toBeNull();
    for (const id of [
      'pokedex-search',
      'pokedex-progress',
      'pokedex-type-filter',
      'pokedex-egg-filter',
      'pokedex-shiny-filter',
      'pokedex-owned-all',
      'pokedex-forms-toggle',
      'pokedex-stage-filter',
      'pokedex-stage-all',
      'pokedex-stage-1',
    ]) {
      expect(within(main).getByTestId(id)).toBeTruthy();
    }
    // 原位交互照常
    typeQuery('喵');
    expect(cards()).toHaveLength(16);
    chooseTypeOption('草系');
    fireEvent.click(screen.getByTestId('pokedex-search-clear'));
    expect(shownPlusRemaining()).toBe(112);
  });
});

describe('T-20261227-05 图鉴确认稿', () => {
  test('多选取消回滚、确认后单独撤销条件并保留搜索', () => {
    setup();
    typeQuery('喵');
    chooseTypeOption('火系');
    fireEvent.click(screen.getByTestId('cancel'));
    expect(cards()).toHaveLength(16);
    chooseTypeOption('火系');
    fireEvent.click(screen.getByTestId('apply'));
    expect(cards()).toHaveLength(0);
    fireEvent.click(screen.getByTestId('remove-types'));
    expect(search()).toHaveValue('喵');
    expect(cards()).toHaveLength(16);
  });

  test('推荐性格筛选：与系别/异色共存，选中后过滤并生成可撤销标签', () => {
    setup();
    const natureTile = screen.getByTestId('filter-tile-nature');
    fireEvent.click(natureTile);
    expect(screen.getByTestId('filter-panel-nature')).toBeTruthy();
    fireEvent.click(screen.getByTestId('filter-opt-nature-踏实'));
    const expected = filterPokedex(
      POKEDEX_ENTRIES,
      { ...DEFAULT_POKEDEX_FILTERS, nature: '踏实' },
      () => 0,
    );
    expect(shownPlusRemaining()).toBe(expected.length);
    expect(screen.getByTestId('remove-nature')).toHaveTextContent('踏实');
    fireEvent.click(screen.getByTestId('remove-nature'));
    expect(shownPlusRemaining()).toBe(783);
  });

  test('鸭吉吉形态卡保留完整名称，各卡可切换', () => {
    setup();
    typeQuery('鸭吉吉');
    fireEvent.click(card('pet_000011'));
    const forms = POKEDEX_ENTRIES.filter(e => e.number === '011');
    expect(forms).toHaveLength(12);
    expect(new Set(forms.map(e => screen.getByTestId('form-' + e.gameId).textContent)).size).toBe(12);
    for (const form of forms) {
      const button = screen.getByTestId('form-' + form.gameId);
      expect(button).toHaveTextContent(form.form);
      if (form.name === '鸭吉吉国王') expect(button).toHaveTextContent('首领');
      fireEvent.click(button);
      expect(screen.getByTestId('form-' + form.gameId)).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('identity-name')).toHaveTextContent(form.name);
    }
  });

  test('有结果可清空筛选；速度排序显示具体速度', () => {
    setup();
    typeQuery('002');
    expect(cards()).toHaveLength(10);
    fireEvent.click(screen.getByTestId('pokedex-clear-filters'));
    expect(search()).toHaveValue('');
    fireEvent.change(screen.getByTestId('pokedex-sort-select'), {target: {value:'spe'}});
    for (const entry of sortPokedex(POKEDEX_ENTRIES,'spe','asc').slice(0, 5)) {
      expect(card(entry.key)).toHaveTextContent(new RegExp('速度\\s*' + entry.stats!.spe));
    }
  });
  test('孵蛋资料不再渲染蛋重输入判定区，保留蛋图与小不点/大块头区间', () => {
    setup();
    fireEvent.click(card('pet_000001'));
    expect(screen.queryByTestId('kg')).toBeNull();
    expect(screen.queryByTestId('tier')).toBeNull();
    expect(screen.getByTestId('pokedex-egg-size-icon')).toBeInTheDocument();
    expect(screen.getByTestId('pokedex-egg-recommended-natures')).toHaveTextContent('急躁');
    expect(screen.getByTestId('pokedex-egg-groups')).toHaveTextContent('动物组、拟人组');
    expect(screen.getByTestId('pokedex-gender-ratio')).toHaveTextContent('公 50% · 母 50%');
    expect(screen.getByTestId('pokedex-egg-size-mini')).toHaveTextContent('1.267 ~ 1.278 kg');
    expect(screen.getByTestId('pokedex-egg-size-huge')).toHaveTextContent('1.829 ~ 1.840 kg');
  });
  test('形态与前后切换，技能页保留身份、按来源与效果检索', async () => {
    setup();
    fireEvent.click(cards()[0]);
    fireEvent.click(screen.getByTestId('form-5025'));
    expect(screen.getByTestId('pokedex-detail')).toHaveTextContent('圣光迪莫');
    fireEvent.click(screen.getByTestId('prev'));
    expect(screen.getByRole('heading', {name:'迪莫'})).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('next'));
    fireEvent.click(screen.getByTestId('pokedex-detail-tab-skills'));
    expect(screen.getByRole('heading', {name:'圣光迪莫'})).toBeInTheDocument();
    const query = await screen.findByTestId('skill-query');
    fireEvent.click(screen.getByTestId('pokedex-skill-group-native'));
    fireEvent.change(query,{target:{value:'不存在的技能'}});
    expect(screen.queryByTestId('pokedex-skill-list')).toBeNull();
    fireEvent.change(query,{target:{value:''}});
    expect(screen.getByTestId('pokedex-skill-list')).toBeInTheDocument();
  });

  test('RV-169：竖屏列表往下滚动后进入详情自动滚回顶部，返回恢复原滚动位置与筛选态', () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation((...args: unknown[]) => {
      const first = args[0];
      if (typeof first === 'object' && first !== null && 'top' in first) {
        Object.defineProperty(window, 'scrollY', {
          value: (first as ScrollToOptions).top ?? 0,
          configurable: true,
        });
      }
    });
    try {
      setup();
      typeQuery('喵');
      Object.defineProperty(window, 'scrollY', { value: 960, configurable: true });

      fireEvent.click(cards()[0]);
      expect(screen.getByTestId('pokedex-detail')).toBeInTheDocument();
      expect(scrollToSpy).toHaveBeenLastCalledWith({ top: 0, left: 0, behavior: 'auto' });
      expect(window.scrollY).toBe(0);

      // 详情内向下滚动后切换到下一只精灵，同样回到顶部且不覆盖列表记忆位置
      Object.defineProperty(window, 'scrollY', { value: 420, configurable: true });
      fireEvent.click(screen.getByTestId('next'));
      expect(scrollToSpy).toHaveBeenLastCalledWith({ top: 0, left: 0, behavior: 'auto' });
      expect(window.scrollY).toBe(0);

      // 返回列表：恢复进入详情前的滚动位置与筛选词
      fireEvent.click(screen.getByTestId('pokedex-detail-back'));
      expect(screen.getByTestId('pokedex-list')).toBeInTheDocument();
      expect(scrollToSpy).toHaveBeenLastCalledWith({ top: 960, left: 0, behavior: 'auto' });
      expect(window.scrollY).toBe(960);
      expect(search()).toHaveValue('喵');
    } finally {
      scrollToSpy.mockRestore();
      Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    }
  });

  test('RV-169：横屏 .collection-main 列表滚动后进入详情回顶部，返回恢复列表容器滚动位置', () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('orientation: landscape') || query.includes('min-width'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    try {
      setup();
      const listContainer = document.querySelector('.pokedex-main.collection-main') as HTMLElement | null;
      expect(listContainer).not.toBeNull();
      listContainer!.scrollTop = 780;

      fireEvent.click(cards()[0]);
      const detailContainer = document.querySelector('.pokedex-main.sheet') as HTMLElement | null;
      expect(detailContainer).not.toBeNull();
      expect(detailContainer!.scrollTop).toBe(0);
      expect(scrollToSpy).toHaveBeenLastCalledWith({ top: 0, left: 0, behavior: 'auto' });

      fireEvent.click(screen.getByTestId('pokedex-detail-back'));
      const restoredContainer = document.querySelector('.pokedex-main.collection-main') as HTMLElement | null;
      expect(restoredContainer).not.toBeNull();
      expect(restoredContainer!.scrollTop).toBe(780);
    } finally {
      scrollToSpy.mockRestore();
      window.matchMedia = originalMatchMedia;
    }
  });
});

describe('用户反馈回归：回到顶部 / 新形态图标 / 返回保留滚动', () => {
  test('长列表下滑出现回到顶部悬浮按钮，点击即时回顶并隐藏，滚回上方自动隐藏', () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation((...args: unknown[]) => {
      const first = args[0];
      if (typeof first === 'object' && first !== null && 'top' in first) {
        Object.defineProperty(window, 'scrollY', {
          value: (first as ScrollToOptions).top ?? 0,
          configurable: true,
        });
      }
    });
    try {
      setup();
      expect(screen.queryByTestId('pokedex-back-to-top')).toBeNull();

      // 阈值以下不打扰阅读
      Object.defineProperty(window, 'scrollY', { value: 360, configurable: true });
      fireEvent.scroll(window);
      expect(screen.queryByTestId('pokedex-back-to-top')).toBeNull();

      Object.defineProperty(window, 'scrollY', { value: 800, configurable: true });
      fireEvent.scroll(window);
      const button = screen.getByTestId('pokedex-back-to-top');
      expect(button).toHaveAttribute('aria-label', '回到顶部');
      expect(button).toHaveAccessibleName('回到顶部');
      // 390px 手机可点的 48px 悬浮圆钮；bottom-40(10rem) 高于底部悬浮球(bottom-24 + 48px)，不盖住它
      expect(button.className).toContain('fixed');
      expect(button.className).toContain('h-12');
      expect(button.className).toContain('w-12');
      expect(button.className).toContain('bottom-40');
      expect(button.className).toContain('right-4');
      // 悬浮按钮出现时列表尾部额外留白，滚到底最后一行也不会被按钮压住
      expect(screen.getByTestId('pokedex-back-to-top-spacer').className).toContain('h-32');

      fireEvent.click(button);
      expect(scrollToSpy).toHaveBeenLastCalledWith({ top: 0, left: 0, behavior: 'auto' });
      expect(window.scrollY).toBe(0);
      expect(screen.queryByTestId('pokedex-back-to-top')).toBeNull();
      expect(screen.queryByTestId('pokedex-back-to-top-spacer')).toBeNull();

      // 再次下滑重新出现；手动滚回顶部后自动隐藏
      Object.defineProperty(window, 'scrollY', { value: 520, configurable: true });
      fireEvent.scroll(window);
      expect(screen.getByTestId('pokedex-back-to-top')).toBeInTheDocument();
      Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
      fireEvent.scroll(window);
      expect(screen.queryByTestId('pokedex-back-to-top')).toBeNull();

      // 详情页不渲染回到顶部按钮
      Object.defineProperty(window, 'scrollY', { value: 700, configurable: true });
      fireEvent.scroll(window);
      fireEvent.click(cards()[0]);
      expect(screen.getByTestId('pokedex-detail')).toBeInTheDocument();
      expect(screen.queryByTestId('pokedex-back-to-top')).toBeNull();
    } finally {
      scrollToSpy.mockRestore();
      Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    }
  });

  test('风铃鲨（冲浪的样子）与同根缺图的新形态改用站内头像，不再依赖外站覆盖图', () => {
    setup();
    typeQuery('风铃鲨');
    expect(cardKeys()).toEqual(expect.arrayContaining(['pet_000104', 'pet_000795']));
    expect(within(card('pet_000795')).getByTestId('pokedex-local-avatar')).toHaveAttribute(
      'src',
      '/ui/pokedex/avatars/3909.png',
    );
    expect(within(card('pet_000104')).getByTestId('stub-avatar')).toBeTruthy();

    // 详情主图与形态按钮也走同一份本地映射
    fireEvent.click(card('pet_000795'));
    const detail = screen.getByTestId('pokedex-detail');
    expect(within(detail).getAllByTestId('pokedex-local-avatar')).toHaveLength(2);
    expect(within(detail).getByTestId('form-3909').querySelector('img')).toHaveAttribute(
      'src',
      '/ui/pokedex/avatars/3909.png',
    );
  });

  test('官方 CDN 404 且原先没有覆盖映射的风暴战犬（看守麦田的样子）也有本地头像', () => {
    setup();
    typeQuery('风暴战犬');
    expect(card('pet_000631').querySelector('[data-testid="pokedex-local-avatar"]')).toHaveAttribute(
      'src',
      '/ui/pokedex/avatars/5075.png',
    );
  });

  test('新形态没有蛋图时给出明确占位文案，不留下空白破图', () => {
    setup();
    typeQuery('叶冕魔力猫');
    fireEvent.click(card('pet_000802'));
    expect(screen.queryByTestId('pokedex-egg-size-icon')).toBeNull();
    expect(screen.getByTestId('pokedex-egg-size-icon-fallback')).toHaveTextContent('暂无蛋图');
    expect(screen.getByTestId('pokedex-egg-size-icon-fallback')).toHaveAttribute(
      'aria-label',
      '叶冕魔力猫的蛋图暂无收录',
    );
  });

  test('返回列表后浏览器若把 scrollY 重置为 0，下一帧继续恢复并保留筛选 / 展开 / 折叠状态；新进入图鉴仍从顶部开始', () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation((...args: unknown[]) => {
      const first = args[0];
      if (typeof first === 'object' && first !== null && 'top' in first) {
        Object.defineProperty(window, 'scrollY', {
          value: (first as ScrollToOptions).top ?? 0,
          configurable: true,
        });
      }
    });
    const originalRaf = window.requestAnimationFrame;
    const originalCancelRaf = window.cancelAnimationFrame;
    const frames = new Map<number, FrameRequestCallback>();
    let nextFrameId = 0;
    window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
      nextFrameId += 1;
      frames.set(nextFrameId, callback);
      return nextFrameId;
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = ((id: number) => {
      frames.delete(id);
    }) as typeof window.cancelAnimationFrame;
    const flushFrame = () => {
      const next = frames.entries().next();
      if (next.done) throw new Error('没有待执行的 requestAnimationFrame');
      const [id, callback] = next.value;
      frames.delete(id);
      act(() => callback(16));
    };
    try {
      setup();
      fireEvent.click(screen.getByTestId('expand'));
      expect(screen.getByTestId('expand')).toHaveAttribute('aria-expanded', 'true');
      typeQuery('喵');
      fireEvent.click(screen.getByTestId('pokedex-forms-toggle'));
      expect(screen.getByTestId('pokedex-forms-toggle')).toHaveAttribute('aria-pressed', 'true');

      Object.defineProperty(window, 'scrollY', { value: 960, configurable: true });
      fireEvent.click(cards()[0]);
      expect(screen.getByTestId('pokedex-detail')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('pokedex-detail-back'));
      expect(screen.getByTestId('pokedex-list')).toBeInTheDocument();
      expect(window.scrollY).toBe(960);

      // 模拟浏览器在 history 返回后执行默认滚动恢复，把页面拉回顶部
      Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
      flushFrame();
      expect(window.scrollY).toBe(960);
      // 第二帧兜底仍能恢复
      Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
      flushFrame();
      expect(window.scrollY).toBe(960);

      expect(search()).toHaveValue('喵');
      expect(screen.getByTestId('expand')).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByTestId('pokedex-forms-toggle')).toHaveAttribute('aria-pressed', 'true');

      // 全新进入图鉴（卸载重挂）从顶部开始，不残留上次列表的 960
      cleanup();
      Object.defineProperty(window, 'scrollY', { value: 777, configurable: true });
      setup();
      expect(window.scrollY).toBe(0);
      expect(search()).toHaveValue('');
      expect(screen.queryByTestId('pokedex-back-to-top')).toBeNull();
    } finally {
      for (const id of [...frames.keys()]) {
        window.cancelAnimationFrame(id);
      }
      window.requestAnimationFrame = originalRaf;
      window.cancelAnimationFrame = originalCancelRaf;
      scrollToSpy.mockRestore();
      Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    }
  });
});
