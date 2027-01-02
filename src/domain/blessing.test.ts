import { describe, expect, test } from 'vitest';
import type { AccountSnapshot } from './parseBackup';
import type { OwnedPet } from './types';
import { allNatureNames } from '../data/catalog';
import {
  BLESSING_EXCLUDED_SPECIES,
  BLESSING_SPECIALITY_ORDER,
  HAS_SPECIALITY,
  NO_SPECIALITY,
  blessablePetsOf,
  blessingCostOf,
  blessingNatureOptions,
  blessingSpecialityMatches,
  blessingSpecialityOptions,
  blessingSpeciesOptionLabel,
  blessingSpeciesOptions,
  filterBlessings,
  formatBlessingBonuses,
  isBlessExcluded,
  searchBlessingSpecies,
  speciesHasShiny,
  toBlessingPublishInput,
  type BlessingItem,
} from './blessing';

const pet = (over: Partial<OwnedPet> = {}): OwnedPet => ({
  gameId: 3457,
  name: '月牙雪熊',
  captureId: 'capture_7033299_1',
  gender: '母',
  nature: '勇敢',
  voiceDb: 0,
  medalBody: '',
  isShiny: true,
  account: '哈基米',
  ...over,
});

const snap = (accountName: string, pets: OwnedPet[]): AccountSnapshot => ({
  accountName,
  gameId: 1001,
  exportedAt: '2026-12-28T00:00:00.000Z',
  importedAt: '2026-12-28T00:00:00.000Z',
  pets,
  eggs: [],
});

const item = (over: Partial<BlessingItem> = {}): BlessingItem => ({
  id: 'b1',
  ownerId: 'acc-a',
  ownerName: '阿甲',
  petKey: 'k1',
  gameAccount: '哈基米',
  speciesId: 3457,
  speciesName: '月牙雪熊',
  isShiny: true,
  nature: '勇敢',
  natureByItem: false,
  speciality: '同乘',
  specialityId: 402,
  bonuses: [{ name: '物攻', value: 8 }, { name: '速度', value: 10 }],
  note: '',
  createdAt: 1000,
  updatedAt: 1000,
  mine: false,
  ...over,
});

describe('赐福消耗与目标（异色 3 个 / 普通 1 个）', () => {
  test('异色精灵 → 异色蛋 3 个祝福项坠；普通精灵 → 普通蛋 1 个', () => {
    expect(blessingCostOf(true)).toMatchObject({ target: '异色蛋', cost: 3 });
    expect(blessingCostOf(true).label).toContain('异色蛋');
    expect(blessingCostOf(true).label).toContain('3');
    expect(blessingCostOf(false)).toMatchObject({ target: '普通蛋', cost: 1 });
    expect(blessingCostOf(false).label).toContain('普通蛋');
    expect(blessingCostOf(false).label).toContain('1');
  });
});

