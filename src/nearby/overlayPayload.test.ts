import { describe, expect, test } from 'vitest';
import type { LiveNearbyPet, SeasonEncounter } from '../collector/captureProgress';
import type { BattleTarget } from '../collector/battleTargetStore';
import type { NearbySnapshot } from '../collector/nearbyStore';
import type { NearbyFilter } from './nearbyFilterStore';
import {
  buildDesktopBattle,
  buildNearbyOverlayPayload,
  isOverlayTarget,
  overlayHitReason,
  OVERLAY_MAP_POINT_LIMIT,
  OVERLAY_PET_LIMIT,
} from './overlayPayload';

const pet = (overrides: Partial<LiveNearbyPet> & { key: string }): LiveNearbyPet => ({
  cfgId: 10000, name: '未知精灵', level: 1, voiceDb: 0,
  weightPct: null, kinds: [], rare: false, alertReason: null, distanceM: null,
  ...overrides,
});

const target = (overrides: Partial<BattleTarget> = {}): BattleTarget => ({
  natures: [], gender: '', voices: [], bodies: [], mode: 'any', ...overrides,
});

const snapshot = (overrides: Partial<NearbySnapshot> & { pets: LiveNearbyPet[] }): NearbySnapshot => ({
  session: 's1', scene: 10003, self: null, encounter: null, updatedAt: 1000,
  ...overrides,
});

const build = (
  pets: LiveNearbyPet[],
  extra: Partial<NearbySnapshot> = {},
  options: {
    filter?: NearbyFilter;
    target?: BattleTarget;
    targets?: readonly number[];
  } = {},
) =>
  buildNearbyOverlayPayload({
    capturing: true,
    hasKey: true,
    snapshot: snapshot({ pets, ...extra }),
    ...options,
  });

describe('buildNearbyOverlayPayload 基础字段', () => {
  test('采集中才可见，停止采集收起隐藏', () => {
    const pets = [pet({ key: 'a', pos: { x: 0, y: 0, z: 0 } })];
    expect(build(pets).visible).toBe(true);
    expect(buildNearbyOverlayPayload({
      capturing: false,
      hasKey: true,
      snapshot: snapshot({ pets }),
    }).visible).toBe(false);
  });

  test('没有快照时给出空列表，计数为 0，自身坐标为空', () => {
    const payload = buildNearbyOverlayPayload({ capturing: true, hasKey: false, snapshot: null, now: 42 });
    expect(payload.pets).toEqual([]);
    expect(payload.total).toBe(0);
    expect(payload.rareTotal).toBe(0);
    expect(payload.alertTotal).toBe(0);
    expect(payload.self).toBeNull();
    expect(payload.scene).toBeNull();
    expect(payload.hasKey).toBe(false);
    expect(payload.updatedAt).toBe(42);
  });

  test('场景、密钥、更新时间与快照一致', () => {
    const payload = build([], { scene: 10004, updatedAt: 777 });
    expect(payload.scene).toBe(10004);
    expect(payload.hasKey).toBe(true);
    expect(payload.updatedAt).toBe(777);
  });

  test('停更标记只加状态：数据保留最后一帧，可见性不变', () => {
    const pets = [pet({ key: 'a', pos: { x: 100, y: 0, z: 0 } })];
    const payload = buildNearbyOverlayPayload({
      capturing: true,
      hasKey: true,
      snapshot: snapshot({ pets, self: { x: 0, y: 0 }, updatedAt: 1234 }),
      paused: true,
    });
    expect(payload.paused).toBe(true);
    expect(payload.visible).toBe(true);
    expect(payload.pets.map((item) => item.key)).toEqual(['a']);
    expect(payload.total).toBe(1);
    expect(payload.self).toEqual({ x: 0, y: 0 });
    expect(payload.updatedAt).toBe(1234);
  });

  test('默认不带停更标记（旧调用方 / 数据正常）', () => {
    expect(build([pet({ key: 'a' })]).paused).toBe(false);
  });
});

