import type { IndividualBonus } from './types';
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';

const isBonusList = (value: unknown): value is IndividualBonus[] =>
  Array.isArray(value) &&
  value.every(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as IndividualBonus).name === 'string' &&
      typeof (item as IndividualBonus).value === 'number',
  );

/**
 * 个体三维（2026-11-22 用户口径）：游戏里每只精灵最多三项个体加成，
 * 例如「物攻+8 · 生命+9 · 速度+10」。抓包协议里它们和种族值放在同一个
 * `rawFields.bytes["14"]` 里：
 *
 * - 顶层 field 1~6 = 生命 / 物攻 / 魔攻 / 物防 / 魔防 / 速度，每个是嵌套消息；
 * - 嵌套消息的 field 7 = 这一项的个体加成值（>0 才算有）。
 *
 * 采集器（src/pcap-decoder）解析 PCAP 时会把值一起导出成 `individualBonuses`；
 * 旧数据的原始 hex 由 Rust 解码，方便重新导入旧抓包 JSON（里面往往还带着 rawFields）。
 */
const STAT_NAMES = ['生命', '物攻', '魔攻', '物防', '魔防', '速度'] as const;
const MAX_BONUSES = 3;
/** 按固定六维顺序排序（展示端也用它，避免直接传进来的数据顺序不对）。 */
export function sortIndividualBonuses(
  bonuses: readonly IndividualBonus[],
): IndividualBonus[] {
  const rust = invokeOrThrow('sortIndividualBonuses', [bonuses]);
  if (isBonusList(rust)) return rust;
  throw new RocoBridgeError('sortIndividualBonuses', 'invalid-result');
}

/** 从 `rawFields.bytes["14"]` 的 hex 里解出带数值的三维（最多三项）。 */
export function individualBonusesFromRawHex(hex: unknown): IndividualBonus[] {
  const rust = invokeOrThrow('individualBonusesFromRawHex', [hex]);
  if (isBonusList(rust)) return rust;
  throw new RocoBridgeError('individualBonusesFromRawHex', 'invalid-result');
}

/** 清洗外部传入的 `individualBonuses`（备份 / 云端旧快照都可能被手改）。 */
export function sanitizeIndividualBonuses(value: unknown): IndividualBonus[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const result: IndividualBonus[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name : '';
    const bonus = typeof record.value === 'number' && Number.isFinite(record.value) ? record.value : 0;
    if (!(STAT_NAMES as readonly string[]).includes(name) || bonus <= 0) continue;
    if (result.some((entry) => entry.name === name)) continue;
    result.push({ name, value: Math.round(bonus) });
  }
  return result.length > 0 ? sortIndividualBonuses(result).slice(0, MAX_BONUSES) : undefined;
}

/** 一条抓包 / 备份里的精灵条目：优先读采集器导出的值，没有再回退到 rawFields。 */
export function individualBonusesOfItem(item: Record<string, unknown>): IndividualBonus[] | undefined {
  const direct = sanitizeIndividualBonuses(item.individualBonuses);
  if (direct) return direct;
  const rawFields = item.rawFields;
  if (typeof rawFields !== 'object' || rawFields === null) return undefined;
  const bytes = (rawFields as Record<string, unknown>).bytes;
  if (typeof bytes !== 'object' || bytes === null) return undefined;
  const rawHex = (bytes as Record<string, unknown>)['14'];
  const hex = Array.isArray(rawHex) ? rawHex[0] : rawHex;
  const decoded = individualBonusesFromRawHex(hex);
  return decoded.length > 0 ? decoded : undefined;
}
