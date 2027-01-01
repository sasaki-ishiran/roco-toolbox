import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import { collation } from './rustPlanning';
import { GRADE_BODY, type PetGrade, type TargetMode } from './petFilters';
import { isBreedableGroup } from './eggs';
import { type AccountSnapshot } from './parseBackup';
import type { SpeciesEntry } from './types';

/**
 * 「产线」：同一账号里能稳定产出的 蛋 × 档位 × 性格。
 *
 * 规则（2026-10-27 与用户逐条确认）：
 * - **不能跨账号**：母本和配对公必须在同一个游戏账号里；
 * - **双方同档位**：声音遗传是 (父 + 母) / 2，要 +100 必须父母双双 +100；
 *   体型同理，双大块头才出大块头蛋；
 * - 母本必须是这枚蛋的物种（或它的进化形态），公只要同蛋组、同档位；
 * - 性格可以由母本带，也可以由公带（放学院小窝，100% 遗传），所以
 *   `natures` = 母本性格 ∪ 同档位可配公的性格；
 * - 种公需求还要看这枚蛋能不能出公（`maleCapable`），母本需求不需要。
 *
 * 这里只做纯计算，不读网络、不写库；共享摘要与页面都复用这一份口径。
 */
export interface ProductionLine {
  /** 这枚蛋的 gameId（母本的血脉蛋，不是形态 id）。 */
  eggGameId: number;
  /** 双方共同的档位（大婉 / 小婉 / 大粗 / 小粗）。 */
  grade: PetGrade;
  /** 这条产线能产出的性格（母本 + 同档位可配公）。 */
  natures: string[];
}

export interface AccountProductionLines {
  accountKey: string;
  lines: ProductionLine[];
}

export interface BuildProductionLinesInput {
  snapshots: readonly AccountSnapshot[];
  species: readonly SpeciesEntry[];
  mode: TargetMode;
}

/** 母本 / 种公两种目标；母本必须指定蛋，种公只认蛋组。 */
export type ProductionTarget =
  | {
      kind: 'mother';
      eggGameId: number;
      nature: string;
      body: string;
      voice: string;
    }
  | {
      kind: 'stud';
      groupId: number;
      nature: string;
      body: string;
      voice: string;
    };

const indexPayload = (index: ProductionIndex) => ({
  groups: Object.fromEntries(index.eggGroupsByGameId),
  capable: Object.fromEntries(index.maleCapableByGameId),
  eggs: Object.fromEntries(index.eggsByGroup),
});

const linesIndexPayload = (lines: ProductionLinesIndex | undefined) =>
  lines
    ? Object.fromEntries(
        [...lines].map(([eggGameId, byGrade]) => [
          eggGameId,
          Object.fromEntries([...byGrade].map(([grade, natures]) => [grade, [...natures]])),
        ]),
      )
    : null;

const boolFromRust = (result: unknown): boolean | null =>
  typeof result === 'boolean' ? result : null;

/**
 * 从账号快照生成产线。每个账号单独算，绝不跨账号拼父母。
 */
export function buildProductionLines(
  input: BuildProductionLinesInput,
): AccountProductionLines[] {
  const result = invokeOrThrow('buildProductionLines', [input, {
    natures: collation(input.snapshots.flatMap(({ pets }) =>
      pets.map(({ nature }) => nature)), 'zh-Hans-CN'),
    grades: collation(Object.keys(GRADE_BODY)),
  }]);
  if (Array.isArray(result)) return result as AccountProductionLines[];
  throw new RocoBridgeError('buildProductionLines', 'invalid-result');
}

/**
 * 产线判定用的图鉴索引：一次构建，供 `lineSuppliesTarget` 反复使用。
 *
 * 这些 Map 原来在每个 `lineSuppliesTarget` 调用里重建（`species.find` + 全表 Map），
 * 调用方又在「行 × 成员 × 性格」的循环里，属于重复计算（2026-10-29 代码审查 B1-M02）。
 */
export interface ProductionIndex {
  /** 形态 gameId → 可孵蛋组（公本可以是进化形态，所以按形态自己的蛋组）。 */
  eggGroupsByGameId: Map<number, number[]>;
  /** 蛋物种 gameId → 能否出公（只对蛋物种本身有意义）。 */
  maleCapableByGameId: Map<number, boolean>;
  /** 蛋组 id → 能出公的蛋物种（种公需求查表用，避免每次扫全图鉴）。 */
  eggsByGroup: Map<number, number[]>;
}

