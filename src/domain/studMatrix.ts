import type { TargetGrade, TargetMode } from './petFilters';
import { speciesDisplayName } from './speciesName';
import type { NatureColumnGroup } from './coverageTargets';
import type { CoverageSlot } from './studCoverage';
import { describeStudTargets } from './studTargets';
import type { OwnedPet, SpeciesEntry } from './types';

/** 阵列里的一只种公（已经按展示优先级排好序） */
export interface StudMatrixPet {
  /** 本机 override 用的稳定键（账号 + 抓包 id；没有 captureId 时退回序号） */
  key: string;
  petIndex: number;
  gameId: number;
  name: string;
  account: string;
  nature: string;
  grade: TargetGrade;
  weightPercent?: number;
  voiceDb: number | null;
  medalBody: string;
  isShiny: boolean;
  isColorful: boolean;
}

export interface StudMatrixCell {
  groupId: number;
  /** 目标槽位里的性格 id；旧数据可能没有，此时代表记忆退回用名字。 */
  natureId?: number;
  natureName: string;
  /** 该蛋组是否把这一列性格列为目标（false = 淡灰「—」，不参与统计） */
  targeted: boolean;
  candidates: StudMatrixPet[];
}

export interface StudMatrixRow {
  groupId: number;
  groupLabel: string;
  cells: StudMatrixCell[];
}

export interface StudMatrix {
  grade: TargetGrade;
  /** 列：当前档位下所有目标性格的并集（出现次数多的在前） */
  natures: string[];
  rows: StudMatrixRow[];
}

export interface BuildStudMatrixInput {
  slots: CoverageSlot[];
  owned: OwnedPet[];
  species: SpeciesEntry[];
  speciesByGameId: Map<number, SpeciesEntry>;
  eggGroupNames: Record<number, string>;
  mode: TargetMode;
  /** 当前 tab 的档位 */
  grade: TargetGrade;
  /**
   * 「六大类 / 表情」等聚合列：列显示分组名，格内命中该组里任一性格的种公都算。
   * 不传时一性格一列。
   */
  natureGroups?: readonly NatureColumnGroup[];
}

/**
 * 代表选择的键：档位、蛋组、性格三者定位一格。
 * 有 `natureId` 时优先用它（与 `slotKeyOf` 一致），图鉴/目标改名后本机记忆仍然有效；
 * 旧数据没有 id 时才退回名字（2026-10-29 代码审查 B2-L04）。
 */
export function studMatrixPickKey(
  grade: TargetGrade,
  groupId: number,
  nature: Pick<StudMatrixCell, 'natureId' | 'natureName'>,
): string {
  const id = nature.natureId;
  const key = typeof id === 'number' && id > 0 ? String(id) : nature.natureName;
  return `${grade}::${groupId}::${key}`;
}

/** 一只种公的稳定键：优先抓包 id，避免重新导入后序号变化 */
export function studMatrixPetKey(pet: OwnedPet, petIndex: number): string {
  return pet.captureId
    ? `${pet.account}|${pet.captureId}`
    : `${pet.account}|${pet.gameId}|${petIndex}`;
}

/** 全局出现的目标性格（出现次数多的在前，同次数保持首次出现顺序） */
function unionNatures(slots: CoverageSlot[]): string[] {
  const count = new Map<string, number>();
  const order: string[] = [];
  for (const slot of slots) {
    if (!count.has(slot.natureName)) order.push(slot.natureName);
    count.set(slot.natureName, (count.get(slot.natureName) ?? 0) + 1);
  }
  return order.sort(
    (a, b) => (count.get(b) ?? 0) - (count.get(a) ?? 0) || order.indexOf(a) - order.indexOf(b),
  );
}

/** 候选排序：体重更满 → 声音更极端 → 账号 → 名字（同档位下都能互换） */
function compareCandidates(a: StudMatrixPet, b: StudMatrixPet): number {
  const weight = (b.weightPercent ?? -1) - (a.weightPercent ?? -1);
  if (weight !== 0) return weight;
  const absVoice = (value: number | null): number => (value == null ? -1 : Math.abs(value));
  const voice = absVoice(b.voiceDb) - absVoice(a.voiceDb);
  if (voice !== 0) return voice;
  return a.account.localeCompare(b.account, 'zh-CN') || a.name.localeCompare(b.name, 'zh-CN');
}

