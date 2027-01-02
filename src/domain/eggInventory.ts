import { canCirculateEgg, type EggRecord } from '../shared/eggMatching';
import { obtainedAtOf } from '../shared/eggObtainedAt';
import { isKnownShinyActivityEggItem } from '../shared/eggShinyCompat';
import { accountKeyOf, type AccountSnapshot, type BackupEgg } from './parseBackup';
import { eggWeightOf } from './eggWeight';

export interface CapturedStockEgg extends EggRecord {
  gameAccountKey: string;
  accountName: string;
  itemConfId?: number;
  weightGrams: number;
  obtainedAt?: string;
  listed: boolean;
  isOrdinary?:boolean; isShiny?:boolean; preciousEggType?:number; specialEggConfId?:number; appearanceType?:number; extensionType?:number; activityEggType?:string;
  incubating?: boolean; incubatorPlacedAt?: number; hatchRemainingSeconds?: number;
}

export function capturedEggKind(egg: BackupEgg): NonNullable<EggRecord['kind']> {
  if (egg.isShiny || egg.preciousEggType === 2 || egg.sourceType === '异色' || isKnownShinyActivityEggItem(egg.itemConfId)) return 'shiny';
  if (egg.isOrdinary === false || (egg.preciousEggType != null && egg.preciousEggType !== 0) ||
      (egg.specialEggConfId ?? 0) > 0 || (egg.appearanceType ?? 0) > 0 || (egg.extensionType ?? 0) > 0 ||
      ['特殊', '活动', '首领'].includes(egg.sourceType ?? '')) return 'special';
  return 'ordinary';
}

export function capturedEggSpecialCategory(egg: BackupEgg): EggRecord['specialCategory'] {
  const kind = capturedEggKind(egg);
  if (kind === 'shiny') return 'shiny';
  if (egg.sourceType === '首领') return 'boss';
  if (egg.sourceType === '稀有') return 'rare';
  if (egg.sourceType === '活动' || egg.activityEggType) return 'activity';
  if (kind === 'special') return 'special';
  return undefined;
}

/** No synthetic IDs, no inferred nature/voice/parents; ordinary defaults follow user policy. */
export function inventoryFromSnapshot(snapshot: AccountSnapshot, accountId: string): {
  gameAccountKey: string; capturedAt: number; complete: boolean; eggs: CapturedStockEgg[]; unresolvedCount: number;
} {
  const gameAccountKey = accountKeyOf(snapshot);
  let unresolvedCount = 0;
  const eggs: CapturedStockEgg[] = [];
  const seen = new Set<string>();
  for (const raw of snapshot.eggs) {
    const instance = raw.externalEggId || (Number.isSafeInteger(raw.instanceId) && raw.instanceId! > 0 ? String(raw.instanceId) : '');
    if (!instance || !Number.isSafeInteger(raw.speciesPetId) || raw.speciesPetId! <= 0 || seen.has(instance)) {
      unresolvedCount++;
      continue;
    }
    seen.add(instance);
    const voice: EggRecord['voice'] = raw.voiceDb === 100 ? '+100' : raw.voiceDb === -100 ? '-100'
      : raw.voiceDb != null && raw.voiceDb >= 96 && raw.voiceDb < 100 ? '婉转声'
      : raw.voiceDb != null && raw.voiceDb <= -96 && raw.voiceDb > -100 ? '粗嗓门' : 'unknown';
    const weight=eggWeightOf(raw.petName);
    const grams=raw.weightGrams;
    const body:EggRecord['body']=!weight||!(grams>0)?'unknown':grams===Math.round(weight.max*1000)?'满体重':grams===Math.round(weight.min*1000)?'零体重':weight.big!=null&&grams>=Math.round(weight.big*1000)?'大块头':weight.small!=null&&grams<=Math.round(weight.small*1000)?'小不点':'';
    eggs.push({ id: JSON.stringify([gameAccountKey, instance]), accountId, gameAccountKey, accountName: snapshot.accountName,
      eggGameId: raw.speciesPetId!, nature: raw.nature ?? '', body, voice,
      /**
     * 采集蛋的「来源」到 WorkflowEgg.provenance 的唯一映射。
     *
     * 原始字段：sourceType 来自采集侧 core.js 对蛋条目 detail field 10（category）的映射：
     *   category 6 → '巢穴'；3 → '普通'/'交换'；2 → '首领'；0 → '活动'；其余 → '特殊'。
     * 为什么「巢穴」= 自产：巢穴即自家巢穴产出的蛋；两份真实 pcap（117 颗）实测分布
     *   巢穴 79 / 活动 34 / 普通 4，巢穴是主体；用户 2026-12-09 拍板认定。
     * 优先级与反悔条件：已有 self-bred（认领继承）不被覆盖；若日后发现巢穴蛋含他人
     *   赠送，需回来收紧这条规则。
     * 来源：src/pcap-decoder/tools/pcap-json-app/src/core.js:735-736。
     */
    provenance: raw.sourceType === '交换' || raw.sourceType === '赠送'
      ? 'external'
      : raw.sourceType === '巢穴' ? 'self-bred' : 'unknown',
      confidence: 'system', kind: capturedEggKind(raw), specialCategory: capturedEggSpecialCategory(raw),
      status: 'available', listed: false,
      isOrdinary:raw.isOrdinary,isShiny:raw.isShiny,preciousEggType:raw.preciousEggType,specialEggConfId:raw.specialEggConfId,appearanceType:raw.appearanceType,extensionType:raw.extensionType,activityEggType:raw.activityEggType,
      heightCm: raw.heightCm, weightGrams: raw.weightGrams, obtainedAt: obtainedAtOf(raw.obtainedAt), itemConfId: raw.itemConfId,
      ...(raw.incubating === true ? { incubating: true } : {}),
      ...(typeof raw.incubatorPlacedAt === 'number' && Number.isFinite(raw.incubatorPlacedAt)
        ? { incubatorPlacedAt: raw.incubatorPlacedAt } : {}),
      ...(typeof raw.hatchRemainingSeconds === 'number' && Number.isFinite(raw.hatchRemainingSeconds)
        ? { hatchRemainingSeconds: raw.hatchRemainingSeconds } : {}),
    });
  }
  return { gameAccountKey, capturedAt: Date.parse(snapshot.exportedAt || snapshot.importedAt),
    complete: snapshot.eggInventoryComplete === true && unresolvedCount === 0, eggs, unresolvedCount };
}

export const listedMatchingEggs = (eggs: readonly CapturedStockEgg[]): CapturedStockEgg[] =>
  eggs.filter(egg => egg.listed && canCirculateEgg(egg));
