import type { TargetGrade, TargetMode } from './petFilters';
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import { buildCoverageIndex, matchedPetsOfCell, type CoverageCell, type CoverageState } from './studCoverage';
import type { OwnedPet, SpeciesEntry } from './types';

export interface PetRef {
  /** 形态 gameId：只用于取头像 */
  gameId: number;
  name: string;
  account: string;
  /** 如「盒子01 第3位」；缺字段时为「位置未知」 */
  box: string;
  gender: '公' | '母' | '未知';
  voiceDb: number | null;
  medalBody: string;
  nature: string;
  /** 个体是否异色（头像按它走异色立绘） */
  isShiny?: boolean;
  isColorful?: boolean;
}

export interface CoverageCellDetail {
  groupId: number;
  natureId: number;
  natureName: string;
  /** 这条目标要求的档位（大婉 / 小婉 / 大粗 / 小粗；追满分时显示为「满分XX」） */
  grade: TargetGrade;
  state: CoverageState;
  /** 已有种公时：**所有**命中该格的种公（2026-10-05 用户拍板：不只展示一只） */
  studs: PetRef[];
  /** 有满分个体时：随便哪只母本（仅「有满分缺种公」会在界面上用到） */
  mother?: PetRef;
  /** 要放进学院小窝的那只（必须自带目标性格） */
  academyParent?: PetRef;
  /** 与学院小窝那只配对的另一只（同档位异性） */
  partner?: PetRef;
}

export interface CoverageDetailInput {
  cells: CoverageCell[];
  species: SpeciesEntry[];
  owned: OwnedPet[];
  mode: TargetMode;
}

/** 盒子位置文案（纯展示辅助，不参与任何判定；UI 直接拿 OwnedPet 调它）。 */
export const boxLabel = (pet: OwnedPet): string => {
  if (!pet.boxGroup) return '位置未知';
  return pet.slotOrder != null ? `${pet.boxGroup} 第${pet.slotOrder}位` : pet.boxGroup;
};

/**
 * 把覆盖度的每个目标展开成「具体是哪几只精灵」。
 *
 * 每条明细都对应一个槽位（蛋组 × 性格 × 满分档位），所以「同档位」是前提：
 * - `covered`：已经有合格种公（该档位 + 公 + 该性格）→ 报出它是谁、在哪个账号哪个盒子。
 * - `breedable`：学院小窝放「该档位 + 该性格」的那只（放进去它就是配对方，性格 100% 传给蛋），
 *   旁边放一只同档位的异性——**同一账号**（不同账号的精灵不能一起孵蛋，2026-10-07 修）。
 * - `missingStud`：报出手里那只满分个体，缺口由状态词表达。
 *
 * 注意这里**不再产出解释性文案**：界面上只显示状态词 + 这几只精灵，
 * 「该组有满分大婉的个体，但还缺一只…」这类提示对玩家是噪音。
 */
export function describeCoverageCells(input: CoverageDetailInput): CoverageCellDetail[] {
  const { cells, species, owned, mode } = input;

  // Rust 的 CoverageCell.matched 是必填 Vec；旧数据缺 matched 时按同一口径补齐。
  const bridgedCells = cells.some((cell) => cell.matched === undefined)
    ? cells.map((cell) =>
        cell.matched !== undefined
          ? cell
          : { ...cell, matched: matchedPetsOfCell(owned, buildCoverageIndex(species), cell, mode) },
      )
    : cells;
  const rust = invokeOrThrow('DescribeCoverageCells', [{ cells: bridgedCells, species, owned, mode }]);
  // Rust 的 PetRef 对 isShiny/isColorful 总是序列化布尔值；上游 TS 仅在真值时才带键。
  const normalizeRef = (value: unknown): PetRef => {
    const ref = { ...(value as PetRef) };
    if (ref.isShiny === false) delete ref.isShiny;
    if (ref.isColorful === false) delete ref.isColorful;
    return ref;
  };
  const isRef = (value: unknown): boolean =>
    typeof value === 'object' && value !== null &&
    typeof (value as PetRef).gameId === 'number' &&
    typeof (value as PetRef).name === 'string' &&
    typeof (value as PetRef).account === 'string' &&
    typeof (value as PetRef).box === 'string' &&
    typeof (value as PetRef).voiceDb === 'number' &&
    typeof (value as PetRef).medalBody === 'string' &&
    typeof (value as PetRef).nature === 'string';
  if (
    Array.isArray(rust) &&
    rust.every((item) => {
      if (typeof item !== 'object' || item === null) return false;
      const detail = item as CoverageCellDetail;
      return (
        typeof detail.groupId === 'number' &&
        typeof detail.natureId === 'number' &&
        typeof detail.natureName === 'string' &&
        typeof detail.grade === 'string' &&
        typeof detail.state === 'string' &&
        Array.isArray(detail.studs) &&
        detail.studs.every(isRef) &&
        (detail.mother === undefined || isRef(detail.mother)) &&
        (detail.academyParent === undefined || isRef(detail.academyParent)) &&
        (detail.partner === undefined || isRef(detail.partner))
      );
    })
  ) {
    return (rust as CoverageCellDetail[]).map((detail) => {
      const normalized: CoverageCellDetail = {
        ...detail,
        studs: detail.studs.map(normalizeRef),
      };
      if (normalized.mother !== undefined) normalized.mother = normalizeRef(normalized.mother);
      if (normalized.academyParent !== undefined) normalized.academyParent = normalizeRef(normalized.academyParent);
      if (normalized.partner !== undefined) normalized.partner = normalizeRef(normalized.partner);
      return normalized;
    });
  }
  throw new RocoBridgeError('DescribeCoverageCells', 'invalid-result');
}
