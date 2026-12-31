import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { MotherGroup } from '../domain/petFilters';
import type { OwnedPet } from '../domain/types';
import { DEFAULT_MOTHER_CRITERIA } from '../domain/motherCriteria';
import { eggNatures } from '../domain/recommendedNatures';
import { species } from '../data/catalog';
import { MotherView } from './MotherView';
import { setMotherCriteria } from './motherCriteriaStore';
import { setTargetMode } from './targetModeStore';
import { clearMotherPlan, mergeMotherPlan } from './motherPlanStore';
import { getCoverageFilter, setTargetGrade } from './coverageFilterStore';
import { takeMarketIntent } from './market/marketIntent';
import { takeDemandDraftIntent } from './market/demandDraftIntent';

const groups: MotherGroup[] = [1, 2, 3, 4].map((id) => ({
  chainKey: `egg:${id}`,
  eggGameId: id,
  collected: false,
  quality: false,
  motherClass: null,
  formLabel: `测试精灵${id}`,
  number: String(id).padStart(3, '0'),
  eggGroups: [1],
  memberIndexes: [],
}));

/** 用例里临时模拟横屏，结束后复位，避免污染后续用例。 */
const originalMotherMatchMedia = window.matchMedia;
const originalInnerWidth = window.innerWidth;
afterEach(() => {
  window.matchMedia = originalMotherMatchMedia;
  Object.defineProperty(window, 'innerWidth', { value: originalInnerWidth, configurable: true });
});

beforeEach(() => {
  clearMotherPlan();
  setMotherCriteria({ ...DEFAULT_MOTHER_CRITERIA });
  setTargetMode('perfect');
  // 共享档位是全局的：不归位会被上一条用例的档位污染（2026-12-02）
  setTargetGrade('大婉');
  // 整块打包按 window.innerWidth 算容量（jsdom 默认 1024）；默认按竖屏口径
  Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
  window.matchMedia = originalMotherMatchMedia;
});