describe('方向与距离', () => {
  test('100 世界单位 = 1 米', () => {
    const payload = build([pet({ key: 'a', rare: true, pos: { x: 500, y: 0, z: 0 } })], { self: { x: 0, y: 0 } });
    expect(payload.pets[0].distanceM).toBeCloseTo(5);
    expect(payload.pets[0].bearingLabel).toBe('东');
  });

  test('8 方向标签', () => {
    // 世界坐标 y 轴指向南（与 nearbyRadar 同一套）：正 y 是南，负 y 是北
    const directions: Array<[number, number, string]> = [
      [0, -1000, '北'],
      [1000, -1000, '东北'],
      [1000, 0, '东'],
      [1000, 1000, '东南'],
      [0, 1000, '南'],
      [-1000, 1000, '西南'],
      [-1000, 0, '西'],
      [-1000, -1000, '西北'],
    ];
    const pets = directions.map(([x, y], index) =>
      pet({ key: `k${index}`, rare: true, pos: { x, y, z: 0 } }));
    const payload = build(pets, { self: { x: 0, y: 0 } });
    const labelOf = new Map(payload.pets.map((item) => [item.key, item.bearingLabel]));
    directions.forEach(([, , label], index) => {
      expect(labelOf.get(`k${index}`)).toBe(label);
    });
  });

  test('方向箭头与方位标签同源，没有方向时都是 null', () => {
    const payload = build([
      pet({ key: 'east', rare: true, pos: { x: 1000, y: 0, z: 0 } }),
      pet({ key: 'northwest', rare: true, pos: { x: -1000, y: -1000, z: 0 } }),
    ], { self: { x: 0, y: 0 } });
    const arrowOf = new Map(payload.pets.map((item) => [item.key, item.bearingArrow]));
    expect(arrowOf.get('east')).toBe('→');
    expect(arrowOf.get('northwest')).toBe('↖');
    const noPos = build([pet({ key: 'no-pos', rare: true, distanceM: 3 })], { self: { x: 0, y: 0 } });
    expect(noPos.pets[0].bearingArrow).toBeNull();
  });

  test('距离按世界坐标实测，不采用快照里的旧值', () => {
    const payload = build([pet({ key: 'a', distanceM: 99, rare: true, pos: { x: 1000, y: 0, z: 0 } })], {
      self: { x: 0, y: 0 },
    });
    expect(payload.pets[0].distanceM).toBeCloseTo(10);
  });

  test('没有坐标的精灵仍进列表：距离退回快照值，方向为空', () => {
    const payload = build([pet({ key: 'a', distanceM: 42, rare: true })], { self: { x: 0, y: 0 } });
    expect(payload.pets[0]).toMatchObject({
      key: 'a',
      distanceM: 42,
      bearingLabel: null,
      x: null,
      y: null,
    });
  });

  test('只有 1 只且没有自身坐标：它就是中心，距离 0、方向为空', () => {
    const payload = build([pet({ key: 'a', rare: true, pos: { x: 800, y: 600, z: 0 } })]);
    expect(payload.self).toEqual({ x: 800, y: 600 });
    expect(payload.selfEstimated).toBe(true);
    expect(payload.pets[0].distanceM).toBeCloseTo(0);
    expect(payload.pets[0].bearingLabel).toBeNull();
  });
});

