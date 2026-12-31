import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { Dashboard } from './Dashboard';
import type { CollectionSummary } from './useCollectionSummary';
import type { NestPet, NestPlan } from '../domain/nestPlan';
import { toggleAllAccounts } from './accountFilterStore';
import { getCoverageFilter, setTargetGrade, toggleFilterGrade } from './coverageFilterStore';
import { setTargetMode } from './targetModeStore';
import { resetShinyTargetForTest } from './shinyTargetStore';
import { DEFAULT_MOTHER_CRITERIA } from '../domain/motherCriteria';
import { setMotherCriteria } from './motherCriteriaStore';
import {
  addStudTransferTask,
  resetStudTransferTasksForTest,
} from './studTransferTaskStore';
import { resetNestPicksForTest } from './nestPicksStore';

const h = vi.hoisted(() => ({
  summary: null as unknown as CollectionSummary,
  accounts: ['测试甲'],
  /** 横屏看板会挂右侧标题栏 */
  landscape: false,
}));
const motherNestCalls = vi.hoisted(() => ({ count: 0 }));

vi.mock('../domain/motherNest', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../domain/motherNest')>();
  return {
    ...actual,
    buildMotherNestSuggestions: (...args: Parameters<typeof actual.buildMotherNestSuggestions>) => {
      motherNestCalls.count += 1;
      return actual.buildMotherNestSuggestions(...args);
    },
  };
});

vi.mock('./useWideLandscape', () => ({
  useWideLandscape: () => false,
  useLandscape: () => h.landscape,
  useTabletLandscape: () => false,
}));

vi.mock('./useCollectionSummary', () => ({ useCollectionSummary: () => h.summary }));
vi.mock('./useOwnedPets', () => ({
  useOwnedPets: () => ({ owned: h.summary.owned, accounts: h.accounts }),
}));

const motherGroup = (index: number) =>
  ({
    chainKey: `c${index}`,
    formLabel: `母本${index}`,
    memberIndexes: [],
    eggGroups: [2],
    motherClass: null,
    eggGameId: 100 + index,
  }) as never;

const nestPet = (key: string, name: string, gender: '公' | '母'): NestPet => ({
  key,
  gameId: 3001,
  name,
  account: '测试甲',
  gender,
  nature: '固执',
  voiceDb: 100,
  medalBody: '大块头',
  box: '盒子1 第1位',
});

/** 手写一份可展示的配窝方案，验证看板直接渲染摆位与配对 */
const demoPlan: NestPlan = {
  account: '测试甲',
  pairings: [{
    tier: 'normal60',
    groupIds: [2],
    natureName: '固执',
    grade: '大婉',
    account: '测试甲',
    father: nestPet('f', '父兽', '公'),
    mother: nestPet('m', '母兽', '母'),
    academyParent: null,
    partner: nestPet('f', '父兽', '公'),
    natureChance: 0.6,
    distance: 8,
    fatherPosition: { x: 8, y: 0 },
    motherPosition: { x: 0, y: 0 },
    expected: { species: '母兽', nature: '固执', body: '大块头', voice: '100' },
    expectedValue: 0.6,
  }],
  blockedLinks: [],
  slots: [
    { position: { x: 0, y: 0 }, pet: nestPet('m', '母兽', '母'), cluster: 0, academy: false },
    { position: { x: 8, y: 0 }, pet: nestPet('f', '父兽', '公'), cluster: 0, academy: false },
  ],
  nestsUsed: 2,
  nestsTotal: 11,
  clusters: [[{ x: 0, y: 0 }, { x: 8, y: 0 }]],
  unfilled: [],
  delegated: [],
  alternatives: [],
};

beforeEach(() => {
  window.localStorage.clear();
  resetShinyTargetForTest();
  resetStudTransferTasksForTest();
  resetNestPicksForTest();
  motherNestCalls.count = 0;
  h.landscape = false;
  h.accounts = ['测试甲'];
  toggleAllAccounts([]);
  h.summary = {
    loaded: true,
    owned: [{ gameId: 3200, account: '测试甲' } as never],
    motherGroups: Array.from({ length: 5 }, (_, index) => motherGroup(index)),
    mode: 'perfect',
    mother: { collected: 0, total: 5 },
    stud: {
      cells: [
        { groupId: 3, state: 'breedable' } as never,
        { groupId: 4, state: 'empty' } as never,
      ],
      groupCount: 14,
      passedGroups: 0,
      total: 2,
      covered: 2,
      groupSummary: [],
    },
    coverageByAccount: new Map([
      [
        '测试甲',
        {
          cells: [
            { groupId: 3, state: 'breedable' } as never,
            { groupId: 4, state: 'empty' } as never,
          ],
          groupCount: 14,
          passedGroups: 0,
          total: 2,
          covered: 0,
          groupSummary: [],
        },
      ],
    ]),
    plans: [],
    recommendations: [
      {
        id: 'r1',
        natureName: '固执',
        displayName: '火花',
        groupIds: [2],
        groupLabels: ['巨灵组'],
        grade: '大婉',
        gameId: 1,
      },
    ],
  };
});