describe('MotherView', () => {
  test('移除母本条件摘要区，未收集精灵以四列头像卡片显示', () => {
    render(
      <MotherView
        owned={[]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '怪兽组' }}
        motherGroups={groups}
        mode="perfect"
        status="missing"
      />,
    );

    expect(screen.getByPlaceholderText('搜索名称或图鉴号')).toBeInTheDocument();
    expect(screen.queryByText('我的母本达标条件')).toBeNull();
    expect(screen.queryByText('影响范围')).toBeNull();
    // 2026-12-14 找回版：条件摘要文字已下线，但四档奖牌选择器（TargetGradeSelector）仍保留 4 列
    expect(screen.getByTestId('mother-criteria-combinations')).toHaveClass('grid-cols-4');
    const list = screen.getByTestId('mother-chain-group-list-1');
    // 2026-12-16 用户口径：竖屏母本页固定四列（不再 auto-fill 136px）
    expect(list).toHaveClass('grid', 'gap-1');
    expect(list.style.gridTemplateColumns).toBe('repeat(4, minmax(0, 1fr))');
    expect(within(list).getAllByTestId('mother-chain-row')).toHaveLength(4);
    expect(within(list).getAllByTestId('pet-avatar')).toHaveLength(4);
    // 12-14 找回版：母本卡带底部融合条 → 头像 top-[18px]、名字 top-[66px]（48px 头像、10px 名字、白底灰边不变）
    expect(within(list).getAllByTestId('pet-card-avatar')[0]).toHaveClass(
      'top-[18px]',
      'h-12',
      'w-12',
    );
    expect(within(list).getAllByTestId('pet-avatar')[0]).toHaveClass('h-12', 'w-12');
    expect(within(list).getAllByRole('heading', { level: 3 })[0]).toHaveClass(
      'top-[66px]',
      'text-[10px]',
      'font-bold',
    );
    expect(within(list).getAllByTestId('mother-chain-row')[0]).toHaveAttribute(
      'data-mother-status',
      'uncollected',
    );
    const firstCard = within(list).getAllByTestId('mother-chain-row')[0].querySelector('article');
    expect(firstCard).toHaveClass('bg-white', 'border-slate-200');
    // 12-14 找回版：性格在 header 顶行右侧纵向 flex-col；蛋组在 header 顶行左侧纵向 flex-col
    expect(within(list).getAllByTestId('mother-card-natures')[0]).toHaveClass('flex-col', 'items-end');
    expect(within(list).getAllByTestId('mother-card-egg-groups')[0]).toHaveClass('flex-col', 'items-start');
  });

  test('未收集卡点开「怎么补」悬浮窗；点底部计划按钮不打开悬浮窗', () => {
    render(
      <MotherView
        owned={[]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '怪兽组' }}
        motherGroups={groups}
        mode="perfect"
        status="missing"
        motherSuggestions={new Map()}
        accountNames={['昭昭']}
        gapTarget={{ label: '目标 大块头 · 婉转声', bodyMedal: '大块头', voiceDb: 100, weightPercent: 100 }}
      />,
    );

    const rows = screen.getAllByTestId('mother-chain-row');
    // 行内有两个可点元素：整张卡（怎么补）和底部「计划」按钮，这里点卡本身
    fireEvent.click(within(rows[0]).getAllByRole('button')[0]);
    expect(screen.getByRole('dialog', { name: '怎么补' })).toBeTruthy();
    expect(screen.getByTestId('gap-fill-eyebrow').textContent).toBe('母本缺口 · 怎么补');
    expect(screen.getByTestId('gap-unpairable').textContent).toContain('本号、跨号都无法配对');

    fireEvent.click(screen.getByTestId('gap-fill-close'));
    expect(screen.queryByTestId('gap-fill-dialog')).toBeNull();

    // 计划按钮只切计划，不打开悬浮窗
    const planRow = screen.getAllByTestId('mother-chain-row')[1];
    const planButton = within(planRow).getByTestId('mother-plan-toggle');
    fireEvent.click(planButton);
    expect(screen.queryByTestId('gap-fill-dialog')).toBeNull();
    // 计划中换成淡蓝底（2026-11-22：改成满宽融合条，底色统一 sky-50）
    expect(planRow).toHaveAttribute('data-mother-status', 'planned');
    expect(within(planRow).getByTestId('mother-plan-toggle')).toHaveClass('bg-sky-50');
  });

  test('异色条件下：未收集/已收集卡与「怎么补」目标卡都用异色头像', () => {
    const { rerender } = render(
      <MotherView
        owned={[]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '怪兽组' }}
        motherGroups={groups}
        mode="perfect"
        status="missing"
        shinyOnly
        motherSuggestions={new Map()}
        accountNames={['昭昭']}
        gapTarget={{ label: '目标 大块头 · 婉转声', bodyMedal: '大块头', voiceDb: 100, weightPercent: 100 }}
      />,
    );

    for (const avatar of screen.getAllByTestId('pet-avatar')) {
      expect(avatar).toHaveAttribute('src', expect.stringContaining('/icon_yise.png'));
    }
    fireEvent.click(within(screen.getAllByTestId('mother-chain-row')[0]).getAllByRole('button')[0]);
    const targetAvatar = within(screen.getByTestId('gap-target-card')).getByTestId('pet-avatar');
    expect(targetAvatar).toHaveAttribute('src', expect.stringContaining('/icon_yise.png'));
    fireEvent.click(screen.getByTestId('gap-fill-close'));

    // 取消异色条件后恢复普通头像
    rerender(
      <MotherView
        owned={[]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '怪兽组' }}
        motherGroups={groups}
        mode="perfect"
        status="missing"
        motherSuggestions={new Map()}
        accountNames={['昭昭']}
        gapTarget={{ label: '目标 大块头 · 婉转声', bodyMedal: '大块头', voiceDb: 100, weightPercent: 100 }}
      />,
    );
    for (const avatar of screen.getAllByTestId('pet-avatar')) {
      expect(avatar).toHaveAttribute('src', expect.stringContaining('/icon.png'));
      expect(avatar).not.toHaveAttribute('src', expect.stringContaining('/icon_yise.png'));
    }
  });

  test('已收集卡片只显示「查看」，按达标母本给性格上色，点击查看带齐背包筛选', () => {
    const recommended = eggNatures(species, 3003, {});
    const motherNature = recommended[0] ?? '固执';
    const owned: OwnedPet[] = [
      {
        gameId: 3003,
        name: '火花',
        gender: '母',
        nature: motherNature,
        voiceDb: 100,
        medalBody: '大块头',
        weightPercent: 100,
        isShiny: false,
        account: '账号甲',
      },
    ];
    const group: MotherGroup = {
      chainKey: 'egg:3003',
      eggGameId: 3003,
      collected: true,
      quality: true,
      motherClass: '大婉',
      formLabel: '火花',
      number: '005',
      eggGroups: [1],
      memberIndexes: [0],
    };
    const onOpenInventory = vi.fn();
    render(
      <MotherView
        owned={owned}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '巨灵组' }}
        motherGroups={[group]}
        mode="perfect"
        status="collected"
        onOpenInventory={onOpenInventory}
      />,
    );

    const card = screen.getByTestId('mother-chain-row');
    expect(card).toHaveAttribute('data-mother-status', 'collected');
    expect(card.querySelector('article')).toHaveClass('bg-emerald-50');
    const open = within(card).getByTestId('mother-chain-open');
    expect(open).toHaveTextContent('查看');
    expect(open).not.toHaveTextContent('只');
    expect(within(card).queryByText(/只/)).toBeNull();
    const natures = within(card).getByTestId('mother-card-natures');
    expect(within(natures).getByText(motherNature)).toHaveClass('bg-emerald-100');
    const other = recommended.find((nature) => nature !== motherNature);
    if (other) expect(within(natures).getByText(other)).toHaveClass('bg-slate-100');

    fireEvent.click(open);
    expect(onOpenInventory).toHaveBeenCalledWith({
      name: '火花',
      tags: expect.arrayContaining([
        'gender:母',
        'body:大块头',
        'body:满身高',
        'voice:+100',
        `nature:${motherNature}`,
      ]),
    });

    expect(onOpenInventory.mock.calls[0][0].heightRange).toBeUndefined();
  });

  // 2026-12-05 用户口径：别的号已经收到这个性格的合格母本，本号未收集的卡上也要显示绿色
  test('别的号已收集的性格，在未收集卡片上显示绿色', () => {
    const recommended = eggNatures(species, 3003, {});
    const collectedElsewhere = recommended[0] ?? '固执';
    const untouched = recommended.find((nature) => nature !== collectedElsewhere);
    const otherAccountPet: OwnedPet = {
      gameId: 3003,
      name: '火花',
      gender: '母',
      nature: collectedElsewhere,
      voiceDb: 100,
      medalBody: '大块头',
      weightPercent: 100,
      isShiny: false,
      account: '账号乙',
    };
    const group: MotherGroup = {
      chainKey: 'egg:3003',
      eggGameId: 3003,
      collected: false,
      quality: false,
      motherClass: null,
      formLabel: '火花',
      number: '005',
      eggGroups: [1],
      memberIndexes: [],
    };
    render(
      <MotherView
        owned={[]}
        allOwned={[otherAccountPet]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '巨灵组' }}
        motherGroups={[group]}
        mode="perfect"
        status="missing"
      />,
    );

    const natures = within(screen.getByTestId('mother-chain-row')).getByTestId('mother-card-natures');
    expect(within(natures).getByText(collectedElsewhere)).toHaveClass('bg-emerald-100');
    if (untouched) expect(within(natures).getByText(untouched)).toHaveClass('bg-slate-100');
  });

  // 本地保留（2026-11-20）：体型按「奖牌 或 身高到顶到底」取并集，小不点档要能筛到无奖牌但身高 0% 的个体
  test('小不点档位带「零身高」并集标签', () => {
    const owned: OwnedPet[] = [
      {
        gameId: 3003,
        name: '火花',
        gender: '母',
        nature: '固执',
        voiceDb: -100,
        medalBody: '',
        heightPercent: 0,
        weightPercent: 2,
        isShiny: false,
        account: '账号甲',
      },
    ];
    const group: MotherGroup = {
      chainKey: 'egg:3003',
      eggGameId: 3003,
      collected: true,
      quality: true,
      motherClass: '小粗',
      formLabel: '火花',
      number: '005',
      eggGroups: [1],
      memberIndexes: [0],
    };
    const onOpenInventory = vi.fn();
    setTargetGrade('小粗');
    render(
      <MotherView
        owned={owned}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '巨灵组' }}
        motherGroups={[group]}
        mode="perfect"
        status="collected"
        onOpenInventory={onOpenInventory}
      />,
    );

    fireEvent.click(within(screen.getByTestId('mother-chain-row')).getByRole('button'));
    expect(onOpenInventory).toHaveBeenCalledWith({
      name: '火花',
      tags: expect.arrayContaining(['body:小不点', 'body:零身高', 'voice:-100']),
    });
  });

  test('母本页提供未收集、收集中、已收集三页签', () => {
    render(
      <MotherView
        owned={[]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '怪兽组' }}
        motherGroups={groups}
        mode="perfect"
        status="collecting"
      />,
    );

    expect(screen.getByRole('button', { name: '未收集' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '收集中' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '已收集' })).toBeTruthy();
    expect(screen.getByTestId('mother-collecting-view')).toBeTruthy();
    expect(screen.queryByTestId('mother-chain-list')).toBeNull();
  });

  test('大列表只挂首屏窗口行，静置不爬升、分区标题齐全（无显示更多、无骨架）', async () => {
    const manyGroups: MotherGroup[] = Array.from({ length: 120 }, (_, index) => ({
      ...groups[0],
      chainKey: `egg:${index + 1}`,
      eggGameId: index + 1,
      formLabel: `批量精灵${index + 1}`,
      number: String(index + 1).padStart(3, '0'),
      eggGroups: [1 + (index % 12)],
    }));
    render(
      <MotherView
        owned={[]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '怪兽组' }}
        motherGroups={manyGroups}
        mode="perfect"
        status="missing"
      />,
    );

    // 行级虚拟化：只挂首屏窗口行，但也没有「显示更多蛋组」可点
    const initialRows = screen.getAllByTestId('mother-chain-row').length;
    expect(initialRows).toBeGreaterThan(0);
    expect(initialRows).toBeLessThan(120);
    expect(screen.queryByTestId('mother-chain-show-more')).toBeNull();
    // 12 个蛋组分区外壳/标题保留，内容仍完整可达（靠滚动平移窗口）
    expect(screen.getAllByTestId('mother-chain-group-title')).toHaveLength(12);
    expect(screen.queryAllByTestId('mother-chain-skeleton')).toHaveLength(0);
    // 等待 160ms：旧实现会靠空闲任务一路补到 120 行（骨架→全量）；新契约必须保持窗口大小不变
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 160));
    });
    expect(screen.getAllByTestId('mother-chain-row')).toHaveLength(initialRows);
  });

  test('「计划收集」折叠区已下线，计划中的链只留在未收集清单里', () => {
    mergeMotherPlan(['egg:1', 'egg:2']);
    render(
      <MotherView
        owned={[]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '怪兽组' }}
        motherGroups={groups}
        mode="perfect"
        status="missing"
      />,
    );

    expect(screen.queryByTestId('mother-plan')).toBeNull();
    expect(screen.queryByTestId('mother-plan-row')).toBeNull();
    expect(screen.queryByTestId('mother-plan-clear-done')).toBeNull();
    const statuses = screen
      .getAllByTestId('mother-chain-row')
      .map((row) => row.getAttribute('data-mother-status'));
    expect(statuses).toContain('planned');
  });

  test('已收集分组标题只给只数，不再显示恒等于 N/N 的进度', () => {
    const nature = eggNatures(species, 3003, {})[0] ?? '固执';
    const group: MotherGroup = {
      chainKey: 'egg:3003',
      eggGameId: 3003,
      collected: true,
      quality: true,
      motherClass: '大婉',
      formLabel: '火花',
      number: '005',
      eggGroups: [1],
      memberIndexes: [0],
    };
    render(
      <MotherView
        owned={[
          {
            gameId: 3003,
            name: '火花',
            gender: '母',
            nature,
            voiceDb: 100,
            medalBody: '大块头',
            weightPercent: 100,
            isShiny: false,
            account: '账号甲',
          },
        ]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '巨灵组' }}
        motherGroups={[group]}
        mode="perfect"
        status="collected"
      />,
    );

    const section = screen.getByTestId('mother-chain-group-1');
    // 2026-11-22：已收集也用 分子/分母（分子=已收集数，分母=该蛋组精灵数）
    expect(section.textContent).toContain('1/1');
  });


