import type { DesktopOverlayBattle, DesktopOverlayPet, DesktopOverlayPayload } from '../collector/desktopOverlay';
import type { LiveNearbyPet, SeasonEncounter } from '../collector/captureProgress';
import type { NearbySnapshot } from '../collector/nearbyStore';
import { battleTargetAllows, battleTargetAllowsBatch, bodyKindsOf, getBattleTarget, type BattleTarget } from '../collector/battleTargetStore';
import { buildRadar } from '../pcap/nearbyRadar';
import { getNearbyFilter, nearbyFilterAllows, type NearbyFilter } from './nearbyFilterStore';
import { getNearbyTargets, nearbyRangeAllows } from './nearbyTargetStore';
import type { NearbyOverlayPanels } from './overlayPanels';
import { countPayloadBuild, capturePerfSummary } from '../collector/perfProbe';
import { encounterHitsUnifiedTarget, isExtremeVoice } from './unifiedTarget';

/**
 * 手机端悬浮面板 payload 组装（2026-11-08，口径 2026-11-09 改为「用户感兴趣」）。
 *
 * 只做「附近快照 → 悬浮面板要显示的数据」这一段纯函数，不碰页面与原生。
 * 列表口径（悬浮窗专用，App 内附近页与地图不受影响）：
 * - 总范围沿用附近页顶部档位：全部 / 稀有（`nearbyFilterStore`，与页面共用同一份状态）；
 * - 再叠加战斗目标那组维度筛选（性格 / 公母 / 声音 / 体型，`battleTargetStore`）：
 *   某维度没勾 = 该维度全部档位通过，勾了只放行命中项，维度之间按目标的 any / all 叠加；
 * - **声音极端值（±100dB）恒放行**：无论当前处于全部 / 稀有 / 目标档，或设置了任何属性筛选，
 *   ±100dB 精灵都无条件进入悬浮窗列表 `pets` 与地图点位 `mapPets`，并恒标 `alert: true`
 *   且计入 `alertTotal`；战斗卡 `hitTarget` 同样对 ±100dB 无条件置为 `true`；
 * - 其余「可提醒」（如体重 + 声音双牌）不能绕过筛选单独放行；
 * - `mapPets` 仍给出附近所有带坐标的精灵（最多 24 只），地图 / 雷达照常画全部；
 * - 方向为 8 方位标签 + 箭头，距离 100 世界单位 = 1 米；
 * - 没有自身坐标时以附近精灵几何中位数为中心，并标记 `selfEstimated`。
 *
 * 2026-11-13 目标精灵：范围选到 `'target'` 时是**替换**语义——列表与 `mapPets` 都只留
 * 蹲守名单里的精灵（±100dB 声音极端值仍恒放行），跳过三档 / 维度放行。
 */

/**
 * 悬浮面板列表上限。
 * 面板里列表高度封顶在小地图高度、超出可上下滑动（2026-11-09），所以放到 24 条；
 * 再多也只是滚动看不完，仍走「还有 N 只未显示」。
 */
export const OVERLAY_PET_LIMIT = 24;

/** 地图 / 雷达点位上限：列表按筛选，地图要看整体方位，普通精灵也要给点。 */
export const OVERLAY_MAP_POINT_LIMIT = 24;

/** 列表标识用的牌子：炫彩 / 异色 / 污染。 */
const TARGET_KINDS = new Set(['colorful', 'shiny', 'pollution']);

/** 是否触发悬浮窗强提醒：解析标记 alertReason 或声音极端值 ±100dB（兜底异常/老帧）。 */
function isOverlayAlert(pet: LiveNearbyPet): boolean {
  return pet.alertReason != null || isExtremeVoice(pet.voiceDb);
}

/**
 * 精灵是否进悬浮窗列表（2026-11-09；2026-11-13 加目标档；2026-11-25 需求下线；2027-01-02 ±100dB 恒放行）：
 * ±100dB 声音极端值无视范围与维度筛选恒放行；目标档只看蹲守名单；其余档先过附近页总范围（全部 / 稀有），
 * 再过战斗目标那组维度筛选（没设维度 = 全部通过）。
 */
