import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AccountSnapshot } from '../../domain/parseBackup';
import type { OwnedPet } from '../../domain/types';
import type { BlessingItem } from '../../domain/blessing';
import { petAvatarUrl } from '../../domain/petAvatar';
import {
  deleteBlessing,
  fetchBlessings,
  publishBlessings,
  revokeBlessings,
  updateBlessingNature,
} from '../../api/blessings';
import { BlessingPane } from './BlessingPane';
import { renderBlessingPosterPng } from './posterCanvas';

vi.mock('./posterCanvas', () => ({
  renderBlessingPosterPng: vi.fn(),
}));

vi.mock('../../api/blessings', () => ({
  fetchBlessings: vi.fn(),
  publishBlessings: vi.fn(),
  updateBlessingNature: vi.fn(),
  deleteBlessing: vi.fn(),
  revokeBlessings: vi.fn(),
}));

const mockFetch = vi.mocked(fetchBlessings);
const mockPublish = vi.mocked(publishBlessings);
const mockUpdate = vi.mocked(updateBlessingNature);
const mockDelete = vi.mocked(deleteBlessing);
const mockRevoke = vi.mocked(revokeBlessings);
const mockPoster = vi.mocked(renderBlessingPosterPng);

const item = (over: Partial<BlessingItem> = {}): BlessingItem => ({
  id: 'b1',
  ownerId: 'acc-b',
  ownerName: '阿乙',
  petKey: 'k1',
  gameAccount: '千度月',
  speciesId: 3457,
  speciesName: '月牙雪熊',
  isShiny: true,
  nature: '勇敢',
  natureByItem: false,
  speciality: '同乘',
  specialityId: 402,
  bonuses: [{ name: '物攻', value: 8 }, { name: '速度', value: 10 }],
  note: '',
  createdAt: Date.UTC(2026, 11, 28, 2, 0, 0),
  updatedAt: Date.UTC(2026, 11, 28, 2, 0, 0),
  mine: false,
  ...over,
});

const ITEMS: BlessingItem[] = [
  item({ id: 'b1' }),
  item({
    id: 'b2',
    ownerId: 'acc-a',
    ownerName: '阿甲',
    petKey: 'k2',
    gameAccount: '哈基米',
    isShiny: false,
    nature: '固执',
    speciality: '疾行',
    specialityId: 401,
    bonuses: [{ name: '生命', value: 9 }],
    mine: true,
  }),
  item({
    id: 'b3',
    ownerId: 'acc-b',
    petKey: 'k3',
    // 阿米亚特：图鉴里没有异色形态 → 不显示「原色」
    speciesId: 3014,
    speciesName: '阿米亚特',
    isShiny: false,
    nature: '固执',
    speciality: '',
    specialityId: null,
    bonuses: [],
  }),
  item({
    id: 'b4',
    petKey: 'k4',
    speciesId: 2600,
    speciesName: '恶魔狼',
    isShiny: true,
    nature: '急躁',
    natureByItem: true,
    speciality: '同乘',
    specialityId: 402,
  }),
];

const ownedPet = (over: Partial<OwnedPet> = {}): OwnedPet => ({
  gameId: 3457,
  name: '月牙雪熊',
  captureId: 'capture_7033299_9',
  gender: '母',
  nature: '勇敢',
  voiceDb: 0,
  medalBody: '',
  individualBonuses: [{ name: '物攻', value: 10 }, { name: '速度', value: 9 }],
  specialityId: 402,
  specialityText: '同乘',
  isShiny: true,
  account: '哈基米',
  ...over,
});

const SNAPSHOTS: AccountSnapshot[] = [{
  accountName: '哈基米',
  gameId: 7033299,
  exportedAt: '2026-12-28T00:00:00.000Z',
  importedAt: '2026-12-28T00:00:00.000Z',
  eggs: [],
  pets: [
    ownedPet(),
    ownedPet({ gameId: 3397, name: '圣羽翼王', captureId: 'capture_7033299_10', specialityId: undefined, specialityText: '' }),
    // 阿米亚特：可生蛋、没有异色形态（不显示「原色」）
    ownedPet({ gameId: 3014, name: '阿米亚特', captureId: 'capture_7033299_11', isShiny: false, nature: '调皮', specialityId: 502, specialityText: '无畏', individualBonuses: [{ name: '物攻', value: 9 }] }),
  ],
}];

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mockFetch.mockResolvedValue(ITEMS);
  mockPoster.mockResolvedValue('data:image/png;base64,AAAA');
});
afterEach(cleanup);

const renderPane = async () => {
  render(<BlessingPane me="acc-a" snapshots={SNAPSHOTS} />);
  await screen.findByTestId('blessing-list');
};

