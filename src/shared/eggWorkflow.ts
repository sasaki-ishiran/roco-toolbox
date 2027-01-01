import { invokeOrThrow, RocoBridgeError } from './rustBridge.js';
import type { LegacyEggHistory } from './eggMigration';
import type { BirthRecord } from './birthLog';
import type { PatrolTaskStatus } from './eggPatrol';
import { canCirculateEgg, type EggDemand, type EggParentInfo, type EggParentsInfo, type EggRecord } from './eggMatching';
import { type EggChance, type EggGift } from './eggGift';

export interface WorkflowEgg extends EggRecord {
  gameAccountKey: string;
  accountName?: string;
  listed: boolean;
  /** 游戏蛋数据里的获得时间（ISO 8601）。家园蛋与更新前的旧记录没有这个字段。 */
  obtainedAt?: string;
  /**
   * 首次巡查到这颗家园蛋的时间（ms，2026-12-06）。
   *
   * 只有巡查能写，写完不再改；背包蛋没有这个字段。旧家园蛋行第一次被巡查确认时
   * 用当时的 `lastConfirmedAt` 回填一次，之后同样不再改（见 `recordPatrolProducedEgg`）。
   */
  firstSeenAt?: number;
  /**
   * 确认这颗家园蛋已经离开家园的时间（ms，2026-12-06）。
   *
   * 一次「家园场景完整」的巡查里，这个 `actorId` 不在本轮 `scene.eggs` 里时写入。
   * 已经标了离开的行不会被后续巡查刷新；同一 `actorId` 再出现时另起一行（新蛋），
   * 旧行带着这个时间留作「已收走」的历史。
   */
  leftHomeAt?: number;
  /** 家园蛋收进背包后对应的抓包实例 ID；用于后续同步继续合并，避免刷新后丢自产。 */
  capturedEggId?: string;
  /** 用户手动下架过这颗蛋；自动挂出必须尊重它。旧数据没有该字段 = 未下架。 */
  listingOptOut?: boolean;
  /**
   * 这颗蛋是「本轮之后第一次被采集确认出现」的，允许自动挂出（2026-11-26 R4-01）。
   *
   * `listingOptOut` 是本轮新加的字段，升级前手动下架过的蛋在旧数据里只有 `listed=false`、
   * 没有 `listingOptOut`——单看这两个字段无法区分「新采集的蛋」与「升级前手动下架的蛋」，
   * 直接自动挂出会把用户私藏的蛋挂到组内广场。所以：**没有这个标记的历史行一律视为曾撤下**，
   * 只有 stock-sync 里第一次出现的新行才由服务端写入 `true`。
   *
   * 不回填 `listingOptOut`（那是「用户下架过」的事实，不能凭空写）。
   */
  autoListEligible?: boolean;
  /** Last complete capture no longer contains this reserved instance. */
  missingFromCapture?: boolean;
  /** 待认领（2026-11-25 用户口径）：家蛋已从家园完整快照里消失，但还没有对应的背包蛋可认。 */
  claimPending?: boolean;
  /** 首次进背包的抓包时间（ms）：认领页右列只列这批新蛋。 */
  claimArrivedAt?: number;
  /** 认领合并前的家蛋侧标签，拆开时原样还原（背包值只覆盖这几项）。 */
  claimBackup?: { nature: string; body: EggRecord['body']; voice: EggRecord['voice'] };
  /**
   * 串窝标记（2026-12-06）：多亲本且性格 / 体型 / 声音任一项结论冲突。
   * 带标记的蛋不能挂集市；手动标注后标记保留（只有多亲本冲突会被标，单亲本不标）。
   */
  chuanwo?: boolean;
  /** 命中的生蛋记录 id；自动标注 / 手动标注时写入，用来回写「已标注归属」。 */
  birthRecordId?: string;
  /** 孵化装置中（抓包 detail field 4 > 0）：不计入蛋仓（2026-12-18 用户拍板）。 */
  incubating?: boolean;
  /** 放入孵化装置的时间（unix 秒，detail field 5）。 */
  incubatorPlacedAt?: number;
  /** 剩余孵化秒数（detail field 4）。 */
  hatchRemainingSeconds?: number;
}
export interface EggLine {
  eggGameId: number; nature: string; body: EggRecord['body']; voice: EggRecord['voice'];
  gameAccountKey: string; motherId: string; fatherId: string;
  greenParentId?: string; natureChance?: number;
  parents?:{id:string;gameId:number;name:string;nature:string;body:string;voice:string}[];
}
export interface PublishedEggLine extends EggLine { id:string; accountId:string }
export interface WorkflowTrade {
  id: string; groupId: string; demandId: string; supplierAccountId: string; demanderAccountId: string;
  give: EggRecord; receive: EggRecord | null; line?: EggLine; type: 'spot' | 'custom';
  status: 'proposed' | 'accepted' | 'done' | 'cancelled'; placed: boolean;
  createdAt: number; reminderAt?: number; reminderBy?: string; legacy?: boolean;
  initiatorAccountId?: string; returnDemandId?: string;
  returnLine?:EggLine; returnPlaced?:boolean;
  lineOfferId?:string; returnLineOfferId?:string;
  completedAt?:number; giveEggId?:string; returnEggId?:string;
  /**
   * 双向确认（方案 §2.1）：两个时间戳各记一侧。
   * - `giveConfirmedAt`：需求方点了「已收到」（S 给的蛋到手）；
   * - `returnConfirmedAt`：换出方点了「已收到」（D 给的蛋到手）。
   * 两个都齐才 `finalize`；只有一个时单子停在「交接中」（可催、可取消）。
   */
  giveConfirmedAt?: number;
  returnConfirmedAt?: number;
  /** 本单已经发过免费领蛋次数（幂等标记：重放 / 重开都不再发）。 */
  chanceGranted?: true;
  chanceGrantedAt?: number;
  /** 本单结单了但没发次数：同一对成员 24h 内的第 2 单，或同一对蛋已经发过。 */
  chanceSuppressed?: 'pair-24h' | 'egg-pair';
}
export interface EggWorkflowState {
  demands: EggDemand[]; eggs: WorkflowEgg[]; trades: WorkflowTrade[];
  watermarks: Record<string, number>; orders: Record<string, string[]>;
  lines?:PublishedEggLine[];
  legacyHistory?:LegacyEggHistory[];
  patrol?:PatrolTaskStatus[];
  reminders?:{tradeId:string;reminderAt:number;status:'pending'|'sent'|'failed'|'unbound'}[];
  /** 广场送蛋（一期只有数据与动作，界面在二期）。 */
  gifts?: EggGift[];
  /** 免费领蛋次数余额（按成员）；GET 只下发自己的那一份。 */
  chances?: Record<string, EggChance>;
  /**
   * 生蛋记录（2026-12-06）：家园巡查看到过的蛋，独立于蛋仓、只增不减。
   * 蛋仓只放背包快照；这一份是「家园历史上生过什么」。
   */
  birthLog?: BirthRecord[];
  /**
   * 上一次采集不完整（快照无效）的时间：蛋仓保留上一次内容，页面提示「数据可能过期」。
   * 下一次完整采集成功后清掉。
   */
  bagSnapshotStale?: { at: number; reason: 'incomplete' };
}
export const emptyEggWorkflow = (): EggWorkflowState => ({ demands: [], eggs: [], trades: [], watermarks: {}, orders: {}, gifts: [], chances: {} });

