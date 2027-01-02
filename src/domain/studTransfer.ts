import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import { type TargetGrade } from './petFilters';
import type { OwnedPet, SpeciesEntry } from './types';

/**
 * 种公阵列的跨号补缺（2026-11-02 用户口径）。
 *
 * 单账号视角下矩阵出现缺口时，回答「其他号能不能出这颗蛋」：
 * 只给配对（母 × 公），不估孵化次数、不算补格数、不做成本排序。
 * 成体不能传，所以候选一律是「在源号配出蛋 → 把蛋传过来孵」。
 *
 * 口径与需求中心一致：父母双方都要满足当前档位，至少一方带目标性格；
 * 双亲同为目标性格 60%，单方 30%（学院小窝 100% 不在本模块建模）。
 * 蛋物种必须能出公（`maleCapable`），否则孵不出种公。
 */

export interface StudTransferPair {
  account: string;
  /** 蛋物种（母本所在的蛋血脉）。 */
  eggGameId: number;
  motherGameId: number;
  motherName: string;
  motherNature: string;
  motherCaptureId?: string;
  fatherGameId: number;
  fatherName: string;
  fatherNature: string;
  fatherCaptureId?: string;
  /** 遗传目标性格的概率：双亲同性格 0.6，单方 0.3。 */
  chance: 0.6 | 0.3;
  /** 这颗蛋覆盖的蛋组（双蛋组会有两个）。 */
  groupIds: number[];
}

const comparePairs = (a: StudTransferPair, b: StudTransferPair): number =>
  b.chance - a.chance ||
  a.account.localeCompare(b.account) ||
  a.eggGameId - b.eggGameId;

/**
 * 对每个缺口格，列出每个源号能出的**所有蛋**（同一号同一种蛋去重，保留最高概率的一对）。
 * 返回 key = `${groupId}::${natureName}`，没有可补的格不出现在 Map 里。
 */
export function transferPairsForCells(
  pets: readonly OwnedPet[],
  cells: readonly { groupId: number; natureName: string }[],
  grade: TargetGrade,
  species: readonly SpeciesEntry[],
): Map<string, StudTransferPair[]> {
  const rows = invokeOrThrow('transferPairsForCells', [
    pets.map(({ account, gameId, name, nature, gender, captureId, medalBody, heightPercent, weightPercent, voiceDb }) =>
      ({ account, gameId, name, nature, gender, captureId, medalBody, heightPercent, weightPercent, voiceDb })),
    cells.map(({ groupId, natureName }) => ({ groupId, natureName })),
    grade,
    species.map(({ gameId, eggGameId, maleCapable, eggGroups }) =>
      ({ gameId, eggGameId, maleCapable, eggGroups: eggGroups ?? [] })),
  ]) as [string, StudTransferPair[]][] | null;
  if (Array.isArray(rows)) {
    for (const [, pairs] of rows) {
      // JSON omits undefined fields. The TS result always owns both keys.
      for (const pair of pairs) {
        pair.motherCaptureId ??= undefined;
        pair.fatherCaptureId ??= undefined;
      }
      pairs.sort(comparePairs);
    }
    return new Map(rows);
  }
  throw new RocoBridgeError('transferPairsForCells', 'invalid-result');
}