/** 分母口径用的样本：一条真有推荐性格的链（3003 火花）+ 两条图鉴里没有推荐性格的链 */
const denominatorGroups: MotherGroup[] = [
  {
    chainKey: 'egg:3003',
    eggGameId: 3003,
    collected: true,
    quality: true,
    motherClass: '大婉',
    formLabel: '火花',
    number: '005',
    eggGroups: [1],
    memberIndexes: [0],
  },
  {
    chainKey: 'egg:9001',
    eggGameId: 9001,
    collected: false,
    quality: false,
    motherClass: null,
    formLabel: '无推荐甲',
    number: '901',
    eggGroups: [1],
    memberIndexes: [],
  },
  {
    chainKey: 'egg:9002',
    eggGameId: 9002,
    collected: false,
    quality: false,
    motherClass: null,
    formLabel: '无推荐乙',
    number: '902',
    eggGroups: [1],
    memberIndexes: [],
  },
];

const denominatorOwned: OwnedPet[] = [
  {
    gameId: 3003,
    name: '火花',
    gender: '母',
    nature: '固执',
    voiceDb: 100,
    medalBody: '大块头',
    weightPercent: 100,
    isShiny: false,
    account: '账号甲',
  },
];

test('没开只算推荐性格：分母是该蛋组全部精灵数，不随筛选变', () => {
  render(
    <MotherView
      owned={denominatorOwned}
      searchIndex={new Map()}
      eggGroupNames={{ 1: '巨灵组' }}
      motherGroups={denominatorGroups}
      mode="perfect"
      status="missing"
    />,
  );

  // 清单里只列未收集的 2 条，但分母是这一组全部 3 只精灵
  const section = screen.getByTestId('mother-chain-group-1');
  expect(section.textContent).toContain('1/3');
});

test('开了只算推荐性格：分母只算该蛋组内有推荐性格的精灵数', () => {
  setMotherCriteria({ ...DEFAULT_MOTHER_CRITERIA, recommendedNatures: true });
  render(
    <MotherView
      owned={denominatorOwned}
      searchIndex={new Map()}
      eggGroupNames={{ 1: '巨灵组' }}
      motherGroups={denominatorGroups}
      mode="perfect"
      status="missing"
    />,
  );

  const section = screen.getByTestId('mother-chain-group-1');
  expect(section.textContent).toContain('1/1');
});

test('开了只算推荐性格、该组没有推荐性格数据：分组头仍渲染并说明，分母不写非 0', () => {
  setMotherCriteria({ ...DEFAULT_MOTHER_CRITERIA, recommendedNatures: true });
  const noNatureGroups: MotherGroup[] = [
    {
      chainKey: 'egg:9001',
      eggGameId: 9001,
      collected: false,
      quality: false,
      motherClass: null,
      formLabel: '无推荐甲',
      number: '901',
      eggGroups: [1],
      memberIndexes: [],
    },
  ];
  render(
    <MotherView
      owned={[]}
      searchIndex={new Map()}
      eggGroupNames={{ 1: '巨灵组' }}
      motherGroups={noNatureGroups}
      mode="perfect"
      status="missing"
    />,
  );

  // 链还在清单里（不剔），只是没有推荐性格数据 → 分组头要说明，而不是被漏算
  const section = screen.getByTestId('mother-chain-group-1');
  expect(section.textContent).toContain('0/0');
  expect(section.textContent).toContain('本组暂无推荐性格数据');
  expect(section.textContent).not.toMatch(/已收集 0\/[1-9]/);
  expect(screen.getByTestId('mother-chain-row')).toBeTruthy();
});
test('已收集视图同口径：分子是已收集数，分母是该蛋组全部精灵数', () => {
  render(
    <MotherView
      owned={denominatorOwned}
      searchIndex={new Map()}
      eggGroupNames={{ 1: '巨灵组' }}
      motherGroups={denominatorGroups}
      mode="perfect"
      status="collected"
    />,
  );

  const section = screen.getByTestId('mother-chain-group-1');
  expect(section.textContent).toContain('1/3');
  expect(section.textContent).not.toContain('1 只');
});
  test('已收集空态给「清除筛选」和「去未收集挑计划」两个出口', () => {
    render(
      <MotherView
        owned={[]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '怪兽组' }}
        motherGroups={groups}
        mode="perfect"
        status="collected"
      />,
    );

    expect(screen.getByTestId('mother-chain-empty')).toBeTruthy();
    expect(screen.getByRole('button', { name: '清除筛选' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '去未收集挑计划' }));
    expect(
      screen.getByTestId('mother-chain-filter-uncollected').getAttribute('aria-pressed'),
    ).toBe('true');
  });

  test('异色多形态母本按具体形态画头像：加油蟹单只海葵用 3743，不用蛋基物种 3659', () => {
    const formGroup: MotherGroup = {
      chainKey: 'egg:3659#crab-single',
      eggGameId: 3659,
      formGameId: 3743,
      collected: false,
      quality: false,
      motherClass: null,
      formLabel: '加油蟹_单只海葵的样子',
      number: '361',
      eggGroups: [7, 3],
      memberIndexes: [],
    };
    render(
      <MotherView
        owned={[]}
        searchIndex={new Map()}
        eggGroupNames={{ 7: '海洋组', 3: '峡湾组' }}
        motherGroups={[formGroup]}
        mode="perfect"
        status="missing"
        shinyOnly
        motherSuggestions={new Map()}
        accountNames={['昭昭']}
        gapTarget={{ label: '目标 大块头 · 婉转声', bodyMedal: '大块头', voiceDb: 100, weightPercent: 100 }}
      />,
    );
    const row = screen.getByTestId('mother-chain-row');
    expect(within(row).getAllByTitle(/加油蟹_单只海葵的样子/).length).toBeGreaterThan(0);
    expect(within(row).getByRole('heading', { level: 3 })).toHaveTextContent('加油蟹·单海葵');
    const avatar = within(row).getByTestId('pet-avatar');
    expect(avatar).toHaveAttribute('src', expect.stringContaining('/3743/icon_yise.png'));
    expect(avatar).not.toHaveAttribute('src', expect.stringContaining('/3659/'));

    fireEvent.click(within(row).getAllByRole('button')[0]);
    const targetAvatar = within(screen.getByTestId('gap-target-card')).getByTestId('pet-avatar');
    expect(targetAvatar).toHaveAttribute('src', expect.stringContaining('/3743/icon_yise.png'));
  });
});