describe('排序与截断', () => {
  test('提醒 > 稀有 > 距离', () => {
    const pets = [
      pet({ key: 'near', kinds: ['shiny'], pos: { x: 100, y: 0, z: 0 } }),
      pet({ key: 'rare-far', rare: true, pos: { x: 5000, y: 0, z: 0 } }),
      pet({ key: 'alert-far', alertReason: '±100dB', pos: { x: 10000, y: 0, z: 0 } }),
      pet({ key: 'alert-near', alertReason: '体重牌', pos: { x: 500, y: 0, z: 0 } }),
    ];
    const payload = build(pets, { self: { x: 0, y: 0 } });
    expect(payload.pets.map((item) => item.key)).toEqual(['alert-near', 'alert-far', 'rare-far', 'near']);
  });

  test('全部稀有：仍按距离从近到远', () => {
    const pets = [
      pet({ key: 'c', rare: true, pos: { x: 3000, y: 0, z: 0 } }),
      pet({ key: 'a', rare: true, pos: { x: 1000, y: 0, z: 0 } }),
      pet({ key: 'b', rare: true, pos: { x: 2000, y: 0, z: 0 } }),
    ];
    const payload = build(pets, { self: { x: 0, y: 0 } });
    expect(payload.pets.map((item) => item.key)).toEqual(['a', 'b', 'c']);
    expect(payload.rareTotal).toBe(3);
  });

  test('超过上限截断，但总数保留', () => {
    const pets = Array.from({ length: OVERLAY_PET_LIMIT + 2 }, (_, index) =>
      pet({ key: `k${index}`, rare: true, pos: { x: (index + 1) * 100, y: 0, z: 0 } }));
    const payload = build(pets, { self: { x: 0, y: 0 } });
    expect(payload.pets).toHaveLength(OVERLAY_PET_LIMIT);
    expect(payload.total).toBe(OVERLAY_PET_LIMIT + 2);
    expect(payload.pets[0].key).toBe('k0');
    expect(payload.pets[OVERLAY_PET_LIMIT - 1].key).toBe(`k${OVERLAY_PET_LIMIT - 1}`);
  });

  test('提醒超过上限：只留最近的，提醒总数保留', () => {
    const pets = Array.from({ length: OVERLAY_PET_LIMIT + 1 }, (_, index) =>
      pet({ key: `a${index}`, alertReason: '±100dB', pos: { x: (index + 1) * 1000, y: 0, z: 0 } }));
    const payload = build(pets, { self: { x: 0, y: 0 } });
    expect(payload.pets).toHaveLength(OVERLAY_PET_LIMIT);
    expect(payload.alertTotal).toBe(OVERLAY_PET_LIMIT + 1);
    expect(payload.pets[OVERLAY_PET_LIMIT - 1].key).toBe(`a${OVERLAY_PET_LIMIT - 1}`);
  });
});

