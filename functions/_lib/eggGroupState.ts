/**
 * 鸡蛋换蛋小组状态存取层（2026-12-18，S31）。
 *
 * 为什么拆表：`egg_matching_groups.state_json` 原先是一整份 `EggWorkflowState`，
 * 2208 颗蛋占 1,224,265 B，D1 单行硬限 2,000,000 B。现在：
 * - `state_json` 只存轻量 meta（demands / trades / lines / birthLog / ...），不再有 `eggs`；
 * - 每颗蛋一行 `egg_matching_group_eggs(group_id, account_id, egg_id, ord, data_json)`；
 * - 本文件是所有读写 `state_json` / egg 子表的唯一入口，保留 `version` 乐观锁与 mutation_id 围栏。
 *
 * 并发语义：
 * - 写前读 version；meta UPDATE 带 `WHERE version = ?`，CAS 落空时整批不生效（子表语句用
 *   mutation_id 围栏），调用方按原来的 4 次上限重读重试。
 * - 子表按「旧/新状态 diff」只写变化的蛋；`ord` 保留原数组顺序，新蛋追加在末尾。
 * - 单行 `state_json` 与单颗蛋 data_json 都有 1,900,000 B 容量保护（保留 S32 的新上限口径）。
 */
import { emptyEggWorkflow, type EggWorkflowState, type WorkflowEgg } from '../../src/shared/eggWorkflow';
import { EGG_STATE_MAX_BYTES, StockCapacityError } from './eggStateCapacity';
import { newId } from './util';

export const EGG_GROUP_STATE_MAX_BYTES = EGG_STATE_MAX_BYTES;
export const EGG_GROUP_STATE_SAVE_ATTEMPTS = 4;
/** 兼容旧命名：容量异常就是 S32 hotfix 的 StockCapacityError。 */
export { StockCapacityError as EggGroupStateCapacityError };

/** 子表写入语句分块：每块 50 颗，避免单条 JSON 参数过大。 */
const EGG_WRITE_CHUNK = 50;
/** IN 查询分块：D1 单条语句绑定参数上限 100。 */
const GROUP_ID_CHUNK = 90;

export interface EggGroupStateRecord {
  version: number;
  mutationId: string;
  updatedAt: number;
  state: EggWorkflowState;
  /**
   * eggRowKey(egg) → 写入前的原始 data_json + ord。
   * 写回时用快照做 diff：`applyEggAction` 会原地改 state.eggs，只有快照还保留旧值。
   */
  eggSnapshots: Map<string, EggRowSnapshot>;
}

export interface EggRowSnapshot {
  dataJson: string;
  ord: number;
}

interface MetaRow {
  group_id?: string;
  version: number;
  state_json: string;
  mutation_id: string | null;
  updated_at: number;
}

interface EggRow {
  group_id?: string;
  account_id: string;
  egg_id: string;
  ord: number;
  data_json: string;
}

export const eggRowKey = (egg: Pick<WorkflowEgg, 'accountId' | 'id'>): string =>
  JSON.stringify([egg.accountId, egg.id]);

const jsonBytes = (value: string): number => new TextEncoder().encode(value).byteLength;

const parseMeta = (raw: string): Partial<EggWorkflowState> => {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Partial<EggWorkflowState>
      : {};
  } catch {
    // 空 / 非法 state：按空 meta 读，不让一个坏行把整个小组锁死。
    return {};
  }
};

const parseEgg = (raw: string): WorkflowEgg | null => {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as WorkflowEgg
      : null;
  } catch {
    return null;
  }
};

/** meta 序列化：明确去掉 eggs，避免新写回时又把大数组塞回 state_json。 */
export function serializeEggStateMeta(state: EggWorkflowState): string {
  const meta: Record<string, unknown> = { ...state };
  delete meta.eggs;
  return JSON.stringify(meta);
}

function stateFromParsed(
  parsed: Partial<EggWorkflowState>,
  eggs: readonly WorkflowEgg[],
  withEggs: boolean,
): EggWorkflowState {
  // emptyEggWorkflow 兜住缺失的数组/对象字段（空 state 也能读）。
  return { ...emptyEggWorkflow(), ...parsed, eggs: withEggs ? [...eggs] : [] } as EggWorkflowState;
}

/** 旧结构：`state_json` 里还有 `$.eggs`（未迁移/回滚/恢复备份）。 */
const legacyEggsOf = (parsed: Partial<EggWorkflowState>): WorkflowEgg[] => {
  if (!Array.isArray(parsed.eggs)) return [];
  return parsed.eggs.filter((value): value is WorkflowEgg =>
    !!value && typeof value === 'object' && !Array.isArray(value));
};

/**
 * 把子表蛋和 meta 里的旧蛋合并成读到的 eggs。
 *
 * 关键（RV-124）：旧结构下 meta 的 `$.eggs` **没有子表行**，这些蛋的
 * `eggSnapshots` 必须为空 —— 保存时才会按「新蛋」全量 upsert 到子表；
 * 否则 plan 会把它们当成「已存在且未变」跳过，同时 meta 又被删掉 `$.eggs`，蛋就丢了。
 *
 * 如果子表已经有行（部分迁移/两边共存），以子表为准；meta 里多出来、子表没有的蛋
 * 也补进读取结果（无快照 → 下次保存会落子表），避免任何 `$.eggs` 残留被静默丢掉。
 */
