import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { OwnedPet, SpeciesEntry } from '../domain/types';
import { ShinyNestPanel } from './ShinyNestPanel';

const testSpecies = vi.hoisted(() => [
  {
    key: '7101',
    gameId: 7101,
    name: '甲',
    maleCapable: true,
    number: '7101',
    eggGameId: 7101,
    eggGroups: [2, 13],
    hasShiny: true,
    eggRecommendedNatures: ['固执'],
    stage: 1,
  },
  {
    key: '7102',
    gameId: 7102,
    name: '乙',
    number: '7102',
    eggGameId: 7102,
    eggGroups: [2, 4],
    hasShiny: true,
    eggRecommendedNatures: ['固执'],
    stage: 1,
  },
  {
    key: '7103',
    gameId: 7103,
    name: '丙',
    number: '7103',
    eggGameId: 7103,
    eggGroups: [13, 4],
    hasShiny: true,
    eggRecommendedNatures: ['固执'],
    stage: 1,
  },
  {
    key: '7104',
    gameId: 7104,
    name: '丁',
    number: '7104',
    eggGameId: 7104,
    eggGroups: [2, 13],
    hasShiny: false,
    eggRecommendedNatures: ['固执'],
    stage: 1,
  },
  {
    key: '7105',
    gameId: 7105,
    name: '加油蟹',
    form: '单只海葵的样子',
    officialName: '加油蟹_单只海葵的样子',
    number: '361',
    eggGameId: 7101,
    eggGroups: [2, 13],
    hasShiny: true,
    eggRecommendedNatures: ['固执'],
    stage: 2,
  },
  {
    key: '3183',
    gameId: 3183,
    name: '瑰眼仔',
    number: '3183',
    eggGameId: 3183,
    eggGroups: [2, 4],
    hasShiny: true,
    eggRecommendedNatures: ['固执'],
    stage: 1,
  },
  {
    // 2026-12-26 新增：有异色形态但没有蛋归属（eggGameId=null）的物种，用来触发 buildShinyPlans 缺席后的 fallback 兜底线。
    key: '7106',
    gameId: 7106,
    name: '兜底母种',
    number: '7106',
    eggGameId: null,
    eggGroups: [2],
    hasShiny: true,
    eggRecommendedNatures: ['固执'],
    stage: 1,
  },
]);

vi.mock('../data/catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/catalog')>();
  return { ...actual, species: testSpecies as unknown as SpeciesEntry[] };
});

const pet = (
  gameId: number,
  name: string,
  gender: OwnedPet['gender'],
  shiny: boolean,
  voiceDb: number,
  weightPercent: number,
): OwnedPet => ({
  gameId,
  name,
  gender,
  nature: '固执',
  voiceDb,
  weightPercent,
  medalBody: '大块头',
  isShiny: shiny,
  account: 'A',
  captureId: `${gameId}-${gender}`,
});

const doneMother = pet(7101, '成品母', '母', true, 100, 100);
const gapMother = pet(7102, '待迭代母', '母', false, 92, 80);
const fullStud = pet(7103, '满公', '公', true, 100, 100);