describe('列表口径：总范围 × 战斗目标维度筛选', () => {
  test('全部档 + 维度都没设：附近所有精灵都进列表（上限 24）', () => {
    const payload = build([
      pet({ key: 'plain' }),
      pet({ key: 'rare', rare: true }),
      pet({ key: 'alert', alertReason: '±100dB' }),
    ], {}, { filter: 'all', target: target() });
    expect(payload.pets.map((item) => item.key).sort()).toEqual(['alert', 'plain', 'rare']);
    expect(OVERLAY_PET_LIMIT).toBe(24);
  });

  test('稀有档：只放行稀有，普通精灵不进列表', () => {
    const payload = build([
      pet({ key: 'plain', pos: { x: 100, y: 0, z: 0 } }),
      pet({ key: 'rare', rare: true, pos: { x: 200, y: 0, z: 0 } }),
    ], { self: { x: 0, y: 0 } }, { filter: 'rare' });
    expect(payload.pets.map((item) => item.key)).toEqual(['rare']);
    expect(payload.total).toBe(2);
    // 地图仍全量
    expect(payload.mapPets.map((item) => item.key).sort()).toEqual(['plain', 'rare']);
  });

  test('单维度勾选：只放行命中项，其他维度不设限', () => {
    const payload = build([
      pet({ key: 'big', kinds: ['big'], weightPct: 50 }),
      pet({ key: 'small', kinds: ['small'], weightPct: 50 }),
      pet({ key: 'unknown', kinds: [], weightPct: null }),
    ], {}, { filter: 'all', target: target({ bodies: ['big'] }) });
    expect(payload.pets.map((item) => item.key)).toEqual(['big']);
  });

  test('体型筛选按列表牌子（classifyBodySize 结果），不看体重百分位（AC-55 同源）', () => {
    const payload = build([
      // 百分位很低但牌子是大块头 → 以牌子为准（百分位只用于显示）
      pet({ key: 'kindsBig', kinds: ['big'], weightPct: 50 }),
      // 百分位 99 但没有体型牌（例如身高没到底）→ 不命中
      pet({ key: 'pctOnly', kinds: [], weightPct: 99 }),
      // 25.33kg 小翼龙：百分位四舍五入是 2%，但没有体型牌 → 不命中小不点
      pet({ key: 'borderline', kinds: [], weightPct: 2 }),
    ], {}, { filter: 'all', target: target({ bodies: ['big'] }) });
    expect(payload.pets.map((item) => item.key)).toEqual(['kindsBig']);
    const small = build([
      pet({ key: 'pctOnly', kinds: [], weightPct: 2 }),
      pet({ key: 'kindsSmall', kinds: ['small'], weightPct: 2 }),
    ], {}, { filter: 'all', target: target({ bodies: ['small'] }) });
    expect(small.pets.map((item) => item.key)).toEqual(['kindsSmall']);
  });

  test('性别 / 声音 / 性格单维度勾选同样只放行命中项（非 ±100dB 常规声音）', () => {
    const pets = [
      pet({ key: 'female', gender: '母', voiceDb: 98, nature: '胆小' }),
      pet({ key: 'male', gender: '公', voiceDb: -98, nature: '勇敢' }),
    ];
    expect(build(pets, {}, { target: target({ gender: '母' }) }).pets.map((item) => item.key))
      .toEqual(['female']);
    expect(build(pets, {}, { target: target({ voices: ['粗嗓门'] }) }).pets.map((item) => item.key))
      .toEqual(['male']);
    expect(build(pets, {}, { target: target({ natures: ['胆小'] }) }).pets.map((item) => item.key))
      .toEqual(['female']);
  });

  test('维度未勾选 = 该维度全部档位通过', () => {
    const pets = [
      pet({ key: 'a', gender: '公', voiceDb: 100, nature: '胆小', weightPct: 99 }),
      pet({ key: 'b', gender: '母', voiceDb: 0, nature: '', weightPct: 50 }),
    ];
    const payload = build(pets, {}, { filter: 'all', target: target() });
    expect(payload.pets.map((item) => item.key).sort()).toEqual(['a', 'b']);
  });

  test('多维度 any：命中任一维度即放行', () => {
    const pets = [
      pet({ key: 'voice', voiceDb: 100 }),
      pet({ key: 'body', kinds: ['big'] }),
      pet({ key: 'none', voiceDb: 0, weightPct: 50 }),
    ];
    const payload = build(pets, {}, {
      target: target({ voices: ['+100'], bodies: ['big'], mode: 'any' }),
    });
    expect(payload.pets.map((item) => item.key).sort()).toEqual(['body', 'voice']);
  });

  test('多维度 all：必须全部维度都命中（非 ±100dB 常规个体）', () => {
    const pets = [
      pet({ key: 'both', voiceDb: 98, kinds: ['big'] }),
      pet({ key: 'voice', voiceDb: 98, weightPct: 50 }),
      pet({ key: 'body', voiceDb: 0, kinds: ['big'] }),
    ];
    const payload = build(pets, {}, {
      target: target({ voices: ['婉转声'], bodies: ['big'], mode: 'all' }),
    });
    expect(payload.pets.map((item) => item.key)).toEqual(['both']);
  });

  test('非 ±100dB 的可提醒不能绕过筛选：未命中维度就不进列表，但仍在 mapPets', () => {
    const payload = build([
      pet({ key: 'alert', alertReason: '体重牌 + 声音牌', voiceDb: 96, weightPct: 50, pos: { x: 100, y: 0, z: 0 } }),
    ], { self: { x: 0, y: 0 } }, { filter: 'all', target: target({ bodies: ['big'] }) });
    expect(payload.pets).toEqual([]);
    expect(payload.mapPets.map((item) => item.key)).toEqual(['alert']);
  });
});

describe('命中原因与总范围', () => {
  test('reason 优先级：可提醒 > 稀有 > 炫彩·异色·污染', () => {
    const all = pet({ key: 'a', alertReason: '±100dB', rare: true, kinds: ['shiny'] });
    expect(overlayHitReason(all)).toBe('alert');
    expect(overlayHitReason(pet({ key: 'a', rare: true, kinds: ['shiny'] }))).toBe('rare');
    expect(overlayHitReason(pet({ key: 'a', kinds: ['colorful', 'pollution'] }))).toBe('colorful');
    expect(overlayHitReason(pet({ key: 'a', kinds: ['big'] }))).toBeNull();
    expect(isOverlayTarget(all, 'rare')).toBe(true);
    expect(isOverlayTarget(pet({ key: 'a', kinds: ['big'] }), 'rare')).toBe(false);
  });
});