export function isOverlayTarget(
  pet: LiveNearbyPet,
  filter: NearbyFilter = getNearbyFilter(),
  target: BattleTarget = getBattleTarget(),
  targets: readonly number[] = getNearbyTargets(),
): boolean {
  if (isExtremeVoice(pet.voiceDb)) return true;
  if (filter === 'target') return nearbyRangeAllows(filter, pet, targets);
  if (!nearbyFilterAllows(filter, pet)) return false;
  return battleTargetAllows(target, overlayFacts(pet));
}

function overlayFacts(pet: LiveNearbyPet) {
  return {
    nature: pet.nature || null,
    gender: pet.gender || null,
    voiceDb: pet.voiceDb ?? null,
    // 体型牌与附近列表同源（decorateWildPet → classifyBodySize），不按百分位反推
    bodyKinds: bodyKindsOf(pet.kinds),
  };
}

/** 命中原因（列表只显示最短标识）：可提醒（含 ±100dB）> 稀有 > 炫彩 / 异色 / 污染。 */
export function overlayHitReason(pet: LiveNearbyPet): string | null {
  if (isOverlayAlert(pet)) return 'alert';
  if (pet.rare) return 'rare';
  for (const kind of pet.kinds) {
    if (TARGET_KINDS.has(kind)) return kind;
  }
  return null;
}

/** 小于这个距离（米）时方向没有意义，返回 null 而不是随便给一个方位。 */
const MIN_BEARING_DISTANCE_M = 0.05;

/**
 * 悬浮面板列表项：PC 小窗字段 + 手机壳列表要用的方向箭头（2026-11-09）。
 * `bearingArrow` 与 `bearingLabel` 同源（`nearbyRadar` 的 8 方位），
 * 壳端每行渲染「距离 + 箭头」，不再自己算角度。
 */
export interface NearbyOverlayPet extends DesktopOverlayPet {
  bearingArrow: string | null;
  /** 高 / 重百分比（0-100）；壳端第二行显示「高:12.3%」，截断一位小数 */
  heightPct: number | null;
  weightPct: number | null;
  voiceDb: number | null;
}

export interface NearbyOverlayPayload extends DesktopOverlayPayload {
  /** 列表项带方向箭头；PC 小窗多这一列也无副作用 */
  pets: NearbyOverlayPet[];
  /** 采集中才显示面板；停止采集即收起隐藏 */
  visible: boolean;
  /**
   * 数据已停更（采集还在，但超过 TTL 没刷新）。
   * 壳据此保留最后一帧并显示「已暂停 · 采集未在刷新」，而不是把窗口清空（2026-11-28）。
   */
  paused: boolean;
  /** 附近精灵总数（截断前的数量，含未命中目标的普通精灵） */
  total: number;
  /** 命中目标总数（截断前；列表与「还有 N 只」都按它算） */
  matched: number;
  /**
   * 地图 / 雷达点位：附近所有带坐标的精灵（按距离截断到 24 只）。
   * `pets` 只给列表用（命中目标），地图要靠这份才能看到普通精灵的方位。
   */
  mapPets: NearbyOverlayMapPet[];
  /** 稀有总数（截断前） */
  rareTotal: number;
  /** 可提醒总数（截断前） */
  alertTotal: number;
  /** true = 没有真实 307，`self` 来自里程计或附近精灵的估算中心 */
  selfEstimated: boolean;
  /** 自身坐标来源（壳端排障用）：packet / odometry / stale / none */
  selfSource: SelfSource;
  /** 自身坐标解出时间（ms）；没有为 null */
  selfAt: number | null;
  /** 自身朝向（0 = 正北、顺时针，度）：列表方位与地图箭头都以它为基准；null = 没有朝向数据 */
  selfHeading: number | null;
  /**
   * 解码轮询实测（2026-11-10，随 payload 带给壳端 RocoPerf）：
   * 每轮「取增量字节」与「worker 解码」的耗时、每轮字节数、相邻两轮间隔。
   * 真机上只有这样才能判断轮询到底卡在哪一段，而不是只能靠页面控制台。
   */
  perf: NearbyOverlayPerf;
}