const mergeLoadedEggs = (
  withEggs: boolean,
  childRowCount: number,
  childEggs: WorkflowEgg[],
  childSnapshots: Map<string, EggRowSnapshot>,
  legacyEggs: WorkflowEgg[],
): { eggs: WorkflowEgg[]; eggSnapshots: Map<string, EggRowSnapshot> } => {
  if (!withEggs) return { eggs: [], eggSnapshots: new Map() };
  if (legacyEggs.length === 0) return { eggs: childEggs, eggSnapshots: childSnapshots };
  if (childRowCount === 0) return { eggs: [...legacyEggs], eggSnapshots: new Map() };
  const eggs = [...childEggs];
  const seen = new Set(childSnapshots.keys());
  for (const egg of legacyEggs) {
    const key = eggRowKey(egg);
    if (seen.has(key)) continue;
    seen.add(key);
    eggs.push(egg);
  }
  return { eggs, eggSnapshots: childSnapshots };
};

const eggRowsToState = (rows: readonly EggRow[], withEggs: boolean): {
  eggs: WorkflowEgg[];
  eggSnapshots: Map<string, EggRowSnapshot>;
} => {
  const eggs: WorkflowEgg[] = [];
  const eggSnapshots = new Map<string, EggRowSnapshot>();
  if (!withEggs) return { eggs, eggSnapshots };
  for (const row of rows) {
    const egg = parseEgg(row.data_json);
    if (!egg) continue;
    eggs.push(egg);
    eggSnapshots.set(eggRowKey(egg), { dataJson: row.data_json, ord: row.ord });
  }
  return { eggs, eggSnapshots };
};

export interface LoadGroupStateOptions {
  /** false = 只读 meta（trades / demands / lines 等），不查子表；默认 true。 */
  includeEggs?: boolean;
}

export async function loadGroupState(
  db: D1Database,
  groupId: string,
  options: LoadGroupStateOptions = {},
): Promise<EggGroupStateRecord | null> {
  const row = await db
    .prepare('SELECT version, state_json, mutation_id, updated_at FROM egg_matching_groups WHERE group_id = ?')
    .bind(groupId)
    .first<MetaRow>();
  if (!row) return null;
  const withEggs = options.includeEggs !== false;
  let rows: EggRow[] = [];
  if (withEggs) {
    const result = await db
      .prepare(
        `SELECT account_id, egg_id, ord, data_json
           FROM egg_matching_group_eggs
          WHERE group_id = ?
          ORDER BY ord ASC, account_id ASC, egg_id ASC`,
      )
      .bind(groupId)
      .all<EggRow>();
    rows = result.results;
  }
  const { eggs: childEggs, eggSnapshots: childSnapshots } = eggRowsToState(rows, withEggs);
  const parsed = parseMeta(row.state_json);
  const merged = mergeLoadedEggs(
    withEggs,
    rows.length,
    childEggs,
    childSnapshots,
    legacyEggsOf(parsed),
  );
  const state = stateFromParsed(parsed, merged.eggs, withEggs);
  return {
    version: row.version,
    mutationId: row.mutation_id ?? '',
    updatedAt: row.updated_at,
    state,
    eggSnapshots: merged.eggSnapshots,
  };
}

/** 批量读（tick / claim 一次读多个小组）：meta 一条 SQL，蛋一条 SQL，避免 N+1。 */
export async function loadGroupStates(
  db: D1Database,
  groupIds?: readonly string[],
  options: LoadGroupStateOptions = {},
): Promise<Map<string, EggGroupStateRecord>> {
  const ids = groupIds ? [...new Set(groupIds)] : null;
  if (ids && ids.length === 0) return new Map();
  const withEggs = options.includeEggs !== false;
  const metaRows: MetaRow[] = [];
  const eggRows: EggRow[] = [];

  if (!ids) {
    const result = await db
      .prepare('SELECT group_id, version, state_json, mutation_id, updated_at FROM egg_matching_groups')
      .all<MetaRow>();
    metaRows.push(...result.results);
  } else {
    for (let index = 0; index < ids.length; index += GROUP_ID_CHUNK) {
      const chunk = ids.slice(index, index + GROUP_ID_CHUNK);
      const placeholders = chunk.map(() => '?').join(',');
      const result = await db
        .prepare(
          `SELECT group_id, version, state_json, mutation_id, updated_at
             FROM egg_matching_groups WHERE group_id IN (${placeholders})`,
        )
        .bind(...chunk)
        .all<MetaRow>();
      metaRows.push(...result.results);
    }
  }
  if (!metaRows.length) return new Map();

  if (withEggs) {
    if (!ids) {
      const result = await db
        .prepare(
          `SELECT group_id, account_id, egg_id, ord, data_json
             FROM egg_matching_group_eggs
            ORDER BY group_id ASC, ord ASC, account_id ASC, egg_id ASC`,
        )
        .all<EggRow>();
      eggRows.push(...result.results);
    } else {
      const foundIds = [...new Set(metaRows.map((row) => row.group_id ?? ''))].filter(Boolean);
      for (let index = 0; index < foundIds.length; index += GROUP_ID_CHUNK) {
        const chunk = foundIds.slice(index, index + GROUP_ID_CHUNK);
        const placeholders = chunk.map(() => '?').join(',');
        const result = await db
          .prepare(
            `SELECT group_id, account_id, egg_id, ord, data_json
               FROM egg_matching_group_eggs
              WHERE group_id IN (${placeholders})
              ORDER BY group_id ASC, ord ASC, account_id ASC, egg_id ASC`,
          )
          .bind(...chunk)
          .all<EggRow>();
        eggRows.push(...result.results);
      }
    }
  }

  const eggsByGroup = new Map<string, EggRow[]>();
  for (const row of eggRows) {
    const groupId = row.group_id ?? '';
    const list = eggsByGroup.get(groupId) ?? [];
    list.push(row);
    eggsByGroup.set(groupId, list);
  }
  const result = new Map<string, EggGroupStateRecord>();
  for (const row of metaRows) {
    const groupId = row.group_id ?? '';
    const groupRows = eggsByGroup.get(groupId) ?? [];
    const parsed = parseMeta(row.state_json);
    const withRows = eggRowsToState(groupRows, withEggs);
    const merged = mergeLoadedEggs(
      withEggs,
      groupRows.length,
      withRows.eggs,
      withRows.eggSnapshots,
      legacyEggsOf(parsed),
    );
    const state = stateFromParsed(parsed, merged.eggs, withEggs);
    result.set(groupId, {
      version: row.version,
      mutationId: row.mutation_id ?? '',
      updatedAt: row.updated_at,
      state,
      eggSnapshots: merged.eggSnapshots,
    });
  }
  return result;
}

