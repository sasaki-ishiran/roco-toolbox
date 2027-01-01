import {
  applyEggAction,
  applyStockBackfillAction,
  applyStockSyncAction,
  emptyEggWorkflow,
  tradeLines,
  type EggWorkflowState,
  type StockSyncActionTrace,
  type WorkflowEgg,
} from '../../src/shared/eggWorkflow';
import { chanceOf } from '../../src/shared/eggGift';
import { migrateEggDemands, type LegacyDemandRow, type LegacyPlanRow, type LegacyCompletionRow } from '../../src/shared/eggMigration';
import { isMember } from './motherGroupsStore';
import { failCode, okJson } from './collectionGroupsHttp';
import { corsHeaders, json, rateLimit, type Env } from './util';
import type { CollectionDemand, CollectionDemandFeed } from '../../src/shared/collectionGroups';
import { readPatrolStatus } from './eggPatrolStore';
import { prepareReminder, readReminderStatus } from './eggReminders';
import { prepareExchangeNotification } from './eggExchangeNotifications';
import { syncDemandWatches } from './market/demandWatch';
import { StockCapacityError } from './eggStateCapacity';
import {
  EGG_PAGE_LIMIT_DEFAULT,
  EGG_PAGE_LIMIT_MAX,
  buildEggChanges,
  decodeEggPageCursor,
  diffEggFields,
  eggIdentityKey,
  emptyEggChanges,
  encodeEggPageCursor,
  type EggChanges,
  type EggPageCursor,
} from '../../src/shared/eggPages';
import {
  countVisibleEggs,
  createGroupState,
  eggRowKey,
  loadActorStockState,
  loadGroupState,
  loadVisibleEggDataJsons,
  loadVisibleGroupMeta,
  loadVisibleGroupState,
  planActorStockStateSave,
  planGroupStateSave,
  readVisibleEggPage,
  type EggGroupStateRecord,
  type VisibleGroupStateRecord,
} from './eggGroupState';

/**
 * 409 统一出口：把「当前 version」一起带回去，客户端不用再补拉一次（2026-11-26 R2）。
 *
 * `failCode` 只支持 code + error，这里单独拼一个带 version 的响应；缓存头与 `failCode` 一致。
 */
const revisionConflict = (origin: string | null, error: string, version: number, code = 'REVISION_CONFLICT'): Response => {
  const response = json({ ok: false, code, error, version }, 409, origin);
  response.headers.set('Cache-Control', 'no-store');
  return response;
};

/** 仅来自共享换蛋状态机的已知中文业务异常可作为 400 INVALID_ACTION 回显；其余内部错误统一 500。 */
class EggBusinessError extends Error {}

function runBusiness<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)) {
      throw new EggBusinessError(error.message);
    }
    throw error;
  }
}

/** 蛋仓同步合并写入的最大尝试次数（和巡查 / 机器人入库同一口径）。 */
const MAX_STOCK_SYNC_ATTEMPTS = 4;

/** Compatibility projection only: all post-migration writes use egg-matching. */
export async function readMigratedDemandFeed(db:D1Database,groupId:string,viewer:string):Promise<CollectionDemandFeed|null>{
  const record=await loadGroupState(db,groupId,{includeEggs:false});
  if(!record)return null;
  const state=record.state;
  const demands:CollectionDemand[]=[];
  const completedCounts:Record<string,number>={};
  const myRecentCompleted:CollectionDemand[]=[];
  for(const demand of state.demands){
    const trades=state.trades.filter(t=>t.demandId===demand.id&&t.status==='accepted');
    const base={groupId,demanderAccountId:demand.demanderAccountId,eggGameId:demand.eggGameId,nature:demand.natures.join(' / '),gender:'' as const,body:demand.body,voice:demand.voice,version:record.version,createdAt:0,updatedAt:0,requireGreenNest:demand.greenNest};
    if(demand.status==='open'){
      if(demand.quantity-demand.fulfilled>trades.length)demands.push({...base,status:'open',claimerAccountId:null});
      for(const t of trades)demands.push({...base,nature:t.give.nature,status:'claimed',claimerAccountId:t.supplierAccountId,createdAt:t.createdAt,updatedAt:t.createdAt,placedAt:t.placed?t.createdAt:null});
    }
  }
  for(const t of state.trades.filter(t=>t.status==='done')){
    completedCounts[t.supplierAccountId]=(completedCounts[t.supplierAccountId]??0)+1;
    if(t.supplierAccountId===viewer)myRecentCompleted.push({groupId,demanderAccountId:t.demanderAccountId,eggGameId:t.give.eggGameId,nature:t.give.nature,gender:'',body:t.give.body==='unknown'?'':t.give.body,voice:t.give.voice==='unknown'?'':t.give.voice,status:'done',claimerAccountId:t.supplierAccountId,version:record.version,createdAt:t.createdAt,updatedAt:t.completedAt??t.createdAt});
  }
  return {demands,completedCounts,myRecentCompleted:myRecentCompleted.sort((a,b)=>b.updatedAt-a.updatedAt).slice(0,20)};
}