/** 一轮解码的实测耗时（壳端只打印，不参与渲染）。 */
export interface NearbyOverlayPerf {
  /** 取增量字节平均 / 最大耗时（ms） */
  readAvg: number;
  readMax: number;
  /** Worker 解码平均 / 最大耗时（ms） */
  decodeAvg: number;
  decodeMax: number;
  /** 每轮平均送入 worker 的字节数 */
  bytes: number;
  /** 相邻两轮的平均间隔（ms） */
  gapAvg: number;
  /** 统计到的轮数（0 = 还没跑过一轮） */
  rounds: number;
}

/** 自身坐标来源：真实 307 / 里程计 / 沿用上一帧 / 没有。 */
export type SelfSource = 'packet' | 'odometry' | 'stale' | 'none';

/** 地图 / 雷达只需要落点与标识，不带名字 / 等级等列表字段。 */
export interface NearbyOverlayMapPet {
  key: string;
  kinds: string[];
  rare: boolean;
  alert: boolean;
  reason: string | null;
  x: number;
  y: number;
  /** 相对自身坐标的距离（米）；壳端 RocoPerf 用最短距离判断地图是否在跟随 */
  distanceM: number | null;
}

export interface NearbyOverlaySource {
  capturing: boolean;
  hasKey: boolean;
  /** 最近一帧附近快照；null 表示还没收到数据 */
  snapshot: NearbySnapshot | null;
  /**
   * 快照已停更（超过 TTL 没刷新）：仍然按最后一帧组装，只把 paused 传给壳（2026-11-28）。
   * 缺省 false，兼容旧调用方 / 旧测试。
   */
  paused?: boolean;
  /** 推送时间；不传时用快照的更新时间 */
  now?: number;
  /** 附近页顶部总范围档位；不传时读共享状态（与页面同一份） */
  filter?: NearbyFilter;
  /** 战斗目标维度筛选（性格 / 公母 / 声音 / 体型）；不传时读共享状态 */
  target?: BattleTarget;
  /** 目标精灵蹲守名单（图鉴 gameId）；不传时读共享状态 */
  targets?: readonly number[];
  /**
   * 悬浮窗显示哪几块（PC 小窗用；手机壳的 panels 由 overlayBridge 追加到根字段）。
   * 不传时按「两块都开」，与桌面默认一致。
   */
  panels?: NearbyOverlayPanels;
}

/** 缺省面板配置：PC 小窗默认同时显示战斗 + 跑图（2026-11-29 R12）。 */
const DEFAULT_PANELS: NearbyOverlayPanels = { battle: true, nearby: true };

/**
 * 战斗卡数据（PC 悬浮小窗，2026-11-29 R12）。
 *
 * 与手机端同一份字段口径：`battleOverlayFields` 里展示什么，这里就带什么；
 * 显示名优先取捕获后的精灵名，没有真实 petId 时回退守卫名。
 * 没有守卫时返回 null（PC 小窗显示「战斗：未检测到守卫」）。
 */
export function buildDesktopBattle(
  encounter: SeasonEncounter | null | undefined,
  target: BattleTarget,
  updatedAt: number,
  targets: readonly number[] = [],
): DesktopOverlayBattle | null {
  if (!encounter) return null;
  return {
    guardName: encounter.guardName,
    name: encounter.rewardName || encounter.guardName,
    level: encounter.level,
    gender: encounter.gender,
    // 30 占位 / 未解析时 encounter.nature 为空：保持 null，渲染端给「性格 --」
    nature: encounter.natureConfirmed && encounter.nature ? encounter.nature : null,
    heightM: Number.isFinite(encounter.height) ? Math.round(encounter.height) / 100 : null,
    weightKg: Number.isFinite(encounter.weight) ? Math.round(encounter.weight) / 1000 : null,
    heightPct: encounter.heightPct ?? null,
    weightPct: encounter.weightPct ?? null,
    voiceDb: encounter.voiceDb ?? null,
    bodyKinds: encounter.bodyKinds ?? [],
    // 统一提醒目标：精灵名单 + 属性条件（两组都设时需同时命中）；±100dB 声音极端值恒命中。
    hitTarget: encounterHitsUnifiedTarget(encounter, targets, target) || isExtremeVoice(encounter.voiceDb),
    updatedAt,
  };
}