export type VisibleGroupStateRecord =
  | {
    kind: 'raw';
    version: number;
    mutationId: string;
    updatedAt: number;
    /** 轻量 meta（eggs 为空）；原始可见蛋 JSON 在 rawEggs，不在这里 parse。 */
    state: EggWorkflowState;
    rawEggs: string[];
  }
  | {
    /** 旧结构 meta 仍有 $.eggs：回退完整旧路径，保持旧合并/去重语义。 */
    kind: 'full';
    version: number;
    mutationId: string;
    updatedAt: number;
    state: EggWorkflowState;
    eggSnapshots: Map<string, EggRowSnapshot>;
  };

/**
 * GET 可见集 SQL：
 * - 仅 D1/SQLite 侧过滤（invalid JSON 先由 CASE 短路，不会让坏行把查询打炸）；
 * - 本人账号全部蛋（不要求 member 集合，和旧 visibleState 的 e.accountId===accountId 一致）；
 * - 其他成员仅 listed truthy（旧 JS 真值语义，非只认布尔 true）+ status==='available'；
 * - 非成员永不因 listed 泄露。
 */
const visibleEggCondition = (alias: string): string => {
  const col = (name: string): string => `${alias}.${name}`;
  return `${col('group_id')} = ?
     AND CASE WHEN json_valid(${col('data_json')}) THEN
       json_type(${col('data_json')}) = 'object'
       AND (
         (
           json_type(${col('data_json')}, '$.accountId') = 'text'
           AND json_extract(${col('data_json')}, '$.accountId') = ?
         )
         OR (
           json_type(${col('data_json')}, '$.accountId') = 'text'
           AND json_extract(${col('data_json')}, '$.accountId') IN (SELECT value FROM json_each(?))
           AND json_type(${col('data_json')}, '$.status') = 'text'
           AND json_extract(${col('data_json')}, '$.status') = 'available'
           AND CASE json_type(${col('data_json')}, '$.listed')
             WHEN 'true' THEN 1
             WHEN 'false' THEN 0
             WHEN 'null' THEN 0
             WHEN 'integer' THEN CASE WHEN json_extract(${col('data_json')}, '$.listed') <> 0 THEN 1 ELSE 0 END
             WHEN 'real' THEN CASE WHEN json_extract(${col('data_json')}, '$.listed') <> 0 THEN 1 ELSE 0 END
             WHEN 'text' THEN CASE WHEN length(json_extract(${col('data_json')}, '$.listed')) > 0 THEN 1 ELSE 0 END
             WHEN 'array' THEN 1
             WHEN 'object' THEN 1
             ELSE 0
           END = 1
         )
       )
     ELSE 0 END`;
};

const visibleEggRowsQuery = `
  SELECT e.data_json AS data_json
    FROM egg_matching_group_eggs e
   WHERE ${visibleEggCondition('e')}
   ORDER BY e.ord ASC, e.account_id ASC, e.egg_id ASC`;

/** 只返回可见蛋行的原始 data_json（不 parse、不 stringify 往返）。 */
export async function loadVisibleEggDataJsons(
  db: D1Database,
  groupId: string,
  accountId: string,
  members: ReadonlySet<string>,
): Promise<string[]> {
  const rows = await db
    .prepare(visibleEggRowsQuery)
    .bind(groupId, accountId, JSON.stringify([...members]))
    .all<{ data_json: string }>();
  return rows.results.map((row) => row.data_json);
}

/** GET 轻读入口：meta（无蛋）+ 仅可见蛋原始 JSON；旧结构 meta 有 $.eggs 时回退完整读。 */
export async function loadVisibleGroupState(
  db: D1Database,
  groupId: string,
  accountId: string,
  members: ReadonlySet<string>,
): Promise<VisibleGroupStateRecord | null> {
  const row = await db
    .prepare('SELECT version, state_json, mutation_id, updated_at FROM egg_matching_groups WHERE group_id = ?')
    .bind(groupId)
    .first<MetaRow>();
  if (!row) return null;
  const parsed = parseMeta(row.state_json);
  if (legacyEggsOf(parsed).length > 0) {
    const full = await loadGroupState(db, groupId);
    if (!full) return null;
    return {
      kind: 'full',
      version: full.version,
      mutationId: full.mutationId,
      updatedAt: full.updatedAt,
      state: full.state,
      eggSnapshots: full.eggSnapshots,
    };
  }
  const rawEggs = await loadVisibleEggDataJsons(db, groupId, accountId, members);
  return {
    kind: 'raw',
    version: row.version,
    mutationId: row.mutation_id ?? '',
    updatedAt: row.updated_at,
    state: stateFromParsed(parsed, [], true),
    rawEggs,
  };
}