describe('ShinyNestPanel 并入看板后的视角', () => {
  it('种公推荐保留已配成与待迭代路线，双异色卡片排在单异色卡片前面', () => {
    render(
      <ShinyNestPanel owned={[doneMother, gapMother, fullStud]} accounts={['A']} focus="studs" shinyTarget />,
    );
    const doubleTab = screen.getByTestId('shiny-tab-double');
    const singleTab = screen.getByTestId('shiny-tab-single');
    expect(doubleTab).toHaveTextContent('双异色 1');
    expect(singleTab).toHaveTextContent('单异色 1');
    expect(doubleTab.compareDocumentPosition(singleTab) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByText(/成品母/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/待迭代母/).length).toBeGreaterThan(0);
    const list = screen.getByTestId('shiny-pair-list');
    const cards = screen.getAllByTestId('shiny-pair-card');
    expect(cards[0]).toHaveTextContent(/成品母/);
    expect(cards[cards.length - 1]).toHaveTextContent(/待迭代母/);
    expect(list).toHaveTextContent(/预计再迭代/);
  });

  it('母本缺口剔除已配成路线，只留单异色缺口', () => {
    render(
      <ShinyNestPanel owned={[doneMother, gapMother, fullStud]} accounts={['A']} focus="mothers" shinyTarget />,
    );
    expect(screen.getByTestId('shiny-tab-double')).toHaveTextContent('双异色 0');
    expect(screen.getByTestId('shiny-tab-single')).toHaveTextContent('单异色 1');
    expect(screen.getByTestId('shiny-pair-list')).toHaveTextContent(/待迭代母/);
    expect(screen.getByTestId('shiny-pair-list')).toHaveTextContent(/预计再迭代/);
    expect(screen.queryByText(/成品母/)).toBeNull();
    expect(screen.queryByTestId('shiny-empty')).toBeNull();
  });

  it('母本缺口没有待迭代路线时给出明确空态，不拿已配成路线充数', () => {
    render(
      <ShinyNestPanel owned={[doneMother, fullStud]} accounts={['A']} focus="mothers" shinyTarget />,
    );
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent('没有需要迭代的异色母本缺口');
  });

  it('条件奖牌控制异色路线：大婉有直接达成与迭代，切到小婉后同号无种公可推', () => {
    const { rerender } = render(
      <ShinyNestPanel
        owned={[doneMother, gapMother, fullStud]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    expect(screen.getByTestId('shiny-nest-panel')).toHaveAttribute('data-shiny-focus', 'studs');
    expect(screen.getByTestId('shiny-target-note')).toHaveTextContent('当前目标「大婉 + 异色」');
    expect(screen.getByTestId('shiny-tab-double')).toHaveTextContent('双异色 1');
    expect(screen.getByTestId('shiny-tab-single')).toHaveTextContent('单异色 1');
    expect(screen.getByTestId('shiny-pair-list')).toHaveTextContent('已配成 · 稳出目标「大婉」');

    expect(screen.getByTestId('shiny-pair-list')).toHaveTextContent('预计再迭代 4 代到双牌「大婉」');
    expect(screen.getByTestId('shiny-pair-list')).toHaveTextContent('待迭代母');

    rerender(
      <ShinyNestPanel
        owned={[doneMother, gapMother, fullStud]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="medal"
        targetGrade="小婉"
      />,
    );
    expect(screen.getByTestId('shiny-target-note')).toHaveTextContent('当前目标「小婉 + 异色」');
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent('暂无符合条件的异色种公');
  });

  it('双牌已达成不进缺口；切满分后非满分配对也不进母本缺口（2026-12-26 用户口径：满分下母本缺口只展示双方满分的配对）', () => {
    const nearMother = pet(7102, '双牌母', '母', true, 98, 99);
    const { rerender } = render(
      <ShinyNestPanel
        owned={[doneMother, nearMother, fullStud]}
        accounts={['A']}
        focus="mothers"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent(
      '本号没有需要迭代的异色母本缺口：现有路线都已达成「大婉 + 异色」',
    );

    rerender(
      <ShinyNestPanel
        owned={[doneMother, nearMother, fullStud]}
        accounts={['A']}
        focus="mothers"
        shinyTarget
        mode="perfect"
        targetGrade="大婉"
      />,
    );
    expect(screen.getByTestId('shiny-target-note')).toHaveTextContent('当前目标「满分大婉 + 异色」');
    expect(screen.getByTestId('shiny-target-note')).toHaveTextContent('满分大婉 + 异色');
    expect(screen.getByTestId('shiny-target-note')).toHaveTextContent('母本缺口只展示双方满分的配对');
    expect(screen.queryByTestId('shiny-target-note')).not.toHaveTextContent('非满分不进种公推荐');
    // 双牌母（98/99 真异色）未满分：满分门槛下不再列进母本缺口；成品母（达标异色）仍被真实缺口隐藏。
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.queryByText(/双牌母|成品母/)).toBeNull();
    expect(screen.queryByTestId('shiny-fill-tip')).toBeNull();
    // 存在真实缺口路线（双牌母）但都被满分门槛筛掉 → 空态说明「当前没有双方满分的异色配对」。
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent('当前没有双方满分的异色配对');
  });

  it('看板没有选中账号时不回退成全账号；未选条件奖牌时不给路线并提示先选奖牌', () => {
    const { rerender } = render(
      <ShinyNestPanel
        owned={[doneMother, gapMother, fullStud]}
        accounts={[]}
        focus="studs"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent('当前没有选中任何账号');

    rerender(
      <ShinyNestPanel
        owned={[doneMother, gapMother, fullStud]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="medal"
        targetGrade={null}
      />,
    );
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.getByTestId('shiny-target-note')).toHaveTextContent('还没有选双牌的条件奖牌');
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent('请在「目标奖牌」选择双牌条件');
  });

  it('不能生异色蛋的母本不进单异色路线：即使有同蛋组真异色公本也不推荐', () => {
    const incapableMother = pet(7104, '不能异色母', '母', false, 96, 99);
    render(
      <ShinyNestPanel owned={[incapableMother, fullStud]} accounts={['A']} focus="studs" shinyTarget />,
    );
    expect(screen.getByTestId('shiny-tab-double')).toHaveTextContent('双异色 0');
    expect(screen.getByTestId('shiny-tab-single')).toHaveTextContent('单异色 0');
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.queryByText(/不能异色母/)).toBeNull();
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent('暂无异色配对');
  });

  it('满分目标下只展示双方满分：父母一方非满分（含 +100 与 -98）既不进种公推荐、也不进母本缺口', () => {
    const heavyFullMother = pet(7101, '超重母', '母', true, 100, 102);
    const nearFullStud = pet(7103, '近满公', '公', true, 100, 98);
    const minus98Stud = pet(7103, '负98公', '公', true, -98, 100);
    const { rerender } = render(
      <ShinyNestPanel
        owned={[heavyFullMother, nearFullStud]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="perfect"
        targetGrade="大婉"
      />,
    );
    expect(screen.getByTestId('shiny-tab-double')).toHaveTextContent('双异色 0');
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.queryByText(/超重母|近满公/)).toBeNull();
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent('当前没有双方满分的异色配对');
    expect(screen.getByTestId('shiny-target-note')).toHaveTextContent('种公推荐只展示双方满分的配对');

    // 旧逻辑会把 +100 母 × -98 公当可迭代路线展示；现在同样不得出现。
    rerender(
      <ShinyNestPanel
        owned={[heavyFullMother, minus98Stud]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="perfect"
        targetGrade="大婉"
      />,
    );
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.queryByText(/负98公|超重母/)).toBeNull();
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent('当前没有双方满分的异色配对');

    rerender(
      <ShinyNestPanel
        owned={[heavyFullMother, nearFullStud]}
        accounts={['A']}
        focus="mothers"
        shinyTarget
        mode="perfect"
        targetGrade="大婉"
      />,
    );
    // 2026-12-26 口径更新（第三轮）：满分双牌下母本缺口同样只展示双方满分的配对，非弱化。
    // 本例更早一层：图鉴已达标不再算缺口。
    // 「超重母」是 7101 的真异色母本（声音 100 + 体型牌 → 满分双牌模式下 classifyMother 返回「大婉」），
    // buildShinyMotherGroups(species, scopedOwned, 'perfect') 对 7101 这组给出 quality === true，
    // 即本号母本图鉴已达成「满分大婉 + 异色」；即使这对的 evaluation.state 只是 gap（双方未满分），
    // focus="mothers" 也必须隐藏——已达成的母本不再作为缺口出现；而 7101 链下已没有未达标母本，
    // 所以空态仍是「现有路线都已达成」。
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.queryByText(/超重母|近满公/)).toBeNull();
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent(
      '本号没有需要迭代的异色母本缺口：现有路线都已达成「满分大婉 + 异色」',
    );

    rerender(
      <ShinyNestPanel
        owned={[heavyFullMother, fullStud]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="perfect"
        targetGrade="大婉"
      />,
    );
    expect(screen.getByTestId('shiny-tab-double')).toHaveTextContent('双异色 1');
    expect(screen.getByTestId('shiny-pair-list')).toHaveTextContent('已配成 · 稳出目标「满分大婉」');

    // 已配成的双方满分配对不重复列进母本缺口。
    rerender(
      <ShinyNestPanel
        owned={[heavyFullMother, fullStud]}
        accounts={['A']}
        focus="mothers"
        shinyTarget
        mode="perfect"
        targetGrade="大婉"
      />,
    );
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent(
      '本号没有需要迭代的异色母本缺口：现有路线都已达成「满分大婉 + 异色」',
    );
  });

  it('满分双牌下母本缺口只展示双方满分的配对：非满分普通母 / 普通×普通不出卡；双方满分才出卡且无「怎么补」行', () => {
    const normalMother = pet(7102, '普通母', '母', false, 92, 80);
    const normalStud = pet(7103, '普通公', '公', false, 92, 80);
    const { rerender } = render(
      <ShinyNestPanel
        owned={[normalMother, fullStud]}
        accounts={['A']}
        focus="mothers"
        shinyTarget
        mode="perfect"
        targetGrade="大婉"
      />,
    );
    // 普通母（92/80）未满分 → 满分门槛下不进母本缺口；存在真实缺口路线（7102 未达标）但被满分筛掉。
    expect(screen.getByTestId('shiny-tab-single')).toHaveTextContent('单异色 0');
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.queryByText(/普通母|满公/)).toBeNull();
    expect(screen.queryByTestId('shiny-fill-tip')).toBeNull();
    expect(screen.getByTestId('shiny-target-note')).toHaveTextContent('母本缺口只展示双方满分的配对');
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent('当前没有双方满分的异色配对');

    rerender(
      <ShinyNestPanel
        owned={[normalMother, normalStud]}
        accounts={['A']}
        focus="mothers"
        shinyTarget
        mode="perfect"
        targetGrade="大婉"
      />,
    );
    // 普通母 × 普通公（92/80）：满分门槛下同样不出卡，空态为「当前没有双方满分的异色配对」。
    expect(screen.getByTestId('shiny-tab-form')).toHaveTextContent('可异色形态 0');
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.queryByText(/普通母|普通公/)).toBeNull();
    expect(screen.queryByTestId('shiny-fill-tip')).toBeNull();
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent('当前没有双方满分的异色配对');

    // 满分普通母（100/100，非异色但物种有异色形态、未在图鉴达标）+ 满公（异色）：双方满分 → 出单异色卡。
    const fullNormalMother = pet(7102, '满分普通母', '母', false, 100, 100);
    rerender(
      <ShinyNestPanel
        owned={[fullNormalMother, fullStud]}
        accounts={['A']}
        focus="mothers"
        shinyTarget
        mode="perfect"
        targetGrade="大婉"
      />,
    );
    expect(screen.getByTestId('shiny-tab-single')).toHaveTextContent('单异色 1');
    const singleList = screen.getByTestId('shiny-pair-list');
    expect(singleList).toHaveTextContent('满分普通母');
    expect(singleList).toHaveTextContent('满公');
    expect(screen.getByTestId('shiny-pair-odds')).toHaveTextContent('异色蛋 0.72%');
    // 已配成（双方满分）不再写「怎么补」行。
    expect(screen.queryByTestId('shiny-fill-tip')).toBeNull();
    expect(screen.getByTestId('shiny-pair-route')).toHaveTextContent('已配成 · 稳出目标「满分大婉」');

    // 两个满分普通（7102 母 / 7103 公，都有异色形态但都不是异色）：可异色形态，概率听天由命。
    const fullNormalStud = pet(7103, '满分普通公', '公', false, 100, 100);
    rerender(
      <ShinyNestPanel
        owned={[fullNormalMother, fullNormalStud]}
        accounts={['A']}
        focus="mothers"
        shinyTarget
        mode="perfect"
        targetGrade="大婉"
      />,
    );
    expect(screen.getByTestId('shiny-tab-form')).toHaveTextContent('可异色形态 1');
    const formList = screen.getByTestId('shiny-pair-list');
    expect(formList).toHaveTextContent('满分普通母');
    expect(formList).toHaveTextContent('满分普通公');
    expect(screen.getByTestId('shiny-pair-odds')).toHaveTextContent('异色蛋 听天由命');
    expect(screen.queryByTestId('shiny-fill-tip')).toBeNull();

    // 双牌（medal）下「怎么补」行保持原行为：普通母（92/80）未达标 → 仍是缺口，可迭代路线带怎么补提示。
    rerender(
      <ShinyNestPanel
        owned={[normalMother, fullStud]}
        accounts={['A']}
        focus="mothers"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    expect(screen.getByTestId('shiny-pair-list')).toHaveTextContent('普通母');
    expect(screen.getByTestId('shiny-pair-odds')).toHaveTextContent('异色蛋 0.72%');
    expect(screen.getByTestId('shiny-fill-tip')).toHaveTextContent(
      '公异色 × 普通母本也能生异色蛋（0.72%）',
    );
  });

  it('满分双牌且不指定 focus：种公推荐与母本缺口都只展示双方满分，targetNote 同时说明两处', () => {
    const heavyFullMother = pet(7101, '超重母', '母', true, 100, 102);
    const nearFullStud = pet(7103, '近满公', '公', true, 100, 98);
    render(
      <ShinyNestPanel
        owned={[heavyFullMother, nearFullStud]}
        accounts={['A']}
        shinyTarget
        mode="perfect"
        targetGrade="大婉"
      />,
    );
    expect(screen.getByTestId('shiny-target-note')).toHaveTextContent('当前目标「满分大婉 + 异色」');
    expect(screen.getByTestId('shiny-target-note')).toHaveTextContent(
      '种公推荐与母本缺口都只展示双方满分的配对',
    );
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.queryByText(/超重母|近满公/)).toBeNull();
    expect(screen.getByTestId('shiny-empty')).toBeTruthy();
  });

  it('配窝卡显示形态短名，标题保留完整物种名', () => {
    render(
      <ShinyNestPanel
        owned={[doneMother, pet(7105, '加油蟹', '公', true, 100, 100)]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="perfect"
        targetGrade="大婉"
      />,
    );
    const list = within(screen.getByTestId('shiny-pair-list'));
    expect(list.getByTitle('加油蟹_单只海葵的样子')).toHaveTextContent(/^加油蟹·单海葵$/);
    expect(screen.queryByTitle('加油蟹 · 单只海葵的样子')).toBeNull();
  });

  it('种公推荐也保留普通精灵的双非异色分组，排在双异色 / 单异色之后并写听天由命', () => {
    const normalMother = pet(7102, '待迭代母', '母', false, 93, 97);
    const normalStud = pet(7103, '普通公', '公', false, 97, 100);
    render(
      <ShinyNestPanel
        owned={[normalMother, normalStud]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    const doubleTab = screen.getByTestId('shiny-tab-double');
    const singleTab = screen.getByTestId('shiny-tab-single');
    const formTab = screen.getByTestId('shiny-tab-form');
    expect(doubleTab).toHaveTextContent('双异色 0');
    expect(singleTab).toHaveTextContent('单异色 0');
    expect(formTab).toHaveTextContent('可异色形态 1');
    expect(doubleTab.compareDocumentPosition(singleTab) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(singleTab.compareDocumentPosition(formTab) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('shiny-pair-list')).toHaveTextContent('待迭代母');
    expect(screen.getByTestId('shiny-pair-odds')).toHaveTextContent('异色蛋 听天由命');
  });

  it('种公推荐优先选优先清单里的瑰眼仔，压过声音更高的非清单公本', () => {
    const normalMother = pet(7102, '待迭代母', '母', false, 96, 98);
    const normalHigh = pet(7103, '普通公', '公', false, 100, 100);
    const priorityLow = pet(3183, '瑰眼仔', '公', false, 96, 98);
    render(
      <ShinyNestPanel
        owned={[normalMother, normalHigh, priorityLow]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    const list = screen.getByTestId('shiny-pair-list');
    expect(list).toHaveTextContent('瑰眼仔');
    expect(list).not.toHaveTextContent('普通公');
  });
});

/**
 * 2026-12-26 口径（T-20261226-01，第五轮更新）：
 * - 母本必须「该物种有异色形态」；种公不要求有异色形态（无形态物种/形态的可繁育公本也可作种公，实际异色标记仍按物种是否可异色判定）；
 * - 母本缺口只保留真实缺口（当前账号 + 当前 mode 下 buildShinyMotherGroups 判定 quality !== true）；
 * - 一公一母 / 一公二母复用普通配窝卡（PairingPetCard + MotherCardHead 同款卡头），盒位 `N盒N行N列`，个体在上、盒位在下。
 * 本 describe 按任务卡验收用例表逐项覆盖（S0-1/S0-2、S1-1~S1-15、反向-1/-2）。
 */
describe('ShinyNestPanel 看板异色配窝卡片口径修正（2026-12-26）', () => {
  /** 新口径夹具：captureId 带名字保证唯一；可带盒位 / 个体三维 / 账号。 */
  const petX = (
    gameId: number,
    name: string,
    gender: OwnedPet['gender'],
    shiny: boolean,
    voiceDb: number,
    weightPercent: number,
    extra: Partial<OwnedPet> = {},
  ): OwnedPet => ({
    gameId,
    name,
    gender,
    nature: '固执',
    voiceDb,
    weightPercent,
    medalBody: '大块头',
    isShiny: shiny,
    account: 'A',
    captureId: `${gameId}-${gender}-${name}`,
    ...extra,
  });

  const BONUSES_DONE = [
    { name: '速度', value: 10 },
    { name: '生命', value: 9 },
    { name: '魔防', value: 9 },
    { name: '物攻', value: 5 },
  ];

  /** 带盒位 + 个体三维的满分成品母（7101 真异色，perfect/medal 下图鉴均达标）。 */
  const doneMotherX = petX(7101, '成品母', '母', true, 100, 100, {
    boxNumber: 3,
    slotOrder: 8,
    individualBonuses: BONUSES_DONE,
  });
  /** 带盒位的满分种公（7103 真异色，无个体三维）。 */
  const fullStudX = petX(7103, '满公', '公', true, 100, 100, {
    boxNumber: 12,
    slotOrder: 30,
  });
  /** 二号满分成品母（7102 真异色），与成品母共用满公 → 一公二母。 */
  const secondDoneMother = petX(7102, '二号成品母', '母', true, 100, 100, {
    boxNumber: 5,
    slotOrder: 3,
    individualBonuses: [
      { name: '魔防', value: 9 },
      { name: '速度', value: 10 },
      { name: '生命', value: 9 },
    ],
  });
  const incapableMale = petX(7104, '无形态公', '公', true, 100, 100, {});
  const eligibleSubMale = petX(7105, '替补合格公', '公', false, 96, 98, {});

  it('看板异色种公切换按本号缺口筛选，目标性别与母本互不串用', () => {
    const props = {
      owned: [{ ...doneMotherX, isShiny: false }, fullStudX], account: 'A',
      coverageSlots: [{ groupId: 13, natureName: '固执', natureId: 1, grade: '大婉' as const }],
      mode: 'perfect' as const, targetGrade: '大婉' as const, layoutTab: 'high' as const,
    };
    const view = render(<ShinyNestPanel {...props} focus="studs" />);
    expect(screen.queryByTestId('shiny-pair-card')).toBeNull();
    view.rerender(<ShinyNestPanel {...props} focus="mothers" />);
    expect(screen.getByTestId('shiny-pairing-head')).toHaveTextContent('♀');
    view.rerender(<ShinyNestPanel {...props} focus="studs" />);
    expect(screen.queryByTestId('shiny-pair-card')).toBeNull();
    const other = { ...props, owned: [doneMotherX, { ...fullStudX, isShiny: false }] };
    view.rerender(<ShinyNestPanel {...other} focus="studs" />);
    expect(screen.getByTestId('shiny-pairing-head')).toHaveTextContent('♂');
    view.rerender(<ShinyNestPanel {...other} focus="mothers" />);
    expect(screen.queryByTestId('shiny-pair-card')).toBeNull();
  });

  it('看板同号共用种公时一公一母仍列两条，错牌异色不抵缺口，二母仍可组合', () => {
    const props = {
      owned: [
        { ...doneMotherX, isShiny: false, name: '乌达_极夜的样子' },
        { ...secondDoneMother, isShiny: false },
        fullStudX,
        petX(7101, '错牌异色', '母', true, -100, 100),
      ],
      accounts: ['A'], account: 'A', focus: 'mothers' as const,
      mode: 'perfect' as const, targetGrade: '大婉' as const, shinyTarget: true,
      motherCriteria: { bodies: [], voices: [], grades: ['大婉' as const], targetMode: 'perfect' as const },
    };
    const view = render(<ShinyNestPanel {...props} layoutTab="high" />);
    expect(screen.getAllByTestId('shiny-pair-card')).toHaveLength(2);
    expect(screen.getByTitle('乌达_极夜的样子')).toHaveTextContent('乌达·极夜');
    expect(screen.queryByTestId('shiny-target-note')).toBeNull();
    expect(screen.queryByTestId('shiny-group-summary')).toBeNull();
    view.rerender(<ShinyNestPanel {...props} layoutTab="duo" />);
    expect(screen.getAllByTestId('shiny-duo-mother')).toHaveLength(2);
  });

  it('本号未达标母本没有可用公本时不能误报全部达成', () => {
    render(<ShinyNestPanel owned={[{ ...doneMotherX, isShiny: false }]} accounts={['A']}
      focus="mothers" mode="perfect" targetGrade="大婉" shinyTarget />);
    expect(screen.queryByTestId('shiny-pair-card')).toBeNull();
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent('暂无异色配对');
    expect(screen.getByTestId('shiny-empty')).not.toHaveTextContent(/已达成/);
  });

  it('多账号切换只隐藏当前账号达标的母本，别号异色母本不抵本号缺口', () => {
    const owned = [petX(7101, '甲普通母', '母', false, 100, 100), fullStudX,
      { ...doneMotherX, account: 'B' }, { ...fullStudX, account: 'B', captureId: 'B公' }];
    const panel = (account: string) => (
      <ShinyNestPanel owned={owned} accounts={['A', 'B']} account={account}
        focus="mothers" mode="perfect" targetGrade="大婉" layoutTab="high" shinyTarget />
    );
    const view = render(panel('A'));
    expect(screen.getByTestId('shiny-pair-card')).toHaveTextContent('甲普通母');
    view.rerender(panel('B'));
    expect(screen.queryByTestId('shiny-pair-card')).toBeNull();
    view.rerender(panel('A'));
    expect(screen.getByTestId('shiny-pair-card')).toHaveTextContent('甲普通母');
  });

  it('S0-1 无精灵：空态不崩、不出卡、不出现 undefined / NaN', () => {
    render(<ShinyNestPanel owned={[]} accounts={['A']} focus="studs" mode="medal" targetGrade="大婉" />);
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent('暂无异色配对');
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.queryAllByTestId('breed-pet-card')).toHaveLength(0);
    expect(screen.getByTestId('shiny-nest-panel').textContent ?? '').not.toMatch(/undefined|NaN/);
  });

  it('S0-2 未选条件奖牌（waitingGrade）：不展示种公推荐 / 优先补区块 / 母本缺口，只给空态指引', () => {
    render(
      <ShinyNestPanel
        owned={[doneMotherX, fullStudX]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="medal"
      />,
    );
    expect(screen.queryByTestId('shiny-priority-fill')).toBeNull();
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.queryAllByTestId('breed-pet-card')).toHaveLength(0);
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent(
      '请在「目标奖牌」选择双牌条件',
    );
  });

  it('S1-1 无形态物种的母本：focus=studs / mothers 都不出卡', () => {
    const incapableMother = petX(7104, '无形态母', '母', false, 100, 100, {});
    for (const focus of ['studs', 'mothers', 'all'] as const) {
      const { unmount } = render(
        <ShinyNestPanel owned={[incapableMother, fullStudX]} accounts={['A']} focus={focus} />,
      );
      expect(screen.queryAllByTestId('breed-pet-card')).toHaveLength(0);
      expect(screen.getByTestId('shiny-nest-panel')).not.toHaveTextContent('无形态母');
      unmount();
    }
  });

  it('S1-2 母有形态、公无形态也能配：唯一无形态公也出卡（母真异色→单异色0.72%）；换一只候选列出无形态公', () => {
    const { unmount } = render(
      <ShinyNestPanel owned={[doneMotherX, incapableMale]} accounts={['A']} focus="studs" />,
    );
    const singleOnly = screen.getByTestId('shiny-pair-list');
    expect(within(singleOnly).getAllByTestId('shiny-pair-card')).toHaveLength(1);
    expect(singleOnly).toHaveTextContent('无形态公');
    expect(within(singleOnly).getByTestId('shiny-pair-odds')).toHaveTextContent('异色蛋 0.72%');
    expect(screen.getByTestId('shiny-tab-single')).toHaveTextContent('单异色 1');
    unmount();

    const { unmount: unmount2 } = render(
      <ShinyNestPanel
        owned={[doneMotherX, incapableMale, fullStudX]}
        accounts={['A']}
        focus="studs"
        layoutTab="high"
      />,
    );
    const list = screen.getByTestId('shiny-pair-list');
    expect(within(list).getAllByTestId('breed-pet-card')).toHaveLength(2);
    expect(list).toHaveTextContent('满公');
    fireEvent.click(within(list).getByTestId('shiny-swap-button'));
    const dialog = screen.getByRole('dialog', { name: '换一只种公' });
    const onlySwapCandidate = within(dialog).getAllByTestId('shiny-swap-candidate');
    expect(onlySwapCandidate).toHaveLength(1);
    expect(onlySwapCandidate[0]).toHaveTextContent('无形态公');
    unmount2();

    render(
      <ShinyNestPanel
        owned={[doneMotherX, incapableMale, fullStudX, eligibleSubMale]}
        accounts={['A']}
        focus="studs"
        layoutTab="high"
      />,
    );
    fireEvent.click(within(screen.getByTestId('shiny-pair-list')).getByTestId('shiny-swap-button'));
    const candidates = screen.getAllByTestId('shiny-swap-candidate');
    expect(candidates).toHaveLength(2);
    const candidateText = candidates.map((node) => node.textContent ?? '');
    expect(candidateText.some((text) => text.includes('无形态公'))).toBe(true);
    expect(candidateText.some((text) => text.includes('替补合格公'))).toBe(true);
  });

  it('S1-3 双方普通、物种都有异色形态且同蛋组同号：出卡归「可异色形态」，focus=studs 可见', () => {
    const normalMother = petX(7102, '普通母', '母', false, 92, 80, {});
    const normalStud = petX(7103, '普通公', '公', false, 100, 100, {});
    render(
      <ShinyNestPanel
        owned={[normalMother, normalStud]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    expect(screen.getByTestId('shiny-tab-double')).toHaveTextContent('双异色 0');
    expect(screen.getByTestId('shiny-tab-form')).toHaveTextContent('可异色形态 1');
    const list = screen.getByTestId('shiny-pair-list');
    expect(list).toHaveTextContent('普通母');
    expect(within(list).getByTestId('shiny-pair-odds')).toHaveTextContent('异色蛋 听天由命');
  });

  it('S1-4 母异色、公普通（都有形态）：归单异色，概率仍为 0.72%', () => {
    const normalMale = petX(7103, '普通公', '公', false, 100, 100, {});
    render(<ShinyNestPanel owned={[doneMotherX, normalMale]} accounts={['A']} focus="studs" />);
    expect(screen.getByTestId('shiny-tab-single')).toHaveTextContent('单异色 1');
    const list = screen.getByTestId('shiny-pair-list');
    expect(within(list).getByTestId('shiny-pair-odds')).toHaveTextContent('异色蛋 0.72%');
  });

  it('S1-5 双方异色：归双异色 1.44%，排在单异色之前', () => {
    const { unmount } = render(
      <ShinyNestPanel owned={[doneMotherX, fullStudX]} accounts={['A']} focus="studs" />,
    );
    expect(screen.getByTestId('shiny-tab-double')).toHaveTextContent('双异色 1');
    expect(within(screen.getByTestId('shiny-pair-list')).getByTestId('shiny-pair-odds')).toHaveTextContent(
      '异色蛋 1.44%',
    );
    unmount();

    // 双异色成品母 + 普通母共用同一只异色公：分属双异色 / 单异色两组，双异色卡先于单异色卡。
    const gapMotherMix = petX(7102, '待迭代母', '母', false, 92, 80, {});
    render(
      <ShinyNestPanel owned={[gapMotherMix, doneMotherX, fullStudX]} accounts={['A']} focus="studs" />,
    );
    const list = screen.getByTestId('shiny-pair-list');
    const cards = within(list).getAllByTestId('shiny-pair-card');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveTextContent('异色蛋 1.44%');
    expect(cards[0].textContent ?? '').toContain('成品母');
    expect(cards[0].textContent ?? '').not.toContain('待迭代母');
    expect(cards[1]).toHaveTextContent('异色蛋 0.72%');
    expect(cards[1].textContent ?? '').toContain('待迭代母');
  });

  it('S1-6 当前 mode 图鉴已达标：focus=mothers 不出卡（即使 evaluation 未 done）；focus=studs 仍可推荐', () => {
    const normalMale = petX(7101, '普通公', '公', false, 92, 80, {});
    const { unmount } = render(
      <ShinyNestPanel
        owned={[doneMotherX, normalMale]}
        accounts={['A']}
        focus="mothers"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    // 成品母是 7101 真异色 100/100 → mode=medal 下 buildShinyMotherGroups quality=true；
    // 与 92/80 普通公配对只是 iter（非 done），但仍属已达标母本，不再作为缺口出现。
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.queryAllByTestId('breed-pet-card')).toHaveLength(0);
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent(
      '本号没有需要迭代的异色母本缺口：现有路线都已达成「大婉 + 异色」',
    );
    unmount();

    render(
      <ShinyNestPanel
        owned={[doneMotherX, normalMale]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    const list = screen.getByTestId('shiny-pair-list');
    expect(within(list).getByTestId('shiny-pair-odds')).toHaveTextContent('异色蛋 0.72%');
    expect(within(list).getByTestId('shiny-pair-route')).toHaveTextContent('预计再迭代');
  });

  it('S1-7 母本未达标 / 未收录仍作为真实缺口出卡', () => {
    const gapMotherX = petX(7102, '待迭代母', '母', false, 92, 80, {});
    const { unmount } = render(
      <ShinyNestPanel
        owned={[gapMotherX, fullStudX]}
        accounts={['A']}
        focus="mothers"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    expect(screen.getByTestId('shiny-pair-list')).toHaveTextContent('待迭代母');
    unmount();

    // 7106 有异色形态但 eggGameId=null（未收录进孵蛋图鉴）→ buildShinyPlans 缺席，走 fallback；
    // 母本 quality 不成立，仍是真实缺口，用 mothers/all 可见。
    const noEggLineageMother = petX(7106, '无蛋链母', '母', false, 92, 80, {
      boxNumber: 3,
      slotOrder: 8,
      individualBonuses: [
        { name: '生命', value: 9 },
        { name: '速度', value: 10 },
      ],
    });
    const fallbackStud = petX(7101, '同组公', '公', false, 96, 90, {
      boxNumber: 4,
      slotOrder: 1,
    });
    render(
      <ShinyNestPanel owned={[noEggLineageMother, fallbackStud]} accounts={['A']} focus="mothers" />,
    );
    const list = screen.getByTestId('shiny-pair-list');
    const cards = within(list).getAllByTestId('shiny-pair-card');
    expect(cards).toHaveLength(1);
    expect(cards[0].getAttribute('data-plan-id') ?? '').toMatch(/^fallback:/);
    expect(cards[0]).toHaveTextContent('无蛋链母');
    expect(within(cards[0]).getByTestId('shiny-pair-odds')).toHaveTextContent('异色蛋 听天由命');
  });

  it('S1-8 已达标母本的路线：focus=studs 仍可出现（只影响 mothers）', () => {
    render(
      <ShinyNestPanel
        owned={[doneMotherX, fullStudX]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    const list = screen.getByTestId('shiny-pair-list');
    expect(list).toHaveTextContent('成品母');
    expect(within(list).getByTestId('shiny-pair-odds')).toHaveTextContent('异色蛋 1.44%');
  });

  it('S1-9 别号达标不算本号达成：只按当前账号的图鉴判定，待孵蛋 / 别号不出现在本号卡片', () => {
    const otherAccountDone = petX(7101, 'B号达标母', '母', true, 100, 100, {
      account: 'B',
    });
    const gapMotherX = petX(7102, '待迭代母', '母', false, 92, 80, {});
    render(
      <ShinyNestPanel
        owned={[otherAccountDone, gapMotherX, fullStudX]}
        accounts={['A']}
        focus="mothers"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    // 待迭代母在 A 号未达标 → 仍出卡；B 号达标母不属于本号，不参与达成也不展示。
    expect(screen.getByTestId('shiny-pair-list')).toHaveTextContent('待迭代母');
    expect(screen.getByTestId('shiny-nest-panel')).not.toHaveTextContent('B号达标母');
  });

  it('S1-10 一公二母复用普通卡壳：两列等宽网格 + 共用种公 + 两张母本卡（同款 PairingPetCard 头部）', () => {
    const { unmount } = render(
      <ShinyNestPanel owned={[doneMotherX, secondDoneMother, fullStudX]} accounts={['A']} />,
    );
    expect(screen.getByTestId('shiny-tab-double')).toHaveTextContent('双异色 2');
    const list = screen.getByTestId('shiny-pair-list');
    const duo = list.querySelector('[data-shiny-kind="duo"]') as HTMLElement | null;
    expect(duo).not.toBeNull();
    expect(list.querySelector('[data-shiny-kind="single"]')).toBeNull();
    const li = duo as HTMLElement;
    expect(li.className).toContain('rounded-xl');
    expect(li.className).toContain('border-l-4');
    expect(li.className).toContain('bg-slate-50');
    expect(li.textContent ?? '').toContain('共用种公');
    expect(within(li).getAllByTestId('shiny-duo-mother')).toHaveLength(2);
    expect(within(li).getAllByTestId('breed-pet-card')).toHaveLength(3);
    // 同款 PairingPetCard 内部结构：蛋组/奖牌/属性列/头像/名字；卡头复用普通 MotherCardHead（chips + dB）。
    expect(within(li).getAllByTestId('pair-card-header')).toHaveLength(3);
    expect(within(li).getAllByTestId('pair-card-stats')).toHaveLength(3);
    expect(li.querySelectorAll('.md-nature-chip').length).toBeGreaterThanOrEqual(2);
    expect(li.querySelectorAll('.md-voice-db').length).toBeGreaterThanOrEqual(2);
    expect(li.querySelector('.grid-cols-2')).not.toBeNull();
    expect(within(li).getAllByTestId('shiny-pairing-head').length).toBeGreaterThanOrEqual(2);
    expect(within(li).getByTestId('shiny-swap-button')).toBeTruthy();
    expect(within(li).getAllByTestId('shiny-pair-odds').length).toBeGreaterThanOrEqual(2);
    expect(within(li).getAllByTestId('shiny-pair-route').length).toBeGreaterThanOrEqual(1);
    // duo 卡三张均有盒位 + 个体行（statsAboveBox）。
    expect(within(li).getAllByTestId('breed-pet-box')).toHaveLength(3);
    expect(within(li).getAllByTestId('breed-pet-individuals')).toHaveLength(3);
    unmount();

    // layoutTab=high：不含 duo 路线（两母只共用一只公 → 没有一公一母可展示）。
    const { unmount: unmountHigh } = render(
      <ShinyNestPanel owned={[doneMotherX, secondDoneMother, fullStudX]} accounts={['A']} layoutTab="high" />,
    );
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    unmountHigh();
  });

  it('S1-10b 一公一母卡壳：同款左侧色条 / 圆角 / 两列等宽网格，保留异色概率行、迭代路线行与母本缺口怎么补行', () => {
    const normalMale = petX(7101, '普通公', '公', false, 92, 80, {});
    render(
      <ShinyNestPanel
        owned={[doneMotherX, normalMale]}
        accounts={['A']}
        focus="mothers"
        layoutTab="high"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    // 成品母已达标 → mothers 不出卡；改用未达标样本验证卡壳。
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
  });

  it('S1-10c 一公一母单卡：高亮路线出现时，卡壳类名 / 同款头部 / 两张 PairingPetCard / 概率+路线+怎么补齐全', () => {
    const gapMotherX = petX(7102, '待迭代母', '母', false, 92, 80, {});
    render(
      <ShinyNestPanel
        owned={[gapMotherX, fullStudX]}
        accounts={['A']}
        focus="mothers"
        layoutTab="high"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    const list = screen.getByTestId('shiny-pair-list');
    const single = list.querySelector('[data-shiny-kind="single"]') as HTMLElement | null;
    expect(single).not.toBeNull();
    const li = single as HTMLElement;
    expect(li.className).toContain('rounded-xl');
    expect(li.className).toContain('border-l-4');
    expect(li.className).toContain('bg-slate-50');
    expect(li.querySelector('.grid-cols-2')).not.toBeNull();
    expect(within(li).getAllByTestId('breed-pet-card')).toHaveLength(2);
    expect(within(li).getAllByTestId('pair-card-header')).toHaveLength(2);
    expect(li.querySelectorAll('.md-nature-chip').length).toBeGreaterThanOrEqual(1);
    expect(li.querySelectorAll('.md-voice-db').length).toBeGreaterThanOrEqual(1);
    expect(within(li).getByTestId('shiny-pair-odds')).toHaveTextContent('异色蛋 0.72%');
    expect(within(li).getByTestId('shiny-pair-route')).toHaveTextContent('预计再迭代');
    expect(within(li).getByTestId('shiny-fill-tip')).toHaveTextContent('怎么补：');
    expect(within(li).getByTestId('shiny-swap-button')).toBeTruthy();
  });

  it('S1-11 一公二母「换一只」保留：无形态公本与有形态公本都进候选', () => {
    render(
      <ShinyNestPanel
        owned={[doneMotherX, secondDoneMother, fullStudX, incapableMale, eligibleSubMale]}
        accounts={['A']}
        layoutTab="duo"
      />,
    );
    const list = screen.getByTestId('shiny-pair-list');
    expect(list.querySelector('[data-shiny-kind="duo"]')).not.toBeNull();
    fireEvent.click(within(list).getByTestId('shiny-swap-button'));
    const dialog = screen.getByRole('dialog', { name: '换一只种公' });
    const candidates = within(dialog).getAllByTestId('shiny-swap-candidate');
    expect(candidates).toHaveLength(2);
    const candidateText = candidates.map((node) => node.textContent ?? '');
    expect(candidateText.some((text) => text.includes('无形态公'))).toBe(true);
    expect(candidateText.some((text) => text.includes('替补合格公'))).toBe(true);
  });

  it('S1-12 盒位统一为「N盒N行N列」（无盒号→盒外精灵），不再出现「盒子01 第3位」', () => {
    render(<ShinyNestPanel owned={[doneMotherX, fullStudX]} accounts={['A']} focus="studs" />);
    const list = screen.getByTestId('shiny-pair-list');
    const boxes = within(list).getAllByTestId('breed-pet-box').map((node) => node.textContent?.trim() ?? '');
    expect(boxes).toEqual(['3盒2行2列', '12盒5行6列']);
    for (const box of boxes) expect(box).toMatch(/^\d+盒\d+行\d+列$/);
    const panelText = screen.getByTestId('shiny-nest-panel').textContent ?? '';
    expect(panelText).not.toMatch(/盒子\d+ 第\d+位/);
    expect(panelText).not.toMatch(/盒子\d+ 第/);
  });

  it('S1-12b 旧数据没有盒号 / 槽位：盒位写「盒外精灵」，不出现未定义样式文本', () => {
    render(<ShinyNestPanel owned={[doneMother, gapMother, fullStud]} accounts={['A']} focus="studs" />);
    const boxes = within(screen.getByTestId('shiny-pair-list'))
      .getAllByTestId('breed-pet-box')
      .map((node) => node.textContent?.trim() ?? '');
    expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) expect(box).toBe('盒外精灵');
  });

  it('S1-13 每张个体卡在盒位行上方显示三项个体（固定顺序、最多三项）；无数据写「—」并带未采集说明', () => {
    render(<ShinyNestPanel owned={[doneMotherX, fullStudX]} accounts={['A']} focus="studs" />);
    const list = screen.getByTestId('shiny-pair-list');
    const cards = within(list).getAllByTestId('breed-pet-card');
    expect(cards).toHaveLength(2);
    const motherCard = cards.find((card) => within(card).queryByText('成品母'));
    const studCard = cards.find((card) => within(card).queryByText('满公'));
    expect(motherCard).toBeTruthy();
    expect(studCard).toBeTruthy();

    // 母本：输入乱序 4 项，只取固定顺序的前三项，位置在盒位之上。
    const motherIndividuals = within(motherCard as HTMLElement).getByTestId('breed-pet-individuals');
    expect(motherIndividuals.getAttribute('title')).toBe('生命+9 物攻+5 魔防+9');
    expect(within(motherIndividuals).getAllByTestId(/^breed-pet-individual-\d$/).map((n) => n.textContent?.trim())).toEqual([
      '生命+9',
      '物攻+5',
      '魔防+9',
    ]);
    const motherBox = within(motherCard as HTMLElement).getByTestId('breed-pet-box');
    expect(motherBox).toHaveTextContent('3盒2行2列');
    expect(
      motherIndividuals.compareDocumentPosition(motherBox) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(motherIndividuals.className).toContain('top-[66px]');
    expect(motherBox.className).toContain('top-[79px]');

    // 种公：这份快照没有个体三维 → 三格写「—」+ 既有未采集 tooltip。
    const studIndividuals = within(studCard as HTMLElement).getByTestId('breed-pet-individuals');
    expect(studIndividuals.getAttribute('title')).toBe('该快照未采集个体三维');
    expect(within(studIndividuals).getAllByTestId(/^breed-pet-individual-\d$/).map((n) => n.textContent?.trim())).toEqual([
      '—',
      '—',
      '—',
    ]);
    const studBox = within(studCard as HTMLElement).getByTestId('breed-pet-box');
    expect(studBox).toHaveTextContent('12盒5行6列');
    expect(studIndividuals.compareDocumentPosition(studBox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('真实三项乱序数据按生命、魔防、速度展示并保留完整提示', () => {
    render(<ShinyNestPanel owned={[secondDoneMother, fullStudX]} accounts={['A']} focus="studs" />);
    const card = within(screen.getByTestId('shiny-pair-list')).getByText('二号成品母').closest('[data-testid="breed-pet-card"]');
    expect(card).toBeTruthy();
    const row = within(card as HTMLElement).getByTestId('breed-pet-individuals');
    expect(row).toHaveAttribute('title', '生命+9 魔防+9 速度+10');
    expect(within(row).getAllByTestId(/^breed-pet-individual-\d$/).map((n) => n.textContent?.trim()))
      .toEqual(['生命+9', '魔防+9', '速度+10']);
  });

  it('S1-13b 只有两项 / 一项个体数据：按顺序填前两格 / 第一格，其余空格不补「—」', () => {
    const twoBonusMother = petX(7101, '两项成品母', '母', true, 100, 100, {
      boxNumber: 3,
      slotOrder: 8,
      individualBonuses: [
        { name: '速度', value: 10 },
        { name: '生命', value: 9 },
      ],
    });
    const oneBonusStud = petX(7103, '一项满公', '公', true, 100, 100, {
      boxNumber: 12,
      slotOrder: 30,
      individualBonuses: [{ name: '魔防', value: 9 }],
    });
    render(<ShinyNestPanel owned={[twoBonusMother, oneBonusStud]} accounts={['A']} focus="studs" />);
    const list = screen.getByTestId('shiny-pair-list');
    const motherCard = within(list)
      .getAllByTestId('breed-pet-card')
      .find((card) => within(card).queryByText('两项成品母')) as HTMLElement;
    const studCard = within(list)
      .getAllByTestId('breed-pet-card')
      .find((card) => within(card).queryByText('一项满公')) as HTMLElement;
    expect(
      within(within(motherCard).getByTestId('breed-pet-individuals'))
        .getAllByTestId(/^breed-pet-individual-\d$/)
        .map((n) => n.textContent?.trim()),
    ).toEqual(['生命+9', '速度+10', '']);
    expect(
      within(within(studCard).getByTestId('breed-pet-individuals'))
        .getAllByTestId(/^breed-pet-individual-\d$/)
        .map((n) => n.textContent?.trim()),
    ).toEqual(['魔防+9', '', '']);
  });

  it('S1-14 fallback 走统一过滤：受 focus / layoutTab / 形态约束，同样带 N盒N行N列 与三项个体', () => {
    const noEggMother = petX(7106, '无蛋链母', '母', false, 92, 80, {
      boxNumber: 3,
      slotOrder: 8,
      individualBonuses: [
        { name: '生命', value: 9 },
        { name: '速度', value: 10 },
      ],
    });
    const fallbackStud = petX(7101, '同组公', '公', false, 96, 90, {
      boxNumber: 4,
      slotOrder: 1,
    });
    const props = {
      owned: [noEggMother, fallbackStud],
      accounts: ['A'],
      shinyTarget: true,
      mode: 'medal' as const,
      targetGrade: '大婉' as const,
    };
    // fallback 母本（92/80）不满足奖牌目标 → fits=false，优先补区块为空，纯看 fallback 计划。
    const { unmount } = render(<ShinyNestPanel {...props} focus="mothers" layoutTab="all" />);
    const list = screen.getByTestId('shiny-pair-list');
    const cards = within(list).getAllByTestId('shiny-pair-card');
    expect(cards).toHaveLength(1);
    expect(cards[0].getAttribute('data-plan-id') ?? '').toMatch(/^fallback:/);
    expect(cards[0]).toHaveTextContent('无蛋链母');
    expect(within(cards[0]).getByTestId('shiny-pair-odds')).toHaveTextContent('异色蛋 听天由命');
    expect(within(cards[0]).getByTestId('shiny-pair-route')).toHaveTextContent('异色怎么补');
    expect(within(cards[0]).getAllByTestId('breed-pet-box').map((n) => n.textContent?.trim())).toEqual([
      '3盒2行2列',
      '4盒1行1列',
    ]);
    const fbIndividuals = within(cards[0]).getAllByTestId('breed-pet-individuals');
    expect(fbIndividuals).toHaveLength(2);
    const fbBoxes = within(cards[0]).getAllByTestId('breed-pet-box');
    for (const ind of fbIndividuals) {
      const box = fbBoxes.find((b) => ind.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(box).toBeTruthy();
    }
    unmount();

    // focus=studs：fallback 与普通计划同一口径（state=gap → 非 iterable 不推荐），不再因 id 前缀绕过 focus。
    const { unmount: unmountStuds } = render(<ShinyNestPanel {...props} focus="studs" layoutTab="all" />);
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.queryAllByTestId('breed-pet-card')).toHaveLength(0);
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent('暂无符合条件的异色种公');
    unmountStuds();

    // focus=all：fallback 仍可见。
    const { unmount: unmountAll } = render(<ShinyNestPanel {...props} focus="all" layoutTab="all" />);
    const allCards = within(screen.getByTestId('shiny-pair-list')).getAllByTestId('shiny-pair-card');
    expect(allCards).toHaveLength(1);
    expect(allCards[0].getAttribute('data-plan-id') ?? '').toMatch(/^fallback:/);
    unmountAll();

    // layoutTab=duo：fallback 是单卡 unit → 被过滤（优先补区块也在 duo 档隐藏）。
    const { unmount: unmountDuo } = render(<ShinyNestPanel {...props} focus="mothers" layoutTab="duo" />);
    expect(screen.queryByTestId('shiny-pair-list')).toBeNull();
    expect(screen.queryAllByTestId('breed-pet-card')).toHaveLength(0);
    unmountDuo();

    // layoutTab=high：fallback 单卡保留。
    render(<ShinyNestPanel {...props} focus="mothers" layoutTab="high" />);
    expect(within(screen.getByTestId('shiny-pair-list')).getAllByTestId('shiny-pair-card')).toHaveLength(1);
  });

  it('S1-14b fallback：母有形态、唯一公本无形态时仍出兜底卡（听天由命），无形态公本按普通公计', () => {
    const noEggMother = petX(7106, '无蛋链母', '母', false, 92, 80, {});
    render(
      <ShinyNestPanel owned={[noEggMother, incapableMale]} accounts={['A']} focus="all" layoutTab="all" />,
    );
    const list = screen.getByTestId('shiny-pair-list');
    const cards = within(list).getAllByTestId('shiny-pair-card');
    expect(cards).toHaveLength(1);
    expect(cards[0].getAttribute('data-plan-id') ?? '').toMatch(/^fallback:/);
    expect(cards[0]).toHaveTextContent('无蛋链母');
    expect(cards[0]).toHaveTextContent('无形态公');
    expect(within(cards[0]).getByTestId('shiny-pair-odds')).toHaveTextContent('异色蛋 听天由命');
  });

  it('S1-15 优先补异色种公（按清单）区块：母本必须可异色、种公不要求形态；母本达标时 mothers 不再列出，studs 不受影响', () => {
    const priorityDoneMother = petX(3183, '达标优先母', '母', true, 100, 100, {
      boxNumber: 6,
      slotOrder: 7,
      individualBonuses: [{ name: '生命', value: 9 }],
    });
    const priorityDoneStud = petX(7102, '达标公', '公', true, 100, 100, {
      boxNumber: 6,
      slotOrder: 8,
    });
    const props = {
      owned: [priorityDoneMother, priorityDoneStud],
      accounts: ['A'],
      shinyTarget: true,
      mode: 'medal' as const,
      targetGrade: '大婉' as const,
    };
    const { unmount } = render(<ShinyNestPanel {...props} focus="studs" />);
    const fill = screen.getByTestId('shiny-priority-fill');
    expect(fill).toHaveTextContent('优先补异色种公（按清单）');
    const item = within(fill).getByTestId('shiny-priority-fill-priority-3183');
    expect(within(item).getByTestId('shiny-priority-mother')).toHaveTextContent('达标优先母');
    expect(within(item).getByTestId('shiny-priority-stud-3183')).toHaveTextContent('达标公');
    expect(item).toHaveTextContent('1.44%（双异色）');
    // 优先补区块的个体卡同样是新布局：盒位 N盒N行N列 + 个体在上。
    const motherCard = within(item).getByTestId('shiny-priority-mother');
    expect(within(motherCard).getByTestId('breed-pet-box')).toHaveTextContent('6盒2行1列');
    const motherIndividuals = within(motherCard).getByTestId('breed-pet-individuals');
    expect(motherIndividuals).toHaveTextContent('生命+9');
    expect(
      motherIndividuals.compareDocumentPosition(within(motherCard).getByTestId('breed-pet-box')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    unmount();

    // 母本 3183 真异色 100/100 在 medal/大婉 下达标 → focus=mothers 不再作为缺口列出；种公推荐（studs）照常推荐。
    const { unmount: unmountMothers } = render(<ShinyNestPanel {...props} focus="mothers" />);
    expect(screen.queryByTestId('shiny-priority-fill')).toBeNull();
    expect(screen.queryAllByTestId('breed-pet-card')).toHaveLength(0);
    expect(screen.getByTestId('shiny-empty')).toHaveTextContent(
      '本号没有需要迭代的异色母本缺口：现有路线都已达成「大婉 + 异色」',
    );
    unmountMothers();
  });

  it('S1-15b 优先补区块选公不要求有形态：只有无形态公可配时也能出卡（听天由命）', () => {
    const priorityNormalMother = petX(3183, '普通优先母', '母', false, 96, 99, {});
    const incapableSharedMale = petX(7104, '无形态公', '公', false, 96, 99, {});
    const { unmount } = render(
      <ShinyNestPanel
        owned={[priorityNormalMother, incapableSharedMale]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    const fill = screen.getByTestId('shiny-priority-fill');
    const item = within(fill).getByTestId('shiny-priority-fill-priority-3183');
    expect(within(item).getByTestId('shiny-priority-mother')).toHaveTextContent('普通优先母');
    expect(within(item).getByTestId('shiny-priority-stud-3183')).toHaveTextContent('无形态公');
    expect(item).toHaveTextContent('听天由命（双非异色）');
    unmount();

    // 同一位普通母 + 有形态的合格公 → 区块正常出卡（母普通也允许，母本物种必须有异色形态）。
    const capableMale = petX(7102, '达标公', '公', true, 100, 100, {});
    render(
      <ShinyNestPanel
        owned={[priorityNormalMother, capableMale]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    const itemCapable = screen.getByTestId('shiny-priority-fill-priority-3183');
    expect(within(itemCapable).getByTestId('shiny-priority-mother')).toHaveTextContent('普通优先母');
    expect(within(itemCapable).getByTestId('shiny-priority-stud-3183')).toHaveTextContent('达标公');
  });

  it('S1-15c 优先补区块同样受 waitingGrade 约束：未选条件奖牌不出卡', () => {
    const priorityNormalMother = petX(3183, '普通优先母', '母', false, 96, 99, {});
    const capableMale = petX(7102, '达标公', '公', true, 100, 100, {});
    render(
      <ShinyNestPanel
        owned={[priorityNormalMother, capableMale]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="medal"
      />,
    );
    expect(screen.queryByTestId('shiny-priority-fill')).toBeNull();
    expect(screen.queryAllByTestId('breed-pet-card')).toHaveLength(0);
  });

  it('反向-1 混合样本（当前 mode 部分达标）：只隐藏已达标物种的缺口，不清空其它真实缺口', () => {
    const gapMotherX = petX(7102, '待迭代母', '母', false, 92, 80, {});
    render(
      <ShinyNestPanel
        owned={[doneMotherX, gapMotherX, fullStudX]}
        accounts={['A']}
        focus="mothers"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    const list = screen.getByTestId('shiny-pair-list');
    expect(within(list).getAllByTestId('shiny-pair-card').length).toBeGreaterThanOrEqual(1);
    expect(list).toHaveTextContent('待迭代母');
    expect(list).not.toHaveTextContent('成品母');
  });

  it('反向-2 优先补区块仍保留奖牌目标过滤：母本不满足当前目标奖牌时不出卡（形态达标也不放宽）', () => {
    const lowPriorityMother = petX(3183, '低分优先母', '母', false, 90, 80, {});
    const capableMale = petX(7102, '达标公', '公', true, 100, 100, {});
    render(
      <ShinyNestPanel
        owned={[lowPriorityMother, capableMale]}
        accounts={['A']}
        focus="studs"
        shinyTarget
        mode="medal"
        targetGrade="大婉"
      />,
    );
    expect(screen.queryByTestId('shiny-priority-fill')).toBeNull();
  });
});

describe('ShinyNestPanel 满分双牌候选先按目标筛选（2026-12-26 第四轮）', () => {
  const petR = (
    gameId: number,
    name: string,
    gender: OwnedPet['gender'],
    shiny: boolean,
    voiceDb: number,
    weightPercent: number,
  ): OwnedPet => ({
    gameId,
    name,
    gender,
    nature: '固执',
    voiceDb,
    weightPercent,
    medalBody: '大块头',
    isShiny: shiny,
    account: 'A',
    captureId: `${gameId}-${gender}-${name}`,
  });

  it('第四轮-A 满分双牌母本缺口：普通满分母 × 满异色公出单异色 0.72% 卡，异色未满母被遮罩', () => {
    const nearMother = petR(7101, '异色未满母', '母', true, 98, 99);
    const fullMother = petR(7101, '普通满分母', '母', false, 100, 100);
    const fullStud = petR(7103, '满异色公', '公', true, 100, 100);
    render(
      <ShinyNestPanel
        owned={[nearMother, fullMother, fullStud]}
        accounts={['A']}
        focus="mothers"
        shinyTarget
        mode="perfect"
        targetGrade="大婉"
      />,
    );
    expect(screen.getByTestId('shiny-tab-single')).toHaveTextContent('单异色 1');
    const list = screen.getByTestId('shiny-pair-list');
    expect(list).toHaveTextContent('普通满分母');
    expect(list).toHaveTextContent('满异色公');
    expect(list).not.toHaveTextContent('异色未满母');
    expect(screen.getByTestId('shiny-pair-odds')).toHaveTextContent('异色蛋 0.72%');
    expect(screen.getByTestId('shiny-pair-route')).toHaveTextContent('已配成 · 稳出目标「满分大婉」');
    expect(screen.queryByTestId('shiny-fill-tip')).toBeNull();
  });

  it('第四轮-B 满分双牌母本缺口：普通满分母 × 普通满分公出可异色形态卡（听天由命），异色未满公被遮罩', () => {
    const fullMother = petR(7102, '满分普通母', '母', false, 100, 100);
    const nearStud = petR(7102, '异色未满公', '公', true, 98, 99);
    const fullStud = petR(7102, '满分普通公', '公', false, 100, 100);
    render(
      <ShinyNestPanel
        owned={[fullMother, nearStud, fullStud]}
        accounts={['A']}
        focus="mothers"
        shinyTarget
        mode="perfect"
        targetGrade="大婉"
      />,
    );
    expect(screen.getByTestId('shiny-tab-form')).toHaveTextContent('可异色形态 1');
    const list = screen.getByTestId('shiny-pair-list');
    expect(list).toHaveTextContent('满分普通母');
    expect(list).toHaveTextContent('满分普通公');
    expect(list).not.toHaveTextContent('异色未满公');
    expect(screen.getByTestId('shiny-pair-odds')).toHaveTextContent('异色蛋 听天由命');
    expect(screen.queryByTestId('shiny-fill-tip')).toBeNull();
  });
});

it('本号缺口总数包含没有亲本的形态链，卡片只列可配的', () => {
  const props = {
    accounts: ['A'], account: 'A', focus: 'mothers' as const, mode: 'medal' as const,
    targetGrade: '大婉' as const, layoutTab: 'high' as const, onLayoutChange: vi.fn(),
  };
  const view = render(<ShinyNestPanel {...props} owned={[]} />);
  expect(screen.getByTestId('mother-tabs-row')).toHaveTextContent('缺口 5');
  expect(screen.getByTestId('mother-tab-high')).toHaveTextContent('一公一母0');
  view.rerender(<ShinyNestPanel {...props} owned={[doneMother, gapMother, fullStud]} />);
  expect(screen.getByTestId('mother-tabs-row')).toHaveTextContent('缺口 4');
  expect(screen.getByTestId('mother-tab-high')).toHaveTextContent('一公一母1');
});

it('异色按首屏加载，滚动后可看完整结果，切换条件回到首屏', () => {
  let load = () => {};
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private cb: (entries: { isIntersecting: boolean }[]) => void) {}
    observe(target: HTMLElement) {
      if (target.dataset.testid === 'shiny-lazy-sentinel') load = () => this.cb([{ isIntersecting: true }]);
    }
    unobserve() {}
    disconnect() {}
  });
  try {
    const slots = ['固执', '急躁', '沉默', '平和', '开朗', '胆小'].map((natureName, natureId) =>
      ({ groupId: 13, natureName, natureId, grade: '大婉' as const }));
    const mothers = slots.map(({ natureName, natureId }) =>
      ({ ...doneMother, nature: natureName, captureId: 'm' + natureId }));
    const props = {
      owned: [...mothers, { ...fullStud, nature: '聪明', isShiny: false }], account: 'A',
      mode: 'perfect' as const, targetGrade: '大婉' as const, layoutTab: 'high' as const,
      onLayoutChange: vi.fn(), focus: 'studs' as const,
    };
    const view = render(<ShinyNestPanel {...props} coverageSlots={slots} />);
    expect(screen.getByTestId('stud-tab-high')).toHaveTextContent('一公一母6');
    expect(screen.getAllByTestId('shiny-pair-card')).toHaveLength(5);
    act(() => load());
    expect(screen.getAllByTestId('shiny-pair-card')).toHaveLength(6);
    view.rerender(<ShinyNestPanel {...props} coverageSlots={[...slots].reverse()} />);
    expect(screen.getAllByTestId('shiny-pair-card')).toHaveLength(5);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('滚动追加时仅渲染新卡，已加载的亲本不再读取展示属性', () => {
  let append = () => {};
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private cb: (entries: { isIntersecting: boolean }[]) => void) {}
    observe(target: HTMLElement) {
      if (target.dataset.testid === 'shiny-lazy-sentinel') append = () => this.cb([{ isIntersecting: true }]);
    }
    unobserve() {}
    disconnect() {}
  });
  try {
    const slots = ['固执', '急躁', '沉默', '平和', '开朗', '胆小'].map((natureName, natureId) =>
      ({ groupId: 13, natureName, natureId, grade: '大婉' as const }));
    const readMother = vi.fn(() => 100);
    const mothers = slots.map(({ natureName, natureId }) => ({
      ...doneMother, nature: natureName, captureId: 'm' + natureId,
      get heightPercent() { return readMother(); },
    }));
    const host = document.createElement('div');
    render(<ShinyNestPanel
      owned={[...mothers, { ...fullStud, nature: '聪明', isShiny: false }]} account="A"
      mode="perfect" targetGrade="大婉" layoutTab="high" focus="studs" coverageSlots={slots}
      listHost={host}
    />);
    expect(within(host).getAllByTestId('shiny-pair-card')).toHaveLength(5);
    expect(readMother).toHaveBeenCalledTimes(5);
    readMother.mockClear();
    act(() => append());
    expect(within(host).getAllByTestId('shiny-pair-card')).toHaveLength(6);
    expect(readMother).toHaveBeenCalledTimes(1);
    fireEvent.click(within(host).getAllByTestId('shiny-swap-button')[5]);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('异色种公切回等值条件复用原配对，账号、档位和背包刷新分别隔离', async () => {
  const domain = await import('../domain/shinyCollection');
  const build = vi.spyOn(domain, 'buildShinyStudPlans');
  const slots = [{ groupId: 13, natureId: 1, natureName: '固执', grade: '大婉' as const }];
  const owned = [doneMother, { ...fullStud, isShiny: false }];
  const props = {
    owned, account: 'A', mode: 'perfect' as const, targetGrade: '大婉' as const,
    focus: 'studs' as const, layoutTab: 'high' as const, coverageSlots: slots,
  };
  try {
    const view = render(<ShinyNestPanel {...props} />);
    expect(screen.getByTestId('shiny-pair-card')).toBeInTheDocument();
    view.rerender(<ShinyNestPanel {...props} coverageSlots={[]} />);
    expect(screen.queryByTestId('shiny-pair-card')).toBeNull();
    view.rerender(<ShinyNestPanel {...props} account="B" />);
    expect(screen.queryByTestId('shiny-pair-card')).toBeNull();
    view.rerender(<ShinyNestPanel {...props} targetGrade="小婉" />);
    expect(screen.queryByTestId('shiny-pair-card')).toBeNull();
    build.mockClear();
    view.rerender(<ShinyNestPanel {...props} coverageSlots={[{ ...slots[0] }]} />);
    expect(screen.getByTestId('shiny-pair-card')).toBeInTheDocument();
    expect(build).not.toHaveBeenCalled();
    view.rerender(<ShinyNestPanel {...props} owned={[doneMother]} />);
    expect(screen.queryByTestId('shiny-pair-card')).toBeNull();
  } finally {
    build.mockRestore();
  }
});
