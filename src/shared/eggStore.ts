import { isDemandBody, isDemandVoice } from './collectionGroups';
import { canCirculateEgg, type EggRecord } from './eggMatching';
import { obtainedAtOf } from './eggObtainedAt';
import type { EggWorkflowState, WorkflowEgg } from './eggWorkflow';
import { backfillBirthTakenAt } from './birthLog';
import { autoLabelEggs } from './eggLabeling';

/**
 * 蛋仓 = 背包快照（2026-12-06）。
 *
 * 口径见 `docs/方案/蛋仓快照-生蛋记录-待标注-共识-v3-2026-12-06.md` §1：
 * - 采集成功就整体替换当前账号 + 当前角色的蛋；
 * - 采集不完整（快照无效）**不覆盖**，只置「数据可能过期」标记；
 * - 采集没给获得时间就空着，不猜；
 * - 不再自动挂出。
 */
export interface BagSnapshotEgg {
  id: string;
  eggGameId: number;
  nature?: string;
  body?: EggRecord['body'];
  voice?: EggRecord['voice'];
  kind?: WorkflowEgg['kind'];
  specialCategory?: WorkflowEgg['specialCategory'];
  provenance?: WorkflowEgg['provenance'];
  obtainedAt?: string;
  heightCm?: number;
  weightGrams?: number;
  itemConfId?: number;
  accountName?: string;
  /** 仍在孵化装置里（2026-12-18）：不进蛋仓。 */
  incubating?: boolean;
  incubatorPlacedAt?: number;
  hatchRemainingSeconds?: number;
}

export interface BagSnapshot {
  gameAccountKey: string;
  /** 采集时间（ms）。 */
  capturedAt: number;
  /** 背包页是否解析完整；false / 缺失都按「快照无效」处理。 */
  complete: boolean;
  /** 解析不了、被跳过的蛋条数；> 0 说明快照不完整。 */
  unresolvedCount?: number;
  eggs: readonly BagSnapshotEgg[];
}