async function readState(db: D1Database, groupId: string): Promise<EggGroupStateRecord> {
  let record = await loadGroupState(db, groupId);
  for(let attempt=0;!record&&attempt<4;attempt++){
    const revision=await db.prepare('SELECT revision FROM egg_matching_legacy_revisions WHERE group_id=?').bind(groupId).first<{revision:number}>();
    const [demands, plans, completions] = await Promise.all([
      db.prepare('SELECT group_id,demander_account_id,egg_game_id,nature,gender,body,voice,status,claimer_account_id,placed_at,created_at,require_green_nest FROM collection_group_demands WHERE group_id=?').bind(groupId).all<LegacyDemandRow>(),
      db.prepare('SELECT id,group_id,member_account_id,egg_game_id,status FROM collection_plans WHERE group_id=?').bind(groupId).all<LegacyPlanRow>(),
      db.prepare("SELECT group_id,demander_account_id,claimer_account_id,egg_game_id,nature,gender,body,voice,created_at,completed_at,require_green_nest,'done' AS status,NULL AS placed_at FROM collection_group_demand_completions WHERE group_id=? ORDER BY completed_at,created_at,demander_account_id,egg_game_id,nature,gender,body,voice").bind(groupId).all<LegacyCompletionRow>(),
    ]);
    const migrated = runBusiness(() => migrateEggDemands(demands.results, plans.results, completions.results));
    const state = emptyEggWorkflow();
    state.demands = migrated.demands;
    state.legacyHistory = migrated.legacyHistory;
    state.trades = migrated.trades.map(task => {
      const demand = state.demands.find(d => d.id === task.demandId)!;
      return { ...task, legacy: true, receive: null, give: {
        id: task.id, accountId: task.supplierAccountId, eggGameId: demand.eggGameId,
        nature: demand.natures[0] ?? '', body: demand.body, voice: demand.voice,
        provenance: 'unknown', confidence: 'unknown', status: 'reserved',
      } };
    });
    await createGroupState(db, {
      groupId,
      state,
      now: Date.now(),
      legacyRevision: revision?.revision ?? 0,
    });
    record = await loadGroupState(db, groupId);
  }
  if (!record) throw new Error('换蛋数据初始化失败');
  return record;
}

/** visibleState 的字段投影（不含 eggs；轻读装配再拼原始 data_json 数组）。 */
function visibleStateFields(
  state: EggWorkflowState,
  accountId: string,
  members: Set<string>,
): Omit<EggWorkflowState, 'eggs'> {
  const { eggs: _eggs, ...rest } = state;
  return {
    ...rest,
    demands: state.demands.filter(d => members.has(d.demanderAccountId)),
    legacyHistory:(state.legacyHistory??[]).filter(row=>[row.demanderAccountId,row.supplierAccountId].includes(accountId)),
    lines:(state.lines??[]).filter(l=>members.has(l.accountId)),
    trades: state.trades.filter(t => [t.demanderAccountId, t.supplierAccountId].includes(accountId)),
    /**
     * 广场送蛋：`open` 的蛋全组可见（正在送）；自己送的、自己领的都能看到全过程。
     * 送蛋人已退组的那条不再露出来（方案 §10.1 #14 的「送出中的蛋隐藏」）。
     */
    gifts: (state.gifts ?? [])
      .filter(g => members.has(g.giverAccountId) &&
        (g.giverAccountId === accountId || g.claimerAccountId === accountId || g.status === 'open'))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 60),
    // 次数只给自己：别的成员领了几次、还剩几次都不该下发。
    chances: { [accountId]: chanceOf(state.chances, accountId) },
    orders: { [JSON.stringify(accountId)]: state.orders[JSON.stringify(accountId)] ?? [] },
    watermarks: Object.fromEntries(Object.entries(state.watermarks).filter(([key]) => {
      try { return JSON.parse(key)[0] === accountId; } catch { return false; }
    })),
  };
}

/** Expose only listed group supplies and each participant's own task/inventory. */
function visibleState(state: EggWorkflowState, accountId: string, members: Set<string>): EggWorkflowState {
  return {
    ...visibleStateFields(state, accountId, members),
    eggs: state.eggs.filter(e => e.accountId === accountId || (members.has(e.accountId) && e.listed && e.status === 'available')),
  };
}

const isVisibleEgg = (egg: WorkflowEgg, accountId: string, members: ReadonlySet<string>): boolean =>
  egg.accountId === accountId || (members.has(egg.accountId) && Boolean(egg.listed) && egg.status === 'available');

const visibleEggsOfState = (state: EggWorkflowState, accountId: string, members: ReadonlySet<string>): WorkflowEgg[] =>
  state.eggs.filter((egg) => isVisibleEgg(egg, accountId, members));

function visiblePatchChanges(
  beforeState: EggWorkflowState,
  afterState: EggWorkflowState,
  accountId: string,
  members: ReadonlySet<string>,
): EggChanges {
  return buildEggChanges(
    visibleEggsOfState(beforeState, accountId, members),
    visibleEggsOfState(afterState, accountId, members),
  );
}

/**
 * 库存轻写路径的补丁：applyStockSyncAction/applyStockBackfillAction 会原地改 actor 已加载的蛋，
 * 所以「变更前」必须从写前快照（raw data_json + ord）还原；「变更后」顺序按实际写入的 ord：
 * 未换位的旧行保持旧 ord 顺序，新行/被接手换位（appendedKeys）的行按 next.eggs 顺序追加在末尾。
 */
