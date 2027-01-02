/**
 * 导入差异分析（薄包装）：领域规则全在 Rust（op：computeAddedPets / analyzeImport）。
 *
 * 桥不可用、桥判不支持、返回形状不符都会抛 RocoBridgeError，不再回退 TS 实现。
 * accessor 入参不再保证引用身份，调用方传普通对象（getter 会随 JSON 序列化被求值成普通值）。
 */
import { RocoBridgeError, invokeOrThrow } from '../shared/rustBridge';
import type { MotherClass, PetGrade, TargetMode } from './petFilters';
import type { AccountSnapshot } from './parseBackup';
import type { OwnedPet, SpeciesEntry } from './types';

/** 单个账号这次新抓到的精灵 */
export interface AccountAddition {
  accountName: string;
  /** 账号身份（游戏 UID 优先，见 parseBackup.accountKeyOf）——重名但不同 UID 靠它区分 */
  accountKey: string;
  isFirstImport: boolean;
  added: OwnedPet[];
}

/** 一条"够格进看板分类"的新增记录，直接带着位置，界面不用再算 */
export interface QualifiedPetRow {
  label: string; // 精灵名（有形态时带形态）
  box: string; // 盒子位置，如「盒子01 第3位」
  nature: string;
  voiceDb: number;
  gender: '公' | '母';
  /** 仅种公：它能当种公的蛋组（双蛋组可能跨组） */
  groupLabels?: string[];
}

export interface AccountImportResult {
  /** 展示用名：同名不同 UID 时补 (gameId) 后缀，避免界面上被当成同一个账号 */
  accountName: string;
  /** 账号身份（游戏 UID 优先）：列表 key 与去重都用它，不要用展示名 */
  accountKey: string;
  isFirstImport: boolean;
  /** 新增种公，按 4 档分组（与母本一致，2026-10-04 用户拍板） */
  studs: Array<{ studClass: PetGrade; pets: QualifiedPetRow[] }>;
  mothers: Array<{ motherClass: MotherClass; pets: QualifiedPetRow[] }>;
}

export interface ImportAnalysisInput {
  previous: AccountSnapshot[];
  imported: AccountSnapshot[];
  species: SpeciesEntry[];
  eggGroupNames: Record<number, string>;
  /** 目标模式：决定「够格」的档位口径（追满分 ±100 / 追双牌 ≥96） */
  mode: TargetMode;
}

/** 内容指纹：老数据没有唯一编号时用来兜底配对 */
const fingerprint = (pet: OwnedPet): string =>
  [
    pet.gameId,
    pet.gender,
    pet.nature,
    pet.voiceDb,
    pet.medalBody,
    pet.isShiny ? 1 : 0,
    pet.weightPercent ?? '',
  ].join('|');

/** 一只精灵的身份：优先抓包唯一编号，缺失时退回内容指纹 */
export const petIdentity = (pet: OwnedPet): string =>
  pet.captureId ? `id:${pet.captureId}` : `fp:${fingerprint(pet)}`;

// 仅在两边所有精灵都有捕获编号时压缩载荷。旧记录可能需要整组按内容指纹比对。
function captureSnapshots(snapshots: AccountSnapshot[]) {
  if (!Array.isArray(snapshots)) return null;
  const rows: [string, number, string[]][] = [];
  for (const snapshot of snapshots) {
    if (!Array.isArray(snapshot?.pets) || typeof snapshot.accountName !== 'string'
      || typeof snapshot.gameId !== 'number') return null;
    const ids: string[] = [];
    for (const pet of snapshot.pets) {
      const id = pet?.captureId;
      if (typeof id !== 'string' || !id) return null;
      ids.push(id);
    }
    rows.push([snapshot.accountName, snapshot.gameId, ids]);
  }
  return rows;
}

/**
 * 按账号对比「导入前 / 导入后」，算出这次新抓到的精灵（判定规则在 Rust）。
 * 桥结果每项是 [accountKey, isFirstImport, 新增下标[]]，这里只映射回调用方的展示结构。
 */
export function computeAddedPets(
  previous: AccountSnapshot[],
  imported: AccountSnapshot[],
): AccountAddition[] {
  const before = captureSnapshots(previous);
  const after = before && captureSnapshots(imported);
  const payload = before && after ? [before, after, 'captureIds'] : [previous, imported];
  const result = invokeOrThrow('computeAddedPets', payload);
  if (!Array.isArray(result)) {
    throw new RocoBridgeError('computeAddedPets', 'invalid-result');
  }
  return (result as Array<[string, boolean, number[]]>).map(
    ([accountKey, isFirstImport, indices], index) => {
      const snapshot = imported[index];
      return {
        accountName: snapshot.accountName,
        accountKey,
        isFirstImport,
        added: indices.map((petIndex) => snapshot.pets[petIndex]),
      };
    },
  );
}

/**
 * 分析导入差异：把新增精灵过滤成够格进看板的种公（当前模式档位达标，不按性格过滤）
 * 与母本（档位 4 档），并带上盒子位置；规则全在 Rust，畸形输入下桥自身抛的错原样传播。
 */
export function analyzeImport(input: ImportAnalysisInput): AccountImportResult[] {
  const result = invokeOrThrow('analyzeImport', [input]);
  if (!Array.isArray(result)) {
    throw new RocoBridgeError('analyzeImport', 'invalid-result');
  }
  return result as AccountImportResult[];
}