describe('地图 / 雷达点位', () => {
  test('普通精灵不进列表，但进 mapPets', () => {
    const payload = build([
      pet({ key: 'plain', pos: { x: 100, y: 0, z: 0 } }),
      pet({ key: 'rare', rare: true, pos: { x: 200, y: 0, z: 0 } }),
      pet({ key: 'no-pos', rare: true }),
    ], { self: { x: 0, y: 0 } }, { filter: 'rare' });
    expect(payload.pets.map((item) => item.key)).toEqual(['rare', 'no-pos']);
    expect(payload.mapPets.map((item) => item.key)).toEqual(['plain', 'rare']);
  });

  test('mapPets 按距离截断到上限', () => {
    const pets = Array.from({ length: OVERLAY_MAP_POINT_LIMIT + 6 }, (_, index) =>
      pet({ key: `k${index}`, pos: { x: (index + 1) * 10, y: 0, z: 0 } }));
    const payload = build(pets, { self: { x: 0, y: 0 } });
    expect(payload.mapPets).toHaveLength(OVERLAY_MAP_POINT_LIMIT);
    expect(payload.mapPets[0].key).toBe('k0');
    expect(payload.total).toBe(OVERLAY_MAP_POINT_LIMIT + 6);
  });
});

describe('牌子与个体信息', () => {
  test('牌子、稀有度、可提醒、性格性别原样带出', () => {
    const payload = build([
      pet({
        key: 'a',
        name: '雪豆丁',
        level: 45,
        kinds: ['shiny', 'pollution'],
        rare: true,
        alertReason: '±100dB',
        nature: '保守',
        gender: '母',
        pos: { x: 0, y: 0, z: 0 },
      }),
    ], { self: { x: 0, y: 0 } });
    expect(payload.pets[0]).toMatchObject({
      key: 'a',
      name: '雪豆丁',
      level: 45,
      kinds: ['shiny', 'pollution'],
      rare: true,
      alert: true,
      nature: '保守',
      gender: '母',
    });
    expect(payload.rareTotal).toBe(1);
    expect(payload.alertTotal).toBe(1);
  });

  test('性格性别为空字符串时给 null，面板不显示空牌子', () => {
    const payload = build([pet({ key: 'a', nature: '', gender: '', rare: true, pos: { x: 0, y: 0, z: 0 } })], {
      self: { x: 0, y: 0 },
    });
    expect(payload.pets[0].nature).toBeNull();
    expect(payload.pets[0].gender).toBeNull();
  });
});