/**
 * 同 key 精灵沿用上一帧的非空个体字段（2026-11-29 R8 / AC-54）。
 *
 * 采集数据是按帧到的：声音 / 身高 / 体重 / 性格可能分散在相邻几帧里，某一帧只解到一半时
 * 这几个字段就是 null。直接推给壳会让面板上的「高 · 重 · 声音」「性格」闪没，看起来像坏了。
 *
 * - 只处理声音 / 身高 / 体重 / 性格：这一帧有值就用新值，缺失才用上一帧；
 * - 其余字段（位置 / 距离 / 数量 / visible / paused 等）一律用新帧的值，不做保留；
 * - 上一帧没有这只精灵（新出现的）或列表本身为空时原样返回新帧。
 *
 * 纯函数，不读 store / 不做节流，方便单测。
 */
export function mergeOverlayFields(
  previous: NearbyOverlayPayload | null | undefined,
  next: NearbyOverlayPayload,
): NearbyOverlayPayload {
  if (previous == null) return next;
  const before = new Map((previous.pets ?? []).map((pet) => [pet.key, pet]));
  if (before.size === 0) return next;
  let changed = false;
  const pets = next.pets.map((pet) => {
    const old = before.get(pet.key);
    if (old == null) return pet;
    const heightPct = pet.heightPct ?? old.heightPct;
    const weightPct = pet.weightPct ?? old.weightPct;
    const voiceDb = pet.voiceDb ?? old.voiceDb;
    const nature = pet.nature ?? old.nature;
    if (
      heightPct === pet.heightPct && weightPct === pet.weightPct
      && voiceDb === pet.voiceDb && nature === pet.nature
    ) return pet;
    changed = true;
    return { ...pet, heightPct, weightPct, voiceDb, nature };
  });
  return changed ? { ...next, pets } : next;
}

/** 提醒 > 稀有 > 距离近 > key 稳定排序。 */
function comparePets(left: DesktopOverlayPet, right: DesktopOverlayPet): number {
  const alert = Number(right.alert) - Number(left.alert);
  if (alert !== 0) return alert;
  const rare = Number(right.rare) - Number(left.rare);
  if (rare !== 0) return rare;
  const leftDistance = left.distanceM ?? Number.POSITIVE_INFINITY;
  const rightDistance = right.distanceM ?? Number.POSITIVE_INFINITY;
  if (leftDistance !== rightDistance) return leftDistance - rightDistance;
  return left.key.localeCompare(right.key);
}

