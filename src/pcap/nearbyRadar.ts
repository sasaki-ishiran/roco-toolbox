import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import type { LiveNearbyPet } from '../collector/captureProgress';

/**
 * 附近雷达的几何计算（2026-11-06）。
 *
 * 真实抓包里没有自身坐标帧（307/348 缺失），按逆向文档 §3.3 用附近实体坐标的
 * 几何中位数近似自身位置。所有距离都是「相对估算中心」，不能当作玩家真实距离。
 *
 * 游戏世界坐标 100 单位 = 1 米（与多多工具箱一致）。
 */
export const WORLD_UNITS_PER_METER = 100;

export interface RadarVector {
  x: number;
  y: number;
}

const BEARING_LABELS = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
const BEARING_ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];

// JSON 会把非有限数和 -0 折叠为 null / 0。保留这些值，让 Rust 按 JS 数值语义处理。
function encodeNumber(value: number | null | undefined) {
  if (typeof value !== 'number') return null;
  if (Object.is(value, -0)) return '-0';
  return Number.isFinite(value) ? value : String(value);
}

function invalid(op: string): never {
  throw new RocoBridgeError(op, 'invalid-result');
}

function decodeNumber(value: unknown, op: string): number {
  if (typeof value === 'number') return value;
  if (value === '-0' || value === 'NaN' || value === 'Infinity' || value === '-Infinity') {
    return Number(value);
  }
  return invalid(op);
}

function encodePoint(point: RadarVector) {
  return [encodeNumber(point.x), encodeNumber(point.y)];
}

function decodePoint(point: unknown, op: string): RadarVector {
  if (!Array.isArray(point) || point.length !== 2) return invalid(op);
  return { x: decodeNumber(point[0], op), y: decodeNumber(point[1], op) };
}

/** Weiszfeld 迭代的几何中位数；空集 → null，单点 → 自身。 */
export function geometricMedian(points: readonly RadarVector[]): RadarVector | null {
  const result = invokeOrThrow('geometricMedian', [points.map(encodePoint)]);
  if (result === null && points.length === 0) return null;
  return decodePoint(result, 'geometricMedian');
}

/** 向上取整到 1/2/5 × 10^n，用于雷达圈距标注。 */
export function niceCeil(value: number): number {
  return decodeNumber(invokeOrThrow('niceCeil', [encodeNumber(value)]), 'niceCeil');
}

export interface RadarPoint {
  key: string;
  name: string;
  level: number;
  rare: boolean;
  alert: boolean;
  kinds: string[];
  /** 性格（宠物记录回填）；未知为 null */
  nature: string | null;
  /** 性别（宠物记录回填）；未知为 null */
  gender: string | null;
  /** 声音分贝（列表直接显示数值，不用「婉转声 / 粗嗓门」分类词）；未知为 null */
  voiceDb: number | null;
  /** 相对估算中心的方向角（0 = 北，顺时针） */
  bearingDeg: number;
  bearingLabel: string;
  bearingArrow: string;
  distanceM: number;
  /** 归一化坐标 [-1,1]，y 轴向下为南（与地图落图同一套） */
  nx: number;
  ny: number;
}

export interface RadarData {
  origin: RadarVector | null;
  /** 自身朝向（0 = 北、顺时针）；null = 没有朝向数据，方位是世界正北基准 */
  heading: number | null;
  maxDistanceM: number;
  points: RadarPoint[];
  /** 没有坐标、无法上雷达的精灵 */
  unplaced: LiveNearbyPet[];
  /** 超出固定视野、没有画到雷达上的精灵数量 */
  outsideRadius: number;
}

export interface RadarOptions {
  /** 覆盖中心（估算自身位置）；null / 不传时退回精灵几何中位数 */
  origin?: RadarVector | null;
  /** 视野半径下限（米），避免精灵少时把点放大到失真、也便于感知靠近 */
  minRadiusM?: number;
  /**
   * 固定视野半径（米）。给了就以它为准，不再按最远精灵缩放——
   * 这样玩家走动时点位会真正向内收，而不是整张图自动重算比例。
   */
  radiusM?: number;
  /**
   * origin 是否是可信的自身坐标（上行 307）。可信时不再落回「最密集精灵」，
   * 否则玩家走动后中心会被精灵密度抢走、雷达看起来还是不动。
   */
  trustOrigin?: boolean;
  /**
   * 自身朝向（0 = 北、顺时针，度）：给了就输出「相对朝向」的方位；
   * null / 不传时退回世界正北基准（2026-11-10）。
   */
  heading?: number | null;
}

/** 雷达默认覆盖半径（米）：与多多工具箱附近页的 120 m 视野一致。 */
export const DEFAULT_RADAR_RADIUS_M = 115;

/** 只传坐标；Rust 返回原行号、几何值与方位下标，展示字段沿用同一帧的对象。 */
export function buildRadar(pets: readonly LiveNearbyPet[], options: RadarOptions = {}): RadarData {
  const positions = pets.map(({ pos }) => pos
    ? [encodeNumber(pos.x), encodeNumber(pos.y), encodeNumber(pos.z)]
    : null);
  const result = invokeOrThrow('buildRadar', [
    positions, options.origin ? encodePoint(options.origin) : null,
    encodeNumber(options.minRadiusM), encodeNumber(options.radiusM),
    options.trustOrigin ?? false, encodeNumber(options.heading),
  ]);
  const op = 'buildRadar';
  if (!Array.isArray(result) || result.length !== 5) return invalid(op);
  const [marker, radius, rows, missing, outsideRadius] = result;
  if (!Array.isArray(rows) || !Array.isArray(missing)
    || !Number.isInteger(outsideRadius) || outsideRadius < 0
    || rows.length + missing.length + outsideRadius !== pets.length) return invalid(op);

  // true 表示算法保留了调用方给定的中心，未替换为几何中位数或最密集点。
  const origin = marker === true ? options.origin ?? invalid(op)
    : marker === null ? null : decodePoint(marker, op);
  if (!origin && missing.length !== pets.length) return invalid(op);
  const used = new Uint8Array(pets.length);
  let lastIndex = -1;
  function petAt(i: number) {
    if (!Number.isInteger(i) || i <= lastIndex || i >= pets.length || used[i]) return invalid(op);
    lastIndex = i;
    used[i] = 1;
    return pets[i];
  }
  const unplaced = missing.map(petAt);
  lastIndex = -1;
  const points = rows.map((row): RadarPoint => {
    if (!Array.isArray(row) || row.length !== 6) return invalid(op);
    const [i, angle, direction, distance, nx, ny] = row;
    if (!Number.isInteger(direction) || direction < -7 || direction > 7) return invalid(op);
    const pet = petAt(i);
    return {
      key: pet.key,
      name: pet.name,
      level: pet.level,
      rare: pet.rare,
      alert: pet.alertReason != null,
      kinds: pet.kinds,
      nature: pet.nature || null,
      gender: pet.gender || null,
      voiceDb: pet.voiceDb ?? null,
      bearingDeg: decodeNumber(angle, op),
      bearingLabel: BEARING_LABELS[direction],
      bearingArrow: BEARING_ARROWS[direction],
      distanceM: decodeNumber(distance, op),
      nx: decodeNumber(nx, op),
      ny: decodeNumber(ny, op),
    };
  });
  return {
    origin, heading: options.heading ?? null, maxDistanceM: decodeNumber(radius, op),
    points, unplaced, outsideRadius,
  };
}