function stockLightPatchChanges(
  beforeEggs: readonly WorkflowEgg[],
  snapshots: ReadonlyMap<string, { dataJson: string; ord: number }>,
  nextState: EggWorkflowState,
  appendedKeys: ReadonlySet<string> | undefined,
  touchedKeys: readonly string[] | undefined,
  accountId: string,
  members: ReadonlySet<string>,
): EggChanges {
  const oldRows: Array<{ key: string; egg: WorkflowEgg; ord: number }> = [];
  const nextObjects = new Set<WorkflowEgg>(nextState.eggs);
  const touched = new Set<string>(touchedKeys ?? []);
  const seen = new Set<string>();
  for (const egg of beforeEggs) {
    const key = eggIdentityKey(egg);
    if (seen.has(key)) continue;
    seen.add(key);
    const snapshot = snapshots.get(key);
    let oldEgg: WorkflowEgg = egg;
    if (nextObjects.has(egg) && touched.has(key)) {
      // 同一对象被原地改写（missing 标记 / backfill 等）：只能从写前快照还原旧值；只解析这些少数行。
      if (snapshot) {
        try {
          const parsed: unknown = JSON.parse(snapshot.dataJson);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) oldEgg = parsed as WorkflowEgg;
        } catch {
          // 坏行不在 state.eggs 里；保持原值
        }
      }
    }
    oldRows.push({ key, egg: oldEgg, ord: snapshot?.ord ?? oldRows.length });
  }
  oldRows.sort((a, b) => a.ord - b.ord
    || a.egg.accountId.localeCompare(b.egg.accountId)
    || a.egg.id.localeCompare(b.egg.id));
  const beforeByKey = new Map<string, WorkflowEgg>();
  for (const row of oldRows) {
    if (isVisibleEgg(row.egg, accountId, members)) beforeByKey.set(row.key, row.egg);
  }
  const oldKeySet = new Set(oldRows.map((row) => row.key));
  const appendMoved = appendedKeys ?? new Set<string>();
  const nextVisible = new Map<string, WorkflowEgg>();
  for (const egg of nextState.eggs) nextVisible.set(eggIdentityKey(egg), egg);

  const appendedList: string[] = [];
  for (const egg of nextState.eggs) {
    const key = eggIdentityKey(egg);
    if (!isVisibleEgg(egg, accountId, members)) continue;
    if (!oldKeySet.has(key) || appendMoved.has(key)) appendedList.push(key);
  }
  const appendedSet = new Set(appendedList);

  // 实际落库顺序：旧行未换位的保持旧 ord 顺序；新行/被接手换位行按 next.eggs 顺序追加在末尾。
  const afterOrder: string[] = [];
  for (const row of oldRows) {
    if (!beforeByKey.has(row.key)) continue;
    if (!nextVisible.has(row.key) || appendedSet.has(row.key)) continue;
    afterOrder.push(row.key);
  }
  for (const key of appendedList) afterOrder.push(key);
  const afterSet = new Set(afterOrder);

  const deleted: EggChanges['deleted'] = [];
  for (const [key, egg] of beforeByKey) {
    if (!afterSet.has(key)) deleted.push({ accountId: egg.accountId, eggId: egg.id });
  }
  const upserted: WorkflowEgg[] = [];
  for (const key of appendedList) {
    if (oldKeySet.has(key)) continue;
    const egg = nextVisible.get(key);
    if (egg) upserted.push(egg);
  }
  const patched: NonNullable<EggChanges['patched']> = [];
  for (const key of afterOrder) {
    if (!oldKeySet.has(key)) continue; // 新蛋走 upserted 完整对象
    const oldEgg = beforeByKey.get(key);
    const newEgg = nextVisible.get(key);
    if (!oldEgg || !newEgg) continue;
    const diff = diffEggFields(oldEgg, newEgg);
    if (!diff) continue;
    patched.push({
      accountId: newEgg.accountId,
      id: newEgg.id,
      set: diff.set,
      ...(diff.unset?.length ? { unset: diff.unset } : {}),
    });
  }
  return { upserted, patched, deleted, appended: appendedList };
}

/** patch 模式写响应：轻量 meta（eggs 固定 []）+ 蛋变更补丁；不带全量蛋。 */
async function respondEggPatch(
  db: D1Database,
  origin: string | null,
  groupId: string,
  accountId: string,
  members: ReadonlySet<string>,
  metaState: EggWorkflowState,
  version: number,
  prevVersion: number,
  eggChanges: EggChanges,
): Promise<Response> {
  const visible = visibleStateFields(metaState, accountId, members);
  const reminders = await readReminderStatus(db, groupId, { ...visible, eggs: [] } as EggWorkflowState);
  return okJson(origin, { version, prevVersion, state: { ...visible, eggs: [], reminders }, eggChanges });
}

/**
 * 轻量响应：state 其余字段正常 JSON.stringify，eggs 直接拼 SQL 返回的可见 data_json，
 * 不对可见蛋逐颗 JSON.parse → JSON.stringify（AC-CPU-02）。响应体仍是合法 JSON 对象。
 */
function okJsonWithRawEggs(
  origin: string | null,
  version: number,
  visible: Omit<EggWorkflowState, 'eggs'>,
  rawEggs: readonly string[],
  extras: Record<string, unknown>,
): Response {
  const stateFields = { ...visible, ...extras };
  const stateJson = JSON.stringify(stateFields);
  const statePrefix = stateJson.slice(0, -1) + (stateJson.length > 2 ? ',' : '');
  const body = `{"ok":true,"version":${JSON.stringify(version)},"state":${statePrefix}"eggs":[${rawEggs.join(',')}]}}`;
  const response = new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(origin) },
  });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

async function respondGetLoaded(
  db: D1Database,
  origin: string | null,
  groupId: string,
  accountId: string,
  members: Set<string>,
  now: number,
  loaded: VisibleGroupStateRecord,
): Promise<Response> {
  if (loaded.kind === 'full') {
    const state = visibleState(loaded.state, accountId, members);
    const patrol = await readPatrolStatus(db, groupId, accountId, now);
    const reminders = await readReminderStatus(db, groupId, state);
    return okJson(origin, { version: loaded.version, state: { ...state, patrol, reminders } });
  }
  const visible = visibleStateFields(loaded.state, accountId, members);
  const patrol = await readPatrolStatus(db, groupId, accountId, now, { state: loaded.state, members });
  const reminders = await readReminderStatus(db, groupId, { ...visible, eggs: [] } as EggWorkflowState);
  return okJsonWithRawEggs(origin, loaded.version, visible, loaded.rawEggs, { patrol, reminders });
}

async function respondStockFromRaw(
  db: D1Database,
  origin: string | null,
  groupId: string,
  accountId: string,
  members: Set<string>,
  metaState: EggWorkflowState,
  version: number,
): Promise<Response> {
  const visible = visibleStateFields(metaState, accountId, members);
  const reminders = await readReminderStatus(db, groupId, { ...visible, eggs: [] } as EggWorkflowState);
  const rawEggs = await loadVisibleEggDataJsons(db, groupId, accountId, members);
  return okJsonWithRawEggs(origin, version, visible, rawEggs, { reminders });
}

async function readEggMatchingGet(
  env: Env,
  origin: string | null,
  groupId: string,
  accountId: string,
  now: number,
  members: Set<string>,
): Promise<Response> {
  const loaded = await loadVisibleGroupState(env.DB, groupId, accountId, members);
  if (loaded) return respondGetLoaded(env.DB, origin, groupId, accountId, members, now, loaded);
  // 组还没初始化（legacy 迁移）：沿用旧 readState 一次性初始化，再按旧全量响应。
  const current = await readState(env.DB, groupId);
  const state = visibleState(current.state, accountId, members);
  const patrol = await readPatrolStatus(env.DB, groupId, accountId, now);
  const reminders = await readReminderStatus(env.DB, groupId, state);
  return okJson(origin, { version: current.version, state: { ...state, patrol, reminders } });
}

