import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { OwnedPet } from '../domain/types';
import {
  POKEDEX_EGG_GROUPS,
  POKEDEX_ENTRIES,
  POKEDEX_NATURES,
  POKEDEX_TYPES,
  filterPokedex,
  type PokedexFilters,
} from '../domain/pokedex';
import { eggGroupNames } from '../data/catalog';
import { Pokedex, pokedexTypeLabel } from './Pokedex';
import { PokedexTypeIcon } from './PokedexTypeIcon';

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
    nature: '踏实',
    voiceDb: 50,
    medalBody: '',
    isShiny: false,
    account: '账号甲',
    ...partial,
  } as OwnedPet;
}

function setup() {
  const onNavigate = vi.fn();
  render(<Pokedex onNavigate={onNavigate} />);
  return { onNavigate };
}

const search = () => screen.getByTestId('pokedex-search');
const cards = () => screen.queryAllByTestId(/^pokedex-card-/);
const card = (key: string) => screen.getByTestId(`pokedex-card-${key}`);
const cardKeys = () => cards().map((el) => el.getAttribute('data-testid')?.replace('pokedex-card-', ''));
const filterPage = () => screen.getByTestId('pokedex-filter-page');
const doneText = () => screen.getByTestId('pokedex-filter-done').textContent;

/** 打开图鉴筛选页（若已在页内直接返回），断言筛选页已挂载。 */
const openFilterPage = (): HTMLElement => {
  if (!screen.queryByTestId('pokedex-filter-page')) {
    fireEvent.click(screen.getByTestId('pokedex-open-filters'));
  }
  const page = screen.getByTestId('pokedex-filter-page');
  expect(page).toBeTruthy();
  return page;
};

/** 点底部「查看 N 条结果」回列表，并断言筛选页已卸载、工具栏已挂载。 */
const doneFilterPage = () => {
  fireEvent.click(screen.getByTestId('pokedex-filter-done'));
  expect(screen.queryByTestId('pokedex-filter-page')).toBeNull();
  expect(screen.getByTestId('pokedex-list-toolbar')).toBeTruthy();
};

/** 点头部「返回」回列表，并断言筛选页已卸载、工具栏已挂载。 */
const backFilterPage = () => {
  fireEvent.click(screen.getByTestId('pokedex-filter-back'));
  expect(screen.queryByTestId('pokedex-filter-page')).toBeNull();
  expect(screen.getByTestId('pokedex-list-toolbar')).toBeTruthy();
};

const typeQuery = (value: string) => {
  openFilterPage();
  fireEvent.change(search(), { target: { value } });
};

const pickOwned = (value: 'all' | 'owned' | 'unowned') => {
  openFilterPage();
  fireEvent.click(screen.getByTestId(`pokedex-owned-${value}`));
};

/** 展开「更多筛选」（若已展开直接返回面板）。 */
const openAdvanced = (): HTMLElement => {
  openFilterPage();
  if (!screen.queryByTestId('pokedex-advanced-panel')) {
    fireEvent.click(screen.getByTestId('pokedex-advanced-toggle'));
  }
  return screen.getByTestId('pokedex-advanced-panel');
};

const pickStage = (stage: number) => {
  openAdvanced();
  fireEvent.click(screen.getByTestId(`pokedex-stage-${stage}`));
};

/** 打开系别浮窗（portal 到 body）；若已打开则直接返回。 */
const openTypePanel = (): HTMLElement => {
  openFilterPage();
  if (!screen.queryByTestId('pokedex-type-options')) {
    fireEvent.click(screen.getByTestId('pokedex-type-filter'));
  }
  return screen.getByTestId('pokedex-type-options');
};

const chooseTypeOption = (type: string) => {
  openTypePanel();
  fireEvent.click(screen.getByTestId(`pokedex-type-option-${type}`));
};

const openEggPanel = (): HTMLElement => {
  openFilterPage();
  if (!screen.queryByTestId('pokedex-egg-options')) {
    fireEvent.click(screen.getByTestId('pokedex-egg-filter'));
  }
  return screen.getByTestId('pokedex-egg-options');
};

const chooseEggOption = (value: string) => {
  openEggPanel();
  fireEvent.click(screen.getByTestId(`pokedex-egg-option-${value || 'all'}`));
};

const openNaturePanel = (): HTMLElement => {
  openFilterPage();
  if (!screen.queryByTestId('filter-panel-nature')) {
    fireEvent.click(screen.getByTestId('filter-tile-nature'));
  }
  return screen.getByTestId('filter-panel-nature');
};

const chooseNatureOption = (nature: string) => {
  openNaturePanel();
  fireEvent.click(screen.getByTestId(`filter-opt-nature-${nature}`));
};

/** 当前列表可见卡片数 + 「加载更多」剩余数 = 过滤后总命中数。 */
const shownPlusRemaining = (): number => {
  const text = screen.queryByTestId('pokedex-load-more')?.textContent ?? '';
  return cards().length + (text ? Number(text.replace(/\D+/g, '')) : 0);
};