describe('不能生蛋的特殊精灵排除：传说 / 通行证 / 典藏（整条进化链）', () => {
  test('传说链、通行证链、迪莫/呱呱/阿布等收藏精灵全部排除，普通精灵不排除', () => {
    expect(BLESSING_EXCLUDED_SPECIES.size).toBe(60);
    // 传说：圣羽翼王 / 里奥 / 小帕尔 / 龙息帕尔 / 凡雀 / 加益 / 加尔 / 黑化加尔
    for (const id of [3397, 3395, 3180, 3182, 3392, 3231, 3232, 3233]) expect(isBlessExcluded(id)).toBe(true);
    // 通行证：绒仙子 / 绒绒 / 离心舞者 / 足尖元件 / 疾光千兽 / 犀角鸟 / 辉光幕机
    for (const id of [3246, 3244, 3719, 3718, 3311, 3309, 3734]) expect(isBlessExcluded(id)).toBe(true);
    // 典藏/特殊：迪莫系 / 学院呱呱 / 阿布系 / 冥古龙 / 琉璃君主
    for (const id of [3004, 5025, 5028, 3620, 3168, 5068, 3798, 5066]) expect(isBlessExcluded(id)).toBe(true);
    // 普通可生蛋：月牙雪熊 / 帽兜娃娃 / 阿米亚特 / 星尘虫
    for (const id of [3457, 3122, 3014, 3398]) expect(isBlessExcluded(id)).toBe(false);
  });

  test('图鉴里没有异色形态的物种不显示「原色」（speciesHasShiny）', () => {
    expect(speciesHasShiny(3457)).toBe(true); // 月牙雪熊 有异色
    expect(speciesHasShiny(3320)).toBe(true); // 粉耳星兔 有异色
    expect(speciesHasShiny(3014)).toBe(false); // 阿米亚特 无异色
    expect(speciesHasShiny(3398)).toBe(false); // 星尘虫 无异色
  });

  test('blessablePetsOf 剔除传说/通行证/典藏、无名条目，并保留特长与三维', () => {
    const pets = blessablePetsOf([
      snap('哈基米', [
        pet({ captureId: 'c1', specialityId: 402, specialityText: '同乘', individualBonuses: [{ name: '物攻', value: 10 }] }),
        pet({ captureId: 'c2', name: '绒仙子', gameId: 3246 }), // 通行证 → 排除
        pet({ captureId: 'c3', name: '圣羽翼王', gameId: 3397 }), // 传说 → 排除
        pet({ captureId: 'c4', gameId: 999999, name: '' }), // 图鉴无收录且无名 → 排除
        pet({ captureId: 'c6', name: '迪莫', gameId: 3004 }), // 典藏 → 排除
        pet({ captureId: 'c7', name: '阿布', gameId: 3168 }), // 典藏 → 排除
        pet({ captureId: 'c8', name: '学院呱呱', gameId: 3620 }), // 特殊 → 排除
      ]),
      snap('千度月', [pet({ captureId: 'c5', account: '千度月', isShiny: false, nature: '固执', specialityId: 401, specialityText: '疾行' })]),
    ]);
    expect(pets.map((p) => p.petKey)).toEqual(['哈基米:c1', '千度月:c5']);
    const first = pets[0];
    expect(first).toMatchObject({
      speciesId: 3457,
      name: '月牙雪熊',
      isShiny: true,
      originalNature: '勇敢',
      nature: '勇敢',
      natureByItem: false,
      speciality: '同乘',
      specialityId: 402,
      bonuses: [{ name: '物攻', value: 10 }],
      account: '哈基米',
    });
    expect(pets[1]).toMatchObject({ isShiny: false, nature: '固执', speciality: '疾行', specialityId: 401 });
  });

  test('门槛口径：异色无特长与普通带特长保留，普通无特长自动过滤；异色特长为「无」或空时归一化为空字符串与 null specialityId', () => {
    const pets = blessablePetsOf([snap('哈基米', [
      // 异色无特长 / 老快照 → 保留并归一化为空串与 null
      pet({ captureId: 'c1', isShiny: true, specialityId: 1, specialityText: '无' }),
      pet({ captureId: 'c2', isShiny: true, specialityText: '', specialityId: undefined }),
      pet({ captureId: 'c3', isShiny: true, specialityId: 402, specialityText: '同乘' }),
      pet({ captureId: 'c4', isShiny: true, specialityText: undefined, specialityId: 402 }),
      // 普通带特长 → 保留
      pet({ captureId: 'c5', isShiny: false, specialityId: 401, specialityText: '疾行' }),
      // 普通无特长 → 过滤
      pet({ captureId: 'c6', isShiny: false, specialityId: 1, specialityText: '无' }),
      pet({ captureId: 'c7', isShiny: false, specialityText: '', specialityId: undefined }),
      pet({ captureId: 'c8', isShiny: false, specialityText: undefined, specialityId: 402 }),
    ])]);
    expect(pets.map((p) => p.petKey)).toEqual(['哈基米:c1', '哈基米:c2', '哈基米:c3', '哈基米:c4', '哈基米:c5']);
    expect(pets[0]).toMatchObject({ isShiny: true, speciality: '', specialityId: null });
    expect(pets[1]).toMatchObject({ isShiny: true, speciality: '', specialityId: null });
    expect(pets[2]).toMatchObject({ isShiny: true, speciality: '同乘', specialityId: 402 });
    expect(pets[3]).toMatchObject({ isShiny: true, speciality: '', specialityId: null });
    expect(pets[4]).toMatchObject({ isShiny: false, speciality: '疾行', specialityId: 401 });
  });

  test('老备份没有 captureId 时生成稳定的 petKey（同输入同 key）', () => {
    const legacy = pet({ captureId: undefined, boxGroup: '盒子01', boxNumber: 1, slotOrder: 8, specialityId: 402, specialityText: '同乘' });
    const a = blessablePetsOf([snap('哈基米', [legacy])]);
    const b = blessablePetsOf([snap('哈基米', [legacy])]);
    expect(a[0].petKey).toBe(b[0].petKey);
    expect(a[0].petKey).toContain('哈基米:');
    expect(a[0].petKey).toContain('盒子01');
  });

  test('RV-185：玩家自定义昵称不混入物种名，按 speciesId 查权威图鉴名展示与搜索', () => {
    const nicknamed = blessablePetsOf([
      snap('哈基米', [
        pet({ captureId: 'c-nick', gameId: 3457, name: '旺财', specialityId: 402, specialityText: '同乘' }),
      ]),
    ]);
    expect(nicknamed).toHaveLength(1);
    expect(nicknamed[0].name).toBe('月牙雪熊');
    expect(toBlessingPublishInput(nicknamed[0]).speciesName).toBe('月牙雪熊');

    const options = blessingSpeciesOptions([
      item({ id: 'legacy-nick', speciesId: 3457, speciesName: '旺财', isShiny: true }),
    ]);
    expect(options[0].speciesName).toBe('月牙雪熊');
    expect(searchBlessingSpecies(options, '月牙').map((o) => o.key)).toEqual(['3457:s']);
    expect(searchBlessingSpecies(options, '旺财')).toEqual([]);
  });

  test('toBlessingPublishInput 使用手动改后的性格并带 natureByItem', () => {
    const [bear] = blessablePetsOf([snap('哈基米', [pet({ specialityId: 402, specialityText: '同乘' })])]);
    const edited = { ...bear, nature: '固执', natureByItem: true };
    const payload = toBlessingPublishInput(edited);
    expect(payload).toMatchObject({
      petKey: '哈基米:capture_7033299_1',
      gameAccount: '哈基米',
      speciesId: 3457,
      speciesName: '月牙雪熊',
      isShiny: true,
      nature: '固执',
      natureByItem: true,
      speciality: '同乘',
      specialityId: 402,
    });
    expect(toBlessingPublishInput(bear).natureByItem).toBe(false);
  });
});