/** 轻量 meta 读：正常/已拆表 meta 只返回 meta 行（不查蛋子表）；旧结构仍含 $.eggs 时回退完整读。 */
export type VisibleGroupMetaRecord =
  | {
    kind: 'meta';
    version: number;
    mutationId: string;
    updatedAt: number;
    /** meta 字段 + eggs=[]（蛋数据不在 meta 路径里读取）。 */
    state: EggWorkflowState;
  }
  | {
    kind: 'full';
    version: number;
    mutationId: string;
    updatedAt: number;
    state: EggWorkflowState;
  };

export async function loadVisibleGroupMeta(
  db: D1Database,
  groupId: string,
): Promise<VisibleGroupMetaRecord | null> {
  const row = await db
    .prepare('SELECT version, state_json, mutation_id, updated_at FROM egg_matching_groups WHERE group_id = ?')
    .bind(groupId)
    .first<MetaRow>();
  if (!row) return null;
  const parsed = parseMeta(row.state_json);
  if (legacyEggsOf(parsed).length > 0) {
    const full = await loadGroupState(db, groupId);
    if (!full) return null;
    return {
      kind: 'full',
      version: full.version,
      mutationId: full.mutationId,
      updatedAt: full.updatedAt,
      state: full.state,
    };
  }
  return {
    kind: 'meta',
    version: row.version,
    mutationId: row.mutation_id ?? '',
    updatedAt: row.updated_at,
    state: stateFromParsed(parsed, [], true),
  };
}