/**
 * 2026-12-02 用户口径：母本与看板**共用同一档奖牌**（旧口径「两处互不影响」废止）。
 * 母本页显示与判定都读共享档位；点档位同时就是看板 / 覆盖度的种公目标。
 */
describe('母本页与看板共用同一档奖牌', () => {
  beforeEach(() => {
    setTargetGrade('大婉');
  });

  const motherGradePressed = (grade: string) =>
    screen.getByTestId(`mother-criteria-grade-${grade}`).getAttribute('aria-pressed');

  test('显示共享档位；点档位就是改看板 / 覆盖度的种公目标', () => {
    // 母本旧数据里还存着「小粗」，但共享档位是大粗：只认共享档位
    setTargetGrade('大粗');
    setMotherCriteria({ ...DEFAULT_MOTHER_CRITERIA, grades: ['小粗'] });

    render(
      <MotherView
        owned={[]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '怪兽组' }}
        motherGroups={groups}
        mode="perfect"
        status="missing"
      />,
    );

    expect(motherGradePressed('大粗')).toBe('true');
    expect(motherGradePressed('小粗')).toBe('false');

    fireEvent.click(screen.getByTestId('mother-criteria-grade-大婉'));

    // 两处共用一份：母本页换档 = 看板换档
    expect(getCoverageFilter().grades).toEqual(['大婉']);
    expect(motherGradePressed('大婉')).toBe('true');
  });

  test('「已收集」跟共享档位判定，换档后跟着变', () => {
    // 一只大粗母本；看板目标恰好是大粗，母本档位是大婉 → 这条链不算已收集
    const owned: OwnedPet[] = [
      {
        gameId: 3003,
        name: '火花',
        gender: '母',
        nature: '固执',
        voiceDb: -100,
        medalBody: '大块头',
        weightPercent: 100,
        isShiny: false,
        account: '账号甲',
      },
    ];
    const group: MotherGroup = {
      chainKey: 'egg:3003',
      eggGameId: 3003,
      collected: false,
      quality: false,
      motherClass: null,
      formLabel: '火花',
      number: '005',
      eggGroups: [1],
      memberIndexes: [0],
    };
    // 共享档位 = 大粗：这只母本正是大粗，应该算已收集
    setTargetGrade('大粗');

    render(
      <MotherView
        owned={owned}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '巨灵组' }}
        motherGroups={[group]}
        mode="perfect"
        status="missing"
      />,
    );

    expect(screen.getByTestId('mother-chain-summary').textContent).toContain('1');

    // 换到「大婉」：母本页换档等于看板换档，这条链就不再算已收集
    fireEvent.click(screen.getByTestId('mother-criteria-grade-大婉'));
    expect(screen.getByTestId('mother-chain-summary').textContent).toContain('0');
  });

  /**
   * 2026-12-02 回归：只断言顶部摘要会漏掉列表本身。
   * 摘要是渲染期直接算的，而分区清单 `chainSections` 走 useMemo；
   * 换档只改 `coverageFilter.grades`，如果 memo 依赖里没有共享档位，
   * 摘要变了、下方「未收集 / 已收集」的条目却停在旧档位 —— 就是用户报的现象。
   */
  test('换档后未收集列表条目本身跟着变，不只是在摘要上变', () => {
    const owned: OwnedPet[] = [
      {
        gameId: 3003,
        name: '火花',
        gender: '母',
        nature: '固执',
        voiceDb: -100,
        medalBody: '大块头',
        weightPercent: 100,
        isShiny: false,
        account: '账号甲',
      },
    ];
    const group: MotherGroup = {
      chainKey: 'egg:3003',
      eggGameId: 3003,
      collected: false,
      quality: false,
      motherClass: null,
      formLabel: '火花',
      number: '005',
      eggGroups: [1],
      memberIndexes: [0],
    };
    setTargetGrade('大粗');

    render(
      <MotherView
        owned={owned}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '巨灵组' }}
        motherGroups={[group]}
        mode="perfect"
        status="missing"
      />,
    );

    // 大粗档位下这条链已收集：未收集清单是空的
    expect(screen.getByTestId('mother-chain-empty')).toBeTruthy();
    expect(screen.queryAllByTestId('mother-chain-row')).toHaveLength(0);

    // 换到大婉：同一只母本不再达标，这条链应回到未收集清单
    fireEvent.click(screen.getByTestId('mother-criteria-grade-大婉'));
    expect(screen.queryByTestId('mother-chain-empty')).toBeNull();
    expect(screen.getAllByTestId('mother-chain-row')).toHaveLength(1);
    expect(screen.getAllByTestId('mother-chain-row')[0]).toHaveAttribute(
      'data-mother-status',
      'uncollected',
    );
  });
});





