import { resolveBodySize } from '../shared/bodySize';

/**
 * 大块头 / 小不点判定（2026-11-29，AC-55）。
 *
 * 游戏口径（用 candymo 数据反推、petId 3209 小翼龙验证）：
 * - 图鉴里的 `adultSmallWeight / adultBigWeight` **本身就是阈值**：
 *   体重区间两端各内缩 2% —— 25.100~36.500 → 小不点 ≤ 25.328、大块头 ≥ 36.272；
 * - 身高同理：`heightSize {min,max}` 两端各内缩 2%（0.61~0.87 → ≤ 0.6152 / ≥ 0.8648）；
 * - 体重与身高必须**同时**到顶 / 到底才算牌，两者互斥。
 *
 * 旧实现把 `adultSmallWeight / adultBigWeight` 当成区间端点去算百分位，
 * 25.33kg 于是算出 ≈0.02% → 被 `pct <= 2` 误判成小不点。
 * 所以这里只用阈值直接比较；百分位（`weightPercentile / heightPercentOf`）只用于显示。
 */

/** 区间两端各内缩的比例（游戏的真实阈值就是按它算的）。 */
export const EXTREME_TRIM_RATIO = 0.02;

/** 浮点误差容忍：真实数据是 0.001kg / 1cm 粒度，这个量级不会误伤。 */
const EPSILON = 1e-9;

export interface BodySizeInput {
  /** 体重（kg） */
  weightKg: number;
  /** 身高（米） */
  heightM: number;
  /** 图鉴给出的小不点体重阈值（区间下端 +2%） */
  adultSmallWeight: number;
  /** 图鉴给出的大块头体重阈值（区间上端 −2%） */
  adultBigWeight: number;
  /** 身高区间下限（米） */
  heightMin: number;
  /** 身高区间上限（米） */
  heightMax: number;
}

const allFinite = (values: number[]): boolean => values.every((value) => Number.isFinite(value));

/** 命中 `small` / `big` 之一或都不命中；数据不全时返回空数组（判不了不猜）。 */
export function classifyBodySize(input: BodySizeInput): Array<'small' | 'big'> {
  const { weightKg, heightM, adultSmallWeight, adultBigWeight, heightMin, heightMax } = input;
  if (!allFinite([weightKg, heightM, adultSmallWeight, adultBigWeight, heightMin, heightMax])) return [];
  if (!(weightKg > 0) || !(heightM > 0)) return [];
  if (!(adultSmallWeight > 0) || !(adultBigWeight > adultSmallWeight)) return [];
  if (!(heightMax > heightMin)) return [];

  const heightSpan = heightMax - heightMin;
  const smallHeight = heightMin + heightSpan * EXTREME_TRIM_RATIO;
  const bigHeight = heightMax - heightSpan * EXTREME_TRIM_RATIO;

  if (weightKg <= adultSmallWeight + EPSILON && heightM <= smallHeight + EPSILON) return ['small'];
  if (weightKg >= adultBigWeight - EPSILON && heightM >= bigHeight - EPSILON) return ['big'];
  return [];
}

export interface WeightRange {
  min: number;
  max: number;
}

export interface WeightRangeInput {
  /** 图鉴展示的体重区间字符串，如 `25.1~36.5KG` */
  weight?: string;
  adultSmallWeight?: number | null;
  adultBigWeight?: number | null;
}

/** `weight` 字符串 → 区间，如 `25.1~36.5KG` → { min: 25.1, max: 36.5 }。 */
export function parseWeightRange(weight: string | null | undefined): WeightRange | null {
  const match = String(weight ?? '').match(/^\s*(\d+(?:\.\d+)?)\s*~\s*(\d+(?:\.\d+)?)\s*KG\s*$/i);
  if (!match) return null;
  const min = Number(match[1]);
  const max = Number(match[2]);
  if (!(min > 0) || !(max > min)) return null;
  return { min, max };
}

/** 由 2% 阈值反推真实区间（阈值 = 区间两端各内缩 `EXTREME_TRIM_RATIO`）。 */
export function weightRangeFromThresholds(
  size: { small: number; big: number } | null | undefined,
): WeightRange | null {
  if (!size || !Number.isFinite(size.small) || !Number.isFinite(size.big) || !(size.big > size.small)) return null;
  const span = (size.big - size.small) / (1 - EXTREME_TRIM_RATIO * 2);
  if (!(span > 0)) return null;
  return {
    min: size.small - span * EXTREME_TRIM_RATIO,
    max: size.big + span * EXTREME_TRIM_RATIO,
  };
}

/** `weight` 字符串只保留 1~2 位小数（最粗 0.1kg），与阈值算出来的区间差 10g 以内算同一区间。 */
const RANGE_MATCH_TOLERANCE_KG = 0.01;

const sameRange = (a: WeightRange, b: WeightRange): boolean =>
  Math.abs(a.min - b.min) <= RANGE_MATCH_TOLERANCE_KG && Math.abs(a.max - b.max) <= RANGE_MATCH_TOLERANCE_KG;

/**
 * 展示用体重区间（百分位的分母）。
 *
 * 优先用图鉴的 `weight` 字符串（`25.1~36.5KG`）；字符串与阈值算出来的区间对不上时
 * **以阈值为准**——首领形态（5025–5028 圣水/圣光/圣草/圣火迪莫_首领形态）的 `weight`
 * 还写着基础形态的 13.5~17.8KG，而阈值对应的是 7.8~10.5KG。
 *
 * 注意：这里只影响「体重 xx%」的显示，不参与大块头 / 小不点判定。
 */
export function weightRangeOf(entry: WeightRangeInput | null | undefined): WeightRange | null {
  if (!entry) return null;
  const fromString = parseWeightRange(entry.weight);
  const fromThresholds = weightRangeFromThresholds(resolveBodySize(entry));
  if (fromString && fromThresholds) return sameRange(fromString, fromThresholds) ? fromString : fromThresholds;
  return fromString ?? fromThresholds;
}
