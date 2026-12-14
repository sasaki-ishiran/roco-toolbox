import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, expect, test } from 'vitest';
import type { SpeciesEntry } from '../../domain/types';
import type { BirthRecord } from '../../shared/birthLog';
import { emptyEggWorkflow, type EggWorkflowState, type WorkflowEgg } from '../../shared/eggWorkflow';
import type { EggParentInfo, EggParentsInfo } from '../../shared/eggMatching';
import type { ParentPoolPet } from './EggParentPicker';
import { EggStorePage } from './EggStorePage';

/**
 * S30 页面级用例：整页渲染（三个 tab 一起挂），S0 空 / S1 有数据。
 *
 * 对应验收用例：
 * - A1/A3/A5/A6/A7/A8：蛋仓只读背包快照、显示蛋图/名字/身高/体重/奖牌/来源/状态；
 * - I1/I2/I3 反向：页面不得出现「已换出 / 换蛋中 / 待认领 / 家园蛋」；
 * - B1/B4/B5/B8/B10：生蛋记录两段时间、父母、窝型、删单条、无标注/上架按钮；
 * - D1/D5/D6/D11：4 列待标注网格（无标题行 / 无底部批量栏）/ 点卡开蛋详情；
 * - 2026-12-10：选择亲本弹窗（母亲同物种、父亲共蛋组）、确认当即落库、详情三按钮、串窝区反向；
 * - 2026-12-10：详情小卡按蛋重推算体型奖牌（deriveBody），列表卡仍只看蛋自己的标注；
 * - H4：批量标注确认弹窗数字；
 * - K2/K3：批量挂出确认弹窗数字与状态变化。
 */

const species: SpeciesEntry[] = [
  { key: 'sword', gameId: 3001, name: '圣剑侍从', number: '1', eggGroups: [2] },
  {
    key: 'monkey', gameId: 3002, name: '可爱猿', number: '2', eggGroups: [2],
    // 2026-12-10：蛋重百分比 / 蛋重奖牌用例要用的蛋重区间（克）。
    eggSize: { min: 1000, miniMax: 1010, hugeMin: 1350, max: 1400 },
  },
  { key: 'lazy', gameId: 3003, name: '白发懒人', number: '3', eggGroups: [4] },
  { key: 'stone', gameId: 3004, name: '布是石', number: '4', eggGroups: [2] },
];

const parent = (id: string, gameId: number, overrides: Record<string, unknown> = {}) => ({
  id,
  gameId,
  name: id,
  nature: '平和',
  body: '大块头',
  voice: '婉转声',
  ...overrides,
});

const parentsOf = (mother: ReturnType<typeof parent>, fathers: ReturnType<typeof parent>[] = []): EggParentsInfo => ({
  mother,
  ...(fathers.length ? { fathers } : {}),
});

const egg = (id: string, overrides: Partial<WorkflowEgg> = {}): WorkflowEgg => ({
  id,
  accountId: 'A',
  gameAccountKey: 'uid:1',
  eggGameId: 3001,
  nature: '',
  body: '大块头',
  voice: 'unknown',
  provenance: 'self-bred',
  confidence: 'unknown',
  kind: 'ordinary',
  status: 'available',
  listed: false,
  location: 'bag',
  labelSource: 'unknown',
  heightCm: 31,
  weightGrams: 18_800,
  ...overrides,
});

const record = (id: string, parents: EggParentsInfo, overrides: Partial<BirthRecord> = {}): BirthRecord => ({
  id,
  accountId: 'A',
  gameAccountKey: 'uid:1',
  eggGameId: parents.mother?.gameId ?? 3001,
  nestKey: `nest-${id}`,
  parents,
  firstSeenAt: Date.UTC(2026, 11, 6, 6, 30),
  lastConfirmedAt: Date.UTC(2026, 11, 6, 6, 30),
  takenAt: Date.UTC(2026, 11, 6, 7, 0),
  takenAtSource: 'patrol',
  takenAtApprox: true,
  ...overrides,
});

function stateS1(): EggWorkflowState {
  return {
    ...emptyEggWorkflow(),
    eggs: [
      egg('annotated', {
        nature: '平和', body: '大块头', voice: '婉转声',
        provenance: 'self-bred', greenNest: true, labelSource: 'manual', confidence: 'manual',
        parents: parentsOf(parent('annotated-m', 3001), [parent('annotated-f', 3004)]),
      }),
      egg('batch-peer', { eggGameId: 3001 }),
      egg('pending', { eggGameId: 3002 }),
      egg('chuanwo', {
        eggGameId: 3003, nature: '平和', body: '大块头', voice: '婉转声',
        provenance: 'external', chuanwo: true, labelSource: 'manual', confidence: 'manual',
      }),
    ],
    birthLog: [
      record('r1', parentsOf(parent('monkey-m', 3002), [parent('stone-f', 3004)]), {
        firstSeenAt: Date.UTC(2026, 11, 6, 6, 30),
        takenAt: Date.UTC(2026, 11, 6, 7, 0),
      }),
      record('r2', parentsOf(parent('monkey-m2', 3002, { nature: '固执' }), [parent('stone-f2', 3004, { nature: '固执' })]), {
        firstSeenAt: Date.UTC(2026, 11, 6, 6, 40),
        takenAt: Date.UTC(2026, 11, 6, 8, 19),
        takenAtSource: 'capture',
        takenAtApprox: false,
      }),
      record('r3', parentsOf(parent('sword-m', 3001), [parent('stone-f3', 3004)])),
    ],
  };
}

function Harness({ initial, listedEggIds, hiddenEggIds, initialSelectedId, parentPool }: {
  initial: EggWorkflowState;
  listedEggIds?: ReadonlySet<string>;
  hiddenEggIds?: ReadonlySet<string>;
  initialSelectedId?: string | null;
  parentPool?: readonly EggParentInfo[];
}) {
  const [state, setState] = useState(initial);
  return (
    <EggStorePage
      state={state}
      accountId="A"
      gameAccountKey="uid:1"
      species={species}
      parentPool={parentPool}
      listedEggIds={listedEggIds}
      hiddenEggIds={hiddenEggIds}
      initialSelectedId={initialSelectedId}
      onChange={setState}
    />
  );
}

const renderPage = (initial: EggWorkflowState = stateS1(), parentPool?: readonly EggParentInfo[]) => {
  render(<Harness initial={initial} parentPool={parentPool} />);
  const onlyTradable = screen.getByTestId('egg-stock-only-tradable');
  if (onlyTradable.getAttribute('aria-checked') === 'true') fireEvent.click(onlyTradable);
};

/** 保留默认「只看可上架」状态，用于 C2 / 持久化用例。 */
const renderDefaultPage = (initial: EggWorkflowState = stateS1()) =>
  render(<Harness initial={initial} />);

beforeEach(() => {
  window.localStorage.clear();
});

const cardOf = (id: string): HTMLElement => {
  const card = screen.getAllByTestId('egg-stock-card').find((item) => item.getAttribute('data-egg-id') === id);
  if (!card) throw new Error(`找不到蛋卡 ${id}`);
  return card;
};