/** 二期 meta 模式：只回 version + 可见 meta state（eggs=[]）+ 可见蛋总数；不读取蛋行数据。 */
async function readEggMatchingGetMeta(
  env: Env,
  origin: string | null,
  groupId: string,
  accountId: string,
  now: number,
  members: Set<string>,
): Promise<Response> {
  const eggPaging = (total: number) => ({
    limit: EGG_PAGE_LIMIT_DEFAULT,
    maxLimit: EGG_PAGE_LIMIT_MAX,
    total,
  });
  const loaded = await loadVisibleGroupMeta(env.DB, groupId);
  if (!loaded) {
    // 组还没初始化（legacy 迁移）：沿用 readState 一次性初始化，再按 meta 形状返回。
    const current = await readState(env.DB, groupId);
    const visibleFull = visibleState(current.state, accountId, members);
    const visible = visibleStateFields(current.state, accountId, members);
    const patrol = await readPatrolStatus(env.DB, groupId, accountId, now);
    const reminders = await readReminderStatus(env.DB, groupId, visibleFull);
    return okJson(origin, {
      version: current.version,
      state: { ...visible, eggs: [], patrol, reminders },
      eggPaging: eggPaging(visibleFull.eggs.length),
    });
  }
  if (loaded.kind === 'full') {
    // 旧结构 meta 仍含 $.eggs：回退完整读，但仍只返回 meta 形状。
    const visibleFull = visibleState(loaded.state, accountId, members);
    const visible = visibleStateFields(loaded.state, accountId, members);
    const patrol = await readPatrolStatus(env.DB, groupId, accountId, now);
    const reminders = await readReminderStatus(env.DB, groupId, visibleFull);
    return okJson(origin, {
      version: loaded.version,
      state: { ...visible, eggs: [], patrol, reminders },
      eggPaging: eggPaging(visibleFull.eggs.length),
    });
  }
  const visible = visibleStateFields(loaded.state, accountId, members);
  const total = await countVisibleEggs(env.DB, groupId, accountId, members);
  const patrol = await readPatrolStatus(env.DB, groupId, accountId, now, { state: loaded.state, members });
  const reminders = await readReminderStatus(env.DB, groupId, { ...visible, eggs: [] } as EggWorkflowState);
  return okJson(origin, {
    version: loaded.version,
    state: { ...visible, eggs: [], patrol, reminders },
    eggPaging: eggPaging(total),
  });
}

function okJsonRawEggPage(
  origin: string | null,
  version: number,
  rawEggs: readonly string[],
  nextCursor: string | null,
  limit: number,
): Response {
  const body = `{"ok":true,"version":${JSON.stringify(version)},"eggs":[${rawEggs.join(',')}],"nextCursor":${JSON.stringify(nextCursor)},"limit":${limit}}`;
  const response = new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(origin) },
  });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

/** 旧结构 meta（$.eggs 仍在、子表可能为空）时的分页兜底：按完整读出的可见蛋顺序，用合成 ord=索引做 keyset。 */
function paginateLegacyVisibleEggs(
  record: EggGroupStateRecord,
  accountId: string,
  members: ReadonlySet<string>,
  limit: number,
  cursor: EggPageCursor | null,
  groupId: string,
): { rawEggs: string[]; nextCursor: string | null; version: number } {
  const visible = visibleState(record.state, accountId, new Set(members)).eggs;
  const rows = visible.map((egg, ord) => ({ egg, ord }));
  const filtered = cursor
    ? rows.filter((row) => row.ord > cursor.o
      || (row.ord === cursor.o && (row.egg.accountId > cursor.a
        || (row.egg.accountId === cursor.a && row.egg.id > cursor.i))))
    : rows;
  const page = filtered.slice(0, limit);
  const hasMore = filtered.length > limit;
  const last = page[page.length - 1];
  const nextCursor = hasMore && last
    ? encodeEggPageCursor({ g: groupId, v: record.version, o: last.ord, a: last.egg.accountId, i: last.egg.id })
    : null;
  return { rawEggs: page.map((row) => JSON.stringify(row.egg)), nextCursor, version: record.version };
}

async function readEggMatchingEggs(
  env: Env,
  origin: string | null,
  groupId: string,
  accountId: string,
  members: Set<string>,
  request: Request,
): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const rawLimit = params.get('limit');
  let limit = EGG_PAGE_LIMIT_DEFAULT;
  if (rawLimit !== null) {
    if (!/^\d+$/.test(rawLimit)) return failCode(origin, 400, 'INVALID_LIMIT', '分页大小无效');
    const parsed = Number(rawLimit);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > EGG_PAGE_LIMIT_MAX) {
      return failCode(origin, 400, 'INVALID_LIMIT', '分页大小无效');
    }
    limit = parsed;
  }
  const rawVersion = params.get('version');
  let versionParam: number | undefined;
  if (rawVersion !== null) {
    if (!/^(0|[1-9]\d*)$/.test(rawVersion)) return failCode(origin, 400, 'INVALID_VERSION', '版本参数无效');
    const parsed = Number(rawVersion);
    if (!Number.isSafeInteger(parsed) || parsed < 0) return failCode(origin, 400, 'INVALID_VERSION', '版本参数无效');
    versionParam = parsed;
  }
  const rawCursor = params.get('cursor');
  let cursor: EggPageCursor | null = null;
  if (rawCursor !== null) {
    const decoded = decodeEggPageCursor(rawCursor);
    if (!decoded || decoded.g !== groupId) return failCode(origin, 400, 'INVALID_CURSOR', '分页游标无效');
    if (versionParam !== undefined && decoded.v !== versionParam) {
      return failCode(origin, 400, 'INVALID_CURSOR', '分页游标无效');
    }
    cursor = decoded;
  }
  const expectedVersion = cursor ? cursor.v : versionParam;
  const pageCursor = cursor ? { ord: cursor.o, accountId: cursor.a, eggId: cursor.i } : null;
  let page = await readVisibleEggPage(env.DB, groupId, accountId, members, { limit, cursor: pageCursor });
  if (!page) {
    await readState(env.DB, groupId);
    page = await readVisibleEggPage(env.DB, groupId, accountId, members, { limit, cursor: pageCursor });
  }
  if (!page) throw new Error('换蛋数据初始化失败');
  if (expectedVersion !== undefined && page.version !== expectedVersion) {
    return revisionConflict(origin, '蛋仓数据已更新，请重新读取', page.version, 'EGG_PAGE_STALE');
  }
  if (page.legacyEggCount > 0) {
    const full = await loadGroupState(env.DB, groupId);
    if (!full) throw new Error('换蛋数据初始化失败');
    if (expectedVersion !== undefined && full.version !== expectedVersion) {
      return revisionConflict(origin, '蛋仓数据已更新，请重新读取', full.version, 'EGG_PAGE_STALE');
    }
    const legacy = paginateLegacyVisibleEggs(full, accountId, members, limit, cursor, groupId);
    return okJsonRawEggPage(origin, legacy.version, legacy.rawEggs, legacy.nextCursor, limit);
  }
  const last = page.rows[page.rows.length - 1];
  const nextCursor = page.hasMore && last
    ? encodeEggPageCursor({ g: groupId, v: page.version, o: last.ord, a: last.accountId, i: last.eggId })
    : null;
  return okJsonRawEggPage(origin, page.version, page.rows.map((row) => row.dataJson), nextCursor, limit);
}

