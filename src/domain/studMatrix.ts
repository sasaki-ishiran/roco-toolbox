import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import type { TargetGrade, TargetMode } from './petFilters';
import type { NatureColumnGroup } from './coverageTargets';
import type { CoverageSlot } from './studCoverage';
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
  /** 声音分贝；旧夹具/未接数据的个体可能为 null（档位比较按 -1 兜底） */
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
  const result = invokeOrThrow('studMatrixPickKey', [grade, groupId, nature]);
  if (typeof result === 'string') return result;
  throw new RocoBridgeError('studMatrixPickKey', 'invalid-result');
}

/** 一只种公的稳定键：优先抓包 id，避免重新导入后序号变化 */
export function studMatrixPetKey(pet: OwnedPet, petIndex: number): string {
  const { account, gameId, captureId, voiceDb } = pet;
  const result = invokeOrThrow('studMatrixPetKey', [
    { account, gameId, captureId, voiceDb: voiceDb ?? 0 }, petIndex,
  ]);
  if (typeof result === 'string') return result;
  throw new RocoBridgeError('studMatrixPetKey', 'invalid-result');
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
  // Display names can come from a different lookup than the egg-group catalog.
  const ids = new Set(owned.map((pet) => pet.gameId));
  const names: Record<number, Pick<SpeciesEntry, 'name' | 'form' | 'officialName'>> = {};
  for (const id of ids) {
    const entry = speciesByGameId.get(id);
    if (entry) names[id] = { name: entry.name, form: entry.form, officialName: entry.officialName };
  }
  const matrix = invokeOrThrow('buildStudMatrix', [{
    slots: slots.map(({ groupId, natureId, natureName, grade }) => ({ groupId, natureId, natureName, grade })),
    owned: owned.map(({
      gameId, name, account, nature, gender, captureId, medalBody, heightPercent,
      weightPercent, voiceDb, isShiny, isColorful,
    }) => ({
      gameId, name, account, nature, gender, captureId, medalBody, heightPercent,
      weightPercent, voiceDb: voiceDb ?? 0, isShiny: Boolean(isShiny), isColorful: Boolean(isColorful),
    })),
    species: species.filter(({ gameId }) => ids.has(gameId))
      .map(({ gameId, eggGroups }) => ({ gameId, eggGroups: eggGroups ?? [] })),
    speciesByGameId: names,
    eggGroupNames, mode, grade,
    natureGroups: natureGroups?.map(({ label, natures }) => ({ label, natures })),
  }]) as StudMatrix | null;
  if (matrix && Array.isArray(matrix.rows) && Array.isArray(matrix.natures)) {
    for (const row of matrix.rows) {
      const byColumn = new Map<string, StudMatrixPet[]>();
      for (const cell of row.cells) {
        cell.natureId ??= undefined;
        if (!cell.candidates.length) continue;
        const existing = byColumn.get(cell.natureName);
        if (existing) {
          cell.candidates = existing;
          continue;
        }
        for (const candidate of cell.candidates) {
          candidate.weightPercent = owned[candidate.petIndex].weightPercent;
        }
        cell.candidates.sort(compareCandidates);
        byColumn.set(cell.natureName, cell.candidates);
      }
    }
    return matrix;
  }
  throw new RocoBridgeError('buildStudMatrix', 'invalid-result');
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
  const index = invokeOrThrow('representativeOf', [cell, picks, grade]);
  if (typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < cell.candidates.length) {
    return cell.candidates[index];
  }
  if (index === null) return null;
  throw new RocoBridgeError('representativeOf', 'invalid-result');
}