describe('单选账号时其他号能补的母本', () => {
  test('未收集卡显示“其他号可补”统计与角标，弹窗给出来源号', () => {
    const group: MotherGroup = {
      chainKey: 'egg:3003',
      eggGameId: 3003,
      collected: false,
      quality: false,
      motherClass: null,
      formLabel: '火花',
      number: '005',
      eggGroups: [1],
      memberIndexes: [],
    };
    const mother = {
      key: '洛丝（5号）#1',
      gameId: 3003,
      name: '火花',
      account: '洛丝（5号）',
      gender: '母' as const,
      nature: '固执',
      voiceDb: 100,
      medalBody: '大块头',
      box: '盒子1 第1位',
    };
    const father = {
      ...mother,
      key: '洛丝（5号）#2',
      gender: '公' as const,
      box: '盒子1 第2位',
    };
    const motherSuggestions = new Map([
      [
        '莱茵',
        {
          gapCount: 1,
          pairings: [],
          tasks: [
            {
              account: '莱茵',
              grade: '大婉' as const,
              eggGameId: 3003,
              eggName: '火花',
              groupIds: [1],
              recommendedNatures: ['固执'],
              sourceAccount: '洛丝（5号）',
              mother,
              father,
              natureChance: 0.6,
              femaleChance: 0.5,
              chance: 0.3,
              sameSpecies: true,
            },
          ],
          helps: [],
          lowPairings: [],
          nestsUsed: 0,
        },
      ],
    ]);

    render(
      <MotherView
        owned={[]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '巨灵组' }}
        motherGroups={[group]}
        mode="perfect"
        status="missing"
        motherSuggestions={motherSuggestions}
        accountNames={['莱茵']}
        gapTarget={{ label: '目标 满分大婉', bodyMedal: '大块头', voiceDb: 100, weightPercent: 100 }}
      />,
    );

    expect(screen.getByTestId('mother-fill-summary')).toHaveTextContent('未收集 1');
    expect(screen.getByTestId('mother-fill-summary')).toHaveTextContent('其他号可补 1');
    // 2026-11-24 用户口径：不再在右下角塞「可补 30%」，可补卡整卡浅绿，计划条保持原位
    const row = screen.getByTestId('mother-chain-row');
    expect(row).toHaveAttribute('data-mother-status', 'fillable');
    expect(row.querySelector('article')).toHaveClass('bg-emerald-50');
    expect(within(row).getByTestId('mother-plan-toggle')).toHaveTextContent('计划');
    expect(within(row).queryByTestId('mother-fill-badge')).toBeNull();

    fireEvent.click(within(row).getAllByRole('button')[0]);
    const transfer = screen.getByTestId('gap-route-transfer');
    expect(transfer).toHaveTextContent('洛丝（5号）');
    expect(transfer).toHaveTextContent('30%');
  });

  // 2026-12-05 用户口径：只要真有配法就算可补，低于 30% 的线也不能画成未收集
  test('本号只有低概率线也标成可补，弹窗给本号直配', () => {
    const group: MotherGroup = {
      chainKey: 'egg:3003',
      eggGameId: 3003,
      collected: false,
      quality: false,
      motherClass: null,
      formLabel: '火花',
      number: '005',
      eggGroups: [1],
      memberIndexes: [],
    };
    const mother = {
      key: '莱茵#1',
      gameId: 3003,
      name: '火花',
      account: '莱茵',
      gender: '母' as const,
      nature: '开朗',
      voiceDb: 100,
      medalBody: '大块头',
      box: '盒子1 第1位',
    };
    const father = {
      ...mother,
      key: '莱茵#2',
      gender: '公' as const,
      box: '盒子1 第2位',
    };
    const motherSuggestions = new Map([
      [
        '莱茵',
        {
          gapCount: 1,
          pairings: [],
          lowPairings: [
            {
              account: '莱茵',
              grade: '大婉' as const,
              eggGameId: 3003,
              eggName: '火花',
              groupIds: [1],
              recommendedNatures: ['固执'],
              mother,
              father,
              natureChance: 0.3,
              femaleChance: 0.5,
              motherGain: 0.15,
              studGain: 0,
              expectedValue: 0.15,
              sameSpecies: false,
              nestsNeeded: 1,
            },
          ],
          tasks: [],
          helps: [],
          nestsUsed: 0,
        },
      ],
    ]);

    render(
      <MotherView
        owned={[]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '巨灵组' }}
        motherGroups={[group]}
        mode="perfect"
        status="missing"
        motherSuggestions={motherSuggestions}
        accountNames={['莱茵']}
        gapTarget={{ label: '目标 满分大婉', bodyMedal: '大块头', voiceDb: 100, weightPercent: 100 }}
      />,
    );

    const row = screen.getByTestId('mother-chain-row');
    expect(row).toHaveAttribute('data-mother-status', 'fillable');
    expect(row.querySelector('article')).toHaveClass('bg-emerald-50');

    fireEvent.click(within(row).getAllByRole('button')[0]);
    expect(screen.getByTestId('gap-route-self')).toHaveTextContent('15%');
  });

  test('只能求助的少母蛋也标成可补，并计入其他号可补', () => {
    const group: MotherGroup = {
      chainKey: 'egg:3003',
      eggGameId: 3003,
      collected: false,
      quality: false,
      motherClass: null,
      formLabel: '火花',
      number: '005',
      eggGroups: [1],
      memberIndexes: [],
    };
    const motherSuggestions = new Map([
      [
        '莱茵',
        {
          gapCount: 1,
          pairings: [],
          tasks: [],
          helps: [
            {
              eggGameId: 3003,
              eggName: '火花',
              groupIds: [1],
              recommendedNatures: ['固执'],
              bestNatureChance: 1,
              femaleChance: 0.2,
              natureChances: [{ nature: '固执', chance: 0.2 }],
              bestSourceAccount: '洛丝（5号）',
              bestMother: {
                key: '洛丝（5号）#1',
                gameId: 3003,
                name: '火花',
                account: '洛丝（5号）',
                gender: '母' as const,
                nature: '固执',
                voiceDb: 100,
                medalBody: '大块头',
                box: '盒子1 第1位',
              },
              bestFather: {
                key: '洛丝（5号）#2',
                gameId: 3003,
                name: '火花',
                account: '洛丝（5号）',
                gender: '公' as const,
                nature: '固执',
                voiceDb: 100,
                medalBody: '大块头',
                box: '盒子1 第2位',
              },
            },
          ],
          lowPairings: [],
          nestsUsed: 0,
        },
      ],
    ]);

    render(
      <MotherView
        owned={[]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '巨灵组' }}
        motherGroups={[group]}
        mode="perfect"
        status="missing"
        motherSuggestions={motherSuggestions}
        accountNames={['莱茵']}
        gapTarget={{ label: '目标 满分大婉', bodyMedal: '大块头', voiceDb: 100, weightPercent: 100 }}
      />,
    );

    expect(screen.getByTestId('mother-fill-summary')).toHaveTextContent('其他号可补 1');
    const row = screen.getByTestId('mother-chain-row');
    expect(row).toHaveAttribute('data-mother-status', 'fillable');
    expect(row.querySelector('article')).toHaveClass('bg-emerald-50');

    // 少母蛋只是概率低，不是补不了：悬浮窗要给跨号传蛋，不能再报无法配对
    fireEvent.click(within(row).getAllByRole('button')[0]);
    expect(screen.queryByTestId('gap-unpairable')).toBeNull();
    const transfer = screen.getByTestId('gap-route-transfer');
    expect(transfer).toHaveTextContent('洛丝（5号）');
    expect(transfer).toHaveTextContent('20%');
  });
});

/**
 * 2026-12-02 用户口径：未收集/已收集列表新增排序切换（按蛋组 / 按图鉴号），
 * 默认「按蛋组」=原有行为；「按图鉴号」打散蛋组分区、整列按图鉴号升序。
 * 收集中页保持现状，不显示排序条。
 */
describe('仅限母本开关', () => {
  test('按图鉴号右侧可勾选仅限母本：勾选只算母的，取消后公本也算收集', () => {
    const male: OwnedPet = {
      gameId: 3005,
      name: '达标公',
      isShiny: false,
      gender: '公',
      nature: '固执',
      voiceDb: 100,
      medalBody: '大块头',
      weightPercent: 100,
      account: '甲',
    };
    const group: MotherGroup = {
      chainKey: 'egg:3005',
      eggGameId: 3005,
      collected: false,
      quality: false,
      motherClass: null,
      formLabel: '五号',
      number: '005',
      eggGroups: [1],
      memberIndexes: [0],
    };
    render(
      <MotherView
        owned={[male]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '甲组' }}
        motherGroups={[group]}
        mode="perfect"
        status="missing"
      />,
    );
    const toggle = screen.getByTestId('mother-only-toggle');
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(toggle).toHaveTextContent('仅限母本');
    expect(screen.getByTestId('mother-sort-bar')).toContainElement(toggle);
    expect(screen.getAllByTestId('mother-chain-row')).toHaveLength(1);

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryAllByTestId('mother-chain-row')).toHaveLength(0);

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(screen.getAllByTestId('mother-chain-row')).toHaveLength(1);
  });
});