/**
 * `GET /api/collection-groups/:id/egg-matching/eggs?limit=&cursor=&version=`
 * 独立分页接口：鉴权/成员/限流与主接口一致；未初始化旧组沿用 readState 一次性迁移。
 */
export async function handleEggMatchingEggs(
  request: Request,
  env: Env,
  origin: string | null,
  accountId: string,
  groupId: string,
): Promise<Response> {
  if (!(await isMember(env.DB, groupId, accountId))) return failCode(origin, 403, 'NOT_MEMBER', '不是该组成员');
  if (request.method.toUpperCase() !== 'GET') return failCode(origin, 405, 'METHOD_NOT_ALLOWED', '不支持的请求');
  try {
    if (!(await rateLimit(env, `egg:${accountId}:GET`, 1800, 3_600_000))) {
      return failCode(origin, 429, 'RATE_LIMIT', '操作太快，请稍后重试');
    }
    const memberRows = await env.DB.prepare('SELECT account_id FROM mother_group_members WHERE group_id=?')
      .bind(groupId).all<{ account_id: string }>();
    const members = new Set(memberRows.results.map((m) => m.account_id));
    return await readEggMatchingEggs(env, origin, groupId, accountId, members, request);
  } catch (error) {
    const message = error instanceof Error ? error.message : '操作失败';
    if (/no such table|SQLITE|D1_ERROR/i.test(message)) {
      console.error('egg-matching storage:', error);
      return failCode(origin, 503, 'STORAGE_UNAVAILABLE', '换蛋服务暂不可用，请稍后重试');
    }
    return failCode(origin, 400, 'INVALID_ACTION', message);
  }
}

/**
 * 蛋仓同步 / 获得时间回填（`stock-sync` / `stock-backfill`）走合并写入：
 * 读最新 → 只改自己账号 + 角色的库存与水印 → CAS 重试。
 *
 * 为什么不吃 `baseVersion`（2026-11-26 线上 409）：
 * - 这份写入本来就是幂等合并——`applyEggAction` 的 stock-sync 分支只碰该 actor + gameAccountKey
 *   的 `eggs` 与 watermarks，需求 / 接单 / 成交 / 挂出都不参与；
 * - 但 version 是**组级**的：组里任何人发需求、机器人 ingest、巡查写库都会 +1，蛋仓因此被
 *   顶成 409，用户看到「小组数据已变化 + 蛋仓同步失败」；
 * - 所以这里改成像 `recordIngestedHomeEggs` 那样「冲突就重读再合并」，4 次仍被抢走才报错。
 *
 * 2026-12-02：`stock-backfill` 只补自己的空获得时间、同样幂等，共用这条路径；
 * 否则组里任何一次写都会把升级后的一次性回填顶掉。
 *
 * 注意：只放宽这两个蛋仓 action，其他 action 继续吃 version 乐观锁。
 */
function stockAccountKey(action: unknown): string {
  if (!action || typeof action !== 'object' || Array.isArray(action)) throw new Error('参数无效');
  const key = (action as Record<string, unknown>).gameAccountKey;
  if (typeof key !== 'string' || !key.trim() || key.length > 2048) throw new Error('标识无效');
  return key;
}

/** 轻读只需先按 incoming 里合法的 egg id 取可能被继承/覆盖的旧行；其余由候选条件补齐。 */
function requestedEggIds(action: unknown): string[] {
  if (!action || typeof action !== 'object' || Array.isArray(action)) return [];
  const eggs = (action as { eggs?: unknown }).eggs;
  if (!Array.isArray(eggs) || eggs.length > 2000) return [];
  const ids = new Set<string>();
  for (const value of eggs) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const id = (value as Record<string, unknown>).id;
    if (typeof id === 'string' && id.trim() && id.length <= 2048) ids.add(id);
  }
  return [...ids];
}