describe('Dashboard（看板）', () => {
  test('普通看板未导入时两种视图均有账号空态', () => {
    h.accounts = [];
    h.summary = { ...h.summary, owned: [], recommendations: [] };
    render(<Dashboard onNavigate={vi.fn()} />);
    expect(screen.getByText('暂无账号数据')).toBeVisible();
    fireEvent.click(screen.getByText('母本缺口'));
    expect(screen.getByText('暂无账号数据')).toBeVisible();
  });

  test('看板账号默认全选，单账号不能取消最后一个选择', () => {
    h.summary = { ...h.summary, owned: [], recommendations: [] };
    render(<Dashboard onNavigate={vi.fn()} />);
    const summary = screen.getByTestId('dashboard-account-summary');
    expect(summary).toHaveTextContent('测试甲(1/1)');
    expect(summary).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('dashboard-account-selector')).toBeNull();

    fireEvent.click(summary);
    const account = screen.getByTestId('dashboard-account-测试甲');
    expect(account).toHaveAttribute('aria-pressed', 'true');
    expect(account).toBeDisabled();
    expect(screen.queryByTestId('account-filter')).toBeNull();
  });

  test('账号选择器按数字排序：没数字的号在前，2号在6号前', () => {
    h.accounts = ['洛乌（6号）', '洛筱（2号）', '莱茵'];
    h.summary = { ...h.summary, owned: [], recommendations: [] };
    render(<Dashboard onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByTestId('dashboard-account-summary'));
    const options = within(screen.getByTestId('dashboard-account-selector')).getAllByRole('button');
    expect(options.map((option) => option.textContent)).toEqual([
      '莱茵',
      '洛筱（2号）',
      '洛乌（6号）',
    ]);
  });

  test('多账号使用卡片选择，且始终保留至少一个账号', () => {
    h.accounts = ['测试甲', '测试乙', '测试丙', '测试丁'];
    h.summary = { ...h.summary, owned: [], recommendations: [] };
    render(<Dashboard onNavigate={vi.fn()} />);
    const summary = screen.getByTestId('dashboard-account-summary');
    expect(summary).toHaveTextContent('(4/4)');
    fireEvent.click(summary);
    expect(summary).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('dashboard-account-selector')).toBeVisible();

    const first = screen.getByTestId('dashboard-account-测试甲');
    const second = screen.getByTestId('dashboard-account-测试乙');
    const third = screen.getByTestId('dashboard-account-测试丙');
    const fourth = screen.getByTestId('dashboard-account-测试丁');
    expect(first).toHaveAttribute('aria-pressed', 'true');
    expect(second).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(first);
    expect(first).toHaveAttribute('aria-pressed', 'false');
    expect(second).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(second);
    expect(second).toHaveAttribute('aria-pressed', 'false');
    // 2026-12-08 账号行收成「第一个名字 + 计数 + 展开箭头」（`53f3dba`）：
    // 完整名单在 title 里，行内只留第一个名字，避免多账号把标题行撑爆
    expect(summary).toHaveTextContent('测试丙(2/4)');
    expect(summary).toHaveTextContent('⌃');
    expect(summary).toHaveAttribute('title', '测试丙、测试丁 (2/4)');

    fireEvent.click(third);
    expect(third).toHaveAttribute('aria-pressed', 'false');
    expect(fourth).toBeDisabled();
    expect(summary).toHaveTextContent('测试丁(1/4)');
    fireEvent.click(screen.getByTestId('dashboard-account-select-all'));
    expect(first).toHaveAttribute('aria-pressed', 'true');
    expect(second).toHaveAttribute('aria-pressed', 'true');
    expect(third).toHaveAttribute('aria-pressed', 'true');
    expect(fourth).toHaveAttribute('aria-pressed', 'true');
  });

  test('未设置种公目标时配窝空态不声称全部收集', () => {
    h.summary = {
      ...h.summary,
      stud: { ...h.summary.stud, cells: [], groupCount: 0, passedGroups: 0, total: 0 },
      recommendations: [],
    };
    render(<Dashboard onNavigate={vi.fn()} />);
    expect(screen.getByTestId('breed-empty')).toHaveTextContent('未设置种公目标');
    expect(screen.getByTestId('breed-empty')).not.toHaveTextContent('全部收集');
  });
  test('2026-12-12：四个分组都带滑块层（只加动画，不改样式）', () => {
    render(<Dashboard onNavigate={vi.fn()} />);
    // 追满分 / 追双牌
    expect(screen.getByTestId('dashboard-target-mode-slider')).toBeInTheDocument();
    // 四个奖牌组合
    expect(screen.getByTestId('dashboard-target-slider')).toBeInTheDocument();
    // 种公推荐 / 母本缺口
    expect(screen.getByTestId('dashboard-action-slider')).toBeInTheDocument();
  });
  test('目标奖牌组合的「追满分 / 追双牌」按钮文本不换行', () => {
    render(<Dashboard onNavigate={vi.fn()} />);
    for (const id of ['target-mode-perfect', 'target-mode-medal']) {
      expect(screen.getByTestId(id)).toHaveClass('whitespace-nowrap');
    }
  });

  test('结构与顺序：目标摘要 → 并列进度 → 行动切换 → 配窝汇总', () => {
    const { container } = render(<Dashboard onNavigate={vi.fn()} />);
    const order = [
      screen.getByTestId('target-mode'),
      screen.getByTestId('progress-card-action-stud'),
      screen.getByTestId('progress-card-action-mother'),
      screen.getByTestId('dashboard-action-switch'),
      screen.getByTestId('nest-summary'),
    ];
    for (let i = 1; i < order.length; i += 1) {
      expect(
        order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    // 配窝明细现在直接落在看板（2026-10-25 用户要求）；母本档位明细仍在收集页
    expect(screen.getByTestId('breed-empty')).toBeTruthy();
    expect(container.querySelector('[data-testid="mother-grade-inventory"]')).toBeNull();
    expect(screen.queryByTestId('mother-actions')).toBeNull();
    expect(screen.queryByText('看我的种公 ›', { exact: true })).toBeNull();
    expect(screen.queryByText('看我的待补齐母本 ›', { exact: true })).toBeNull();
  });

  test('主页四种奖牌组合单行显示，选择后收敛为单一目标', () => {
    setTargetMode('perfect');
    setTargetGrade('大婉');
    toggleFilterGrade('小粗');
    render(<Dashboard onNavigate={vi.fn()} />);

    const choices = screen.getByRole('group', { name: '目标奖牌组合（公母共用）' });
    expect(choices.className).toContain('grid-cols-4');
    expect(
      Array.from(choices.querySelectorAll('button')).map((button) => button.dataset.testid),
    ).toEqual([
      'dashboard-target-grade-大婉',
      'dashboard-target-grade-大粗',
      'dashboard-target-grade-小婉',
      'dashboard-target-grade-小粗',
    ]);
    // 档位单选：后点的「小粗」替换掉「大婉」，不会再出现多选提示
    expect(screen.queryByTestId('dashboard-target-multiple-note')).toBeNull();
    expect(screen.getByTestId('dashboard-target-grade-小粗')).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByTestId('dashboard-target-grade-大婉').querySelectorAll('img')[1].getAttribute('src'),
    ).toBe('/ui/medals/1026-max.png');
    // 说明默认收起：点「追双牌」右边的问号才展开（2026-11-20 用户口径）
    expect(screen.queryByTestId('dashboard-target-body-note')).toBeNull();
    fireEvent.click(screen.getByTestId('dashboard-target-help'));
    expect(screen.getByTestId('dashboard-target-body-note')).toHaveTextContent(
      '大块头对应身高 100%，小不点对应身高 0%',
    );
    expect(screen.getByTestId('dashboard-target-body-note')).not.toHaveTextContent('无体型奖牌');
    expect(screen.queryByText('目标奖牌组合（公母共用）', { exact: true })).toBeNull();

    fireEvent.click(screen.getByTestId('dashboard-target-grade-大粗'));
    expect(getCoverageFilter().grades).toEqual(['大粗']);
    expect(screen.queryByTestId('dashboard-target-multiple-note')).toBeNull();
    expect(screen.queryByTestId('dashboard-clear-studs-target')).toBeNull();

    // 2026-12-02 用户口径：奖牌不允许取消——再点已选中的保持选中
    fireEvent.click(screen.getByTestId('dashboard-target-grade-大粗'));
    expect(getCoverageFilter().grades).toEqual(['大粗']);
    expect(screen.getByTestId('dashboard-target-grade-大粗')).toHaveAttribute('aria-pressed', 'true');
  });

  test('主页奖牌图标会随目标模式显示对应声音奖牌', () => {
    setTargetMode('medal');
    setTargetGrade('大婉');
    h.summary = { ...h.summary, mode: 'medal' };
    render(<Dashboard onNavigate={vi.fn()} />);

    const button = screen.getByTestId('dashboard-target-grade-大婉');
    expect(button.querySelectorAll('img')[0].getAttribute('src')).toBe('/ui/medals/1001.png');
    expect(button.querySelectorAll('img')[1].getAttribute('src')).toBe('/ui/medals/1026.png');
    fireEvent.click(screen.getByTestId('dashboard-target-help'));
    expect(screen.getByTestId('dashboard-target-voice-note')).toHaveTextContent(
      '婉转声 ≥96、粗嗓门 ≤-96',
    );
  });

  test('看板母本进度跟共享档位走，换档位数字随之变化', () => {
    setTargetMode('perfect');
    setTargetGrade('大婉');
    setMotherCriteria({ ...DEFAULT_MOTHER_CRITERIA, grades: ['大婉'] });
    h.summary = {
      ...h.summary,
      owned: [
        {
          gameId: 3200,
          name: '大婉母本甲',
          gender: '母',
          nature: '固执',
          voiceDb: 100,
          medalBody: '大块头',
          isShiny: false,
          account: '测试甲',
        },
        {
          gameId: 3201,
          name: '大婉母本乙',
          gender: '母',
          nature: '固执',
          voiceDb: 100,
          medalBody: '大块头',
          isShiny: false,
          account: '测试甲',
        },
        {
          gameId: 3202,
          name: '大粗母本',
          gender: '母',
          nature: '固执',
          voiceDb: -100,
          medalBody: '大块头',
          isShiny: false,
          account: '测试甲',
        },
      ] as never[],
      motherGroups: Array.from({ length: 3 }, (_, index) => ({
        chainKey: `c${index}`,
        formLabel: `母本${index}`,
        memberIndexes: [index],
        eggGroups: [2],
        motherClass: null,
        eggGameId: 100 + index,
      }) as never),
      mother: { collected: 0, total: 3 },
    };
    render(<Dashboard onNavigate={vi.fn()} />);

    const progress = screen.getByTestId('progress-card-action-mother');
    expect(progress).toHaveTextContent('2 / 3');

    // 2026-12-02：母本与看板共用一档，看板换档母本卡立刻跟着变
    fireEvent.click(screen.getByTestId('dashboard-target-grade-大粗'));
    expect(getCoverageFilter().grades).toEqual(['大粗']);
    expect(progress).toHaveTextContent('1 / 3');

    // 母本旧数据里那份档位（motherCriteria.grades）不再参与判定
    act(() => {
      setMotherCriteria({ ...DEFAULT_MOTHER_CRITERIA, grades: ['大婉'] });
    });
    expect(progress).toHaveTextContent('1 / 3');

    fireEvent.click(screen.getByTestId('dashboard-action-mothers'));

    act(() => {
      setTargetGrade('大婉');
      setMotherCriteria({ ...DEFAULT_MOTHER_CRITERIA });
    });
  });

  test('看板母本只按共享档位判定，不再退回四档全含', () => {
    setTargetMode('perfect');
    setTargetGrade('大婉');
    setMotherCriteria({ ...DEFAULT_MOTHER_CRITERIA });
    h.summary = {
      ...h.summary,
      owned: [
        {
          gameId: 3200,
          gender: '母',
          nature: '固执',
          voiceDb: 100,
          medalBody: '大块头',
          isShiny: false,
          account: '测试甲',
        },
        {
          gameId: 3201,
          gender: '母',
          nature: '固执',
          voiceDb: -100,
          medalBody: '大块头',
          isShiny: false,
          account: '测试甲',
        },
        {
          gameId: 3202,
          gender: '母',
          nature: '固执',
          voiceDb: 100,
          medalBody: '小不点',
          isShiny: false,
          account: '测试甲',
        },
      ] as never[],
      motherGroups: Array.from({ length: 3 }, (_, index) => ({
        chainKey: `c${index}`,
        formLabel: `母本${index}`,
        memberIndexes: [index],
        eggGroups: [2],
        motherClass: null,
        eggGameId: 100 + index,
      }) as never),
    };
    render(<Dashboard onNavigate={vi.fn()} />);
    // 2026-12-02：不再四档全含，只看共享档位「大婉」→ 只有大块头 +100 那只达标
    expect(screen.getByTestId('progress-card-action-mother')).toHaveTextContent('1 / 3');
  });

  test('看板用账号摘要替代蛋组与性格设置入口', () => {
    render(<Dashboard onNavigate={vi.fn()} />);

    expect(screen.getByTestId('dashboard-account-summary')).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-target-settings')).toBeNull();
    expect(screen.queryByRole('dialog', { name: '调整目标' })).toBeNull();
  });

  test('母本缺口和种公推荐可通过按钮切换', () => {
    render(<Dashboard onNavigate={vi.fn()} />);
    const studsButton = screen.getByTestId('dashboard-action-studs');
    const mothersButton = screen.getByTestId('dashboard-action-mothers');
    expect(
      studsButton.compareDocumentPosition(mothersButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // 2026-11-22：两个页签都不再渲染种公推荐网格 / 母本缺口网格，只切换配窝建议
    expect(screen.queryByTestId('recommend-list')).toBeNull();
    expect(screen.queryByTestId('mother-actions')).toBeNull();
    expect(screen.getByTestId('nest-summary')).toBeTruthy();

    fireEvent.click(mothersButton);
    expect(screen.queryByTestId('recommend-list')).toBeNull();
    expect(screen.queryByTestId('mother-actions')).toBeNull();
    expect(screen.getByTestId('nest-summary')).toBeTruthy();
  });

  test('看板不显示个人种公目标标题或母本条件入口', () => {
    render(<Dashboard onNavigate={vi.fn()} />);

    expect(screen.queryByText('个人种公目标', { exact: true })).toBeNull();
    expect(screen.queryByTestId('mother-criteria-edit')).toBeNull();
    expect(screen.queryByRole('button', { name: '调整母本达标条件 ›' })).toBeNull();
    expect(screen.queryByText('清空种公目标', { exact: true })).toBeNull();
  });




  test('手动加入的跨号传蛋任务在看板可见且可移除', () => {
    addStudTransferTask({
      targetAccount: '测试甲',
      sourceAccount: '云舟',
      eggGameId: 3002,
      motherGameId: 3002,
      motherName: '水蓝蓝',
      motherNature: '聪明',
      fatherGameId: 3003,
      fatherName: '火花',
      fatherNature: '固执',
      natureName: '聪明',
      grade: '大婉',
      groupIds: [2],
      chance: 0.3,
    });
    render(<Dashboard onNavigate={vi.fn()} />);

    const list = screen.getByTestId('transfer-task-list');
    expect(list).toHaveTextContent('云舟 → 测试甲');
    expect(list).toHaveTextContent('水蓝蓝');
    fireEvent.click(within(list).getByTestId('transfer-task-remove'));
    expect(screen.queryByTestId('transfer-task-list')).toBeNull();
  });


  test('进度卡与行动都发明确导航意图', () => {
    const onNavigate = vi.fn();
    render(<Dashboard onNavigate={onNavigate} />);

    fireEvent.click(screen.getByTestId('progress-card-action-stud'));
    expect(onNavigate).toHaveBeenCalledWith({
      type: 'open-collection',
      location: { kind: 'studs', view: 'coverage' },
    });

    fireEvent.click(screen.getByTestId('progress-card-action-mother'));
    expect(onNavigate).toHaveBeenCalledWith({
      type: 'open-collection',
      location: { kind: 'mothers', status: 'missing' },
    });

    // 2026-11-19 用户口径：配窝建议不再放「看缺口 / 看推荐种公」入口
    expect(screen.queryByTestId('nest-open-coverage')).toBeNull();
    expect(screen.queryByTestId('nest-open-swap')).toBeNull();
  });

  test('看板直接展示配窝建议的配对（摆位图已移除）', () => {
    h.summary = { ...h.summary, plans: [demoPlan] };
    render(<Dashboard onNavigate={vi.fn()} />);

    expect(screen.getByTestId('stud-tab-high')).toHaveTextContent('配窝建议');
    expect(screen.getByTestId('breed-list')).toBeTruthy();
    // 2026-11-19 用户口径：配窝建议不再画小窝摆位图
    expect(screen.queryByTestId('nest-layout')).toBeNull();
    // 平铺 / 堆叠开关在「我的 → 设置 → 动效」弹窗，看板页签条不再有布局开关
    expect(screen.queryByTestId('stud-layout-toggle')).toBeNull();
    expect(screen.queryByTestId('mother-layout-toggle')).toBeNull();
    expect(screen.queryByTestId('nest-layout-options')).toBeNull();
    expect(screen.getAllByTestId('breed-suggestion').length).toBeGreaterThan(0);
  });

  test('种公全齐的号也在配窝建议里，但账号格不再挂「全齐」小字', () => {
    // 2026-11-20 用户口径：全齐的号不能从配窝建议里消失（它还能替别的号出蛋）
    h.accounts = ['测试甲', '测试乙'];
    h.summary = {
      ...h.summary,
      owned: [
        { gameId: 3200, account: '测试甲' },
        { gameId: 3201, account: '测试乙' },
      ] as never,
      plans: [demoPlan, { ...demoPlan, account: '测试乙', pairings: [], slots: [], nestsUsed: 0 }],
      coverageByAccount: new Map([
        [
          '测试甲',
          {
            cells: [{ groupId: 2, state: 'breedable' } as never],
            groupCount: 1,
            passedGroups: 0,
            total: 1,
            covered: 0,
            groupSummary: [],
          },
        ],
        [
          '测试乙',
          {
            cells: [{ groupId: 2, state: 'covered' } as never],
            groupCount: 1,
            passedGroups: 1,
            total: 1,
            covered: 1,
            groupSummary: [],
          },
        ],
      ]),
    };
    render(<Dashboard onNavigate={vi.fn()} />);

    const tabs = screen.getAllByTestId('breed-account-tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['测试甲0 窝', '测试乙0 窝']);
    // 点全齐号：标题写清种公都收齐了，不再挂「全齐」小字
    fireEvent.click(tabs[1]);
    expect(screen.getByTestId('breed-account-name')).toHaveTextContent('种公都收齐了');
  });

  test('没有可自己孵的方案时明确解释，不制造空推荐', () => {
    h.summary = {
      ...h.summary,
      stud: {
        ...h.summary.stud,
        cells: [{ groupId: 4, state: 'empty' } as never],
      },
    };
    render(<Dashboard onNavigate={vi.fn()} />);
    expect(screen.getByTestId('breed-empty')).toHaveTextContent('没有能自己孵的方案');
  });

  test('目标全收齐时不写「还差」也不让用户去导入', () => {
    h.summary = {
      ...h.summary,
      stud: { ...h.summary.stud, cells: [], groupCount: 14, passedGroups: 14 },
      coverageByAccount: new Map([
        [
          '测试甲',
          {
            cells: [],
            groupCount: 14,
            passedGroups: 14,
            total: 0,
            covered: 0,
            groupSummary: [],
          },
        ],
      ]),
      recommendations: [],
    };
    render(<Dashboard onNavigate={vi.fn()} />);
    expect(screen.getByTestId('breed-empty')).toHaveTextContent('已全部收集');
    // 2026-11-20 用户口径：全通后不再显示「种公网络已全通，没有要补的缺口」这张空卡
    expect(screen.queryByTestId('recommend-list')).toBeNull();
    expect(screen.queryByText(/种公网络已全通/)).toBeNull();
  });

  test('配窝建议卡跟随「看板行动」开关：种公推荐显种公配对，母本缺口只留母本', () => {
    h.summary = { ...h.summary, plans: [demoPlan] };
    render(<Dashboard onNavigate={vi.fn()} />);

    // 默认种公推荐：显示种公配对
    expect(screen.getByTestId('breed-list')).toBeTruthy();

    // 切到母本缺口：配窝卡不再显示种公配对
    fireEvent.click(screen.getByTestId('dashboard-action-mothers'));
    expect(screen.queryByTestId('breed-list')).toBeNull();

    // 切回种公推荐：种公配对回来
    fireEvent.click(screen.getByTestId('dashboard-action-studs'));
    expect(screen.getByTestId('breed-list')).toBeTruthy();
  });

  test('母本缺口按需加载：停在种公推荐时不计算，首次打开才计算并复用结果', () => {
    setTargetMode('perfect');
    setTargetGrade('大婉');
    h.summary = { ...h.summary, plans: [demoPlan], allOwned: h.summary.owned };
    render(<Dashboard onNavigate={vi.fn()} />);

    expect(screen.getByTestId('breed-list')).toBeTruthy();
    expect(motherNestCalls.count).toBe(0);

    fireEvent.click(screen.getByTestId('dashboard-action-mothers'));
    expect(motherNestCalls.count).toBe(1);

    fireEvent.click(screen.getByTestId('dashboard-action-studs'));
    expect(screen.getByTestId('breed-list')).toBeTruthy();
    expect(motherNestCalls.count).toBe(1);

    fireEvent.click(screen.getByTestId('dashboard-action-mothers'));
    expect(screen.queryByTestId('breed-list')).toBeNull();
    expect(motherNestCalls.count).toBe(1);
  });

  test('横屏右侧标题栏：账号名在顶、收起右栏贴上方、两块面板切换', () => {
    h.landscape = true;
    h.summary = { ...h.summary, plans: [demoPlan] };
    render(<Dashboard onNavigate={vi.fn()} />);

    const rail = screen.getByTestId('dashboard-rail');
    const account = within(rail).getByTestId('dashboard-rail-account');
    const toggle = within(rail).getByTestId('dashboard-rail-toggle');
    const studs = within(rail).getByTestId('dashboard-rail-studs');
    const mothers = within(rail).getByTestId('dashboard-rail-mothers');

    // 账号行带账号名与已选 / 总数；竖栏里不再出现「看板」按钮
    expect(account).toHaveTextContent('测试甲');
    expect(account).toHaveTextContent('(1/1)');
    expect(toggle).toHaveTextContent('收起右栏');
    expect(within(rail).queryByText('看板', { exact: true })).toBeNull();

    // 顺序：账号 → 种公推荐 → 母本缺口 → 收起右栏
    const order = [account, studs, mothers, toggle];
    for (let i = 1; i < order.length; i += 1) {
      expect(
        order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }

    // 横屏只挂一块配窝面板，由标题栏切换
    expect(screen.getAllByTestId('nest-summary')).toHaveLength(1);
    expect(studs).toHaveAttribute('aria-pressed', 'true');

    // 窝数勾选仍落在同一份本机存储
    fireEvent.click(within(screen.getByTestId('breed-list')).getByTestId('nest-pick'));
    const stored = JSON.parse(localStorage.getItem('roco.nestPicks.v1') ?? '{}');
    expect(Object.values(stored)).toEqual([true]);

    fireEvent.click(mothers);
    expect(mothers).toHaveAttribute('aria-pressed', 'true');
    expect(studs).toHaveAttribute('aria-pressed', 'false');

    // 收起右栏：主区属性变化，按钮改「展开右栏」，仍在母本缺口下方
    fireEvent.click(toggle);
    expect(screen.getByTestId('dashboard-page')).toHaveAttribute('data-left-collapsed', 'true');
    const expandToggle = within(rail).getByTestId('dashboard-rail-toggle');
    expect(expandToggle).toHaveTextContent('展开右栏');
    expect(
      mothers.compareDocumentPosition(expandToggle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // 点账号名：展开右栏并打开账号选择器，按钮仍在母本缺口下方
    fireEvent.click(account);
    expect(screen.getByTestId('dashboard-page')).toHaveAttribute('data-left-collapsed', 'false');
    const collapseToggle = within(rail).getByTestId('dashboard-rail-toggle');
    expect(collapseToggle).toHaveTextContent('收起右栏');
    expect(
      mothers.compareDocumentPosition(collapseToggle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByTestId('dashboard-account-selector')).toBeVisible();
  });

  test('横屏右栏默认展开：旧版留下的收起记录不再生效，新版的主动收起仍会记住', () => {
    h.landscape = true;
    window.localStorage.setItem('roco.dashboardLeftCollapsed', '1');
    const view = render(<Dashboard onNavigate={vi.fn()} />);

    const page = screen.getByTestId('dashboard-page');
    expect(page).toHaveAttribute('data-account-open', 'true');
    expect(page).toHaveAttribute('data-left-collapsed', 'false');
    expect(screen.getByTestId('dashboard-rail-toggle')).toHaveTextContent('收起右栏');

    fireEvent.click(screen.getByTestId('dashboard-rail-toggle'));
    expect(window.localStorage.getItem('roco.dashboardLeftCollapsed.v2')).toBe('1');
    view.unmount();

    render(<Dashboard onNavigate={vi.fn()} />);
    expect(screen.getByTestId('dashboard-page')).toHaveAttribute('data-left-collapsed', 'true');
    expect(screen.getByTestId('dashboard-rail-toggle')).toHaveTextContent('展开右栏');
  });

  test('横屏右栏开合保留滑入滑出，滑动内容裁在自己的列槽里', () => {
    h.landscape = true;
    render(<Dashboard onNavigate={vi.fn()} />);

    const panel = document.querySelector<HTMLElement>('.dashboard-left');
    expect(panel?.parentElement).toHaveClass('dashboard-left-slot');
    expect(panel?.style.getPropertyValue('--sp-duration')).toBe('320ms');
  });

  test('异色是可叠加条件：单牌、双牌、满分双牌都可勾选并跨档保留', () => {
    setTargetMode('single');
    h.summary = { ...h.summary, mode: 'single' };
    const view = render(<Dashboard onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByTestId('dashboard-target-help'));
    const toggle = () => screen.getByTestId('dashboard-shiny-toggle');
    expect(screen.getByTestId('target-mode-single')).toHaveAttribute('aria-pressed', 'true');
    expect(toggle()).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('dashboard-shiny-target-note')).toHaveTextContent('在单牌目标上叠加异色蛋条件');

    // 切到双牌：收集摘要回传 mode，异色条件保留
    setTargetMode('medal');
    h.summary = { ...h.summary, mode: 'medal' };
    view.rerender(<Dashboard onNavigate={vi.fn()} />);
    expect(toggle()).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('dashboard-shiny-target-note')).toHaveTextContent('在双牌目标上叠加异色蛋条件');

    // 切到满分双牌：仍可叠加
    setTargetMode('perfect');
    h.summary = { ...h.summary, mode: 'perfect' };
    view.rerender(<Dashboard onNavigate={vi.fn()} />);
    expect(toggle()).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('dashboard-shiny-target-note')).toHaveTextContent('在满分双牌目标上叠加异色蛋条件');

    // 取消勾选：条件撤回，说明同步消失
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByTestId('dashboard-shiny-target-note')).toBeNull();
  });

  test('迭代路线不再单独占页签：勾选异色后看板种公推荐 / 母本缺口改用异色迭代面板', () => {
    render(<Dashboard onNavigate={vi.fn()} />);
    expect(screen.queryByTestId('dashboard-action-shiny')).toBeNull();
    expect(screen.queryByTestId('dashboard-rail-shiny')).toBeNull();
    const switchEl = screen.getByTestId('dashboard-action-switch');
    expect(within(switchEl).getAllByRole('button')).toHaveLength(2);
    expect(within(switchEl).queryByText('迭代路线')).toBeNull();
    expect(screen.queryByTestId('nest-shiny-routes')).toBeNull();

    fireEvent.click(screen.getByTestId('dashboard-shiny-toggle'));
    expect(screen.queryByTestId('nest-shiny-routes')).toBeNull();
    expect(screen.getByTestId('nest-summary')).toContainElement(screen.getByTestId('shiny-nest-panel'));
    expect(screen.getByTestId('shiny-nest-panel')).toHaveAttribute('data-shiny-focus', 'studs');
    fireEvent.click(screen.getByTestId('dashboard-action-mothers'));
    expect(screen.queryByTestId('nest-shiny-routes')).toBeNull();
    expect(screen.getByTestId('shiny-nest-panel')).toHaveAttribute('data-shiny-focus', 'mothers');
    fireEvent.click(screen.getByTestId('dashboard-action-studs'));
    expect(screen.queryByTestId('nest-shiny-routes')).toBeNull();
    expect(screen.getByTestId('shiny-nest-panel')).toHaveAttribute('data-shiny-focus', 'studs');
  });

  test('勾选异色后种公推荐 / 母本缺口改用异色迭代面板，不混入常规配窝与普通传蛋任务', () => {
    h.summary = { ...h.summary, plans: [demoPlan] };
    addStudTransferTask({
      targetAccount: '测试甲',
      sourceAccount: '云舟',
      eggGameId: 3002,
      motherGameId: 3002,
      motherName: '水蓝蓝',
      motherNature: '聪明',
      fatherGameId: 3003,
      fatherName: '火花',
      fatherNature: '固执',
      natureName: '聪明',
      grade: '大婉',
      groupIds: [2],
      chance: 0.3,
    });
    render(<Dashboard onNavigate={vi.fn()} />);
    // 未勾选时常规配窝与传蛋任务照常显示
    expect(screen.getByTestId('nest-summary')).toHaveTextContent('母兽');
    expect(screen.getByTestId('transfer-task-list')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('dashboard-shiny-toggle'));
    // 勾选后改用异色迭代面板：常规配窝卡与普通传蛋任务不混入
    expect(screen.queryByTestId('nest-shiny-routes')).toBeNull();
    expect(screen.getByTestId('nest-summary')).toContainElement(screen.getByTestId('shiny-nest-panel'));
    expect(screen.getByTestId('nest-summary')).not.toHaveTextContent('母兽');
    expect(screen.queryByTestId('transfer-task-list')).toBeNull();

    // 取消勾选恢复常规配窝
    fireEvent.click(screen.getByTestId('dashboard-shiny-toggle'));
    expect(screen.queryByTestId('nest-shiny-routes')).toBeNull();
    expect(screen.getByTestId('nest-summary')).toHaveTextContent('母兽');
    expect(screen.getByTestId('transfer-task-list')).toBeInTheDocument();
  });

  test('横屏右栏只有种公推荐与母本缺口，勾选异色后改用异色迭代面板', () => {
    h.landscape = true;
    render(<Dashboard onNavigate={vi.fn()} />);
    const rail = screen.getByTestId('dashboard-rail');
    expect(within(rail).queryByTestId('dashboard-rail-shiny')).toBeNull();
    expect(within(rail).getByTestId('dashboard-rail-studs')).toBeTruthy();
    expect(within(rail).getByTestId('dashboard-rail-mothers')).toBeTruthy();

    fireEvent.click(screen.getByTestId('dashboard-shiny-toggle'));
    expect(screen.getByTestId('nest-summary')).toContainElement(screen.getByTestId('shiny-nest-panel'));
    expect(screen.queryByTestId('nest-shiny-routes')).toBeNull();
    fireEvent.click(within(rail).getByTestId('dashboard-rail-mothers'));
    expect(screen.getByTestId('shiny-nest-panel')).toHaveAttribute('data-shiny-focus', 'mothers');
  });

  test('横屏异色筛选沿用普通页签，列表空态挂入主栏', () => {
    h.landscape = true;
    render(<Dashboard onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByTestId('dashboard-shiny-toggle'));
    const controls = within(screen.getByTestId('nest-summary'));
    const main = within(screen.getByTestId('dashboard-main-cards'));
    expect(controls.getByTestId('stud-tab-high')).toHaveClass('bg-emerald-600');
    expect(controls.queryByTestId('shiny-target-note')).toBeNull();
    expect(controls.queryByTestId('shiny-group-summary')).toBeNull();
    expect(main.getByTestId('shiny-empty')).toBeTruthy();
    fireEvent.click(screen.getByTestId('dashboard-rail-mothers'));
    fireEvent.click(controls.getByTestId('mother-tab-duo'));
    expect(controls.getByTestId('mother-tab-duo')).toHaveClass('bg-amber-700');
    expect(main.getByTestId('shiny-empty')).toBeTruthy();
  });

  test('横屏标注：配窝卡移到右侧信息栏，隐藏顶部账号摘要，右栏不显示「等 N 个」', () => {
    h.landscape = true;
    h.accounts = ['测试甲', '测试乙'];
    h.summary = { ...h.summary, plans: [demoPlan] };
    render(<Dashboard onNavigate={vi.fn()} />);

    expect(screen.queryByTestId('dashboard-account-summary')).toBeNull();
    const nest = screen.getByTestId('nest-summary');
    expect(nest.closest('.dashboard-left')).toBeTruthy();
    expect(screen.getByTestId('dashboard-main-column').querySelector('[data-testid="nest-summary"]')).toBeNull();
    const mainCards = screen.getByTestId('dashboard-main-cards');
    expect(within(mainCards).getByTestId('breed-list')).toBeTruthy();
    expect(nest.querySelector('[data-testid="breed-list"]')).toBeNull();

    const rail = screen.getByTestId('dashboard-rail');
    const account = within(rail).getByTestId('dashboard-rail-account');
    expect(account).toHaveTextContent('(2/2)');
    expect(account).not.toHaveTextContent(/等\s*\d+\s*个/);
    expect(within(rail).queryByText(/等\s*\d+\s*个/)).toBeNull();
    fireEvent.click(account);
    const selector = screen.getByTestId('dashboard-account-selector');
    expect(selector).toBeVisible();
    expect(selector).toHaveClass('rail-account-popover');
    expect(selector.closest('[data-testid="dashboard-rail"]')).toBeTruthy();

    // 收起右栏后，配窝卡仍回到主区显示，不出现两张或整页空白
    fireEvent.click(within(rail).getByTestId('dashboard-rail-toggle'));
    expect(screen.getAllByTestId('nest-summary')).toHaveLength(1);
    expect(screen.getByTestId('dashboard-main-column').querySelector('[data-testid="nest-summary"]')).toBeTruthy();
  });

  test('母本缺口按需加载：停在种公推荐时不计算，首次打开才计算并复用结果', () => {
    setTargetMode('perfect');
    setTargetGrade('大婉');
    h.summary = { ...h.summary, plans: [demoPlan], allOwned: h.summary.owned };
    render(<Dashboard onNavigate={vi.fn()} />);

    expect(screen.getByTestId('breed-list')).toBeTruthy();
    expect(motherNestCalls.count).toBe(0);

    fireEvent.click(screen.getByTestId('dashboard-action-mothers'));
    expect(motherNestCalls.count).toBe(1);

    fireEvent.click(screen.getByTestId('dashboard-action-studs'));
    expect(screen.getByTestId('breed-list')).toBeTruthy();
    expect(motherNestCalls.count).toBe(1);

    fireEvent.click(screen.getByTestId('dashboard-action-mothers'));
    expect(screen.queryByTestId('breed-list')).toBeNull();
    expect(motherNestCalls.count).toBe(1);
  });

  test('横屏右栏默认展开：旧版留下的收起记录不再生效，新版的主动收起仍会记住', () => {
    h.landscape = true;
    window.localStorage.setItem('roco.dashboardLeftCollapsed', '1');
    const view = render(<Dashboard onNavigate={vi.fn()} />);

    const page = screen.getByTestId('dashboard-page');
    expect(page).toHaveAttribute('data-account-open', 'true');
    expect(page).toHaveAttribute('data-left-collapsed', 'false');
    expect(screen.getByTestId('dashboard-rail-toggle')).toHaveTextContent('收起右栏');

    fireEvent.click(screen.getByTestId('dashboard-rail-toggle'));
    expect(window.localStorage.getItem('roco.dashboardLeftCollapsed.v2')).toBe('1');
    view.unmount();

    render(<Dashboard onNavigate={vi.fn()} />);
    expect(screen.getByTestId('dashboard-page')).toHaveAttribute('data-left-collapsed', 'true');
    expect(screen.getByTestId('dashboard-rail-toggle')).toHaveTextContent('展开右栏');
  });

  test('横屏右栏开合保留滑入滑出，滑动内容裁在自己的列槽里', () => {
    h.landscape = true;
    render(<Dashboard onNavigate={vi.fn()} />);

    const panel = document.querySelector<HTMLElement>('.dashboard-left');
    expect(panel?.parentElement).toHaveClass('dashboard-left-slot');
    expect(panel?.style.getPropertyValue('--sp-duration')).toBe('320ms');
  });

  test('异色常驻开关影响顶部全收集卡：标题改成异色口径，取消后恢复', () => {
    render(<Dashboard onNavigate={vi.fn()} />);
    const stats = () => screen.getByTestId('dashboard-collect-stats');
    expect(within(stats()).getByText('种公全收集')).toBeInTheDocument();
    expect(within(stats()).getByText('母本全收集')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('dashboard-shiny-toggle'));
    expect(within(stats()).getByText('异色种公')).toBeInTheDocument();
    expect(within(stats()).getByText('异色母本')).toBeInTheDocument();
    expect(within(stats()).queryByText('母本全收集')).toBeNull();

    fireEvent.click(screen.getByTestId('dashboard-shiny-toggle'));
    expect(within(stats()).getByText('种公全收集')).toBeInTheDocument();
    expect(within(stats()).getByText('母本全收集')).toBeInTheDocument();
    expect(within(stats()).queryByText('异色母本')).toBeNull();
  });
});