/** 当前 viewer 可见蛋总数（SQL 聚合，不把蛋行读进 Worker JS）。 */
export async function countVisibleEggs(
  db: D1Database,
  groupId: string,
  accountId: string,
  members: ReadonlySet<string>,
): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM egg_matching_group_eggs e WHERE ${visibleEggCondition('e')}`)
    .bind(groupId, accountId, JSON.stringify([...members]))
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

export interface VisibleEggPageRow {
  dataJson: string;
  ord: number;
  accountId: string;
  eggId: string;
}

export interface VisibleEggPageResult {
  version: number;
  /** 至多 options.limit 行；顺序 ord, account_id, egg_id。 */
  rows: VisibleEggPageRow[];
  hasMore: boolean;
  /** >0 = 旧结构 meta 仍含 $.eggs（需调用方走完整状态兜底分页）。 */
  legacyEggCount: number;
}

/**
 * keyset 分页：单条 SQL 同时读 g.version 与该页可见蛋（同一 SQLite 语句快照内自洽）；
 * 可见性谓词与 loadVisibleEggDataJsons 完全一致；内部 limit+1 判断是否还有下一页。
 * 返回 null = 小组还没有 egg_matching_groups 行（未迁移/未初始化）。
 */
export async function readVisibleEggPage(
  db: D1Database,
  groupId: string,
  accountId: string,
  members: ReadonlySet<string>,
  options: {
    limit: number;
    cursor?: { ord: number; accountId: string; eggId: string } | null;
  },
): Promise<VisibleEggPageResult | null> {
  const cursor = options.cursor ?? null;
  const cursorClause = cursor
    ? ` AND (e.ord > ? OR (e.ord = ? AND (e.account_id > ? OR (e.account_id = ? AND e.egg_id > ?))))`
    : '';
  const legacyExpr = `CASE WHEN json_valid(g.state_json) THEN
      CASE WHEN json_type(g.state_json, '$.eggs') = 'array' THEN json_array_length(g.state_json, '$.eggs') ELSE 0 END
    ELSE 0 END`;
  const bindings: unknown[] = [groupId, accountId, JSON.stringify([...members])];
  if (cursor) bindings.push(cursor.ord, cursor.ord, cursor.accountId, cursor.accountId, cursor.eggId);
  bindings.push(groupId, options.limit + 1);
  const result = await db
    .prepare(
      `SELECT g.version AS version, ${legacyExpr} AS legacy_eggs,
              e.data_json AS data_json, e.account_id AS account_id, e.egg_id AS egg_id, e.ord AS ord
         FROM egg_matching_groups g
         LEFT JOIN egg_matching_group_eggs e
           ON e.group_id = g.group_id
          AND ${visibleEggCondition('e')}${cursorClause}
        WHERE g.group_id = ?
        ORDER BY e.ord ASC, e.account_id ASC, e.egg_id ASC
        LIMIT ?`,
    )
    .bind(...bindings)
    .all<{
      version: number;
      legacy_eggs: number;
      data_json: string | null;
      account_id: string | null;
      egg_id: string | null;
      ord: number | null;
    }>();
  if (!result.results.length) return null;
  const first = result.results[0];
  const rows: VisibleEggPageRow[] = [];
  for (const row of result.results) {
    if (row.data_json === null || row.data_json === undefined) continue;
    rows.push({
      dataJson: row.data_json,
      ord: Number(row.ord),
      accountId: String(row.account_id),
      eggId: String(row.egg_id),
    });
  }
  const hasMore = rows.length > options.limit;
  return {
    version: Number(first.version),
    rows: hasMore ? rows.slice(0, options.limit) : rows,
    hasMore,
    legacyEggCount: Number(first.legacy_eggs ?? 0),
  };
}

export type ActorStockStateRecord =
  | {
    kind: 'light';
    version: number;
    mutationId: string;
    updatedAt: number;
    /** meta（无蛋）+ 仅 actor 该 gameAccountKey 的已有蛋行。 */
    state: EggWorkflowState;
    eggSnapshots: Map<string, EggRowSnapshot>;
    maxOrd: number;
  }
  | {
    /** 旧 meta 含 $.eggs 或 ord 异常重复：回退完整旧路径，保持逐字行为。 */
    kind: 'full';
    record: EggGroupStateRecord;
  };

/**
 * stock-sync / stock-backfill 的轻量写前读：
 * meta（不读全部蛋）+ 仅 actor 该 gameAccountKey 中本次可能改动/接手的蛋行 + 组内 MAX(ord) 聚合。
 * selective 读面：incoming id 行 + complete 侧旧行 + autoListStock 可能改动的候选行。
 * 异常（旧结构 meta $.eggs / 重复 ord）返回 full 让调用方走旧路径兜底。
 */
export async function loadActorStockState(
  db: D1Database,
  groupId: string,
  accountId: string,
  gameAccountKey: string,
  options?: {
    /** 只读这些 incoming id 对应的旧行（另加下面可被规则改到的候选行）。 */
    eggIds?: readonly string[];
    /** stock-sync 的 complete 侧：旧行可能被标 missing/删除，需纳入工作集。 */
    completion?: { complete: boolean; homeComplete: boolean };
    /** 纳入 autoListStock 可能改动的候选行（autoListEligible=true 等前置条件）。 */
    autoListCandidates?: boolean;
  },
): Promise<ActorStockStateRecord | null> {
  const meta = await db
    .prepare('SELECT version, state_json, mutation_id, updated_at FROM egg_matching_groups WHERE group_id = ?')
    .bind(groupId)
    .first<MetaRow>();
  if (!meta) return null;
  const parsed = parseMeta(meta.state_json);
  if (legacyEggsOf(parsed).length > 0) {
    const full = await loadGroupState(db, groupId);
    return full ? { kind: 'full', record: full } : null;
  }
  const selective = options !== undefined;
  const rowNeeded: string[] = [];
  if (!selective) {
    rowNeeded.push('1 = 1');
  } else {
    rowNeeded.push("json_extract(data_json, '$.id') IN (SELECT value FROM json_each(?))");
    if (options.completion?.complete) {
      rowNeeded.push("CASE WHEN json_extract(data_json, '$.location') = 'home' THEN 0 ELSE 1 END = 1");
    }
    if (options.completion?.homeComplete) {
      rowNeeded.push("json_extract(data_json, '$.location') = 'home'");
    }
    if (options.autoListCandidates) {
      // autoListStock 的前置条件（真值语义与 JS 一致）：autoListEligible===true、
      // location=bag、listed/listingOptOut/missingFromCapture 都为 JS falsy。
      const jsFalsy = (field: string): string => `CASE json_type(data_json, '$.${field}')
        WHEN 'integer' THEN CASE WHEN json_extract(data_json, '$.${field}') = 0 THEN 1 ELSE 0 END
        WHEN 'real' THEN CASE WHEN json_extract(data_json, '$.${field}') = 0 THEN 1 ELSE 0 END
        WHEN 'text' THEN CASE WHEN length(json_extract(data_json, '$.${field}')) = 0 THEN 1 ELSE 0 END
        WHEN 'false' THEN 1
        WHEN 'null' THEN 1
        ELSE 0
      END = 1 OR json_type(data_json, '$.${field}') IS NULL`;
      rowNeeded.push(`(
        json_type(data_json, '$.autoListEligible') = 'true'
        AND COALESCE(json_extract(data_json, '$.location'), 'bag') = 'bag'
        AND (${jsFalsy('listed')})
        AND (${jsFalsy('listingOptOut')})
        AND (${jsFalsy('missingFromCapture')})
      )`);
    }
  }
  const eggIdParam = selective ? JSON.stringify(options.eggIds ?? []) : null;
  const rowBindings: unknown[] = selective
    ? [groupId, accountId, gameAccountKey, eggIdParam]
    : [groupId, accountId, gameAccountKey];
  const [rowsResult, agg] = await Promise.all([
    db
      .prepare(
        `SELECT account_id, egg_id, ord, data_json
           FROM egg_matching_group_eggs
          WHERE group_id = ?
            AND CASE WHEN json_valid(data_json) THEN
              json_type(data_json) = 'object'
              AND json_type(data_json, '$.accountId') = 'text'
              AND json_extract(data_json, '$.accountId') = ?
              AND json_type(data_json, '$.gameAccountKey') = 'text'
              AND json_extract(data_json, '$.gameAccountKey') = ?
              AND (${rowNeeded.join(' OR ')})
            ELSE 0 END
          ORDER BY ord ASC, account_id ASC, egg_id ASC`,
      )
      .bind(...rowBindings)
      .all<EggRow>(),
    db
      .prepare(
        `SELECT MAX(ord) AS max_ord, COUNT(*) AS n, COUNT(DISTINCT ord) AS unique_ords
           FROM egg_matching_group_eggs
          WHERE group_id = ?
            AND CASE WHEN json_valid(data_json) THEN json_type(data_json) = 'object' ELSE 0 END`,
      )
      .bind(groupId)
      .first<{ max_ord: number | null; n: number; unique_ords: number }>(),
  ]);
  const total = Number(agg?.n ?? 0);
  const unique = Number(agg?.unique_ords ?? 0);
  if (total !== unique) {
    const full = await loadGroupState(db, groupId);
    return full ? { kind: 'full', record: full } : null;
  }
  const loaded = eggRowsToState(rowsResult.results, true);
  const state = stateFromParsed(parsed, loaded.eggs, true);
  return {
    kind: 'light',
    version: meta.version,
    mutationId: meta.mutation_id ?? '',
    updatedAt: meta.updated_at,
    state,
    eggSnapshots: loaded.eggSnapshots,
    maxOrd: agg?.max_ord == null ? -1 : Number(agg.max_ord),
  };
}

interface EggUpsertRow {
  egg: WorkflowEgg;
  json: string;
  ord: number;
}

function eggUpsertStatements(
  db: D1Database,
  groupId: string,
  mutationId: string,
  rows: readonly EggUpsertRow[],
): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];
  for (let index = 0; index < rows.length; index += EGG_WRITE_CHUNK) {
    const chunk = rows.slice(index, index + EGG_WRITE_CHUNK);
    const payload = chunk.map((row) => ({
      a: row.egg.accountId,
      i: row.egg.id,
      o: row.ord,
      d: row.json,
    }));
    statements.push(
      db
        .prepare(
          `INSERT INTO egg_matching_group_eggs (group_id, account_id, egg_id, ord, data_json)
           SELECT ?, json_extract(value, '$.a'), json_extract(value, '$.i'),
                  CAST(json_extract(value, '$.o') AS INTEGER), json_extract(value, '$.d')
             FROM json_each(?)
            WHERE EXISTS (SELECT 1 FROM egg_matching_groups WHERE group_id = ? AND mutation_id = ?)
           ON CONFLICT(group_id, account_id, egg_id) DO UPDATE SET
             ord = excluded.ord,
             data_json = excluded.data_json`,
        )
        .bind(groupId, JSON.stringify(payload), groupId, mutationId),
    );
  }
  return statements;
}

function eggDeleteStatements(
  db: D1Database,
  groupId: string,
  mutationId: string,
  keys: readonly { accountId: string; eggId: string }[],
): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];
  for (let index = 0; index < keys.length; index += EGG_WRITE_CHUNK) {
    const chunk = keys.slice(index, index + EGG_WRITE_CHUNK);
    statements.push(
      db
        .prepare(
          `DELETE FROM egg_matching_group_eggs
            WHERE group_id = ?
              AND EXISTS (
                SELECT 1 FROM json_each(?) item
                 WHERE json_extract(item.value, '$.a') = egg_matching_group_eggs.account_id
                   AND json_extract(item.value, '$.i') = egg_matching_group_eggs.egg_id
              )
              AND EXISTS (SELECT 1 FROM egg_matching_groups WHERE group_id = ? AND mutation_id = ?)`,
        )
        .bind(
          groupId,
          JSON.stringify(chunk.map((key) => ({ a: key.accountId, i: key.eggId }))),
          groupId,
          mutationId,
        ),
    );
  }
  return statements;
}

export interface GroupStateSaveInput {
  groupId: string;
  expectedVersion: number;
  /** 上一次 load 的蛋快照（applyEggAction 会原地改 state.eggs，必须用快照做旧值）。 */
  previousSnapshots: ReadonlyMap<string, EggRowSnapshot>;
  nextState: EggWorkflowState;
  now: number;
  mutationId?: string;
  /** 传了就给 meta UPDATE 加成员校验（与原有写入口一致）。 */
  membershipAccountId?: string;
}

export interface GroupStateSavePlan {
  mutationId: string;
  version: number;
  metaBytes: number;
  statements: D1PreparedStatement[];
  upsertedEggs: number;
  deletedEggs: number;
}

/**
 * 生成一次状态写回的全部语句：第一条固定是 meta UPDATE（CAS），后面是蛋子表 diff。
 * 需要追加提醒 / 锁表语句的调用方拿 plan.mutationId 给附加语句做围栏。
 */
export function planGroupStateSave(
  db: D1Database,
  input: GroupStateSaveInput,
): GroupStateSavePlan {
  const metaJson = serializeEggStateMeta(input.nextState);
  const metaBytes = jsonBytes(metaJson);
  if (metaBytes > EGG_GROUP_STATE_MAX_BYTES) throw new StockCapacityError();

  const oldMap = new Map<string, { json: string; ord: number }>();
  for (const [key, snapshot] of input.previousSnapshots) {
    oldMap.set(key, { json: snapshot.dataJson, ord: snapshot.ord });
  }
  const nextRows: Array<{ egg: WorkflowEgg; key: string; json: string }> = [];
  const nextKeys: string[] = [];
  const nextMap = new Map<string, { egg: WorkflowEgg; key: string; json: string }>();
  for (const egg of input.nextState.eggs) {
    const json = JSON.stringify(egg);
    if (jsonBytes(json) > EGG_GROUP_STATE_MAX_BYTES) throw new StockCapacityError();
    const key = eggRowKey(egg);
    if (nextMap.has(key)) throw new Error('DUPLICATE_EGG_KEY');
    const row = { egg, key, json };
    nextRows.push(row);
    nextKeys.push(key);
    nextMap.set(key, row);
  }

  const oldOrder = [...oldMap.entries()]
    .sort((a, b) => a[1].ord - b[1].ord || a[0].localeCompare(b[0]))
    .map(([key]) => key);
  const oldKeysInNext = oldOrder.filter((key) => nextMap.has(key));
  const nextExistingKeys = nextKeys.filter((key) => oldMap.has(key));
  const orderPreserved = oldKeysInNext.length === nextExistingKeys.length
    && oldKeysInNext.every((key, index) => key === nextExistingKeys[index]);
  const existingOrds = nextExistingKeys.map((key) => oldMap.get(key)!.ord);
  let increasing = true;
  for (let index = 1; index < existingOrds.length; index += 1) {
    if (existingOrds[index] <= existingOrds[index - 1]) { increasing = false; break; }
  }
  const newKeys = nextKeys.filter((key) => !oldMap.has(key));
  const lastExistingIndex = nextKeys.reduce((last, key, index) => oldMap.has(key) ? index : last, -1);
  const firstNewIndex = nextKeys.findIndex((key) => !oldMap.has(key));
  const appendOnly = orderPreserved
    && increasing
    && (newKeys.length === 0 || firstNewIndex > lastExistingIndex);
  const maxOldOrd = Math.max(
    -1,
    ...[...oldMap.values()].map((item) => item.ord),
  );
  const nextOrds = new Map<string, number>();
  if (appendOnly) {
    for (const key of nextExistingKeys) nextOrds.set(key, oldMap.get(key)!.ord);
    let ord = maxOldOrd + 1;
    for (const key of newKeys) nextOrds.set(key, ord++);
  } else {
    nextKeys.forEach((key, index) => nextOrds.set(key, index));
  }

  const upserts: EggUpsertRow[] = [];
  for (const row of nextRows) {
    const old = oldMap.get(row.key);
    const ord = nextOrds.get(row.key) ?? 0;
    if (!old || old.json !== row.json || old.ord !== ord) {
      upserts.push({ egg: row.egg, json: row.json, ord });
    }
  }
  const deletes = oldOrder
    .filter((key) => !nextMap.has(key))
    .map((key) => {
      const [accountId, eggId] = JSON.parse(key) as [string, string];
      return { accountId, eggId };
    });

  const mutationId = input.mutationId ?? newId();
  const version = input.expectedVersion + 1;
  const metaSql = input.membershipAccountId === undefined
    ? `UPDATE egg_matching_groups
          SET state_json = ?, version = ?, mutation_id = ?, updated_at = ?
        WHERE group_id = ? AND version = ?`
    : `UPDATE egg_matching_groups
          SET state_json = ?, version = ?, mutation_id = ?, updated_at = ?
        WHERE group_id = ? AND version = ?
          AND EXISTS (SELECT 1 FROM mother_group_members WHERE group_id = ? AND account_id = ?)`;
  const metaStatement = input.membershipAccountId === undefined
    ? db.prepare(metaSql).bind(metaJson, version, mutationId, input.now, input.groupId, input.expectedVersion)
    : db.prepare(metaSql).bind(
      metaJson, version, mutationId, input.now, input.groupId, input.expectedVersion,
      input.groupId, input.membershipAccountId,
    );

  const statements: D1PreparedStatement[] = [metaStatement];
  statements.push(...eggUpsertStatements(db, input.groupId, mutationId, upserts));
  statements.push(...eggDeleteStatements(
    db,
    input.groupId,
    mutationId,
    deletes.map((item) => ({ accountId: item.accountId, eggId: item.eggId })),
  ));
  return {
    mutationId,
    version,
    metaBytes,
    statements,
    upsertedEggs: upserts.length,
    deletedEggs: deletes.length,
  };
}

export interface ActorStockStateSaveInput {
  groupId: string;
  expectedVersion: number;
  /** 写前只读到的 actor 该 gameAccountKey 行快照（key = eggRowKey）。 */
  previousSnapshots: ReadonlyMap<string, EggRowSnapshot>;
  /** 轻路径 apply 后的 state：meta 字段 + 仅 actor 该 key 的蛋（其他账号/角色未加载）。 */
  nextState: EggWorkflowState;
  /** 写入前组内全部蛋行的 MAX(ord)；新追加/迁移到末尾的行从 maxOrd+1 顺序编号。 */
  maxOrd: number;
  /**
   * 旧 key 被本次 accepted 快照接手、必须移出原位置追加到末尾的 key。
   * 若 old key 仍在原位置（保序），不放入此集合，沿用旧 ord 以免无意义改写。
   */
  appendedKeys?: ReadonlySet<string>;
  /** 本次可能改动内容的 key；未列出的旧行直接跳过 JSON.stringify（内容/ord 均未变）。 */
  touchedKeys?: ReadonlySet<string>;
  now: number;
  mutationId?: string;
  membershipAccountId?: string;
}

/**
 * stock-sync / stock-backfill 的轻量写计划：
 * - meta UPDATE 仍带 `WHERE version=?`（+ 可选成员校验），mutation_id 围栏不变；
 * - 只对 actor 该 key 的变更/新增/删除行生成蛋子表语句；其他账号 / 其他角色行完全不读写；
 * - 保留现有行旧 ord（除非该旧行被 accepted 接手追加到末尾），新行从组内 MAX(ord)+1 追加。
 * 旧 full plan 在被接手行导致顺序变化时会把全组 ord 压成 0..n-1；这只影响未公开的内部 ord，
 * 不影响 load 出来的 eggs 顺序。这里保留无关行 ord 以兑现「不写无关蛋行」。
 */
export function planActorStockStateSave(
  db: D1Database,
  input: ActorStockStateSaveInput,
): GroupStateSavePlan {
  const metaJson = serializeEggStateMeta(input.nextState);
  const metaBytes = jsonBytes(metaJson);
  if (metaBytes > EGG_GROUP_STATE_MAX_BYTES) throw new StockCapacityError();

  const oldMap = new Map<string, EggRowSnapshot>(input.previousSnapshots);
  const appendedKeys = input.appendedKeys ?? new Set<string>();
  const touchedKeys = input.touchedKeys;
  const nextRows: Array<{ egg: WorkflowEgg; key: string; json: string; ord: number }> = [];
  const nextMap = new Map<string, { egg: WorkflowEgg; key: string; json: string; ord: number }>();
  let newOrdinal = 0;
  for (const egg of input.nextState.eggs) {
    const key = eggRowKey(egg);
    if (nextMap.has(key)) throw new Error('DUPLICATE_EGG_KEY');
    const old = oldMap.get(key);
    const append = !old || appendedKeys.has(key);
    const ord = append ? input.maxOrd + 1 + newOrdinal++ : old.ord;
    // 只序列化确实可能改动 / 新增 / 换位的行；未触碰旧行沿用原始 data_json。
    const mustSerialize = !old || append || touchedKeys === undefined || touchedKeys.has(key) || old.ord !== ord;
    let json: string;
    if (mustSerialize) {
      json = JSON.stringify(egg);
      if (jsonBytes(json) > EGG_GROUP_STATE_MAX_BYTES) throw new StockCapacityError();
    } else {
      json = old.dataJson;
    }
    const row = { egg, key, json, ord };
    nextRows.push(row);
    nextMap.set(key, row);
  }

  const upserts: EggUpsertRow[] = [];
  for (const row of nextRows) {
    const old = oldMap.get(row.key);
    const mustSerialize = !old || appendedKeys.has(row.key) || touchedKeys === undefined || touchedKeys.has(row.key) || old.ord !== row.ord;
    if (mustSerialize && (!old || old.dataJson !== row.json || old.ord !== row.ord)) {
      upserts.push({ egg: row.egg, json: row.json, ord: row.ord });
    }
  }
  const oldOrder = [...oldMap.entries()]
    .sort((a, b) => a[1].ord - b[1].ord || a[0].localeCompare(b[0]))
    .map(([key]) => key);
  const deletes = oldOrder
    .filter((key) => !nextMap.has(key))
    .map((key) => {
      const [accountId, eggId] = JSON.parse(key) as [string, string];
      return { accountId, eggId };
    });

  const mutationId = input.mutationId ?? newId();
  const version = input.expectedVersion + 1;
  const metaSql = input.membershipAccountId === undefined
    ? `UPDATE egg_matching_groups
          SET state_json = ?, version = ?, mutation_id = ?, updated_at = ?
        WHERE group_id = ? AND version = ?`
    : `UPDATE egg_matching_groups
          SET state_json = ?, version = ?, mutation_id = ?, updated_at = ?
        WHERE group_id = ? AND version = ?
          AND EXISTS (SELECT 1 FROM mother_group_members WHERE group_id = ? AND account_id = ?)`;
  const metaStatement = input.membershipAccountId === undefined
    ? db.prepare(metaSql).bind(metaJson, version, mutationId, input.now, input.groupId, input.expectedVersion)
    : db.prepare(metaSql).bind(
      metaJson, version, mutationId, input.now, input.groupId, input.expectedVersion,
      input.groupId, input.membershipAccountId,
    );

  const statements: D1PreparedStatement[] = [metaStatement];
  statements.push(...eggUpsertStatements(db, input.groupId, mutationId, upserts));
  statements.push(...eggDeleteStatements(db, input.groupId, mutationId, deletes));
  return {
    mutationId,
    version,
    metaBytes,
    statements,
    upsertedEggs: upserts.length,
    deletedEggs: deletes.length,
  };
}

export interface GroupStateSaveResult {
  saved: boolean;
  version: number;
  mutationId: string;
  metaBytes: number;
  upsertedEggs: number;
  deletedEggs: number;
}

export async function saveGroupState(
  db: D1Database,
  input: GroupStateSaveInput,
): Promise<GroupStateSaveResult> {
  const plan = planGroupStateSave(db, input);
  const result = await db.batch(plan.statements);
  return {
    saved: (result[0]?.meta.changes ?? 0) > 0,
    version: plan.version,
    mutationId: plan.mutationId,
    metaBytes: plan.metaBytes,
    upsertedEggs: plan.upsertedEggs,
    deletedEggs: plan.deletedEggs,
  };
}

export interface CreateGroupStateInput {
  groupId: string;
  state: EggWorkflowState;
  now: number;
  /** 传了才带 legacy revision 围栏（老换蛋表初始化用）。 */
  legacyRevision?: number;
  mutationId?: string;
}

/**
 * 初次建行（老收藏需求表迁移 / 测试）：带 mutation 围栏，冲突时不会写子表。
 * 返回 true = 真的插入了这一行。
 */
export async function createGroupState(
  db: D1Database,
  input: CreateGroupStateInput,
): Promise<boolean> {
  const metaJson = serializeEggStateMeta(input.state);
  if (jsonBytes(metaJson) > EGG_GROUP_STATE_MAX_BYTES) throw new StockCapacityError();
  const mutationId = input.mutationId ?? newId();
  const insert = input.legacyRevision === undefined
    ? db
      .prepare(
        `INSERT INTO egg_matching_groups (group_id, state_json, mutation_id, updated_at)
         VALUES (?, ?, ?, ?) ON CONFLICT(group_id) DO NOTHING`,
      )
      .bind(input.groupId, metaJson, mutationId, input.now)
    : db
      .prepare(
        `INSERT INTO egg_matching_groups (group_id, state_json, mutation_id, updated_at)
         SELECT ?, ?, ?, ?
          WHERE COALESCE((SELECT revision FROM egg_matching_legacy_revisions WHERE group_id = ?), 0) = ?
         ON CONFLICT(group_id) DO NOTHING`,
      )
      .bind(input.groupId, metaJson, mutationId, input.now, input.groupId, input.legacyRevision);

  const statements: D1PreparedStatement[] = [insert];
  const rows: EggUpsertRow[] = [];
  for (const egg of input.state.eggs) {
    const json = JSON.stringify(egg);
    if (jsonBytes(json) > EGG_GROUP_STATE_MAX_BYTES) throw new StockCapacityError();
    rows.push({ egg, json, ord: rows.length });
  }
  statements.push(...eggUpsertStatements(db, input.groupId, mutationId, rows));
  const result = await db.batch(statements);
  return (result[0]?.meta.changes ?? 0) > 0;
}