describe('自身坐标缺失时的估算中心', () => {
  test('有自身坐标：直接用，不标估算', () => {
    const payload = build([pet({ key: 'a', rare: true, pos: { x: 0, y: 0, z: 0 } })], { self: { x: 10, y: 20 } });
    expect(payload.self).toEqual({ x: 10, y: 20 });
    expect(payload.selfEstimated).toBe(false);
  });

  test('无自身坐标：以附近精灵几何中位数为中心，并标记估算', () => {
    const payload = build([
      pet({ key: 'a', rare: true, pos: { x: 0, y: 0, z: 0 } }),
      pet({ key: 'b', rare: true, pos: { x: 1000, y: 0, z: 0 } }),
    ]);
    expect(payload.self).toEqual({ x: 500, y: 0 });
    expect(payload.selfEstimated).toBe(true);
    expect(payload.pets.map((item) => item.distanceM)).toEqual([expect.closeTo(5), expect.closeTo(5)]);
  });

  test('全部没有坐标：没有中心，列表照常输出', () => {
    const payload = build([pet({ key: 'a', rare: true }), pet({ key: 'b', rare: true })]);
    expect(payload.self).toBeNull();
    expect(payload.selfEstimated).toBe(true);
    expect(payload.pets).toHaveLength(2);
  });

  test('自身坐标不是有限数：退回精灵几何中位数，并标估算', () => {
    const payload = build(
      [
        pet({ key: 'a', rare: true, pos: { x: 0, y: 0, z: 0 } }),
        pet({ key: 'b', rare: true, pos: { x: 1000, y: 0, z: 0 } }),
      ],
      { self: { x: Number.NaN, y: 0 } },
    );
    // NaN 经 JSON 会变成 null，壳算出的中心会是 NaN；必须退回有人区域
    expect(payload.self).toEqual({ x: 500, y: 0 });
    expect(payload.selfEstimated).toBe(true);
    expect(payload.pets.every((item) => Number.isFinite(item.x as number))).toBe(true);
  });

  test('307 缺失时用里程计估算的自身坐标（走动时地图才会跟着动）', () => {
    const payload = build([pet({ key: 'a', rare: true, pos: { x: 1000, y: 0, z: 0 } })], {
      self: null,
      estimatedSelf: { x: 800, y: 0 },
    });
    expect(payload.self).toEqual({ x: 800, y: 0 });
    // 没有真实 307：面板标题要标「估算」，避免用户把它当精确坐标
    expect(payload.selfEstimated).toBe(true);
    expect(payload.pets[0].distanceM).toBeCloseTo(2);
  });

  test('真实 307 优先于里程计估算', () => {
    const payload = build([pet({ key: 'a', rare: true, pos: { x: 1000, y: 0, z: 0 } })], {
      self: { x: 900, y: 0 },
      estimatedSelf: { x: 0, y: 0 },
    });
    expect(payload.self).toEqual({ x: 900, y: 0 });
    expect(payload.selfEstimated).toBe(false);
  });

  test('自身坐标来源随 payload 带出，供壳端 RocoPerf 判断是 307 还是旧值', () => {
    const packet = build([pet({ key: 'a', pos: { x: 1000, y: 0, z: 0 } })], {
      self: { x: 900, y: 0 },
      selfSource: 'packet',
      selfAt: 1731234567890,
    });
    expect(packet.selfSource).toBe('packet');
    expect(packet.selfAt).toBe(1731234567890);
    expect(packet.selfEstimated).toBe(false);

    const odometry = build([pet({ key: 'a', pos: { x: 1000, y: 0, z: 0 } })], {
      self: { x: 900, y: 0 },
      selfSource: 'odometry',
    });
    // 里程计/沿用上一帧都算估算：标题要标「中心为估算」
    expect(odometry.selfSource).toBe('odometry');
    expect(odometry.selfEstimated).toBe(true);

    const stale = build([pet({ key: 'a', pos: { x: 1000, y: 0, z: 0 } })], {
      self: { x: 900, y: 0 },
      selfSource: 'stale',
    });
    expect(stale.selfEstimated).toBe(true);

    const none = build([pet({ key: 'a', pos: { x: 1000, y: 0, z: 0 } })], { self: null });
    expect(none.selfSource).toBe('none');
  });

  test('地图点位带距离，壳端据此判断地图是否在跟随', () => {
    const payload = build([pet({ key: 'a', pos: { x: 1000, y: 0, z: 0 } })], {
      self: { x: 800, y: 0 },
    });
    expect(payload.mapPets[0].distanceM).toBe(2);
  });
});

describe('目标精灵（蹲守名单）', () => {
  test('目标档：列表与地图都只留蹲守的目标，名单外一律不放行', () => {
    const payload = build([
      pet({ key: 'target', petId: 3001, pos: { x: 0, y: 0, z: 0 } }),
      pet({ key: 'rare', petId: 3002, rare: true, pos: { x: 100, y: 0, z: 0 } }),
      pet({ key: 'plain', petId: 3003, pos: { x: 200, y: 0, z: 0 } }),
    ], { self: { x: 0, y: 0 } }, { filter: 'target', targets: [3001] });

    expect(payload.pets.map((item) => item.key)).toEqual(['target']);
    expect(payload.mapPets.map((item) => item.key)).toEqual(['target']);
  });

  test('目标档不叠加战斗维度：目标不满足维度也照常显示', () => {
    const payload = build([
      pet({ key: 'target', petId: 3001, weightPct: 50, pos: { x: 0, y: 0, z: 0 } }),
    ], {}, { filter: 'target', targets: [3001], target: target({ bodies: ['big'] }) });

    expect(payload.pets.map((item) => item.key)).toEqual(['target']);
  });

  test('名单为空时目标档不放行任何精灵', () => {
    const payload = build([
      pet({ key: 'a', petId: 3001, rare: true, pos: { x: 0, y: 0, z: 0 } }),
    ], {}, { filter: 'target', targets: [] });

    expect(payload.pets).toEqual([]);
    expect(payload.mapPets).toEqual([]);
  });

  test('非目标档不受名单影响：地图仍画全部附近精灵', () => {
    const payload = build([
      pet({ key: 'a', petId: 3001, pos: { x: 0, y: 0, z: 0 } }),
      pet({ key: 'b', petId: 3002, pos: { x: 100, y: 0, z: 0 } }),
    ], {}, { filter: 'all', targets: [3001] });

    expect(payload.mapPets.map((item) => item.key).sort()).toEqual(['a', 'b']);
  });
});