describe('筛选：性格 / 特长 / 精灵（按外观区分）', () => {
  const items: BlessingItem[] = [
    item({ id: 'a', petKey: 'k1', speciesId: 3457, speciesName: '月牙雪熊', isShiny: true, nature: '勇敢', speciality: '同乘' }),
    item({ id: 'b', petKey: 'k2', speciesId: 3457, speciesName: '月牙雪熊', isShiny: false, nature: '固执', speciality: '疾行' }),
    item({ id: 'c', petKey: 'k3', speciesId: 3083, speciesName: '可爱猿', isShiny: false, nature: '勇敢', speciality: '' }),
  ];

  test('按性格筛选', () => {
    expect(filterBlessings(items, { nature: '勇敢' }).map((x) => x.id)).toEqual(['a', 'c']);
    expect(filterBlessings(items, { nature: '固执' }).map((x) => x.id)).toEqual(['b']);
  });

  test('按特长筛选（含「无特长」）', () => {
    expect(filterBlessings(items, { speciality: '同乘' }).map((x) => x.id)).toEqual(['a']);
    expect(filterBlessings(items, { speciality: NO_SPECIALITY }).map((x) => x.id)).toEqual(['c']);
    expect(filterBlessings(items, { speciality: '疾行' }).map((x) => x.id)).toEqual(['b']);
  });

  test('多选筛选：同组并集、组间交集；兼容 Set；无特长/仅看带特长与具名特长并集', () => {
    const ids = (filter: Parameters<typeof filterBlessings>[1]) =>
      filterBlessings(items, filter).map((x) => x.id);
    expect(ids({ nature: ['勇敢', '固执'] })).toEqual(['a', 'b', 'c']);
    expect(ids({ speciality: ['同乘', '疾行'] })).toEqual(['a', 'b']);
    expect(ids({ speciality: new Set(['同乘', '疾行']) })).toEqual(['a', 'b']);
    // 跨组 AND：性格选勇敢，特长选同乘 → 只剩 a；勇敢 + 无特长 → c
    expect(ids({ nature: ['勇敢'], speciality: ['同乘'] })).toEqual(['a']);
    expect(ids({ nature: ['勇敢'], speciality: [NO_SPECIALITY] })).toEqual(['c']);
    // 同一特长组内：具名 + 无特长 = 并集；仅看带特长 = 有特长的 a/b
    expect(ids({ speciality: ['同乘', NO_SPECIALITY] })).toEqual(['a', 'c']);
    expect(ids({ speciality: [HAS_SPECIALITY] })).toEqual(['a', 'b']);
    expect(ids({ speciality: [HAS_SPECIALITY, NO_SPECIALITY] })).toEqual(['a', 'b', 'c']);
    expect(blessingSpecialityMatches('同乘', [])).toBe(true);
    expect(blessingSpecialityMatches('同乘', [HAS_SPECIALITY])).toBe(true);
    expect(blessingSpecialityMatches('', [HAS_SPECIALITY])).toBe(false);
    expect(blessingSpecialityMatches('', [NO_SPECIALITY])).toBe(true);
  });

  test('按精灵筛选：同种精灵的异色 / 原色分开，可以只筛异色', () => {
    expect(filterBlessings(items, { species: '3457:s' }).map((x) => x.id)).toEqual(['a']);
    expect(filterBlessings(items, { species: '3457:n' }).map((x) => x.id)).toEqual(['b']);
    expect(filterBlessings(items, { species: '3083:n' }).map((x) => x.id)).toEqual(['c']);
    // 组合筛选
    expect(filterBlessings(items, { nature: '勇敢', speciality: '同乘', species: '3457:s' }).map((x) => x.id)).toEqual(['a']);
    expect(filterBlessings(items, { nature: '固执', species: '3457:s' })).toEqual([]);
  });

  test('精灵筛选项按 物种+外观 去重计数（异色 / 原色各一条）', () => {
    const options = blessingSpeciesOptions(items);
    expect(options).toEqual(expect.arrayContaining([
      { key: '3457:s', speciesId: 3457, speciesName: '月牙雪熊', isShiny: true, count: 1 },
      { key: '3457:n', speciesId: 3457, speciesName: '月牙雪熊', isShiny: false, count: 1 },
      { key: '3083:n', speciesId: 3083, speciesName: '可爱猿', isShiny: false, count: 1 },
    ]));
    expect(options).toHaveLength(3);
  });

  test('性格筛选项始终给完整 30 种目录，不再随当前数据缺项', () => {
    expect(blessingNatureOptions(items)).toEqual(allNatureNames);
    expect(blessingNatureOptions([])).toEqual(allNatureNames);
  });

  test('特长筛选项始终完整 10 个目录；观测到的目录外旧值排末尾', () => {
    expect(blessingSpecialityOptions()).toEqual(BLESSING_SPECIALITY_ORDER);
    expect(blessingSpecialityOptions()).toHaveLength(10);
    const withExtra = blessingSpecialityOptions([
      item({ speciality: '旧特长' }),
      item({ speciality: '同乘' }),
      item({ speciality: '' }),
    ]);
    expect(withExtra.slice(0, 10)).toEqual(BLESSING_SPECIALITY_ORDER);
    expect(withExtra[10]).toBe('旧特长');
  });

  test('三维格式化：物攻+8 · 速度+10；空为 —', () => {
    expect(formatBlessingBonuses([{ name: '物攻', value: 8 }, { name: '速度', value: 10 }])).toBe('物攻+8 · 速度+10');
    expect(formatBlessingBonuses([])).toBe('—');
  });

  test('精灵筛选的模糊搜索：中文片段 / 拼音 / 首字母 / 同音错字', () => {
    const options = blessingSpeciesOptions([
      item({ id: 'x1', speciesId: 3457, speciesName: '月牙雪熊', isShiny: true }),
      item({ id: 'x2', speciesId: 3457, speciesName: '月牙雪熊', isShiny: false }),
      item({ id: 'x3', speciesId: 3122, speciesName: '帽兜娃娃', isShiny: false }),
      item({ id: 'x4', speciesId: 3014, speciesName: '阿米亚特', isShiny: false }),
    ]);
    // 中文片段
    expect(searchBlessingSpecies(options, '月牙').map((o) => o.key)).toEqual(['3457:s', '3457:n']);
    expect(searchBlessingSpecies(options, '雪熊').map((o) => o.key)).toEqual(['3457:s', '3457:n']);
    expect(searchBlessingSpecies(options, '米亚').map((o) => o.key)).toEqual(['3014:n']);
    // 拼音全拼 / 首字母
    expect(searchBlessingSpecies(options, 'yueya').map((o) => o.key)).toEqual(['3457:s', '3457:n']);
    expect(searchBlessingSpecies(options, 'yx').map((o) => o.key)).toEqual(['3457:s', '3457:n']);
    expect(searchBlessingSpecies(options, 'mdww').map((o) => o.key)).toEqual(['3122:n']);
    // 同音错字：毛豆 → 帽兜
    expect(searchBlessingSpecies(options, '毛豆').map((o) => o.key)).toEqual(['3122:n']);
    // 搜不到
    expect(searchBlessingSpecies(options, '喷火龙')).toEqual([]);
  });

  test('精灵筛选项文案：有异色的物种带（异色）/（原色），没有异色的只写名字', () => {
    const options = blessingSpeciesOptions([
      item({ id: 'y1', speciesId: 3457, speciesName: '月牙雪熊', isShiny: true }),
      item({ id: 'y2', speciesId: 3457, speciesName: '月牙雪熊', isShiny: false }),
      item({ id: 'y3', speciesId: 3014, speciesName: '阿米亚特', isShiny: false }),
    ]);
    const byKey = new Map(options.map((o) => [o.key, o]));
    expect(blessingSpeciesOptionLabel(byKey.get('3457:s')!)).toBe('月牙雪熊（异色）');
    expect(blessingSpeciesOptionLabel(byKey.get('3457:n')!)).toBe('月牙雪熊（原色）');
    expect(blessingSpeciesOptionLabel(byKey.get('3014:n')!)).toBe('阿米亚特');
  });
});