/** 待标注页的卡片外层（内部卡片是 StockCard）。 */
const pendingCardOf = (id: string): HTMLElement => {
  const card = screen.getAllByTestId('pending-egg').find((item) => item.getAttribute('data-egg-id') === id);
  if (!card) throw new Error(`找不到待标注蛋 ${id}`);
  return card;
};

/** 「选择亲本」候选池：3001 / 3002 / 3004 同蛋组（2），3003 是另一组（4）。 */
const parentPoolFixture: ParentPoolPet[] = [
  { id: 'm1', gameId: 3001, name: '母一', gender: '母', nature: '平和', body: '大块头', voice: '婉转声', voiceDb: 100, heightPercent: 100, weightPercent: 100 },
  { id: 'm2', gameId: 3001, name: '母二', gender: '母', nature: '固执', body: '大块头', voice: '婉转声' },
  { id: 'm3', gameId: 3002, name: '母三', gender: '母', nature: '平和', body: '大块头', voice: '婉转声' },
  { id: 'm4', gameId: 3001, name: '公四', gender: '公', nature: '平和', body: '大块头', voice: '婉转声', voiceDb: 100, heightPercent: 100, weightPercent: 100 },
  { id: 'f1', gameId: 3002, name: '父一', gender: '公', nature: '平和', body: '大块头', voice: '婉转声', voiceDb: 100, heightPercent: 100, weightPercent: 100 },
  { id: 'f2', gameId: 3003, name: '父二', gender: '公', nature: '平和', body: '大块头', voice: '婉转声' },
  { id: 'f3', gameId: 3004, name: '父三', gender: '公', nature: '平和', body: '大块头', voice: '婉转声' },
];

/* ─────────── S0 ─────────── */

test('S0：三个 tab 都在；蛋仓 / 生蛋记录 / 待标注各自显示空态', () => {
  renderPage(emptyEggWorkflow());
  expect(screen.getByTestId('egg-store-tabs')).toBeTruthy();
  expect(screen.getByTestId('egg-stock-empty')).toHaveTextContent('还没有采集到背包蛋');
  fireEvent.click(screen.getByTestId('egg-store-tab-birth'));
  expect(screen.getByTestId('birth-log-empty')).toHaveTextContent('还没有生蛋记录');
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  expect(screen.getByTestId('pending-empty')).toHaveTextContent('现在没有待标注的蛋');
});

/* ─────────── 下划线式页签（2026-12-10） ─────────── */

test('蛋仓分区下划线：切页签后选中态与下划线跟随（jsdom 不量像素）', () => {
  renderPage();
  const underlines = (): HTMLElement[] => screen.getAllByTestId('egg-store-tabs-underline');
  expect(screen.getByTestId('egg-store-tabs-underline')).toBeTruthy();
  expect(underlines()).toHaveLength(1);
  expect(screen.getByTestId('egg-store-tab-stock-all')).toHaveAttribute('aria-pressed', 'true');

  fireEvent.click(screen.getByTestId('egg-store-tab-birth'));
  expect(screen.getByTestId('egg-store-tab-birth')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByTestId('egg-store-tab-stock-all')).toHaveAttribute('aria-pressed', 'false');
  expect(underlines()).toHaveLength(1);

  fireEvent.click(screen.getByTestId('egg-store-tab-stock-all'));
  expect(screen.getByTestId('egg-store-tab-stock-all')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByTestId('egg-store-tab-birth')).toHaveAttribute('aria-pressed', 'false');
  expect(underlines()).toHaveLength(1);
});

/* ─────────── 蛋仓三个筛选（2026-12-12 用户标注） ─────────── */

test('蛋仓的三个条件分开：全部 / 自产 / 特殊', () => {
  renderPage();
  const all = screen.getByTestId('egg-store-tab-stock-all');
  expect(all).toHaveTextContent('全部');
  expect(all).not.toHaveTextContent('蛋仓');
  expect(all).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByTestId('egg-store-tab-stock-self-bred')).toHaveTextContent(/自产\s*\d+/);
  expect(screen.getByTestId('egg-store-tab-stock-special')).toHaveTextContent(/特殊\s*\d+/);
  expect(screen.getByTestId('egg-store-tab-birth')).toHaveTextContent('生蛋记录');
  expect(screen.getByTestId('egg-store-tab-pending')).toHaveTextContent('待标注');
});

test('点「自产」只显示自产蛋，再点「全部」恢复', () => {
  const state = {
    ...emptyEggWorkflow(),
    eggs: [
      egg('self-bred-only', { provenance: 'self-bred' }),
      egg('external-only', { provenance: 'external' }),
      egg('special-only', { kind: 'special', specialCategory: 'boss', provenance: 'external' }),
    ],
  };
  renderPage(state);
  const allIds = screen.getAllByTestId('egg-stock-card').map((card) => card.getAttribute('data-egg-id'));
  expect(allIds).toHaveLength(3);

  fireEvent.click(screen.getByTestId('egg-store-tab-stock-self-bred'));
  expect(screen.getByTestId('egg-store-tab-stock-self-bred')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByTestId('egg-store-tab-stock-all')).toHaveAttribute('aria-pressed', 'false');
  const selfCards = screen.getAllByTestId('egg-stock-card');
  expect(selfCards.map((card) => card.getAttribute('data-egg-id'))).toEqual(['self-bred-only']);
  expect(within(selfCards[0]).getByTestId('egg-card-self-bred')).toBeInTheDocument();

  fireEvent.click(screen.getByTestId('egg-store-tab-stock-special'));
  const specialCards = screen.getAllByTestId('egg-stock-card');
  expect(specialCards.map((card) => card.getAttribute('data-egg-id'))).toEqual(['special-only']);
  expect(within(specialCards[0]).getByTestId('egg-card-status')).toHaveTextContent('特殊');

  fireEvent.click(screen.getByTestId('egg-store-tab-stock-all'));
  expect(screen.getAllByTestId('egg-stock-card').map((card) => card.getAttribute('data-egg-id')).sort())
    .toEqual(allIds.sort());
});

/* ─────────── 选择亲本：筛选与两栏独立滚动（2026-12-12） ─────────── */

test('选择亲本：按性格筛选只留对应母本，清除后恢复', () => {
  renderPage(stateS1(), parentPoolFixture);
  fireEvent.click(cardOf('annotated'));
  fireEvent.click(screen.getByTestId('egg-detail-pick-parents'));
  const ids = () => screen.getAllByTestId('picker-mother-option').map((item) => item.getAttribute('data-parent-id'));
  expect(ids()).toEqual(['m1', 'm2']);

  fireEvent.click(within(screen.getByTestId('picker-nature-filter')).getByRole('button', { name: '固执' }));
  expect(ids()).toEqual(['m2']);

  fireEvent.click(screen.getByTestId('picker-filter-reset'));
  expect(ids()).toEqual(['m1', 'm2']);
});

