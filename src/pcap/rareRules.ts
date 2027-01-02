import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';

/**
 * 稀有精灵判定（2026-11-05，逆向自多多工具箱 4.2）。
 *
 * 两套口径：
 * - 列表/牌子：`kindsOf`，声音 ±96dB 就记「婉转声/粗嗓门」，
 *   批量模式用身高和体重阈值共同判牌，单次 kindsOf 仍接收显式布尔值，
 *   **不再用百分位 `<= 2 / >= 98` 反推**——两套口径会打架（2026-11-29 AC-55）。
 * - 主动提醒：`rareAlertReason`，只有「±100dB」或「体重牌 + 声音牌」才响。
 *
 * 纯函数，不依赖协议解析；阈值来自多多工具箱的 `ka / _kinds / un`。
 */

export type RareKind =
  | 'colorful' // 炫彩
  | 'shiny' // 异色
  | 'pollution' // 污染
  | 'exotic' // 奇异（奇异血脉 bloodId = 24）
  | 'big' // 大块头
  | 'small' // 小不点
  | 'high' // 婉转声
  | 'low'; // 粗嗓门

export const KIND_LABELS: Record<RareKind, string> = {
  colorful: '炫彩',
  shiny: '异色',
  pollution: '污染',
  exotic: '奇异',
  big: '大块头',
  small: '小不点',
  high: '婉转声',
  low: '粗嗓门',
};

export interface WeightPercentileInput {
  weightKg: number;
  lowKg: number;
  highKg: number;
}

/** 体重在种族区间内的百分位；区间无效时返回 null（不伪造）。 */
export function weightPercentile(input: WeightPercentileInput): number | null {
  const value = invokeOrThrow('weightPercentile', [input]);
  if (isPercent(value)) return value;
  throw new RocoBridgeError('weightPercentile', 'invalid-result');
}

function isPercent(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && value >= 0 && value <= 100);
}

export interface KindInput {
  mutation: number;
  glassType: number;
  /** 体型牌：由调用方按游戏真实阈值判定（`bodySizeClass.classifyBodySize`），互斥 */
  small?: boolean;
  big?: boolean;
  voiceDb: number;
}

/** 列表里显示的牌子；只要有一个牌子，`rare` 就为真。 */
export function kindsOf(input: KindInput): RareKind[] {
  const value = invokeOrThrow('kindsOf', [input]);
  if (isKinds(value)) return value;
  throw new RocoBridgeError('kindsOf', 'invalid-result');
}

function isKinds(value: unknown): value is RareKind[] {
  return Array.isArray(value) && value.every(kind =>
    typeof kind === 'string' && Object.prototype.hasOwnProperty.call(KIND_LABELS, kind));
}

export function isRare(kinds: readonly RareKind[]): boolean {
  const value = invokeOrThrow('isRare', [kinds]);
  if (typeof value === 'boolean') return value;
  throw new RocoBridgeError('isRare', 'invalid-result');
}

export interface AlertInput {
  voiceDb: number;
  kinds: readonly RareKind[];
}

/**
 * 主动提醒的原因；不满足返回 null。
 * 注意：±100dB 单独成立；±96~99dB 必须再叠加体重牌才成立。
 */
export function rareAlertReason(input: AlertInput): string | null {
  const value = invokeOrThrow('rareAlertReason', [input]);
  if (value === null || typeof value === 'string') return value;
  throw new RocoBridgeError('rareAlertReason', 'invalid-result');
}

export function rareAlertTitle(count: number): string {
  const value = invokeOrThrow('rareAlertTitle', [count]);
  if (typeof value === 'string') return value;
  throw new RocoBridgeError('rareAlertTitle', 'invalid-result');
}

export interface RareFrameInput extends KindInput, Partial<WeightPercentileInput> {
  /** 帧内传图鉴阈值；未提供阈值的旧调用仍可传 small / big 显式牌。 */
  adultSmallWeight?: number;
  adultBigWeight?: number;
  heightCm?: number;
  heightMin?: number;
  heightMax?: number;
}

export interface RareEvaluation {
  weightPct: number | null;
  heightPct: number | null;
  kinds: RareKind[];
  rare: boolean;
  alertReason: string | null;
}

function isEvaluation(value: RareEvaluation): boolean {
  return isPercent(value.weightPct) && isPercent(value.heightPct)
    && isKinds(value.kinds) && typeof value.rare === 'boolean'
    && (value.alertReason === null || typeof value.alertReason === 'string');
}

/** 每帧一次传输；只投影规则所需字段，顺序与 rare_rules::evaluate 一致。 */
export function evaluateRareBatch(rows: readonly RareFrameInput[]): RareEvaluation[] {
  const values = invokeOrThrow('evaluateRareBatch', [rows.map(row => [
    row.mutation, row.glassType, row.adultSmallWeight ?? row.small, row.adultBigWeight ?? row.big, row.voiceDb,
    row.weightKg, row.lowKg, row.highKg, row.heightCm, row.heightMin, row.heightMax,
  ]), 1]);
  if (!Array.isArray(values) || values.length !== rows.length) {
    throw new RocoBridgeError('evaluateRareBatch', 'invalid-result');
  }

  // v1 五元组顺序与 rare_rules::evaluate 对齐。旧桥会忽略第二参数并返回对象。
  const compact = Array.isArray(values[0]);
  const results: RareEvaluation[] = compact ? new Array(values.length) : values;
  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    if (compact) {
      if (!Array.isArray(row) || row.length !== 5) {
        throw new RocoBridgeError('evaluateRareBatch', 'invalid-result');
      }
      results[i] = {
        weightPct: row[0], heightPct: row[1], rare: row[3], alertReason: row[4], kinds: row[2],
      };
    } else if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      throw new RocoBridgeError('evaluateRareBatch', 'invalid-result');
    }
    if (!isEvaluation(results[i])) {
      throw new RocoBridgeError('evaluateRareBatch', 'invalid-result');
    }
  }
  return results;
}