export interface BagSnapshotResult {
  state: EggWorkflowState;
  /** 本次是否真的替换了蛋仓。 */
  replaced: boolean;
  /** 快照无效、保留上一次内容时为 true。 */
  stale: boolean;
  count: number;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function nextEggOf(
  raw: BagSnapshotEgg,
  accountId: string,
  gameAccountKey: string,
  old: WorkflowEgg | undefined,
): WorkflowEgg | undefined {
  if (typeof raw.id !== 'string' || !raw.id) return undefined;
  if (!Number.isSafeInteger(raw.eggGameId) || raw.eggGameId <= 0) return undefined;

  const manual = old?.labelSource === 'manual';
  const nature = manual ? old!.nature : (typeof raw.nature === 'string' ? raw.nature.slice(0, 32) : '') || old?.nature || '';
  const body: EggRecord['body'] = manual ? old!.body
    : isDemandBody(raw.body) && raw.body !== '' ? raw.body : old?.body ?? 'unknown';
  const voice: EggRecord['voice'] = manual ? old!.voice
    : isDemandVoice(raw.voice) && raw.voice !== '' ? raw.voice : old?.voice ?? 'unknown';
  const greenNest = old?.greenNest;
  const labelSource: NonNullable<EggRecord['labelSource']> = manual ? 'manual'
    : old?.labelSource === 'system' ? 'system' : 'unknown';

  const egg: WorkflowEgg = {
    id: raw.id,
    accountId,
    gameAccountKey,
    ...(typeof raw.accountName === 'string' && raw.accountName ? { accountName: raw.accountName.slice(0, 64) } : {}),
    eggGameId: raw.eggGameId,
    nature,
    body,
    voice,
    provenance: old?.provenance === 'self-bred'
      ? 'self-bred'
      : raw.provenance === 'unknown'
        ? old?.provenance ?? 'unknown'
        : raw.provenance ?? old?.provenance ?? 'unknown',
    confidence: manual ? 'manual' : labelSource === 'system' ? 'system' : 'unknown',
    kind: raw.kind ?? old?.kind ?? 'ordinary',
    ...(raw.specialCategory ? { specialCategory: raw.specialCategory } : old?.specialCategory ? { specialCategory: old.specialCategory } : {}),
    status: old?.status ?? 'available',
    listed: false,
    location: 'bag',
    labelSource,
    ...(greenNest === undefined ? {} : { greenNest }),
    ...(old?.parents ? { parents: old.parents } : {}),
    ...(old?.chuanwo ? { chuanwo: true } : {}),
    ...(old?.birthRecordId ? { birthRecordId: old.birthRecordId } : {}),
    // 背包蛋不显示「首次巡查到 / 最近确认」这类家园时间：只有原本就是背包蛋的旧行才保留。
    ...(old && (old.location ?? 'bag') !== 'home' && old.lastConfirmedAt !== undefined ? { lastConfirmedAt: old.lastConfirmedAt } : {}),
    ...(old && (old.location ?? 'bag') !== 'home' && old.firstSeenAt !== undefined ? { firstSeenAt: old.firstSeenAt } : {}),
    ...(old && (old.location ?? 'bag') !== 'home' && old.leftHomeAt !== undefined ? { leftHomeAt: old.leftHomeAt } : {}),
    ...(old?.capturedEggId ? { capturedEggId: old.capturedEggId } : {}),
    ...(old?.listingOptOut === true ? { listingOptOut: true } : {}),
    ...(obtainedAtOf(raw.obtainedAt) ? { obtainedAt: obtainedAtOf(raw.obtainedAt) } : {}),
    ...(finite(raw.heightCm) ? { heightCm: raw.heightCm } : {}),
    ...(finite(raw.weightGrams) ? { weightGrams: raw.weightGrams } : {}),
    ...(finite(raw.itemConfId) ? { itemConfId: raw.itemConfId } : {}),
    ...(raw.incubating === true ? { incubating: true } : {}),
    ...(finite(raw.incubatorPlacedAt) ? { incubatorPlacedAt: raw.incubatorPlacedAt } : {}),
    ...(finite(raw.hatchRemainingSeconds) ? { hatchRemainingSeconds: raw.hatchRemainingSeconds } : {}),
  };
  if (old?.listed === true && canCirculateEgg(egg)) egg.listed = true;
  return egg;
}

/** 采集成功就整体替换；快照无效就保留上一次并打「数据可能过期」。 */
export function applyBagSnapshot(
  state: EggWorkflowState,
  accountId: string,
  snapshot: BagSnapshot,
): BagSnapshotResult {
  const gameAccountKey = typeof snapshot.gameAccountKey === 'string' ? snapshot.gameAccountKey : '';
  const capturedAt = finite(snapshot.capturedAt) ? snapshot.capturedAt : 0;
  const complete = snapshot.complete === true && (snapshot.unresolvedCount ?? 0) === 0;

  if (!gameAccountKey || !complete) {
    return {
      state: { ...state, bagSnapshotStale: { at: capturedAt, reason: 'incomplete' } },
      replaced: false,
      stale: true,
      count: 0,
    };
  }

  const old = new Map(state.eggs
    .filter(egg => egg.accountId === accountId && egg.gameAccountKey === gameAccountKey)
    .map(egg => [egg.id, egg]));
  const seen = new Set<string>();
  const replaced: WorkflowEgg[] = [];
  for (const raw of snapshot.eggs) {
    if (!raw || typeof raw !== 'object' || seen.has(raw.id)) continue;
    const egg = nextEggOf(raw, accountId, gameAccountKey, old.get(raw.id));
    if (!egg) continue;
    seen.add(egg.id);
    replaced.push(egg);
  }

  const clean = { ...state };
  delete clean.bagSnapshotStale;
  return {
    state: {
      ...clean,
      eggs: [...state.eggs.filter(egg => !(egg.accountId === accountId && egg.gameAccountKey === gameAccountKey)), ...replaced],
    },
    replaced: true,
    stale: false,
    count: replaced.length,
  };
}

export interface CaptureApplyResult extends BagSnapshotResult {
  /** 用采集获取时间回填了几条生蛋记录。 */
  backfilled: number;
  /** 本次自动标注了几颗蛋。 */
  autoLabeled: number;
  /** 候选不唯一、需要用户精确标注的蛋数。 */
  pending: number;
}

/** 采集一次走完：整体替换蛋仓 → 回填取蛋时间 → 自动标注（不自动挂出）。 */
export function applyCaptureSnapshot(
  state: EggWorkflowState,
  accountId: string,
  snapshot: BagSnapshot,
): CaptureApplyResult {
  const applied = applyBagSnapshot(state, accountId, snapshot);
  if (!applied.replaced) return { ...applied, backfilled: 0, autoLabeled: 0, pending: 0 };
  const captured = snapshot.eggs.flatMap(egg => (typeof egg?.id === 'string' && egg.id &&
    Number.isSafeInteger(egg.eggGameId) && egg.eggGameId > 0)
    ? [{ id: egg.id, eggGameId: egg.eggGameId, obtainedAt: obtainedAtOf(egg.obtainedAt) }]
    : []);
  const backfill = backfillBirthTakenAt(applied.state, accountId, snapshot.gameAccountKey, captured);
  const labeled = autoLabelEggs(backfill.state, accountId, snapshot.gameAccountKey);
  return {
    ...applied,
    state: labeled.state,
    backfilled: backfill.filled,
    autoLabeled: labeled.labeled,
    pending: labeled.pending,
  };
}

/* ── 批量挂出（2026-12-06，取消自动挂出之后唯一的上架入口） ─────────────── */

/** 上架要求的体型 / 声音奖牌（集市服务端与前端 selector 共用同一份）。 */
export const LIST_BODY_MEDALS: readonly string[] = ['大块头', '小不点', '满体重', '零体重'];
export const LIST_VOICE_MEDALS: readonly string[] = ['+100', '-100', '婉转声', '粗嗓门'];

export type ListBlockedReason = 'chuanwo' | 'unlabeled' | 'medal' | 'unavailable';

/** 上架资格：非串窝 + 双奖牌 + 已标注；返回原因便于界面提示。 */
export function listBlockedReason(egg: WorkflowEgg): ListBlockedReason | null {
  // 孵化装置里的蛋不计入蛋仓库存、不能挂出（2026-12-18 RV-125）；所有调用者（含服务端 createListing）一致拒绝。
  if (egg.incubating === true) return 'unavailable';
  if (egg.chuanwo === true) return 'chuanwo';
  if (egg.labelSource !== 'manual' && egg.labelSource !== 'system') return 'unlabeled';
  if (!LIST_BODY_MEDALS.includes(egg.body) || !LIST_VOICE_MEDALS.includes(egg.voice)) return 'medal';
  if (!canCirculateEgg(egg) || (egg.location ?? 'bag') !== 'bag') return 'unavailable';
  return null;
}

export interface BatchListResult {
  state: EggWorkflowState;
  listed: string[];
  skipped: { chuanwo: number; unlabeled: number; medal: number; unavailable: number };
}

/** 角色筛选：新调用方传数组（多选）；旧的单字符串调用也兼容（2026-12-08）。 */
export type GameAccountKeys = readonly string[] | string;

const matchesGameAccountKeys = (key: string | undefined, keys: GameAccountKeys): boolean => {
  if (typeof keys === 'string') return keys === '' || key === keys; // 旧接口空串 = 不限角色
  return keys.includes(key ?? '');
};

/** 批量挂出：把选中角色下满足「非串窝 + 双奖牌 + 已标注」的蛋一次挂出（跨角色合并，2026-12-08）。 */
export function batchListEggs(
  state: EggWorkflowState,
  accountId: string,
  gameAccountKeys: GameAccountKeys,
): BatchListResult {
  const listed: string[] = [];
  const skipped = { chuanwo: 0, unlabeled: 0, medal: 0, unavailable: 0 };
  let changed = false;
  const eggs = state.eggs.map(egg => {
    if (egg.accountId !== accountId || !matchesGameAccountKeys(egg.gameAccountKey, gameAccountKeys)) return egg;
    const reason = listBlockedReason(egg);
    if (reason) {
      skipped[reason] += 1;
      return egg;
    }
    if (egg.listed === true) return egg;
    changed = true;
    listed.push(egg.id);
    const next = { ...egg, listed: true };
    delete next.listingOptOut;
    return next;
  });
  return { state: changed ? { ...state, eggs } : state, listed, skipped };
}