describe('列表个体字段（高 / 重 / 声音）', () => {
  test('高 / 重百分比与声音档位文字随 payload 带出', () => {
    const payload = build([
      pet({ key: 'a', heightPct: 12.38, weightPct: 8.19, kinds: ['high'] }),
      pet({ key: 'b', heightPct: null, weightPct: 30, kinds: [] }),
    ]);
    expect(payload.pets.find((item) => item.key === 'a')).toMatchObject({
      heightPct: 12.38,
      weightPct: 8.19,
    });
    expect(payload.pets.find((item) => item.key === 'b')).toMatchObject({
      heightPct: null,
      weightPct: 30,
    });
  });
});

describe('PC 小窗战斗卡（2026-11-29 R12）', () => {
  const encounter: SeasonEncounter = {
    guardName: '龙棋士', rewardPetId: 3011, rewardName: '恶魔狼',
    level: 41, natureId: 4, natureConfirmed: true, nature: '开朗',
    gender: '母', height: 65, weight: 27000,
    heightPct: 2, weightPct: 3, bodyKinds: ['small'], voiceDb: 60,
  };

  test('守卫数据 → 战斗卡字段（与移动端同一套叫法）', () => {
    const battle = buildDesktopBattle(encounter, target(), 1234);
    expect(battle).toEqual({
      guardName: '龙棋士',
      // 捕获后显示精灵名；还没拿到真实 petId 时才回退守卫名
      name: '恶魔狼',
      level: 41,
      gender: '母',
      nature: '开朗',
      heightM: 0.65,
      weightKg: 27,
      heightPct: 2,
      weightPct: 3,
      voiceDb: 60,
      bodyKinds: ['small'],
      hitTarget: false,
      updatedAt: 1234,
    });
  });

  test('没有守卫时 battle 为 null（小窗显示「未检测到守卫」）', () => {
    const payload = buildNearbyOverlayPayload({
      capturing: true,
      hasKey: true,
      snapshot: snapshot({ pets: [], encounter: null }),
      now: 99,
    });
    expect(payload.battle).toBeNull();
  });

  test('命中战斗目标时 hitTarget=true', () => {
    const hit = buildDesktopBattle(encounter, target({ natures: ['开朗'], gender: '母' }), 1);
    expect(hit?.hitTarget).toBe(true);
    const miss = buildDesktopBattle(encounter, target({ natures: ['勇敢'] }), 1);
    expect(miss?.hitTarget).toBe(false);
  });

  test('性格未确认时给 null，由渲染端占位「性格 --」', () => {
    const battle = buildDesktopBattle({ ...encounter, natureConfirmed: false, nature: '' }, target(), 1);
    expect(battle?.nature).toBeNull();
  });

  test('还没拿到真实 petId 时显示守卫名', () => {
    const battle = buildDesktopBattle({ ...encounter, rewardPetId: null, rewardName: '' }, target(), 1);
    expect(battle?.name).toBe('龙棋士');
  });

  test('两个显隐开关来自「悬浮窗显示」，缺省两块都开', () => {
    const pets = [pet({ key: 'a' })];
    expect(build(pets)).toMatchObject({ showBattle: true, showNearby: true });

    const onlyNearby = buildNearbyOverlayPayload({
      capturing: true,
      hasKey: true,
      snapshot: snapshot({ pets }),
      panels: { battle: false, nearby: true },
    });
    expect(onlyNearby).toMatchObject({ showBattle: false, showNearby: true });

    const onlyBattle = buildNearbyOverlayPayload({
      capturing: true,
      hasKey: true,
      snapshot: snapshot({ pets }),
      panels: { battle: true, nearby: false },
    });
    expect(onlyBattle).toMatchObject({ showBattle: true, showNearby: false });
  });

  test('快照里的 encounter 自动进 payload（PC 推送不用另带一份）', () => {
    const payload = buildNearbyOverlayPayload({
      capturing: true,
      hasKey: true,
      snapshot: snapshot({ pets: [], encounter }),
      now: 777,
    });
    expect(payload.battle).toMatchObject({ guardName: '龙棋士', hitTarget: false, updatedAt: 777 });
  });
});

