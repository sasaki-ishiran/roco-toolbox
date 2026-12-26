import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, expect, test } from 'vitest';
import type { SpeciesEntry } from '../../domain/types';
import type { BirthRecord } from '../../shared/birthLog';
import type { ManualPairRecord } from '../../api/manualPairs';
import { eggTradability } from '../market/tradable';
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
  { key: 'fire', gameId: 3005, name: '火豆丁', number: '5', eggGroups: [2] },
  { key: 'wusi', gameId: 3733, name: '钨丝贝贝', number: '348', eggGroups: [1] },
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

function Harness({ initial, listedEggIds, hiddenEggIds, initialSelectedId, parentPool, manualPairs, onSaveManualPair, onChange, hideBirthTab, birthOnly, species: speciesOverride }: {
  initial: EggWorkflowState;
  listedEggIds?: ReadonlySet<string>;
  hiddenEggIds?: ReadonlySet<string>;
  initialSelectedId?: string | null;
  parentPool?: readonly EggParentInfo[];
  manualPairs?: readonly ManualPairRecord[];
  onSaveManualPair?: (input: { eggGameId: number; motherPetId: string; fatherPetId: string }) => Promise<ManualPairRecord>;
  onChange?: (next: EggWorkflowState) => void;
  hideBirthTab?: boolean;
  birthOnly?: boolean;
  species?: readonly SpeciesEntry[];
}) {
  const [state, setState] = useState(initial);
  return (
    <EggStorePage
      state={state}
      accountId="A"
      gameAccountKey="uid:1"
      species={speciesOverride ?? species}
      parentPool={parentPool}
      listedEggIds={listedEggIds}
      hiddenEggIds={hiddenEggIds}
      initialSelectedId={initialSelectedId}
      manualPairs={manualPairs}
      onSaveManualPair={onSaveManualPair}
      hideBirthTab={hideBirthTab}
      birthOnly={birthOnly}
      onChange={(next) => {
        setState(next);
        onChange?.(next);
      }}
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
  expect(within(specialCards[0]).getByTestId('egg-card-status')).toHaveTextContent('首领蛋');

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

/* ─────────── 特殊蛋列表按蛋重推算体型奖牌（T-20261225-01 / AC-E25-01..07） ─────────── */

/** 反馈示例「卡波」的蛋重区间（克）：miniMax=922 / hugeMin=1496。 */
const specialSpecies: SpeciesEntry[] = [
  ...species,
  {
    key: 'kappo', gameId: 3264, name: '卡波', number: '3264', eggGroups: [1],
    eggSize: { min: 910, miniMax: 922, hugeMin: 1496, max: 1508 },
  },
  { key: 'no-egg-size', gameId: 3265, name: '无区间蛋', number: '3265', eggGroups: [1] },
];

const specialEgg = (id: string, overrides: Partial<WorkflowEgg> = {}): WorkflowEgg => egg(id, {
  kind: 'special', specialCategory: 'rare', eggGameId: 3264, body: 'unknown', voice: 'unknown',
  weightGrams: 917, provenance: 'external',
  ...overrides,
});

const renderSpecialPage = (initial: EggWorkflowState) => {
  render(<Harness initial={initial} species={specialSpecies} />);
  const onlyTradable = screen.getByTestId('egg-stock-only-tradable');
  if (onlyTradable.getAttribute('aria-checked') === 'true') fireEvent.click(onlyTradable);
};

const bodyMedalOfCard = (card: HTMLElement): { alt: string | null; src: string | null } | null => {
  const medal = within(card).queryByTestId('egg-body-medal');
  return medal ? { alt: medal.getAttribute('alt'), src: medal.getAttribute('src') } : null;
};

test('AC-E25-01/07：特殊蛋卡波在「特殊」筛选并关闭只看可上架后，蛋仓列表显示小不点奖牌', () => {
  render(<Harness initial={{ ...emptyEggWorkflow(), eggs: [specialEgg('kappo')] }} species={specialSpecies} />);
  const onlyTradable = screen.getByTestId('egg-stock-only-tradable');
  expect(onlyTradable).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(screen.getByTestId('egg-store-tab-stock-special'));
  expect(screen.getByTestId('egg-store-tab-stock-special')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryAllByTestId('egg-stock-card')).toHaveLength(0);

  fireEvent.click(onlyTradable);
  expect(onlyTradable).toHaveAttribute('aria-checked', 'false');
  const listCard = cardOf('kappo');
  expect(within(listCard).getByTestId('egg-body-medal')).toHaveAttribute('alt', '小不点');
  expect(within(listCard).getByTestId('egg-body-medal')).toHaveAttribute('src', '/ui/medals/1002.png');
  expect(within(listCard).queryByTestId('egg-body-unlabeled')).toBeNull();
  expect(within(listCard).getByTestId('egg-voice-unlabeled')).toHaveTextContent('—');
});

test('AC-E25-02：特殊蛋列表与详情小卡奖牌一致；重到 hugeMin 列表与详情都是大块头', () => {
  renderSpecialPage({
    ...emptyEggWorkflow(),
    eggs: [specialEgg('kappo'), specialEgg('kappo-huge', { weightGrams: 1500, specialCategory: 'boss' })],
  });
  const smallList = cardOf('kappo');
  expect(bodyMedalOfCard(smallList)).toEqual({ alt: '小不点', src: '/ui/medals/1002.png' });
  const hugeList = cardOf('kappo-huge');
  expect(bodyMedalOfCard(hugeList)).toEqual({ alt: '大块头', src: '/ui/medals/1001.png' });

  fireEvent.click(smallList);
  const smallMini = screen.getByTestId('egg-detail-mini-card');
  expect(bodyMedalOfCard(smallMini)).toEqual(bodyMedalOfCard(cardOf('kappo')));
  expect(bodyMedalOfCard(smallMini)).toEqual({ alt: '小不点', src: '/ui/medals/1002.png' });

  cleanup();
  renderSpecialPage({ ...emptyEggWorkflow(), eggs: [specialEgg('kappo-huge', { weightGrams: 1500 })] });
  fireEvent.click(cardOf('kappo-huge'));
  const hugeMini = screen.getByTestId('egg-detail-mini-card');
  expect(bodyMedalOfCard(hugeMini)).toEqual(bodyMedalOfCard(cardOf('kappo-huge')));
  expect(bodyMedalOfCard(hugeMini)).toEqual({ alt: '大块头', src: '/ui/medals/1001.png' });
});

test('AC-E25-03：特殊蛋有合法显式体型标注时列表优先，不被蛋重推算覆盖', () => {
  renderSpecialPage({
    ...emptyEggWorkflow(),
    eggs: [
      specialEgg('explicit-full', { body: '满体重', weightGrams: 917 }),
      specialEgg('explicit-big', { body: '大块头', weightGrams: 917 }),
      specialEgg('explicit-zero', { body: '零体重', weightGrams: 1500 }),
    ],
  });
  const full = cardOf('explicit-full');
  expect(within(full).getByTestId('egg-body-medal')).toHaveAttribute('alt', '满体重');
  expect(within(full).getByTestId('egg-body-medal')).toHaveAttribute('src', '/ui/medals/1001-max.png');
  const big = cardOf('explicit-big');
  expect(within(big).getByTestId('egg-body-medal')).toHaveAttribute('alt', '大块头');
  expect(within(big).getByTestId('egg-body-medal')).toHaveAttribute('src', '/ui/medals/1001.png');
  const zero = cardOf('explicit-zero');
  expect(within(zero).getByTestId('egg-body-medal')).toHaveAttribute('alt', '零体重');
  expect(within(zero).getByTestId('egg-body-medal')).toHaveAttribute('src', '/ui/medals/1002-min.png');
});

test('AC-E25-04：特殊蛋重量落在中间档，列表与详情都显示 —，不强行推算奖牌', () => {
  renderSpecialPage({ ...emptyEggWorkflow(), eggs: [specialEgg('mid', { weightGrams: 1200 })] });
  const listCard = cardOf('mid');
  expect(within(listCard).queryByTestId('egg-body-medal')).toBeNull();
  expect(within(listCard).getByTestId('egg-body-unlabeled')).toHaveTextContent('—');
  fireEvent.click(listCard);
  const mini = screen.getByTestId('egg-detail-mini-card');
  expect(within(mini).queryByTestId('egg-body-medal')).toBeNull();
  expect(within(mini).getByTestId('egg-body-unlabeled')).toHaveTextContent('—');
});

test('AC-E25-05：特殊蛋缺蛋重 / 蛋重 0 / 无 eggSize / 未收录物种时列表与详情仍显示 —，不抛错', () => {
  renderSpecialPage({
    ...emptyEggWorkflow(),
    eggs: [
      specialEgg('zero-weight', { weightGrams: 0 }),
      specialEgg('no-weight', { weightGrams: undefined }),
      specialEgg('no-size', { eggGameId: 3265 }),
      specialEgg('no-species', { eggGameId: 99999 }),
    ],
  });
  for (const id of ['zero-weight', 'no-weight', 'no-size', 'no-species']) {
    const listCard = cardOf(id);
    expect(within(listCard).queryByTestId('egg-body-medal')).toBeNull();
    expect(within(listCard).getByTestId('egg-body-unlabeled')).toHaveTextContent('—');
  }
  for (const id of ['zero-weight', 'no-weight', 'no-size', 'no-species']) {
    fireEvent.click(cardOf(id));
    const mini = screen.getByTestId('egg-detail-mini-card');
    expect(within(mini).queryByTestId('egg-body-medal')).toBeNull();
    expect(within(mini).getByTestId('egg-body-unlabeled')).toHaveTextContent('—');
  }
});

test('AC-E25-06：普通蛋未标注体型，同重量在蛋仓列表仍显示 —（不随特殊蛋推算）', () => {
  renderSpecialPage({
    ...emptyEggWorkflow(),
    eggs: [egg('ordinary-unlabeled', {
      kind: 'ordinary', eggGameId: 3264, body: 'unknown', voice: 'unknown', weightGrams: 917,
    })],
  });
  const listCard = cardOf('ordinary-unlabeled');
  expect(within(listCard).queryByTestId('egg-body-medal')).toBeNull();
  expect(within(listCard).getByTestId('egg-body-unlabeled')).toHaveTextContent('—');
});

test('AC-E25-07：kind=special 的活动 / 首领 / 特殊 / 稀有蛋在列表统一按蛋重推算', () => {
  renderSpecialPage({
    ...emptyEggWorkflow(),
    eggs: [
      specialEgg('cat-activity', { specialCategory: 'activity' }),
      specialEgg('cat-boss', { specialCategory: 'boss' }),
      specialEgg('cat-special', { specialCategory: 'special' }),
      specialEgg('cat-rare', { specialCategory: 'rare' }),
    ],
  });
  for (const id of ['cat-activity', 'cat-boss', 'cat-special', 'cat-rare']) {
    const listCard = cardOf(id);
    expect(within(listCard).getByTestId('egg-body-medal')).toHaveAttribute('alt', '小不点');
    expect(within(listCard).getByTestId('egg-body-medal')).toHaveAttribute('src', '/ui/medals/1002.png');
  }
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

test('2026-12-19 生蛋记录旧记录兜底：name 空按 gameId 查图鉴物种名、多父全列、不出现「未知名」', () => {
  const old = record('old-record', {
    mother: parent('old-m', 3004, { name: '' }) as EggParentInfo,
    fathers: [
      parent('old-f1', 3005, { name: '' }) as EggParentInfo,
      parent('old-f2', 3003, { name: '' }) as EggParentInfo,
      parent('old-f3', 3002, { name: '' }) as EggParentInfo,
    ],
  }, { greenNest: undefined });
  render(<Harness initial={{ ...stateS1(), birthLog: [old] }} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-birth'));
  const row = screen.getByTestId('birth-record');
  expect(within(row).getByTestId('birth-parents')).toHaveTextContent('父母：布是石 × 火豆丁 × 白发懒人 × 可爱猿');
  expect(within(row).getByTestId('birth-parents')).not.toHaveTextContent('未知名');
  expect(within(row).getByTestId('birth-nest')).toHaveTextContent('普窝');
});

test('2026-12-19 生蛋记录窝型：旧记录缺 greenNest 有父母=普窝；true=绿窝；false=普窝；无父母缺省=窝型未知', () => {
  const parents = parentsOf(parent('nest-m', 3004, { name: '布是石' }), [parent('nest-f', 3005, { name: '火豆丁' })]);
  const records: BirthRecord[] = [
    { ...record('green', parents), greenNest: true },
    { ...record('plain', parents), greenNest: false },
    { ...record('legacy-plain', parents), greenNest: undefined },
    { ...record('no-parent', parents), parents: {} as EggParentsInfo, greenNest: undefined },
  ];
  render(<Harness initial={{ ...stateS1(), birthLog: records }} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-birth'));
  const nestText = (id: string) => within(
    screen.getAllByTestId('birth-record').find((row) => row.getAttribute('data-record-id') === id)!,
  ).getByTestId('birth-nest').textContent;
  expect(nestText('green')).toBe('绿窝');
  expect(nestText('plain')).toBe('普窝');
  expect(nestText('legacy-plain')).toBe('普窝');
  expect(nestText('no-parent')).toBe('窝型未知');
});

test('2026-12-19 生蛋记录新记录直接显示 parent.name，不被 gameId 图鉴名覆盖', () => {
  const named = record('named', parentsOf(
    parent('named-m', 3004, { name: '手工母本名' }) as EggParentInfo,
    [parent('named-f', 3005, { name: '手工父本名' }) as EggParentInfo],
  ));
  render(<Harness initial={{ ...stateS1(), birthLog: [named] }} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-birth'));
  const parents = screen.getByTestId('birth-parents');
  expect(parents).toHaveTextContent('父母：手工母本名 × 手工父本名');
  expect(parents).not.toHaveTextContent('布是石');
  expect(parents).not.toHaveTextContent('火豆丁');
});

test('2026-12-19 birthOnly：家园入口只渲染生蛋记录，无蛋仓 tab / 蛋卡 / 批量上架 / 待标注', () => {
  const state = { ...stateS1(), birthLog: [record('only', parentsOf(parent('only-m', 3004, { name: '' })))] };
  render(<Harness initial={state} birthOnly />);
  expect(screen.getByTestId('egg-store-page')).toHaveAttribute('data-tab', 'birth');
  expect(screen.getByTestId('birth-record')).toBeInTheDocument();
  expect(screen.queryByTestId('egg-store-tabs')).toBeNull();
  expect(screen.queryByTestId('egg-store-tab-pending')).toBeNull();
  expect(screen.queryByTestId('egg-store-tab-stock-all')).toBeNull();
  expect(screen.queryByTestId('egg-stock-card')).toBeNull();
  expect(screen.queryByTestId('egg-batch-list')).toBeNull();
  expect(screen.queryByTestId('egg-stock-only-tradable')).toBeNull();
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

test('A：待标注页左右两列，左列候选父母、右列 2 列蛋卡 + 底部完成栏，点卡选中、详情入口开蛋详情', () => {
  renderPage();
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  expect(screen.getByTestId('egg-store-tab-pending')).toHaveTextContent(/待标注/);
  expect(screen.getByTestId('pending-candidate-column')).toBeInTheDocument();
  expect(screen.queryAllByTestId('pending-pair').length).toBeGreaterThan(0);

  expect(screen.getByTestId('pending-egg-grid').className).toContain('grid-cols-2');
  expect(screen.getByText('待标注蛋')).toBeTruthy();
  expect(screen.getByTestId('pending-footer')).toBeTruthy();
  const eggBox = pendingCardOf('pending');
  const card = within(eggBox).getByTestId('egg-stock-card');
  expect(within(card).getByTestId('egg-card-measure')).toHaveTextContent('0.310 m');

  fireEvent.click(card);
  expect(eggBox).toHaveAttribute('data-selected', 'true');
  expect(screen.queryByTestId('egg-detail')).toBeNull();
  fireEvent.click(within(eggBox).getByTestId('pending-egg-detail'));
  expect(screen.getByTestId('egg-detail')).toBeInTheDocument();
  expect(eggBox).toHaveAttribute('data-selected', 'true');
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
      provenance: 'external',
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
  fireEvent.click(within(screen.getByTestId('pending-egg')).getByTestId('pending-egg-detail'));
  expect(screen.getByTestId('egg-detail-voice-reason')).toHaveTextContent('父母无声音数据');
});

test('待标注列表里的蛋可以直接打开标注编辑器', () => {
  renderPage();
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  fireEvent.click(within(screen.getAllByTestId('pending-egg')[0]).getByTestId('pending-egg-detail'));
  expect(screen.getByTestId('egg-detail')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('egg-detail-label'));
  expect(screen.getByTestId('egg-label-editor')).toBeInTheDocument();
});

test('D1：绿窝蛋选项保持单选行为，并显示图标 + 文字；绿窝标绝对定位不占内容区（AC-G1/G2，RV-117）', () => {
  renderPage();
  expect(within(cardOf('annotated')).getByTestId('egg-card-green-nest')).toBeInTheDocument();
  const green = within(cardOf('annotated')).getByTestId('egg-card-green-nest');
  // RV-117：绿窝标必须绝对定位（在「自产/待标注」状态标签之后、视觉在下方）且不占文档流；
  // 父容器必须相对定位；内容区锚点 egg-card-content 保留给几何断言。
  expect(green.tagName).toBe('IMG');
  expect(green.className).toContain('absolute');
  expect(green.className).toContain('pointer-events-none');
  expect(green.className).toContain('top-full');
  expect(green.className).not.toContain('static');
  expect(green.className).toContain('size-2.5');
  expect(green.className).toContain('object-contain');
  expect(green.parentElement?.className).toContain('relative');
  expect(green.closest('[data-testid="egg-stock-card"]')?.className).toContain('relative');
  expect(within(cardOf('annotated')).getByTestId('egg-card-content')).toBeInTheDocument();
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
  const initial = stateS1();
  initial.eggs = initial.eggs.map((item) => item.id === 'batch-peer'
    ? {
        ...item,
        nature: '平和', body: '大块头', voice: '婉转声',
        labelSource: 'system' as const, confidence: 'system' as const,
        parents: parentsOf(parent('bp-m', 3001), [parent('bp-f', 3004)]),
      }
    : item);
  renderPage(initial);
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
  fireEvent.click(within(pendingCardOf('pending')).getByTestId('pending-egg-detail'));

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

test('P：传 parentPool 时，保存即落库并回到蛋详情页——蛋离开待标注、notice 已标注 1 颗', async () => {
  renderPage(stateS1(), parentPoolFixture);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  fireEvent.click(within(pendingCardOf('pending')).getByTestId('pending-egg-detail'));

  fireEvent.click(screen.getByTestId('egg-detail-pick-parents'));
  // 2026-12-12：按钮文案改成「保存」
  expect(screen.getByTestId('picker-confirm')).toHaveTextContent('保存');
  // 母亲只列同物种：蛋是 3002，只有「母三」可选
  fireEvent.click(screen.getAllByTestId('picker-mother-option').find((item) => item.getAttribute('data-parent-id') === 'm3')!);
  fireEvent.click(screen.getAllByTestId('picker-father-option').find((item) => item.getAttribute('data-parent-id') === 'f1')!);
  fireEvent.click(screen.getByTestId('picker-confirm'));

  // 保存后：亲本弹窗关闭，回到蛋详情页（不再直接把详情也关掉）
  // 2026-12-22：弹层补了 140ms 对称退场，退场结束后才卸载
  await waitFor(() => expect(screen.queryByTestId('egg-parent-picker')).toBeNull());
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

test('2026-12-19 更换亲本弹窗：已选种公再点取消、已选母本点击联动清种公，清除按钮仍生效', () => {
  renderPage(stateS1(), parentPoolFixture);
  fireEvent.click(cardOf('annotated'));
  fireEvent.click(screen.getByTestId('egg-detail-pick-parents'));
  const motherOption = () => screen.getAllByTestId('picker-mother-option')
    .find((item) => item.getAttribute('data-parent-id') === 'm1')!;
  const fatherOption = () => screen.getAllByTestId('picker-father-option')
    .find((item) => item.getAttribute('data-parent-id') === 'f1')!;

  fireEvent.click(motherOption());
  expect(screen.getByTestId('picker-selected-mother')).toBeInTheDocument();
  fireEvent.click(fatherOption());
  expect(screen.getByTestId('picker-selected-father')).toBeInTheDocument();
  expect(screen.getByTestId('picker-confirm')).not.toBeDisabled();

  // 再点已选中的种公选项 → 只清种公，母本保留
  fireEvent.click(fatherOption());
  expect(screen.getByTestId('picker-selected-father-empty')).toBeInTheDocument();
  expect(screen.getByTestId('picker-selected-mother')).toBeInTheDocument();
  expect(fatherOption()).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByTestId('picker-confirm')).toBeDisabled();

  // 再选种公后点击已选母本卡 → 母本与种公一起清空
  fireEvent.click(fatherOption());
  fireEvent.click(screen.getByTestId('picker-selected-mother'));
  expect(screen.getByTestId('picker-selected-mother-empty')).toBeInTheDocument();
  expect(screen.getByTestId('picker-selected-father-empty')).toBeInTheDocument();
  expect(motherOption()).toHaveAttribute('aria-pressed', 'false');

  // 清除按钮仍分别生效：种公清除只清种公，母本清除联动清种公
  fireEvent.click(motherOption());
  fireEvent.click(fatherOption());
  fireEvent.click(screen.getByTestId('picker-clear-father'));
  expect(screen.getByTestId('picker-selected-father-empty')).toBeInTheDocument();
  expect(screen.getByTestId('picker-selected-mother')).toBeInTheDocument();
  fireEvent.click(fatherOption());
  fireEvent.click(screen.getByTestId('picker-clear-mother'));
  expect(screen.getByTestId('picker-selected-mother-empty')).toBeInTheDocument();
  expect(screen.getByTestId('picker-selected-father-empty')).toBeInTheDocument();
});

test('2026-12-19 待标注手动父母弹窗：再点已选种公取消、已选母本点击联动清种公，清除按钮仍生效', () => {
  openPending();
  fireEvent.click(screen.getByTestId('pending-manual-pair'));
  fireEvent.click(screen.getAllByTestId('pending-parent-option')[0]);
  expect(screen.getByTestId('pending-selected-mother-card')).toBeInTheDocument();
  const fatherId = screen.getAllByTestId('pending-parent-option')[0].getAttribute('data-parent-id');
  const fatherOption = () => screen.getAllByTestId('pending-parent-option')
    .find((item) => item.getAttribute('data-parent-id') === fatherId)!;

  fireEvent.click(fatherOption());
  expect(screen.getByTestId('pending-selected-father-card')).toBeInTheDocument();
  expect(screen.getByTestId('pending-confirm-pair')).not.toBeDisabled();
  fireEvent.click(fatherOption());
  expect(screen.queryByTestId('pending-selected-father-card')).toBeNull();
  expect(screen.getByTestId('pending-stud-pending')).toBeInTheDocument();
  expect(screen.getByTestId('pending-selected-mother-card')).toBeInTheDocument();
  expect(screen.getByTestId('pending-confirm-pair')).toBeDisabled();

  // 再选种公后点击已选母本卡 → 母本取消并联动清种公
  fireEvent.click(fatherOption());
  fireEvent.click(screen.getByTestId('pending-selected-mother-card'));
  expect(screen.getByTestId('pending-mother-empty')).toBeInTheDocument();
  expect(screen.getByTestId('pending-stud-empty')).toBeInTheDocument();
  expect(screen.queryByTestId('pending-selected-father-card')).toBeNull();

  // 清除按钮仍生效：母本清除联动清种公
  fireEvent.click(screen.getAllByTestId('pending-parent-option')[0]);
  const fatherId2 = screen.getAllByTestId('pending-parent-option')[0].getAttribute('data-parent-id');
  fireEvent.click(screen.getAllByTestId('pending-parent-option').find((item) => item.getAttribute('data-parent-id') === fatherId2)!);
  expect(screen.getByTestId('pending-selected-father-card')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('pending-clear-mother'));
  expect(screen.getByTestId('pending-mother-empty')).toBeInTheDocument();
  expect(screen.getByTestId('pending-stud-empty')).toBeInTheDocument();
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

test('RV-125：孵化中完整蛋不进蛋仓/待标注；批量挂出确认按 state 同一批蛋计数，与实际写入一致', () => {
  const parents = parentsOf(parent('m-ok', 3001), [parent('f-ok', 3004)]);
  const complete = {
    nature: '平和', body: '大块头' as const, voice: '婉转声' as const,
    labelSource: 'manual' as const, confidence: 'manual' as const, parents,
  };
  const state: EggWorkflowState = {
    ...stateS1(),
    eggs: [
      egg('normal-ok', complete),
      egg('incubating-ok', { ...complete, incubating: true }),
    ],
  };
  renderPage(state);
  expect(screen.getAllByTestId('egg-stock-card').map((card) => card.getAttribute('data-egg-id'))).toEqual(['normal-ok']);

  fireEvent.click(screen.getByTestId('egg-batch-list'));
  expect(screen.getByTestId('egg-batch-list-text')).toHaveTextContent('将挂出 1 颗，跳过 1 颗（已标注 1 / 待标注 0）');
  expect(screen.getByTestId('egg-batch-list-sheet')).toHaveTextContent('其它 1');
  fireEvent.click(screen.getByTestId('egg-batch-list-confirm'));
  expect(screen.getByTestId('egg-store-notice')).toHaveTextContent('已挂出 1 颗，跳过 1 颗');

  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  expect(screen.queryAllByTestId('pending-egg')).toHaveLength(0);
  expect(screen.getByTestId('pending-empty')).toBeInTheDocument();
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
  expect(within(cardOf('shiny')).getByTestId('egg-card-status')).toHaveTextContent('异色蛋');
  expect(within(cardOf('boss')).getByTestId('egg-card-status')).toHaveTextContent('首领蛋');
  expect(within(cardOf('ok')).getByTestId('egg-card-status')).toHaveTextContent('未上架');

  // 批次只算可交易的那颗；异色蛋 / 活动蛋·首领蛋·珍贵精灵蛋（特殊）各单列原因。
  fireEvent.click(screen.getByTestId('egg-batch-list'));
  expect(screen.getByTestId('egg-batch-list-text')).toHaveTextContent('将挂出 1 颗，跳过 2 颗');
  const sheet = screen.getByTestId('egg-batch-list-sheet');
  expect(sheet).toHaveTextContent('异色蛋 1');
  expect(sheet).toHaveTextContent('活动蛋 / 首领蛋 / 珍贵精灵蛋（特殊） 1');
  fireEvent.click(screen.getByTestId('egg-batch-list-confirm'));
  expect(document.querySelector('[data-testid="egg-stock-card"][data-egg-id="ok"]')).toBeNull();
  expect(within(cardOf('shiny')).getByTestId('egg-card-status')).toHaveTextContent('异色蛋');
  expect(within(cardOf('boss')).getByTestId('egg-card-status')).toHaveTextContent('首领蛋');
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

/* ─────────── 待标注批量配对 + 手动指定父母（2026-12-17，AC-B0a~B15） ─────────── */

const batchPool: ParentPoolPet[] = [
  { id: 'm1', gameId: 3001, name: '母一（物种不符）', gender: '母', nature: '平和', body: '大块头', voice: '婉转声' },
  { id: 'm3', gameId: 3002, name: '母三', gender: '母', nature: '平和', body: '大块头', voice: '婉转声', voiceDb: 100, heightPercent: 100, weightPercent: 100 },
  { id: 'f1', gameId: 3002, name: '父一', gender: '公', nature: '平和', body: '大块头', voice: '婉转声', voiceDb: 100, heightPercent: 100, weightPercent: 100 },
  { id: 'f2', gameId: 3003, name: '父二（异蛋组）', gender: '公', nature: '平和', body: '大块头', voice: '婉转声' },
  { id: 'f3', gameId: 3004, name: '父三', gender: '公', nature: '平和', body: '大块头', voice: '婉转声' },
  { id: 'u1', gameId: 3002, name: '未知性别', gender: '未知', nature: '平和', body: '大块头', voice: '婉转声' },
];

function batchState(): EggWorkflowState {
  return {
    ...emptyEggWorkflow(),
    eggs: [
      egg('p1', { eggGameId: 3002 }),
      egg('p2', { eggGameId: 3002 }),
      egg('p3', { eggGameId: 3002 }),
    ],
    birthLog: [
      record('br1', parentsOf(parent('monkey-m', 3002), [parent('stone-f', 3004)])),
      record('br2', parentsOf(parent('monkey-m2', 3002, { nature: '固执' }), [parent('stone-f2', 3004, { nature: '固执' })])),
    ],
  };
}

const manualRecord = (id: string, motherPetId = 'm3', fatherPetId = 'f1', eggGameId = 3002): ManualPairRecord => ({
  id,
  gameAccountKey: 'uid:1',
  eggGameId,
  motherPetId,
  fatherPetId,
  createdAt: 1000,
  updatedAt: 1000,
  deletedAt: null,
});

function ManualPairsHarness({ initial, initialPairs = [], serverSave }: {
  initial: EggWorkflowState;
  initialPairs?: readonly ManualPairRecord[];
  serverSave?: (input: { eggGameId: number; motherPetId: string; fatherPetId: string }, record: ManualPairRecord) => void;
}) {
  const [pairs, setPairs] = useState<ManualPairRecord[]>([...initialPairs]);
  return (
    <Harness
      initial={initial}
      parentPool={batchPool}
      manualPairs={pairs}
      onSaveManualPair={async (input) => {
        const record = { ...manualRecord(`srv-${pairs.length + 1}`, input.motherPetId, input.fatherPetId, input.eggGameId), createdAt: Date.now(), updatedAt: Date.now() };
        setPairs((current) => [record, ...current]);
        serverSave?.(input, record);
        return record;
      }}
    />
  );
}

const openPending = (state: EggWorkflowState = batchState(), parentPool: readonly ParentPoolPet[] = batchPool) => {
  render(<Harness initial={state} parentPool={parentPool} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
};

test('AC-B0a：手动父母弹层使用线上同款性格面板（八大/全部/全选/清除，全部按六组五列）', () => {
  openPending();
  fireEvent.click(screen.getByTestId('pending-manual-pair'));
  expect(screen.getByTestId('pending-nature-panel')).toBeTruthy();
  expect(screen.getByTestId('filter-nature-target-toggle')).toHaveTextContent('八大性格');
  expect(screen.getByTestId('nature-show-all-toggle')).toHaveTextContent('全部性格');
  expect(screen.getByTestId('filter-nature-select-all')).toHaveTextContent('全选');
  expect(screen.getByTestId('filter-clear-nature')).toHaveTextContent('清除');
  fireEvent.click(screen.getByTestId('nature-show-all-toggle'));
  for (const stat of ['物攻', '物防', '魔攻', '魔防', '速度', '生命']) {
    const group = screen.getByTestId(`filter-nature-group-${stat}`);
    expect(group.querySelectorAll('button')).toHaveLength(6);
  }
});

test('AC-B0b：父母卡的声音/高/重一行完整显示（不换行、不截断）', () => {
  render(<Harness initial={batchState()} parentPool={batchPool} manualPairs={[manualRecord('srv-1')]} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  const stat = screen.getAllByTestId('pending-stat-line')[0];
  expect(stat).toHaveTextContent('100dB / 高100% / 重100%');
  const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');
  expect(css).toMatch(/\.pending-parent-card\s+\[data-testid="pending-stat-line"\]\s*\{[^}]*white-space:\s*nowrap/);
});

test('AC-B0c：父母卡复用 PetCardPortrait（头像 58 / 名字 / 性别 / 蛋组 / 性格 / 奖杯）', () => {
  render(<Harness initial={batchState()} parentPool={batchPool} manualPairs={[manualRecord('srv-1')]} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  const parent = screen.getAllByTestId('pending-parent-card')[0];
  expect(parent.querySelector('.pet-card-portrait')).not.toBeNull();
  expect(parent).toContainElement(parent.querySelector('.pc-avatar') as HTMLElement);
  expect(parent.querySelector('.pc-name')).not.toBeNull();
  expect(parent.querySelector('.pc-egg')).not.toBeNull();
  expect(screen.getAllByTestId('pending-stat-line').length).toBeGreaterThanOrEqual(2);
});

test('AC-B0d：未选母本时种公空态写清「先选母本 + 现在为什么点不了」', () => {
  openPending();
  fireEvent.click(screen.getByTestId('pending-manual-pair'));
  const empty = screen.getByTestId('pending-stud-empty');
  expect(empty).toHaveTextContent('先选母本');
  expect(empty).toHaveTextContent('共蛋组');
  expect(empty).toHaveTextContent('点不了');
});

test('AC-B1 / B2 / B3 / B15：无家园记录给出空态与手动按钮；母本/种公按本次待标注蛋+本号过滤', () => {
  const state = { ...batchState(), birthLog: [] };
  openPending(state);
  expect(screen.getByTestId('pending-pair-empty-home')).toHaveTextContent('家园记录里没有能生出右侧这些蛋的配对');
  expect(screen.getByTestId('pending-manual-pair')).toHaveTextContent('手动指定父母');

  fireEvent.click(screen.getByTestId('pending-manual-pair'));
  const optionIds = () => screen.getAllByTestId('pending-parent-option').map((item) => item.getAttribute('data-parent-id'));
  expect(optionIds()).toEqual(['m3']);
  expect(optionIds()).not.toContain('m1');
  expect(optionIds()).not.toContain('u1');
  fireEvent.click(screen.getAllByTestId('pending-parent-option')[0]);
  expect(optionIds()).toEqual(['f1', 'f3']);
  expect(optionIds()).not.toContain('f2');
  expect(optionIds()).not.toContain('u1');
});

test('AC-B14：手动配对卡只在能孵出右列待标注蛋时显示，不置灰', () => {
  render(<Harness initial={batchState()} parentPool={batchPool} manualPairs={[manualRecord('bad', 'm1', 'f3', 3001), manualRecord('good')]} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  const pairs = screen.getAllByTestId('pending-pair');
  expect(pairs.some((pair) => pair.getAttribute('data-pair-key') === 'manual:good')).toBe(true);
  expect(pairs.some((pair) => pair.getAttribute('data-pair-key') === 'manual:bad')).toBe(false);
});

test('2026-12-19 待标注家园配对卡：绿窝记录显示「绿窝」标签；普窝不显示', () => {
  const greenState: EggWorkflowState = {
    ...batchState(),
    birthLog: [record('green-pair', parentsOf(
      parent('green-m', 3002, { academy: true, nestName: '学院小窝' }),
      [parent('green-f', 3002, { academy: false, nestName: '普通小窝' })],
    ), { greenNest: true })],
  };
  openPending(greenState);
  const pair = screen.getByTestId('pending-pair');
  expect(within(pair).getByTestId('pending-pair-green-nest')).toHaveTextContent('绿窝');
});

test('2026-12-19 待标注家园配对卡：普窝/多父混窝不显示绿窝', () => {
  const plainState: EggWorkflowState = {
    ...batchState(),
    birthLog: [record('plain-pair', parentsOf(
      parent('plain-m', 3002, { academy: false, nestName: '普通小窝' }),
      [parent('plain-f', 3002, { academy: false, nestName: '普通小窝' })],
    ), { greenNest: false })],
  };
  openPending(plainState);
  expect(screen.queryByTestId('pending-pair-green-nest')).toBeNull();

  // 同一对父母多个父本时，一只是学院小窝、其它不是 → 混窝，仍按 candidatePairsOf 的 false 不显示。
  cleanup();
  const mixedState: EggWorkflowState = {
    ...batchState(),
    birthLog: [record('mixed-pair', parentsOf(
      parent('mixed-m', 3002, { academy: true, nestName: '学院小窝' }),
      [
        parent('mixed-f1', 3002, { academy: false, nestName: '普通小窝' }),
        parent('mixed-f2', 3002, { academy: true, nestName: '学院小窝' }),
      ],
    ))],
  };
  openPending(mixedState);
  expect(screen.queryByTestId('pending-pair-green-nest')).toBeNull();
});

test('2026-12-19 家园记录旧配对只有 record.greenNest/mother academy 时也显示绿窝', () => {
  const academyState: EggWorkflowState = {
    ...batchState(),
    birthLog: [record('academy-only', parentsOf(
      parent('academy-m', 3002, { academy: true, nestName: '学院小窝' }),
      [parent('academy-f', 3002)],
    ))],
  };
  openPending(academyState);
  expect(screen.getByTestId('pending-pair-green-nest')).toHaveTextContent('绿窝');
});

test('2026-12-19 家园配对父母卡高/重：有 heightPercent/weightPercent 显示百分比，旧记录无字段仍为 —', () => {
  const richState: EggWorkflowState = {
    ...batchState(),
    birthLog: [record('stat-pair', parentsOf(
      parent('stat-m', 3002, { heightPercent: 100, weightPercent: 88.5 }),
      [parent('stat-f', 3002, { heightPercent: 77.5, weightPercent: 66 })],
    ))],
  };
  openPending(richState);
  const cards = screen.getAllByTestId('pending-parent-card');
  expect(cards[0]).toHaveTextContent('婉转声 / 高100% / 重88.5%');
  expect(cards[1]).toHaveTextContent('婉转声 / 高77.5% / 重66%');
  expect(cards[0]).not.toHaveTextContent('高—');
  expect(cards[0]).not.toHaveTextContent('重—');

  cleanup();
  const oldState: EggWorkflowState = {
    ...batchState(),
    birthLog: [record('old-stat-pair', parentsOf(
      parent('old-stat-m', 3002),
      [parent('old-stat-f', 3004)],
    ))],
  };
  openPending(oldState);
  const oldCards = screen.getAllByTestId('pending-parent-card');
  expect(oldCards[0]).toHaveTextContent('高—');
  expect(oldCards[0]).toHaveTextContent('重—');
});

test('2026-12-19 家园配对父母卡：parentPool 命中但缺高/重时保留 fallback 的高/重与名字', () => {
  const fallbackPool: ParentPoolPet[] = batchPool.map((pet) => (
    pet.id === 'm3' || pet.id === 'f1'
      ? { ...pet, name: '', heightPercent: undefined, weightPercent: undefined }
      : pet
  ));
  const state: EggWorkflowState = {
    ...batchState(),
    birthLog: [record('fallback-stats', parentsOf(
      parent('m3', 3002, { name: '记录母名', heightPercent: 91, weightPercent: 82 }),
      [parent('f1', 3002, { name: '记录父名', heightPercent: 73, weightPercent: 64 })],
    ))],
  };
  openPending(state, fallbackPool);
  const cards = screen.getAllByTestId('pending-parent-card');
  expect(cards[0]).toHaveTextContent('记录母名');
  expect(cards[0]).toHaveTextContent('高91%');
  expect(cards[0]).toHaveTextContent('重82%');
  expect(cards[1]).toHaveTextContent('记录父名');
  expect(cards[1]).toHaveTextContent('高73%');
  expect(cards[1]).toHaveTextContent('重64%');
});

test('2026-12-19 家园旧 taken + 新 open 同父母合并后，待标注配对卡显示高重与绿窝', () => {
  const oldParents = parentsOf(
    parent('merge-m', 3002, { name: '', heightPercent: undefined, weightPercent: undefined }),
    [parent('merge-f', 3002, { name: '', heightPercent: undefined, weightPercent: undefined })],
  );
  const newParents = parentsOf(
    parent('merge-m', 3002, { name: '甜田螺', heightPercent: 100, weightPercent: 99.42 }),
    [parent('merge-f', 3002, { name: '克莱因龙', heightPercent: 100, weightPercent: 98.45 })],
  );
  const state: EggWorkflowState = {
    ...batchState(),
    eggs: [egg('p1', { eggGameId: 3002 })],
    birthLog: [
      record('old-taken', oldParents, { takenAt: 2000, firstSeenAt: 1000 }),
      record('new-open', newParents, { takenAt: undefined, firstSeenAt: 3000, lastConfirmedAt: 3000, greenNest: true }),
    ],
  };
  openPending(state);
  const pair = screen.getByTestId('pending-pair');
  expect(within(pair).getByTestId('pending-pair-green-nest')).toHaveTextContent('绿窝');
  const cards = within(pair).getAllByTestId('pending-parent-card');
  expect(cards[0]).toHaveTextContent('甜田螺');
  expect(cards[0]).toHaveTextContent('高100%');
  expect(cards[0]).toHaveTextContent('重99.42%');
  expect(cards[0]).not.toHaveTextContent('高—');
  expect(cards[0]).not.toHaveTextContent('重—');
  expect(cards[1]).toHaveTextContent('克莱因龙');
  expect(cards[1]).toHaveTextContent('高100%');
  expect(cards[1]).toHaveTextContent('重98.45%');
});

test('2026-12-19 选择亲本：选中种公后不再重复「种公 ♂」，卡片与清除按钮结构与母本一致', () => {
  openPending();
  fireEvent.click(screen.getByTestId('pending-manual-pair'));
  fireEvent.click(screen.getAllByTestId('pending-parent-option')[0]);
  fireEvent.click(screen.getAllByTestId('pending-parent-option')[0]);
  const picked = screen.getByTestId('pending-picked-father');
  expect(within(picked).getAllByText('种公 ♂')).toHaveLength(1);
  const selected = screen.getByTestId('pending-selected-father-card');
  expect(within(selected).queryByText('种公 ♂')).toBeNull();
  expect(within(selected).getByTestId('pending-parent-card')).toBeInTheDocument();
  expect(within(selected).getByTestId('pending-clear-father')).toBeInTheDocument();
  const cardRing = selected.firstElementChild as HTMLElement;
  expect(cardRing.className).toContain('rounded-xl');
  expect(cardRing.className).toContain('ring-2');
  expect(within(cardRing).queryByTestId('pending-clear-father')).toBeNull();
  expect(cardRing.nextElementSibling).toBe(within(selected).getByTestId('pending-clear-father'));
});

test('AC-B4 / B6：确认手动父母→带〔手动〕卡并随服务端保存；刷新重挂仍在', async () => {
  const saved: ManualPairRecord[] = [];
  const view = render(<ManualPairsHarness initial={batchState()} serverSave={(_, record) => saved.push(record)} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  fireEvent.click(screen.getByTestId('pending-manual-pair'));
  fireEvent.click(screen.getAllByTestId('pending-parent-option')[0]);
  fireEvent.click(screen.getAllByTestId('pending-parent-option')[0]);
  fireEvent.click(screen.getByTestId('pending-confirm-pair'));
  expect(saved).toHaveLength(1);
  expect(saved[0].motherPetId).toBe('m3');
  expect(saved[0].fatherPetId).toBe('f1');
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toHaveTextContent('已添加手动配对'));
  expect(screen.getByTestId('pending-notice')).not.toHaveTextContent('随账号同步');
  const manual = screen.getAllByTestId('pending-pair').find((pair) => pair.getAttribute('data-pair-source') === 'manual');
  expect(manual).toBeTruthy();
  expect(manual).toHaveTextContent('〔手动〕');
  view.unmount();

  // 刷新：使用服务端已保存的 manual_pairs 重新挂载
  render(<Harness initial={batchState()} parentPool={batchPool} manualPairs={saved} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  expect(screen.getAllByTestId('pending-pair').some((pair) => pair.getAttribute('data-pair-source') === 'manual')).toBe(true);
});

test('AC-B5：选中配对 + 勾 3 颗 + 完成→写入父母与推算值并从待标注消失', () => {
  let latest: EggWorkflowState = batchState();
  render(<Harness initial={latest} parentPool={batchPool} onChange={(next) => { latest = next; }} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  const homePair = screen.getAllByTestId('pending-pair').find((pair) => pair.getAttribute('data-pair-source') === 'home')!;
  fireEvent.click(homePair);
  for (const card of screen.getAllByTestId('pending-egg')) {
    fireEvent.click(within(card).getByTestId('egg-stock-card'));
  }
  expect(screen.getByTestId('pending-selected-pair')).not.toHaveTextContent('未选父母');
  expect(screen.getByTestId('pending-footer')).toHaveTextContent('已选 3 颗');
  fireEvent.click(screen.getByTestId('pending-finish'));
  for (const id of ['p1', 'p2', 'p3']) {
    const result = latest.eggs.find((item) => item.id === id);
    expect(result?.parents?.mother?.id).toBe('monkey-m');
    expect(result?.labelSource).toBe('manual');
    expect(result && eggTradability(result)).toBe('listable');
  }
  expect(screen.queryByTestId('pending-egg')).toBeNull();
  expect(screen.getByTestId('pending-notice')).toHaveTextContent('已标注 3 颗');
});

test('AC-B8：取消选择后底部恢复已选 0 颗', () => {
  openPending();
  const eggBox = screen.getAllByTestId('pending-egg')[0];
  const card = within(eggBox).getByTestId('egg-stock-card');
  fireEvent.click(card);
  expect(screen.getByTestId('pending-footer')).toHaveTextContent('已选 1 颗');
  fireEvent.click(screen.getByTestId('pending-clear-selection'));
  expect(screen.getByTestId('pending-footer')).toHaveTextContent('已选 0 颗');
  expect(eggBox).toHaveAttribute('data-selected', 'false');
  expect(card).toHaveAttribute('aria-pressed', 'false');
});

test('2026-12-19 待标注无复选框：点蛋卡切换选中/取消，详情入口独立打开蛋详情', () => {
  openPending();
  const eggBox = screen.getAllByTestId('pending-egg')[0];
  const card = within(eggBox).getByTestId('egg-stock-card');
  expect(screen.queryByTestId('pending-egg-select')).toBeNull();
  for (const box of screen.getAllByTestId('pending-egg')) {
    expect(within(box).queryByTestId('pending-egg-select')).toBeNull();
    expect(within(box).queryByText('✓')).toBeNull();
    expect(within(box).queryByText('选择')).toBeNull();
    expect(within(box).queryByText('已选')).toBeNull();
  }
  expect(eggBox.className).not.toContain('border');
  expect(eggBox.className).not.toContain('bg-white');
  expect(eggBox.className.split(/\s+/)).not.toContain('p-1');
  expect(card.className).not.toContain('ring-2');
  expect(card).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByTestId('pending-footer')).toHaveTextContent('已选 0 颗');

  fireEvent.click(card);
  expect(eggBox).toHaveAttribute('data-selected', 'true');
  expect(card).toHaveAttribute('aria-pressed', 'true');
  expect(card.className).toContain('ring-2');
  expect(card.className).toContain('ring-rose-400');
  expect(screen.getByTestId('pending-footer')).toHaveTextContent('已选 1 颗');
  expect(screen.queryByTestId('egg-detail')).toBeNull();

  fireEvent.click(card);
  expect(eggBox).toHaveAttribute('data-selected', 'false');
  expect(card).toHaveAttribute('aria-pressed', 'false');
  expect(card.className).not.toContain('ring-2');
  expect(screen.getByTestId('pending-footer')).toHaveTextContent('已选 0 颗');

  fireEvent.click(card);
  fireEvent.click(within(eggBox).getByTestId('pending-egg-detail'));
  expect(screen.getByTestId('egg-detail')).toBeInTheDocument();
  expect(eggBox).toHaveAttribute('data-selected', 'true');
  expect(card).toHaveAttribute('aria-pressed', 'true');
});

test('2026-12-19 候选配对卡再点取消选中，另一张可切换，不影响勾选蛋', () => {
  openPending();
  const [first, second] = screen.getAllByTestId('pending-pair');
  expect(first).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(first);
  expect(first).toHaveAttribute('aria-pressed', 'true');
  expect(first.className).toContain('border-rose-400');
  expect(first.className).toContain('ring-2');
  expect(screen.getByTestId('pending-selected-pair')).not.toHaveTextContent('未选父母');

  fireEvent.click(within(screen.getAllByTestId('pending-egg')[0]).getByTestId('egg-stock-card'));
  expect(screen.getByTestId('pending-footer')).toHaveTextContent('已选 1 颗');

  fireEvent.click(first);
  expect(first).toHaveAttribute('aria-pressed', 'false');
  expect(first.className).not.toContain('border-rose-400');
  expect(first.className).not.toContain('ring-2');
  expect(screen.getByTestId('pending-selected-pair')).toHaveTextContent('未选父母');
  expect(screen.getByTestId('pending-footer')).toHaveTextContent('已选 1 颗');

  fireEvent.click(second);
  expect(second).toHaveAttribute('aria-pressed', 'true');
  expect(first).toHaveAttribute('aria-pressed', 'false');
  fireEvent.keyDown(second, { key: 'Enter' });
  expect(second).toHaveAttribute('aria-pressed', 'false');
  fireEvent.keyDown(second, { key: ' ' });
  expect(second).toHaveAttribute('aria-pressed', 'true');
  fireEvent.keyDown(second, { key: ' ' });
  expect(second).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByTestId('pending-footer')).toHaveTextContent('已选 1 颗');
});

test('2026-12-19 pending-footer 常驻：sticky 到视口底部，白底分隔阴影，列表留底部空间', () => {
  openPending();
  const footer = screen.getByTestId('pending-footer');
  expect(footer.className).toContain('sticky');
  expect(footer.className).toContain('bottom-0');
  expect(footer.className).toContain('z-30');
  expect(footer.className).toContain('bg-white/95');
  expect(footer.className).toContain('border-t');
  expect(footer.className).toContain('shadow-');
  expect(footer.style.paddingBottom).toContain('safe-area-inset-bottom');
  expect(screen.getByTestId('pending-egg-grid').className).toContain('pb-16');
  expect(screen.getByTestId('pending-page').querySelectorAll('[data-testid="pending-footer"]')).toHaveLength(1);
});

test('2026-12-19 待标注排序：同物种的蛋连续相邻，渲染顺序稳定', () => {
  const state: EggWorkflowState = {
    ...batchState(),
    eggs: [
      egg('monkey-1', { eggGameId: 3002 }),
      egg('sword-1', { eggGameId: 3001 }),
      egg('stone-1', { eggGameId: 3004 }),
      egg('sword-2', { eggGameId: 3001 }),
      egg('monkey-2', { eggGameId: 3002 }),
      egg('stone-2', { eggGameId: 3004 }),
    ],
  };
  openPending(state);
  const ids = screen.getAllByTestId('pending-egg').map((card) => card.getAttribute('data-egg-id'));
  expect(ids).toEqual(['sword-1', 'sword-2', 'monkey-1', 'monkey-2', 'stone-1', 'stone-2']);
  const speciesSequence = ids.map((id) => state.eggs.find((item) => item.id === id)?.eggGameId);
  expect(speciesSequence).toEqual([3001, 3001, 3002, 3002, 3004, 3004]);
});

test('AC-B12 / B10：串窝蛋单独区、不可勾，不混进候选配对', () => {
  const state = batchState();
  state.eggs.push(egg('cw', { eggGameId: 3002, chuanwo: true }));
  openPending(state);
  const chuanwo = screen.getByTestId('pending-chuanwo');
  expect(within(chuanwo).getAllByTestId('pending-chuanwo-egg')).toHaveLength(1);
  expect(within(chuanwo).queryByTestId('pending-egg-select')).toBeNull();
  expect(screen.queryByTestId('pending-egg-select')).toBeNull();
  expect(screen.getAllByTestId('pending-egg')).toHaveLength(3);
  expect(screen.getAllByTestId('pending-egg').some((card) => card.getAttribute('data-egg-id') === 'cw')).toBe(false);
});

test('AC-B13：勾了与所选父母不符的蛋→提交前弹 N 颗推算不符提醒，确认后才写入', () => {
  let latest: EggWorkflowState = batchState();
  latest = { ...latest, eggs: [...latest.eggs, egg('wrong', { eggGameId: 3001 })] };
  render(<Harness initial={latest} parentPool={batchPool} onChange={(next) => { latest = next; }} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  fireEvent.click(screen.getAllByTestId('pending-pair').find((pair) => pair.getAttribute('data-pair-source') === 'home')!);
  fireEvent.click(within(screen.getAllByTestId('pending-egg').find((card) => card.getAttribute('data-egg-id') === 'wrong')!).getByTestId('egg-stock-card'));
  fireEvent.click(within(screen.getAllByTestId('pending-egg').find((card) => card.getAttribute('data-egg-id') === 'p1')!).getByTestId('egg-stock-card'));
  fireEvent.click(screen.getByTestId('pending-finish'));
  expect(screen.getByTestId('pending-mismatch-confirm')).toBeInTheDocument();
  expect(screen.getByTestId('pending-mismatch-confirm')).toHaveTextContent('其中 1 颗');
  expect(screen.getByTestId('pending-mismatch-list')).toHaveTextContent('蛋名与母本物种不一致');
  expect(screen.getByTestId('pending-mismatch-submit')).toHaveTextContent('仍然提交 2 颗');
  expect(latest.eggs.find((item) => item.id === 'wrong')?.parents).toBeUndefined();
  fireEvent.click(screen.getByTestId('pending-mismatch-submit'));
  expect(latest.eggs.find((item) => item.id === 'wrong')?.parents?.mother?.id).toBe('monkey-m');
  expect(latest.eggs.find((item) => item.id === 'p1')?.parents?.mother?.id).toBe('monkey-m');
});

test('AC-B7 / B9：别号、已上架、特殊不进待标注；2026-12-18：自产带父母但未完整标注仍进待标注，完整系统蛋不进', () => {
  const state = batchState();
  state.eggs.push(
    egg('other-account', { accountId: 'B', gameAccountKey: 'uid:2' }),
    egg('listed-egg', { listed: true }),
    egg('special-egg', { kind: 'special' }),
    egg('self-with-parents', { parents: parentsOf(parent('m1', 3002), [parent('f1', 3004)]), provenance: 'self-bred' }),
    egg('self-complete', {
      parents: parentsOf(parent('m1', 3002), [parent('f1', 3004)]), provenance: 'self-bred',
      nature: '平和', body: '大块头', voice: '婉转声',
      labelSource: 'system', confidence: 'system',
    }),
  );
  openPending(state);
  const ids = screen.getAllByTestId('pending-egg').map((card) => card.getAttribute('data-egg-id'));
  expect(ids).toContain('self-with-parents');
  for (const excluded of ['other-account', 'listed-egg', 'special-egg', 'self-complete']) {
    expect(ids).not.toContain(excluded);
  }
});

test('2026-12-18：系统标注完整卡面不再「待标注」/不在待标注页；系统标注不完整卡面待标注且进待标注页', () => {
  const initial = stateS1();
  const parents = parentsOf(parent('sys-m', 3001), [parent('sys-f', 3004)]);
  initial.eggs.push(
    egg('sys-complete', {
      eggGameId: 3001, nature: '平和', body: '大块头', voice: '婉转声',
      labelSource: 'system', confidence: 'system', parents,
    }),
    egg('sys-incomplete', {
      eggGameId: 3001, nature: '平和', body: 'unknown', voice: 'unknown',
      labelSource: 'system', confidence: 'system', parents,
    }),
  );
  renderPage(initial);
  const completeCard = cardOf('sys-complete');
  expect(within(completeCard).getByTestId('egg-card-status')).toHaveAttribute('data-tradable', 'unlisted');
  expect(within(completeCard).getByTestId('egg-card-status')).toHaveTextContent('未上架');
  const incompleteCard = cardOf('sys-incomplete');
  expect(within(incompleteCard).getByTestId('egg-card-status')).toHaveAttribute('data-tradable', 'pending');
  expect(within(incompleteCard).getByTestId('egg-card-status')).toHaveTextContent('待标注');

  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  const pendingIds = screen.getAllByTestId('pending-egg').map((card) => card.getAttribute('data-egg-id'));
  expect(pendingIds).toContain('sys-incomplete');
  expect(pendingIds).not.toContain('sys-complete');
});

/* ─────────── 2026-12-18：换蛋入口页签 / 排序 / 搜索 / 孵化蛋 ─────────── */

test('换蛋入口隐藏「生蛋记录」页签且页签单行；家园入口仍保留生蛋记录', () => {
  const first = render(<Harness initial={stateS1()} hideBirthTab />);
  const tabs = screen.getByTestId('egg-store-tabs');
  expect(tabs.className).toContain('flex-nowrap');
  expect(tabs.className).not.toContain('flex-wrap');
  expect(screen.queryByTestId('egg-store-tab-birth')).toBeNull();
  expect(screen.getByTestId('egg-store-tab-stock-all')).toBeTruthy();
  expect(screen.getByTestId('egg-store-tab-pending')).toBeTruthy();
  first.unmount();

  render(<Harness initial={stateS1()} />);
  expect(screen.getByTestId('egg-store-tab-birth')).toHaveTextContent('生蛋记录');
  expect(screen.getByTestId('egg-store-tabs').className).toContain('flex-nowrap');
});

test('蛋仓排序 UI：默认品质升序；点品质切换降序；点获取时间切时间升序、再点降序', () => {
  const state: EggWorkflowState = {
    ...emptyEggWorkflow(),
    eggs: [
      egg('activity-1', {
        eggGameId: 3001, provenance: 'external', kind: 'special', specialCategory: 'activity',
        obtainedAt: '2026-12-03T00:00:00.000Z',
      }),
      egg('shiny-1', {
        eggGameId: 3002, provenance: 'external', kind: 'shiny', specialCategory: 'shiny',
        obtainedAt: '2026-12-02T00:00:00.000Z',
      }),
      egg('boss-1', {
        eggGameId: 3003, provenance: 'external', kind: 'special', specialCategory: 'boss',
        obtainedAt: '2026-12-01T00:00:00.000Z',
      }),
      egg('special-1', {
        eggGameId: 3004, provenance: 'external', kind: 'special', specialCategory: 'special',
        obtainedAt: '2026-12-04T00:00:00.000Z',
      }),
      egg('ordinary-1', {
        eggGameId: 3001, provenance: 'self-bred', kind: 'ordinary',
        obtainedAt: '2026-12-05T00:00:00.000Z',
      }),
    ],
  };
  renderPage(state);
  const order = () => screen.getAllByTestId('egg-stock-card').map((card) => card.getAttribute('data-egg-id'));

  const quality = screen.getByTestId('egg-stock-sort-quality');
  const time = screen.getByTestId('egg-stock-sort-time');
  expect(quality).toHaveAttribute('aria-pressed', 'true');
  expect(quality).toHaveAttribute('data-sort-dir', 'asc');
  expect(time).toHaveAttribute('aria-pressed', 'false');
  // 默认品质升序：活动蛋 → 异色蛋 → 首领蛋 → 珍贵精灵蛋（特殊）→ 普通蛋（可交易）；同档图鉴编号升序。
  expect(order()).toEqual(['activity-1', 'shiny-1', 'boss-1', 'special-1', 'ordinary-1']);

  fireEvent.click(quality);
  expect(quality).toHaveAttribute('data-sort-dir', 'desc');
  expect(order()).toEqual(['ordinary-1', 'special-1', 'boss-1', 'shiny-1', 'activity-1']);

  fireEvent.click(time);
  expect(time).toHaveAttribute('aria-pressed', 'true');
  expect(time).toHaveAttribute('data-sort-dir', 'asc');
  expect(quality).toHaveAttribute('aria-pressed', 'false');
  // 获取时间升序：12-01 首领 → 12-02 异色 → 12-03 活动 → 12-04 特殊 → 12-05 普通。
  expect(order()).toEqual(['boss-1', 'shiny-1', 'activity-1', 'special-1', 'ordinary-1']);

  fireEvent.click(time);
  expect(time).toHaveAttribute('data-sort-dir', 'desc');
  expect(order()).toEqual(['ordinary-1', 'special-1', 'activity-1', 'shiny-1', 'boss-1']);
});

test('折叠分组时组内子卡顺序也跟着排序（时间降序）', () => {
  const state: EggWorkflowState = {
    ...emptyEggWorkflow(),
    eggs: [
      egg('a-late', { eggGameId: 3001, provenance: 'self-bred', obtainedAt: '2026-12-05T00:00:00.000Z' }),
      egg('a-early', { eggGameId: 3001, provenance: 'self-bred', obtainedAt: '2026-12-01T00:00:00.000Z' }),
      egg('b-mid', { eggGameId: 3002, provenance: 'self-bred', obtainedAt: '2026-12-03T00:00:00.000Z' }),
    ],
  };
  renderPage(state);
  fireEvent.click(screen.getByTestId('egg-stock-tools-toggle'));
  fireEvent.click(screen.getByTestId('egg-stock-sort-time'));
  fireEvent.click(screen.getByTestId('egg-stock-sort-time'));
  expect(screen.getByTestId('egg-stock-sort-time')).toHaveAttribute('data-sort-dir', 'desc');
  fireEvent.click(screen.getByTestId('egg-stock-group'));
  expect(screen.getAllByTestId('egg-stock-card').map((card) => card.getAttribute('data-egg-id')))
    .toEqual(['a-late', 'a-early', 'b-mid']);
});

test('2026-12-18：搜索「钨丝贝贝」命中 1 颗；孵化中的蛋不出现', () => {
  const state: EggWorkflowState = {
    ...emptyEggWorkflow(),
    eggs: [
      egg('wusi', { eggGameId: 3733, provenance: 'external', kind: 'special', specialCategory: 'activity' }),
      egg('other', { eggGameId: 3001 }),
      egg('incubating', {
        eggGameId: 3733, provenance: 'external', kind: 'special', specialCategory: 'activity',
        incubating: true, hatchRemainingSeconds: 86085, incubatorPlacedAt: 1797433002,
      }),
    ],
  };
  renderPage(state);
  expect(screen.getAllByTestId('egg-stock-card')).toHaveLength(2);
  fireEvent.change(screen.getByLabelText('搜索蛋名'), { target: { value: '钨丝贝贝' } });
  const cards = screen.getAllByTestId('egg-stock-card');
  expect(cards).toHaveLength(1);
  expect(cards[0]).toHaveAttribute('data-egg-id', 'wusi');
});

/* ─────────── 2026-12-19 父母本个体值（H 档 UI 修复） ─────────── */

const bonusPairPool: ParentPoolPet[] = [
  {
    id: 'x-m', gameId: 3002, name: '池母', gender: '母', nature: '平和', body: '大块头', voice: '婉转声',
    voiceDb: 100, heightPercent: 100, weightPercent: 100,
    individualBonuses: [{ name: '生命', value: 8 }, { name: '物攻', value: 9 }],
  },
  {
    id: 'x-f1', gameId: 3004, name: '池父一', gender: '公', nature: '平和', body: '大块头', voice: '婉转声',
    voiceDb: 96, heightPercent: 80, weightPercent: 90,
    individualBonuses: [{ name: '速度', value: 10 }],
  },
  {
    id: 'x-f2', gameId: 3002, name: '池父二', gender: '公', nature: '平和', body: '大块头', voice: '婉转声',
    voiceDb: 88, heightPercent: 70, weightPercent: 60,
    individualBonuses: [{ name: '物防', value: 7 }],
  },
];

const bonusDetailPool: ParentPoolPet[] = parentPoolFixture.map((pet) => (
  pet.id === 'm3'
    ? {
        ...pet,
        individualBonuses: [{ name: '生命', value: 8 }, { name: '物攻', value: 9 }],
      }
    : pet.id === 'f1'
      ? { ...pet, individualBonuses: [{ name: '速度', value: 10 }] }
      : pet
));

test('AC-1 / AC-3：待标注家园配对保存时按 id 补父母 individualBonuses 与缺项/高重，写回后详情可见', () => {
  const state: EggWorkflowState = {
    ...batchState(),
    birthLog: [record('home-bonus', parentsOf(
      parent('x-m', 3002, { name: '', nature: '平和', body: '大块头', voice: '婉转声', heightPercent: 66.6, weightPercent: 77.7 }),
      [parent('x-f1', 3004, { name: '', nature: '平和', body: '大块头', voice: '婉转声' })],
    ))],
  };
  let latest: EggWorkflowState | null = null;
  render(<Harness initial={state} parentPool={bonusPairPool} onChange={(next) => { latest = next; }} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  fireEvent.click(screen.getByTestId('pending-pair'));
  fireEvent.click(within(screen.getAllByTestId('pending-egg')[0]).getByTestId('egg-stock-card'));
  fireEvent.click(screen.getByTestId('pending-finish'));
  expect(latest).not.toBeNull();
  const saved = latest!.eggs.find((item) => item.id === 'p1')!;
  const mother = saved.parents?.mother;
  const father = saved.parents?.fathers?.[0];
  expect(mother?.id).toBe('x-m');
  expect(mother?.name).toBe('池母');
  expect(mother?.voiceDb).toBe(100);
  expect(mother?.heightPercent).toBe(66.6);
  expect(mother?.weightPercent).toBe(77.7);
  expect(mother?.individualBonuses).toEqual([{ name: '生命', value: 8 }, { name: '物攻', value: 9 }]);
  expect(father?.id).toBe('x-f1');
  expect(father?.name).toBe('池父一');
  expect(father?.voiceDb).toBe(96);
  expect(father?.heightPercent).toBe(80);
  expect(father?.weightPercent).toBe(90);
  expect(father?.individualBonuses).toEqual([{ name: '速度', value: 10 }]);
  expect('listed' in (mother ?? {})).toBe(false);
  expect('status' in (mother ?? {})).toBe(false);
  expect(saved.nature).toBe('平和');
  expect(saved.body).toBe('大块头');
  expect(saved.voice).toBe('婉转声');
  expect(saved.labelSource).toBe('manual');

  cleanup();
  render(<Harness initial={latest!} parentPool={bonusPairPool} initialSelectedId="p1" />);
  const cards = screen.getAllByTestId('egg-detail-parent');
  expect(within(cards[0]).getByTestId('breed-pet-stat-0')).toHaveTextContent('生命+8');
  expect(within(cards[1]).getByTestId('breed-pet-stat-0')).toHaveTextContent('速度+10');
});

test('AC-4：多个父本逐个按 id 补个体值；pool 无匹配父母时不伪造', () => {
  const state: EggWorkflowState = {
    ...batchState(),
    birthLog: [record('home-multi-fathers', parentsOf(
      parent('x-m', 3002, { name: '', heightPercent: undefined, weightPercent: undefined }),
      [parent('x-f1', 3004, { name: '' }), parent('x-f2', 3002, { name: '' })],
    ))],
  };
  let latest: EggWorkflowState | null = null;
  render(<Harness initial={state} parentPool={bonusPairPool} onChange={(next) => { latest = next; }} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  fireEvent.click(screen.getByTestId('pending-pair'));
  fireEvent.click(within(screen.getAllByTestId('pending-egg')[0]).getByTestId('egg-stock-card'));
  fireEvent.click(screen.getByTestId('pending-finish'));
  const savedFathers = latest!.eggs.find((item) => item.id === 'p1')!.parents?.fathers ?? [];
  expect(savedFathers.map((item) => item.id)).toEqual(['x-f1', 'x-f2']);
  expect(savedFathers[0].individualBonuses).toEqual([{ name: '速度', value: 10 }]);
  expect(savedFathers[1].individualBonuses).toEqual([{ name: '物防', value: 7 }]);

  cleanup();
  let noPoolLatest: EggWorkflowState | null = null;
  const noMatch: EggWorkflowState = {
    ...batchState(),
    birthLog: [record('home-no-pool', parentsOf(
      parent('missing-m', 3002, { name: '无池母' }),
      [parent('missing-f', 3004, { name: '无池父' })],
    ))],
  };
  render(<Harness initial={noMatch} parentPool={[]} onChange={(next) => { noPoolLatest = next; }} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  fireEvent.click(screen.getByTestId('pending-pair'));
  fireEvent.click(within(screen.getAllByTestId('pending-egg')[0]).getByTestId('egg-stock-card'));
  fireEvent.click(screen.getByTestId('pending-finish'));
  const unmatched = noPoolLatest!.eggs.find((item) => item.id === 'p1')!;
  expect(unmatched.parents?.mother?.name).toBe('无池母');
  expect(unmatched.parents?.mother?.individualBonuses).toBeUndefined();
  expect(unmatched.parents?.fathers?.[0]?.individualBonuses).toBeUndefined();
});

test('AC-2 / AC-4：旧标注蛋详情用 parentPool 补个体值，已有个体值优先，无池仍显示 —，打开不触发 onChange', () => {
  const oldState = stateS1();
  const oldEgg = oldState.eggs.find((item) => item.id === 'annotated')!;
  oldEgg.parents = parentsOf(
    parent('m3', 3002, { name: '母三' }),
    [parent('f1', 3002, { name: '父一' })],
  );
  let changes = 0;
  render(<Harness initial={oldState} parentPool={bonusDetailPool} onChange={() => { changes += 1; }} />);
  fireEvent.click(cardOf('annotated'));
  const cards = screen.getAllByTestId('egg-detail-parent');
  expect(cards).toHaveLength(2);
  expect(within(cards[0]).getByTestId('breed-pet-stat-0')).toHaveTextContent('生命+8');
  expect(within(cards[0]).getByTestId('breed-pet-stat-1')).toHaveTextContent('物攻+9');
  expect(within(cards[1]).getByTestId('breed-pet-stat-0')).toHaveTextContent('速度+10');
  expect(screen.getByTestId('egg-detail-parents').querySelector('.grid-cols-2')).not.toBeNull();
  expect(changes).toBe(0);

  cleanup();
  const ownState = stateS1();
  const ownEgg = ownState.eggs.find((item) => item.id === 'annotated')!;
  ownEgg.parents = parentsOf(
    parent('m3', 3002, { name: '母三', individualBonuses: [{ name: '生命', value: 5 }] }),
    [parent('f1', 3002, { name: '父一', individualBonuses: [{ name: '速度', value: 4 }] })],
  );
  render(<Harness initial={ownState} parentPool={bonusDetailPool} />);
  fireEvent.click(cardOf('annotated'));
  const ownCards = screen.getAllByTestId('egg-detail-parent');
  expect(within(ownCards[0]).getByTestId('breed-pet-stat-0')).toHaveTextContent('生命+5');
  expect(within(ownCards[0]).queryByText('生命+8')).toBeNull();
  expect(within(ownCards[1]).getByTestId('breed-pet-stat-0')).toHaveTextContent('速度+4');
  expect(within(ownCards[1]).queryByText('速度+10')).toBeNull();

  cleanup();
  const noPoolState = stateS1();
  const noPoolEgg = noPoolState.eggs.find((item) => item.id === 'annotated')!;
  noPoolEgg.parents = parentsOf(
    parent('m3', 3002, { name: '母三' }),
    [parent('f1', 3002, { name: '父一' })],
  );
  render(<Harness initial={noPoolState} parentPool={[]} />);
  fireEvent.click(cardOf('annotated'));
  const noPoolCards = screen.getAllByTestId('egg-detail-parent');
  expect(within(noPoolCards[0]).getByTestId('breed-pet-stat-0')).toHaveTextContent('—');
  expect(within(noPoolCards[1]).getByTestId('breed-pet-stat-0')).toHaveTextContent('—');
});

test('AC-5：详情「标注此蛋」保存写回补全 parents（含 individualBonuses），保留 id/高重/绿窝/推断', () => {
  const state = stateS1();
  const annotated = state.eggs.find((item) => item.id === 'annotated')!;
  annotated.parents = parentsOf(
    parent('m3', 3002, { name: '母三', heightPercent: 66, weightPercent: 77 }),
    [parent('f1', 3002, { name: '父一' })],
  );
  let latest: EggWorkflowState | null = null;
  let changes = 0;
  render(<Harness initial={state} parentPool={bonusDetailPool} onChange={(next) => { latest = next; changes += 1; }} />);
  fireEvent.click(cardOf('annotated'));
  fireEvent.click(screen.getByTestId('egg-detail-label'));
  fireEvent.click(screen.getByTestId('egg-detail-label'));
  expect(changes).toBe(1);
  const saved = latest!.eggs.find((item) => item.id === 'annotated')!;
  expect(saved.parents?.mother?.id).toBe('m3');
  expect(saved.parents?.mother?.name).toBe('母三');
  expect(saved.parents?.mother?.heightPercent).toBe(66);
  expect(saved.parents?.mother?.weightPercent).toBe(77);
  expect(saved.parents?.mother?.individualBonuses).toEqual([{ name: '生命', value: 8 }, { name: '物攻', value: 9 }]);
  expect(saved.parents?.fathers?.[0]?.id).toBe('f1');
  expect(saved.parents?.fathers?.[0]?.individualBonuses).toEqual([{ name: '速度', value: 10 }]);
  expect(saved.nature).toBe('平和');
  expect(saved.body).toBe('大块头');
  expect(saved.voice).toBe('婉转声');
  expect(saved.greenNest).toBe(true);
});

test('AC-3：更换亲本确认保留 parentPool 父母的 individualBonuses 与父母 id', () => {
  const pickerPool = parentPoolFixture.map((pet) => (
    pet.id === 'm1'
      ? { ...pet, individualBonuses: [{ name: '生命', value: 6 }] }
      : pet.id === 'f1'
        ? { ...pet, individualBonuses: [{ name: '速度', value: 12 }] }
        : pet
  ));
  let latest: EggWorkflowState | null = null;
  render(<Harness initial={stateS1()} parentPool={pickerPool} onChange={(next) => { latest = next; }} />);
  fireEvent.click(cardOf('annotated'));
  fireEvent.click(screen.getByTestId('egg-detail-pick-parents'));
  fireEvent.click(screen.getAllByTestId('picker-mother-option').find((item) => item.getAttribute('data-parent-id') === 'm1')!);
  fireEvent.click(screen.getAllByTestId('picker-father-option').find((item) => item.getAttribute('data-parent-id') === 'f1')!);
  fireEvent.click(screen.getByTestId('picker-confirm'));
  const saved = latest!.eggs.find((item) => item.id === 'annotated')!;
  expect(saved.parents?.mother?.id).toBe('m1');
  expect(saved.parents?.mother?.individualBonuses).toEqual([{ name: '生命', value: 6 }]);
  expect(saved.parents?.fathers?.[0]?.id).toBe('f1');
  expect(saved.parents?.fathers?.[0]?.individualBonuses).toEqual([{ name: '速度', value: 12 }]);
  expect(screen.getByTestId('egg-detail')).toBeInTheDocument();
});

test('2026-12-19 真实 id 形态：parent.id 数字按 captureId 后缀匹配，保存补个体值且保留原 id，旧蛋详情同形态可显示', () => {
  const realIdPool: ParentPoolPet[] = [
    {
      id: 'capture_293143_69641', gameId: 3004, name: '布是石', gender: '母', nature: '平和', body: '大块头', voice: '婉转声',
      voiceDb: 100, heightPercent: 100, weightPercent: 100,
      individualBonuses: [{ name: '生命', value: 8 }],
    },
    {
      id: 'capture_293143_69638', gameId: 3004, name: '布是石', gender: '公', nature: '平和', body: '大块头', voice: '婉转声',
      voiceDb: 100, heightPercent: 100, weightPercent: 100,
      individualBonuses: [{ name: '速度', value: 10 }],
    },
  ];
  const state: EggWorkflowState = {
    ...batchState(),
    eggs: [egg('p1', { eggGameId: 3004 })],
    birthLog: [record('real-numeric-ids', parentsOf(
      parent('69641', 3004, { name: '布是石', nature: '平和', body: '大块头', voice: '婉转声' }),
      [parent('69638', 3004, { name: '布是石', nature: '平和', body: '大块头', voice: '婉转声' })],
    ))],
  };
  let latest: EggWorkflowState | null = null;
  render(<Harness initial={state} parentPool={realIdPool} onChange={(next) => { latest = next; }} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  fireEvent.click(screen.getByTestId('pending-pair'));
  fireEvent.click(within(screen.getAllByTestId('pending-egg')[0]).getByTestId('egg-stock-card'));
  fireEvent.click(screen.getByTestId('pending-finish'));
  const saved = latest!.eggs.find((item) => item.id === 'p1')!;
  expect(saved.parents?.mother?.id).toBe('69641');
  expect(saved.parents?.fathers?.[0]?.id).toBe('69638');
  expect(saved.parents?.mother?.id).not.toContain('capture_');
  expect(saved.parents?.fathers?.[0]?.id).not.toContain('capture_');
  expect(saved.parents?.mother?.individualBonuses).toEqual([{ name: '生命', value: 8 }]);
  expect(saved.parents?.fathers?.[0]?.individualBonuses).toEqual([{ name: '速度', value: 10 }]);
  expect(saved.parents?.mother?.heightPercent).toBe(100);
  expect(saved.parents?.fathers?.[0]?.weightPercent).toBe(100);

  cleanup();
  const oldState = stateS1();
  const oldEgg = oldState.eggs.find((item) => item.id === 'annotated')!;
  oldEgg.parents = parentsOf(
    parent('69641', 3004, { name: '布是石' }),
    [parent('69638', 3004, { name: '布是石' })],
  );
  render(<Harness initial={oldState} parentPool={realIdPool} initialSelectedId="annotated" />);
  const cards = screen.getAllByTestId('egg-detail-parent');
  expect(cards).toHaveLength(2);
  expect(cards[0]).toHaveAttribute('title', '编号 69641');
  expect(cards[1]).toHaveAttribute('title', '编号 69638');
  expect(within(cards[0]).getByTestId('breed-pet-stat-0')).toHaveTextContent('生命+8');
  expect(within(cards[1]).getByTestId('breed-pet-stat-0')).toHaveTextContent('速度+10');
});

test('2026-12-19 真实 id 匹配：多父逐个补、同后缀多候选按 gameId 区分，不覆盖已有 individualBonuses', () => {
  const pool: ParentPoolPet[] = [
    {
      id: 'capture_1_100', gameId: 3004, name: '同后缀本号母', gender: '母', nature: '平和', body: '大块头', voice: '婉转声',
      voiceDb: 100, heightPercent: 100, weightPercent: 100,
      individualBonuses: [{ name: '生命', value: 8 }],
    },
    {
      id: 'capture_2_100', gameId: 3002, name: '同后缀异号母', gender: '母', nature: '平和', body: '大块头', voice: '婉转声',
      individualBonuses: [{ name: '物攻', value: 99 }],
    },
    {
      id: 'capture_3_101', gameId: 3004, name: '父一', gender: '公', nature: '平和', body: '大块头', voice: '婉转声',
      individualBonuses: [{ name: '速度', value: 10 }],
    },
    {
      id: 'capture_4_102', gameId: 3004, name: '父二', gender: '公', nature: '平和', body: '大块头', voice: '婉转声',
      individualBonuses: [{ name: '物防', value: 7 }],
    },
  ];
  const state: EggWorkflowState = {
    ...batchState(),
    eggs: [egg('p1', { eggGameId: 3004 })],
    birthLog: [record('suffix-multi-father', parentsOf(
      parent('100', 3004, { name: '原始母名', individualBonuses: [{ name: '魔攻', value: 6 }] }),
      [parent('101', 3004, { name: '原始父一' }), parent('102', 3004, { name: '原始父二' })],
    ))],
  };
  let latest: EggWorkflowState | null = null;
  render(<Harness initial={state} parentPool={pool} onChange={(next) => { latest = next; }} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  fireEvent.click(screen.getByTestId('pending-pair'));
  fireEvent.click(within(screen.getAllByTestId('pending-egg')[0]).getByTestId('egg-stock-card'));
  fireEvent.click(screen.getByTestId('pending-finish'));
  const saved = latest!.eggs.find((item) => item.id === 'p1')!;
  expect(saved.parents?.mother?.id).toBe('100');
  expect(saved.parents?.mother?.individualBonuses).toEqual([{ name: '魔攻', value: 6 }]);
  expect(saved.parents?.fathers?.map((item) => item.id)).toEqual(['101', '102']);
  expect(saved.parents?.fathers?.[0]?.individualBonuses).toEqual([{ name: '速度', value: 10 }]);
  expect(saved.parents?.fathers?.[1]?.individualBonuses).toEqual([{ name: '物防', value: 7 }]);
});

test('2026-12-19 真实 id 匹配：同后缀且同 gameId 多候选不乱补；精确 id 原路径仍生效', () => {
  const pool: ParentPoolPet[] = [
    {
      id: 'capture_alpha_200', gameId: 3004, name: '母甲', gender: '母', nature: '平和', body: '大块头', voice: '婉转声',
      individualBonuses: [{ name: '生命', value: 8 }],
    },
    {
      id: 'capture_beta_200', gameId: 3004, name: '母乙', gender: '母', nature: '平和', body: '大块头', voice: '婉转声',
      individualBonuses: [{ name: '物攻', value: 9 }],
    },
    {
      id: '201', gameId: 3004, name: '精确父', gender: '公', nature: '平和', body: '大块头', voice: '婉转声',
      heightPercent: 81, weightPercent: 82,
      individualBonuses: [{ name: '速度', value: 12 }],
    },
  ];
  const state: EggWorkflowState = {
    ...batchState(),
    eggs: [egg('p1', { eggGameId: 3004 })],
    birthLog: [record('ambiguous-suffix', parentsOf(
      parent('200', 3004, { name: '原始母名' }),
      [parent('201', 3004, { name: '原始父名' })],
    ))],
  };
  let latest: EggWorkflowState | null = null;
  render(<Harness initial={state} parentPool={pool} onChange={(next) => { latest = next; }} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  fireEvent.click(screen.getByTestId('pending-pair'));
  fireEvent.click(within(screen.getAllByTestId('pending-egg')[0]).getByTestId('egg-stock-card'));
  fireEvent.click(screen.getByTestId('pending-finish'));
  const saved = latest!.eggs.find((item) => item.id === 'p1')!;
  expect(saved.parents?.mother?.id).toBe('200');
  expect(saved.parents?.mother?.name).toBe('原始母名');
  expect(saved.parents?.mother?.individualBonuses).toBeUndefined();
  expect(saved.parents?.fathers?.[0]?.id).toBe('201');
  expect(saved.parents?.fathers?.[0]?.name).toBe('原始父名');
  expect(saved.parents?.fathers?.[0]?.heightPercent).toBe(81);
  expect(saved.parents?.fathers?.[0]?.individualBonuses).toEqual([{ name: '速度', value: 12 }]);
});

/* ─────────── 2026-12-22 T-20261222-02：待标注满重/零重蛋父母配对 + 保留极端体型 ─────────── */

const extremeState = (
  eggBody: '满体重' | '零体重',
  parentBody: '大块头' | '小不点',
  withHomeRecord = true,
): EggWorkflowState => ({
  ...emptyEggWorkflow(),
  eggs: [egg('extreme-egg', { eggGameId: 3002, body: eggBody })],
  birthLog: withHomeRecord
    ? [record('extreme-r', parentsOf(
        parent('extreme-m', 3002, { body: parentBody }),
        [parent('extreme-f', 3004, { body: parentBody })],
      ))]
    : [],
});

const finishExtremeLabel = () => {
  const pair = screen.getAllByTestId('pending-pair').find((item) => item.getAttribute('data-pair-source') === 'home')!;
  expect(pair).toBeTruthy();
  expect(pair).toHaveTextContent('extreme-m');
  expect(pair).toHaveTextContent('extreme-f');
  fireEvent.click(pair);
  const card = screen.getAllByTestId('pending-egg').find((item) => item.getAttribute('data-egg-id') === 'extreme-egg')!;
  fireEvent.click(within(card).getByTestId('egg-stock-card'));
  fireEvent.click(screen.getByTestId('pending-finish'));
  expect(screen.queryByTestId('pending-mismatch-confirm')).toBeNull();
  expect(screen.getByTestId('pending-notice')).toHaveTextContent('已标注 1 颗');
};

test('AC-EXT-02/03：待标注满重蛋出现双大块头家园配对→完成→写入父母且仍为满体重', () => {
  let latest: EggWorkflowState = extremeState('满体重', '大块头');
  render(<Harness initial={latest} onChange={(next) => { latest = next; }} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  finishExtremeLabel();
  const result = latest.eggs.find((item) => item.id === 'extreme-egg')!;
  expect(result.parents?.mother?.id).toBe('extreme-m');
  expect(result.parents?.fathers?.map((item) => item.id)).toEqual(['extreme-f']);
  expect(result.body).toBe('满体重');
  expect(result.labelSource).toBe('manual');
  expect(screen.queryByTestId('pending-egg')).toBeNull();
});

test('AC-EXT-02/03：待标注零重蛋出现双小不点家园配对→完成→写入父母且仍为零体重', () => {
  let latest: EggWorkflowState = extremeState('零体重', '小不点');
  render(<Harness initial={latest} onChange={(next) => { latest = next; }} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  finishExtremeLabel();
  const result = latest.eggs.find((item) => item.id === 'extreme-egg')!;
  expect(result.parents?.mother?.id).toBe('extreme-m');
  expect(result.parents?.fathers?.map((item) => item.id)).toEqual(['extreme-f']);
  expect(result.body).toBe('零体重');
  expect(result.labelSource).toBe('manual');
});

test('AC-EXT-02 反向：小不点父母不配满重蛋、大块头父母不配零重蛋（候选为空）', () => {
  render(<Harness initial={extremeState('满体重', '小不点')} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  expect(screen.queryAllByTestId('pending-pair')).toHaveLength(0);
  expect(screen.getByTestId('pending-pair-empty-home')).toBeInTheDocument();
  cleanup();
  render(<Harness initial={extremeState('零体重', '大块头')} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  expect(screen.queryAllByTestId('pending-pair')).toHaveLength(0);
  expect(screen.getByTestId('pending-pair-empty-home')).toBeInTheDocument();
});

test('AC-EXT-02/03：满重蛋手动指定父母时只列双大块头候选，完成手动配对再标注仍保留满体重', async () => {
  const extremePool: ParentPoolPet[] = [
    { id: 'ext-m-big', gameId: 3002, name: '大块头母', gender: '母', nature: '平和', body: '大块头', voice: '婉转声', voiceDb: 100, heightPercent: 100, weightPercent: 100 },
    { id: 'ext-f-big', gameId: 3004, name: '大块头父', gender: '公', nature: '平和', body: '大块头', voice: '婉转声', voiceDb: 100, heightPercent: 100, weightPercent: 100 },
    { id: 'ext-m-small', gameId: 3002, name: '小不点母', gender: '母', nature: '平和', body: '小不点', voice: '婉转声' },
    { id: 'ext-f-small', gameId: 3004, name: '小不点父', gender: '公', nature: '平和', body: '小不点', voice: '婉转声' },
  ];
  let latest: EggWorkflowState = extremeState('满体重', '大块头', false);
  render(<Harness initial={latest} parentPool={extremePool} onChange={(next) => { latest = next; }} />);
  fireEvent.click(screen.getByTestId('egg-store-tab-pending'));
  expect(screen.queryAllByTestId('pending-pair')).toHaveLength(0);

  fireEvent.click(screen.getByTestId('pending-manual-pair'));
  const optionIds = () => screen.getAllByTestId('pending-parent-option').map((item) => item.getAttribute('data-parent-id'));
  expect(optionIds()).toEqual(['ext-m-big']);
  fireEvent.click(screen.getAllByTestId('pending-parent-option')[0]);
  expect(optionIds()).toEqual(['ext-f-big']);
  fireEvent.click(screen.getAllByTestId('pending-parent-option')[0]);
  fireEvent.click(screen.getByTestId('pending-confirm-pair'));
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toHaveTextContent('已添加手动配对'));

  const manual = screen.getAllByTestId('pending-pair').find((item) => item.getAttribute('data-pair-source') === 'manual')!;
  expect(manual).toBeTruthy();
  // 保存手动配对后页面已自动选中该配对卡，直接勾蛋完成即可。
  expect(manual).toHaveAttribute('aria-pressed', 'true');
  const card = screen.getAllByTestId('pending-egg').find((item) => item.getAttribute('data-egg-id') === 'extreme-egg')!;
  fireEvent.click(within(card).getByTestId('egg-stock-card'));
  fireEvent.click(screen.getByTestId('pending-finish'));
  expect(screen.queryByTestId('pending-mismatch-confirm')).toBeNull();
  const result = latest.eggs.find((item) => item.id === 'extreme-egg')!;
  expect(result.parents?.mother?.id).toBe('ext-m-big');
  expect(result.parents?.fathers?.map((item) => item.id)).toEqual(['ext-f-big']);
  expect(result.body).toBe('满体重');
  expect(result.labelSource).toBe('manual');
});

/* ─────────── T-20261226-07 活动蛋误标亲本：读取/展示保护（不动问题25奖牌推算） ─────────── */

test('T-20261226-07 A3/A8：旧规则误标的活动蛋打开详情不再显示亲本/系统标注，问题25蛋重推算体型奖牌保持', () => {
  const legacyParents = parentsOf(parent('legacy-m', 3004), [parent('legacy-f', 3002)]);
  const legacyActivity = specialEgg('legacy-activity', {
    specialCategory: 'activity',
    provenance: 'unknown',
    nature: '平和', body: '大块头', voice: '+100', greenNest: true,
    parents: legacyParents,
    labelSource: 'system', confidence: 'system',
    birthRecordId: 'r-legacy',
    weightGrams: 917,
  });
  renderSpecialPage({
    ...emptyEggWorkflow(),
    eggs: [legacyActivity],
    birthLog: [record('r-legacy', legacyParents, { eggGameId: 3264, matchedEggId: 'legacy-activity' })],
  });
  const listCard = cardOf('legacy-activity');
  // 问题25：特殊蛋列表按蛋重推算（917g → 小不点）；旧误标 body 清掉后仍按蛋重推算显示。
  expect(within(listCard).getByTestId('egg-body-medal')).toHaveAttribute('alt', '小不点');
  expect(within(listCard).getByTestId('egg-body-medal')).toHaveAttribute('src', '/ui/medals/1002.png');
  fireEvent.click(listCard);
  expect(screen.getByTestId('egg-detail')).toBeTruthy();
  expect(screen.queryByTestId('egg-detail-parents')).toBeNull();
  expect(screen.queryByTestId('egg-detail-parent')).toBeNull();
  expect(screen.getByTestId('egg-detail-label-source')).toHaveTextContent('标注来源：未标注');
  expect(screen.getByTestId('egg-detail-label-source')).not.toHaveTextContent('系统标注');
  expect(within(screen.getByTestId('egg-detail-mini-card')).getByTestId('egg-body-medal'))
    .toHaveAttribute('alt', '小不点');
});

test('T-20261226-07 A2b/A4：家园自产异色蛋（self-bred）系统标注/亲本照常显示，不被误清', () => {
  const shinyParents = parentsOf(parent('shiny-m', 3001), [parent('shiny-f', 3004)]);
  const homeShiny = egg('home-shiny', {
    eggGameId: 3001, kind: 'shiny', specialCategory: 'shiny', provenance: 'self-bred',
    nature: '平和', body: '大块头', voice: '婉转声', parents: shinyParents,
    labelSource: 'system', confidence: 'system', birthRecordId: 'r-shiny',
  });
  renderPage({
    ...emptyEggWorkflow(),
    eggs: [homeShiny],
    birthLog: [record('r-shiny', shinyParents, { matchedEggId: 'home-shiny' })],
  });
  const listCard = cardOf('home-shiny');
  expect(within(listCard).getByTestId('egg-body-medal')).toHaveAttribute('alt', '大块头');
  fireEvent.click(listCard);
  expect(screen.getByTestId('egg-detail-parents')).toBeTruthy();
  expect(screen.getByTestId('egg-detail-parents')).toHaveTextContent('亲本信息');
  expect(screen.getByTestId('egg-detail-label-source')).toHaveTextContent('标注来源：系统标注');
});

test('T-20261226-07 A4：自产特殊蛋（self-bred，带自身 parents/系统标注）不被当成活动蛋误标清掉', () => {
  const selfParents = parentsOf(parent('self-m', 3004), [parent('self-f', 3002)]);
  const selfSpecial = specialEgg('self-special', {
    specialCategory: 'special', provenance: 'self-bred',
    nature: '平和', body: '大块头', voice: '婉转声', parents: selfParents,
    labelSource: 'system', confidence: 'system', birthRecordId: 'r-self',
  });
  renderSpecialPage({
    ...emptyEggWorkflow(),
    eggs: [selfSpecial],
    birthLog: [record('r-self', selfParents, { eggGameId: 3264, matchedEggId: 'self-special' })],
  });
  const listCard = cardOf('self-special');
  expect(within(listCard).getByTestId('egg-body-medal')).toHaveAttribute('alt', '大块头');
  fireEvent.click(listCard);
  expect(screen.getByTestId('egg-detail-parents')).toBeTruthy();
  expect(screen.getByTestId('egg-detail-label-source')).toHaveTextContent('标注来源：系统标注');
});