const hasMeasure = (value: number | undefined): boolean => typeof value === 'number' && Number.isFinite(value);
/** 声音非空：`''`（未标）与 `'unknown'`（没解析出来）都算缺。 */
const hasVoice = (egg: WorkflowEgg): boolean => !!egg.voice && egg.voice !== 'unknown';
/** 性格非空：空串与纯空白都算缺。 */
const hasNature = (egg: WorkflowEgg): boolean => !!egg.nature && !!egg.nature.trim();

/**
 * 父母里住在学院小窝（绿窝）的那只。
 *
 * 绿窝是「父母中只要有一只在学院小窝」就成立的事实（2026-11-25 用户截图：母本学院小窝 +
 * 父本普通小窝，列表徽标没出来）。以前抓包入口把它绑在「恰好一只且它有性格」上，
 * 入库漏写时也没有回填，所以这里给展示与合并回填共用一份判定。
 */
export function academyParentsOf(parents: EggParentsInfo | undefined): EggParentInfo[] {
  return [parents?.mother, ...(parents?.fathers ?? [])]
    .filter((parent): parent is EggParentInfo => !!parent && parent.academy === true);
}
export const hasAcademyParent = (parents: EggParentsInfo | undefined): boolean =>
  academyParentsOf(parents).length > 0;

/**
 * 自动挂出：蛋在背包 **且** 信息完整（获得时间 / 蛋重 / 蛋高 / 声音 / 性格 五项都有）。
 *
 * 口径（用户 2026-11-24 定，别扩条件）：
 * - 家园蛋一律不挂：蛋重要收进背包才知道，满重蛋挂出去会亏；
 * - 只置 true，**永不置 false**——取消挂出只由用户手动下架或 reserved/transferred 状态机负责；
 * - 尊重 `listingOptOut`（用户手动下架过，例如满重蛋、绿窝蛋要收藏）；
 * - **只挂「本轮以后第一次采集确认出现」的蛋**（`autoListEligible`）。升级前就存在的行没有这个
 *   标记：旧数据的 `listed=false` 分不清「还没挂过」还是「用户手动撤下过」，一律当撤下过，
 *   不做批量回填（R4-01）。用户手动挂出不受这条限制（`list` 动作直接写 `listed`）；
 * - 父母本**不是**门槛（后续支持用户自填）；
 * - 已换出 / 不可交换按现有 `canCirculateEgg`（status available 且非异色/特殊）排除。
 */