beforeEach(() => {
  hoisted.owned = [];
  hoisted.excluded = new Set<string>();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('S0 无数据 / 空输入 / 空结果', () => {
  test('S0-1 无拥有数据：进度 0/674，首屏 48 张卡全部未拥有', () => {
    setup();
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 674');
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
    expect(doneText()).toBe('查看 0 条结果');
    doneFilterPage();
    expect(cards()).toHaveLength(0);
    expect(screen.getByTestId('pokedex-empty')).toHaveTextContent('没有符合条件的精灵');
    expect(screen.getByTestId('pokedex-clear-filters')).toHaveTextContent('清除筛选');
    expect(screen.queryByTestId('pokedex-load-more')).toBeNull();
  });

  test('S0-3 纯空格查询不筛选、长空白不崩溃；清除搜索词按钮清空输入并恢复全量', () => {
    setup();
    typeQuery('     ');
    // 仍停留在筛选页：纯空格不显示清空按钮，底部计数仍为全量 674
    expect(screen.queryByTestId('pokedex-search-clear')).toBeNull();
    expect(doneText()).toBe('查看 674 条结果');
    doneFilterPage();
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 674');
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');

    typeQuery(' '.repeat(1500));
    doneFilterPage();
    expect(cards()).toHaveLength(48);

    typeQuery('喵');
    expect(search()).toHaveValue('喵');
    expect(screen.getByTestId('pokedex-search-clear')).toBeTruthy();
    expect(doneText()).toBe('查看 5 条结果');
    doneFilterPage();
    expect(cards()).toHaveLength(5);
    openFilterPage();
    fireEvent.click(screen.getByTestId('pokedex-search-clear'));
    expect(search()).toHaveValue('');
    expect(doneText()).toBe('查看 674 条结果');
    doneFilterPage();
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
  });

  test('S0-4 列表主界面只有工具栏（筛选 + 折叠 + 进度），不挂载搜索/筛选控件；筛选页内三枚瓦片空态摘要，无旧系别 chips / 原生蛋组 select / 性格 chips，高级默认收起', () => {
    setup();
    // 列表主界面：紧凑工具栏只有筛选按钮、折叠按钮、进度；筛选/搜索控件真实不挂载
    const toolbar = screen.getByTestId('pokedex-list-toolbar');
    const openButton = within(toolbar).getByTestId('pokedex-open-filters');
    expect(openButton).toHaveTextContent(/^筛选$/);
    const formsToggle = within(toolbar).getByTestId('pokedex-forms-toggle');
    expect(formsToggle).toHaveTextContent('折叠其他形态');
    expect(formsToggle).toHaveAttribute('aria-pressed', 'false');
    const progressEl = within(toolbar).getByTestId('pokedex-progress');
    expect(progressEl).toHaveTextContent('已收集 0 / 674');
    expect(toolbar.children).toHaveLength(3);
    expect(toolbar.children[0]).toBe(openButton);
    expect(toolbar.children[1]).toBe(formsToggle);
    expect(toolbar.children[2]).toBe(progressEl);
    for (const absent of [
      'pokedex-search',
      'pokedex-search-clear',
      'pokedex-type-filter',
      'pokedex-egg-filter',
      'filter-tile-nature',
      'pokedex-owned-all',
      'pokedex-owned-owned',
      'pokedex-owned-unowned',
      'pokedex-advanced-toggle',
      'pokedex-advanced-panel',
      'pokedex-type-options',
      'pokedex-egg-options',
      'filter-panel-nature',
      'pokedex-filter-page',
    ]) {
      expect(screen.queryByTestId(absent)).toBeNull();
    }
    expect(document.querySelector('.pokedex-filters')).toBeNull();
    expect(document.querySelector('.pokedex-filter-row')).toBeNull();

    // 点「筛选」进入筛选页
    fireEvent.click(openButton);
    const page = filterPage();
    expect(screen.getByTestId('pokedex-search')).toBeTruthy();
    expect(screen.getByTestId('pokedex-filter-header')).toHaveTextContent('筛选');
    expect(screen.getByTestId('pokedex-filter-back')).toHaveTextContent('返回');
    expect(screen.getByTestId('pokedex-filter-reset')).toHaveTextContent('重置');
    expect(screen.getByTestId('pokedex-filter-done')).toHaveTextContent('查看 674 条结果');

    const typeTile = screen.getByTestId('pokedex-type-filter');
    const eggTile = screen.getByTestId('pokedex-egg-filter');
    const natureTile = screen.getByTestId('filter-tile-nature');
    expect(typeTile).toHaveTextContent('全部系别');
    expect(eggTile).toHaveTextContent('全部蛋组');
    expect(natureTile).toHaveTextContent('性格');
    expect(natureTile).toHaveTextContent('不限');
    for (const tile of [typeTile, eggTile, natureTile]) {
      expect(tile).toHaveAttribute('aria-expanded', 'false');
    }
    expect(screen.queryByTestId('pokedex-type-options')).toBeNull();
    expect(screen.queryByTestId('pokedex-egg-options')).toBeNull();
    expect(screen.queryByTestId('filter-panel-nature')).toBeNull();
    // 旧控件不再渲染
    expect(screen.queryByTestId('pokedex-type-all')).toBeNull();
    for (const type of POKEDEX_TYPES) {
      expect(screen.queryByTestId(`pokedex-type-${type}`)).toBeNull();
    }
    expect(screen.queryByTestId('pokedex-egg-group')).toBeNull();
    expect(screen.queryByTestId('pokedex-nature-all')).toBeNull();
    for (const nature of POKEDEX_NATURES) {
      expect(screen.queryByTestId(`pokedex-nature-${nature}`)).toBeNull();
    }
    expect(screen.queryByTestId('pokedex-advanced-panel')).toBeNull();
    // 三枚瓦片与拥有状态 chips 位于同一筛选行，不再使用旧 type-row
    const filters = page.querySelector('.pokedex-filters');
    expect(filters).toBeTruthy();
    expect(filters?.querySelector('.pokedex-type-row')).toBeNull();
    const row = filters?.querySelector('.pokedex-filter-row');
    expect(row).toBeTruthy();
    expect(row).toContainElement(typeTile);
    expect(row).toContainElement(eggTile);
    expect(row).toContainElement(natureTile);
    expect(row).toContainElement(screen.getByTestId('pokedex-owned-all'));
    // 折叠按钮只留在列表主界面，筛选页内不重复出现
    expect(screen.queryByTestId('pokedex-forms-toggle')).toBeNull();
  });

  test('S0-5 系别浮窗：全部 + 18 系，选项文本去「系」且各带官方图标，未知系兜底不崩', () => {
    setup();
    const panel = openTypePanel();
    const buttons = within(panel)
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-pressed'));
    // 标题栏「清除」沿用母本页原语，始终渲染；选项仍为 全部 + 18 系
    expect(within(panel).getByRole('button', { name: '清除' })).toBeTruthy();
    expect(buttons).toHaveLength(1 + POKEDEX_TYPES.length);
    expect(buttons).toHaveLength(19);
    expect(buttons[0]).toHaveAttribute('data-testid', 'pokedex-type-option-all');
    expect(buttons[0]).toHaveTextContent('全部');
    expect(buttons[0]).toHaveAttribute('aria-pressed', 'true');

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
  test('S1-1 喵喵本来的样子已拥有：进度 1/674，该卡「已拥有 ×1」，其他形态未拥有', () => {
    hoisted.owned = [pet({ form: '本来的样子' })];
    setup();
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 1 / 674');
    expect(card('pet_000001')).toHaveTextContent('已拥有 ×1');
    expect(card('pet_000004')).toHaveTextContent('未拥有');
    expect(card('pet_000715')).toHaveTextContent('未拥有');
    expect(cards()).toHaveLength(48);
  });

  test('S1-2 搜索 喵：命中 5 条（名称/形态/官方名），按编号排序', () => {
    setup();
    typeQuery('喵');
    expect(doneText()).toBe('查看 5 条结果');
    doneFilterPage();
    expect(cards()).toHaveLength(5);
    expect(cardKeys()).toEqual(['pet_000001', 'pet_000715', 'pet_000022', 'pet_000716', 'pet_000372']);
    for (const item of cards()) {
      expect(item.textContent).toContain('喵');
    }
    // 化蝶 是通过形态「喵喵的样子」命中的
    expect(card('pet_000372')).toHaveTextContent('化蝶');
    expect(card('pet_000372')).toHaveTextContent('喵喵的样子');
  });

  test('S1-3 搜索编号 002 命中编号为 002 的两个喵喵形态', () => {
    setup();
    typeQuery('002');
    expect(doneText()).toBe('查看 2 条结果');
    doneFilterPage();
    expect(cardKeys()).toEqual(['pet_000001', 'pet_000715']);
    expect(card('pet_000001')).toHaveTextContent('喵喵');
    expect(card('pet_000001')).toHaveTextContent('No.002');
  });

  test('S1-4 系别瓦片单选 草系：浮窗选项去「系」带图标；95 条（首屏 48 + 剩余 47），全部卡片含草系；切回全部恢复 626', () => {
    setup();
    const panel = openTypePanel();
    expect(screen.queryByTestId('pokedex-list')).toBeNull();
    // 标题栏「清除」沿用母本页原语，始终渲染；带 aria-pressed 的选项仍为 全部 + 18 系
    expect(within(panel).getByRole('button', { name: '清除' })).toBeTruthy();
    const optionButtons = within(panel)
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-pressed'));
    expect(optionButtons).toHaveLength(1 + POKEDEX_TYPES.length);
    const grass = screen.getByTestId('pokedex-type-option-草系');
    expect(grass).toHaveAccessibleName('草');
    expect(grass.textContent).toBe('草');
    expect(grass.textContent?.endsWith('系')).toBe(false);
    expect(within(grass).getByTestId('pokedex-type-icon-草系')).toHaveAttribute('data-type-icon', '草系');
    fireEvent.click(grass);
    expect(grass).toHaveAttribute('aria-pressed', 'true');
    const all = screen.getByTestId('pokedex-type-option-all');
    expect(all).toHaveAttribute('aria-pressed', 'false');
    const tile = screen.getByTestId('pokedex-type-filter');
    expect(tile).toHaveAttribute('aria-expanded', 'true');
    expect(tile.textContent).toContain('草');
    expect(tile.textContent).not.toContain('系');
    expect(within(tile).getByTestId('pokedex-type-icon-草系')).toBeTruthy();
    expect(doneText()).toBe('查看 95 条结果');
    doneFilterPage();
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).toContain('草系');
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 47');
    // 进度与筛选无关
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 674');
    expect(screen.getByTestId('pokedex-open-filters')).toHaveTextContent('筛选（已选 1）');
    openTypePanel();
    // 筛选页关闭后浮窗随页面卸载，重开后需取新挂载的「全部」选项
    fireEvent.click(screen.getByTestId('pokedex-type-option-all'));
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pokedex-type-filter').textContent).toContain('全部系别');
    expect(within(screen.getByTestId('pokedex-type-filter')).queryByTestId(/^pokedex-type-icon-/)).toBeNull();
    expect(doneText()).toBe('查看 674 条结果');
    doneFilterPage();
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
    expect(screen.getByTestId('pokedex-open-filters')).toHaveTextContent(/^筛选$/);
  });

  test('S1-5 蛋组瓦片单选 巨灵组（id=2）：97 条（剩余 49），卡片带蛋组名；选回全部恢复 626', () => {
    setup();
    const panel = openEggPanel();
    // 标题栏「清除」沿用母本页原语，始终渲染；带 aria-pressed 的选项仍为 全部 + 15 蛋组
    expect(within(panel).getByRole('button', { name: '清除' })).toBeTruthy();
    const optionButtons = within(panel)
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-pressed'));
    expect(optionButtons).toHaveLength(1 + POKEDEX_EGG_GROUPS.length);
    const target = screen.getByTestId('pokedex-egg-option-2');
    fireEvent.click(target);
    expect(target).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-egg-option-all')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain('巨灵组');
    expect(doneText()).toBe('查看 97 条结果');
    doneFilterPage();
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).toContain('巨灵组');
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 49');
    openEggPanel();
    fireEvent.click(screen.getByTestId('pokedex-egg-option-all'));
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain('全部蛋组');
    expect(doneText()).toBe('查看 674 条结果');
    doneFilterPage();
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
  });

  test('S1-6 拥有状态三段：已拥有 / 未拥有 / 全部 互斥且过滤正确', () => {
    hoisted.owned = [
      pet({ form: '本来的样子' }),
      pet({ gameId: 3025, name: '喵呜', form: '本来的样子' }),
    ];
    setup();
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 2 / 674');
    openFilterPage();
    const ownedTab = screen.getByTestId('pokedex-owned-owned');

    fireEvent.click(ownedTab);
    expect(ownedTab).toHaveAttribute('aria-pressed', 'true');
    expect(doneText()).toBe('查看 2 条结果');
    doneFilterPage();
    expect(cardKeys()).toEqual(['pet_000001', 'pet_000022']);
    for (const item of cards()) expect(item.textContent).toContain('已拥有');
    expect(screen.queryByTestId('pokedex-load-more')).toBeNull();

    openFilterPage();
    expect(screen.getByTestId('pokedex-owned-owned')).toHaveAttribute('aria-pressed', 'true');
    const unownedTab2 = screen.getByTestId('pokedex-owned-unowned');
    fireEvent.click(unownedTab2);
    expect(unownedTab2).toHaveAttribute('aria-pressed', 'true');
    expect(doneText()).toBe('查看 672 条结果');
    doneFilterPage();
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).not.toContain('已拥有');
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 624');

    pickOwned('all');
    doneFilterPage();
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
    expect(card('pet_000001')).toHaveTextContent('已拥有 ×1');
    expect(card('pet_000715')).toHaveTextContent('未拥有');
  });

  test('S1-7 高级筛选：折叠默认隐藏，展开后仅阶数；性格独立瓦片单选并与阶数 AND；清空高级筛选只清阶数', () => {
    setup();
    openFilterPage();
    expect(screen.queryByTestId('pokedex-advanced-panel')).toBeNull();
    const toggle = screen.getByTestId('pokedex-advanced-toggle');
    expect(toggle).toHaveTextContent('已选 0');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('pokedex-advanced-panel')).toBeTruthy();
    // 性格已移出高级面板：不再渲染为 chips
    expect(screen.queryByTestId('pokedex-nature-all')).toBeNull();
    expect(screen.queryByTestId('pokedex-nature-踏实')).toBeNull();
    expect(screen.queryByTestId('pokedex-nature-开朗')).toBeNull();

    const stage1 = screen.getByTestId('pokedex-stage-1');
    fireEvent.click(stage1);
    expect(stage1).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveTextContent('已选 1');
    expect(doneText()).toBe('查看 242 条结果');
    doneFilterPage();
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).toContain('1阶');
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 194');

    // 性格来自独立 FilterAccordion 瓦片（4 列浮窗）
    openFilterPage();
    const natureTile = screen.getByTestId('filter-tile-nature');
    expect(natureTile).toHaveTextContent('不限');
    const naturePanel = openNaturePanel();
    expect(naturePanel.querySelector('.grid')?.className).toContain('grid-cols-4');
    const steady = screen.getByTestId('filter-opt-nature-踏实');
    fireEvent.click(steady);
    expect(steady).toHaveAttribute('aria-pressed', 'true');
    expect(natureTile).toHaveTextContent('踏实');
    expect(natureTile).not.toHaveTextContent('不限');
    // 性格不再计入「更多筛选」的已选数
    expect(screen.getByTestId('pokedex-advanced-toggle')).toHaveTextContent('已选 1');
    const expected = filterPokedex(POKEDEX_ENTRIES, {
      query: '',
      type: null,
      eggGroup: null,
      owned: 'all',
      stage: 1,
      nature: '踏实',
    }, () => 0);
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.length).toBeLessThan(242);
    expect(doneText()).toBe(`查看 ${expected.length} 条结果`);
    doneFilterPage();
    expect(shownPlusRemaining()).toBe(expected.length);

    // 再点一次性格取消单项 → 回到 1 阶的 242 条
    openFilterPage();
    openNaturePanel();
    const steadyAgain = screen.getByTestId('filter-opt-nature-踏实');
    fireEvent.click(steadyAgain);
    expect(steadyAgain).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('不限');
    expect(screen.getByTestId('pokedex-advanced-toggle')).toHaveTextContent('已选 1');
    doneFilterPage();
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 194');

    // 收起高级面板后阶数仍生效
    openFilterPage();
    fireEvent.click(screen.getByTestId('pokedex-advanced-toggle'));
    expect(screen.queryByTestId('pokedex-advanced-panel')).toBeNull();
    doneFilterPage();
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 194');

    // 重新展开，取消阶数 → 已选 0
    openFilterPage();
    const toggleAfter = screen.getByTestId('pokedex-advanced-toggle');
    fireEvent.click(toggleAfter);
    fireEvent.click(screen.getByTestId('pokedex-stage-1'));
    expect(toggleAfter).toHaveTextContent('已选 0');
    // 只选性格：数量与领域层一致，高级计数仍为 0
    chooseNatureOption('踏实');
    expect(screen.getByTestId('pokedex-advanced-toggle')).toHaveTextContent('已选 0');
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('踏实');
    const natureExpected = filterPokedex(POKEDEX_ENTRIES, {
      query: '',
      type: null,
      eggGroup: null,
      owned: 'all',
      stage: null,
      nature: '踏实',
    }, () => 0);
    expect(natureExpected.length).toBeGreaterThanOrEqual(48);
    expect(doneText()).toBe(`查看 ${natureExpected.length} 条结果`);
    doneFilterPage();
    expect(shownPlusRemaining()).toBe(natureExpected.length);

    // 阶数 + 性格同时存在时，清空高级筛选只清阶数，性格仍保留
    openFilterPage();
    fireEvent.click(screen.getByTestId('pokedex-stage-1'));
    expect(screen.getByTestId('pokedex-advanced-toggle')).toHaveTextContent('已选 1');
    expect(doneText()).not.toBe(`查看 ${natureExpected.length} 条结果`);
    doneFilterPage();
    expect(shownPlusRemaining()).toBeLessThan(natureExpected.length);
    openFilterPage();
    fireEvent.click(screen.getByTestId('pokedex-advanced-clear'));
    expect(screen.getByTestId('pokedex-stage-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-advanced-toggle')).toHaveTextContent('已选 0');
    expect(openNaturePanel()).toBeTruthy();
    expect(screen.getByTestId('filter-opt-nature-踏实')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('踏实');
    expect(doneText()).toBe(`查看 ${natureExpected.length} 条结果`);
    doneFilterPage();
    expect(shownPlusRemaining()).toBe(natureExpected.length);

    // 性格用瓦片浮窗的「清除」取消 → 回到全量 626
    openFilterPage();
    openNaturePanel();
    fireEvent.click(screen.getByTestId('filter-clear-nature'));
    expect(screen.getByTestId('filter-opt-nature-踏实')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('不限');
    expect(doneText()).toBe('查看 674 条结果');
    doneFilterPage();
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
  });

  test('S1-8 详情页：身份 / 能力 / 繁殖 / 生态 / 署名 全字段', () => {
    hoisted.owned = [pet({ form: '本来的样子' })];
    const { onNavigate } = setup();
    fireEvent.click(card('pet_000001'));
    const detail = screen.getByTestId('pokedex-detail');
    expect(screen.queryByTestId('pokedex-list')).toBeNull();
    expect(onNavigate).not.toHaveBeenCalled();

    const tag = (id: string) => within(detail).getByTestId(id);
    expect(detail).toHaveTextContent('喵喵');
    expect(detail).toHaveTextContent('#002');
    expect(detail).toHaveTextContent('本来的样子');
    expect(detail).toHaveTextContent('草系');
    expect(detail).toHaveTextContent('1阶');
    expect(detail).toHaveTextContent('已拥有 ×1');
    expect(detail).toHaveTextContent('猫咪类精灵');

    // 六维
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

    // 性格推荐（普通与孵蛋分开）
    expect(tag('pokedex-recommended-natures')).toHaveTextContent('踏实');
    expect(tag('pokedex-recommended-natures')).not.toHaveTextContent('开朗');
    expect(tag('pokedex-recommended-natures')).not.toHaveTextContent('急躁');
    // 孵蛋推荐性格来自 catalog 的产品设定覆盖（蛋 3001：急躁/开朗/踏实）
    expect(tag('pokedex-egg-recommended-natures')).toHaveTextContent('急躁');
    expect(tag('pokedex-egg-recommended-natures')).toHaveTextContent('踏实');
    expect(tag('pokedex-egg-recommended-natures')).toHaveTextContent('开朗');

    // 繁殖
    expect(tag('pokedex-egg-groups')).toHaveTextContent('动物组');
    expect(tag('pokedex-egg-groups')).toHaveTextContent('拟人组');
    expect(tag('pokedex-gender-ratio')).toHaveTextContent('公');
    expect(tag('pokedex-gender-ratio')).toHaveTextContent('50%');
    expect(tag('pokedex-gender-ratio')).toHaveTextContent('母');
    const genderText = tag('pokedex-gender-ratio').textContent ?? '';
    expect(genderText.match(/50%/g)).toHaveLength(2);
    const eggSize = tag('pokedex-egg-size').textContent ?? '';
    for (const value of ['1267', '1278', '1829', '1840']) expect(eggSize).toContain(value);
    expect(eggSize).not.toContain('暂无收录');
    const bodySize = tag('pokedex-body-size').textContent ?? '';
    expect(bodySize).toContain('3.639');
    expect(bodySize).toContain('4.581');
    const heightSize = tag('pokedex-height-size').textContent ?? '';
    expect(heightSize).toContain('0.53');
    expect(heightSize).toContain('0.75');

    // 生态
    expect(tag('pokedex-description')).toHaveTextContent('喜欢阳光');
    expect(tag('pokedex-ecology-fruits')).toHaveTextContent('喵喵的果实');
    expect(tag('pokedex-ecology-fruits')).toHaveTextContent('观察其花纹');
    expect(tag('pokedex-ecology-fruits')).toHaveTextContent('风眠省魔法手册第一章必修课程');
    expect(tag('pokedex-ecology-eggs')).toHaveTextContent('喵喵的蛋');
    expect(tag('pokedex-ecology-eggs')).toHaveTextContent('重逢契约');
    const activities = tag('pokedex-ecology-activities').textContent ?? '';
    expect(activities).toContain('重逢契约-S2赛季回流活动');
    expect(activities).toContain('2026-05-21 ~ 2026-07-31');
    expect(activities).toContain('回归精灵自选蛋');

    // 动作按钮存在
    expect(tag('pokedex-go-nest')).toHaveTextContent('去配窝');
    expect(tag('pokedex-go-groups')).toHaveTextContent('看能换什么');

    // 署名
    const attribution = tag('pokedex-attribution');
    expect(attribution).toHaveTextContent('洛克王国：世界 Wiki');
    expect(attribution).toHaveTextContent('CC BY-SA 4.0');
    const link = within(attribution).getByRole('link');
    expect(link).toHaveAttribute('href', 'https://wiki.biligame.com/nrc/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel') ?? '').toContain('noreferrer');
  });

  test('S1-9 详情动作：去配窝 → dashboard；看能换什么 → groups', () => {
    const { onNavigate } = setup();
    fireEvent.click(card('pet_000004'));
    fireEvent.click(screen.getByTestId('pokedex-go-nest'));
    expect(onNavigate).toHaveBeenLastCalledWith({ type: 'tab', page: 'dashboard' });
    fireEvent.click(screen.getByTestId('pokedex-go-groups'));
    expect(onNavigate).toHaveBeenLastCalledWith({ type: 'tab', page: 'groups' });
    expect(onNavigate).toHaveBeenCalledTimes(2);
  });

  test('S1-10 分页：48 起步，加载更多每次 +48，直到 674 全部可见且无重复', () => {
    setup();
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
    fireEvent.click(screen.getByTestId('pokedex-load-more'));
    expect(cards()).toHaveLength(96);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 578');
    let guard = 0;
    while (screen.queryByTestId('pokedex-load-more') && guard < 20) {
      fireEvent.click(screen.getByTestId('pokedex-load-more') as HTMLElement);
      guard += 1;
    }
    expect(guard).toBeLessThan(20);
    expect(screen.queryByTestId('pokedex-load-more')).toBeNull();
    expect(cards()).toHaveLength(674);
    expect(new Set(cardKeys()).size).toBe(674);
    // 列表底部署名
    expect(screen.getByTestId('pokedex-attribution')).toHaveTextContent('洛克王国：世界 Wiki');
    expect(screen.getByTestId('pokedex-attribution')).toHaveTextContent('CC BY-SA 4.0');
    // 筛选变化重置到首屏 48
    typeQuery('喵');
    expect(doneText()).toBe('查看 5 条结果');
    doneFilterPage();
    expect(cards()).toHaveLength(5);
    openFilterPage();
    fireEvent.click(screen.getByTestId('pokedex-search-clear'));
    doneFilterPage();
    expect(cards()).toHaveLength(48);
  });

  test('S1-11 详情缺数据：无蛋尺寸 / 无生态的迪莫 → 各分区显示「暂无收录」而不是崩溃', () => {
    setup();
    typeQuery('迪莫');
    doneFilterPage();
    expect(card('pet_000004')).toBeTruthy();
    fireEvent.click(card('pet_000004'));
    const detail = screen.getByTestId('pokedex-detail');
    expect(detail).toHaveTextContent('迪莫');
    expect(within(detail).getByTestId('pokedex-egg-size')).toHaveTextContent('暂无收录');
    expect(within(detail).getByTestId('pokedex-ecology-fruits')).toHaveTextContent('暂无收录');
    expect(within(detail).getByTestId('pokedex-ecology-eggs')).toHaveTextContent('暂无收录');
    expect(within(detail).getByTestId('pokedex-ecology-activities')).toHaveTextContent('暂无收录');
    expect(within(detail).getByTestId('pokedex-description')).toHaveTextContent('勇气的故事');
    expect(within(detail).getByTestId('pokedex-gender-ratio')).not.toHaveTextContent('暂无收录');
    expect(within(detail).getByTestId('pokedex-egg-groups')).not.toHaveTextContent('暂无收录');
    expect(within(detail).getByTestId('pokedex-go-nest')).toBeTruthy();
  });
});