export function buildNearbyOverlayPayload(source: NearbyOverlaySource): NearbyOverlayPayload {
  countPayloadBuild();
  const { capturing, hasKey, snapshot } = source;
  const filter = source.filter ?? getNearbyFilter();
  const target = source.target ?? getBattleTarget();
  const targets = source.targets ?? getNearbyTargets();
  const panels = source.panels ?? DEFAULT_PANELS;
  const updatedAt = source.now ?? snapshot?.updatedAt ?? Date.now();
  const pets = snapshot?.pets ?? [];
  // 地图默认画全部附近精灵；目标档下与列表一致，只留蹲守名单；±100dB 声音极端值无条件恒放行
  const candidates = pets.filter(
    (pet) => isExtremeVoice(pet.voiceDb) || nearbyRangeAllows(filter, pet, targets),
  );
  // 目标档只看名单（含 ±100dB 恒放行）；其余范围再按属性过滤，±100dB 同样不受属性过滤拦截。
  const allowed = filter !== 'target' && candidates.length > 0
    ? battleTargetAllowsBatch(target, candidates.map(overlayFacts))
    : null;
  const listed = allowed
    ? candidates.filter((pet, index) => isExtremeVoice(pet.voiceDb) || allowed[index])
    : candidates;
  // 307 是稀疏帧：真实坐标缺失时用里程计估算，保证地图 / 雷达随走动更新（2026-11-10）
  const rawSelf = snapshot?.self ?? null;
  const self = rawSelf ?? snapshot?.estimatedSelf ?? null;
  // 坏的自身坐标（NaN/Infinity）经 JSON 会变成 null，壳算出的中心会是 NaN；
  // 与 PC 端 overlay.js 同一口径：非有限数就当没有自身坐标。
  const hasSelf = self != null && Number.isFinite(self.x) && Number.isFinite(self.y);
  // selfSource 是解码线程写入的来源（2026-11-10）：旧快照没有该字段时按「有 self 就是 307」兼容
  const selfSource: SelfSource = snapshot?.selfSource
    ?? (rawSelf ? 'packet' : snapshot?.estimatedSelf ? 'odometry' : 'none');
  const hasRawSelf = selfSource === 'packet' && hasSelf;
  // 有自身坐标就以它为中心；没有就用附近精灵的几何中位数（并标记估算）
  const radar = buildRadar(
    pets,
    hasSelf ? { origin: self, trustOrigin: hasRawSelf, heading: snapshot?.selfHeading ?? null } : {},
  );
  const pointByKey = new Map(radar.points.map((point) => [point.key, point]));
  const distanceOf = (pet: LiveNearbyPet) =>
    pointByKey.get(pet.key)?.distanceM ?? pet.distanceM ?? Number.POSITIVE_INFINITY;

  // 地图 / 雷达点位：附近所有带坐标的精灵（普通精灵也画），按距离截断；
  // 目标档只画蹲守名单里的（其它精灵就是干扰）
  const mapSource = filter === 'target' ? candidates : pets;
  const mapPets = [...mapSource]
    .filter((pet) => pet.pos != null && Number.isFinite(pet.pos.x) && Number.isFinite(pet.pos.y))
    .sort((left, right) => distanceOf(left) - distanceOf(right) || left.key.localeCompare(right.key))
    .slice(0, OVERLAY_MAP_POINT_LIMIT)
    .flatMap<NearbyOverlayMapPet>((pet) => {
      const pos = pet.pos;
      if (pos == null) return [];
      return [{
        key: pet.key,
        kinds: pet.kinds,
        rare: pet.rare,
        alert: isOverlayAlert(pet),
        reason: overlayHitReason(pet),
        x: pos.x,
        y: pos.y,
        distanceM: Number.isFinite(distanceOf(pet)) ? Math.round(distanceOf(pet) * 10) / 10 : null,
      }];
    });

  const items = listed.map<NearbyOverlayPet>((item) => {
    const point = pointByKey.get(item.key);
    const distanceM = point?.distanceM ?? item.distanceM ?? null;
    const hasBearing = point != null && point.distanceM >= MIN_BEARING_DISTANCE_M;
    return {
      key: item.key,
      name: item.name,
      level: item.level,
      kinds: item.kinds,
      rare: item.rare,
      alert: isOverlayAlert(item),
      reason: overlayHitReason(item),
      nature: item.nature || null,
      gender: item.gender || null,
      distanceM,
      bearingLabel: hasBearing ? point.bearingLabel : null,
      bearingArrow: hasBearing ? point.bearingArrow : null,
      heightPct: item.heightPct ?? null,
      weightPct: item.weightPct ?? null,
      voiceDb: item.voiceDb ?? null,
      x: item.pos?.x ?? null,
      y: item.pos?.y ?? null,
    };
  });

  return {
    visible: capturing,
    capturing,
    paused: source.paused === true,
    hasKey,
    scene: snapshot?.scene ?? null,
    self: radar.origin,
    pets: items.sort(comparePets).slice(0, OVERLAY_PET_LIMIT),
    total: pets.length,
    matched: items.length,
    mapPets,
    rareTotal: pets.filter((item) => item.rare).length,
    alertTotal: pets.filter((item) => isOverlayAlert(item)).length,
    selfEstimated: !hasRawSelf,
    selfSource,
    selfAt: snapshot?.selfAt ?? null,
    selfHeading: snapshot?.selfHeading ?? null,
    perf: perfOf(),
    battle: buildDesktopBattle(snapshot?.encounter ?? null, target, updatedAt, targets),
    showBattle: panels.battle,
    showNearby: panels.nearby,
    updatedAt,
  };
}

/** 解码轮询实测（页面内存里的最新 60 轮）→ payload 里的一行小字段。 */
function perfOf(): NearbyOverlayPerf {
  const perf = capturePerfSummary();
  return {
    readAvg: perf.readMsAvg,
    readMax: perf.readMsMax,
    decodeAvg: perf.decodeMsAvg,
    decodeMax: perf.decodeMsMax,
    bytes: perf.bytesAvg,
    gapAvg: perf.gapMsAvg,
    rounds: perf.rounds,
  };
}
