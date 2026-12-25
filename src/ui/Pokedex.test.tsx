import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { OwnedPet } from '../domain/types';
import { POKEDEX_ENTRIES, filterPokedex } from '../domain/pokedex';
import { eggGroupNames } from '../data/catalog';
import { Pokedex } from './Pokedex';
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
const typeQuery = (value: string) =>
  fireEvent.change(search(), { target: { value } });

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
    expect(cards()).toHaveLength(0);
    expect(screen.getByTestId('pokedex-empty')).toHaveTextContent('没有符合条件的精灵');
    expect(screen.getByTestId('pokedex-clear-filters')).toHaveTextContent('清除筛选');
    expect(screen.queryByTestId('pokedex-load-more')).toBeNull();
  });

  test('S0-3 纯空格查询不筛选、长空白不崩溃；清除搜索词按钮清空输入并恢复全量', () => {
    setup();
    typeQuery('     ');
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 674');
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
    expect(screen.queryByTestId('pokedex-search-clear')).toBeNull();

    typeQuery(' '.repeat(1500));
    expect(cards()).toHaveLength(48);

    typeQuery('喵');
    expect(cards()).toHaveLength(5);
    expect(screen.getByTestId('pokedex-search-clear')).toBeTruthy();
    fireEvent.click(screen.getByTestId('pokedex-search-clear'));
    expect(search()).toHaveValue('');
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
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
    expect(cardKeys()).toEqual(['pet_000001', 'pet_000715']);
    expect(card('pet_000001')).toHaveTextContent('喵喵');
    expect(card('pet_000001')).toHaveTextContent('No.002');
  });

  test('S1-4 系别单选 草系：95 条（首屏 48 + 剩余 47），全部卡片含草系；切回全部恢复 626', () => {
    setup();
    const chip = screen.getByTestId('pokedex-type-草系');
    fireEvent.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-type-all')).toHaveAttribute('aria-pressed', 'false');
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).toContain('草系');
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 47');
    // 进度与筛选无关
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 674');
    fireEvent.click(screen.getByTestId('pokedex-type-all'));
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
    expect(screen.getByTestId('pokedex-type-草系')).toHaveAttribute('aria-pressed', 'false');
  });

  test('S1-5 蛋组单选 巨灵组（id=2）：97 条（剩余 49），卡片带蛋组名；选回全部恢复 626', () => {
    setup();
    const select = screen.getByTestId('pokedex-egg-group');
    fireEvent.change(select, { target: { value: '2' } });
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).toContain('巨灵组');
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 49');
    fireEvent.change(select, { target: { value: '' } });
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
  });

  test('S1-6 拥有状态三段：已拥有 / 未拥有 / 全部 互斥且过滤正确', () => {
    hoisted.owned = [
      pet({ form: '本来的样子' }),
      pet({ gameId: 3025, name: '喵呜', form: '本来的样子' }),
    ];
    setup();
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 2 / 674');
    const ownedTab = screen.getByTestId('pokedex-owned-owned');
    const unownedTab = screen.getByTestId('pokedex-owned-unowned');

    fireEvent.click(ownedTab);
    expect(ownedTab).toHaveAttribute('aria-pressed', 'true');
    expect(cardKeys()).toEqual(['pet_000001', 'pet_000022']);
    for (const item of cards()) expect(item.textContent).toContain('已拥有');
    expect(screen.queryByTestId('pokedex-load-more')).toBeNull();

    fireEvent.click(unownedTab);
    expect(unownedTab).toHaveAttribute('aria-pressed', 'true');
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).not.toContain('已拥有');
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 624');

    fireEvent.click(screen.getByTestId('pokedex-owned-all'));
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
    expect(card('pet_000001')).toHaveTextContent('已拥有 ×1');
    expect(card('pet_000715')).toHaveTextContent('未拥有');
  });

  test('S1-7 高级筛选：折叠默认隐藏，展开后阶数 + 性格 AND，计数「已选 n」；再次点击取消单项', () => {
    setup();
    expect(screen.queryByTestId('pokedex-advanced-panel')).toBeNull();
    const toggle = screen.getByTestId('pokedex-advanced-toggle');
    expect(toggle).toHaveTextContent('已选 0');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('pokedex-advanced-panel')).toBeTruthy();

    const stage1 = screen.getByTestId('pokedex-stage-1');
    fireEvent.click(stage1);
    expect(stage1).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveTextContent('已选 1');
    expect(cards()).toHaveLength(48);
    for (const item of cards()) expect(item.textContent).toContain('1阶');
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 194');

    const steady = screen.getByTestId('pokedex-nature-踏实');
    fireEvent.click(steady);
    expect(steady).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveTextContent('已选 2');
    const expected = filterPokedex(POKEDEX_ENTRIES, {
      query: '',
      type: null,
      eggGroup: null,
      owned: 'all',
      stage: 1,
      nature: '踏实',
    }, () => 0);
    const shown = cards().length;
    const remainingText = screen.queryByTestId('pokedex-load-more')?.textContent ?? '';
    const remaining = remainingText ? Number(remainingText.replace(/\D+/g, '')) : 0;
    expect(shown + remaining).toBe(expected.length);
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.length).toBeLessThan(242);

    // 再点一次性格取消单项 → 回到 1 阶的 242 条
    fireEvent.click(steady);
    expect(steady).toHaveAttribute('aria-pressed', 'false');
    expect(toggle).toHaveTextContent('已选 1');
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 194');

    // 收起面板后筛选仍生效
    fireEvent.click(toggle);
    expect(screen.queryByTestId('pokedex-advanced-panel')).toBeNull();
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 194');

    // 只选性格（先取消阶数）：数量与领域层一致
    fireEvent.click(toggle);
    // 面板收起会卸载按钮，重新展开后需重新取节点
    fireEvent.click(screen.getByTestId('pokedex-stage-1'));
    expect(toggle).toHaveTextContent('已选 0');
    fireEvent.click(screen.getByTestId('pokedex-nature-踏实'));
    expect(toggle).toHaveTextContent('已选 1');
    const natureExpected = filterPokedex(POKEDEX_ENTRIES, {
      query: '',
      type: null,
      eggGroup: null,
      owned: 'all',
      stage: null,
      nature: '踏实',
    }, () => 0);
    const natureRemainingText = screen.queryByTestId('pokedex-load-more')?.textContent ?? '';
    const natureRemaining = natureRemainingText ? Number(natureRemainingText.replace(/\D+/g, '')) : 0;
    expect(cards().length + natureRemaining).toBe(natureExpected.length);
    expect(natureExpected.length).toBeGreaterThanOrEqual(48);

    // 高级清空按钮只清高级筛选
    fireEvent.click(screen.getByTestId('pokedex-advanced-clear'));
    expect(screen.getByTestId('pokedex-nature-踏实')).toHaveAttribute('aria-pressed', 'false');
    expect(toggle).toHaveTextContent('已选 0');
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
    expect(cards()).toHaveLength(5);
    fireEvent.click(screen.getByTestId('pokedex-search-clear'));
    expect(cards()).toHaveLength(48);
  });

  test('S1-11 详情缺数据：无蛋尺寸 / 无生态的迪莫 → 各分区显示「暂无收录」而不是崩溃', () => {
    setup();
    typeQuery('迪莫');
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

  test('反向-2 多重条件无结果 → 清除筛选 一次清空搜索词、常驻与高级筛选并恢复 674', () => {
    setup();
    typeQuery('zzz不存在');
    fireEvent.click(screen.getByTestId('pokedex-type-草系'));
    fireEvent.click(screen.getByTestId('pokedex-advanced-toggle'));
    fireEvent.click(screen.getByTestId('pokedex-stage-1'));
    expect(cards()).toHaveLength(0);
    expect(screen.getByTestId('pokedex-empty')).toBeTruthy();
    expect(screen.getByTestId('pokedex-advanced-toggle')).toHaveTextContent('已选 1');

    fireEvent.click(screen.getByTestId('pokedex-clear-filters'));
    expect(screen.queryByTestId('pokedex-empty')).toBeNull();
    expect(search()).toHaveValue('');
    expect(screen.queryByTestId('pokedex-search-clear')).toBeNull();
    expect(screen.getByTestId('pokedex-type-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-type-草系')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pokedex-egg-group')).toHaveValue('');
    expect(screen.getByTestId('pokedex-owned-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-advanced-toggle')).toHaveTextContent('已选 0');
    expect(screen.getByTestId('pokedex-stage-1')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pokedex-nature-踏实')).toHaveAttribute('aria-pressed', 'false');
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-load-more')).toHaveTextContent('剩余 626');
    expect(card('pet_000004')).toHaveTextContent('未拥有');
  });

  test('反向-3 已拥有但库里没有 → 空态与 0 条，进度不变；清除筛选恢复列表', () => {
    setup();
    fireEvent.click(screen.getByTestId('pokedex-owned-owned'));
    expect(cards()).toHaveLength(0);
    expect(screen.getByTestId('pokedex-empty')).toHaveTextContent('没有符合条件的精灵');
    expect(screen.getByTestId('pokedex-progress')).toHaveTextContent('已收集 0 / 674');
    fireEvent.click(screen.getByTestId('pokedex-clear-filters'));
    expect(cards()).toHaveLength(48);
    expect(screen.getByTestId('pokedex-owned-all')).toHaveAttribute('aria-pressed', 'true');
  });

  test('反向-4 打开详情再返回：搜索词、系别单选、高级筛选、分页位置全部保留', () => {
    const { onNavigate } = setup();
    fireEvent.click(screen.getByTestId('pokedex-load-more'));
    expect(cards()).toHaveLength(96);

    typeQuery('喵');
    fireEvent.click(screen.getByTestId('pokedex-type-草系'));
    fireEvent.click(screen.getByTestId('pokedex-advanced-toggle'));
    fireEvent.click(screen.getByTestId('pokedex-nature-踏实'));
    const expected = filterPokedex(POKEDEX_ENTRIES, {
      query: '喵',
      type: '草系',
      eggGroup: null,
      owned: 'all',
      stage: null,
      nature: '踏实',
    }, () => 0);
    expect(cards().length).toBe(expected.length);
    expect(expected.length).toBeGreaterThan(0);
    expect(cards().every((el) => el.textContent?.includes('草系'))).toBe(true);

    fireEvent.click(card('pet_000001'));
    expect(screen.getByTestId('pokedex-detail')).toHaveTextContent('喵喵');
    fireEvent.click(screen.getByTestId('pokedex-detail-back'));

    expect(screen.getByTestId('pokedex-list')).toBeTruthy();
    expect(search()).toHaveValue('喵');
    expect(screen.getByTestId('pokedex-type-草系')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pokedex-advanced-toggle')).toHaveTextContent('已选 1');
    expect(screen.getByTestId('pokedex-nature-踏实')).toHaveAttribute('aria-pressed', 'true');
    expect(cardKeys()).toEqual(expected.map((entry) => entry.key));
    expect(onNavigate).not.toHaveBeenCalled();
  });
});