describe('筛选区瓦片（系别带图标去系字 / 蛋组 / 性格复用）', () => {
  test('S1-12 系别单选：选第二个替换第一个；再点已选取消 → 全部；清除 → 全部', () => {
    setup();
    chooseTypeOption('草系');
    let tile = screen.getByTestId('pokedex-type-filter');
    expect(tile.textContent).toContain('草');
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'true');

    chooseTypeOption('水系');
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pokedex-type-option-水系')).toHaveAttribute('aria-pressed', 'true');
    tile = screen.getByTestId('pokedex-type-filter');
    expect(tile.textContent).toContain('水');
    expect(tile.textContent).not.toContain('草');
    expect(within(tile).getByTestId('pokedex-type-icon-水系')).toBeTruthy();
    expect(within(tile).queryByTestId('pokedex-type-icon-草系')).toBeNull();
    const pressed = within(screen.getByTestId('pokedex-type-options'))
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-pressed') === 'true');
    expect(pressed).toHaveLength(1);
    expect(pressed[0]).toBe(screen.getByTestId('pokedex-type-option-水系'));
    const waterExpected = filterPokedex(POKEDEX_ENTRIES, {
      query: '',
      type: '水系',
      eggGroup: null,
      owned: 'all',
      stage: null,
      nature: null,
    }, () => 0);
    expect(waterExpected.length).toBeGreaterThan(0);
    expect(doneText()).toBe(`查看 ${waterExpected.length} 条结果`);
    doneFilterPage();
    expect(shownPlusRemaining()).toBe(waterExpected.length);

    // 再点已选项 → 取消回全部
    chooseTypeOption('水系');
    expect(screen.getByTestId('pokedex-type-option-水系')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pokedex-type-option-all')).toHaveAttribute('aria-pressed', 'true');
    tile = screen.getByTestId('pokedex-type-filter');
    expect(tile.textContent).toContain('全部系别');
    expect(within(tile).queryByTestId(/^pokedex-type-icon-/)).toBeNull();
    expect(doneText()).toBe('查看 674 条结果');
    doneFilterPage();
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');

    // 浮窗「清除」按钮也回到全部
    chooseTypeOption('光系');
    tile = screen.getByTestId('pokedex-type-filter');
    expect(tile.textContent).toContain('光');
    const panel = openTypePanel();
    fireEvent.click(within(panel).getByRole('button', { name: '清除' }));
    expect(screen.getByTestId('pokedex-type-option-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-type-filter').textContent).toContain('全部系别');
    expect(within(screen.getByTestId('pokedex-type-filter')).queryByTestId(/^pokedex-type-icon-/)).toBeNull();
  });

  test('S1-13 蛋组单选：选第二个替换第一个；再点取消；清除 → 全部', () => {
    setup();
    const groups = POKEDEX_EGG_GROUPS;
    expect(groups.length).toBeGreaterThanOrEqual(2);
    const first = groups[0];
    const second = groups[1];
    chooseEggOption(String(first.id));
    expect(screen.getByTestId(`pokedex-egg-option-${first.id}`)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain(first.name);

    chooseEggOption(String(second.id));
    expect(screen.getByTestId(`pokedex-egg-option-${first.id}`)).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId(`pokedex-egg-option-${second.id}`)).toHaveAttribute('aria-pressed', 'true');
    const tile = screen.getByTestId('pokedex-egg-filter');
    expect(tile.textContent).toContain(second.name);
    expect(tile.textContent).not.toContain(first.name);
    const pressed = within(screen.getByTestId('pokedex-egg-options'))
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-pressed') === 'true');
    expect(pressed).toHaveLength(1);
    expect(pressed[0]).toBe(screen.getByTestId(`pokedex-egg-option-${second.id}`));
    const expected = filterPokedex(POKEDEX_ENTRIES, {
      query: '',
      type: null,
      eggGroup: second.id,
      owned: 'all',
      stage: null,
      nature: null,
    }, () => 0);
    expect(expected.length).toBeGreaterThan(0);
    expect(doneText()).toBe(`查看 ${expected.length} 条结果`);
    doneFilterPage();
    expect(shownPlusRemaining()).toBe(expected.length);

    // 再点已选项 → 取消
    chooseEggOption(String(second.id));
    expect(screen.getByTestId('pokedex-egg-option-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId(`pokedex-egg-option-${second.id}`)).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain('全部蛋组');
    expect(doneText()).toBe('查看 674 条结果');
    doneFilterPage();
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');

    // 浮窗「清除」按钮
    chooseEggOption(String(first.id));
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain(first.name);
    const panel = openEggPanel();
    fireEvent.click(within(panel).getByRole('button', { name: '清除' }));
    expect(screen.getByTestId('pokedex-egg-option-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain('全部蛋组');
  });

  test('S1-14 性格单选：替换与取消、清除；瓦片摘要与浮窗选中态同步', () => {
    setup();
    openFilterPage();
    const tile = screen.getByTestId('filter-tile-nature');
    const panel = openNaturePanel();
    expect(panel.querySelector('.grid')?.className).toContain('grid-cols-4');
    expect(tile).toHaveTextContent('不限');

    chooseNatureOption('踏实');
    expect(screen.getByTestId('filter-opt-nature-踏实')).toHaveAttribute('aria-pressed', 'true');
    expect(tile).toHaveTextContent('踏实');
    expect(tile).not.toHaveTextContent('不限');

    // 选另一个性格 → 替换，不会同时选中两个
    const secondNature = POKEDEX_NATURES.find((n) => n !== '踏实')!;
    expect(secondNature).toBeTruthy();
    chooseNatureOption(secondNature);
    expect(screen.getByTestId('filter-opt-nature-踏实')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId(`filter-opt-nature-${secondNature}`)).toHaveAttribute('aria-pressed', 'true');
    expect(tile).toHaveTextContent(secondNature);
    const pressed = within(screen.getByTestId('filter-panel-nature'))
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-pressed') === 'true');
    expect(pressed).toHaveLength(1);
    expect(pressed[0]).toBe(screen.getByTestId(`filter-opt-nature-${secondNature}`));

    // 再点已选 → 取消
    chooseNatureOption(secondNature);
    expect(screen.getByTestId(`filter-opt-nature-${secondNature}`)).toHaveAttribute('aria-pressed', 'false');
    expect(tile).toHaveTextContent('不限');

    // 清除按钮
    chooseNatureOption('踏实');
    expect(tile).toHaveTextContent('踏实');
    fireEvent.click(openNaturePanel().querySelector('[data-testid="filter-clear-nature"]') as HTMLElement);
    expect(screen.getByTestId('filter-opt-nature-踏实')).toHaveAttribute('aria-pressed', 'false');
    expect(tile).toHaveTextContent('不限');
  });

  test('S1-15 拥有 + 系别 + 蛋组 + 阶数 + 性格 AND：命中数与领域层一致', () => {
    hoisted.owned = [pet({ form: '本来的样子' })];
    setup();
    const entry = POKEDEX_ENTRIES.find((e) => e.key === 'pet_000001');
    expect(entry).toBeTruthy();
    const eggGroupId = entry!.eggGroups[0];
    const groupName = POKEDEX_EGG_GROUPS.find((g) => g.id === eggGroupId)!.name;

    openFilterPage();
    fireEvent.click(screen.getByTestId('pokedex-owned-owned'));
    chooseTypeOption('草系');
    chooseEggOption(String(eggGroupId));
    chooseNatureOption('踏实');
    fireEvent.click(screen.getByTestId('pokedex-advanced-toggle'));
    fireEvent.click(screen.getByTestId('pokedex-stage-1'));

    // 瓦片摘要显示每个维度当前选择
    expect(screen.getByTestId('pokedex-type-filter').textContent).toContain('草');
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain(groupName);
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('踏实');
    expect(screen.getByTestId('pokedex-advanced-toggle')).toHaveTextContent('已选 1');

    const expected = filterPokedex(POKEDEX_ENTRIES, {
      query: '',
      type: '草系',
      eggGroup: eggGroupId,
      owned: 'owned',
      stage: 1,
      nature: '踏实',
    }, (key) => (key === 'pet_000001' ? 1 : 0));
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.map((e) => e.key)).toContain('pet_000001');
    expect(doneText()).toBe(`查看 ${expected.length} 条结果`);
    doneFilterPage();
    expect(shownPlusRemaining()).toBe(expected.length);
    expect(cards()).toHaveLength(expected.length);
    for (const item of cards()) {
      expect(item.textContent).toContain('草系');
      expect(item.textContent).toContain(groupName);
      expect(item.textContent).toContain('1阶');
      expect(item.textContent).toContain('已拥有');
    }
  });

  test('S1-16 清除全部筛选：三枚瓦片回空态摘要与选项取消，恢复全量 626', () => {
    setup();
    openFilterPage();
    chooseTypeOption('草系');
    chooseEggOption('2');
    chooseNatureOption('踏实');
    fireEvent.click(screen.getByTestId('pokedex-advanced-toggle'));
    fireEvent.click(screen.getByTestId('pokedex-stage-1'));
    // 无拥有数据时选「已拥有」→ 空态，出现清除筛选按钮
    fireEvent.click(screen.getByTestId('pokedex-owned-owned'));
    expect(doneText()).toBe('查看 0 条结果');
    doneFilterPage();
    expect(screen.getByTestId('pokedex-empty')).toBeTruthy();
    fireEvent.click(screen.getByTestId('pokedex-clear-filters'));

    expect(screen.queryByTestId('pokedex-empty')).toBeNull();
    openFilterPage();
    const typeTile = screen.getByTestId('pokedex-type-filter');
    expect(typeTile.textContent).toContain('全部系别');
    expect(within(typeTile).queryByTestId(/^pokedex-type-icon-/)).toBeNull();
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain('全部蛋组');
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('不限');
    expect(screen.getByTestId('pokedex-owned-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-advanced-toggle')).toHaveTextContent('已选 0');
    expect(screen.getByTestId('pokedex-stage-all')).toHaveAttribute('aria-pressed', 'true');

    expect(openTypePanel()).toBeTruthy();
    expect(screen.getByTestId('pokedex-type-option-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'false');
    expect(openEggPanel()).toBeTruthy();
    expect(screen.getByTestId('pokedex-egg-option-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-egg-option-2')).toHaveAttribute('aria-pressed', 'false');
    expect(openNaturePanel()).toBeTruthy();
    expect(screen.getByTestId('filter-opt-nature-踏实')).toHaveAttribute('aria-pressed', 'false');
    doneFilterPage();
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
  });

  test('S1-17 详情返回后：三枚瓦片摘要与浮窗选项选中态保持', () => {
    const { onNavigate } = setup();
    const entry = POKEDEX_ENTRIES.find((e) => e.key === 'pet_000001')!;
    const eggGroupId = entry.eggGroups[0];
    const groupName = POKEDEX_EGG_GROUPS.find((g) => g.id === eggGroupId)!.name;
    typeQuery('喵');
    chooseTypeOption('草系');
    chooseEggOption(String(eggGroupId));
    chooseNatureOption('踏实');
    const expected = filterPokedex(POKEDEX_ENTRIES, {
      query: '喵',
      type: '草系',
      eggGroup: eggGroupId,
      owned: 'all',
      stage: null,
      nature: '踏实',
    }, () => 0);
    expect(expected.map((e) => e.key)).toContain('pet_000001');
    expect(doneText()).toBe(`查看 ${expected.length} 条结果`);
    doneFilterPage();
    expect(cards().map((el) => el.getAttribute('data-testid'))).toEqual(
      expected.map((e) => `pokedex-card-${e.key}`),
    );

    fireEvent.click(card('pet_000001'));
    expect(screen.getByTestId('pokedex-detail')).toBeTruthy();
    fireEvent.click(screen.getByTestId('pokedex-detail-back'));

    // 详情返回后回到列表主界面（筛选页不会自动打开），无浮窗残留
    expect(screen.queryByTestId('pokedex-filter-page')).toBeNull();
    expect(screen.queryByTestId('pokedex-type-options')).toBeNull();
    expect(screen.queryByTestId('pokedex-egg-options')).toBeNull();
    expect(screen.queryByTestId('filter-panel-nature')).toBeNull();
    openFilterPage();
    const typeTile = screen.getByTestId('pokedex-type-filter');
    expect(typeTile.textContent).toContain('草');
    expect(typeTile.textContent).not.toContain('系');
    expect(within(typeTile).getByTestId('pokedex-type-icon-草系')).toBeTruthy();
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain(groupName);
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('踏实');
    // 返回后浮窗默认收起，重新打开时选中态仍保留
    expect(screen.queryByTestId('pokedex-type-options')).toBeNull();
    expect(screen.queryByTestId('pokedex-egg-options')).toBeNull();
    expect(screen.queryByTestId('filter-panel-nature')).toBeNull();
    expect(openTypePanel()).toBeTruthy();
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'true');
    expect(openEggPanel()).toBeTruthy();
    expect(screen.getByTestId(`pokedex-egg-option-${eggGroupId}`)).toHaveAttribute('aria-pressed', 'true');
    expect(openNaturePanel()).toBeTruthy();
    expect(screen.getByTestId('filter-opt-nature-踏实')).toHaveAttribute('aria-pressed', 'true');
    doneFilterPage();
    expect(cards().map((el) => el.getAttribute('data-testid'))).toEqual(
      expected.map((e) => `pokedex-card-${e.key}`),
    );
    expect(onNavigate).not.toHaveBeenCalled();
  });

  test('S1-18 浮窗点外关闭：系别 / 蛋组 / 性格', async () => {
    setup();
    openFilterPage();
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

    fireEvent.click(screen.getByTestId('filter-tile-nature'));
    expect(screen.getByTestId('filter-panel-nature')).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('filter-panel-nature')).toBeNull();
    expect(screen.getByTestId('filter-tile-nature')).toHaveAttribute('aria-expanded', 'false');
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
      { query: '', type: null, eggGroup: null, owned: 'all', stage: null, nature: null, ...patch },
      () => 0,
    );

  test('S1-19 默认展开：按钮 aria-pressed=false「折叠其他形态（178）」，全量 48+626，异形态可见', () => {
    setup();
    const toggle = screen.getByTestId('pokedex-forms-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(toggle).toHaveTextContent('折叠其他形态');
    expect(toggle).toHaveTextContent('（178）');
    expect(shownPlusRemaining()).toBe(674);
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
    const keys = cardKeys();
    expect(keys).toContain('pet_000004');
    expect(card('pet_000004')).toHaveTextContent('迪莫');
    expect(card('pet_000558')).toHaveTextContent('圣光迪莫');
    for (const hiddenKey of ['pet_000559', 'pet_000560', 'pet_000561', 'pet_000717', 'pet_000536', 'pet_000033']) {
      expect(keys).toContain(hiddenKey);
    }
    // 178 = 674 − 按编号去重后的 canonical 496
    const canonical = dedupeByNumber(POKEDEX_ENTRIES);
    expect(canonical).toHaveLength(496);
    expect(POKEDEX_ENTRIES.length - canonical.length).toBe(178);
  });

  test('S1-20 点击折叠：aria-pressed=true「展开其他形态（178）」，首屏 48/剩余 448/总数 496，同编号只留第一项', () => {
    setup();
    const toggle = screen.getByTestId('pokedex-forms-toggle');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveTextContent('展开其他形态');
    expect(toggle).toHaveTextContent('（178）');
    const canonical = dedupeByNumber(POKEDEX_ENTRIES);
    const canonicalKeys = canonical.map((entry) => entry.key);
    expect(canonical).toHaveLength(496);
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 448');
    expect(shownPlusRemaining()).toBe(496);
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

    // 加载更多基于折叠后的列表：96 张、剩余 400
    fireEvent.click(screen.getByTestId('pokedex-load-more'));
    expect(cardKeys()).toEqual(canonicalKeys.slice(0, 96));
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 400');
    // 进度口径不变
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 674');
  });

  test('S1-21 再点展开：恢复 48+626 与异形态；切换折叠重置于首屏 48；筛选项变化也重置于 48', () => {
    setup();
    const toggle = screen.getByTestId('pokedex-forms-toggle');
    fireEvent.click(toggle);
    fireEvent.click(screen.getByTestId('pokedex-load-more'));
    expect(cards()).toHaveLength(96);

    // 98 张后再折叠 → visibleCount 重置，首屏 48
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(toggle).toHaveTextContent('折叠其他形态');
    expect(toggle).toHaveTextContent('（178）');
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
    expect(shownPlusRemaining()).toBe(674);
    expect(card('pet_000558')).toHaveTextContent('圣光迪莫');
    expect(card('pet_000033')).toHaveTextContent('紧实的样子');
    expect(card('pet_000717')).toHaveTextContent('陪伴阿布的样子');

    // 折叠 → 加载更多 96 → 修改筛选项 → 重置首屏 48（草系去重后 64 条，剩余 16）
    fireEvent.click(toggle);
    fireEvent.click(screen.getByTestId('pokedex-load-more'));
    expect(cards()).toHaveLength(96);
    chooseTypeOption('草系');
    expect(doneText()).toBe('查看 64 条结果');
    doneFilterPage();
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 16');
  });

  test('S1-22 折叠 + 草系：先领域过滤再按编号去重；圣草迪莫保留，数量与独立计算一致', () => {
    setup();
    fireEvent.click(screen.getByTestId('pokedex-forms-toggle'));
    chooseTypeOption('草系');
    expect(doneText()).toBe('查看 64 条结果');
    doneFilterPage();
    const toggle = screen.getByTestId('pokedex-forms-toggle');
    const grass = defaultFiltered({ type: '草系' });
    const deduped = dedupeByNumber(grass);
    expect(grass).toHaveLength(95);
    expect(deduped).toHaveLength(64);
    expect(grass.length - deduped.length).toBe(31);
    // 当前筛选中可折叠数为 31，按钮文案实时更新
    expect(toggle).toHaveTextContent('展开其他形态');
    expect(toggle).toHaveTextContent('（31）');
    expect(shownPlusRemaining()).toBe(64);
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 16');
    expect(cardKeys()).toEqual(deduped.slice(0, 48).map((entry) => entry.key));
    // 草系筛选后 001 只剩圣草迪莫 → 它是该编号第一条，折叠后必须保留；普通迪莫不是草系不出现
    expect(card('pet_000559')).toHaveTextContent('圣草迪莫');
    expect(screen.queryByTestId('pokedex-card-pet_000004')).toBeNull();
    expect(screen.queryByTestId('pokedex-card-pet_000558')).toBeNull();
    for (const item of cards()) expect(item.textContent).toContain('草系');

    // 加载更多后覆盖全部 64 条，与独立计算逐项一致
    fireEvent.click(screen.getByTestId('pokedex-load-more'));
    expect(cardKeys()).toEqual(deduped.map((entry) => entry.key));
    expect(screen.queryByTestId('pokedex-load-more')).toBeNull();
  });

  test('S1-23 折叠状态下搜索仍命中异形态：搜「圣光迪莫」显示 pet_000558，可折叠数归零', () => {
    setup();
    fireEvent.click(screen.getByTestId('pokedex-forms-toggle'));
    typeQuery('圣光迪莫');
    expect(doneText()).toBe('查看 1 条结果');
    doneFilterPage();
    let toggle = screen.getByTestId('pokedex-forms-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveTextContent('展开其他形态');
    expect(toggle).not.toHaveTextContent('178');
    expect(cards()).toHaveLength(1);
    expect(card('pet_000558')).toHaveTextContent('圣光迪莫');
    expect(card('pet_000558')).toHaveTextContent('光系');
    expect(screen.queryByTestId('pokedex-load-more')).toBeNull();

    // 搜「迪莫」：领域命中 5 条（迪莫 + 4 首领形态）→ 折叠后只剩原始顺序第一条 迪莫
    typeQuery('迪莫');
    expect(doneText()).toBe('查看 1 条结果');
    doneFilterPage();
    toggle = screen.getByTestId('pokedex-forms-toggle');
    expect(defaultFiltered({ query: '迪莫' })).toHaveLength(5);
    expect(cards()).toHaveLength(1);
    expect(card('pet_000004')).toHaveTextContent('迪莫');
    expect(toggle).toHaveTextContent('展开其他形态');
    expect(toggle).toHaveTextContent('（4）');

    // 清空搜索词 → 折叠仍保持，回到 496
    typeQuery('');
    expect(doneText()).toBe('查看 496 条结果');
    doneFilterPage();
    toggle = screen.getByTestId('pokedex-forms-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(shownPlusRemaining()).toBe(496);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 448');
  });

  test('S1-24 拥有状态 + 折叠：筛选与折叠叠加，折叠状态保持', () => {
    hoisted.owned = [pet({ form: '本来的样子' })];
    setup();
    fireEvent.click(screen.getByTestId('pokedex-forms-toggle'));
    pickOwned('owned');
    expect(doneText()).toBe('查看 1 条结果');
    doneFilterPage();
    let toggle = screen.getByTestId('pokedex-forms-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveTextContent('展开其他形态');
    expect(cardKeys()).toEqual(['pet_000001']);
    expect(card('pet_000001')).toHaveTextContent('已拥有 ×1');
    expect(screen.queryByTestId('pokedex-load-more')).toBeNull();

    // 切到未拥有：领域未拥有 673 条（002 组只剩 pet_000715，仍占一个展示位）→ 折叠后仍 496 条（首屏 48 + 剩余 448）
    pickOwned('unowned');
    expect(doneText()).toBe('查看 496 条结果');
    doneFilterPage();
    toggle = screen.getByTestId('pokedex-forms-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(shownPlusRemaining()).toBe(496);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 448');
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).not.toContain('已拥有');

    // 切回全部：折叠状态仍保持
    pickOwned('all');
    doneFilterPage();
    toggle = screen.getByTestId('pokedex-forms-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(shownPlusRemaining()).toBe(496);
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
    expect(backToggle).toHaveTextContent('（178）');
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 448');
    expect(shownPlusRemaining()).toBe(496);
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
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 1 / 674');
    expect(card('pet_000001')).toHaveTextContent('未拥有');
    expect(card('pet_000022')).toHaveTextContent('已拥有 ×1');
  });

  test('反向-1b 账号全部被排除后进度回到 0，所有卡未拥有', () => {
    hoisted.owned = [pet({ form: '本来的样子', account: '账号乙' })];
    hoisted.excluded = new Set(['账号乙']);
    setup();
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 674');
    expect(card('pet_000001')).toHaveTextContent('未拥有');
  });

  test('反向-2 多重条件无结果 → 清除筛选 一次清空搜索词、三枚瓦片与高级筛选并恢复 674', () => {
    setup();
    typeQuery('zzz不存在');
    chooseTypeOption('草系');
    chooseEggOption('2');
    chooseNatureOption('踏实');
    fireEvent.click(screen.getByTestId('pokedex-advanced-toggle'));
    fireEvent.click(screen.getByTestId('pokedex-stage-1'));
    expect(doneText()).toBe('查看 0 条结果');
    doneFilterPage();
    expect(cards()).toHaveLength(0);
    expect(screen.getByTestId('pokedex-empty')).toBeTruthy();
    openFilterPage();
    expect(screen.getByTestId('pokedex-advanced-toggle')).toHaveTextContent('已选 1');
    doneFilterPage();

    fireEvent.click(screen.getByTestId('pokedex-clear-filters'));
    expect(screen.queryByTestId('pokedex-empty')).toBeNull();
    openFilterPage();
    expect(search()).toHaveValue('');
    expect(screen.queryByTestId('pokedex-search-clear')).toBeNull();
    const typeTile = screen.getByTestId('pokedex-type-filter');
    expect(typeTile.textContent).toContain('全部系别');
    expect(typeTile.textContent).not.toContain('草');
    expect(within(typeTile).queryByTestId(/^pokedex-type-icon-/)).toBeNull();
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain('全部蛋组');
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('不限');
    expect(openTypePanel()).toBeTruthy();
    expect(screen.getByTestId('pokedex-type-option-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'false');
    expect(openEggPanel()).toBeTruthy();
    expect(screen.getByTestId('pokedex-egg-option-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-egg-option-2')).toHaveAttribute('aria-pressed', 'false');
    expect(openNaturePanel()).toBeTruthy();
    expect(screen.getByTestId('filter-opt-nature-踏实')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pokedex-owned-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-advanced-toggle')).toHaveTextContent('已选 0');
    expect(screen.getByTestId('pokedex-stage-1')).toHaveAttribute('aria-pressed', 'false');
    doneFilterPage();
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
    expect(card('pet_000004')).toHaveTextContent('未拥有');
  });

  test('反向-3 已拥有但库里没有 → 空态与 0 条，进度不变；清除筛选恢复列表', () => {
    setup();
    openFilterPage();
    fireEvent.click(screen.getByTestId('pokedex-owned-owned'));
    expect(doneText()).toBe('查看 0 条结果');
    doneFilterPage();
    expect(cards()).toHaveLength(0);
    expect(screen.getByTestId('pokedex-empty')).toHaveTextContent('没有符合条件的精灵');
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 674');
    fireEvent.click(screen.getByTestId('pokedex-clear-filters'));
    expect(cards()).toHaveLength(48);
    openFilterPage();
    expect(screen.getByTestId('pokedex-owned-all')).toHaveAttribute('aria-pressed', 'true');
    doneFilterPage();
  });

  test('反向-4 打开详情再返回：搜索词、系别单选、性格瓦片、高级筛选、分页位置全部保留', () => {
    const { onNavigate } = setup();
    fireEvent.click(screen.getByTestId('pokedex-load-more'));
    expect(cards()).toHaveLength(96);

    typeQuery('喵');
    chooseTypeOption('草系');
    chooseNatureOption('踏实');
    fireEvent.click(screen.getByTestId('pokedex-advanced-toggle'));
    fireEvent.click(screen.getByTestId('pokedex-stage-1'));
    const expected = filterPokedex(POKEDEX_ENTRIES, {
      query: '喵',
      type: '草系',
      eggGroup: null,
      owned: 'all',
      stage: 1,
      nature: '踏实',
    }, () => 0);
    expect(doneText()).toBe(`查看 ${expected.length} 条结果`);
    doneFilterPage();
    expect(cards().length).toBe(expected.length);
    expect(expected.length).toBeGreaterThan(0);
    expect(cards().every((el) => el.textContent?.includes('草系'))).toBe(true);

    fireEvent.click(card('pet_000001'));
    expect(screen.getByTestId('pokedex-detail')).toHaveTextContent('喵喵');
    fireEvent.click(screen.getByTestId('pokedex-detail-back'));

    expect(screen.getByTestId('pokedex-list')).toBeTruthy();
    expect(screen.queryByTestId('pokedex-filter-page')).toBeNull();
    openFilterPage();
    expect(search()).toHaveValue('喵');
    const typeTile = screen.getByTestId('pokedex-type-filter');
    expect(typeTile.textContent).toContain('草');
    expect(typeTile.textContent).not.toContain('系');
    expect(within(typeTile).getByTestId('pokedex-type-icon-草系')).toBeTruthy();
    expect(screen.getByTestId('pokedex-egg-filter').textContent).toContain('全部蛋组');
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('踏实');
    expect(screen.getByTestId('pokedex-advanced-toggle')).toHaveTextContent('已选 1');
    expect(screen.getByTestId('pokedex-stage-1')).toHaveAttribute('aria-pressed', 'true');
    expect(openTypePanel()).toBeTruthy();
    expect(screen.getByTestId('pokedex-type-option-草系')).toHaveAttribute('aria-pressed', 'true');
    expect(openEggPanel()).toBeTruthy();
    expect(screen.getByTestId('pokedex-egg-option-all')).toHaveAttribute('aria-pressed', 'true');
    expect(openNaturePanel()).toBeTruthy();
    expect(screen.getByTestId('filter-opt-nature-踏实')).toHaveAttribute('aria-pressed', 'true');
    doneFilterPage();
    expect(cardKeys()).toEqual(expected.map((entry) => entry.key));
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

describe('图鉴筛选页（列表只留工具栏，搜索与全部条件移入独立筛选页）', () => {
  test('S1-26 列表主界面只渲染工具栏：筛选按钮初始「筛选」，折叠与进度在其中；搜索/三瓦片/拥有/更多筛选不挂载', () => {
    setup();
    const toolbar = screen.getByTestId('pokedex-list-toolbar');
    const openButton = within(toolbar).getByTestId('pokedex-open-filters');
    expect(openButton).toHaveTextContent(/^筛选$/);
    expect(openButton).not.toHaveTextContent('已选');
    expect(openButton).toHaveAttribute('type', 'button');
    expect(within(toolbar).getByTestId('pokedex-forms-toggle')).toHaveTextContent('折叠其他形态（178）');
    expect(within(toolbar).getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 674');
    for (const id of [
      'pokedex-search',
      'pokedex-type-filter',
      'pokedex-egg-filter',
      'filter-tile-nature',
      'pokedex-owned-all',
      'pokedex-advanced-toggle',
      'pokedex-filter-page',
    ]) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
    expect(document.querySelector('.pokedex-filters')).toBeNull();
    expect(document.querySelector('.pokedex-filter-row')).toBeNull();
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
  });

  test('S1-27 点「筛选」进入筛选页：列表卡片/加载更多/空态/署名不渲染；点「返回」回列表且状态保持；0 条时底部可点并回列表看空态', () => {
    setup();
    fireEvent.click(screen.getByTestId('pokedex-open-filters'));
    const page = filterPage();
    expect(screen.queryByTestId('pokedex-list')).toBeNull();
    expect(cards()).toHaveLength(0);
    expect(screen.queryByTestId('pokedex-list-toolbar')).toBeNull();
    expect(screen.queryByTestId('pokedex-forms-toggle')).toBeNull();
    expect(screen.queryByTestId('pokedex-load-more')).toBeNull();
    expect(screen.queryByTestId('pokedex-empty')).toBeNull();
    expect(screen.queryByTestId('pokedex-attribution')).toBeNull();
    // 页内搜索框 + 完整筛选条件
    const searchInput = within(page).getByTestId('pokedex-search');
    expect(searchInput).toHaveAttribute('aria-label', '搜索图鉴');
    expect(searchInput).toHaveAttribute('placeholder', '搜索名称 / 编号 / 形态');
    expect(within(page).getByTestId('pokedex-type-filter')).toBeTruthy();
    expect(within(page).getByTestId('pokedex-egg-filter')).toBeTruthy();
    expect(within(page).getByTestId('filter-tile-nature')).toBeTruthy();
    expect(within(page).getByTestId('pokedex-owned-all')).toBeTruthy();
    expect(within(page).getByTestId('pokedex-owned-owned')).toBeTruthy();
    expect(within(page).getByTestId('pokedex-owned-unowned')).toBeTruthy();
    expect(within(page).getByTestId('pokedex-advanced-toggle')).toBeTruthy();
    expect(within(page).getByTestId('pokedex-filter-done')).toHaveTextContent('查看 674 条结果');

    // 页内改搜索词后点「返回」：筛选已实时生效并保持
    fireEvent.change(searchInput, { target: { value: '喵' } });
    expect(within(page).getByTestId('pokedex-filter-done')).toHaveTextContent('查看 5 条结果');
    backFilterPage();
    expect(cards()).toHaveLength(5);
    expect(screen.getByTestId('pokedex-open-filters')).toHaveTextContent('筛选（已选 1）');
    // 重开筛选页：控件状态与列表一致
    fireEvent.click(screen.getByTestId('pokedex-open-filters'));
    expect(screen.getByTestId('pokedex-search')).toHaveValue('喵');
    expect(screen.getByTestId('pokedex-search-clear')).toBeTruthy();
    expect(screen.getByTestId('pokedex-filter-done')).toHaveTextContent('查看 5 条结果');

    // 搜成 0 条：筛选页仍不渲染列表空态 / 加载更多 / 署名，底部按钮仍可点
    fireEvent.change(screen.getByTestId('pokedex-search'), { target: { value: 'zzz不存在' } });
    expect(screen.getByTestId('pokedex-filter-done')).toHaveTextContent('查看 0 条结果');
    expect(screen.queryByTestId('pokedex-empty')).toBeNull();
    expect(screen.queryByTestId('pokedex-list')).toBeNull();
    expect(screen.queryByTestId('pokedex-load-more')).toBeNull();
    expect(screen.queryByTestId('pokedex-attribution')).toBeNull();
    doneFilterPage();
    expect(cards()).toHaveLength(0);
    expect(screen.getByTestId('pokedex-empty')).toBeTruthy();
    expect(screen.getByTestId('pokedex-open-filters')).toHaveTextContent('筛选（已选 1）');
  });

  test('S1-28 筛选页搜索实时生效：喵 5 条、草系 95 条、折叠 + 草系 64 条；完成回列表首屏/剩余/进度与计数一致', () => {
    setup();
    openFilterPage();
    // 搜「喵」
    fireEvent.change(search(), { target: { value: '喵' } });
    expect(search()).toHaveValue('喵');
    expect(screen.getByTestId('pokedex-search-clear')).toBeTruthy();
    expect(doneText()).toBe('查看 5 条结果');
    // 页内清空按钮恢复全量
    fireEvent.click(screen.getByTestId('pokedex-search-clear'));
    expect(search()).toHaveValue('');
    expect(screen.queryByTestId('pokedex-search-clear')).toBeNull();
    expect(doneText()).toBe('查看 674 条结果');

    fireEvent.change(search(), { target: { value: '喵' } });
    doneFilterPage();
    expect(cards()).toHaveLength(5);
    expect(screen.queryByTestId('pokedex-load-more')).toBeNull();
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 674');
    expect(screen.getByTestId('pokedex-open-filters')).toHaveTextContent('筛选（已选 1）');

    // 清空搜索词后选草系：95 条（首屏 48 + 剩余 47）
    openFilterPage();
    fireEvent.click(screen.getByTestId('pokedex-search-clear'));
    chooseTypeOption('草系');
    expect(doneText()).toBe('查看 95 条结果');
    doneFilterPage();
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).toContain('草系');
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 47');
    expect(screen.getByTestId('pokedex-open-filters')).toHaveTextContent('筛选（已选 1）');

    // 列表折叠（草系 95 → 64），再开筛选页底部计数 64、瓦片摘要保持
    fireEvent.click(screen.getByTestId('pokedex-forms-toggle'));
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 16');
    expect(screen.getByTestId('pokedex-forms-toggle')).toHaveTextContent('展开其他形态（31）');
    openFilterPage();
    expect(doneText()).toBe('查看 64 条结果');
    expect(screen.getByTestId('pokedex-type-filter')).toHaveTextContent('草');
    doneFilterPage();
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 16');
    expect(screen.getByTestId('pokedex-open-filters')).toHaveTextContent('筛选（已选 1）');
  });

  test('S1-29 生效条件计数：搜索词 + 系别 + 蛋组 + 拥有 + 阶数 + 性格各计 1 → 筛选（已选 6）；逐项清除归 0 → 筛选', () => {
    hoisted.owned = [pet({ form: '本来的样子' })];
    setup();
    const entry = POKEDEX_ENTRIES.find((e) => e.key === 'pet_000001')!;
    const eggGroupId = entry.eggGroups[0];
    openFilterPage();
    fireEvent.change(search(), { target: { value: '喵' } });
    chooseTypeOption('草系');
    chooseEggOption(String(eggGroupId));
    fireEvent.click(screen.getByTestId('pokedex-owned-owned'));
    fireEvent.click(screen.getByTestId('pokedex-advanced-toggle'));
    fireEvent.click(screen.getByTestId('pokedex-stage-1'));
    chooseNatureOption('踏实');
    const expected = filterPokedex(POKEDEX_ENTRIES, {
      query: '喵',
      type: '草系',
      eggGroup: eggGroupId,
      owned: 'owned',
      stage: 1,
      nature: '踏实',
    }, (key) => (key === 'pet_000001' ? 1 : 0));
    expect(expected.map((e) => e.key)).toContain('pet_000001');
    expect(doneText()).toBe(`查看 ${expected.length} 条结果`);
    doneFilterPage();
    expect(screen.getByTestId('pokedex-open-filters')).toHaveTextContent('筛选（已选 6）');
    expect(card('pet_000001')).toBeTruthy();

    // 只清搜索词 → 5 项生效
    openFilterPage();
    fireEvent.click(screen.getByTestId('pokedex-search-clear'));
    doneFilterPage();
    expect(screen.getByTestId('pokedex-open-filters')).toHaveTextContent('筛选（已选 5）');

    // 重置一次清空全部条件：停留筛选页、控件回默认、计数归 0
    openFilterPage();
    fireEvent.click(screen.getByTestId('pokedex-filter-reset'));
    expect(filterPage()).toBeTruthy();
    expect(doneText()).toBe('查看 674 条结果');
    expect(search()).toHaveValue('');
    expect(screen.queryByTestId('pokedex-search-clear')).toBeNull();
    expect(screen.getByTestId('pokedex-type-filter')).toHaveTextContent('全部系别');
    expect(screen.getByTestId('pokedex-egg-filter')).toHaveTextContent('全部蛋组');
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('不限');
    expect(screen.getByTestId('pokedex-owned-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-advanced-toggle')).toHaveTextContent('已选 0');
    expect(screen.getByTestId('pokedex-stage-all')).toHaveAttribute('aria-pressed', 'true');
    doneFilterPage();
    expect(screen.getByTestId('pokedex-open-filters')).toHaveTextContent(/^筛选$/);
    expect(shownPlusRemaining()).toBe(674);
  });

  test('S1-30 筛选页「重置」：清空搜索词与全部筛选、停留筛选页；完成回列表恢复全量，折叠偏好保留', () => {
    setup();
    fireEvent.click(screen.getByTestId('pokedex-forms-toggle'));
    openFilterPage();
    fireEvent.change(search(), { target: { value: '喵' } });
    chooseTypeOption('草系');
    chooseEggOption('2');
    chooseNatureOption('踏实');
    pickStage(1);
    fireEvent.click(screen.getByTestId('pokedex-owned-owned'));
    expect(doneText()).toBe('查看 0 条结果');

    fireEvent.click(screen.getByTestId('pokedex-filter-reset'));
    // 仍停留筛选页
    expect(filterPage()).toBeTruthy();
    expect(screen.queryByTestId('pokedex-list')).toBeNull();
    expect(search()).toHaveValue('');
    expect(screen.queryByTestId('pokedex-search-clear')).toBeNull();
    expect(screen.getByTestId('pokedex-type-filter')).toHaveTextContent('全部系别');
    expect(screen.getByTestId('pokedex-egg-filter')).toHaveTextContent('全部蛋组');
    expect(screen.getByTestId('filter-tile-nature')).toHaveTextContent('不限');
    expect(screen.getByTestId('pokedex-owned-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-stage-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-advanced-toggle')).toHaveTextContent('已选 0');
    // 折叠偏好保留 → footer 显示 496 而不是 674
    expect(doneText()).toBe('查看 496 条结果');

    doneFilterPage();
    const toggle = screen.getByTestId('pokedex-forms-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveTextContent('展开其他形态（178）');
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 448');
    expect(shownPlusRemaining()).toBe(496);
    expect(screen.getByTestId('pokedex-open-filters')).toHaveTextContent(/^筛选$/);

    // 重新打开筛选页仍是默认控件；手动展开折叠后回列表恢复 674
    openFilterPage();
    expect(search()).toHaveValue('');
    expect(screen.getByTestId('pokedex-filter-done')).toHaveTextContent('查看 496 条结果');
    fireEvent.click(screen.getByTestId('pokedex-filter-reset'));
    doneFilterPage();
    fireEvent.click(screen.getByTestId('pokedex-forms-toggle'));
    expect(screen.getByTestId('pokedex-forms-toggle')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
    expect(shownPlusRemaining()).toBe(674);
  });

  test('S1-31 折叠按钮只在列表主界面：折叠后开筛选页底部计数 496，「返回」与「查看 N 条结果」都不自动改折叠', () => {
    setup();
    fireEvent.click(screen.getByTestId('pokedex-forms-toggle'));
    expect(screen.getByTestId('pokedex-forms-toggle')).toHaveAttribute('aria-pressed', 'true');
    openFilterPage();
    expect(screen.queryByTestId('pokedex-forms-toggle')).toBeNull();
    expect(screen.queryByTestId('pokedex-list-toolbar')).toBeNull();
    expect(doneText()).toBe('查看 496 条结果');

    backFilterPage();
    let toggle = screen.getByTestId('pokedex-forms-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveTextContent('展开其他形态（178）');
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 448');
    expect(shownPlusRemaining()).toBe(496);

    // 筛选页内选草系：底部计数同步为折叠后的 64，返回后折叠仍保持
    openFilterPage();
    chooseTypeOption('草系');
    expect(doneText()).toBe('查看 64 条结果');
    backFilterPage();
    toggle = screen.getByTestId('pokedex-forms-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 16');

    // 重置筛选后从筛选页点完成返回：折叠仍保持 496
    openFilterPage();
    fireEvent.click(screen.getByTestId('pokedex-filter-reset'));
    expect(doneText()).toBe('查看 496 条结果');
    doneFilterPage();
    toggle = screen.getByTestId('pokedex-forms-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(shownPlusRemaining()).toBe(496);
  });

  test('S1-32 仅开/关筛选页不重置分页：加载更多到 96 后开关筛选页仍为 96', () => {
    setup();
    fireEvent.click(screen.getByTestId('pokedex-load-more'));
    expect(cards()).toHaveLength(96);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 578');
    openFilterPage();
    expect(doneText()).toBe('查看 674 条结果');
    fireEvent.click(screen.getByTestId('pokedex-filter-back'));
    expect(cards()).toHaveLength(96);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 578');
    fireEvent.click(screen.getByTestId('pokedex-open-filters'));
    fireEvent.click(screen.getByTestId('pokedex-filter-done'));
    expect(cards()).toHaveLength(96);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 578');
  });
});