describe('母本列表排序切换', () => {
  const sortGroups: MotherGroup[] = [
    { chainKey: 'egg:3005', eggGameId: 3005, collected: false, quality: false, motherClass: null, formLabel: '五号', number: '005', eggGroups: [1], memberIndexes: [] },
    { chainKey: 'egg:3003', eggGameId: 3003, collected: false, quality: false, motherClass: null, formLabel: '三号', number: '003', eggGroups: [2], memberIndexes: [] },
    { chainKey: 'egg:3002', eggGameId: 3002, collected: false, quality: false, motherClass: null, formLabel: '二号', number: '002', eggGroups: [1], memberIndexes: [] },
    { chainKey: 'egg:3001', eggGameId: 3001, collected: false, quality: false, motherClass: null, formLabel: '一号', number: '001', eggGroups: [2], memberIndexes: [] },
  ];
  const renderView = (st: 'missing' | 'collected') => render(
    <MotherView owned={[]} searchIndex={new Map()} eggGroupNames={{ 1: '甲组', 2: '乙组' }}
      motherGroups={sortGroups} mode="perfect" status={st} />,
  );
  const titlesIn = (list: HTMLElement) =>
    Array.from(list.querySelectorAll('[data-testid="mother-chain-row"] article')).map((a) => a.getAttribute('title'));

  test('默认按蛋组：小组合并成行后两组仍独立、组内按图鉴号升序', () => {
    renderView('missing');
    expect(screen.getByTestId('mother-sort-group').getAttribute('aria-pressed')).toBe('true');
    // AC-01 的水族3+虫1在 packs 用例里验合并；这里两组各 2 只合计 4，按首个蛋组 id 并成一行
    expect(screen.getByTestId('mother-chain-group-1')).toBeTruthy();
    expect(screen.queryByTestId('mother-chain-group-2')).toBeNull();
    // 2026-12-02 用户口径：计数写在合并行**标题**，卡片上只留组名
    expect(screen.getByTestId('mother-group-title-1').textContent).toContain('甲组');
    expect(screen.getByTestId('mother-group-title-1').textContent).toContain('0/2');
    expect(screen.getByTestId('mother-group-title-2').textContent).toContain('乙组');
    expect(screen.getByTestId('mother-group-title-2').textContent).toContain('0/2');
    const mergedCards = screen
      .getByTestId('mother-chain-group-list-1')
      .querySelectorAll('[data-testid="mother-chain-row"]');
    expect(within(mergedCards[0] as HTMLElement).getByTestId('mother-card-egg-groups').textContent).toBe('甲组');
    expect(within(mergedCards[1] as HTMLElement).getByTestId('mother-card-egg-groups').textContent).toBe('甲组');
    expect(within(mergedCards[2] as HTMLElement).getByTestId('mother-card-egg-groups').textContent).toBe('乙组');
    expect(within(mergedCards[3] as HTMLElement).getByTestId('mother-card-egg-groups').textContent).toBe('乙组');
    // 行内顺序：先甲组的链（按图鉴号），再乙组的链（按图鉴号）
    expect(titlesIn(screen.getByTestId('mother-chain-group-list-1'))).toEqual(['二号', '五号', '一号', '三号']);
  });

  test('切到「按图鉴号」：打散成一组、整列按图鉴号升序', () => {
    renderView('missing');
    fireEvent.click(screen.getByTestId('mother-sort-number'));
    expect(screen.getByTestId('mother-sort-number').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByTestId('mother-chain-group-1')).toBeNull();
    expect(screen.queryByTestId('mother-chain-group-2')).toBeNull();
    expect(titlesIn(screen.getByTestId('mother-chain-group-list-all'))).toEqual(['一号', '二号', '三号', '五号']);
  });

  test('收集中页不显示排序条', () => {
    render(
      <MotherView owned={[]} searchIndex={new Map()} eggGroupNames={{ 1: '甲组' }}
        motherGroups={sortGroups} mode="perfect" status="collecting" />,
    );
    expect(screen.queryByTestId('mother-sort-bar')).toBeNull();
  });
});

/**
 * 2026-12-02「按蛋组排序 · 整块打包成行」页面级验收（方案 AC-01~AC-08）。
 * 数据用未收集链；按主蛋组分组后交给 packEggGroupsIntoRows 合并同一行的蛋组。
 */