describe('±100dB 声音极端值无条件强提醒（FB-20270102-09）', () => {
  const baseEncounter: SeasonEncounter = {
    guardName: '龙棋士', rewardPetId: 3011, rewardName: '恶魔狼',
    level: 41, natureId: 4, natureConfirmed: true, nature: '开朗',
    gender: '母', height: 65, weight: 27000,
    heightPct: 50, weightPct: 50, bodyKinds: [], voiceDb: 0,
  };

  for (const voiceDb of [100, -100] as const) {
    test(`战斗 buildDesktopBattle：${voiceDb}dB 在无目标 / 蹲守其他精灵 / 属性不匹配时 hitTarget 必为 true`, () => {
      const extreme = { ...baseEncounter, voiceDb };
      // 1. 无目标设置
      expect(buildDesktopBattle(extreme, target(), 1, [])?.hitTarget).toBe(true);
      // 2. 仅蹲守其它精灵
      expect(buildDesktopBattle(extreme, target(), 1, [9999])?.hitTarget).toBe(true);
      // 3. 属性筛选不匹配
      expect(
        buildDesktopBattle(extreme, target({ natures: ['勇敢'], gender: '公', bodies: ['big'], mode: 'all' }), 1, [9999])?.hitTarget,
      ).toBe(true);
    });

    test(`跑图 buildNearbyOverlayPayload：${voiceDb}dB 无视范围与属性筛选，必进 pets / mapPets 且 alert=true（含 alertReason 缺失兜底）`, () => {
      const extremePet = pet({
        key: `extreme-${voiceDb}`,
        petId: 3011,
        voiceDb,
        rare: false,
        alertReason: null,
        nature: '开朗',
        gender: '母',
        pos: { x: 200, y: 0, z: 0 },
      });
      const otherPet = pet({
        key: 'other',
        petId: 9999,
        voiceDb: 12,
        pos: { x: 100, y: 0, z: 0 },
      });

      // 1. 无目标设置（全部档）
      const p1 = build([extremePet, otherPet], { self: { x: 0, y: 0 } }, { filter: 'all', target: target(), targets: [] });
      expect(p1.pets.find((item) => item.key === extremePet.key)).toMatchObject({ alert: true, reason: 'alert' });
      expect(p1.mapPets.find((item) => item.key === extremePet.key)).toMatchObject({ alert: true, reason: 'alert' });
      expect(p1.alertTotal).toBe(1);
      expect(p1.pets[0].key).toBe(extremePet.key);

      // 2. 目标档仅蹲守其它精灵
      const p2 = build([extremePet, otherPet], { self: { x: 0, y: 0 } }, { filter: 'target', targets: [9999] });
      expect(p2.pets.map((item) => item.key)).toEqual([extremePet.key, 'other']);
      expect(p2.pets[0]).toMatchObject({ alert: true, reason: 'alert' });
      expect(p2.mapPets.find((item) => item.key === extremePet.key)).toMatchObject({ alert: true, reason: 'alert' });
      expect(p2.alertTotal).toBe(1);
      expect(isOverlayTarget(extremePet, 'target', target(), [9999])).toBe(true);

      // 3. 稀有档 + 属性筛选完全不匹配
      const mismatchTarget = target({ natures: ['勇敢'], gender: '公', bodies: ['big'], mode: 'all' });
      const p3 = build([extremePet, otherPet], { self: { x: 0, y: 0 } }, { filter: 'rare', target: mismatchTarget });
      expect(p3.pets.map((item) => item.key)).toEqual([extremePet.key]);
      expect(p3.pets[0]).toMatchObject({ alert: true, reason: 'alert' });
      expect(p3.mapPets.find((item) => item.key === extremePet.key)).toMatchObject({ alert: true, reason: 'alert' });
      expect(p3.alertTotal).toBe(1);
      expect(isOverlayTarget(extremePet, 'rare', mismatchTarget, [])).toBe(true);
    });
  }

  test('±99dB 不触发 ±100dB 极端值豁免', () => {
    expect(buildDesktopBattle({ ...baseEncounter, voiceDb: 99 }, target(), 1, [])?.hitTarget).toBe(false);
    expect(buildDesktopBattle({ ...baseEncounter, voiceDb: -99 }, target(), 1, [])?.hitTarget).toBe(false);
  });
});