test('选择亲本：上方配对卡，下方单列候选；清除母本后回到母本候选', () => {
  renderPage(stateS1(), parentPoolFixture);
  fireEvent.click(cardOf('annotated'));
  fireEvent.click(screen.getByTestId('egg-detail-pick-parents'));
  expect(screen.queryByTestId('parent-search')).toBeNull();
  expect(screen.queryByTestId('parent-perfect-only')).toBeNull();
  expect(screen.getByTestId('picker-selected-mother-empty')).toHaveTextContent('先选母本');
  expect(screen.getByTestId('picker-selected-father-empty')).toHaveTextContent('选好母本后自动匹配');
  const motherList = screen.getByTestId('picker-mother-list');
  expect(motherList.className).toContain('overflow-y-auto');
  expect(motherList.firstElementChild?.className).toContain('grid-cols-3');
  expect(screen.getByTestId('picker-selected-pair').className).toContain('grid-cols-2');
  expect(screen.queryByTestId('picker-father-list')).toBeNull();

  fireEvent.click(screen.getAllByTestId('picker-mother-option')[0]);
  expect(screen.getByTestId('picker-selected-mother')).toBeTruthy();
  expect(screen.queryByTestId('picker-mother-list')).toBeNull();
  expect(screen.getByTestId('picker-father-list').firstElementChild?.className).toContain('grid-cols-3');
  expect(screen.getByTestId('picker-father-list')).toBeTruthy();
  fireEvent.click(screen.getByTestId('picker-clear-mother'));
  expect(screen.getByTestId('picker-selected-mother-empty')).toBeTruthy();
  expect(screen.getByTestId('picker-mother-list')).toBeTruthy();
});

test('选择亲本：奖牌筛选是图标、分体型/声音两行，不再有绿窝筛选', () => {
  renderPage(stateS1(), parentPoolFixture);
  fireEvent.click(cardOf('annotated'));
  fireEvent.click(screen.getByTestId('egg-detail-pick-parents'));
  expect(screen.getByTestId('picker-filter-body-row')).toBeTruthy();
  expect(screen.getByTestId('picker-filter-voice-row')).toBeTruthy();
  // 用户 2026-12-13 口径：婉转声、粗嗓门、+100、-100，顺序不能变
  expect(Array.from(screen.getByTestId('picker-filter-voice-row').querySelectorAll('button')).map((button) => button.getAttribute('aria-label')))
    .toEqual(['婉转声', '粗嗓门', '+100', '-100']);
  // 奖牌用按钮（图标）而不是下拉
  expect(screen.queryByTestId('picker-filter-medal')).toBeNull();
  expect(screen.getByTestId('picker-filter-body-大块头')).toBeTruthy();
  expect(screen.getByTestId('picker-filter-voice-+100')).toBeTruthy();
  expect(screen.queryByTestId('picker-filter-green-nest')).toBeNull();
});

