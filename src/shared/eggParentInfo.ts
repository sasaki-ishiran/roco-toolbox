import { invokeOrThrow, RocoBridgeError } from './rustBridge.js';
import type { DemandBody, DemandVoice } from './collectionGroups';
import type { EggParentInfo, EggParentsInfo } from './eggMatching';
import type { BodySize, HeightSize } from './bodySize.js';
import type { PatrolEgg } from './eggPatrol';

/** 标注推理用的图鉴索引（物种→体型阈值、性格 id→名字、物种→物种名/身高区间）。 */
export interface EggLabelIndex {
  bodySizeByGameId: ReadonlyMap<number, BodySize>;
  natureNameById: ReadonlyMap<number, string>;
  /** 2026-12-19：生蛋记录父母名称；可选，旧调用/测试未带时 name 留空。 */
  speciesNameByGameId?: ReadonlyMap<number, string>;
  /** 2026-12-19：亲本身高区间（米）；可选，旧调用/测试未带时不算身高百分位。 */
  heightSizeByGameId?: ReadonlyMap<number, HeightSize>;
}

/**
 * 图鉴索引（Map）→ Rust 端 `EggLabelIndex` 的 JSON 形状。
 *
 * Rust 端四个字段都必须存在（`HashMap`），可选的 TS 索引缺省时补空表。
 * 迁移后不再在本文件做标注推理，全部走 Rust 桥。
 */
export function labelIndexArg(index: EggLabelIndex | undefined | null): unknown {
  if (!index) return null;
  return {
    bodySizeByGameId: Object.fromEntries(index.bodySizeByGameId),
    natureNameById: Object.fromEntries(index.natureNameById),
    speciesNameByGameId: Object.fromEntries(index.speciesNameByGameId ?? []),
    heightSizeByGameId: Object.fromEntries(index.heightSizeByGameId ?? []),
  };
}

/** 家园蛋 → 蛋仓父母信息（巡查 / 机器人入库共用）；生蛋记录也用它，口径只有这一份。 */
export function parentsInfo(egg: PatrolEgg, index?: EggLabelIndex): EggParentsInfo | undefined {
  const result = invokeOrThrow('parentsInfo', [egg, labelIndexArg(index)]) as EggParentsInfo | null | undefined;
  if (result === null || result === undefined) return undefined;
  if (typeof result !== 'object') throw new RocoBridgeError('parentsInfo', 'invalid-result');
  return restoreParentsConfirmed(result);
}

/**
 * Rust 侧 `confirmed: Option<bool>` 为 None 时 serde 省略该键；旧 TS 结果对象总是带
 * `confirmed` 键（缺省即 undefined）。这里递归补齐，保持与迁移前对象形状一致。
 */
export function restoreParentsConfirmed<T>(value: T): T {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) value[i] = restoreParentsConfirmed(value[i]);
    return value;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) record[key] = restoreParentsConfirmed(record[key]);
    if (!Object.prototype.hasOwnProperty.call(record, 'confirmed')
      && (Object.prototype.hasOwnProperty.call(record, 'mother') || Object.prototype.hasOwnProperty.call(record, 'fathers'))) {
      record.confirmed = undefined;
    }
  }
  return value;
}

/**
 * 父母信息补缺合并（2026-12-19）：mother 按角色对齐，fathers 按 id 对齐；
 * 已有非空值不覆盖，只补缺。刷新旧生蛋记录/家园蛋行时与最新场景父母合并。
 */
export function mergeParentsInfo(
  existing: EggParentsInfo | undefined,
  incoming: EggParentsInfo | undefined,
): EggParentsInfo | undefined {
  const result = invokeOrThrow('mergeParentsInfo', [existing ?? null, incoming ?? null]) as
    | EggParentsInfo
    | null
    | undefined;
  if (result === null || result === undefined) return undefined;
  if (typeof result !== 'object') throw new RocoBridgeError('mergeParentsInfo', 'invalid-result');
  // Rust 侧用 {"$undef":true} 表达“键存在但值为 undefined”的合并结果，这里还原成真正的 undefined 属性。
  return reviveUndefined(result) as EggParentsInfo;
}

function reviveUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) value[i] = reviveUndefined(value[i]);
    return value;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length === 1 && keys[0] === '$undef' && record.$undef === true) return undefined as T;
    for (const key of keys) record[key] = reviveUndefined(record[key]);
  }
  return value;
}

export interface InferredLabels {
  nature: string;
  body: DemandBody | 'unknown';
  voice: DemandVoice | 'unknown';
}

/**
 * 绿窝（学院小窝）：蛋自己或任一亲本住在学院小窝就是绿窝蛋。
 *
 * 2026-11-25 用户实证：rc「生蛋了吗」入库的蛋永远没有绿窝标记——这两条入库函数以前完全不写
 * `greenNest`。判定与展示/合并共用 `hasAcademyParent`（父母里有 `academy: true` 即可，
 * 不要求恰好一只、也不要求它有性格）。
 */
export function isGreenNestEgg(egg: PatrolEgg, parents?: EggParentsInfo): boolean {
  const result = invokeOrThrow('isGreenNestEgg', [egg, parents ?? null]);
  if (typeof result !== 'boolean') throw new RocoBridgeError('isGreenNestEgg', 'invalid-result');
  return result;
}

/** 由父母本推蛋的标注（与抓包导入 `homeEggAdapter` 同一套口径）。 */
export function inferEggLabels(egg: PatrolEgg, index: EggLabelIndex): InferredLabels {
  const result = invokeOrThrow('inferEggLabels', [egg, labelIndexArg(index)]) as InferredLabels | null | undefined;
  if (!result || typeof result !== 'object') throw new RocoBridgeError('inferEggLabels', 'invalid-result');
  return result;
}

export type { EggParentInfo };