/** 旧结构 meta（$.eggs）/ 重复 ord 等异常：保留原全量合并写，确保逐字等价与安全兜底。 */
async function writeStockSyncMergeFull(input: {
  env: Env;
  origin: string | null;
  groupId: string;
  accountId: string;
  action: unknown;
  now: number;
  members: Set<string>;
  current: EggGroupStateRecord;
  startAttempt?: number;
  patchMode: boolean;
}): Promise<Response> {
  const { env, origin, groupId, accountId, action, now, members, patchMode } = input;
  let latest = input.current;
  for (let attempt = input.startAttempt ?? 0; attempt < MAX_STOCK_SYNC_ATTEMPTS; attempt += 1) {
    const next = runBusiness(() => applyEggAction(latest.state, groupId, accountId, action, now));
    if (next === latest.state) {
      // 水印没推进 = 这份采集早就同步过：不写库、不推进 version（R2 空操作不 +1）。
      if (patchMode) {
        return respondEggPatch(env.DB, origin, groupId, accountId, members, latest.state, latest.version, latest.version, emptyEggChanges());
      }
      const visible = visibleState(latest.state, accountId, members);
      return okJson(origin, { version: latest.version,
        state: { ...visible, reminders: await readReminderStatus(env.DB, groupId, visible) } });
    }
    // stock-sync 不改 trades / demands，锁定表与亲本预留不会变，所以这里不重跑那几条语句
    // （它们只由换蛋状态机推进；以前每次同步都顺手重写一遍，纯属搭车）。
    let plan;
    try {
      plan = planGroupStateSave(env.DB, {
        groupId,
        expectedVersion: latest.version,
        previousSnapshots: latest.eggSnapshots,
        nextState: next,
        now,
        membershipAccountId: accountId,
      });
    } catch (error) {
      if (error instanceof StockCapacityError) {
        return failCode(origin, 413, 'STATE_CAPACITY', '小组换蛋记录已达容量，请联系管理员扩容；原记录未改变');
      }
      throw error;
    }
    const result = await env.DB.batch(plan.statements);
    if (result[0]?.meta.changes) {
      if (patchMode) {
        const changes = visiblePatchChanges(latest.state, next, accountId, members);
        return respondEggPatch(env.DB, origin, groupId, accountId, members, next, plan.version, latest.version, changes);
      }
      const visible = visibleState(next, accountId, members);
      return okJson(origin, { version: plan.version,
        state: { ...visible, reminders: await readReminderStatus(env.DB, groupId, visible) } });
    }
    latest = await readState(env.DB, groupId);   // 被别的写抢走了：重读最新再合并
  }
  // 重试耗尽：明确告诉用户稍后再试，不静默丢这批蛋。
  return revisionConflict(origin, '蛋仓正在被其他人更新，请稍后再试', latest.version, 'SYNC_BUSY');
}

async function writeStockSyncMerge(input: {
  env: Env;
  origin: string | null;
  groupId: string;
  accountId: string;
  action: unknown;
  now: number;
  members: Set<string>;
  patchMode: boolean;
}): Promise<Response> {
  const { env, origin, groupId, accountId, action, now, members, patchMode } = input;
  const key = stockAccountKey(action);
  const actionType = (action as { type?: unknown }).type;
  const loadOptions = actionType === 'stock-sync'
    ? {
      eggIds: requestedEggIds(action),
      completion: {
        complete: (action as Record<string, unknown>).complete === true,
        homeComplete: (action as Record<string, unknown>).homeComplete === true,
      },
      autoListCandidates: true,
    }
    : { eggIds: requestedEggIds(action) };
  const loadLatest = () => loadActorStockState(env.DB, groupId, accountId, key, loadOptions);
  let latest = await loadLatest();
  if (!latest) {
    await readState(env.DB, groupId);
    latest = await loadLatest();
  }
  if (!latest) throw new Error('换蛋数据初始化失败');

  for (let attempt = 0; attempt < MAX_STOCK_SYNC_ATTEMPTS; attempt += 1) {
    if (latest.kind === 'full') {
      return writeStockSyncMergeFull({
        env, origin, groupId, accountId, action, now, members,
        current: latest.record,
        startAttempt: attempt,
        patchMode,
      });
    }
    const current = latest;
    const beforeEggs = current.state.eggs.slice();
    const trace: StockSyncActionTrace = {};
    const next = actionType === 'stock-sync'
      ? runBusiness(() => applyStockSyncAction(current.state, accountId, action, trace))
      : runBusiness(() => applyStockBackfillAction(current.state, accountId, action, trace));
    if (!next) {
      if (patchMode) {
        return respondEggPatch(env.DB, origin, groupId, accountId, members, current.state, current.version, current.version, emptyEggChanges());
      }
      return respondStockFromRaw(env.DB, origin, groupId, accountId, members, current.state, current.version);
    }

    let appendedKeys: Set<string> | undefined;
    const replacedKeys = trace.replacedKeys ?? [];
    if (replacedKeys.length) {
      const replacedSet = new Set(replacedKeys);
      const ords = replacedKeys.map((item) => current.eggSnapshots.get(item)?.ord);
      let preserveInPlace = ords.every((ord): ord is number => ord !== undefined);
      if (preserveInPlace) {
        // 旧 full plan 只有在被 accepted 接手的旧行已经位于全组末尾且相对顺序未变时
        // 才保留原 ord；这里用聚合确认末尾数量，避免把非末尾旧行留在原位置。
        const minOrd = Math.min(...ords);
        const tail = await env.DB
          .prepare('SELECT COUNT(*) AS n FROM egg_matching_group_eggs WHERE group_id=? AND ord>=?')
          .bind(groupId, minOrd)
          .first<{ n: number }>();
        if (Number(tail?.n ?? 0) !== replacedKeys.length) preserveInPlace = false;
      }
      if (preserveInPlace) {
        const oldSorted = [...replacedKeys].sort((a, b) =>
          (current.eggSnapshots.get(a)?.ord ?? 0) - (current.eggSnapshots.get(b)?.ord ?? 0));
        const nextReplaced = next.eggs.map(eggRowKey).filter((item) => replacedSet.has(item));
        if (nextReplaced.length !== oldSorted.length ||
            nextReplaced.some((item, index) => item !== oldSorted[index])) preserveInPlace = false;
      }
      if (!preserveInPlace) appendedKeys = replacedSet;
    }

    let plan;
    try {
      plan = planActorStockStateSave(env.DB, {
        groupId,
        expectedVersion: current.version,
        previousSnapshots: current.eggSnapshots,
        nextState: next,
        maxOrd: current.maxOrd,
        appendedKeys,
        touchedKeys: trace.touchedKeys ? new Set(trace.touchedKeys) : undefined,
        now,
        membershipAccountId: accountId,
      });
    } catch (error) {
      if (error instanceof StockCapacityError) {
        return failCode(origin, 413, 'STATE_CAPACITY', '小组换蛋记录已达容量，请联系管理员扩容；原记录未改变');
      }
      throw error;
    }
    const result = await env.DB.batch(plan.statements);
    if (result[0]?.meta.changes) {
      if (patchMode) {
        const changes = stockLightPatchChanges(beforeEggs, current.eggSnapshots, next, appendedKeys, trace.touchedKeys, accountId, members);
        return respondEggPatch(env.DB, origin, groupId, accountId, members, next, plan.version, current.version, changes);
      }
      return respondStockFromRaw(env.DB, origin, groupId, accountId, members, next, plan.version);
    }
    latest = await loadLatest();
    if (!latest) {
      await readState(env.DB, groupId);
      latest = await loadLatest();
      if (!latest) throw new Error('换蛋数据初始化失败');
    }
  }
  const exhaustedVersion = latest.kind === 'light' ? latest.version : latest.record.version;
  return revisionConflict(origin, '蛋仓正在被其他人更新，请稍后再试', exhaustedVersion, 'SYNC_BUSY');
}