/**
 * 种公阵列（2026-10-28）：蛋组（行）× 目标性格（列）× 档位（tab）。
 *
 * 列不是固定八大性格，而是「当前档位下，所有选中蛋组的目标性格并集」：
 * 某组没把这个性格列为目标时，格子 `targeted = false`（界面显示淡灰「—」），
 * 避免用户把「不是目标」误看成「缺种公」。
 */
export function buildStudMatrix(input: BuildStudMatrixInput): StudMatrix {
  const { slots, owned, species, speciesByGameId, eggGroupNames, mode, grade, natureGroups } = input;
  const gradeSlots = slots.filter((slot) => slot.grade === grade);
  const rawNatures = unionNatures(gradeSlots);
  // 聚合列只保留「当前档位下确有目标槽位落入该组」的分组，顺序跟分组定义一致。
  const groups = natureGroups?.length
    ? natureGroups.filter((group) => group.natures.some((name) => rawNatures.includes(name)))
    : null;
  const natures = groups ? groups.map((group) => group.label) : rawNatures;
  const columnOfNature = new Map<string, string>();
  for (const group of groups ?? []) {
    for (const name of group.natures) {
      if (!columnOfNature.has(name)) columnOfNature.set(name, group.label);
    }
  }
  const columnOf = (natureName: string): string | null =>
    groups ? (columnOfNature.get(natureName) ?? null) : natureName;

  const rowOrder: number[] = [];
  const targeted = new Set<string>();
  const natureIds = new Map<string, number>();
  for (const slot of gradeSlots) {
    if (!rowOrder.includes(slot.groupId)) rowOrder.push(slot.groupId);
    const column = columnOf(slot.natureName);
    if (!column) continue;
    targeted.add(`${slot.groupId}::${column}`);
    if (slot.natureId > 0 && !natureIds.has(slot.natureName)) {
      natureIds.set(slot.natureName, slot.natureId);
    }
  }

  const hits = describeStudTargets({ owned, species, slots: gradeSlots, eggGroupNames, mode });
  const byCell = new Map<string, StudMatrixPet[]>();
  for (const hit of hits) {
    if (hit.grade !== grade) continue;
    const pet = owned[hit.petIndex];
    if (!pet) continue;
    for (const target of hit.targets) {
      if (target.grade !== grade) continue;
      const column = columnOf(target.natureName);
      if (!column) continue;
      const key = `${target.groupId}::${column}`;
      const list = byCell.get(key) ?? [];
      // 同一只种公只能属于一个性格，但同格内仍去重，防止自定义性格重复槽位重复计数。
      if (list.some((item) => item.petIndex === hit.petIndex)) continue;
      list.push({
        key: studMatrixPetKey(pet, hit.petIndex),
        petIndex: hit.petIndex,
        gameId: pet.gameId,
        name: speciesDisplayName(speciesByGameId.get(pet.gameId), pet.name),
        account: pet.account,
        nature: pet.nature,
        grade,
        weightPercent: pet.weightPercent,
        voiceDb: pet.voiceDb,
        medalBody: pet.medalBody,
        isShiny: Boolean(pet.isShiny),
        isColorful: Boolean(pet.isColorful),
      });
      byCell.set(key, list);
    }
  }
  for (const list of byCell.values()) list.sort(compareCandidates);

  const rows: StudMatrixRow[] = rowOrder.map((groupId) => ({
    groupId,
    groupLabel: eggGroupNames[groupId] ?? `蛋组${groupId}`,
    cells: natures.map((natureName) => {
      const key = `${groupId}::${natureName}`;
      return {
        groupId,
        natureId: groups ? undefined : natureIds.get(natureName),
        natureName,
        targeted: targeted.has(key),
        candidates: byCell.get(key) ?? [],
      };
    }),
  }));

  return { grade, natures, rows };
}

/**
 * 阵列一格实际展示的那只：本机记住的代表还在候选里就用它，否则自动取排序第一只。
 * 找不到候选返回 null。
 */
export function representativeOf(
  cell: StudMatrixCell,
  picks: Record<string, string> | undefined,
  grade: TargetGrade,
): StudMatrixPet | null {
  const pickedKey = picks?.[studMatrixPickKey(grade, cell.groupId, cell)];
  const picked = pickedKey ? cell.candidates.find((pet) => pet.key === pickedKey) : undefined;
  return picked ?? cell.candidates[0] ?? null;
}