describe('母本未收集 · 蛋组整块打包成行', () => {
  const makeGroup = (id: number, groupId: number, number: string): MotherGroup => ({
    chainKey: `egg:${id}`,
    eggGameId: id,
    collected: false,
    quality: false,
    motherClass: null,
    formLabel: `精灵${id}`,
    number,
    eggGroups: [groupId],
    memberIndexes: [],
  });
  const eggGroupNames = { 1: '水族', 2: '虫', 3: '飞行', 4: '陆地' };
  const renderPacking = (motherGroups: MotherGroup[], landscape = false, filterCollapsed = false) => {
    if (landscape) {
      window.matchMedia = ((query: string) => ({
        matches: query.includes('landscape'),
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      })) as unknown as typeof window.matchMedia;
      Object.defineProperty(window, 'innerWidth', { value: 844, configurable: true });
    }
    return render(
      <MotherView owned={[]} searchIndex={new Map()} eggGroupNames={eggGroupNames}
        motherGroups={motherGroups} mode="perfect" status="missing" filterCollapsed={filterCollapsed} />,
    );
  };
  const cardsOf = (testId: string) =>
    Array.from(screen.getByTestId(testId).querySelectorAll('[data-testid="mother-chain-row"] article'))
      .map((article) => article.getAttribute('title'));

  test('AC-01 水族3+虫1（合计4）合并到同一 section，计数落在各组首卡', () => {
    renderPacking([
      makeGroup(1, 1, '001'), makeGroup(2, 1, '002'), makeGroup(3, 1, '003'),
      makeGroup(4, 2, '004'),
    ]);
    // 2026-12-02 口径：合并行标题带每组 x/y；卡片只写组名
    expect(screen.getByTestId('mother-group-title-2').textContent).toContain('虫');
    expect(screen.getByTestId('mother-group-title-2').textContent).toContain('0/1');
    expect(screen.getByTestId('mother-group-title-1').textContent).toContain('水族');
    expect(screen.getByTestId('mother-group-title-1').textContent).toContain('0/3');
    expect(cardsOf('mother-chain-group-list-2')).toHaveLength(4);
    const cards = screen
      .getByTestId('mother-chain-group-list-2')
      .querySelectorAll('[data-testid="mother-chain-row"]');
    expect(within(cards[0] as HTMLElement).getByTestId('mother-card-egg-groups').textContent).toBe('虫');
    expect(within(cards[1] as HTMLElement).getByTestId('mother-card-egg-groups').textContent).toBe('水族');
    expect(within(cards[3] as HTMLElement).getByTestId('mother-card-egg-groups').textContent).toBe('水族');
    expect(screen.queryByTestId('mother-chain-group-1')).toBeNull();
  });

  // 2026-12-02 用户口径：x/y 只写在行标题；双组卡的两个组各自带计数
  test('一张卡属于两个蛋组时，两个组各自在标题里带 x/y', () => {
    const dual: MotherGroup[] = [
      { chainKey: 'egg:3005', eggGameId: 3005, collected: false, quality: false, motherClass: null, formLabel: '双组', number: '005', eggGroups: [1, 2], memberIndexes: [] },
      { chainKey: 'egg:3006', eggGameId: 3006, collected: false, quality: false, motherClass: null, formLabel: '甲组二', number: '006', eggGroups: [1], memberIndexes: [] },
      { chainKey: 'egg:3007', eggGameId: 3007, collected: false, quality: false, motherClass: null, formLabel: '乙组一', number: '007', eggGroups: [2], memberIndexes: [] },
    ];
    render(
      <MotherView owned={[]} searchIndex={new Map()} eggGroupNames={{ 1: '甲组', 2: '乙组' }}
        motherGroups={dual} mode="perfect" status="missing" />,
    );

    expect(screen.getByTestId('mother-group-title-2').textContent).toContain('乙组');
    expect(screen.getByTestId('mother-group-title-2').textContent).toContain('0/1');
    expect(screen.getByTestId('mother-group-title-1').textContent).toContain('甲组');
    expect(screen.getByTestId('mother-group-title-1').textContent).toContain('0/2');
    const dualRow = screen
      .getAllByTestId('mother-chain-row')
      .find((row) => row.querySelector('article')?.getAttribute('title') === '双组');
    expect(dualRow).toBeTruthy();
    const shown = within(dualRow as HTMLElement).getByTestId('mother-card-egg-groups').textContent;
    expect(shown).toBe('甲组乙组');
  });
  test('AC-02 水族3+飞行2（合计5>4）拆成两个 section', () => {
    renderPacking([
      makeGroup(1, 1, '001'), makeGroup(2, 1, '002'), makeGroup(3, 1, '003'),
      makeGroup(4, 3, '004'), makeGroup(5, 3, '005'),
    ]);
    expect(screen.getByTestId('mother-chain-group-1').textContent).not.toContain('飞行');
    expect(screen.getByTestId('mother-chain-group-3').textContent).toContain('飞行');
    expect(cardsOf('mother-chain-group-list-1')).toHaveLength(3);
    expect(cardsOf('mother-chain-group-list-3')).toHaveLength(2);
  });

  test('AC-03 大组5>4 独占 section，切成 4+1 两行，不与前后共享', () => {
    // 前面只有一个水族(2只)，后面虫(1只)与水族合计 3≤4 共享一个 section；
    // 中间陆地 5 只 >4 独占，不与前后共享。
    renderPacking([
      ...Array.from({ length: 2 }, (_, i) => makeGroup(20 + i, 1, String(20 + i))),
      ...Array.from({ length: 5 }, (_, i) => makeGroup(10 + i, 4, String(10 + i))),
      makeGroup(30, 2, '030'),
    ]);
    const section = screen.getByTestId('mother-chain-group-4');
    expect(section.textContent).toContain('陆地');
    const list = screen.getByTestId('mother-chain-group-list-4');
    // 2026-12-16 用户口径：竖屏母本页固定四列（不再 auto-fill 136px）
    expect(list.style.gridTemplateColumns).toBe('repeat(4, minmax(0, 1fr))');
    // 2026-12-05：卡片平铺、换行交给 grid，不再按容量切 li 行（避免切换时重挂闪边框）
    expect(list.querySelectorAll(':scope > li').length).toBeGreaterThanOrEqual(5);
    expect(cardsOf('mother-chain-group-list-4')).toHaveLength(5);
    // 大组把前后小组隔开：水族、虫各自成 section，都不与大组共享
    // 2026-12-02 口径：虫(1)+水族(2) 先聚一行，首组=2
    expect(screen.queryByTestId('mother-chain-group-1')).toBeNull();
    expect(screen.getByTestId('mother-chain-group-2').textContent).toContain('虫');
  });

  test('AC-04 竖屏 section 内 ul 固定四列并保留容量锚点', () => {
    renderPacking([makeGroup(1, 1, '001')]);
    const list = screen.getByTestId('mother-chain-group-list-1');
    expect(list).toHaveClass('grid', 'gap-1');
    expect(list.style.gridTemplateColumns).toBe('repeat(4, minmax(0, 1fr))');
    expect(list).toHaveAttribute('data-chain-capacity', '4');
  });

  // 2026-12-02 用户口径：移除「显示更多蛋组」，多出来的分区靠空闲时间补齐
  test('不再提供「显示更多蛋组」：空闲后全部链都渲染出来', async () => {
    renderPacking(Array.from({ length: 10 }, (_, i) => makeGroup(1 + i, 1 + (i % 6), String(1 + i))));
    expect(screen.queryByTestId('mother-chain-show-more')).toBeNull();
    await waitFor(() => expect(screen.getAllByTestId('mother-chain-row')).toHaveLength(10));
    expect(screen.queryAllByTestId('mother-chain-skeleton')).toHaveLength(0);
  });

  test('AC-05 横屏按宽度增加列数，列宽均分铺满', () => {
    renderPacking([
      ...Array.from({ length: 3 }, (_, i) => makeGroup(1 + i, 1, String(1 + i))),
      ...Array.from({ length: 3 }, (_, i) => makeGroup(4 + i, 2, String(4 + i))),
    ], true);
    const list = screen.getByTestId('mother-chain-group-list-1');
    expect(Number(list.getAttribute('data-chain-capacity'))).toBeGreaterThan(4);
    // 横屏：按视口容量等分铺满；竖屏固定 4 列（见 AC-04）
    expect(list.style.gridTemplateColumns).toBe(
      `repeat(${list.getAttribute('data-chain-capacity')}, minmax(0, 1fr))`,
    );
    expect(screen.getByTestId('mother-sort-bar')).toBeTruthy();
  });

  test('AC-08 展开筛选按当前左栏容量重新打包，标题列数与卡片网格一致', () => {
    // 4 个蛋组各 2 只（合计 8）：折叠筛选容量 8 能并成一行；展开筛选后左栏只有 5 列，
    // 必须按 5 列重新打包，标题网格才能与卡片网格对齐，不被挤在同一行。
    const packGroups = [1, 2, 3, 4].flatMap((groupId) => [
      makeGroup(groupId * 10 + 1, groupId, `${groupId}01`),
      makeGroup(groupId * 10 + 2, groupId, `${groupId}02`),
    ]);
    renderPacking(packGroups, true, false);
    const list = screen.getByTestId('mother-chain-group-list-1');
    const capacity = Number(list.getAttribute('data-chain-capacity'));
    expect(capacity).toBe(5);
    expect(list.style.gridTemplateColumns).toBe(`repeat(${capacity}, minmax(0, 1fr))`);
    const firstSection = screen.getByTestId('mother-chain-group-1');
    const firstTitle = within(firstSection).getByTestId('mother-chain-group-title');
    expect(firstTitle.style.gridTemplateColumns).toBe(`repeat(${capacity}, minmax(0, 1fr))`);
    expect(screen.getAllByTestId('mother-chain-group-title').length).toBeGreaterThanOrEqual(2);
  });

  test('AC-06 按图鉴号模式不受打包影响：单个 list-all、整列升序', () => {
    renderPacking([
      makeGroup(1, 1, '001'), makeGroup(2, 1, '002'), makeGroup(3, 2, '003'),
    ]);
    fireEvent.click(screen.getByTestId('mother-sort-number'));
    const list = screen.getByTestId('mother-chain-group-list-all');
    expect(list).toHaveClass('grid', 'gap-1');
    // 2026-12-16 用户口径：按图鉴号排序时竖屏同样是四列
    expect(list.style.gridTemplateColumns).toBe('repeat(4, minmax(0, 1fr))');
    // 按图鉴号模式不按蛋组打包：data-chain-capacity 只在按蛋组排序时给
    expect(list).not.toHaveAttribute('data-chain-capacity');
    expect(cardsOf('mother-chain-group-list-all')).toEqual(['精灵1', '精灵2', '精灵3']);
  });

  test('AC-07 反向：小组整块不跨行拆散填满', () => {
    renderPacking([
      makeGroup(1, 1, '001'), makeGroup(2, 1, '002'), makeGroup(3, 1, '003'),
      makeGroup(4, 3, '004'), makeGroup(5, 3, '005'),
    ]);
    const first = screen.getByTestId('mother-chain-group-1');
    const second = screen.getByTestId('mother-chain-group-3');
    expect(cardsOf('mother-chain-group-list-1')).toEqual(['精灵1', '精灵2', '精灵3']);
    expect(cardsOf('mother-chain-group-list-3')).toEqual(['精灵4', '精灵5']);
    expect(first.textContent).not.toContain('飞行');
    expect(second.textContent).not.toContain('水族');
  });

  // 2026-12-02 用户口径：“已收集，也要复用”：同一套整块打包与按组计数标题
  test('已收集也复用整块打包与按组计数的标题', () => {
    const owned: OwnedPet[] = [
      { gameId: 3005, name: '火花', gender: '母', nature: '固执', voiceDb: 100, medalBody: '大块头', weightPercent: 100, isShiny: false, account: '账号甲' },
      { gameId: 3001, name: '水蓝', gender: '母', nature: '固执', voiceDb: 100, medalBody: '大块头', weightPercent: 100, isShiny: false, account: '账号甲' },
    ];
    const collectedGroups: MotherGroup[] = [
      { chainKey: 'egg:3005', eggGameId: 3005, collected: true, quality: true, motherClass: '大婉', formLabel: '五号', number: '005', eggGroups: [1], memberIndexes: [0] },
      { chainKey: 'egg:3002', eggGameId: 3002, collected: false, quality: false, motherClass: null, formLabel: '二号', number: '002', eggGroups: [1], memberIndexes: [] },
      { chainKey: 'egg:3001', eggGameId: 3001, collected: true, quality: true, motherClass: '大婉', formLabel: '一号', number: '001', eggGroups: [2], memberIndexes: [1] },
    ];
    render(
      <MotherView owned={owned} searchIndex={new Map()} eggGroupNames={{ 1: '甲组', 2: '乙组' }}
        motherGroups={collectedGroups} mode="perfect" status="collected" />,
    );

    // 甲组只收了 1 条（分母仍是该组 2 条），乙组 1/1；两条合到同一行，计数写在标题里
    expect(screen.getByTestId('mother-group-title-1').textContent).toContain('甲组');
    expect(screen.getByTestId('mother-group-title-1').textContent).toContain('1/2');
    expect(screen.getByTestId('mother-group-title-2').textContent).toContain('乙组');
    expect(screen.getByTestId('mother-group-title-2').textContent).toContain('1/1');
    const rows = screen.getAllByTestId('mother-chain-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByTestId('mother-card-egg-groups').textContent).toBe('甲组');
    expect(within(rows[1]).getByTestId('mother-card-egg-groups').textContent).toBe('乙组');
    // 已收集同样按容量排一行（竖屏 4），不会退回默认 4 列以外的折行
    expect(screen.getByTestId('mother-chain-group-list-1')).toHaveAttribute('data-chain-capacity', '4');
    expect(screen.queryByTestId('mother-chain-group-2')).toBeNull();
  });
});

describe('MotherView RV-164/RV-170：缺口出口与蛋组筛选回归', () => {
  const gapGroup: MotherGroup = {
    chainKey: 'egg:3003',
    eggGameId: 3003,
    collected: false,
    quality: false,
    motherClass: null,
    formLabel: '火花',
    number: '005',
    eggGroups: [1],
    memberIndexes: [],
  };

  const renderGapView = () => {
    const onNavigate = vi.fn();
    render(
      <MotherView
        owned={[]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '巨灵组' }}
        motherGroups={[gapGroup]}
        mode="perfect"
        status="missing"
        motherSuggestions={new Map()}
        accountNames={['昭昭']}
        gapTarget={{ label: '目标 满分大婉', bodyMedal: '大块头', voiceTarget: '+100', voiceDb: 100, weightPercent: 100 }}
        onNavigate={onNavigate}
      />,
    );
    fireEvent.click(within(screen.getByTestId('mother-chain-row')).getAllByRole('button')[0]);
    return onNavigate;
  };

  beforeEach(() => {
    takeMarketIntent();
    takeDemandDraftIntent();
  });

  test('缺口悬浮窗有「发布想收」：点击写入需求草稿意图并打开计划收集草稿', () => {
    const onNavigate = renderGapView();

    const publish = screen.getByTestId('gap-publish-demand');
    expect(publish).toHaveTextContent('发布想收');
    fireEvent.click(publish);

    expect(takeDemandDraftIntent()).toEqual({ eggGameId: 3003 });
    expect(onNavigate).toHaveBeenCalledWith({ type: 'open-plan-draft' });
    expect(screen.queryByTestId('gap-fill-dialog')).toBeNull();
  });

  test('「去集市看这只」保持 gapMarketIntentOf 精确意图：只留物种 + activeOnly + replace', () => {
    const onNavigate = renderGapView();

    fireEvent.click(screen.getByTestId('gap-go-market'));

    expect(takeMarketIntent()).toEqual({ species: ['3003'], activeOnly: true, replace: true });
    expect(onNavigate).toHaveBeenCalledWith({ type: 'open-market', view: 'browse' });
    expect(screen.queryByTestId('gap-fill-dialog')).toBeNull();
  });

  test('蛋组筛选用 InlineMultiSelect：勾选过滤蛋组，Esc 关闭菜单并把焦点还给触发按钮', () => {
    const filterGroups: MotherGroup[] = [
      {
        chainKey: 'egg:3001',
        eggGameId: 3001,
        collected: false,
        quality: false,
        motherClass: null,
        formLabel: '水蓝',
        number: '001',
        eggGroups: [1],
        memberIndexes: [],
      },
      {
        chainKey: 'egg:3002',
        eggGameId: 3002,
        collected: false,
        quality: false,
        motherClass: null,
        formLabel: '火红',
        number: '002',
        eggGroups: [2],
        memberIndexes: [],
      },
    ];
    render(
      <MotherView
        owned={[]}
        searchIndex={new Map()}
        eggGroupNames={{ 1: '甲组', 2: '乙组' }}
        motherGroups={filterGroups}
        mode="perfect"
        status="missing"
      />,
    );
    expect(screen.getAllByTestId('mother-chain-row')).toHaveLength(2);

    const trigger = screen.getByTestId('mother-egg-group-filter');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const menu = screen.getByTestId('mother-egg-group-options');
    expect(within(menu).getAllByRole('checkbox')).toHaveLength(3);

    const option = screen.getByTestId('mother-egg-filter-option-2');
    fireEvent.click(within(option).getByRole('checkbox'));
    expect(screen.getAllByTestId('mother-chain-row')).toHaveLength(1);
    expect(screen.getByTestId('mother-chain-row').querySelector('article')?.getAttribute('title')).toBe('火红');
    expect(screen.getByTestId('mother-egg-group-options')).toBeTruthy();

    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByTestId('mother-egg-group-options')).toBeNull();
    expect(trigger).toHaveFocus();
  });
});