/** Caller authenticates once; membership is checked inside every conditional write too. */
export async function handleEggMatching(request: Request, env: Env, origin: string | null, accountId: string, groupId: string, now = Date.now()): Promise<Response> {
  if (!(await isMember(env.DB, groupId, accountId))) return failCode(origin, 403, 'NOT_MEMBER', '不是该组成员');
  const method = request.method.toUpperCase();
  if (!['GET', 'POST'].includes(method)) return failCode(origin, 405, 'METHOD_NOT_ALLOWED', '不支持的请求');
  try {
    if (!(await rateLimit(env, `egg:${accountId}:${method}`, method === 'GET' ? 1800 : 240, 3_600_000))) return failCode(origin, 429, 'RATE_LIMIT', '操作太快，请稍后重试');
    const memberRows = await env.DB.prepare('SELECT account_id FROM mother_group_members WHERE group_id=?').bind(groupId).all<{ account_id: string }>();
    const members = new Set(memberRows.results.map(m => m.account_id));
    const view = new URL(request.url).searchParams.get('view');
    const patchMode = view === 'patch';
    if (method === 'GET') {
      if (view === 'meta') {
        return await readEggMatchingGetMeta(env, origin, groupId, accountId, now, members);
      }
      return await readEggMatchingGet(env, origin, groupId, accountId, now, members);
    }
    const raw = await request.text();
    if (raw.length > 1_000_000) return failCode(origin, 413, 'PAYLOAD_TOO_LARGE', '数据过大');
    let body: { baseVersion?: unknown; action?: unknown };
    try { body = JSON.parse(raw); } catch { return failCode(origin, 400, 'INVALID_INPUT', '请求格式无效'); }
    if (!body || !body.action) return failCode(origin, 400, 'INVALID_INPUT', '缺少数据版本或操作');
    const action=body.action as {type?:string;id?:string;demandId?:string;supplierAccountId?:string};
    /**
     * 蛋仓同步只合并「自己账号 + 角色」那份库存，是幂等写：不吃组级 version（2026-11-26 D3）。
     * 以前它和需求 / 接单共用 baseVersion，组里任何人一写、机器人一 ingest，蛋仓就 409。
     * 其他 action 仍然走下面的 version 乐观锁，别一起放宽。
     */
    if (action.type === 'stock-sync' || action.type === 'stock-backfill') {
      return await writeStockSyncMerge({ env, origin, groupId, accountId, action: body.action, now, members, patchMode });
    }
    const current = await readState(env.DB, groupId);
    if (!Number.isSafeInteger(body.baseVersion)) return failCode(origin, 400, 'INVALID_INPUT', '缺少数据版本或操作');
    if (body.baseVersion !== current.version) return revisionConflict(origin, '小组数据已变化，请刷新后重试', current.version);
    // Check only the parties touched by this operation; an abandoned proposal must not freeze all members.
    const touchedDemand=current.state.demands.find(d=>d.id===action.demandId);
    const touchedTrade=current.state.trades.find(t=>t.id===action.id);
    const touchedGift=(current.state.gifts??[]).find(g=>g.id===action.id);
    const parties=action.type==='propose'?[accountId,touchedDemand?.demanderAccountId]:action.type==='request'?[accountId,action.supplierAccountId]:
      ['accept','place','allocate','receive','confirm-return','remind'].includes(action.type??'')&&touchedTrade?[touchedTrade.demanderAccountId,touchedTrade.supplierAccountId]:
      action.type==='gift-claim'&&touchedGift?[touchedGift.giverAccountId]:[];
    if(parties.some(id=>!id||!members.has(id)))return failCode(origin,409,'NOT_MEMBER','换蛋成员已退出小组');
    const next = runBusiness(() => applyEggAction(current.state, groupId, accountId, body.action, now));
    /**
     * 幂等空操作（重复 accept / receive、以及别的分支返回原对象）：不写库、不推进 version。
     * 以前这类请求也会 +1，把别的通道手里的版本白白作废（R2）。
     */
    if (next === current.state) {
      if (patchMode) {
        return respondEggPatch(env.DB, origin, groupId, accountId, members, current.state, current.version, current.version, emptyEggChanges());
      }
      const visible = visibleState(current.state, accountId, members);
      return okJson(origin, { version: current.version,
        state: { ...visible, reminders: await readReminderStatus(env.DB, groupId, visible) } });
    }
    let plan;
    try {
      plan = planGroupStateSave(env.DB, {
        groupId,
        expectedVersion: current.version,
        previousSnapshots: current.eggSnapshots,
        nextState: next,
        now,
        membershipAccountId: accountId,
      });
    } catch (error) {
      if (error instanceof StockCapacityError) {
        return failCode(origin, 413, 'STATE_CAPACITY', '小组换蛋记录已达容量，请联系管理员扩容；原记录未改变');
      }
      throw error;
    }
    const version = plan.version;
    const mutation = plan.mutationId;
    const reminder = action.type === 'remind' ? await prepareReminder(env.DB, groupId, next, next.trades.find(t => t.id === action.id)!, accountId, mutation) : null;
    const exchangeNotification = await prepareExchangeNotification(
      env.DB,
      groupId,
      next,
      action,
      accountId,
      mutation,
      now,
    );
    const statements = [...plan.statements,
      env.DB.prepare(`DELETE FROM egg_matching_locks WHERE group_id=? AND status='reserved' AND EXISTS
        (SELECT 1 FROM egg_matching_groups WHERE group_id=? AND mutation_id=?)`).bind(groupId, groupId, mutation)];
    const locks = new Map<string, { accountId: string; resourceId: string; tradeId: string; status: string }>();
    for (const trade of next.trades.filter(t => t.status === 'accepted' || t.status === 'done')) {
      const status = trade.status === 'done' ? 'transferred' : 'reserved';
      for (const egg of [(!trade.line||trade.giveEggId) && !trade.legacy ? trade.give : null, (!trade.returnLine||trade.returnEggId) ? trade.receive : null]) if (egg) {
        locks.set(JSON.stringify([egg.accountId, egg.id]), { accountId: egg.accountId, resourceId: `egg:${egg.id}`, tradeId: trade.id, status });
      }

    }
    const lockRows=[...locks.values()];
    statements.push(env.DB.prepare('DELETE FROM egg_matching_parent_reservations WHERE group_id=? AND EXISTS (SELECT 1 FROM egg_matching_groups WHERE group_id=? AND mutation_id=?)').bind(groupId,groupId,mutation));
    const parentRows=next.trades.filter(t=>t.status==='accepted').flatMap(t=>tradeLines(t).map(p=>({...p.line,accountId:p.accountId,tradeId:t.id})));
    if(parentRows.length)statements.push(env.DB.prepare(`INSERT INTO egg_matching_parent_reservations(account_id,game_account_key,mother_id,father_id,green_parent_id,group_id,trade_id)
      SELECT json_extract(value,'$.accountId'),json_extract(value,'$.gameAccountKey'),json_extract(value,'$.motherId'),json_extract(value,'$.fatherId'),json_extract(value,'$.greenParentId'),?,json_extract(value,'$.tradeId')
      FROM json_each(?) WHERE EXISTS(SELECT 1 FROM egg_matching_groups WHERE group_id=? AND mutation_id=?)`).bind(groupId,JSON.stringify(parentRows),groupId,mutation));
    if(lockRows.length){
      statements.push(env.DB.prepare(`INSERT INTO egg_matching_locks(account_id,resource_id,group_id,trade_id,status)
        SELECT json_extract(value,'$.accountId'),json_extract(value,'$.resourceId'),?,json_extract(value,'$.tradeId'),json_extract(value,'$.status') FROM json_each(?)
        WHERE EXISTS(SELECT 1 FROM egg_matching_groups WHERE group_id=? AND mutation_id=?)
        ON CONFLICT(account_id,resource_id) DO UPDATE SET status=excluded.status
        WHERE egg_matching_locks.group_id=excluded.group_id AND egg_matching_locks.trade_id=excluded.trade_id`).bind(groupId,JSON.stringify(lockRows),groupId,mutation));
      statements.push(env.DB.prepare(`INSERT INTO egg_matching_locks(account_id,resource_id,group_id,trade_id,status)
        SELECT NULL,json_extract(value,'$.resourceId'),?,json_extract(value,'$.tradeId'),json_extract(value,'$.status') FROM json_each(?)
        WHERE EXISTS(SELECT 1 FROM egg_matching_groups WHERE group_id=? AND mutation_id=?) AND NOT EXISTS(
          SELECT 1 FROM egg_matching_locks l WHERE l.account_id=json_extract(value,'$.accountId') AND l.resource_id=json_extract(value,'$.resourceId') AND l.group_id=? AND l.trade_id=json_extract(value,'$.tradeId'))`).bind(groupId,JSON.stringify(lockRows),groupId,mutation,groupId));
    }
    if (reminder) statements.push(reminder);
    if (exchangeNotification) statements.push(exchangeNotification);
    const result = await env.DB.batch(statements);
    if (!result[0].meta.changes) {
      // CAS 落空 = 读和写之间又被别人写了一次；回带最新 version，客户端不用再补拉（R2）。
      const latest = await readState(env.DB, groupId);
      return revisionConflict(origin, '小组数据已变化或成员权限失效，请刷新', latest.version);
    }
    // 2026-12-23 M3：需求发布/编辑/撤回/成交后，增量同步「到货/降价提醒」订阅表。
    // 订阅表只是提醒旁路；同步失败（例如迁移尚未执行）不得回滚已落库的需求变更。
    try {
      await syncDemandWatches(env.DB, groupId, current.state.demands, next.demands, now);
    } catch (error) {
      console.error('demand-watch sync:', error);
    }
    if (patchMode) {
      const changes = visiblePatchChanges(current.state, next, accountId, members);
      return respondEggPatch(env.DB, origin, groupId, accountId, members, next, version, current.version, changes);
    }
    const visible = visibleState(next, accountId, members);
    return okJson(origin, { version, state: {...visible,reminders:await readReminderStatus(env.DB,groupId,visible)} });
  } catch (error) {
    if (error instanceof EggBusinessError) return failCode(origin, 400, 'INVALID_ACTION', error.message);
    const message = error instanceof Error ? error.message : '操作失败';
    if (/constraint|UNIQUE|NOT NULL/i.test(message)) return failCode(origin, 409, 'STOCK_TAKEN', '蛋或亲本已被其他任务占用，请刷新');
    if (/no such table|SQLITE|D1_ERROR/i.test(message)) {
      console.error('egg-matching storage:', error);
      return failCode(origin, 503, 'STORAGE_UNAVAILABLE', '换蛋服务暂不可用，请稍后重试');
    }
    console.error('egg-matching internal:', error);
    return failCode(origin, 500, 'INTERNAL_ERROR', '操作失败，请稍后重试');
  }
}