describe('精灵赐福', () => {
  test('列表：展示性格/三维/特长/发布者、异色与普通消耗、使用道具修改标注；无异色物种不显示原色', async () => {
    await renderPane();
    expect(screen.getByTestId('blessing-count')).toHaveTextContent('共 4 只 · 我的发布 1 只');
    expect(screen.getByTestId('blessing-rules')).not.toHaveTextContent('公共池');

    const shiny = screen.getByTestId('blessing-item-b1');
    expect(shiny).toHaveTextContent('月牙雪熊');
    expect(shiny).toHaveTextContent('异色');
    expect(shiny).toHaveTextContent('勇敢');
    expect(shiny).toHaveTextContent('同乘');
    expect(shiny).toHaveTextContent('物攻+8 · 速度+10');
    expect(shiny).toHaveTextContent('发布者：阿乙 · 千度月');
    expect(within(shiny).getByTestId('blessing-cost-b1')).toHaveTextContent('可赐福异色蛋 · 3 个祝福项坠');
    expect(within(shiny).queryByTestId('blessing-nature-by-item-b1')).toBeNull();

    const normal = screen.getByTestId('blessing-item-b2');
    expect(normal).toHaveTextContent('原色');
    expect(within(normal).getByTestId('blessing-cost-b2')).toHaveTextContent('可赐福普通蛋 · 1 个祝福项坠');
    // 只有自己发布的才有改性格 / 下架
    expect(within(normal).getByTestId('blessing-edit-b2')).toBeTruthy();
    expect(within(normal).getByTestId('blessing-remove-b2')).toBeTruthy();
    expect(within(shiny).queryByTestId('blessing-edit-b1')).toBeNull();

    // 手动改过性格 → 标注「使用道具修改」
    const edited = screen.getByTestId('blessing-item-b4');
    expect(edited).toHaveTextContent('急躁');
    expect(within(edited).getByTestId('blessing-nature-by-item-b4')).toHaveTextContent('使用道具修改');

    // 阿米亚特没有异色形态：不显示「原色」，只显示可赐福普通蛋；无特长 / 空三维照常
    const noShiny = screen.getByTestId('blessing-item-b3');
    expect(noShiny).toHaveTextContent('阿米亚特');
    expect(noShiny).not.toHaveTextContent('原色');
    expect(within(noShiny).getByTestId('blessing-cost-b3')).toHaveTextContent('可赐福普通蛋 · 1 个祝福项坠');
    expect(noShiny).toHaveTextContent('特长：无');
    expect(noShiny).toHaveTextContent('三维：—');
  });

  test('筛选：性格、特长、精灵输入框（模糊搜索、头像区分异色/原色、不写「异色头像」）', async () => {
    await renderPane();

    // 旧的原生下拉已全部替换成可展开面板
    expect(within(screen.getByTestId('blessing-filters')).queryByRole('combobox')).toBeNull();

    // 性格筛选：点瓦片展开背包同款 NatureFilterPanel，多选点选
    fireEvent.click(screen.getByTestId('blessing-filter-nature'));
    expect(screen.getByTestId('blessing-nature-panel')).toBeTruthy();
    expect(screen.getByTestId('blessing-nature-groups')).toBeTruthy();
    fireEvent.click(screen.getByTestId('filter-opt-nature-nature:固执'));
    expect(screen.queryByTestId('blessing-item-b1')).toBeNull();
    expect(screen.getByTestId('blessing-item-b2')).toBeTruthy();
    expect(screen.getByTestId('blessing-item-b3')).toBeTruthy();
    fireEvent.click(screen.getByTestId('blessing-filter-clear'));

    // 特长筛选：完整 10 个目录固定显示，点「疾行」只留疾行，再点取消；点「无特长」只留无特长
    fireEvent.click(screen.getByTestId('blessing-filter-speciality'));
    const specPanel = screen.getByTestId('blessing-speciality-panel');
    for (const name of ['同乘', '疾行', '奇袭', '灵巧', '无畏', '亲密', '家里蹲', '爱分享', '热心教', '慈悲为怀']) {
      expect(within(specPanel).getByTestId(`filter-opt-blessing-speciality-${name}`)).toHaveTextContent(name);
    }
    expect(within(specPanel).getByTestId('filter-opt-blessing-speciality-__none__')).toBeTruthy();
    fireEvent.click(within(specPanel).getByTestId('filter-opt-blessing-speciality-疾行'));
    expect(screen.getByTestId('blessing-item-b2')).toBeTruthy();
    expect(screen.queryByTestId('blessing-item-b1')).toBeNull();
    fireEvent.click(within(specPanel).getByTestId('filter-opt-blessing-speciality-疾行'));
    expect(screen.getByTestId('blessing-item-b1')).toBeTruthy();
    fireEvent.click(within(specPanel).getByTestId('filter-opt-blessing-speciality-__none__'));
    expect(screen.getByTestId('blessing-item-b3')).toBeTruthy();
    expect(screen.queryByTestId('blessing-item-b1')).toBeNull();
    expect(screen.queryByTestId('blessing-item-b2')).toBeNull();
    // 内联面板打开时点下方「清除筛选」：pointerdown 不得先把面板收起（否则真机上按钮位移、click 落空）
    const globalClear = screen.getByTestId('blessing-filter-clear');
    fireEvent.pointerDown(globalClear);
    expect(screen.getByTestId('blessing-speciality-panel')).toBeTruthy();
    fireEvent.click(globalClear);
    expect(screen.getByTestId('blessing-item-b1')).toBeTruthy();
    expect(screen.getByTestId('blessing-item-b2')).toBeTruthy();
    expect(screen.getByTestId('blessing-item-b3')).toBeTruthy();

    // 精灵筛选是输入框（不是弹层列表按钮）
    const input = screen.getByTestId('blessing-filter-species');
    expect(input.tagName).toBe('INPUT');
    expect(screen.queryByTestId('blessing-species-sheet')).toBeNull();
    expect(screen.queryByTestId('blessing-species-options')).toBeNull();

    // 中文模糊：月牙 → 月牙雪熊 异色 / 原色两条，各带对应头像，且不出现「异色头像」字样
    fireEvent.change(input, { target: { value: '月牙' } });
    const suggestions = screen.getByTestId('blessing-species-suggestions');
    expect(suggestions.textContent).not.toContain('异色头像');
    expect(suggestions.textContent).not.toContain('原色头像');
    const shinySug = within(suggestions).getByTestId('blessing-species-suggestion-3457:s');
    const normalSug = within(suggestions).getByTestId('blessing-species-suggestion-3457:n');
    expect(within(shinySug).getByTestId('pet-avatar').getAttribute('src')).toBe(petAvatarUrl(3457, 'shiny'));
    expect(within(normalSug).getByTestId('pet-avatar').getAttribute('src')).toBe(petAvatarUrl(3457, 'normal'));
    expect(within(shinySug).getByTestId('pet-avatar').getAttribute('src')).toContain('icon_yise.png');
    expect(within(normalSug).getByTestId('pet-avatar').getAttribute('src')).not.toContain('icon_yise.png');

    fireEvent.click(shinySug);
    expect(input).toHaveValue('月牙雪熊（异色）');
    expect(screen.getByTestId('blessing-item-b1')).toBeTruthy();
    expect(screen.queryByTestId('blessing-item-b2')).toBeNull();
    expect(screen.queryByTestId('blessing-item-b3')).toBeNull();

    // 清除后再输：拼音首字母 amyt → 阿米亚特（没有异色形态 → 不出现「原色」标签）
    fireEvent.click(screen.getByTestId('blessing-filter-species-clear'));
    expect(input).toHaveValue('');
    expect(screen.getByTestId('blessing-item-b2')).toBeTruthy();
    fireEvent.change(input, { target: { value: 'amyt' } });
    const sug2 = screen.getByTestId('blessing-species-suggestions');
    const amyt = within(sug2).getByTestId('blessing-species-suggestion-3014:n');
    expect(amyt).toHaveTextContent('阿米亚特');
    expect(amyt).not.toHaveTextContent('原色');

    // 拼音全拼 yueya
    fireEvent.change(input, { target: { value: 'yueya' } });
    expect(within(screen.getByTestId('blessing-species-suggestions')).getByTestId('blessing-species-suggestion-3457:s')).toBeTruthy();

    // 搜不到给提示
    fireEvent.change(input, { target: { value: '喷火龙' } });
    expect(screen.getByTestId('blessing-species-no-match')).toHaveTextContent('没有匹配的已发布精灵');

    // 选中 月牙雪熊（异色）+ 性格固执 → 无结果
    fireEvent.change(input, { target: { value: '月牙' } });
    fireEvent.click(within(screen.getByTestId('blessing-species-suggestions')).getByTestId('blessing-species-suggestion-3457:s'));
    fireEvent.click(screen.getByTestId('blessing-filter-nature'));
    fireEvent.click(screen.getByTestId('filter-opt-nature-nature:固执'));
    expect(screen.getByTestId('blessing-no-match')).toBeTruthy();
  });

  test('手动改性格：改完列表按新性格显示并标注「使用道具修改」', async () => {
    mockUpdate.mockResolvedValue(item({
      id: 'b2',
      ownerId: 'acc-a',
      ownerName: '阿甲',
      petKey: 'k2',
      gameAccount: '哈基米',
      isShiny: false,
      nature: '大胆',
      natureByItem: true,
      speciality: '疾行',
      specialityId: 401,
      mine: true,
    }));
    await renderPane();
    fireEvent.click(screen.getByTestId('blessing-edit-b2'));
    expect(screen.getByTestId('blessing-edit-sheet')).toBeTruthy();
    fireEvent.change(screen.getByTestId('blessing-edit-select'), { target: { value: '大胆' } });
    fireEvent.click(screen.getByTestId('blessing-edit-save'));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('b2', '大胆'));
    await waitFor(() => expect(screen.getByTestId('blessing-nature-b2')).toHaveTextContent('大胆'));
    expect(screen.getByTestId('blessing-nature-by-item-b2')).toHaveTextContent('使用道具修改');
    expect(screen.getByTestId('blessing-notice')).toHaveTextContent('使用道具修改');
  });

  test('下架：只删自己发布的，删后从列表消失', async () => {
    mockDelete.mockResolvedValue(undefined);
    await renderPane();
    fireEvent.click(screen.getByTestId('blessing-remove-b2'));
    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('b2'));
    await waitFor(() => expect(screen.queryByTestId('blessing-item-b2')).toBeNull());
    expect(screen.getByTestId('blessing-item-b1')).toBeTruthy();
    expect(screen.getByTestId('blessing-count')).toHaveTextContent('共 3 只 · 我的发布 0 只');
  });

  test('发布弹层：异色/普通切换、特长与性格筛选、无异色物种不显示原色；手动改性格随请求标注使用道具修改', async () => {
    const created = item({
      id: 'new-1',
      ownerId: 'acc-a',
      ownerName: '阿甲',
      petKey: '哈基米:capture_7033299_9',
      gameAccount: '哈基米',
      speciesId: 3457,
      speciesName: '月牙雪熊',
      isShiny: true,
      nature: '固执',
      natureByItem: true,
      speciality: '同乘',
      specialityId: 402,
      bonuses: [{ name: '物攻', value: 10 }, { name: '速度', value: 9 }],
      mine: true,
    });
    mockPublish.mockResolvedValue([created]);
    await renderPane();

    fireEvent.click(screen.getByTestId('blessing-publish-open'));
    const sheet = await screen.findByTestId('blessing-publish-sheet');
    const bearKey = '哈基米:capture_7033299_9';
    const amytKey = '哈基米:capture_7033299_11';
    expect(within(sheet).queryByTestId(`blessing-publish-pet-${bearKey}`)).toBeTruthy();
    expect(within(sheet).queryByTestId(`blessing-publish-pet-${amytKey}`)).toBeTruthy();
    // 传说精灵（圣羽翼王）不出现
    expect(sheet).not.toHaveTextContent('圣羽翼王');
    // 阿米亚特没有异色形态：不显示「原色」
    expect(within(sheet).getByTestId(`blessing-publish-pet-${amytKey}`)).not.toHaveTextContent('原色');
    expect(within(sheet).getByTestId(`blessing-publish-pet-${bearKey}`)).toHaveTextContent('异色');

    // 外观筛选：普通只留阿米亚特；异色只留月牙雪熊
    fireEvent.click(within(sheet).getByTestId('blessing-publish-tab-normal'));
    expect(within(sheet).queryByTestId(`blessing-publish-pet-${amytKey}`)).toBeTruthy();
    expect(within(sheet).queryByTestId(`blessing-publish-pet-${bearKey}`)).toBeNull();
    fireEvent.click(within(sheet).getByTestId('blessing-publish-tab-shiny'));
    expect(within(sheet).queryByTestId(`blessing-publish-pet-${bearKey}`)).toBeTruthy();
    expect(within(sheet).queryByTestId(`blessing-publish-pet-${amytKey}`)).toBeNull();
    fireEvent.click(within(sheet).getByTestId('blessing-publish-tab-all'));

    // 发布弹层同样改为内联多选面板（没有原生 select）
    expect(within(sheet).queryByRole('combobox')).toBeNull();
    // 特长筛选：同乘 → 只有月牙雪熊；再叠性格调皮 → 无结果；换特长无畏 → 阿米亚特
    fireEvent.click(within(sheet).getByTestId('blessing-publish-filter-speciality'));
    fireEvent.click(within(within(sheet).getByTestId('blessing-publish-speciality-panel')).getByTestId('filter-opt-blessing-publish-speciality-同乘'));
    expect(within(sheet).queryByTestId(`blessing-publish-pet-${bearKey}`)).toBeTruthy();
    expect(within(sheet).queryByTestId(`blessing-publish-pet-${amytKey}`)).toBeNull();
    fireEvent.click(within(sheet).getByTestId('blessing-publish-filter-nature'));
    fireEvent.click(within(sheet).getByTestId('blessing-publish-nature-show-all-toggle'));
    fireEvent.click(within(within(sheet).getByTestId('blessing-publish-nature-panel')).getByTestId('blessing-publish-filter-opt-nature-nature:调皮'));
    expect(within(sheet).getByTestId('blessing-publish-no-match')).toBeTruthy();
    fireEvent.click(within(sheet).getByTestId('blessing-publish-filter-speciality'));
    fireEvent.click(within(within(sheet).getByTestId('blessing-publish-speciality-panel')).getByTestId('filter-opt-blessing-publish-speciality-同乘'));
    fireEvent.click(within(within(sheet).getByTestId('blessing-publish-speciality-panel')).getByTestId('filter-opt-blessing-publish-speciality-无畏'));
    expect(within(sheet).queryByTestId(`blessing-publish-pet-${amytKey}`)).toBeTruthy();
    expect(within(sheet).queryByTestId(`blessing-publish-pet-${bearKey}`)).toBeNull();
    // 清空筛选
    fireEvent.click(within(sheet).getByTestId('filter-clear-blessing-publish-speciality'));
    fireEvent.click(within(sheet).getByTestId('blessing-publish-filter-nature'));
    fireEvent.click(within(within(sheet).getByTestId('blessing-publish-nature-panel')).getByTestId('blessing-publish-filter-clear-nature'));
    expect(within(sheet).getByTestId('blessing-publish-filtered-count')).toHaveTextContent('2');

    // 搜索并选一只月牙雪熊
    fireEvent.change(within(sheet).getByTestId('blessing-publish-search'), { target: { value: '月牙雪熊' } });
    const row = within(sheet).getByTestId(`blessing-publish-pet-${bearKey}`);
    expect(row).toHaveTextContent('月牙雪熊');
    expect(row).toHaveTextContent('异色');
    expect(row).toHaveTextContent('同乘');
    expect(row).toHaveTextContent('物攻+10 · 速度+9');
    expect(row).toHaveTextContent('可赐福异色蛋 · 3 个祝福项坠');
    fireEvent.click(within(row).getByTestId(`blessing-publish-check-${bearKey}`));
    expect(within(row).getByTestId(`blessing-publish-nature-${bearKey}`)).toHaveTextContent('勇敢');

    // 手动改性格为固执
    fireEvent.click(within(row).getByTestId(`blessing-publish-edit-${bearKey}`));
    fireEvent.change(within(row).getByTestId('blessing-publish-nature-select'), { target: { value: '固执' } });
    fireEvent.click(within(row).getByTestId('blessing-publish-nature-save'));
    expect(within(row).getByTestId(`blessing-publish-nature-${bearKey}`)).toHaveTextContent('固执');
    expect(within(row).getByTestId(`blessing-publish-by-item-${bearKey}`)).toHaveTextContent('使用道具修改');
    expect(row).toHaveTextContent('抓包：勇敢');

    // 进入发布前性格防呆核对步：未勾选确认前禁止提交
    fireEvent.click(screen.getByTestId('blessing-publish-next'));
    const confirmStep = await screen.findByTestId('blessing-publish-confirm-step');
    expect(confirmStep).toHaveTextContent('抓包无法识别性格是否用道具改过');
    expect(within(confirmStep).getByTestId(`blessing-confirm-nature-${bearKey}`)).toHaveTextContent('固执');
    expect(within(confirmStep).getByTestId(`blessing-confirm-by-item-${bearKey}`)).toHaveTextContent('使用道具修改');
    expect(screen.getByTestId('blessing-publish-submit')).toBeDisabled();
    fireEvent.click(screen.getByTestId('blessing-publish-submit'));
    expect(mockPublish).not.toHaveBeenCalled();

    // 勾选确认后解锁提交
    fireEvent.click(screen.getByTestId('blessing-nature-confirm-checkbox'));
    expect(screen.getByTestId('blessing-publish-submit')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('blessing-publish-submit'));
    await waitFor(() => expect(mockPublish).toHaveBeenCalledTimes(1));
    expect(mockPublish).toHaveBeenCalledWith([expect.objectContaining({
      petKey: bearKey,
      gameAccount: '哈基米',
      speciesId: 3457,
      speciesName: '月牙雪熊',
      isShiny: true,
      nature: '固执',
      natureByItem: true,
      speciality: '同乘',
      specialityId: 402,
      bonuses: [{ name: '物攻', value: 10 }, { name: '速度', value: 9 }],
    })]);
    // 发布成功后列表合并新条目、弹层关闭、提示已发布
    await waitFor(() => expect(screen.getByTestId('blessing-item-new-1')).toBeTruthy());
    await waitFor(() => expect(screen.queryByTestId('blessing-publish-sheet')).toBeNull());
    expect(screen.getByTestId('blessing-notice')).toHaveTextContent('已发布 1 只可赐福精灵');
    expect(screen.getByTestId('blessing-count')).toHaveTextContent('共 5 只 · 我的发布 2 只');
    // 刚发布的这一批进「回退上一步」栈
    expect(screen.getByTestId('blessing-undo-last')).toHaveTextContent('回退上一步（1）');
  });

  test('发布弹层：支持异色无特长与普通带特长、过滤普通无特长，特长筛选含仅看带特长/无特长、支持全选当前筛选与清空', async () => {
    const snapshotsWithMixed: AccountSnapshot[] = [{
      accountName: '哈基米',
      gameId: 7033299,
      exportedAt: '2026-12-28T00:00:00.000Z',
      importedAt: '2026-12-28T00:00:00.000Z',
      eggs: [],
      pets: [
        ownedPet(),
        ownedPet({ gameId: 3397, name: '圣羽翼王', captureId: 'capture_7033299_10', specialityId: undefined, specialityText: '' }),
        ownedPet({ gameId: 3014, name: '阿米亚特', captureId: 'capture_7033299_11', isShiny: false, nature: '调皮', specialityId: 502, specialityText: '无畏', individualBonuses: [{ name: '物攻', value: 9 }] }),
        // 异色无特长 → 允许展示与发布
        ownedPet({ gameId: 3083, name: '可爱猿', captureId: 'capture_7033299_12', isShiny: true, nature: '大胆', specialityId: undefined, specialityText: '' }),
        // 普通无特长 → 自动过滤不展示
        ownedPet({ gameId: 3122, name: '帽兜娃娃', captureId: 'capture_7033299_13', isShiny: false, nature: '大胆', specialityId: undefined, specialityText: '' }),
      ],
    }];
    render(<BlessingPane me="acc-a" snapshots={snapshotsWithMixed} />);
    await screen.findByTestId('blessing-list');
    fireEvent.click(screen.getByTestId('blessing-publish-open'));
    const sheet = await screen.findByTestId('blessing-publish-sheet');

    // 共 3 只（月牙雪熊 异色同乘、阿米亚特 普通无畏、可爱猿 异色无特长）；传说精灵与普通无特长（帽兜娃娃）不出现
    expect(within(sheet).getByTestId('blessing-publish-filtered-count')).toHaveTextContent('3');
    expect(within(sheet).queryByTestId('blessing-old-snapshot-hint')).toBeNull();
    expect(sheet).not.toHaveTextContent('帽兜娃娃');
    expect(within(sheet).getByTestId('blessing-publish-count')).not.toHaveTextContent('可选共');
    expect(within(sheet).getByTestId('blessing-publish-select-all')).toHaveTextContent('全选当前筛选（3）');
    expect(within(sheet).getByTestId('blessing-publish-selected-count')).toHaveTextContent('0');

    // 仅看带特长 → 2 只；无特长 → 1 只（异色可爱猿）
    fireEvent.click(within(sheet).getByTestId('blessing-publish-filter-speciality'));
    const pubSpec = () => within(within(sheet).getByTestId('blessing-publish-speciality-panel'));
    fireEvent.click(pubSpec().getByTestId('filter-opt-blessing-publish-speciality-__has__'));
    expect(within(sheet).getByTestId('blessing-publish-filtered-count')).toHaveTextContent('2');
    expect(within(sheet).getByTestId('blessing-publish-count')).toHaveTextContent('可选共 3 只');
    // 多选：仅看带特长 + 无特长 = 并集 3 只；取消「仅看带特长」后只剩无特长 1 只
    fireEvent.click(pubSpec().getByTestId('filter-opt-blessing-publish-speciality-__none__'));
    expect(within(sheet).getByTestId('blessing-publish-filtered-count')).toHaveTextContent('3');
    fireEvent.click(pubSpec().getByTestId('filter-opt-blessing-publish-speciality-__has__'));
    expect(within(sheet).getByTestId('blessing-publish-filtered-count')).toHaveTextContent('1');
    expect(within(sheet).getByTestId('blessing-publish-pet-哈基米:capture_7033299_12')).toHaveTextContent('可爱猿');

    // 按特长筛选「同乘」→ 待选 1 只
    fireEvent.click(pubSpec().getByTestId('filter-opt-blessing-publish-speciality-__none__'));
    fireEvent.click(pubSpec().getByTestId('filter-opt-blessing-publish-speciality-同乘'));
    expect(within(sheet).getByTestId('blessing-publish-filtered-count')).toHaveTextContent('1');
    expect(within(sheet).getByTestId('blessing-publish-select-all')).toHaveTextContent('全选当前筛选（1）');

    // 全选当前筛选：只选中筛出来的 1 只，底部按钮同步
    fireEvent.click(within(sheet).getByTestId('blessing-publish-select-all'));
    expect(within(sheet).getByTestId('blessing-publish-selected-count')).toHaveTextContent('1');
    expect(screen.getByTestId('blessing-publish-next')).toHaveTextContent('下一步：核对性格（1）');

    // 换成搜索「阿米」并全选：累加选中第 2 只
    fireEvent.click(pubSpec().getByTestId('filter-clear-blessing-publish-speciality'));
    fireEvent.change(within(sheet).getByTestId('blessing-publish-search'), { target: { value: '阿米' } });
    expect(within(sheet).getByTestId('blessing-publish-filtered-count')).toHaveTextContent('1');
    fireEvent.click(within(sheet).getByTestId('blessing-publish-select-all'));
    expect(within(sheet).getByTestId('blessing-publish-selected-count')).toHaveTextContent('2');
    expect(screen.getByTestId('blessing-publish-next')).toHaveTextContent('下一步：核对性格（2）');

    // 搜不到 → 0 只，全选按钮禁用
    fireEvent.change(within(sheet).getByTestId('blessing-publish-search'), { target: { value: '喷火龙' } });
    expect(within(sheet).getByTestId('blessing-publish-filtered-count')).toHaveTextContent('0');
    expect(within(sheet).getByTestId('blessing-publish-select-all')).toBeDisabled();
    expect(within(sheet).getByTestId('blessing-publish-no-match')).toBeTruthy();

    // 清空已选 → 归零
    fireEvent.click(within(sheet).getByTestId('blessing-publish-select-clear'));
    expect(within(sheet).getByTestId('blessing-publish-selected-count')).toHaveTextContent('0');
    expect(screen.getByTestId('blessing-publish-next')).toHaveTextContent('下一步：核对性格（0）');
  });

  test('批量撤回：勾选自己发布的精灵，全选/清空/撤回所选；别人的没有勾选框', async () => {
    mockFetch.mockResolvedValue([
      item({ id: 'm1', mine: true, petKey: 'mk1' }),
      item({ id: 'm2', mine: true, petKey: 'mk2', speciesId: 2600, speciesName: '恶魔狼' }),
      item({ id: 'o1', mine: false, petKey: 'ok1' }),
    ]);
    mockRevoke.mockResolvedValue(2);
    render(<BlessingPane me="acc-a" snapshots={SNAPSHOTS} />);
    expect(await screen.findByTestId('blessing-mine-bar')).toBeTruthy();
    expect(screen.getByTestId('blessing-mine-count')).toHaveTextContent('2');

    fireEvent.click(screen.getByTestId('blessing-select-mode'));
    expect(screen.getByTestId('blessing-bulk-panel')).toBeTruthy();
    expect(screen.getByTestId('blessing-pick-m1')).toBeTruthy();
    expect(screen.getByTestId('blessing-pick-m2')).toBeTruthy();
    // 别人发布的没有勾选框
    expect(screen.queryByTestId('blessing-pick-o1')).toBeNull();

    fireEvent.click(screen.getByTestId('blessing-pick-m1'));
    expect(screen.getByTestId('blessing-picked-count')).toHaveTextContent('1');
    expect(screen.getByTestId('blessing-revoke-picked')).toHaveTextContent('撤回所选（1）');

    fireEvent.click(screen.getByTestId('blessing-pick-all'));
    expect(screen.getByTestId('blessing-picked-count')).toHaveTextContent('2');
    fireEvent.click(screen.getByTestId('blessing-pick-clear'));
    expect(screen.getByTestId('blessing-picked-count')).toHaveTextContent('0');
    expect(screen.getByTestId('blessing-revoke-picked')).toBeDisabled();

    fireEvent.click(screen.getByTestId('blessing-pick-all'));
    fireEvent.click(screen.getByTestId('blessing-revoke-picked'));
    await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith(['m1', 'm2']));
    await waitFor(() => expect(screen.queryByTestId('blessing-item-m1')).toBeNull());
    expect(screen.queryByTestId('blessing-item-m2')).toBeNull();
    expect(screen.getByTestId('blessing-item-o1')).toBeTruthy();
    expect(screen.queryByTestId('blessing-mine-bar')).toBeNull();
    expect(screen.getByTestId('blessing-notice')).toHaveTextContent('已撤回所选 2 只');
  });

  test('回退上一步：撤回上次发布的那一批，再点继续回退更早一批', async () => {
    localStorage.setItem('roco.blessing.undo.acc-a', JSON.stringify([['m2'], ['m1']]));
    mockFetch.mockResolvedValue([
      item({ id: 'm1', mine: true, petKey: 'mk1' }),
      item({ id: 'm2', mine: true, petKey: 'mk2' }),
      item({ id: 'o1', mine: false, petKey: 'ok1' }),
    ]);
    mockRevoke.mockResolvedValue(1);
    render(<BlessingPane me="acc-a" snapshots={SNAPSHOTS} />);
    const undoBtn = await screen.findByTestId('blessing-undo-last');
    expect(undoBtn).toHaveTextContent('回退上一步（1）');

    fireEvent.click(undoBtn);
    await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith(['m1']));
    await waitFor(() => expect(screen.queryByTestId('blessing-item-m1')).toBeNull());
    expect(screen.getByTestId('blessing-item-m2')).toBeTruthy();
    expect(screen.getByTestId('blessing-notice')).toHaveTextContent('已回退上一步：撤回上次发布的 1 只');

    // 栈顶已弹出，剩下更早一批 m2
    await waitFor(() => expect(screen.getByTestId('blessing-undo-last')).toHaveTextContent('回退上一步（1）'));
    fireEvent.click(screen.getByTestId('blessing-undo-last'));
    await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith(['m2']));
    await waitFor(() => expect(screen.queryByTestId('blessing-mine-bar')).toBeNull());
  });

  test('导出图片：按勾选顺序分账号（带 UID）、账号内异色/原色分开，可预览并返回保留选择', async () => {
    const snapshots: AccountSnapshot[] = [
      {
        accountName: '哈基米',
        gameId: 7033299,
        exportedAt: '2026-12-31T00:00:00.000Z',
        importedAt: '2026-12-31T00:00:00.000Z',
        eggs: [],
        pets: [
          ownedPet({ account: '哈基米', captureId: 'capture_7033299_9', name: '月牙雪熊', gameId: 3457, isShiny: true, nature: '勇敢', specialityId: 402, specialityText: '同乘' }),
        ],
      },
      {
        accountName: '千度月',
        gameId: 8736494,
        exportedAt: '2026-12-31T00:00:00.000Z',
        importedAt: '2026-12-31T00:00:00.000Z',
        eggs: [],
        pets: [
          ownedPet({ account: '千度月', captureId: 'capture_8736494_1', name: '月牙雪熊', gameId: 3457, isShiny: true, nature: '勇敢', specialityId: 402, specialityText: '同乘' }),
          ownedPet({ account: '千度月', captureId: 'capture_8736494_2', name: '阿米亚特', gameId: 3014, isShiny: false, nature: '调皮', specialityId: 502, specialityText: '无畏', individualBonuses: [{ name: '物攻', value: 9 }] }),
        ],
      },
    ];
    render(<BlessingPane me="acc-a" snapshots={snapshots} />);
    await screen.findByTestId('blessing-list');
    fireEvent.click(screen.getByTestId('blessing-publish-open'));
    const sheet = await screen.findByTestId('blessing-publish-sheet');

    // 未选时导出按钮禁用
    expect(within(sheet).getByTestId('blessing-poster-export')).toBeDisabled();

    // 先勾千度月（异色 + 原色），再勾哈基米（异色）→ 决定账号顺序 1.千度月 2.哈基米
    fireEvent.click(within(sheet).getByTestId('blessing-publish-check-千度月:capture_8736494_1'));
    fireEvent.click(within(sheet).getByTestId('blessing-publish-check-千度月:capture_8736494_2'));
    fireEvent.click(within(sheet).getByTestId('blessing-publish-check-哈基米:capture_7033299_9'));
    expect(within(sheet).getByTestId('blessing-poster-export')).toHaveTextContent('导出图片（3）');

    fireEvent.click(within(sheet).getByTestId('blessing-poster-export'));
    await waitFor(() => expect(mockPoster).toHaveBeenCalledTimes(1));
    const groups = mockPoster.mock.calls[0][0];
    expect(groups.map((g) => [g.seq, g.account, g.uid])).toEqual([
      [1, '千度月', '8736494'],
      [2, '哈基米', '7033299'],
    ]);
    expect(groups[0].shiny.map((p) => p.name)).toEqual(['月牙雪熊']);
    expect(groups[0].normal.map((p) => p.name)).toEqual(['阿米亚特']);
    expect(groups[0].total).toBe(2);
    expect(groups[1].shiny.map((p) => p.name)).toEqual(['月牙雪熊']);
    expect(groups[1].normal).toEqual([]);
    expect(groups[1].total).toBe(1);
    // 每条带性格 / 三维 / 特长
    expect(groups[0].shiny[0]).toMatchObject({ nature: '勇敢', speciality: '同乘', bonuses: [{ name: '物攻', value: 10 }, { name: '速度', value: 9 }], isShiny: true });

    // 图片预览 + 保存按钮
    const img = await screen.findByTestId('blessing-poster-preview');
    expect(img.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(screen.getByTestId('blessing-poster-hint')).toHaveTextContent('共 3 只 · 2 个账号');
    expect(screen.getByTestId('blessing-poster-download')).toHaveTextContent('保存图片');

    // 返回选择：选择仍然保留
    fireEvent.click(screen.getByTestId('blessing-poster-back'));
    expect(await screen.findByTestId('blessing-publish-sheet')).toBeTruthy();
    expect(screen.getByTestId('blessing-publish-next')).toHaveTextContent('下一步：核对性格（3）');
    expect(screen.getByTestId('blessing-poster-export')).toHaveTextContent('导出图片（3）');
  });

  test('主列表「我的发布」操作条可直接导出分享图并弹窗预览', async () => {
    await renderPane();
    const exportBtn = screen.getByTestId('blessing-export-mine-poster');
    expect(exportBtn).toHaveTextContent('导出分享图');
    fireEvent.click(exportBtn);
    await waitFor(() => expect(mockPoster).toHaveBeenCalledTimes(1));
    const groups = mockPoster.mock.calls[0][0];
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ seq: 1, account: '哈基米', uid: '7033299', total: 1 });
    expect(groups[0].normal.map((p) => p.name)).toEqual(['月牙雪熊']);
    const preview = await screen.findByTestId('blessing-mine-poster-preview');
    expect(preview.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(screen.getByTestId('blessing-mine-poster-hint')).toHaveTextContent('共 1 只 · 1 个账号');
    expect(screen.getByTestId('blessing-mine-poster-download')).toHaveTextContent('保存图片');
    fireEvent.click(screen.getByTestId('blessing-mine-poster-close'));
    await waitFor(() => expect(screen.queryByTestId('blessing-mine-poster-sheet')).toBeNull());
  });

  test('S0 空池与空态区分：无快照提示先导入，有快照但无可发布精灵提示门槛口径', async () => {
    mockFetch.mockResolvedValue([]);
    render(<BlessingPane me="acc-a" snapshots={[]} />);
    expect(await screen.findByTestId('blessing-empty')).toHaveTextContent('还没有人发布可赐福精灵');
    fireEvent.click(screen.getByTestId('blessing-publish-open'));
    expect(await screen.findByTestId('blessing-publish-empty')).toHaveTextContent('本机还没有采集数据，请先去首页/我的导入采集快照');
    expect(screen.queryByTestId('blessing-old-snapshot-hint')).toBeNull();
    cleanup();

    const onlyExcludedOrNormalNoSpec: AccountSnapshot[] = [{
      accountName: '哈基米',
      gameId: 7033299,
      exportedAt: '2026-12-28T00:00:00.000Z',
      importedAt: '2026-12-28T00:00:00.000Z',
      eggs: [],
      pets: [
        ownedPet({ gameId: 3397, name: '圣羽翼王', captureId: 'cap-ex' }),
        ownedPet({ gameId: 3083, name: '可爱猿', captureId: 'cap-norm-none', isShiny: false, specialityId: undefined, specialityText: '' }),
      ],
    }];
    render(<BlessingPane me="acc-a" snapshots={onlyExcludedOrNormalNoSpec} />);
    await screen.findByTestId('blessing-empty');
    fireEvent.click(screen.getByTestId('blessing-publish-open'));
    expect(await screen.findByTestId('blessing-publish-empty')).toHaveTextContent('当前仅支持发布异色精灵或带特长的普通精灵（或已采集的可发布精灵均已发布）');
  });

  test('规则精简顶栏 + 玩法说明弹窗：统一收纳赐福效果、消耗限制（含发布门槛）与自报防错说明', async () => {
    await renderPane();
    const rulesBar = screen.getByTestId('blessing-rules');
    expect(rulesBar).toHaveTextContent('玩法说明');
    expect(rulesBar).toHaveTextContent('复制性格 / 三维 / 特长 · 异色 3 项坠 / 普通 1 项坠');
    expect(screen.queryByTestId('blessing-rules-modal')).toBeNull();

    fireEvent.click(screen.getByTestId('blessing-rules-open'));
    const modal = await screen.findByTestId('blessing-rules-modal');
    expect(modal).toHaveTextContent('赐福效果');
    expect(modal).toHaveTextContent('消耗与限制');
    expect(modal).toHaveTextContent('仅支持发布异色精灵或带特长的普通精灵（普通无特长及不可生蛋的传说/通行证/典藏已自动排除）');
    expect(modal).toHaveTextContent('自报互助与防错');
    expect(modal).toHaveTextContent('手动自报发布');

    fireEvent.click(screen.getByTestId('blessing-rules-close'));
    await waitFor(() => expect(screen.queryByTestId('blessing-rules-modal')).toBeNull());
  });

  test('发布前性格防呆确认步：旧快照缺少特长字段时展示温和提示，异色无特长可返回重选、内联改性格并成功发布', async () => {
    const legacySnapshots: AccountSnapshot[] = [{
      accountName: '哈基米',
      gameId: 7033299,
      exportedAt: '2026-12-28T00:00:00.000Z',
      importedAt: '2026-12-28T00:00:00.000Z',
      eggs: [],
      pets: [
        ownedPet({ gameId: 3083, name: '可爱猿', captureId: 'cap-legacy-1', isShiny: true, nature: '大胆', specialityId: undefined, specialityText: '' }),
        ownedPet({ gameId: 3122, name: '帽兜娃娃', captureId: 'cap-legacy-2', isShiny: false, nature: '固执', specialityId: undefined, specialityText: '' }),
      ],
    }];
    mockPublish.mockResolvedValue([
      item({
        id: 'legacy-pub-1',
        ownerId: 'acc-a',
        petKey: '哈基米:cap-legacy-1',
        speciesId: 3083,
        speciesName: '可爱猿',
        isShiny: true,
        nature: '开朗',
        natureByItem: true,
        speciality: '',
        specialityId: null,
        mine: true,
      }),
    ]);
    render(<BlessingPane me="acc-a" snapshots={legacySnapshots} />);
    await screen.findByTestId('blessing-list');
    fireEvent.click(screen.getByTestId('blessing-publish-open'));
    const sheet = await screen.findByTestId('blessing-publish-sheet');
    expect(within(sheet).getByTestId('blessing-old-snapshot-hint')).toHaveTextContent(
      '当前快照未含特长字段，已显示异色精灵；重新采集导入后可同步显示带特长的普通精灵',
    );
    expect(sheet).not.toHaveTextContent('帽兜娃娃');
    const key = '哈基米:cap-legacy-1';
    fireEvent.click(within(sheet).getByTestId(`blessing-publish-check-${key}`));
    fireEvent.click(screen.getByTestId('blessing-publish-next'));

    const confirmStep = await screen.findByTestId('blessing-publish-confirm-step');
    // 在核对步直接内联改性格
    fireEvent.click(within(confirmStep).getByTestId(`blessing-confirm-edit-${key}`));
    fireEvent.change(within(confirmStep).getByTestId('blessing-publish-nature-select'), { target: { value: '开朗' } });
    fireEvent.click(within(confirmStep).getByTestId('blessing-publish-nature-save'));
    expect(within(confirmStep).getByTestId(`blessing-confirm-nature-${key}`)).toHaveTextContent('开朗');
    expect(within(confirmStep).getByTestId(`blessing-confirm-by-item-${key}`)).toHaveTextContent('使用道具修改');

    // 点返回重选再进核对步，已选与改过的性格保留
    fireEvent.click(screen.getByTestId('blessing-publish-back'));
    expect(await screen.findByTestId('blessing-publish-list')).toBeTruthy();
    fireEvent.click(screen.getByTestId('blessing-publish-next'));
    expect(await screen.findByTestId('blessing-publish-confirm-step')).toBeTruthy();
    expect(screen.getByTestId('blessing-publish-submit')).toBeDisabled();

    // 勾选确认并发布
    fireEvent.click(screen.getByTestId('blessing-nature-confirm-checkbox'));
    fireEvent.click(screen.getByTestId('blessing-publish-submit'));
    await waitFor(() => expect(mockPublish).toHaveBeenCalledWith([expect.objectContaining({
      petKey: key,
      speciesId: 3083,
      speciesName: '可爱猿',
      isShiny: true,
      nature: '开朗',
      natureByItem: true,
      speciality: '',
      specialityId: null,
    })]));
  });

  test('RV-189：未登录时禁用发布按钮，不进入选精灵发布流程', async () => {
    render(<BlessingPane me="" snapshots={SNAPSHOTS} />);
    await screen.findByTestId('blessing-list');
    const openBtn = screen.getByTestId('blessing-publish-open');
    expect(openBtn).toBeDisabled();
    expect(screen.getByTestId('blessing-login-hint')).toHaveTextContent('登录小布账号后才能发布');
    fireEvent.click(openBtn);
    expect(screen.queryByTestId('blessing-publish-sheet')).toBeNull();
  });

  test('RV-184：分批发布中途失败时保留弹层与剩余选择，明确展示成功/失败数与原因', async () => {
    const pets120: OwnedPet[] = Array.from({ length: 120 }, (_, i) => ownedPet({
      captureId: `cap_${i + 1}`,
      gameId: 3457,
      name: '月牙雪熊',
      specialityId: 402,
      specialityText: '同乘',
    }));
    const bigSnapshots: AccountSnapshot[] = [{
      accountName: '哈基米',
      gameId: 7033299,
      exportedAt: '2026-12-28T00:00:00.000Z',
      importedAt: '2026-12-28T00:00:00.000Z',
      eggs: [],
      pets: pets120,
    }];
    mockFetch.mockResolvedValue([]);
    mockPublish
      .mockResolvedValueOnce(
        Array.from({ length: 100 }, (_, i) => item({
          id: `pub-${i + 1}`,
          ownerId: 'acc-a',
          petKey: `哈基米:cap_${i + 1}`,
          mine: true,
        })),
      )
      .mockRejectedValueOnce(new Error('服务繁忙，请稍后再试'));

    render(<BlessingPane me="acc-a" snapshots={bigSnapshots} />);
    await screen.findByTestId('blessing-empty');
    fireEvent.click(screen.getByTestId('blessing-publish-open'));
    const sheet = await screen.findByTestId('blessing-publish-sheet');
    fireEvent.click(within(sheet).getByTestId('blessing-publish-select-all'));
    expect(within(sheet).getByTestId('blessing-publish-selected-count')).toHaveTextContent('120');

    fireEvent.click(screen.getByTestId('blessing-publish-next'));
    await screen.findByTestId('blessing-publish-confirm-step');
    fireEvent.click(screen.getByTestId('blessing-nature-confirm-checkbox'));
    fireEvent.click(screen.getByTestId('blessing-publish-submit'));
    const errEl = await screen.findByTestId('blessing-publish-error');
    expect(errEl).toHaveTextContent('已成功 100 只，剩余 20 只失败：服务繁忙，请稍后再试');
    // 弹层未关闭，且保留剩余 20 只未成功的选中项
    expect(screen.getByTestId('blessing-publish-sheet')).toBeTruthy();
    expect(screen.getByTestId('blessing-publish-submit')).toHaveTextContent('确认发布（20）');
  });
});
