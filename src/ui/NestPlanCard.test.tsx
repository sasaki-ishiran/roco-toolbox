import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  type NestPairing,
  type NestPet,
  type NestPlan,
  type NestTier,
} from '../domain/nestPlan';
import type { MotherNestPairing, MotherNestTask } from '../domain/motherNest';
import { NestPlanCard, PairingPetCard, type PairCardPet } from './NestPlanCard';
import { resetNestPicksForTest } from './nestPicksStore';
import {
  NEST_CARD_LAYOUT_STORAGE_KEY,
  resetNestCardLayoutForTest,
  setNestCardLayout,
} from './nestCardLayoutStore';

/** 勾选占窝是模块级 store + localStorage：每个用例从 0 开始，避免串味 */
beforeEach(() => {
  localStorage.clear();
  resetNestPicksForTest();
  resetNestCardLayoutForTest();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const nestPet = (key: string, name: string): NestPet => ({
  key,
  gameId: 3001,
  name,
  account: '账号甲',
  gender: '公',
  nature: '固执',
  voiceDb: 100,
  medalBody: '大块头',
  box: '盒子1 第1位',
});

/** 手写一条配对（不经算法）：验卡片/摆位图的呈现规则时用 */
const pairingOf = (
  mother: NestPet,
  father: NestPet,
  over: Partial<NestPairing> = {},
): NestPairing => {
  const tier = over.tier ?? 'normal60';
  const groupIds = over.groupIds ?? [2];
  const natureChance =
    over.natureChance ?? (tier === 'academy' ? 1 : tier === 'normal60' ? 0.6 : 0.3);
  return {
    tier,
    groupIds,
    natureName: '固执',
    grade: '大婉',
    account: '账号甲',
    father,
    mother,
    academyParent: null,
    partner: father,
    natureChance,
    distance: 8,
    fatherPosition: { x: 8, y: 0 },
    motherPosition: { x: 0, y: 0 },
    expected: { species: mother.name, nature: '固执', body: '大块头', voice: '100' },
    expectedValue: natureChance * groupIds.length,
    ...over,
  };
};

/** 手写一份方案 */
const planOf = (pairings: NestPairing[], slots: NestPlan['slots'] = []): NestPlan => ({
  account: '账号甲',
  pairings,
  blockedLinks: [],
  slots,
  nestsUsed: slots.length,
  nestsTotal: 11,
  clusters: [slots.map((slot) => slot.position)],
  unfilled: [],
  delegated: [],
  alternatives: [],
});

describe('配对卡片颜色 / 位置', () => {
  const male = { ...nestPet('a', '甲兽'), gender: '公' as const };
  const otherMale = { ...nestPet('a2', '甲兽'), gender: '公' as const };
  const femaleB = { ...nestPet('b', '乙兽'), gender: '母' as const };
  const femaleC = { ...nestPet('c', '丙兽'), gender: '母' as const };
  const pairingAt = (
    mother: NestPet,
    motherPosition: { x: number; y: number },
    tier: NestTier,
    father: NestPet = male,
  ): NestPairing => ({
    tier,
    groupIds: [2],
    natureName: '固执',
    grade: '大婉',
    account: '账号甲',
    father,
    mother,
    academyParent: null,
    partner: father,
    natureChance: tier === 'academy' ? 1 : tier === 'normal60' ? 0.6 : 0.3,
    distance: 8,
    fatherPosition: { x: 0, y: 0 },
    motherPosition,
    expected: { species: mother.name, nature: '固执', body: '大块头', voice: '100' },
    expectedValue: 1.2,
  });
  const plan = planOf([
    pairingAt(femaleB, { x: 8, y: 0 }, 'normal60'),
    pairingAt(femaleC, { x: 0, y: 8 }, 'normal30', otherMale),
  ]);

  test('不同配对卡片用不同颜色区分', () => {
    render(<NestPlanCard plans={[plan]} />);
    // 一条 60%（高概率）、一条 30%（低概率）：颜色在两张卡之间也要区分开
    const highCards = screen.getAllByTestId('breed-suggestion');
    fireEvent.click(screen.getByTestId('stud-tab-low'));
    const cards = [...highCards, ...screen.getAllByTestId('breed-suggestion')];
    expect(cards).toHaveLength(2);
    expect(new Set(cards.map((card) => (card as HTMLElement).style.borderLeftColor)).size).toBe(2);
  });

  test('卡片里不再重复账号（账号已在分组标题），只写位置', () => {
    render(<NestPlanCard plans={[plan]} />);
    const cards = screen.getAllByTestId('breed-suggestion');
    expect(cards[0]).toHaveTextContent('盒子1 第1位');
    expect(cards[0]).not.toHaveTextContent('账号甲');
  });
});

/**
 * 看板配窝卡布局（平铺 / 堆叠）：
 * - 默认平铺：竖屏列表保留玻璃底色，不挂堆叠控制器；
 * - 动效弹窗选堆叠后，种公配窝建议与母本缺口一公一母两处联动开启，重新挂载保持；
 * - 切回平铺清除堆叠 class 与控制器写入的行内标记；
 * - 横屏本来就不跑堆叠（偏好保留），母本一公二母不参与堆叠。
 */
describe('配窝卡布局 · 平铺/堆叠（竖屏列表）', () => {
  const male = { ...nestPet('layout-male', '公甲'), gender: '公' as const };
  const motherA = { ...nestPet('layout-ma', '母甲'), gender: '母' as const };
  const motherB = { ...nestPet('layout-mb', '母乙'), gender: '母' as const };
  const motherPairing = (mother: NestPet, eggGameId: number): MotherNestPairing => ({
    account: '账号甲',
    grade: '大婉',
    eggGameId,
    eggName: mother.name,
    groupIds: [6, 9],
    recommendedNatures: ['固执'],
    mother,
    father: male,
    natureChance: 0.6,
    femaleChance: 0.5,
    motherGain: 0.15,
    studGain: 0.3,
    expectedValue: 0.9,
    sameSpecies: true,
    nestsNeeded: 1,
  });
  const renderBoth = () =>
    render(
      <NestPlanCard
        plans={[
          planOf([
            pairingOf(motherA, male, { natureName: '固执', expectedValue: 3 }),
            pairingOf(motherB, male, { natureName: '固执', expectedValue: 2 }),
          ]),
        ]}
        motherSuggestions={
          new Map([
            [
              '账号甲',
              {
                gapCount: 2,
                pairings: [motherPairing(motherA, 3001), motherPairing(motherB, 3002)],
                tasks: [],
                helps: [],
                nestsUsed: 2,
              },
            ],
          ])
        }
      />,
    );
  const originalMatchMedia = window.matchMedia;
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });
  const setLandscapeMatch = (landscape: boolean): void => {
    window.matchMedia = ((query: string) => ({
      matches: landscape && query === '(orientation: landscape)',
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  };
  const layoutLists = () => [
    screen.getByTestId('breed-list'),
    screen.getByTestId('mother-high-list'),
  ];

  test('默认平铺：两处列表不挂 sc-list，保留 sc-glass，无堆叠层标记；页签条上没有布局开关', () => {
    renderBoth();
    expect(screen.getByTestId('mother-high')).toBeInTheDocument();
    expect(screen.getByTestId('mother-high-list').parentElement).toBe(
      screen.getByTestId('mother-high'),
    );
    for (const row of [screen.getByTestId('stud-tabs'), screen.getByTestId('mother-tabs')]) {
      expect(row.querySelector('[data-testid$="-layout-toggle"]')).toBeNull();
      expect(within(row).queryByRole('button', { name: '平铺' })).toBeNull();
      expect(within(row).queryByRole('button', { name: '堆叠' })).toBeNull();
    }
    for (const list of layoutLists()) {
      expect(list.className).not.toContain('sc-list');
      expect(list.className).not.toContain('sc-focus');
      expect(list.className).toContain('sc-glass');
      expect(list.querySelectorAll('[data-sc-layer]')).toHaveLength(0);
    }
  });

  test('切堆叠后种公 / 母本两处列表 class 生效并持久；重新挂载保持；切回平铺清除 class 且 [data-sc-layer] 清空', () => {
    const view = renderBoth();
    act(() => setNestCardLayout('stack'));
    for (const list of layoutLists()) {
      expect(list.className).toContain('sc-list');
      expect(list.className).not.toContain('sc-focus');
      expect(list.className).toContain('sc-glass');
    }
    expect(localStorage.getItem(NEST_CARD_LAYOUT_STORAGE_KEY)).toBe('"stack"');
    view.unmount();

    // 重新挂载后仍保持堆叠（持久化生效）
    renderBoth();
    for (const list of layoutLists()) {
      expect(list.className).toContain('sc-list');
      expect(list.className).not.toContain('sc-focus');
      expect(list.className).toContain('sc-glass');
    }
    // 切回平铺：两处同步关闭堆叠，列表卸掉堆叠 class 并还原控制器写入的行内标记
    act(() => setNestCardLayout('flat'));
    for (const list of layoutLists()) {
      expect(list.className).not.toContain('sc-list');
      expect(list.className).not.toContain('sc-focus');
      expect(list.className).toContain('sc-glass');
      expect(list.querySelectorAll('[data-sc-layer]')).toHaveLength(0);
    }
    expect(localStorage.getItem(NEST_CARD_LAYOUT_STORAGE_KEY)).toBe('"flat"');
  });

  test('种公一公二母 ul 同样用堆叠 class；母本一公二母不参与堆叠，回一公一母后恢复所选版式', () => {
    renderBoth();
    act(() => setNestCardLayout('stack'));
    fireEvent.click(screen.getByTestId('stud-tab-duo'));
    expect(screen.getByTestId('stud-duo-card')).toBeInTheDocument();
    expect(screen.getByTestId('breed-list').className).toContain('sc-list');
    expect(screen.getByTestId('breed-list').className).not.toContain('sc-focus');

    fireEvent.click(screen.getByTestId('mother-tab-duo'));
    expect(screen.getByTestId('mother-duo')).toBeInTheDocument();
    const duo = screen.getByTestId('mother-duo');
    expect(duo.className).not.toContain('sc-list');
    expect(duo.className).not.toContain('sc-focus');
    expect(duo.querySelectorAll('[data-sc-layer]')).toHaveLength(0);
    expect(screen.queryByTestId('mother-high-list')).toBeNull();

    fireEvent.click(screen.getByTestId('mother-tab-high'));
    expect(screen.getByTestId('mother-high-list').className).toContain('sc-list');
  });

  test('横屏不启用堆叠（列表 class 为空且保留卡片直接挂网格），但偏好保留、转回竖屏继续生效', () => {
    setNestCardLayout('stack');
    setLandscapeMatch(true);
    const view = renderBoth();
    const breedList = screen.getByTestId('breed-list');
    expect(breedList.className).not.toContain('sc-list');
    expect(breedList.className).not.toContain('sc-focus');
    expect(breedList.className).not.toContain('sc-glass');
    expect(breedList.querySelectorAll('[data-sc-layer]')).toHaveLength(0);
    const motherHigh = screen.getByTestId('mother-high');
    expect(screen.queryByTestId('mother-high-list')).toBeNull();
    expect(within(motherHigh).getAllByTestId('mother-pairing').length).toBeGreaterThan(0);
    expect(motherHigh.className).not.toContain('sc-list');
    expect(localStorage.getItem(NEST_CARD_LAYOUT_STORAGE_KEY)).toBe('"stack"');

    view.unmount();
    setLandscapeMatch(false);
    renderBoth();
    for (const list of layoutLists()) {
      expect(list.className).toContain('sc-list');
      expect(list.className).not.toContain('sc-focus');
      expect(list.className).toContain('sc-glass');
    }
  });
});

/**
 * 2026-12-19 用户口径：种公建议也补上和「配窝建议」同级的「一公二母」分组，
 * 并且之前提到的要求（一行三张、竖屏背包竖屏卡、无文案卡头、子代性格/声音贴合母本不换行、
 * 压缩名字、整组勾选、收起右栏保持页签）都同样适用。
 */
describe('种公推荐 · 一公二母同级分组（2026-12-19）', () => {
  const male = (key: string, name: string, box: string): NestPet => ({
    ...nestPet(key, name),
    gender: '公',
    box,
  });
  const female = (key: string, name: string, box: string): NestPet => ({
    ...nestPet(key, name),
    gender: '母',
    box,
    voiceDb: 100,
  });
  const stud = male('s-stud', '蒲公英', '盒子01 第30位');
  const motherA = female('s-ma', '梦游_穿星星睡衣的样子', '盒子13 第24位');
  const motherB = female('s-mb', '波波螺_被污染的样子', '盒子10 第9位');
  const motherC = female('s-mc', '水滴蛇', '盒子03 第2位');

  const originalMatchMedia = window.matchMedia;
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });
  const setLandscapeMatch = (landscape: boolean): void => {
    window.matchMedia = ((query: string) => ({
      matches: landscape && query === '(orientation: landscape)',
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  };
  const renderPlan = (pairings: NestPairing[]) =>
    render(<NestPlanCard plans={[planOf(pairings)]} />);

  test('「一公二母」是配窝建议右侧的同级页签：顺序 / 计数按组算，默认不显示', () => {
    renderPlan([
      pairingOf(motherA, stud, { natureName: '聪明', expectedValue: 3 }),
      pairingOf(motherB, stud, { natureName: '开朗', expectedValue: 2 }),
    ]);
    const tabs = within(screen.getByTestId('stud-tabs'));
    const labels = tabs.getAllByRole('button').map((button) => button.textContent);
    expect(labels[0]).toMatch(/^配窝建议/);
    expect(labels[1]).toMatch(/^一公二母/);
    expect(labels[2]).toMatch(/^低概率/);
    expect(screen.getByTestId('stud-tab-high')).toHaveTextContent('配窝建议1');
    expect(screen.getByTestId('stud-tab-duo')).toHaveTextContent('一公二母1');
    expect(screen.queryByTestId('stud-duo-card')).toBeNull();
    expect(screen.getAllByTestId('breed-suggestion')).toHaveLength(1);
  });

  test('一行三张卡（母-公-母）：种公只画一次；无「一公二母 / 共用种公」文案；卡头贴合母本不换行；横屏名字用压缩名', () => {
    setLandscapeMatch(true);
    renderPlan([
      pairingOf(motherA, stud, { natureName: '聪明', expectedValue: 3 }),
      pairingOf(motherB, stud, { natureName: '开朗', expectedValue: 2 }),
    ]);
    fireEvent.click(screen.getByTestId('stud-tab-duo'));
    expect(screen.getByTestId('stud-tab-duo')).toHaveAttribute('aria-pressed', 'true');
    const card = screen.getByTestId('stud-duo-card');
    expect(card).not.toHaveTextContent('一公二母');
    expect(card).not.toHaveTextContent('共用种公');
    expect(card).not.toHaveTextContent('1 只 · 配 2 只母本');

    const grid = within(card).getByTestId('stud-duo-cards');
    expect(grid.className).toContain('grid-cols-3');
    const petCards = within(grid).getAllByTestId('breed-pet-card');
    expect(petCards).toHaveLength(3);
    for (const petCard of petCards) expect(petCard.parentElement).toBe(grid);
    const names = petCards.map((petCard) => petCard.querySelector('h4'));
    expect(names.map((node) => node?.textContent)).toEqual(['梦游', '蒲公英', '波波螺·被污染']);
    expect(names[0]?.getAttribute('title')).toBe('梦游_穿星星睡衣的样子');
    expect(names[2]?.getAttribute('title')).toBe('波波螺_被污染的样子');
    // 种公只画一次：三张里只有中间那张是公
    expect(petCards.filter((petCard) => petCard.textContent?.includes('蒲公英'))).toHaveLength(1);

    // 子代性格 / 声音卡头：两只母本各一条，同处卡片上方一行，左左 / 右右贴合且不换行
    const heads = within(card).getAllByTestId('pairing-head');
    expect(heads).toHaveLength(2);
    expect(heads[0]).toHaveTextContent('30%聪明♂');
    expect(heads[1]).toHaveTextContent('30%开朗♂');
    for (const head of heads) {
      expect(head).toHaveTextContent('100dB');
      expect(head.className).toContain('flex-nowrap');
      expect(head.className).toContain('whitespace-nowrap');
    }
    const headA = within(card).getByTestId('stud-duo-mother-a-head');
    const headB = within(card).getByTestId('stud-duo-mother-b-head');
    expect(headA.nextElementSibling).toBe(headB);
    expect(within(headA).getByTestId('pairing-head').className).not.toContain('justify-end');
    expect(within(headB).getByTestId('pairing-head').className).toContain('justify-end');
  });

  test('整组一个占窝圆圈：勾一次 3 窝（2 母 + 共用 1 公），与配窝建议里的共用种公卡双向同步', () => {
    renderPlan([
      pairingOf(motherA, stud, { natureName: '聪明', expectedValue: 3 }),
      pairingOf(motherB, stud, { natureName: '开朗', expectedValue: 2 }),
    ]);
    fireEvent.click(screen.getByTestId('stud-tab-duo'));
    const card = screen.getByTestId('stud-duo-card');
    fireEvent.click(within(card).getByTestId('nest-pick'));
    expect(within(card).getByTestId('nest-pick')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 3/11 个窝');

    fireEvent.click(screen.getByTestId('stud-tab-high'));
    const shared = screen.getByTestId('breed-suggestion');
    expect(shared).toHaveAttribute('data-layout', 'shared-stud');
    expect(shared).toHaveAttribute('data-picked', 'true');
    // 在配窝建议里取消共用种公，再切回一公二母也同步为未勾
    fireEvent.click(within(shared).getByTestId('nest-pick'));
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 0/11 个窝');
    fireEvent.click(screen.getByTestId('stud-tab-duo'));
    expect(
      within(screen.getByTestId('stud-duo-card')).getByTestId('nest-pick'),
    ).toHaveAttribute('aria-checked', 'false');
  });

  test('同一只种公 3 只母本：只并前两只成一组，落单的仍留在配窝建议的共用种公卡里', () => {
    setLandscapeMatch(true);
    renderPlan([
      pairingOf(motherA, stud, { natureName: '聪明', expectedValue: 3 }),
      pairingOf(motherB, stud, { natureName: '开朗', expectedValue: 2 }),
      pairingOf(motherC, stud, { natureName: '固执', expectedValue: 1 }),
    ]);
    expect(screen.getByTestId('stud-tab-high')).toHaveTextContent('配窝建议1');
    expect(screen.getByTestId('stud-tab-duo')).toHaveTextContent('一公二母1');
    fireEvent.click(screen.getByTestId('stud-tab-duo'));
    const card = screen.getByTestId('stud-duo-card');
    expect(
      within(card)
        .getAllByTestId('breed-pet-card')
        .map((petCard) => petCard.querySelector('h4')?.textContent),
    ).toEqual(['梦游', '蒲公英', '波波螺·被污染']);
    expect(card).not.toHaveTextContent('水滴蛇');
    fireEvent.click(screen.getByTestId('stud-tab-high'));
    expect(screen.getByTestId('breed-suggestion')).toHaveTextContent('水滴蛇');
  });

  test('竖屏三张改用精灵背包竖屏同款卡（pet-card-portrait），底部个体三维、不写账号名', () => {
    setLandscapeMatch(false);
    const motherWithIvs = {
      ...motherA,
      individualBonuses: [
        { name: '物攻', value: 10 },
        { name: '生命', value: 8 },
      ],
    };
    renderPlan([
      pairingOf(motherWithIvs, stud, { natureName: '聪明', expectedValue: 3 }),
      pairingOf(motherB, stud, { natureName: '开朗', expectedValue: 2 }),
    ]);
    fireEvent.click(screen.getByTestId('stud-tab-duo'));
    const card = screen.getByTestId('stud-duo-card');
    const grid = within(card).getByTestId('stud-duo-cards');
    expect(grid.className).toContain('grid-cols-3');
    const portraitCards = within(grid).getAllByTestId('pet-card');
    expect(portraitCards).toHaveLength(3);
    for (const petCard of portraitCards) {
      expect(petCard.className).toContain('pet-card-portrait');
      expect(petCard.parentElement).toBe(grid);
    }
    expect(portraitCards.map((petCard) => petCard.getAttribute('aria-label'))).toEqual([
      '梦游_穿星星睡衣的样子',
      '蒲公英',
      '波波螺_被污染的样子',
    ]);
    expect(portraitCards[0]).toHaveTextContent('物攻+10');
    expect(portraitCards[0]).toHaveTextContent('生命+8');
    expect(portraitCards[0]).not.toHaveTextContent('账号甲');
    expect(portraitCards[0]).toHaveTextContent('盒子13 第24位');
    expect(within(grid).queryAllByTestId('breed-pet-card')).toHaveLength(0);
    for (const head of within(card).getAllByTestId('pairing-head')) {
      expect(head.className).toContain('flex-nowrap');
    }
  });

  test('学院 1:2 的三只卡不算普通一公二母：一公二母 0 组，仍原样留在配窝建议', () => {
    const academy = male('s-ac', '鸭吉吉', '学院窝');
    const academyPairing = (mother: NestPet): NestPairing =>
      pairingOf(mother, academy, {
        tier: 'academy',
        academyParent: academy,
        partner: mother,
        natureName: '固执',
        natureChance: 1,
      });
    renderPlan([academyPairing(female('am1', '粉星仔', '盒子02 第1位')), academyPairing(female('am2', '豆丁鱼', '盒子04 第3位'))]);
    expect(screen.getByTestId('stud-tab-high')).toHaveTextContent('配窝建议1');
    expect(screen.getByTestId('stud-tab-duo')).toHaveTextContent('一公二母0');
    fireEvent.click(screen.getByTestId('stud-tab-duo'));
    expect(screen.getByTestId('stud-empty')).toHaveTextContent('本号没有「一公二母」的种公配窝建议');
  });

  test('收起/展开右栏重挂载时，种公侧的一公二母、低概率页签也不回到配窝建议（页签状态由看板持有）', () => {
    const pairings = [
      pairingOf(motherA, stud, { natureName: '聪明', expectedValue: 3 }),
      pairingOf(motherB, stud, { natureName: '开朗', expectedValue: 2 }),
    ];
    function StudHost({ collapsed }: { collapsed: boolean }) {
      const [tab, setTab] = useState<'high' | 'duo' | 'low'>('high');
      return (
        <NestPlanCard
          key={collapsed ? 'collapsed' : 'open'}
          plans={[planOf(pairings)]}
          studTab={tab}
          onStudTabChange={setTab}
        />
      );
    }
    const { rerender } = render(<StudHost collapsed={false} />);
    fireEvent.click(screen.getByTestId('stud-tab-duo'));
    expect(screen.getByTestId('stud-tab-duo')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('stud-duo-card')).toBeTruthy();

    rerender(<StudHost collapsed />);
    expect(screen.getByTestId('stud-tab-duo')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('stud-duo-card')).toBeTruthy();
    expect(screen.queryByTestId('breed-suggestion')).toBeNull();

    rerender(<StudHost collapsed={false} />);
    expect(screen.getByTestId('stud-tab-duo')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('stud-tab-low'));
    expect(screen.getByTestId('stud-tab-low')).toHaveAttribute('aria-pressed', 'true');
    rerender(<StudHost collapsed />);
    expect(screen.getByTestId('stud-tab-low')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('stud-empty')).toHaveTextContent('没有低概率种公配对');
  });
});
describe('NestPlanCard（配窝建议的行合并规则）', () => {
  const male = (key: string, name: string): NestPet => ({ ...nestPet(key, name), gender: '公' });
  const female = (key: string, name: string): NestPet => ({ ...nestPet(key, name), gender: '母' });

  test('同名同性格的两只母本各占一行（按个体 key，不按名字合并）', () => {
    const father = male('f', '种公兽');
    const otherFather = male('f2', '种公兽');
    render(
      <NestPlanCard
        plans={[
          planOf([
            pairingOf(female('a', '母方兽'), father),
            pairingOf(female('b', '母方兽'), otherFather),
          ]),
        ]}
      />,
    );
    expect(screen.getAllByTestId('breed-suggestion')).toHaveLength(2);
  });

  test('学院那只挂 2 个配对方时合并成一行', () => {
    const academy = male('ac', '鸭吉吉');
    const academyPairing = (partner: NestPet, natureName: string): NestPairing =>
      pairingOf(partner, academy, {
        tier: 'academy',
        academyParent: academy,
        partner,
        natureName,
        natureChance: 1,
      });
    render(
      <NestPlanCard
        plans={[planOf([academyPairing(female('p1', '粉星仔'), '固执'), academyPairing(female('p2', '水滴蛇'), '认真')])]}
      />,
    );
    const rows = screen.getAllByTestId('breed-suggestion');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('粉星仔');
    expect(rows[0]).toHaveTextContent('水滴蛇');
    // 学院小窝那只必须用绿边框（2026-11-19 用户反馈）
    const cards = within(rows[0]).getAllByTestId('breed-pet-card');
    expect(cards[0].className).toContain('border-emerald-500');
    expect(cards[1].className).not.toContain('border-emerald-500');
  });

  test('同一对精灵补两个性格时合并成一行，两个性格都列出来', () => {
    const mother = female('m', '噼啪鸟');
    const father = male('f', '粉星仔');
    render(
      <NestPlanCard
        plans={[
          planOf([
            pairingOf(mother, father, { tier: 'normal30', natureName: '平和', natureChance: 0.3 }),
            pairingOf(mother, father, { tier: 'normal30', natureName: '开朗', natureChance: 0.3 }),
          ]),
        ]}
      />,
    );
    // 两条都是 30%（实际 15%），在「低概率」分组里
    fireEvent.click(screen.getByTestId('stud-tab-low'));
    const rows = screen.getAllByTestId('breed-suggestion');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('平和');
    expect(rows[0]).toHaveTextContent('开朗');
  });

  test('同一对精灵补两个性格（各 30%）→ 每个性格单独写「15%平和公」', () => {
    const mother = female('m', '噼啪鸟');
    const father = male('f', '粉星仔');
    render(
      <NestPlanCard
        plans={[
          planOf([
            pairingOf(mother, father, { tier: 'normal30', natureName: '平和', natureChance: 0.3 }),
            pairingOf(mother, father, { tier: 'normal30', natureName: '急躁', natureChance: 0.3 }),
          ]),
        ]}
      />,
    );
    fireEvent.click(screen.getByTestId('stud-tab-low'));
    const row = screen.getAllByTestId('breed-suggestion')[0];
    // 30% 性格 × 50% 出公 = 15% 拿到这个性格的公（性别用图标）
    expect(row).toHaveTextContent('15%平和♂');
    expect(row).toHaveTextContent('15%急躁♂');
    // 档位标签与拆开的「性格 / 出公」不再出现（2026-11-18）
    expect(row).not.toHaveTextContent('普通');
    expect(row).not.toHaveTextContent('性格 ');
    expect(row).not.toHaveTextContent('出公 ');
  });

  test('同一对精灵对不同性格分别是 60% / 30%：概率按性格各算，不按档位一刀切', () => {
    const mother = female('m', '噼啪鸟');
    const father = male('f', '粉星仔');
    render(
      <NestPlanCard
        plans={[
          planOf([
            pairingOf(mother, father, { tier: 'normal60', natureName: '固执', natureChance: 0.6 }),
            pairingOf(mother, father, { tier: 'normal30', natureName: '开朗', natureChance: 0.3 }),
          ]),
        ]}
      />,
    );
    const row = screen.getAllByTestId('breed-suggestion')[0];
    expect(row).toHaveTextContent('30%固执♂');
    expect(row).toHaveTextContent('15%开朗♂');
  });

  test('建议按「产出目标性格的概率」从高到低排：学院 50% → 普通 30% → 普通 15%', () => {
    const single = female('s', '三成母');
    const singleFather = male('sf', '三成公');
    const duo = female('d', '六成母');
    const duoFather = male('df', '六成公');
    const academy = male('ac', '金冠公');
    const academyPartner = female('ap', '配对母');

    render(
      <NestPlanCard
        plans={[
          planOf([
            // 故意倒着放，验证展示时会被重排
            pairingOf(single, singleFather, { tier: 'normal30', natureName: '平和', natureChance: 0.3 }),
            pairingOf(duo, duoFather, { tier: 'normal60', natureName: '急躁', natureChance: 0.6 }),
            pairingOf(academyPartner, academy, {
              tier: 'academy',
              academyParent: academy,
              partner: academyPartner,
              natureName: '固执',
              natureChance: 1,
            }),
          ]),
        ]}
      />,
    );

    // 高概率：学院 50% → 普通 60%（实际 30%）
    expect(screen.getByTestId('stud-tab-high')).toHaveTextContent('配窝建议2');
    expect(screen.getByTestId('stud-tab-low')).toHaveTextContent('低概率1');
    const highRows = screen.getAllByTestId('breed-suggestion');
    expect(highRows).toHaveLength(2);
    expect(highRows[0]).toHaveTextContent('50%固执♂');
    expect(highRows[1]).toHaveTextContent('30%急躁♂');
    // 低概率：普通 30%（实际 15%）
    fireEvent.click(screen.getByTestId('stud-tab-low'));
    const lowRows = screen.getAllByTestId('breed-suggestion');
    expect(lowRows).toHaveLength(1);
    expect(lowRows[0]).toHaveTextContent('15%平和♂');
    for (const row of [...highRows, ...lowRows]) {
      expect(row).not.toHaveTextContent('普通');
      expect(row).not.toHaveTextContent('学院小窝');
    }
  });
});

describe('共用种公（2026-11-20 用户口径：像家园一样并成一张卡）', () => {
  const male = (key: string, name: string, box: string): NestPet => ({
    ...nestPet(key, name),
    gender: '公',
    box,
  });
  const female = (key: string, name: string, box: string): NestPet => ({
    ...nestPet(key, name),
    gender: '母',
    box,
  });
  const stud = male('stud', '蒲公英', '盒子01 第30位');
  const motherA = female('ma', '蒲公英', '盒子13 第24位');
  const motherB = female('mb', '海枝枝', '盒子10 第9位');

  test('同一只种公配两只母本：并成一张卡，勾一次占三个窝', () => {
    render(
      <NestPlanCard
        plans={[
          planOf([
            pairingOf(motherA, stud, { natureName: '聪明' }),
            pairingOf(motherB, stud, { natureName: '聪明' }),
          ]),
        ]}
      />,
    );

    const cards = screen.getAllByTestId('breed-suggestion');
    expect(cards).toHaveLength(1);
    expect(cards[0]).toHaveAttribute('data-layout', 'shared-stud');
    expect(cards[0]).toHaveTextContent('共用种公');
    expect(cards[0]).toHaveTextContent('1 只 · 配 2 只母本');
    // 种公只画一次，两只母本都在
    expect(within(cards[0]).getByText('盒子01 第30位')).toBeTruthy();
    expect(within(cards[0]).getByText('盒子13 第24位')).toBeTruthy();
    expect(within(cards[0]).getByText('盒子10 第9位')).toBeTruthy();
    expect(screen.getByTestId('stud-tab-high')).toHaveTextContent('配窝建议1');

    // 一窝一只精灵：公 + 两只母 = 三个窝，一次勾上
    fireEvent.click(within(cards[0]).getByTestId('nest-pick'));
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 3/11 个窝');

    // 再点一次整组取消
    fireEvent.click(within(cards[0]).getByTestId('nest-pick'));
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 0/11 个窝');
  });

  test('低概率的母本共用高概率的种公：一起并进高概率卡，低概率里不再单独出现', () => {
    render(
      <NestPlanCard
        plans={[
          planOf([
            pairingOf(motherA, stud, { tier: 'normal60', natureName: '聪明', natureChance: 0.6 }),
            pairingOf(motherB, stud, { tier: 'normal30', natureName: '聪明', natureChance: 0.3 }),
          ]),
        ]}
      />,
    );

    // 一张「共用种公」卡：60% 的母本把共用的低概率母本带上
    expect(screen.getByTestId('stud-tab-high')).toHaveTextContent('配窝建议1');
    expect(screen.getByTestId('stud-tab-low')).toHaveTextContent('低概率0');
    const cards = screen.getAllByTestId('breed-suggestion');
    expect(cards).toHaveLength(1);
    expect(cards[0]).toHaveAttribute('data-layout', 'shared-stud');
    expect(within(cards[0]).getByText('盒子13 第24位')).toBeTruthy();
    expect(within(cards[0]).getByText('盒子10 第9位')).toBeTruthy();
    // 两个母本各写自己的概率（高的 30%、低的 15%）
    expect(cards[0]).toHaveTextContent('30%聪明♂');
    expect(cards[0]).toHaveTextContent('15%聪明♂');

    // 低概率页签里不再重复这张卡
    fireEvent.click(screen.getByTestId('stud-tab-low'));
    expect(screen.getByTestId('stud-empty')).toHaveTextContent('没有低概率种公配对');
  });

  test('同名但不同个体的种公不合并（卡片仍按个体区分）', () => {
    const otherStud = male('stud2', '蒲公英', '盒子01 第28位');
    render(
      <NestPlanCard
        plans={[
          planOf([
            pairingOf(motherA, stud, { natureName: '聪明' }),
            pairingOf(motherB, otherStud, { natureName: '聪明' }),
          ]),
        ]}
      />,
    );
    const cards = screen.getAllByTestId('breed-suggestion');
    expect(cards).toHaveLength(2);
    expect(cards.some((card) => card.getAttribute('data-layout') === 'shared-stud')).toBe(false);
    expect(screen.getByTestId('stud-tab-high')).toHaveTextContent('配窝建议2');
  });

  test('学院 1:2 的三只卡保持原样，不跟同公的普通卡混成一张', () => {
    const academy = male('ac', '鸭吉吉', '学院窝');
    const academyMother = female('am', '粉星仔', '盒子02 第1位');
    const normalMother = female('nm', '水滴蛇', '盒子03 第2位');
    const academyPairing = (partner: NestPet): NestPairing =>
      pairingOf(partner, academy, {
        tier: 'academy',
        academyParent: academy,
        partner,
        natureName: '固执',
        natureChance: 1,
      });
    render(
      <NestPlanCard
        plans={[
          planOf([
            academyPairing(academyMother),
            academyPairing(female('am2', '豆丁鱼', '盒子04 第3位')),
            pairingOf(normalMother, academy, { natureName: '聪明' }),
          ]),
        ]}
      />,
    );
    const cards = screen.getAllByTestId('breed-suggestion');
    expect(cards).toHaveLength(2);
    for (const card of cards) expect(card).not.toHaveAttribute('data-layout', 'shared-stud');
  });
});

describe('NestPlanCard 配窝建议（2026-11-18）', () => {
  const female = (key: string, name: string): NestPet => ({ ...nestPet(key, name), gender: '母' });
  const male = (key: string, name: string): NestPet => ({ ...nestPet(key, name), gender: '公' });
  const mother = female('m1', '母方兽');
  const father = male('f1', '种公兽');

  test('卡片头只写概率 + 性格，不再写蛋组（2026-11-19）', () => {
    render(
      <NestPlanCard
        plans={[
          planOf([
            pairingOf(mother, father, { groupIds: [2, 7] }),
            pairingOf(male('m2', '母方兽'), male('f2', '种公兽'), {
              groupIds: [8],
              natureName: '开朗',
            }),
          ]),
        ]}
      />,
    );
    const rows = screen.getAllByTestId('breed-suggestion');
    for (const row of rows) {
      const head = within(row).getByTestId('pairing-head');
      // 蛋组只在下面两张精灵卡里出现，卡头不再重复
      expect(within(head).queryAllByTestId('pairing-group-chip')).toHaveLength(0);
      expect(head).not.toHaveTextContent('组');
      expect(head).not.toHaveTextContent('双组');
      expect(head).not.toHaveTextContent('单组');
      expect(head).not.toHaveTextContent('补');
      expect(head).not.toHaveTextContent('种公');
    }
  });

  test('卡片不再标期望补格数（2026-11-18 用户口径）', () => {
    render(
      <NestPlanCard plans={[planOf([pairingOf(mother, father, { expectedValue: 2.4 })])]} />,
    );
    expect(screen.getByTestId('breed-suggestion')).not.toHaveTextContent('期望');
  });

  test('组别后面写公母平均声音，向下取整（97 / 100 → 98dB）', () => {
    const mother = { ...female('m', '母方兽'), voiceDb: 97 };
    const father = male('f', '种公兽');
    render(<NestPlanCard plans={[planOf([pairingOf(mother, father)])]} />);
    const head = within(screen.getByTestId('breed-suggestion')).getByTestId('pairing-head');
    expect(head).toHaveTextContent('98dB');
    expect(head).not.toHaveTextContent('99dB');
  });

  test('一条配窝 = 两张精灵背包卡，卡里有分贝 / 身高 / 体重', () => {
    const mother = { ...nestPet('m1', '母兽'), gender: '母' as const };
    const father = { ...nestPet('f1', '公兽'), heightPercent: 80, weightPercent: 40 };
    render(<NestPlanCard plans={[planOf([pairingOf(mother, father)])]} />);

    const cards = screen.getAllByTestId('breed-pet-card');
    expect(cards).toHaveLength(2);
    expect(cards[1]).toHaveTextContent('100dB');
    expect(cards[1]).toHaveTextContent('高80%');
    expect(cards[1]).toHaveTextContent('重40%');
  });

  test('卡片压成 86px 紧凑版：盒子位置在卡底，不再写编号', () => {
    const mother = { ...nestPet('m1', '母兽'), gender: '母' as const, box: '盒子8 第5位' };
    const father = { ...nestPet('f1', '公兽'), box: '盒子3 第1位' };
    render(<NestPlanCard plans={[planOf([pairingOf(mother, father)])]} />);

    const cards = screen.getAllByTestId('breed-pet-card');
    for (const card of cards) expect(card.className).toContain('h-[86px]');
    expect(cards[0]).toHaveTextContent('盒子8 第5位');
    expect(cards[1]).toHaveTextContent('盒子3 第1位');
    expect(cards[0]).not.toHaveTextContent('No.');
  });

  test('配窝卡保留完整形态名，长名字自动缩小字号', () => {
    const mother = { ...nestPet('m1', '蹦蹦种子_海神球形态'), gender: '母' as const };
    const father = { ...nestPet('f1', '公兽'), gender: '公' as const };
    render(<NestPlanCard plans={[planOf([pairingOf(mother, father)])]} />);

    const cards = screen.getAllByTestId('breed-pet-card');
    expect(cards[0]).toHaveTextContent('蹦蹦种子_海神球形态');
    // 2026-12-14 找回版：长名/中文名统一收敛到 text-[10px]（NestPlanCard.tsx:362-364），短名仍 text-[11px]
    expect(cards[0].querySelector('h4')?.className).toContain('text-[10px]');
    expect(cards[1]).toHaveTextContent('公兽');
    expect(cards[1].querySelector('h4')?.className).toContain('text-[11px]');
  });

  test('本号已收齐的蛋组标绿，没收齐的保持蓝色', () => {
    const mother = { ...nestPet('m1', '母兽'), gender: '母' as const };
    const father = { ...nestPet('f1', '公兽') };
    render(
      <NestPlanCard
        plans={[planOf([pairingOf(mother, father)])]}
        collectedGroupIdsByAccount={new Map([['账号甲', new Set([6])]])}
      />,
    );

    const firstCard = screen.getAllByTestId('breed-pet-card')[0];
    // 猫系测试精灵在动物组(6) + 拟人组(9)：6 已收齐 → 绿，9 还是缺口 → 原蓝色
    expect(firstCard.querySelector('[title="动物组（已收齐）"]')).not.toBeNull();
    expect(firstCard.querySelector('[title="拟人组"]')).not.toBeNull();
  });

  test('缺口清单与跨号兜底清单不再出现在配窝卡里（2026-11-19 用户口径）', () => {
    const plan: NestPlan = {
      ...planOf([]),
      unfilled: [{ groupId: 3, natureName: '认真', grade: '大婉', reason: 'has-mother' }],
      delegated: [
        { groupId: 2, natureName: '固执', grade: '大婉' as const, byAccount: '账号乙' },
      ],
    };
    render(<NestPlanCard plans={[plan]} />);
    expect(screen.queryByTestId('breed-unfilled')).toBeNull();
    expect(screen.queryByTestId('breed-delegated')).toBeNull();
    expect(screen.queryByText('缺带这个性格的公')).toBeNull();
    expect(screen.queryByText('由 账号乙 出蛋，孵好传过来')).toBeNull();
  });
  test('多账号用滑条切换；账号 tab 写勾选的「窝」且默认 0', () => {
    const breeder = { ...planOf([pairingOf(mother, father)]), account: '账号甲', nestsUsed: 2 };
    const receiver = {
      ...planOf([]),
      account: '账号乙',
      nestsUsed: 0,
      delegated: [
        { groupId: 2, natureName: '固执', grade: '大婉' as const, byAccount: '账号甲' },
      ],
    };
    render(
      <NestPlanCard
        plans={[breeder, receiver]}
        studRecommendationsByAccount={
          new Map([
            [
              '账号乙',
              [
                {
                  id: '3003|固执|大婉|2',
                  natureName: '固执',
                  displayName: '固执鸟',
                  groupIds: [2],
                  groupLabels: ['天空组'],
                  grade: '大婉' as const,
                  gameId: 3003,
                },
              ],
            ],
          ])
        }
      />,
    );

    expect(screen.getByTestId('breed-account-tabs')).toBeTruthy();
    const tabs = screen.getAllByTestId('breed-account-tab');
    // 2026-11-20：方案不再自动算窝数，默认是 0
    expect(tabs[0]).toHaveTextContent('账号甲0 窝');
    expect(tabs[1]).toHaveTextContent('账号乙待补');

    // 默认显示有配对的号，并写明这颗蛋还有谁在等
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('账号甲');
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 0/11 个窝');
    expect(screen.getByTestId('breed-receivers')).toHaveTextContent('账号乙');

    // 勾当前号的一对卡 = 母 + 公两个窝，只加这个号
    fireEvent.click(within(screen.getByTestId('breed-suggestion')).getByTestId('nest-pick'));
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 2/11 个窝');
    expect(screen.getAllByTestId('breed-account-tab')[0]).toHaveTextContent('2 窝');
    expect(screen.getAllByTestId('breed-account-tab')[1]).toHaveTextContent('待补');

    fireEvent.click(screen.getAllByTestId('breed-account-tab')[1]);
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('账号乙');
  });



  test('账号格按账号名排序，名字里的数字按数值', () => {
    const planFor = (account: string) => {
      const motherOf = { ...nestPet(`m-${account}`, '甲兽'), gender: '母' as const, account };
      const fatherOf = { ...nestPet(`f-${account}`, '乙兽'), account };
      return { ...planOf([pairingOf(motherOf, fatherOf)]), account };
    };
    render(<NestPlanCard plans={['账号10', '账号2', '大号'].map(planFor)} />);
    expect(screen.getAllByTestId('breed-account-tab').map((tab) => tab.textContent)).toEqual([
      '大号0 窝',
      '账号20 窝',
      '账号100 窝',
    ]);
  });

  test('种公都收齐的号也留在账号格：不写「全齐」，点开写都收齐了', () => {
    const worker = { ...planOf([pairingOf(mother, father)]), account: '账号10' };
    const full = { ...planOf([]), account: '账号2' };
    render(
      <NestPlanCard
        plans={[worker, full]}
        gapsByAccount={
          new Map([
            ['账号10', 5],
            ['账号2', 0],
          ])
        }
        studCompleteAccounts={new Set(['账号2'])}
      />,
    );

    expect(screen.getAllByTestId('breed-account-tab').map((tab) => tab.textContent)).toEqual([
      '账号20 窝',
      '账号100 窝',
    ]);
    // 默认仍看有内容的号，全齐号不抢默认选中
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('账号10');

    fireEvent.click(screen.getAllByTestId('breed-account-tab')[0]);
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('账号2');
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('种公都收齐了');
    expect(screen.getByTestId('breed-idle')).toHaveTextContent('本号种公都收齐了');
  });

  test('全齐号替别的号出蛋：配对卡写「全齐号 → 缺的号」', () => {
    const mother2 = { ...nestPet('m2', '甲兽'), gender: '母' as const, account: '账号2' };
    const father2 = { ...nestPet('f2', '乙兽'), account: '账号2' };
    const supplier = { ...planOf([pairingOf(mother2, father2)]), account: '账号2' };
    const receiver = {
      ...planOf([]),
      account: '账号10',
      delegated: [
        { groupId: 2, natureName: '固执', grade: '大婉' as const, byAccount: '账号2' },
      ],
    };
    render(
      <NestPlanCard
        plans={[supplier, receiver]}
        gapsByAccount={
          new Map([
            ['账号2', 0],
            ['账号10', 3],
          ])
        }
        studCompleteAccounts={new Set(['账号2'])}
      />,
    );

    fireEvent.click(screen.getAllByTestId('breed-account-tab')[0]);
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('可帮 1 个号补种公');
    expect(screen.getByTestId('breed-receivers')).toHaveTextContent('账号2 → 账号10');
  });


  test('账号 tab 只报勾选的窝数：方案本身占 11 个窝也默认 0', () => {
    const a = { ...planOf([pairingOf(mother, father)]), account: '账号甲', nestsUsed: 11 };
    const b = { ...planOf([pairingOf(mother, father)]), account: '账号乙', nestsUsed: 2 };
    render(<NestPlanCard plans={[a, b]} />);

    const tabs = screen.getAllByTestId('breed-account-tab');
    expect(tabs[0]).toHaveTextContent('0 窝');
    expect(tabs[1]).toHaveTextContent('0 窝');
    expect(tabs[0]).not.toHaveTextContent('对');
    // 勾一对（母 + 公）才 +2，且写的是「窝」不是「对」
    fireEvent.click(within(screen.getByTestId('breed-suggestion')).getByTestId('nest-pick'));
    expect(screen.getAllByTestId('breed-account-tab')[0]).toHaveTextContent('2 窝');
    expect(screen.getAllByTestId('breed-account-tab')[0]).not.toHaveTextContent('对');
  });

  test('账号标题写本号还差几个种公目标（按号各算）', () => {
    const plan = { ...planOf([pairingOf(mother, father)]), account: '账号甲' };
    render(
      <NestPlanCard plans={[plan]} gapsByAccount={new Map([['账号甲', 4]])} />,
    );
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('差 4 个种公目标');
  });

});

test('母本配窝：按出蛋的号分组，本号内线写概率+性格+性别，跨号线写传给谁', () => {
    const mother = { ...nestPet('m', '喵喵'), gender: '母' as const, nature: '开朗', voiceDb: 97 };
    const father = { ...nestPet('f', '喵喵'), gender: '公' as const, nature: '踏实' };
    const studMother = { ...nestPet('sm', '火豆丁'), gender: '母' as const };
    const studFather = { ...nestPet('sf', '火花'), gender: '公' as const };
    const plan = planOf([pairingOf(studMother, studFather)], []);
    const motherSuggestions = new Map([
      [
        '账号甲',
        {
          gapCount: 1,
          pairings: [
            {
              account: '账号甲',
              grade: '大婉' as const,
              eggGameId: 3001,
              eggName: '喵喵',
              groupIds: [6, 9],
              recommendedNatures: ['踏实'],
              mother,
              father,
              natureChance: 0.3,
              femaleChance: 0.5,
              motherGain: 0.15,
              studGain: 0.6,
              expectedValue: 0.75,
              sameSpecies: true,
              nestsNeeded: 2,
            },
          ],
          tasks: [
            {
              account: '账号甲',
              grade: '大婉' as const,
              eggGameId: 3001,
              eggName: '喵喵',
              groupIds: [6, 9],
              recommendedNatures: ['踏实'],
              sourceAccount: '账号乙',
              mother: { ...mother, account: '账号乙' },
              father: { ...father, account: '账号乙' },
              natureChance: 0.3,
              femaleChance: 0.2,
              chance: 0.06,
              sameSpecies: true,
            },
          ],
          helps: [],
          nestsUsed: 2,
        },
      ],
    ]);
    render(<NestPlanCard plans={[plan]} motherSuggestions={motherSuggestions} />);
    // 2026-11-20：账号下方的「母本配窝」标题已移除，直接进分组横条
    expect(screen.getByTestId('mother-nest')).toBeTruthy();
    expect(screen.getByTestId('mother-nest')).not.toHaveTextContent('母本配窝');
    // 2026-11-18：母本线写「概率+性格+性别」= 出母 50% × 性格 30%；不再标双收 / 占窝 / 期望
    const motherPairing = screen.getByTestId('mother-pairing');
    expect(motherPairing).toHaveTextContent('15%踏实♀');
    // 2026-11-20：卡头只按推荐性格写，不再混双亲自己的性格
    expect(motherPairing).not.toHaveTextContent('15%开朗♀');
    expect(motherPairing).not.toHaveTextContent('推荐性格');
    expect(motherPairing).not.toHaveTextContent('同种 · 双收');
    expect(within(motherPairing).getByText('98dB')).toBeInTheDocument();
    expect(motherPairing).not.toHaveTextContent('母本 +');
    expect(motherPairing).not.toHaveTextContent('种公 +');
    expect(motherPairing).not.toHaveTextContent('占 2 个窝');
    expect(motherPairing).not.toHaveTextContent('期望');
    // 2026-11-20：窝数不自动算，默认 0；勾一张母本卡 = 母 + 公两个窝
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 0/11 个窝');
    fireEvent.click(within(motherPairing).getByTestId('nest-pick'));
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 2/11 个窝');
    fireEvent.click(within(motherPairing).getByTestId('nest-pick'));
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 0/11 个窝');
    // 2026-11-20：跨号任务归到出蛋的号（账号乙）下面，不混在本号内线里
    expect(screen.queryByTestId('mother-task')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /账号乙/ }));
    expect(screen.getByTestId('mother-task')).toHaveTextContent('6%踏实♀');
    expect(screen.getByTestId('mother-task')).not.toHaveTextContent('6%开朗♀');
    // 2026-11-19：卡头去掉「跨号 · 传蛋」和蛋组，只留性格 / 百分比 / 性别
    const taskHead = screen.getByTestId('mother-task-head');
    expect(taskHead).not.toHaveTextContent('跨号');
    expect(taskHead).not.toHaveTextContent('动物组');
    expect(within(motherPairing).getByTestId('mother-pairing-head')).not.toHaveTextContent('动物组');
    // 谁传给谁：在出蛋号的卡片底部写目标号
    expect(screen.getByTestId('mother-task-flow')).toHaveTextContent('传给 账号甲');
    // 2026-11-19：摆位图已移除，不再画母本黄线
    expect(screen.queryByTestId('nest-layout')).toBeNull();
});

/** 造一张只有跨号母本任务的方案，专门验卡头性格过滤 */
const renderMotherTask = (motherNature: string, fatherNature: string): void => {
  const mother = { ...nestPet('m', '喵喵'), gender: '母' as const, nature: motherNature };
  const father = { ...nestPet('f', '喵喵'), gender: '公' as const, nature: fatherNature };
  const motherSuggestions = new Map([
    [
      '账号甲',
      {
        gapCount: 1,
        pairings: [],
        tasks: [
          {
            account: '账号甲',
            grade: '大婉' as const,
            eggGameId: 3001,
            eggName: '喵喵',
            groupIds: [6],
            recommendedNatures: [],
            sourceAccount: '账号乙',
            mother: { ...mother, account: '账号乙' },
            father: { ...father, account: '账号乙' },
            natureChance: 1,
            femaleChance: 0.5,
            chance: 0.5,
            sameSpecies: false,
          },
        ],
        helps: [],
        nestsUsed: 0,
      },
    ],
  ]);
  render(<NestPlanCard plans={[planOf([])]} motherSuggestions={motherSuggestions} />);
};


test('只有双方都是非八大性格时，卡头才写非八大性格', () => {
  renderMotherTask('调皮', '偏执');
  const head = screen.getByTestId('mother-task-head');
  expect(head).toHaveTextContent('15%调皮♀');
  expect(head).toHaveTextContent('15%偏执♀');
  // 「加入传蛋待办」按钮已按用户口径移除
  expect(screen.queryByTestId('mother-task-add')).toBeNull();
});

test('一方是八大性格时，不展示另一方的非八大性格', () => {
  renderMotherTask('开朗', '偏执');
  const head = screen.getByTestId('mother-task-head');
  expect(head).toHaveTextContent('15%开朗♀');
  expect(head).not.toHaveTextContent('偏执');
});

test('公退到非八大时才标「非八大公」，八大公不标（2026-11-19 用户口径）', () => {
  renderMotherTask('开朗', '忧郁');
  expect(screen.getByTestId('mother-task-head')).toHaveTextContent('非八大公');
});

test('公是八大性格时不写「非八大公」', () => {
  renderMotherTask('开朗', '固执');
  expect(screen.queryByTestId('mother-non-eight-stud')).toBeNull();
});

test('未收集的母本不进「低概率」：低概率只放本号已有母本的线', () => {
  const motherSuggestions = new Map([
    [
      '账号甲',
      {
        gapCount: 1,
        pairings: [],
        tasks: [],
        helps: [
          {
            eggGameId: 3001,
            eggName: '喵喵',
            groupIds: [6, 9],
            recommendedNatures: ['踏实'],
            bestNatureChance: 0.6,
            femaleChance: 0.5,
          },
        ],
        nestsUsed: 0,
      },
    ],
  ]);
  render(
    <NestPlanCard
      plans={[planOf([])]}
      motherSuggestions={motherSuggestions}
    />,
  );
  // 未收集母本只算缺口，不进低概率；页签仍然在，方便去「缺口」看
  expect(screen.getByTestId('mother-tab-low')).toHaveTextContent('低概率0');
  fireEvent.click(screen.getByTestId('mother-tab-low'));
  expect(screen.queryByTestId('mother-help')).toBeNull();
  expect(screen.getByTestId('mother-low')).toHaveTextContent('没有低概率配窝');
});

test('本号已有母本、出母只有 20% 的线并进「低概率」，不再单开牢五门（2026-11-20 用户口径）', () => {
  const mother = { ...nestPet('sm', '阿米亚特'), gender: '母' as const, nature: '固执' };
  const father = { ...nestPet('sf', '阿米亚特'), gender: '公' as const, nature: '固执' };
  const motherSuggestions = new Map([
    [
      '账号甲',
      {
        gapCount: 1,
        pairings: [],
        tasks: [],
        helps: [
          {
            eggGameId: 3001,
            eggName: '阿米亚特',
            groupIds: [2, 11],
            recommendedNatures: ['固执'],
            bestNatureChance: 0.6,
            femaleChance: 0.2,
            mother,
            father,
          },
        ],
        nestsUsed: 0,
      },
    ],
  ]);
  render(<NestPlanCard plans={[planOf([])]} motherSuggestions={motherSuggestions} />);
  expect(screen.queryByTestId('mother-tab-scarce')).toBeNull();
  expect(screen.getByTestId('mother-tab-low')).toHaveTextContent('低概率1');
  fireEvent.click(screen.getByTestId('mother-tab-low'));
  const card = within(screen.getByTestId('mother-low')).getByTestId('mother-help');
  expect(card).toHaveTextContent('阿米亚特');
  // 12% = 推荐性格 60% × 出母 20%，不再另写一串「出母 20% · 到手 12%」
  expect(card).toHaveTextContent('12%固执');
  expect(card).not.toHaveTextContent('未收集');
});

test('本号有这只母本：求助卡用真实母本 + 配对种公，不换成空位卡（2026-11-20）', () => {
  const mother = { ...nestPet('hm', '阿米亚特'), gender: '母' as const, nature: '固执' };
  const father = { ...nestPet('hf', '阿米亚特'), gender: '公' as const, nature: '固执' };
  const motherSuggestions = new Map([
    [
      '账号甲',
      {
        gapCount: 1,
        pairings: [],
        tasks: [],
        helps: [
          {
            eggGameId: 3001,
            eggName: '阿米亚特',
            groupIds: [2, 11],
            recommendedNatures: ['固执'],
            bestNatureChance: 0.3,
            femaleChance: 0.2,
            mother,
            father,
          },
        ],
        nestsUsed: 0,
      },
    ],
  ]);
  render(<NestPlanCard plans={[planOf([])]} motherSuggestions={motherSuggestions} />);
  fireEvent.click(screen.getByTestId('mother-tab-low'));
  const card = screen.getByTestId('mother-help');
  expect(card).toHaveTextContent('阿米亚特');
  expect(within(card).getAllByTestId('breed-pet-card')).toHaveLength(2);
  expect(screen.queryByTestId('mother-help-action-card')).toBeNull();
});

test('小组下线（2026-12-08）：配窝建议里不再有「小组求助」按钮或字样', () => {
  const mother = { ...nestPet('gm', '喵喵'), gender: '母' as const, nature: '开朗' };
  const father = { ...nestPet('gf', '喵喵'), gender: '公' as const, nature: '踏实' };
  const motherSuggestions = new Map([
    [
      '账号甲',
      {
        gapCount: 1,
        pairings: [
          {
            account: '账号甲',
            grade: '大婉' as const,
            eggGameId: 3001,
            eggName: '喵喵',
            groupIds: [6],
            recommendedNatures: ['踏实'],
            mother,
            father,
            natureChance: 0.6,
            femaleChance: 0.5,
            motherGain: 0.3,
            studGain: 0,
            expectedValue: 0.3,
            sameSpecies: true,
            nestsNeeded: 2,
          },
        ],
        tasks: [],
        helps: [],
        nestsUsed: 2,
      },
    ],
  ]);
  render(<NestPlanCard plans={[planOf([])]} motherSuggestions={motherSuggestions} />);
  expect(screen.queryByTestId('mother-seek-help')).toBeNull();
  expect(document.body.textContent).not.toContain('小组');
});

test('本号已有母本、出母 100% 但推荐性格只有 30% 的蛋也在「低概率」横条', () => {
  const mother = { ...nestPet('dm', '大耳帽兜'), gender: '母' as const, nature: '平和' };
  const father = { ...nestPet('df', '大耳帽兜'), gender: '公' as const, nature: '踏实' };
  const motherSuggestions = new Map([
    [
      '账号甲',
      {
        gapCount: 1,
        pairings: [],
        tasks: [],
        helps: [
          {
            eggGameId: 3001,
            eggName: '大耳帽兜',
            groupIds: [7, 9],
            recommendedNatures: ['平和', '踏实'],
            bestNatureChance: 0.3,
            femaleChance: 1,
            mother,
            father,
          },
        ],
        nestsUsed: 0,
      },
    ],
  ]);
  render(<NestPlanCard plans={[planOf([])]} motherSuggestions={motherSuggestions} />);
  expect(screen.queryByTestId('mother-tab-scarce')).toBeNull();
  fireEvent.click(screen.getByTestId('mother-tab-low'));
  const card = within(screen.getByTestId('mother-low')).getByTestId('mother-help');
  expect(card).toHaveTextContent('30%平和');
  expect(within(card).queryByTestId('mother-female-rate')).toBeNull();
});

test('同一源号同一颗蛋只出一张卡：留最高概率的一对，目标号合并（2026-11-20）', () => {
  const mother = { ...nestPet('m', '喵喵'), gender: '母' as const, nature: '开朗' };
  const fatherA = { ...nestPet('fa', '公A'), gender: '公' as const, nature: '踏实' };
  const fatherB = { ...nestPet('fb', '公B'), gender: '公' as const, nature: '踏实' };
  const taskOf = (father: NestPet, chance: number) => ({
    account: '账号甲',
    grade: '大婉' as const,
    eggGameId: 3001,
    eggName: '喵喵',
    groupIds: [6],
    recommendedNatures: ['踏实'],
    sourceAccount: '账号乙',
    mother,
    father,
    natureChance: chance,
    femaleChance: 1,
    chance,
    sameSpecies: false,
  });
  const motherSuggestions = new Map([
    [
      '账号甲',
      {
        gapCount: 1,
        pairings: [],
        tasks: [taskOf(fatherA, 0.6), taskOf(fatherB, 0.48)],
        helps: [],
        nestsUsed: 0,
      },
    ],
  ]);
  render(<NestPlanCard plans={[planOf([])]} motherSuggestions={motherSuggestions} />);
  // 默认切到出蛋号账号乙：同一颗蛋只有一张卡，且是概率更高的公A
  const cards = screen.getAllByTestId('mother-task');
  expect(cards).toHaveLength(1);
  expect(cards[0]).toHaveTextContent('公A');
  expect(cards[0]).not.toHaveTextContent('公B');
  expect(screen.getByTestId('mother-task-flow')).toHaveTextContent('传给 账号甲');
  expect(screen.getByTestId('breed-account-name')).toHaveTextContent('账号乙');
});

describe('NestPlanCard 空方案提示', () => {
  test('页面给了提示语时用页面文案（目标全收齐不再让用户去覆盖度找缺口）', () => {
    render(<NestPlanCard plans={[planOf([])]} emptyNote="种公目标已全部收集，不用再配窝" />);
    expect(screen.getByTestId('breed-empty')).toHaveTextContent('种公目标已全部收集');
  });

  test('没给提示语时保留原来的排查提示', () => {
    render(<NestPlanCard plans={[planOf([])]} />);
    expect(screen.getByTestId('breed-empty')).toHaveTextContent('先到「覆盖度」');
  });
});

describe('NestPlanCard section 联动（2026-11-20 用户口径）', () => {
  const motherPet = { ...nestPet('m', '喵喵'), gender: '母' as const, nature: '开朗', voiceDb: 97 };
  const fatherPet = { ...nestPet('f', '喵喵'), gender: '公' as const, nature: '踏实' };
  const studMother = { ...nestPet('sm', '火豆丁'), gender: '母' as const };
  const studFather = { ...nestPet('sf', '火花'), gender: '公' as const };
  const plan = planOf([pairingOf(studMother, studFather)]);
  const motherSuggestions = new Map([
    [
      '账号甲',
      {
        gapCount: 1,
        pairings: [
          {
            account: '账号甲',
            grade: '大婉' as const,
            eggGameId: 3001,
            eggName: '喵喵',
            groupIds: [6],
            recommendedNatures: ['踏实'],
            mother: motherPet,
            father: fatherPet,
            natureChance: 0.3,
            femaleChance: 0.5,
            motherGain: 0.15,
            studGain: 0.6,
            expectedValue: 0.75,
            sameSpecies: true,
            nestsNeeded: 2,
          },
        ],
        tasks: [],
        helps: [],
        nestsUsed: 2,
      },
    ],
  ]);

  test('section="studs"：只显示种公配对，隐藏母本配窝', () => {
    render(<NestPlanCard plans={[plan]} motherSuggestions={motherSuggestions} section="studs" />);
    expect(screen.getAllByTestId('breed-suggestion').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('mother-nest')).toBeNull();
  });

  test('section="mothers"：只显示母本配窝，隐藏种公配对', () => {
    render(<NestPlanCard plans={[plan]} motherSuggestions={motherSuggestions} section="mothers" />);
    expect(screen.getByTestId('mother-nest')).toBeTruthy();
    expect(screen.queryByTestId('breed-list')).toBeNull();
  });

  test('勾选存本地：去别的页面再回来，窝数还在', () => {
    const props = { plans: [plan], motherSuggestions, section: 'studs' as const };
    const { unmount } = render(<NestPlanCard {...props} />);
    fireEvent.click(within(screen.getByTestId('breed-suggestion')).getByTestId('nest-pick'));
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 2/11 个窝');

    unmount();
    render(<NestPlanCard {...props} />);
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 2/11 个窝');
  });

  test('种公卡和母本卡共用同一份窝数（勾过的切换分区不丢）', () => {
    const { rerender } = render(
      <NestPlanCard plans={[plan]} motherSuggestions={motherSuggestions} section="studs" />,
    );
    fireEvent.click(within(screen.getByTestId('breed-suggestion')).getByTestId('nest-pick'));
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 2/11 个窝');

    rerender(<NestPlanCard plans={[plan]} motherSuggestions={motherSuggestions} section="mothers" />);
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 2/11 个窝');
    fireEvent.click(within(screen.getByTestId('mother-pairing')).getByTestId('nest-pick'));
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 4/11 个窝');
  });

  test('同一只精灵被两张卡勾选时只占一个窝', () => {
    const motherA = { ...nestPet('ma', '喵喵'), gender: '母' as const };
    const motherB = { ...nestPet('mb', '喵喵'), gender: '母' as const };
    const sharedFather = { ...nestPet('ff', '喵喵'), gender: '公' as const };
    const pairing = (mother: NestPet): MotherNestPairing => ({
      account: '账号甲',
      grade: '大婉',
      eggGameId: 3001,
      eggName: '喵喵',
      groupIds: [6],
      recommendedNatures: ['踏实'],
      mother,
      father: sharedFather,
      natureChance: 0.3,
      femaleChance: 0.5,
      motherGain: 0.15,
      studGain: 0.6,
      expectedValue: 0.75,
      sameSpecies: true,
      nestsNeeded: 2,
    });
    const suggestions = new Map([
      [
        '账号甲',
        {
          gapCount: 2,
          pairings: [pairing(motherA), pairing(motherB)],
          tasks: [],
          helps: [],
          nestsUsed: 4,
        },
      ],
    ]);
    render(
      <NestPlanCard plans={[planOf([])]} motherSuggestions={suggestions} section="mothers" />,
    );

    const picks = screen.getAllByTestId('nest-pick');
    fireEvent.click(picks[0]);
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 2/11 个窝');
    // 第二张卡的母本不同、公是同一只：只再占一个窝，不是两个
    fireEvent.click(picks[1]);
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 3/11 个窝');
  });

  test('section="studs"：只有母本建议、没有种公方案的号不进滑条', () => {
    // plan 没有任何种公配对 / 缺口 / 等蛋 → 种公视角下没有可显示的号
    render(
      <NestPlanCard
        plans={[planOf([])]}
        motherSuggestions={motherSuggestions}
        section="studs"
        emptyNote="没有能自己孵的方案"
      />,
    );
    expect(screen.getByTestId('breed-empty')).toHaveTextContent('没有能自己孵的方案');
  });

});

/**
 * 看板宽横屏（≥1120px）会同时挂两份 `NestPlanCard`（左「种公推荐」、右「母本缺口」）。
 * 窝数勾选必须只有**一份**状态：一边勾了，另一边立刻同步，不能各记一份、后写的覆盖先写的。
 */
describe('宽横屏两栏共用一份窝数（R2-P1-02）', () => {
  const female = { ...nestPet('m', '乙兽'), gender: '母' as const };
  const male = { ...nestPet('f', '甲兽'), gender: '公' as const };
  const plan = planOf([pairingOf(female, male)]);

  test('两栏同时存在时勾选不丢：左栏勾一窝，右栏同账号窝数同步，刷新后仍是同一数字', () => {
    const view = render(
      <>
        <NestPlanCard plans={[plan]} section="studs" />
        <NestPlanCard plans={[plan]} section="studs" />
      </>,
    );

    const heads = () => screen.getAllByTestId('breed-account-name').map((node) => node.textContent);
    expect(heads()).toHaveLength(2);
    expect(heads()[0]).toContain('用 0/11 个窝');
    expect(heads()[1]).toContain('用 0/11 个窝');

    // 左栏勾一对（母 + 公）= 两个窝
    fireEvent.click(screen.getAllByTestId('nest-pick')[0]);

    expect(heads()[0]).toContain('用 2/11 个窝');
    expect(heads()[1]).toContain('用 2/11 个窝');

    // 落盘在旧 key 上：重开页面（重新挂载、只从存储读）仍是同一个数字
    expect(
      Object.values(JSON.parse(localStorage.getItem('roco.nestPicks.v1') ?? '{}')),
    ).toEqual([true]);

    view.unmount();
    render(<NestPlanCard plans={[plan]} section="studs" />);
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 2/11 个窝');
  });
});

/** 可手动触发的 IntersectionObserver mock（模拟滚动到底加载下一批） */
function stubIntersectionObserver() {
  type Pending = { target: Element; notify: (entry: Partial<IntersectionObserverEntry>) => void };
  const pending: Pending[] = [];
  class MockIntersectionObserver {
    private readonly callback: IntersectionObserverCallback;
    constructor(callback: IntersectionObserverCallback) { this.callback = callback; }
    observe(target: Element) {
      pending.push({
        target,
        notify: (entry) =>
          this.callback(
            [{ ...entry, target } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          ),
      });
    }
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  return pending;
}

/**
 * 配窝建议默认 5 条 + 滚动到底懒加载一页（2026-12-18 用户口径：去掉「显示更多 +20 条」按钮）：
 * 两个页签都先放 5 条，哨兵进入视口就自动多放 20 条，避免一进来就铺几十张卡。
 */
describe('配窝建议懒加载（2026-11-24 引入 / 2026-12-18 改为滚动触发）', () => {
  test('种公推荐默认 5 条，哨兵进入视口自动加载，直到全部', () => {
    const pending = stubIntersectionObserver();
    const pairings = Array.from({ length: 30 }, (_, index) => ({
      mother: { ...nestPet(`m${index}`, `母${index}`), gender: '母' as const },
      father: { ...nestPet(`f${index}`, `公${index}`), gender: '公' as const },
    })).map(({ mother, father }) => pairingOf(mother, father));

    render(<NestPlanCard plans={[planOf(pairings)]} />);

    expect(screen.getAllByTestId('breed-suggestion')).toHaveLength(5);
    expect(screen.getByTestId('stud-tab-high')).toHaveTextContent('配窝建议30');
    expect(screen.queryByTestId('stud-show-more')).toBeNull();
    const sentinel = pending.find((p) => (p.target as HTMLElement).dataset?.testid === 'stud-lazy-sentinel');
    expect(sentinel).toBeDefined();
    expect(screen.getByTestId('stud-lazy-sentinel')).toBeTruthy();

    act(() => sentinel!.notify({ isIntersecting: true }));
    expect(screen.getAllByTestId('breed-suggestion')).toHaveLength(25);

    act(() => sentinel!.notify({ isIntersecting: true }));
    expect(screen.getAllByTestId('breed-suggestion')).toHaveLength(30);
    expect(screen.queryByTestId('stud-lazy-sentinel')).toBeNull();
  });

  test('母本缺口默认 5 条，哨兵触发后自动展开剩余', () => {
    const pending = stubIntersectionObserver();
    const tasks: MotherNestTask[] = Array.from({ length: 6 }, (_, index) => ({
      account: '账号甲',
      grade: '大婉',
      eggGameId: 3000 + index,
      eggName: `蛋${index}`,
      groupIds: [6],
      recommendedNatures: ['固执'],
      sourceAccount: '账号乙',
      mother: { ...nestPet(`m${index}`, `母${index}`), gender: '母' as const },
      father: { ...nestPet(`f${index}`, `公${index}`), gender: '公' as const },
      natureChance: 0.6,
      femaleChance: 0.5,
      chance: 0.3,
      sameSpecies: false,
    }));

    render(
      <NestPlanCard
        section="mothers"
        plans={[planOf([])]}
        motherSuggestions={
          new Map([
            [
              '账号甲',
              {
                gapCount: 6,
                pairings: [],
                tasks,
                helps: [],
                lowPairings: [],
                nestsUsed: 0,
              },
            ],
          ])
        }
      />,
    );

    expect(screen.getAllByTestId('mother-task')).toHaveLength(5);
    expect(screen.getByTestId('mother-tab-high')).toHaveTextContent('配窝建议6');
    expect(screen.queryByTestId('mother-show-more')).toBeNull();
    const sentinel = pending.find((p) => (p.target as HTMLElement).dataset?.testid === 'mother-lazy-sentinel');
    expect(sentinel).toBeDefined();

    act(() => sentinel!.notify({ isIntersecting: true }));

    expect(screen.getAllByTestId('mother-task')).toHaveLength(6);
    expect(screen.queryByTestId('mother-lazy-sentinel')).toBeNull();
  });
});

describe('单选账号时把“别人补我”的线算进本号（2026-11-24）', () => {
  test('本号缺口卡只读、计入本号配窝建议；出蛋号仍可勾选占窝', () => {
    const mother = {
      ...nestPet('src-m', '海盔虫'),
      account: '账号乙',
      gender: '母' as const,
      nature: '沉默',
    };
    const father = {
      ...nestPet('src-f', '翡翠水母'),
      account: '账号乙',
      gender: '公' as const,
      nature: '沉默',
    };
    const task: MotherNestTask = {
      account: '账号甲',
      grade: '大婉',
      eggGameId: 3001,
      eggName: '海盔虫',
      groupIds: [6],
      recommendedNatures: ['沉默'],
      sourceAccount: '账号乙',
      mother,
      father,
      natureChance: 0.6,
      femaleChance: 0.5,
      chance: 0.3,
      sameSpecies: false,
    };
    const motherSuggestions = new Map([
      [
        '账号甲',
        {
          gapCount: 1,
          pairings: [],
          tasks: [task],
          helps: [],
          lowPairings: [],
          nestsUsed: 0,
        },
      ],
    ]);
    const planB = { ...planOf([]), account: '账号乙' };

    render(
      <NestPlanCard
        plans={[planOf([]), planB]}
        motherSuggestions={motherSuggestions}
        selectedAccounts={['账号甲']}
        accountFilterActive
        section="mothers"
      />,
    );

    // 默认停在“需要补”的本号：这张跨号卡只读，不占本号窝
    expect(screen.getByTestId('mother-tab-high')).toHaveTextContent('配窝建议1');
    const incoming = screen.getByTestId('mother-task');
    expect(incoming).toHaveTextContent('账号乙');
    expect(incoming).toHaveTextContent('不占本号窝');
    expect(within(incoming).queryByTestId('nest-pick')).toBeNull();
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 0/11 个窝');

    // 出蛋号（账号乙）下面还是可勾选的那张，勾一次占母 + 公两个窝
    fireEvent.click(screen.getByRole('button', { name: /账号乙/ }));
    const outgoing = screen.getByTestId('mother-task');
    expect(outgoing).toHaveTextContent('传给 账号甲');
    fireEvent.click(within(outgoing).getByTestId('nest-pick'));
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 2/11 个窝');

    // 回到本号：仍然 0 窝，跨号卡不占本号
    fireEvent.click(screen.getByRole('button', { name: /账号甲/ }));
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 0/11 个窝');
  });
});

/** 家园卡底部的个体三维（2026-11-24）：缺数据要能看出来，不能静默留白 */
describe('家园卡三维渲染兜底', () => {
  const homePet = (extra: Partial<PairCardPet> = {}): PairCardPet => ({
    key: 'home-1',
    gameId: 3001,
    name: '甲兽',
    gender: '公',
    nature: '固执',
    ...extra,
  });

  test('没有三维数据时三格显示「—」，行上带「未采集」说明', () => {
    render(<PairingPetCard pet={homePet()} collectedGroupIds={new Set()} home />);

    const texts = [0, 1, 2].map((index) => screen.getByTestId(`breed-pet-stat-${index}`).textContent);
    expect(texts).toEqual(['—', '—', '—']);
    // 用户能分清「没采到」和「这版没这功能」
    expect(screen.getByTestId('breed-pet-stats').getAttribute('title')).toContain('未采集');
  });

  test('有三维时照常显示，缺的那一项才算「真的没加成」（留白，不写「—」）', () => {
    render(
      <PairingPetCard
        pet={homePet({
          individualBonuses: [
            { name: '物攻', value: 8 },
            { name: '速度', value: 10 },
          ],
        })}
        collectedGroupIds={new Set()}
        home
      />,
    );

    expect(screen.getByTestId('breed-pet-stat-0')).toHaveTextContent('物攻+8');
    expect(screen.getByTestId('breed-pet-stat-1')).toHaveTextContent('速度+10');
    expect(screen.getByTestId('breed-pet-stat-2').textContent).toBe('');
    expect(screen.getByTestId('breed-pet-stats').getAttribute('title')).toBeNull();
  });
});

describe('家园卡异色头像（2026-12-26）', () => {
  const AVATAR_CDN = 'https://game.gtimg.cn/images/rocom/rocodata/jingling/3001';
  const homePet = (extra: Partial<PairCardPet> = {}): PairCardPet => ({
    key: 'home-shiny',
    gameId: 3001,
    name: '喵喵',
    gender: '母',
    nature: '胆小',
    voiceDb: 97,
    medalBody: '大块头',
    heightPercent: 50,
    weightPercent: 60,
    individualBonuses: [{ name: '物攻', value: 8 }],
    ...extra,
  });
  const avatarSrc = (): string => (screen.getByTestId('pet-avatar') as HTMLImageElement).src;

  test('isShiny 为 true 用 icon_yise.png；未传和 false 仍是普通 icon.png', () => {
    const view = render(
      <PairingPetCard pet={homePet({ isShiny: true })} collectedGroupIds={new Set()} home />,
    );
    expect(avatarSrc()).toBe(`${AVATAR_CDN}/icon_yise.png`);

    view.rerender(<PairingPetCard pet={homePet()} collectedGroupIds={new Set()} home />);
    expect(avatarSrc()).toBe(`${AVATAR_CDN}/icon.png`);

    view.rerender(
      <PairingPetCard pet={homePet({ isShiny: false })} collectedGroupIds={new Set()} home />,
    );
    expect(avatarSrc()).toBe(`${AVATAR_CDN}/icon.png`);

    // 没传 isShiny 的共享调用方（非家园卡）也保持普通头像，不无辜改图
    view.rerender(<PairingPetCard pet={homePet()} collectedGroupIds={new Set()} />);
    expect(avatarSrc()).toBe(`${AVATAR_CDN}/icon.png`);
  });

  test('异色只换头像：文本、卡片样式与 44px 头像位置都不变', () => {
    const view = render(<PairingPetCard pet={homePet()} collectedGroupIds={new Set()} home />);
    const beforeHTML = view.container.innerHTML;
    const beforeText = screen.getByTestId('breed-pet-card').textContent;
    const beforeClass = screen.getByTestId('breed-pet-card').className;
    const beforeAvatar = screen.getByTestId('pet-avatar');
    const beforeAvatarSrc = (beforeAvatar as HTMLImageElement).src;
    const beforeAvatarClass = beforeAvatar.className;
    const beforeAvatarBoxClass = beforeAvatar.parentElement?.className;

    view.rerender(
      <PairingPetCard pet={homePet({ isShiny: true })} collectedGroupIds={new Set()} home />,
    );

    const afterAvatar = screen.getByTestId('pet-avatar') as HTMLImageElement;
    expect(afterAvatar.src).toBe(`${AVATAR_CDN}/icon_yise.png`);
    expect(screen.getByTestId('breed-pet-card').textContent).toBe(beforeText);
    expect(screen.getByTestId('breed-pet-card').className).toBe(beforeClass);
    expect(afterAvatar.className).toBe(beforeAvatarClass);
    expect(afterAvatar.className).toContain('h-11');
    expect(afterAvatar.className).toContain('w-11');
    expect(afterAvatar.parentElement?.className).toBe(beforeAvatarBoxClass);
    // 除了头像地址，整张卡的 HTML（文字、奖牌、布局、三维条）一字不差
    expect(view.container.innerHTML.replace(afterAvatar.src, beforeAvatarSrc)).toBe(beforeHTML);
  });
});

describe('看板横屏母本高概率列表的两列网格（2026-12-19 回归）', () => {
  test('横屏时配窝卡直接作为 mother-high 的网格项，不被单一包裹层挤成一列', () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === '(orientation: landscape)',
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      const mother = { ...nestPet('hm', '喵喵'), gender: '母' as const, nature: '开朗', voiceDb: 97 };
      const father = { ...nestPet('hf', '喵喵'), gender: '公' as const, nature: '踏实' };
      const makePairing = (index: number): MotherNestPairing => ({
        account: '账号甲',
        grade: '大婉' as const,
        eggGameId: 3001 + index,
        eggName: `蛋${index}`,
        groupIds: [6, 9],
        recommendedNatures: ['踏实'],
        mother: { ...mother, key: `hm${index}`, name: `母${index}` },
        father: { ...father, key: `hf${index}`, name: `公${index}` },
        natureChance: 0.3,
        femaleChance: 0.5,
        motherGain: 0.15,
        studGain: 0.6,
        expectedValue: 0.75,
        sameSpecies: true,
        nestsNeeded: 2,
      });
      const motherSuggestions = new Map([
        [
          '账号甲',
          {
            gapCount: 3,
            pairings: [makePairing(0), makePairing(1), makePairing(2)],
            tasks: [],
            helps: [],
            nestsUsed: 6,
          },
        ],
      ]);
      render(
        <NestPlanCard
          plans={[planOf([])]}
          motherSuggestions={motherSuggestions}
          section="mothers"
        />,
      );
      const grid = screen.getByTestId('mother-high');
      const cards = within(grid).getAllByTestId('mother-pairing');
      expect(cards).toHaveLength(3);
      // 两列网格靠直接子项分列：卡片若被整个包进一个 div，网格只剩一格 → 收起右栏时两列变一列
      for (const card of cards) expect(card.parentElement).toBe(grid);
    } finally {
      window.matchMedia = original;
    }
  });
});

/**
 * 2026-12-19 用户口径：母本缺口在「配窝建议」右侧新增同级分组「一公二母」——
 * 一只种公能补两个母本缺口；一组一行三张卡（母-公-母），种公只画一次。
 */
describe('母本缺口 · 一公二母同级分组（2026-12-19）', () => {
  const duoMother = (key: string, name: string, voiceDb = 97): NestPet => ({
    ...nestPet(key, name),
    gender: '母' as const,
    nature: '开朗',
    voiceDb,
  });
  const duoFather = (key = 'df', name = '公兽'): NestPet => ({
    ...nestPet(key, name),
    gender: '公' as const,
    nature: '踏实',
    voiceDb: 100,
  });
  const duoPairing = (
    mother: NestPet,
    father: NestPet,
    eggGameId: number,
  ): MotherNestPairing => ({
    account: '账号甲',
    grade: '大婉' as const,
    eggGameId,
    eggName: mother.name,
    groupIds: [6, 9],
    recommendedNatures: ['踏实'],
    mother,
    father,
    natureChance: 0.3,
    femaleChance: 0.5,
    motherGain: 0.15,
    studGain: 0.6,
    expectedValue: 0.75,
    sameSpecies: true,
    nestsNeeded: 2,
  });
  const renderWithSuggestions = (
    suggestions: {
      pairings: MotherNestPairing[];
      tasks: MotherNestTask[];
    },
  ) =>
    render(
      <NestPlanCard
        plans={[planOf([])]}
        section="mothers"
        motherSuggestions={
          new Map([
            [
              '账号甲',
              {
                gapCount: suggestions.pairings.length + suggestions.tasks.length,
                pairings: suggestions.pairings,
                tasks: suggestions.tasks,
                helps: [],
                nestsUsed: 0,
              },
            ],
          ])
        }
      />,
    );

  const originalMatchMedia = window.matchMedia;
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });
  /** 控制 useLandscape()：竖屏（默认 jsdom）走精灵背包竖屏卡，横屏走配窝紧凑卡 */
  const setLandscapeMatch = (landscape: boolean): void => {
    window.matchMedia = ((query: string) => ({
      matches: landscape && query === '(orientation: landscape)',
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  };

  test('「一公二母」是配窝建议右侧的同级页签，默认不显示，计数按组算', () => {
    const father = duoFather();
    renderWithSuggestions({
      pairings: [
        duoPairing(duoMother('m1', '母甲'), father, 3001),
        duoPairing(duoMother('m2', '母乙'), father, 3002),
        duoPairing(duoMother('m3', '母丙'), duoFather('df2', '公二'), 3003),
      ],
      tasks: [],
    });

    const tabs = within(screen.getByTestId('mother-tabs'));
    const labels = tabs.getAllByRole('button').map((button) => button.textContent);
    expect(labels[0]).toMatch(/^配窝建议/);
    expect(labels[1]).toMatch(/^一公二母/);
    expect(labels[2]).toMatch(/^低概率/);
    expect(screen.getByTestId('mother-tab-high')).toHaveTextContent('配窝建议3');
    // 同一只种公的 2 个母本缺口并成 1 组；单独的父本不算「一公二母」
    expect(screen.getByTestId('mother-tab-duo')).toHaveTextContent('一公二母1');
    // 默认仍停在配窝建议：原来的逐条卡片不变，新分组不抢默认视角
    expect(screen.queryByTestId('mother-duo')).toBeNull();
    expect(screen.getAllByTestId('mother-pairing')).toHaveLength(3);
  });

  test('一公二母一组一行三张精灵卡（母-公-母），种公只画一次，两只母本各带自己的概率卡头', () => {
    setLandscapeMatch(true);
    const father = duoFather();
    renderWithSuggestions({
      pairings: [
        duoPairing(duoMother('m1', '母甲'), father, 3001),
        duoPairing(duoMother('m2', '母乙'), father, 3002),
      ],
      tasks: [],
    });

    fireEvent.click(screen.getByTestId('mother-tab-duo'));

    expect(screen.getByTestId('mother-tab-duo')).toHaveAttribute('aria-pressed', 'true');
    const duoRoot = screen.getByTestId('mother-duo');
    const cards = within(duoRoot).getAllByTestId('mother-duo-card');
    expect(cards).toHaveLength(1);
    const card = cards[0];
    // 2026-12-19 用户口径：配窝卡片里不再写「一公二母…」那一行文案（分组名在页签上）
    expect(within(card).queryByTestId('mother-duo-chip')).toBeNull();
    expect(within(card).queryByTestId('mother-duo-head')).toBeNull();
    expect(card).not.toHaveTextContent('一公二母');
    expect(card).not.toHaveTextContent('1 只种公 · 补 2 个母本缺口');
    const grid = within(card).getByTestId('mother-duo-cards');
    // 三张精灵卡是同一个三列网格的直接子项：CSS 上就是一行三张
    expect(grid.className).toContain('grid-cols-3');
    const petCards = within(grid).getAllByTestId('breed-pet-card');
    expect(petCards).toHaveLength(3);
    for (const petCard of petCards) expect(petCard.parentElement).toBe(grid);
    // 顺序：母-公-母；公只出现一次
    expect(petCards.map((petCard) => petCard.querySelector('h4')?.textContent)).toEqual([
      '母甲',
      '公兽',
      '母乙',
    ]);
    // 种公只画一次：三张精灵卡里只有中间那张是公
    expect(petCards.filter((petCard) => petCard.textContent?.includes('公兽'))).toHaveLength(1);
    // 两只母本各自的卡头都还在：15%踏实♀ / 98dB（97 与 100 的平均）
    const heads = within(card).getAllByTestId('mother-pairing-head');
    expect(heads).toHaveLength(2);
    for (const head of heads) {
      expect(head).toHaveTextContent('15%踏实♀');
      expect(head).toHaveTextContent('98dB');
      // 子代性格 / 声音不得换行
      expect(head.className).toContain('flex-nowrap');
      expect(head.className).toContain('whitespace-nowrap');
    }
    // 左母本卡头左对齐、右母本卡头右对齐，各自贴着自己的卡片；两行分开，各自整行
    const headA = within(card).getByTestId('mother-duo-mother-a-head');
    const headB = within(card).getByTestId('mother-duo-mother-b-head');
    expect(headA.nextElementSibling).toBe(headB);
    expect(within(headA).getByTestId('mother-pairing-head').className).not.toContain('justify-end');
    expect(within(headB).getByTestId('mother-pairing-head').className).toContain('justify-end');
    expect(within(card).getByTestId('mother-duo-action')).toHaveTextContent('本号自己配');
    // 原「配窝建议」页签里的两条线还在，不被新分组吞掉
    fireEvent.click(screen.getByTestId('mother-tab-high'));
    expect(screen.getAllByTestId('mother-pairing')).toHaveLength(2);
  });

  test('竖屏三张摆不下：改用精灵背包竖屏同款卡片（pet-card-portrait），仍是一行三张', () => {
    setLandscapeMatch(false);
    const father = duoFather();
    const motherWithIvs = {
      ...duoMother('m1', '母甲'),
      individualBonuses: [
        { name: '物攻', value: 10 },
        { name: '生命', value: 8 },
      ],
    };
    const secondWithIvs = {
      ...duoMother('m2', '母乙'),
      individualBonuses: [{ name: '速度', value: 10 }],
    };
    renderWithSuggestions({
      pairings: [
        duoPairing(motherWithIvs, father, 3001),
        duoPairing(secondWithIvs, father, 3002),
      ],
      tasks: [],
    });
    fireEvent.click(screen.getByTestId('mother-tab-duo'));

    const card = screen.getByTestId('mother-duo-card');
    const grid = within(card).getByTestId('mother-duo-cards');
    expect(grid.className).toContain('grid-cols-3');
    const portraitCards = within(grid).getAllByTestId('pet-card');
    expect(portraitCards).toHaveLength(3);
    for (const petCard of portraitCards) {
      expect(petCard.className).toContain('pet-card-portrait');
      expect(petCard.parentElement).toBe(grid);
    }
    // 顺序仍是 母-公-母，物种 / 盒位 / 奖牌等数据照常落到背包卡上
    expect(portraitCards.map((petCard) => petCard.getAttribute('aria-label'))).toEqual([
      '母甲',
      '公兽',
      '母乙',
    ]);
    // 2026-12-19 用户口径：背包竖屏卡底部「账号名换成个体」——写个体三维，不写账号名
    expect(portraitCards[0]).toHaveTextContent('物攻+10');
    expect(portraitCards[0]).toHaveTextContent('生命+8');
    expect(portraitCards[0]).not.toHaveTextContent('账号甲');
    expect(portraitCards[0]).toHaveTextContent('盒子1 第1位');
    expect(portraitCards[2]).toHaveTextContent('速度+10');
    expect(portraitCards[2]).not.toHaveTextContent('账号甲');
    expect(within(portraitCards[0]).getByTestId('pet-card-gender')).toHaveTextContent('♀');
    expect(within(portraitCards[1]).getByTestId('pet-card-gender')).toHaveTextContent('♂');
    expect(within(portraitCards[0]).getByTestId('pet-card-voice')).toHaveTextContent('97dB');
    // 这三个位置不再画横屏配窝紧凑卡
    expect(within(grid).queryAllByTestId('breed-pet-card')).toHaveLength(0);
    // 两只母本的卡头还在
    expect(within(card).getAllByTestId('mother-pairing-head')).toHaveLength(2);
    for (const head of within(card).getAllByTestId('mother-pairing-head')) {
      expect(head.className).toContain('flex-nowrap');
    }
  });

  test('横屏一公二母三卡的精灵名字复用精灵背包同款压缩名（compactPetName），完整名留在 title', () => {
    setLandscapeMatch(true);
    const father = duoFather();
    renderWithSuggestions({
      pairings: [
        duoPairing(duoMother('m1', '梦游_穿星星睡衣的样子'), father, 3001),
        duoPairing(duoMother('m2', '波波螺_被污染的样子'), father, 3002),
      ],
      tasks: [],
    });
    fireEvent.click(screen.getByTestId('mother-tab-duo'));
    const grid = within(screen.getByTestId('mother-duo-card')).getByTestId('mother-duo-cards');
    const names = within(grid)
      .getAllByTestId('breed-pet-card')
      .map((petCard) => petCard.querySelector('h4'));
    // 超过 7 字的长形态名退到基础名；7 字以内的保留「基础名·形态」
    expect(names[0]).toHaveTextContent('梦游');
    expect(names[0]).not.toHaveTextContent('穿星星');
    expect(names[0]?.getAttribute('title')).toBe('梦游_穿星星睡衣的样子');
    expect(names[2]).toHaveTextContent('波波螺·被污染');
    expect(names[2]?.getAttribute('title')).toBe('波波螺_被污染的样子');
  });

  test('组上一次勾选整组 3 个窝位，并与配窝建议页签的占窝状态同步', () => {
    const father = duoFather();
    renderWithSuggestions({
      pairings: [
        duoPairing(duoMother('m1', '母甲'), father, 3001),
        duoPairing(duoMother('m2', '母乙'), father, 3002),
      ],
      tasks: [],
    });
    fireEvent.click(screen.getByTestId('mother-tab-duo'));

    const card = screen.getByTestId('mother-duo-card');
    const pick = within(card).getByTestId('nest-pick');
    expect(pick).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(pick);
    expect(within(card).getByTestId('nest-pick')).toHaveAttribute('aria-checked', 'true');
    // 2 只母本 + 共用 1 只种公 = 3 个窝位（种公只算一次）
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 3/11 个窝');

    // 切回配窝建议：同两条线都已勾上
    fireEvent.click(screen.getByTestId('mother-tab-high'));
    const pairs = screen.getAllByTestId('mother-pairing');
    expect(pairs).toHaveLength(2);
    for (const pair of pairs) expect(pair).toHaveAttribute('data-picked', 'true');

    // 回到一公二母取消整组
    fireEvent.click(screen.getByTestId('mother-tab-duo'));
    fireEvent.click(within(screen.getByTestId('mother-duo-card')).getByTestId('nest-pick'));
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 0/11 个窝');
    expect(within(screen.getByTestId('mother-duo-card')).getByTestId('nest-pick')).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });

  test('同一只种公对应 3 个母本缺口：只并前两个，落单的留在配窝建议不丢', () => {
    setLandscapeMatch(true);
    const father = duoFather();
    renderWithSuggestions({
      pairings: [
        duoPairing(duoMother('m1', '母甲'), father, 3001),
        duoPairing(duoMother('m2', '母乙'), father, 3002),
        duoPairing(duoMother('m3', '母丙'), father, 3003),
      ],
      tasks: [],
    });
    expect(screen.getByTestId('mother-tab-high')).toHaveTextContent('配窝建议3');
    expect(screen.getByTestId('mother-tab-duo')).toHaveTextContent('一公二母1');
    fireEvent.click(screen.getByTestId('mother-tab-duo'));
    const cards = screen.getAllByTestId('mother-duo-card');
    expect(cards).toHaveLength(1);
    expect(
      within(cards[0])
        .getAllByTestId('breed-pet-card')
        .map((petCard) => petCard.querySelector('h4')?.textContent),
    ).toEqual(['母甲', '公兽', '母乙']);
    expect(screen.getByTestId('mother-duo')).not.toHaveTextContent('母丙');
    // 落单的母丙仍只在配窝建议里出现
    fireEvent.click(screen.getByTestId('mother-tab-high'));
    expect(screen.getAllByTestId('mother-pairing')).toHaveLength(3);
    expect(screen.getByTestId('mother-high')).toHaveTextContent('母丙');
  });

  test('跨号传蛋同一只种公补两个母本缺口：也并成一组三张卡，底部写传给谁', () => {
    setLandscapeMatch(true);
    const father = { ...duoFather(), account: '账号乙' };
    const task = (motherName: string, eggGameId: number, motherKey: string): MotherNestTask => ({
      account: '账号甲',
      grade: '大婉' as const,
      eggGameId,
      eggName: motherName,
      groupIds: [6],
      recommendedNatures: ['踏实'],
      sourceAccount: '账号乙',
      mother: { ...duoMother(motherKey, motherName), account: '账号乙' },
      father,
      natureChance: 0.6,
      femaleChance: 0.5,
      chance: 0.3,
      sameSpecies: false,
    });
    renderWithSuggestions({
      pairings: [],
      tasks: [task('母甲', 3001, 'tm1'), task('母乙', 3002, 'tm2')],
    });
    // 默认停在出蛋号账号乙
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('账号乙');
    expect(screen.getByTestId('mother-tab-duo')).toHaveTextContent('一公二母1');
    fireEvent.click(screen.getByTestId('mother-tab-duo'));
    const card = screen.getByTestId('mother-duo-card');
    expect(
      within(card)
        .getAllByTestId('breed-pet-card')
        .map((petCard) => petCard.querySelector('h4')?.textContent),
    ).toEqual(['母甲', '公兽', '母乙']);
    expect(within(card).getByTestId('mother-duo-action')).toHaveTextContent('传给 账号甲');
    // 跨号卡头沿用原来的口径：不写「合计」
    for (const head of within(card).getAllByTestId('mother-task-head')) {
      expect(head).toHaveTextContent('15%踏实♀');
      expect(head).not.toHaveTextContent('合计');
    }
    fireEvent.click(within(card).getByTestId('nest-pick'));
    // 出蛋号（空壳方案，没有 nestsTotal）勾整组 = 2 只母本 + 共用 1 只种公 = 3 个窝位
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('用 3 个窝');
  });

  test('收起/展开右栏重挂载时，一公二母、低概率页签不回到配窝建议（页签状态由看板持有）', () => {
    const father = duoFather();
    const suggestions = new Map([
      [
        '账号甲',
        {
          gapCount: 2,
          pairings: [
            duoPairing(duoMother('m1', '母甲'), father, 3001),
            duoPairing(duoMother('m2', '母乙'), father, 3002),
          ],
          tasks: [],
          helps: [],
          nestsUsed: 0,
        },
      ],
    ]);
    function Host({ collapsed }: { collapsed: boolean }) {
      const [tab, setTab] = useState<'high' | 'duo' | 'low'>('high');
      return (
        <NestPlanCard
          key={collapsed ? 'collapsed' : 'open'}
          plans={[planOf([])]}
          section="mothers"
          motherSuggestions={suggestions}
          motherTab={tab}
          onMotherTabChange={setTab}
        />
      );
    }
    const { rerender } = render(<Host collapsed={false} />);
    fireEvent.click(screen.getByTestId('mother-tab-duo'));
    expect(screen.getByTestId('mother-tab-duo')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('mother-duo')).toBeTruthy();

    // 模拟收起右栏：看板把配窝面板换到主区，NestPlanCard 重挂载
    rerender(<Host collapsed />);
    expect(screen.getByTestId('mother-tab-duo')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('mother-tab-duo')).toHaveTextContent('一公二母1');
    expect(screen.getByTestId('mother-duo')).toBeTruthy();
    expect(screen.getAllByTestId('mother-duo-card')).toHaveLength(1);

    // 展开右栏回来仍停在一公二母；切低概率再收起也不回配窝建议
    rerender(<Host collapsed={false} />);
    expect(screen.getByTestId('mother-tab-duo')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('mother-tab-low'));
    expect(screen.getByTestId('mother-tab-low')).toHaveAttribute('aria-pressed', 'true');
    rerender(<Host collapsed />);
    expect(screen.getByTestId('mother-tab-low')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('mother-low')).toBeTruthy();
  });
});

// 2026-12-26 口径（T-20261226-01）：配窝紧凑卡可选「三项个体在上、盒位在下」，不传时默认行为与 DOM 不变。
describe('配窝卡可选布局：个体在上、盒位在下（statsAboveBox）', () => {
  const cardPet = (extra: Partial<PairCardPet> = {}): PairCardPet => ({
    key: 'shiny-1',
    gameId: 3001,
    name: '甲兽',
    gender: '母',
    nature: '固执',
    voiceDb: 100,
    medalBody: '大块头',
    heightPercent: 99,
    weightPercent: 100,
    box: '3盒2行4列',
    ...extra,
  });

  /** 从 className 里取 `top-[NNpx]` / `h-[NNpx]` / `h-N` / `leading-[NNpx]` 的像素值 */
  const pxOf = (element: Element, prefix: 'top-' | 'h-' | 'leading-'): number => {
    const token = (element.getAttribute('class') ?? '')
      .split(/\s+/)
      .find((name) => name.startsWith(prefix));
    if (!token) throw new Error(`缺少 ${prefix} 类：${element.outerHTML.slice(0, 120)}`);
    const arbitrary = token.match(/\[(\d+)px\]$/);
    if (arbitrary) return Number(arbitrary[1]);
    const scale = token.match(/-(\d+)$/);
    if (scale) return Number(scale[1]) * 4;
    throw new Error(`无法解析尺寸类 ${token}`);
  };

  test('不传 statsAboveBox：仍是 86px 高、盒位在 top-[72px]、不渲染个体行（反向-4 默认不变）', () => {
    render(<PairingPetCard pet={cardPet({ individualBonuses: [{ name: '生命', value: 9 }] })} collectedGroupIds={new Set()} />);
    const card = screen.getByTestId('breed-pet-card');
    expect(card.className).toContain('h-[86px]');
    expect(card.className).not.toContain('h-[96px]');
    const heading = card.querySelector('h4')!;
    expect(heading.className).toContain('top-[56px]');
    expect(screen.queryByTestId('breed-pet-individuals')).toBeNull();
    expect(screen.queryByTestId('breed-pet-stats')).toBeNull();
    expect(screen.queryByTestId('breed-pet-box')).toBeNull();
    // 默认卡底盒位仍是原来的 p 元素（不带新的 data-testid）
    const box = Array.from(card.querySelectorAll('p')).find((node) => node.textContent === '3盒2行4列')!;
    expect(box.className).toContain('top-[72px]');
    expect(box.className).toContain('truncate');
    expect(box.getAttribute('title')).toBe('3盒2行4列');
  });

  test('传 statsAboveBox：三项个体按固定顺序取最多三项，排在盒位上方；盒位照常显示', () => {
    render(
      <PairingPetCard
        pet={cardPet({
          individualBonuses: [
            { name: '速度', value: 10 },
            { name: '魔防', value: 9 },
            { name: '物攻', value: 5 },
            { name: '生命', value: 9 },
          ],
        })}
        collectedGroupIds={new Set()}
        statsAboveBox
      />,
    );
    expect([0, 1, 2].map((index) => screen.getByTestId(`breed-pet-individual-${index}`).textContent)).toEqual([
      '生命+9',
      '物攻+5',
      '魔防+9',
    ]);
    expect(screen.getByTestId('breed-pet-individuals').getAttribute('title')).toBe('生命+9 物攻+5 魔防+9');
    expect(screen.getByTestId('breed-pet-box').textContent).toBe('3盒2行4列');
    const pattern = /^[1-9]\d*盒[1-5]行[1-6]列$/;
    expect(screen.getByTestId('breed-pet-box').textContent).toMatch(pattern);
    // 家园版个体行不混入配窝卡新布局
    expect(screen.queryByTestId('breed-pet-stats')).toBeNull();
  });

  test('缺项留空、全无写「—」并带既有未采集说明；盒位仍在最下方', () => {
    const { rerender } = render(
      <PairingPetCard
        pet={cardPet({ individualBonuses: [{ name: '魔防', value: 9 }] })}
        collectedGroupIds={new Set()}
        statsAboveBox
      />,
    );
    expect([0, 1, 2].map((index) => screen.getByTestId(`breed-pet-individual-${index}`).textContent)).toEqual([
      '魔防+9',
      '',
      '',
    ]);
    expect(screen.getByTestId('breed-pet-individuals').getAttribute('title')).toBe('魔防+9');

    rerender(<PairingPetCard pet={cardPet({ individualBonuses: undefined })} collectedGroupIds={new Set()} statsAboveBox />);
    expect([0, 1, 2].map((index) => screen.getByTestId(`breed-pet-individual-${index}`).textContent)).toEqual([
      '—',
      '—',
      '—',
    ]);
    expect(screen.getByTestId('breed-pet-individuals').getAttribute('title')).toBe('该快照未采集个体三维');
    expect(screen.getByTestId('breed-pet-box').textContent).toBe('3盒2行4列');

    rerender(<PairingPetCard pet={cardPet({ individualBonuses: [] })} collectedGroupIds={new Set()} statsAboveBox />);
    expect(screen.getByTestId('breed-pet-individuals').getAttribute('title')).toBe('该快照未采集个体三维');
  });

  test('纵向排布合同：名字 → 个体行 → 盒位行依次不重叠，盒位行落在卡内（390/375 两列也不挤压）', () => {
    render(
      <PairingPetCard
        pet={cardPet({ individualBonuses: [{ name: '生命', value: 9 }, { name: '魔防', value: 9 }, { name: '速度', value: 10 }] })}
        collectedGroupIds={new Set()}
        statsAboveBox
      />,
    );
    const card = screen.getByTestId('breed-pet-card');
    expect(card.className).toContain('h-[96px]');
    const innerHeight = pxOf(card, 'h-');
    const heading = card.querySelector('h4')!;
    const individuals = screen.getByTestId('breed-pet-individuals');
    const box = screen.getByTestId('breed-pet-box');

    const headingTop = pxOf(heading, 'top-');
    const headingHeight = pxOf(heading, 'leading-');
    const individualsTop = pxOf(individuals, 'top-');
    const individualsHeight = pxOf(individuals, 'h-');
    const boxTop = pxOf(box, 'top-');
    const boxHeight = pxOf(box, 'leading-');

    // 名字在下、个体在上、盒位在下：三段纵向区间严格递增且不重叠。
    expect(headingTop + headingHeight).toBeLessThanOrEqual(individualsTop);
    expect(individualsTop + individualsHeight).toBeLessThanOrEqual(boxTop);
    // 盒位行底边不超出卡片内高（边框 1px）。
    expect(boxTop + boxHeight).toBeLessThanOrEqual(innerHeight - 2);
    // 个体行固定三等分不换行，盒位行 truncate + title，不会互相挤压成多行。
    expect(individuals.className).toContain('flex');
    expect(individuals.className).not.toContain('flex-wrap');
    for (let index = 0; index < 3; index += 1) {
      const cell = screen.getByTestId(`breed-pet-individual-${index}`);
      expect(cell.className).toContain('w-1/3');
      expect(cell.className).toContain('whitespace-nowrap');
    }
    expect(box.className).toContain('truncate');
  });

  test('家园版即使传了 statsAboveBox 也走原家园底部个体条，不叠加新布局', () => {
    render(
      <PairingPetCard
        pet={cardPet({ individualBonuses: [{ name: '生命', value: 9 }] })}
        collectedGroupIds={new Set()}
        home
        statsAboveBox
      />,
    );
    const card = screen.getByTestId('breed-pet-card');
    expect(card.className).toContain('h-[86px]');
    expect(screen.getByTestId('breed-pet-stats')).toBeTruthy();
    expect(screen.queryByTestId('breed-pet-individuals')).toBeNull();
  });
});