export function autoListStock(state: EggWorkflowState, accountId: string, gameAccountKey: string): EggWorkflowState {
  let changed = false;
  const eggs = state.eggs.map(egg => {
    if (egg.accountId !== accountId || egg.gameAccountKey !== gameAccountKey) return egg;
    if (egg.listed || egg.listingOptOut || egg.missingFromCapture) return egg;
    // 历史行（没有 autoListEligible）永远不自动挂出，见上面 R4-01 说明。
    if (egg.autoListEligible !== true) return egg;
    if ((egg.location ?? 'bag') !== 'bag') return egg;
    if (!egg.obtainedAt || !hasMeasure(egg.weightGrams) || !hasMeasure(egg.heightCm) ||
        !hasVoice(egg) || !hasNature(egg)) return egg;
    if (!canCirculateEgg(egg)) return egg;
    changed = true;
    return { ...egg, listed: true };
  });
  return changed ? { ...state, eggs } : state;
}
export const tradeLines=(trade:WorkflowTrade)=>[
  ...(trade.line?[{accountId:trade.supplierAccountId,line:trade.line,side:'give' as const}]:[]),
  ...(trade.returnLine?[{accountId:trade.demanderAccountId,line:trade.returnLine,side:'return' as const}]:[]),
];

/** All identity arguments come from authenticated API; rejects raw field/role spoofing. */
export function applyEggAction(previous: EggWorkflowState, groupId: string, actor: string, input: unknown, now: number): EggWorkflowState {
  const outcome = invokeOrThrow('applyEggAction', [previous, groupId, actor, input, now]) as
    | { ok: true; value: EggWorkflowState; unchanged?: true }
    | { ok: false; error: string }
    | { unsupported: true };
  if (outcome && typeof outcome === 'object' && 'ok' in outcome && typeof outcome.ok === 'boolean') {
    if (!outcome.ok) {
      if (typeof outcome.error !== 'string') throw new RocoBridgeError('applyEggAction', 'invalid-result');
      throw new Error(outcome.error);
    }
    if (!outcome.unchanged && (!outcome.value || typeof outcome.value !== 'object')) throw new RocoBridgeError('applyEggAction', 'invalid-result');
    return outcome.unchanged ? previous : outcome.value;
  }
  throw new RocoBridgeError('applyEggAction', 'invalid-result');
}

export interface StockSyncActionTrace {
  replacedKeys?: string[];
  touchedKeys?: string[];
}

export function normalizeKnownEggCompat(egg: WorkflowEgg): WorkflowEgg {
  const result = invokeOrThrow('normalizeKnownEggCompat', [egg]) as {patch: Partial<WorkflowEgg> | null};
  if (!result || typeof result !== 'object' || !('patch' in result)) throw new RocoBridgeError('normalizeKnownEggCompat','invalid-result');
  return result.patch ? {...egg, ...result.patch} : egg;
}

interface StockEdits {
  backfill: boolean;
  touchedKeys: string[];
  replacedKeys: string[];
  filled: [number, string][];
  kept: number[];
  missing: number[];
  appended: WorkflowEgg[];
  listed: number[];
  watermarks: Record<string,number>;
}

function replayStock(op: string, raw: unknown, state: EggWorkflowState, trace?: StockSyncActionTrace): EggWorkflowState | null {
  const result = raw as {error?: string; edits: StockEdits | null};
  if (typeof result?.error === 'string') throw new Error(result.error);
  if (!result || typeof result !== 'object' || !('edits' in result)) throw new RocoBridgeError(op,'invalid-result');
  const edits = result.edits;
  if (edits === null) {
    if (trace && op === 'applyStockBackfillAction') trace.touchedKeys ??= [];
    return null;
  }
  if (!edits || typeof edits.backfill !== 'boolean' || ![edits.touchedKeys,edits.replacedKeys,edits.filled,edits.missing,edits.kept,edits.appended,edits.listed].every(Array.isArray)) throw new RocoBridgeError(op,'invalid-result');
  if (edits.backfill) {
    for (const [index, value] of edits.filled) state.eggs[index].obtainedAt = value;
    if (trace) (trace.touchedKeys ??= []).push(...edits.touchedKeys);
    return state;
  }
  if (trace) {
    trace.touchedKeys = edits.touchedKeys;
    trace.replacedKeys = edits.replacedKeys;
  }
  for (const i of edits.missing) Object.assign(state.eggs[i], {missingFromCapture:true, listed:false});
  state.eggs = [...edits.kept.map(i => state.eggs[i]), ...edits.appended];
  Object.assign(state.watermarks,edits.watermarks);
  if (!edits.listed.length) return state;
  const eggs = state.eggs.slice();
  for (const i of edits.listed) eggs[i] = {...eggs[i], listed:true};
  return {...state, eggs};
}

export function applyStockSyncAction(state: EggWorkflowState, actor: string, input: unknown, trace?: StockSyncActionTrace): EggWorkflowState | null {
  return replayStock('applyStockSyncAction', invokeOrThrow('applyStockSyncAction', [state, actor, input]), state, trace);
}

export function applyStockBackfillAction(state: EggWorkflowState, actor: string, input: unknown, trace?: StockSyncActionTrace): EggWorkflowState | null {
  return replayStock('applyStockBackfillAction', invokeOrThrow('applyStockBackfillAction', [state, actor, input]), state, trace);
}