test('选择亲本：「更多性格」展开后追加在八大性格下方', () => {
  renderPage(stateS1(), parentPoolFixture);
  fireEvent.click(cardOf('annotated'));
  fireEvent.click(screen.getByTestId('egg-detail-pick-parents'));
  const core = screen.getByTestId('picker-nature-core');
  const more = screen.getByTestId('picker-nature-more');
  // 面板未展开时不存在
  expect(screen.queryByTestId('picker-nature-more-panel')).toBeNull();
  fireEvent.click(more);
  const panel = screen.getByTestId('picker-nature-more-panel');
  // 面板排在性格 chip 组下方（文档顺序在 core 之后），不是浮层
  expect(core.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('蛋详情：亲本区块标题为「亲本信息」，父母用家园同款精灵卡', () => {
  renderPage(stateS1(), parentPoolFixture);
  fireEvent.click(cardOf('annotated'));
  const block = screen.getByTestId('egg-detail-parents');
  expect(block).toHaveTextContent('亲本信息');
  expect(block).not.toHaveTextContent('实际父母');
  expect(within(block).getAllByTestId('breed-pet-card').length).toBeGreaterThan(0);
});

/* ─────────── A 组 + I 组 ─────────── */

test('S1 蛋仓：每颗蛋显示蛋图/名字/身高/体重/体型与声音奖牌/来源/状态', () => {
  renderPage();
  expect(screen.getAllByTestId('egg-stock-card')).toHaveLength(4);

  const annotated = cardOf('annotated');
  expect(within(annotated).getByTestId('egg-card-self-bred')).toHaveTextContent('自产');
  expect(annotated).toHaveTextContent('圣剑侍从');
  expect(within(annotated).getByTestId('egg-card-measure')).toHaveTextContent('0.310 m');
  expect(within(annotated).getByTestId('egg-card-measure')).toHaveTextContent('18.800 kg');
  expect(within(annotated).getByTestId('egg-body-medal')).toHaveAttribute('alt', '大块头');
  expect(within(annotated).getByTestId('egg-voice-medal')).toHaveAttribute('alt', '婉转声');
  expect(within(annotated).queryByTestId('egg-card-source')).toBeNull();
  expect(within(annotated).getByTestId('egg-card-status')).toHaveTextContent('未上架');

  const unlabeled = cardOf('batch-peer');
  expect(within(unlabeled).getByTestId('egg-voice-unlabeled')).toHaveTextContent('—');
  expect(within(cardOf('chuanwo')).getByTestId('egg-card-chuanwo')).toHaveTextContent('串窝');
});

test('S1 蛋仓：顶部工具行只保留批量挂出，待标注入口已移除（2026-12-08 标注）', () => {
  renderPage();
  expect(screen.getByTestId('egg-batch-list')).toHaveTextContent('批量挂出');
  expect(screen.queryByTestId('egg-pending-link')).toBeNull();
});

test('C2：默认只看可上架；关闭后恢复串窝 / 未标注，切页保持', () => {
  const first = renderDefaultPage();
  const toggle = screen.getByTestId('egg-stock-only-tradable');
  expect(toggle).toHaveAttribute('aria-checked', 'true');
  expect(screen.getAllByTestId('egg-stock-card')).toHaveLength(1);
  expect(screen.queryByTestId('egg-stock-card')?.getAttribute('data-egg-id')).toBe('annotated');

  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-checked', 'false');
  expect(screen.getAllByTestId('egg-stock-card')).toHaveLength(4);
  expect(screen.getAllByTestId('egg-stock-card').some((card) => card.getAttribute('data-egg-id') === 'chuanwo')).toBe(true);
  expect(within(cardOf('batch-peer')).getByTestId('egg-card-status')).toHaveAttribute('data-tradable', 'pending');
  expect(within(cardOf('batch-peer')).getByTestId('egg-card-status')).toHaveTextContent('待标注');
  expect(within(cardOf('chuanwo')).getByTestId('egg-card-chuanwo')).toHaveTextContent('串窝');

  first.unmount();
  renderDefaultPage();
  expect(screen.getByTestId('egg-stock-only-tradable')).toHaveAttribute('aria-checked', 'false');
  expect(screen.getAllByTestId('egg-stock-card')).toHaveLength(4);
});

test('C1：折叠 / 展开状态按账号持久化，切页回来保持', () => {
  const first = renderDefaultPage();
  const toggle = screen.getByTestId('egg-stock-tools-toggle');
  expect(toggle).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByTestId('egg-stock-grid')).toHaveAttribute('data-collapsed', 'true');

  first.unmount();
  renderDefaultPage();
  expect(screen.getByTestId('egg-stock-tools-toggle')).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByTestId('egg-stock-grid')).toHaveAttribute('data-collapsed', 'true');
});

test('AC-A4 页面：采集快照无效时提示数据可能过期', () => {
  render(
    <EggStorePage
      state={stateS1()}
      accountId="A"
      gameAccountKey="uid:1"
      species={species}
      onChange={() => {}}
      stale
    />,
  );
  expect(screen.getByTestId('egg-store-stale')).toBeTruthy();
});

test('反向：蛋仓 / 生蛋记录 / 待标注页不得出现已换出、换蛋中、待认领、家园蛋', () => {
  renderPage();
  expect(screen.queryByText(/已换出|换蛋中|待认领|家园蛋/)).toBeNull();
  fireEvent.click(screen.getByTestId('egg-store-tab-birth'));
  expect(screen.queryByText(/已换出|换蛋中|待认领|家园蛋/)).toBeNull();
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  expect(screen.queryByText(/已换出|换蛋中|待认领|家园蛋/)).toBeNull();
});

test('AC-A6/A7：蛋详情只有标注，没有上架/下架按钮；外观不出现送人状态', () => {
  renderPage();
  fireEvent.click(cardOf('annotated'));
  const detail = screen.getByTestId('egg-detail');
  expect(within(detail).queryByRole('button', { name: /挂出|下架|上架|送人/ })).toBeNull();
  expect(screen.getByTestId('egg-detail-label')).toHaveTextContent('标注此蛋');
  expect(within(detail).queryByText(/送人|待送出/)).toBeNull();
});

test('2026-12-10：蛋详情左侧小卡复用 StockCard——列表卡 egg-stock-card 与详情卡 egg-detail-mini-card 同时各一张', () => {
  renderPage({
    ...emptyEggWorkflow(),
    eggs: [egg('mini', {
      nature: '平和', body: '大块头', voice: '婉转声', labelSource: 'manual',
      parents: parentsOf(parent('mini-m', 3001), [parent('mini-f', 3004)]),
    })],
  });
  expect(screen.getAllByTestId('egg-stock-card')).toHaveLength(1);
  expect(screen.queryByTestId('egg-detail-mini-card')).toBeNull();

  fireEvent.click(cardOf('mini'));

  // 详情卡单独用 egg-detail-mini-card：列表卡计数不受影响，也不再出现两个同 testid 的元素
  expect(screen.getAllByTestId('egg-stock-card')).toHaveLength(1);
  expect(screen.getAllByTestId('egg-detail-mini-card')).toHaveLength(1);

  const mini = screen.getByTestId('egg-detail-mini-card');
  // 只读：不是 <button>，不带 role / tabIndex，避免弹窗里多出一个可点开列表卡的按钮
  expect(mini.tagName).toBe('DIV');
  expect(mini.getAttribute('role')).toBeNull();
  expect(mini.getAttribute('tabindex')).toBeNull();
  // 与外侧蛋仓卡同一套展示：状态 / 性格 / 体型奖牌 / 尺寸重量
  expect(within(mini).getByTestId('egg-card-status')).toHaveTextContent('未上架');
  expect(within(mini).getByTestId('egg-card-nature')).toHaveTextContent('平和');
  expect(within(mini).getByTestId('egg-body-medal')).toHaveAttribute('alt', '大块头');
  expect(within(mini).getByTestId('egg-card-measure')).toHaveTextContent('0.310 m');
});

/* ─────────── 详情小卡按蛋重推算体型（2026-12-10 用户口径） ─────────── */

/**
 * 未标注体型的普通蛋：物种 3002 的蛋重区间是 1000~1400 g（miniMax 1010 / hugeMin 1350），
 * 用来区分「蛋重推算得出来」与「推算不出来」。
 */
const unlabeledBodyEgg = (id: string, weightGrams: number): WorkflowEgg => egg(id, {
  kind: 'ordinary', eggGameId: 3002, body: '', weightGrams,
});

test('2026-12-10：详情小卡用蛋重推算体型——未标注 + 蛋重到 hugeMin 以上 → 「大块头」奖牌', () => {
  renderPage({ ...emptyEggWorkflow(), eggs: [unlabeledBodyEgg('derived-huge', 1380)] });
  fireEvent.click(cardOf('derived-huge'));
  const mini = screen.getByTestId('egg-detail-mini-card');
  expect(within(mini).getByTestId('egg-body-medal')).toHaveAttribute('alt', '大块头');
});

test('反向：蛋重落在区间中部（不到 hugeMin 也不到 miniMax）→ 详情小卡不画体型奖牌，也不写假值', () => {
  renderPage({ ...emptyEggWorkflow(), eggs: [unlabeledBodyEgg('derived-mid', 1200)] });
  fireEvent.click(cardOf('derived-mid'));
  const mini = screen.getByTestId('egg-detail-mini-card');
  expect(within(mini).queryByTestId('egg-body-medal')).toBeNull();
  expect(within(mini).getByTestId('egg-body-unlabeled')).toHaveTextContent('—');
});

test('列表卡回归：未标注体型的蛋在蛋仓列表里仍然显示「—」，deriveBody 不影响列表', () => {
  renderPage({ ...emptyEggWorkflow(), eggs: [unlabeledBodyEgg('list-unlabeled', 1380)] });
  const listCard = cardOf('list-unlabeled');
  expect(within(listCard).getByTestId('egg-body-unlabeled')).toHaveTextContent('—');
  expect(within(listCard).queryByTestId('egg-body-medal')).toBeNull();
});

test('特殊蛋（kind=special）：蛋详情不显示「声音未标注」提示与所有标注按钮', () => {
  renderPage({
    ...emptyEggWorkflow(),
    eggs: [egg('special-boss', { kind: 'special', specialCategory: 'boss' })],
  });
  fireEvent.click(cardOf('special-boss'));
  expect(screen.getByTestId('egg-detail')).toBeTruthy();
  expect(screen.queryByTestId('egg-detail-voice-reason')).toBeNull();
  expect(screen.queryByTestId('egg-detail-label')).toBeNull();
  expect(screen.queryByTestId('egg-detail-batch-label')).toBeNull();
  expect(screen.queryByTestId('egg-detail-pick-parents')).toBeNull();
});

test('异色蛋（kind=shiny）：蛋详情同样不显示「声音未标注」提示与所有标注按钮', () => {
  renderPage({
    ...emptyEggWorkflow(),
    eggs: [egg('shiny-one', { kind: 'shiny', specialCategory: 'shiny' })],
  });
  fireEvent.click(cardOf('shiny-one'));
  expect(screen.getByTestId('egg-detail')).toBeTruthy();
  expect(screen.queryByTestId('egg-detail-voice-reason')).toBeNull();
  expect(screen.queryByTestId('egg-detail-label')).toBeNull();
  expect(screen.queryByTestId('egg-detail-batch-label')).toBeNull();
  expect(screen.queryByTestId('egg-detail-pick-parents')).toBeNull();
});

test('反向：普通蛋声音未标注时，「声音未标注」提示与标注按钮仍然都在', () => {
  renderPage({
    ...emptyEggWorkflow(),
    eggs: [egg('ordinary-mismatch', {
      kind: 'ordinary',
      voice: 'unknown',
      parents: parentsOf(parent('om', 3001, { voice: '婉转声' }), [parent('of', 3004, { voice: '粗嗓门' })]),
    })],
  });
  fireEvent.click(cardOf('ordinary-mismatch'));
  expect(screen.getByTestId('egg-detail-voice-reason')).toHaveTextContent('声音未标注：父母声音档位不一致');
  expect(screen.getByTestId('egg-detail-label')).toHaveTextContent('标注此蛋');
  expect(screen.getByTestId('egg-detail-batch-label')).toHaveTextContent('批量标注同类蛋');
});

/* ─────────── 蛋重百分比（2026-12-10，按物种 eggSize 克） ─────────── */

test('蛋详情：物种有蛋重区间且有采集值时，只有「重量」下方显示一行百分比', () => {
  renderPage({
    ...emptyEggWorkflow(),
    // 3002 蛋重区间 1000~1400 g；1200 g 落在 50%（按克算，不是 kg）。
    eggs: [egg('sized', { eggGameId: 3002, heightCm: 100, weightGrams: 1200 })],
  });
  fireEvent.click(cardOf('sized'));
  expect(screen.getByTestId('egg-detail')).toBeInTheDocument();
  const weightPercent = screen.getByTestId('egg-fact-weight-percent');
  expect(weightPercent).toHaveTextContent(/^\d+%$/);
  expect(weightPercent).toHaveTextContent('50%');
  // 「尺寸」没有蛋高区间：不显示百分比，也不编数字。
  expect(screen.queryByTestId('egg-fact-height-percent')).toBeNull();
});

test('反向：物种查不到时，重量 / 尺寸百分比行都不显示（不写假数据）', () => {
  renderPage({
    ...emptyEggWorkflow(),
    eggs: [egg('no-species', { eggGameId: 3999, heightCm: 100, weightGrams: 25_000 })],
  });
  fireEvent.click(cardOf('no-species'));
  expect(screen.getByTestId('egg-detail')).toBeInTheDocument();
  expect(screen.queryByTestId('egg-fact-height-percent')).toBeNull();
  expect(screen.queryByTestId('egg-fact-weight-percent')).toBeNull();
});

/* ─────────── B 组 ─────────── */

test('S1 生蛋记录：两段取蛋时间（巡查发现标约 / 采集）、父母、窝型都在；没有标注/上架按钮', () => {
  renderPage();
  fireEvent.click(screen.getByTestId('egg-store-tab-birth'));
  const rows = screen.getAllByTestId('birth-record');
  expect(rows).toHaveLength(3);
  const page = screen.getByTestId('birth-log-page');
  expect(within(page).queryByRole('button', { name: /标注|挂出|上架/ })).toBeNull();

  const patrol = rows.find((row) => row.textContent?.includes('（巡查发现）'));
  expect(patrol).toBeTruthy();
  expect(within(patrol!).getByTestId('birth-taken-at')).toHaveTextContent('取蛋 约 ');
  expect(within(patrol!).getByTestId('birth-first-seen')).toHaveTextContent('发现 ');
  expect(within(patrol!).getByTestId('birth-parents')).toHaveTextContent('父母：monkey-m × stone-f');
  expect(within(patrol!).getByTestId('birth-nest')).toHaveTextContent(/绿窝|普窝|窝型未知/);

  const captured = rows.find((row) => row.textContent?.includes('（采集）'));
  expect(captured).toBeTruthy();
});

test('AC-B8：生蛋记录可删单条；删除只影响记录，不影响蛋仓', () => {
  renderPage();
  fireEvent.click(screen.getByTestId('egg-store-tab-birth'));
  const rows = screen.getAllByTestId('birth-record');
  fireEvent.click(within(rows[0]).getByTestId('birth-delete'));
  fireEvent.click(within(rows[0]).getByTestId('birth-delete-confirm'));
  expect(screen.getAllByTestId('birth-record')).toHaveLength(2);
  fireEvent.click(screen.getByTestId('egg-store-tab-stock-all'));
  expect(screen.getAllByTestId('egg-stock-card')).toHaveLength(4);
});

/* ─────────── D / E 组 ─────────── */

test('A：待标注页 4 列网格、卡片直接复用 egg-stock-card，点卡打开蛋详情；不再有标题行与底部栏（2026-12-10）', () => {
  renderPage();
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  expect(screen.getByTestId('egg-store-tab-pending')).toHaveTextContent(/待标注/);
  // 左列候选父母已删除
  expect(screen.queryByTestId('pending-candidate-column')).toBeNull();
  expect(screen.queryByTestId('pending-pair')).toBeNull();

  expect(screen.getByTestId('pending-egg-grid').className).toContain('grid-cols-4');
  // 2026-12-10：标题行与底部批量栏整体删掉，网格直接顶上去
  expect(screen.queryByText('待标注蛋')).toBeNull();
  expect(screen.queryByTestId('pending-footer')).toBeNull();
  const card = within(pendingCardOf('pending')).getByTestId('egg-stock-card');
  expect(within(card).getByTestId('egg-card-measure')).toHaveTextContent('0.310 m');

  fireEvent.click(card);
  expect(screen.getByTestId('egg-detail')).toBeInTheDocument();
});

test('A2：串窝区同构——4 列 + egg-stock-card', () => {
  renderPage();
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  const chuanwo = screen.getByTestId('pending-chuanwo');
  expect(chuanwo.className).toContain('flex-col');
  expect(chuanwo.querySelector('.grid-cols-4')).not.toBeNull();
  expect(within(chuanwo).getAllByTestId('pending-chuanwo-egg')).toHaveLength(1);
  expect(within(chuanwo).getByTestId('egg-stock-card')).toBeTruthy();
});

test('蛋仓只留未挂出、未下单、未完成的蛋；其余不显示', () => {
  const state = { ...emptyEggWorkflow(), eggs: [
    egg('A', { eggGameId: 3005, listed: true, nature: '平和', body: '大块头', voice: '婉转声', labelSource: 'manual', parents: parentsOf(parent('am', 3005), [parent('af', 3005)]) }),
    egg('B', { eggGameId: 3005, nature: '平和', body: '大块头', voice: '婉转声', labelSource: 'manual', parents: parentsOf(parent('bm', 3005), [parent('bf', 3005)]) }),
    egg('C', { eggGameId: 3005, nature: '平和', body: '大块头', voice: '婉转声', labelSource: 'manual', parents: parentsOf(parent('cm', 3005), [parent('cf', 3005)]) }),
    egg('D', { eggGameId: 3005, nature: '平和', body: '大块头', voice: '婉转声', labelSource: 'manual', parents: parentsOf(parent('dm', 3005), [parent('df', 3005)]) }),
  ] };
  const hidden = new Set(['A', 'B', 'C']);
  render(<Harness initial={state} hiddenEggIds={hidden} />);
  fireEvent.click(screen.getByTestId('egg-stock-only-tradable'));
  expect(screen.getByTestId('egg-store-tab-stock-all')).toHaveTextContent('全部1');
  expect(screen.getAllByTestId('egg-stock-card')).toHaveLength(1);
  expect(cardOf('D')).toBeTruthy();
  for (const id of ['A', 'B', 'C']) {
    expect(document.querySelector(`[data-testid="egg-stock-card"][data-egg-id="${id}"]`)).toBeNull();
  }
  expect(within(cardOf('D')).getByTestId('egg-card-status')).toHaveTextContent('未上架');
});

test('服务端没有 listing 时，本地 listed 不能冒充已上架', () => {
  const state = { ...emptyEggWorkflow(), eggs: [egg('local-listed', {
    body: '大块头', voice: 'unknown', labelSource: 'system', listed: true,
    parents: parentsOf(parent('ll2-m', 3001), [parent('ll2-f', 3004)]),
  })] };
  render(<Harness initial={state} listedEggIds={new Set()} />);
  fireEvent.click(screen.getByTestId('egg-stock-only-tradable'));
  expect(document.querySelector('[data-testid="egg-card-tradable"]')).toBeNull();
  expect(within(cardOf('local-listed')).getByTestId('egg-card-status')).toHaveTextContent('待标注');
});

test('已上架的蛋在详情里标注只读', () => {
  const state = {
    ...emptyEggWorkflow(),
    eggs: [egg('listed-label', {
      nature: '平和', body: '大块头', voice: '婉转声', labelSource: 'system', listed: true,
      parents: parentsOf(parent('ll-m', 3001), [parent('ll-f', 3004)]),
    })],
  };
  render(<Harness initial={state} initialSelectedId="listed-label" />);
  expect(screen.queryByTestId('egg-detail-label')).toBeNull();
  expect(screen.getByText('已上架，标注只读')).toBeInTheDocument();
});

test('已上架的蛋不进待标注，卡面显示已上架', () => {
  const state = {
    ...emptyEggWorkflow(),
    eggs: [egg('listed-pending', {
      body: '大块头', voice: 'unknown', labelSource: 'system', listed: true,
      parents: parentsOf(parent('lp-m', 3001), [parent('lp-f', 3004)]),
    })],
  };
  renderPage(state);
  expect(screen.getByTestId('egg-store-tab-pending')).toHaveTextContent('待标注0');
  expect(document.querySelector('[data-testid="egg-stock-card"][data-egg-id="listed-pending"]')).toBeNull();
});

test('系统标注缺声音：进待标注，详情写明父母无声音数据', () => {
  const state = {
    ...emptyEggWorkflow(),
    eggs: [egg('system-voice', {
      nature: '平和', body: '大块头', voice: 'unknown', labelSource: 'system',
      parents: parentsOf(
        parent('voice-m', 3001, { voice: 'unknown', voiceDb: undefined }),
        [parent('voice-f', 3004, { voice: 'unknown', voiceDb: undefined })],
      ),
    })],
  };
  renderPage(state);
  const tab = screen.getByTestId('egg-store-tab-pending');
  expect(tab).toHaveTextContent('待标注1');
  fireEvent.click(tab);
  expect(screen.getAllByTestId('pending-egg')).toHaveLength(1);
  fireEvent.click(within(screen.getByTestId('pending-egg')).getByTestId('egg-stock-card'));
  expect(screen.getByTestId('egg-detail-voice-reason')).toHaveTextContent('父母无声音数据');
});

test('待标注列表里的蛋可以直接打开标注编辑器', () => {
  renderPage();
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  fireEvent.click(within(screen.getAllByTestId('pending-egg')[0]).getByTestId('egg-stock-card'));
  expect(screen.getByTestId('egg-detail')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('egg-detail-label'));
  expect(screen.getByTestId('egg-label-editor')).toBeInTheDocument();
});

test('D1：绿窝蛋选项保持单选行为，并显示图标 + 文字', () => {
  renderPage();
  expect(within(cardOf('annotated')).getByTestId('egg-card-green-nest')).toBeInTheDocument();
  const green = within(cardOf('annotated')).getByTestId('egg-card-green-nest');
  expect(green.className).toContain('absolute');
  expect(green.parentElement?.className).toContain('relative');
  const status = within(cardOf('annotated')).getByTestId('egg-card-status');
  expect(status.compareDocumentPosition(green) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(cardOf('annotated'));
  fireEvent.click(screen.getByTestId('egg-detail-label'));
  const editor = screen.getByTestId('egg-label-editor');
  const label = within(editor).getByText('绿窝蛋').closest('label');
  expect(label).not.toBeNull();
  expect(within(label as HTMLElement).getByTestId('egg-label-green-nest-icon')).toBeInTheDocument();
  const checkbox = within(label as HTMLElement).getByRole('checkbox');
  expect(checkbox).toBeChecked();
  fireEvent.click(checkbox);
  expect(checkbox).not.toBeChecked();
  fireEvent.click(checkbox);
  fireEvent.click(screen.getByTestId('egg-detail-label'));
  // 2026-12-12 用户标注：蛋卡外侧的来源标签（自产 / 绿窝）已移除；保存后只更新标注来源
  expect(screen.getByTestId('egg-detail-label-source')).toHaveTextContent('手动标注');
});

test('E：父母卡两列同宽，分层显示性别性格 / 物种 / 蛋组', () => {
  const initial = stateS1();
  const annotated = initial.eggs.find((item) => item.id === 'annotated')!;
  annotated.parents = {
    mother: parent('mother-1', 3001, { name: '母本' }),
    fathers: [parent('father-1', 3004, { name: '父本' })],
  };
  renderPage(initial);
  fireEvent.click(cardOf('annotated'));
  const parentCards = screen.getAllByTestId('egg-detail-parent');
  expect(parentCards).toHaveLength(2);
  expect(parentCards[0]).toHaveTextContent('♀');
  expect(parentCards[0]).toHaveTextContent('平和');
  expect(parentCards[0]).toHaveTextContent('母本');
  expect(parentCards[0]).not.toHaveTextContent('蛋组未知');
  expect(parentCards[1]).toHaveTextContent('♂');
  expect(parentCards[1]).toHaveTextContent('父本');
  expect(screen.getByTestId('egg-detail-parents').querySelector('.grid-cols-2')).not.toBeNull();
});

test('AC-E8：串窝蛋可从待标注区打开详情手动标注，串窝标保留', () => {  renderPage();
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  fireEvent.click(within(screen.getByTestId('pending-chuanwo-egg')).getByTestId('egg-stock-card'));
  expect(screen.getByTestId('egg-detail-chuanwo')).toHaveTextContent('串窝');
  expect(screen.getByTestId('egg-detail-label')).toHaveTextContent('标注此蛋');
  fireEvent.click(screen.getByTestId('egg-detail-label'));
  fireEvent.click(screen.getByTestId('egg-detail-label'));
  expect(screen.getByTestId('egg-detail-chuanwo')).toHaveTextContent('串窝');
  expect(screen.getByTestId('egg-detail-label-source')).toHaveTextContent('手动标注');
});

/* ─────────── H 组 ─────────── */

test('AC-H4：批量标注确认弹窗写明改 N 颗、跳过 M 颗（已标注 K / 待标注 J）', () => {
  renderPage();
  fireEvent.click(cardOf('annotated'));
  fireEvent.click(screen.getByTestId('egg-detail-batch-label'));
  expect(screen.getByTestId('egg-batch-label-text')).toHaveTextContent('将改 1 颗，跳过 1 颗（已标注 1 / 待标注 0）');
  fireEvent.click(screen.getByTestId('egg-batch-label-confirm'));
  expect(screen.getByTestId('egg-store-notice')).toHaveTextContent('已更新 1 颗，跳过 1 颗（已标注 1 / 待标注 0）');
  fireEvent.click(cardOf('batch-peer'));
  // 2026-12-10：性格由详情左侧的只读 StockCard 渲染（旧 egg-detail-nature 已随手写小卡移除）
  expect(within(screen.getByTestId('egg-detail-mini-card')).getByTestId('egg-card-nature')).toHaveTextContent('平和');
});

/* ─────────── 详情弹窗 / 选择亲本（2026-12-10） ─────────── */

test('B：详情有且仅有三个按钮：选择亲本 / 标注此蛋 / 批量标注同类蛋（按此顺序）', () => {
  renderPage();
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  fireEvent.click(within(pendingCardOf('pending')).getByTestId('egg-stock-card'));

  const ids = ['egg-detail-pick-parents', 'egg-detail-label', 'egg-detail-batch-label'];
  expect(ids.map((id) => screen.getByTestId(id).textContent))
    .toEqual(['选择亲本', '标注此蛋', '批量标注同类蛋']);
  const order = ids.map((id) => screen.getByTestId(id));
  for (let index = 1; index < order.length; index += 1) {
    expect(order[index - 1].compareDocumentPosition(order[index]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  // 批量那套已整体去掉：没有「加入 / 移出本次标注」
  expect(screen.queryByTestId('egg-detail-select')).toBeNull();
  expect(screen.queryByText(/加入本次标注|移出本次标注/)).toBeNull();
});

test('D：parentPool 不传时「选择亲本」禁用，并提示还没有采集到的精灵', () => {
  renderPage();
  fireEvent.click(cardOf('annotated'));
  expect(screen.getByTestId('egg-detail-pick-parents')).toBeDisabled();
  expect(screen.getByTestId('egg-detail-no-parents-pool')).toHaveTextContent('还没有采集到的精灵');
});

test('E-亲本：母本只列同物种母的；种公只列共蛋组公的；无公本显示空态', () => {
  renderPage(stateS1(), parentPoolFixture);
  fireEvent.click(cardOf('annotated'));
  fireEvent.click(screen.getByTestId('egg-detail-pick-parents'));
  expect(screen.getByTestId('egg-parent-picker')).toBeInTheDocument();

  // 母本：只有 gameId = 3001 的两只母的
  expect(screen.getAllByTestId('picker-mother-option').map((item) => item.getAttribute('data-parent-id')))
    .toEqual(['m1', 'm2']);
  expect(screen.getAllByTestId('picker-mother-option').map((item) => item.getAttribute('data-parent-id')))
    .not.toContain('m4');
  // 还没选母亲：父亲列表为空
  expect(screen.queryAllByTestId('picker-father-option')).toHaveLength(0);
  expect(screen.getByTestId('picker-confirm')).toBeDisabled();

  fireEvent.click(screen.getAllByTestId('picker-mother-option')[0]);
  const fathers = screen.getAllByTestId('picker-father-option').map((item) => item.getAttribute('data-parent-id'));
  expect(fathers).toContain('f1');
  expect(fathers).toContain('f3');
  expect(fathers).not.toContain('f2');
  // 母的 m2 即使同组也不能出现在种公列
  expect(fathers).not.toContain('m2');

  fireEvent.click(screen.getAllByTestId('picker-father-option').find((item) => item.getAttribute('data-parent-id') === 'f1')!);
  expect(screen.getByTestId('picker-confirm')).not.toBeDisabled();
  const fatherCard = screen.getAllByTestId('picker-father-option').find((item) => item.getAttribute('data-parent-id') === 'f1')!;
  const stats = within(fatherCard).getByTestId('pair-card-stats');
  expect(within(fatherCard).getByTestId('pair-card-header')).toHaveAttribute('data-stats-wide', 'true');
  expect(within(fatherCard).getByTestId('pair-card-header')).toHaveClass('grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]');
  expect(fatherCard).toHaveTextContent('巨灵组');
  expect(fatherCard).toHaveTextContent('♂');
  expect(fatherCard).toHaveTextContent('平和');
  expect(stats).toHaveTextContent('100dB');
  expect(stats).toHaveTextContent('高100%');
  expect(stats).toHaveTextContent('重100%');
  const slots = within(fatherCard).getByTestId('picker-pet-slots');
  expect(slots.children).toHaveLength(3);
  for (const selected of [screen.getByTestId('picker-selected-mother'), screen.getByTestId('picker-selected-father')]) {
    expect(within(selected).getByTestId('pair-card-header')).toHaveAttribute('data-stats-wide', 'true');
    const selectedStats = within(selected).getByTestId('pair-card-stats');
    expect(selectedStats).toHaveTextContent('100dB');
    expect(selectedStats).toHaveTextContent('高100%');
    expect(selectedStats).toHaveTextContent('重100%');
  }
  expect(stats.querySelectorAll('span.whitespace-nowrap')).toHaveLength(3);
  expect(stats.className).toContain('grid-cols-1');
});

test('E-亲本空态：只有母本、没有公本时，种公列提示去收集确认公母', () => {
  renderPage(stateS1(), parentPoolFixture.filter((item) => item.gender === '母'));
  fireEvent.click(cardOf('annotated'));
  fireEvent.click(screen.getByTestId('egg-detail-pick-parents'));
  fireEvent.click(screen.getAllByTestId('picker-mother-option')[0]);
  expect(screen.getByTestId('picker-father-empty')).toHaveTextContent(
    '选好母本后自动匹配',
  );
});

test('P：传 parentPool 时，保存即落库并回到蛋详情页——蛋离开待标注、notice 已标注 1 颗', () => {
  renderPage(stateS1(), parentPoolFixture);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  fireEvent.click(within(pendingCardOf('pending')).getByTestId('egg-stock-card'));

  fireEvent.click(screen.getByTestId('egg-detail-pick-parents'));
  // 2026-12-12：按钮文案改成「保存」
  expect(screen.getByTestId('picker-confirm')).toHaveTextContent('保存');
  // 母亲只列同物种：蛋是 3002，只有「母三」可选
  fireEvent.click(screen.getAllByTestId('picker-mother-option').find((item) => item.getAttribute('data-parent-id') === 'm3')!);
  fireEvent.click(screen.getAllByTestId('picker-father-option').find((item) => item.getAttribute('data-parent-id') === 'f1')!);
  fireEvent.click(screen.getByTestId('picker-confirm'));

  // 保存后：亲本弹窗关闭，回到蛋详情页（不再直接把详情也关掉）
  expect(screen.queryByTestId('egg-parent-picker')).toBeNull();
  expect(screen.getByTestId('egg-detail')).toBeInTheDocument();
  expect(screen.getByTestId('egg-store-notice')).toHaveTextContent('已标注 1 颗');

  // 已经落库：待标注里没有这颗蛋了
  expect(screen.queryAllByTestId('pending-egg').map((item) => item.getAttribute('data-egg-id'))).not.toContain('pending');

  // 切到蛋仓打开它：标注来源与父母都已经写进蛋本身
  fireEvent.click(screen.getByTestId('egg-store-tab-stock-all'));
  fireEvent.click(cardOf('pending'));
  expect(screen.getByTestId('egg-detail-label-source')).toHaveTextContent('手动标注');
  expect(screen.getByTestId('egg-detail-parents')).toHaveTextContent('母三');
  expect(screen.getByTestId('egg-detail-parents')).toHaveTextContent('父一');
  const parentCards = within(screen.getByTestId('egg-detail-parents')).getAllByTestId('breed-pet-card');
  expect(parentCards[1]).toHaveTextContent('100dB');
  expect(parentCards[1]).toHaveTextContent('高100%');
  expect(parentCards[1]).toHaveTextContent('重100%');
});

test('F：反向——串窝蛋详情没有「本次标注」按钮，标注按钮照旧', () => {
  renderPage();
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  expect(screen.getByTestId('pending-chuanwo')).not.toHaveTextContent('加入本次标注');
  fireEvent.click(within(screen.getByTestId('pending-chuanwo-egg')).getByTestId('egg-stock-card'));
  expect(screen.getByTestId('egg-detail')).toBeInTheDocument();
  expect(screen.queryByTestId('egg-detail-select')).toBeNull();
  expect(screen.getByTestId('egg-detail-label')).toHaveTextContent('标注此蛋');
  expect(screen.getByTestId('egg-detail-batch-label')).toHaveTextContent('批量标注同类蛋');
});

/* ─────────── K 组 ─────────── */

test('AC-K2/K3：批量挂出只挂符合条件的蛋，弹窗给出 N/M/已标注/待标注', () => {
  renderPage();
  fireEvent.click(screen.getByTestId('egg-batch-list'));
  expect(screen.getByTestId('egg-batch-list-text')).toHaveTextContent('将挂出 1 颗，跳过 3 颗（已标注 1 / 待标注 2）');
  expect(screen.getByTestId('egg-batch-list-sheet')).toHaveTextContent('串窝 1');
  fireEvent.click(screen.getByTestId('egg-batch-list-confirm'));
  expect(document.querySelector('[data-testid="egg-stock-card"][data-egg-id="annotated"]')).toBeNull();
  // 串窝 / 未标注的蛋不动；蛋仓仍展示，但标出不可交易原因
  expect(within(cardOf('chuanwo')).getByTestId('egg-card-status')).toHaveTextContent('串窝');
  expect(within(cardOf('batch-peer')).getByTestId('egg-card-status')).toHaveTextContent('待标注');
});

test('异色 / 首领蛋留在蛋仓（库存），标「不可交易」且不进批量挂出候选', () => {
  const state: EggWorkflowState = {
    ...emptyEggWorkflow(),
    eggs: [
      egg('ok', {
        nature: '平和', body: '大块头', voice: '婉转声', labelSource: 'manual',
        parents: parentsOf(parent('ok-m', 3001), [parent('ok-f', 3004)]),
      }),
      egg('shiny', {
        nature: '平和', body: '大块头', voice: '婉转声', labelSource: 'manual',
        kind: 'shiny', specialCategory: 'shiny',
      }),
      egg('boss', {
        nature: '平和', body: '大块头', voice: '婉转声', labelSource: 'manual',
        kind: 'special', specialCategory: 'boss',
      }),
    ],
  };
  renderPage(state);

  // 不可交易的蛋仍然是库存：三张卡都在，只是状态写原因。
  expect(screen.getAllByTestId('egg-stock-card')).toHaveLength(3);
  expect(within(cardOf('shiny')).getByTestId('egg-card-status')).toHaveTextContent('异色');
  expect(within(cardOf('boss')).getByTestId('egg-card-status')).toHaveTextContent('特殊');
  expect(within(cardOf('ok')).getByTestId('egg-card-status')).toHaveTextContent('未上架');

  // 批次只算可交易的那颗；异色 / 特殊各单列原因。
  fireEvent.click(screen.getByTestId('egg-batch-list'));
  expect(screen.getByTestId('egg-batch-list-text')).toHaveTextContent('将挂出 1 颗，跳过 2 颗');
  const sheet = screen.getByTestId('egg-batch-list-sheet');
  expect(sheet).toHaveTextContent('异色 1');
  expect(sheet).toHaveTextContent('特殊 1');
  fireEvent.click(screen.getByTestId('egg-batch-list-confirm'));
  expect(document.querySelector('[data-testid="egg-stock-card"][data-egg-id="ok"]')).toBeNull();
  expect(within(cardOf('shiny')).getByTestId('egg-card-status')).toHaveTextContent('异色');
  expect(within(cardOf('boss')).getByTestId('egg-card-status')).toHaveTextContent('特殊');
});

test('AC-K4：右侧开关折叠「同种蛋」，收起后每个精灵只留一张卡（2026-12-08 标注）', () => {
  renderPage();
  const grid = screen.getByTestId('egg-stock-grid');
  expect(grid).toHaveAttribute('data-collapsed', 'false');
  const before = grid.querySelectorAll('[data-testid="egg-stock-card"]').length;

  fireEvent.click(screen.getByTestId('egg-stock-tools-toggle'));
  expect(screen.getByTestId('egg-stock-grid')).toHaveAttribute('data-collapsed', 'true');
  const after = screen.getByTestId('egg-stock-grid').querySelectorAll('[data-testid="egg-stock-card"]').length;
  expect(after).toBeLessThanOrEqual(before);
  // 工具行本身不受影响
  expect(screen.getByTestId('egg-batch-list')).toBeTruthy();

  fireEvent.click(screen.getByTestId('egg-stock-tools-toggle'));
  expect(screen.getByTestId('egg-stock-grid')).toHaveAttribute('data-collapsed', 'false');
});

test('AC-K5：折叠后组卡只显示头像 / 名字 / N颗，点开在下方展开子卡（2026-12-08 标注）', () => {
  renderPage();
  fireEvent.click(screen.getByTestId('egg-stock-tools-toggle'));

  const groups = screen.getAllByTestId('egg-stock-group');
  expect(groups.length).toBeGreaterThan(0);
  expect(within(groups[0]).getByTestId('egg-stock-group-count')).toHaveTextContent('颗');
  // 组卡不带奖牌 / 尺寸行
  expect(within(groups[0]).queryByTestId('egg-body-medal')).toBeNull();
  expect(within(groups[0]).queryByTestId('egg-card-measure')).toBeNull();

  const cardsBefore = screen.getAllByTestId('egg-stock-card').length;
  fireEvent.click(groups[0]);
  expect(screen.getAllByTestId('egg-stock-card').length).toBeGreaterThan(cardsBefore);
  fireEvent.click(screen.getAllByTestId('egg-stock-group')[0]);
  expect(screen.getAllByTestId('egg-stock-card').length).toBe(cardsBefore);
});