export function buildProductionIndex(species: readonly SpeciesEntry[]): ProductionIndex {
  const eggGroupsByGameId = new Map<number, number[]>();
  const maleCapableByGameId = new Map<number, boolean>();
  const eggsByGroup = new Map<number, number[]>();
  for (const entry of species) {
    const groups = (entry.eggGroups ?? []).filter(isBreedableGroup);
    eggGroupsByGameId.set(entry.gameId, groups);
    if (entry.eggGameId != null && entry.eggGameId === entry.gameId) {
      const maleCapable = entry.maleCapable === true;
      maleCapableByGameId.set(entry.gameId, maleCapable);
      if (maleCapable) {
        for (const group of groups) {
          const list = eggsByGroup.get(group) ?? [];
          list.push(entry.gameId);
          eggsByGroup.set(group, list);
        }
      }
    }
  }
  return { eggGroupsByGameId, maleCapableByGameId, eggsByGroup };
}

/**
 * 一条产线能否满足目标。
 *
 * - 母本：必须是指定蛋；
 * - 种公：蛋属于目标蛋组即可，且该蛋必须能出公；
 * - 性格：目标不挑 = 任意；否则产线的 `natures` 必须包含；
 * - 体型 / 声音：按档位匹配。
 */
export function lineSuppliesTarget(
  line: ProductionLine,
  target: ProductionTarget,
  index: ProductionIndex,
): boolean {
  const result = boolFromRust(invokeOrThrow('lineSuppliesTarget', [line, target, indexPayload(index)]));
  if (result !== null) return result;
  throw new RocoBridgeError('lineSuppliesTarget', 'invalid-result');
}

/** 一组产线（一个账号 / 一个小组）里是否有人能满足目标。 */
export function linesSupplyTarget(
  lines: readonly ProductionLine[],
  target: ProductionTarget,
  index: ProductionIndex,
): boolean {
  const result = boolFromRust(invokeOrThrow('linesSupplyTarget', [lines, target, indexPayload(index)]));
  if (result !== null) return result;
  throw new RocoBridgeError('linesSupplyTarget', 'invalid-result');
}

/**
 * 产线索引：`eggGameId → 档位 → 性格集合`。
 *
 * 「我缺的」要按 200 颗蛋 × 成员 × 性格 反复判定，原来每次都线性扫该成员全部产线
 * （20 个账号 × 1024 条），实机上就是几秒级卡顿（2026-10-31）。先把产线压成索引，
 * 之后每次判定只是几次 Map / Set 命中。
 */
export type ProductionLinesIndex = Map<number, Map<PetGrade, Set<string>>>;

export function buildLinesIndex(lines: readonly ProductionLine[]): ProductionLinesIndex {
  const byEgg: ProductionLinesIndex = new Map();
  for (const line of lines) {
    let byGrade = byEgg.get(line.eggGameId);
    if (!byGrade) {
      byGrade = new Map();
      byEgg.set(line.eggGameId, byGrade);
    }
    let natures = byGrade.get(line.grade);
    if (!natures) {
      natures = new Set();
      byGrade.set(line.grade, natures);
    }
    for (const nature of line.natures) natures.add(nature);
  }
  return byEgg;
}

/**
 * 索引版的「**这一颗蛋**的产线能否满足目标」。
 *
 * 与 `linesIndexSuppliesTarget` 共用同一套档位 / 性格判定，区别是只管调用方指定的那颗蛋
 * （蛋组 / 能否出公由调用方筛）。`lines` 为空（旧摘要没产线）时返回 false。
 */
export function linesIndexSuppliesEgg(
  lines: ProductionLinesIndex | undefined,
  eggGameId: number,
  target: ProductionTarget,
): boolean {
  const result = boolFromRust(
    invokeOrThrow('linesIndexSuppliesEgg', [linesIndexPayload(lines), eggGameId, target]),
  );
  if (result !== null) return result;
  throw new RocoBridgeError('linesIndexSuppliesEgg', 'invalid-result');
}

/**
 * 索引版的「这个成员的产线能否满足目标」，语义与 `linesSupplyTarget` 完全一致。
 * `index` 为空（旧摘要没有产线）时返回 false，调用方自己决定是否退回「有没有这只蛋」。
 */
export function linesIndexSuppliesTarget(
  lines: ProductionLinesIndex | undefined,
  target: ProductionTarget,
  productionIndex: ProductionIndex,
): boolean {
  const result = boolFromRust(
    invokeOrThrow('linesIndexSuppliesTarget', [
      linesIndexPayload(lines),
      target,
      indexPayload(productionIndex),
    ]),
  );
  if (result !== null) return result;
  throw new RocoBridgeError('linesIndexSuppliesTarget', 'invalid-result');
}
