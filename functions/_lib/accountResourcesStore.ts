import { isCanonicalMotherAccountKey } from '../../src/shared/motherGroups';

/**
 * 资源归账号 · Step 0「影子写」（2026-11-28）
 *
 * 本轮只做一件事：**旧表写成功之后，把「账号级投影」镜像进新表**。
 * 读路径一律不动（`mother_group_accounts` 仍是唯一读取来源），所以用户看不到任何变化。
 *
 * 为什么镜像的是「投影」而不是「这次发布的号」：
 * 账号级模型里，一个 UID 只该有一行（`account_resources.game_account_key` 是主键）。
 * 而旧模型是「每人 × 每组 × 每个号」一行，同一份数据可能在多个组里各有一份。要保证
 * Step 1 切读时拿到的东西与「此刻重跑一遍回填」完全一致，就必须按同一套排序
 * （视图 `account_resource_projection`，实现见 functions/schema.sql）取胜出者。
 *
 * 所以本模块的做法是：
 *   1. 本次发布涉及的号 = 「发布前该组已有的号」∪「本次带上的号」（由调用方读出）；
 *   2. 用视图选出这些号的胜出行；
 *   3. 胜出的 upsert 进 `account_resources`，没胜出的从新表删掉（旧表里已经没了）；
 *   4. 顺带维护该账号的信封 `account_resource_state`。
 *
 * 这样影子表**自愈**：即使某次影子写失败、或建表前就有人发布过，下一次同一账号的任何
 * 发布都会把这些号重新校准到正确值。
 *
 * 硬约束：
 * - 绝不抛错影响发布（影子写失败只打日志，对账脚本负责发现）；
 * - 绝不写 `mother_group_accounts`（旧表归原逻辑所有）；
 * - 只处理母本资源；种公摘要（`collection_group_stud_accounts`）不在本轮范围。
 */

/** 影子写要落的两张表 + 一个视图，出错时的日志里点名用。 */
export const SHADOW_TABLES = {
  resources: 'account_resources',
  state: 'account_resource_state',
  projection: 'account_resource_projection',
} as const;

/** 发布时「这次改动可能影响到的号」。空数组 = 无事可做。 */
export function touchedKeysOf(
  previousKeys: readonly string[],
  incomingKeys: readonly string[],
): string[] {
  const all = new Set<string>();
  for (const key of [...previousKeys, ...incomingKeys]) {
    // 只认规范键：旧库里可能有早期 `name:<账号名>` 的行，它们永远不该进新表
    if (isCanonicalMotherAccountKey(key)) all.add(key);
  }
  return [...all].sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
}

/** 新表里该删掉的号 = 本次涉及、但投影里已经没有的（该号在所有组都撤回了）。 */
export function staleShadowKeys(
  touchedKeys: readonly string[],
  projectedKeys: ReadonlySet<string>,
): string[] {
  return touchedKeys.filter((key) => !projectedKeys.has(key));
}

/**
 * `criteriaId` → 目标模式。
 *
 * 模式已经编进 criteriaId（`motherResourceCriteriaIdOf()`，见 src/shared/motherGroups.ts），
 * 这里只做反推，给信封的 `mode` 列用。旧库里绝大多数是 `all-mothers-v4-perfect`。
 */
export function modeOfCriteriaId(criteriaId: string): 'single' | 'perfect' | 'medal' {
  if (/-single$/.test(criteriaId)) return 'single';
  return /-medal$/.test(criteriaId) ? 'medal' : 'perfect';
}

export interface MirrorInput {
  /** 本次发布发生在哪个组（只用于日志与留底列 `source_group_id`）。 */
  groupId: string;
  /** 发布者的工具箱账号 id（影子行的 owner）。 */
  accountId: string;
  /** 服务器时间；停止共享时为 null。 */
  publishedAt: number | null;
  criteriaId: string;
  catalogVersion: string;
  /** 发布**之前**该组已有的号（调用方要在写旧表前读出）。 */
  previousKeys: readonly string[];
  /** 本次发布带上的号。 */
  incomingKeys: readonly string[];
  /** 写新表用的时间戳，默认取 `publishedAt`（测试里可注入）。 */
  updatedAt?: number;
}

interface ProjectionRow {
  game_account_key: string;
  owner_account_id: string;
  account_name: string;
  source_exported_at: string;
  egg_game_ids: string;
  lines_json: string | null;
  group_id: string;
  published_at: number;
}

const PROJECTION_SELECT = `SELECT game_account_key, owner_account_id, account_name, source_exported_at,
       egg_game_ids, lines_json, group_id, published_at
  FROM ${SHADOW_TABLES.projection}`;

const UPSERT_RESOURCE = `INSERT INTO ${SHADOW_TABLES.resources}
  (game_account_key, owner_account_id, account_name, source_exported_at,
   egg_game_ids, lines_json, source_group_id, source_published_at, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (game_account_key) DO UPDATE SET
  owner_account_id   = excluded.owner_account_id,
  account_name       = excluded.account_name,
  source_exported_at = excluded.source_exported_at,
  egg_game_ids       = excluded.egg_game_ids,
  lines_json         = excluded.lines_json,
  source_group_id    = excluded.source_group_id,
  source_published_at= excluded.source_published_at,
  updated_at         = excluded.updated_at`;

const DELETE_RESOURCES = `DELETE FROM ${SHADOW_TABLES.resources}
 WHERE game_account_key IN (`;

/**
 * 信封：新建时 revision=1；已存在则 revision+1。
 * `sharing_enabled` 只在建行时写默认值，更新时不动（Step 1 的「暂停共享」由它维护）。
 */
const UPSERT_STATE = `INSERT INTO ${SHADOW_TABLES.state}
  (account_id, revision, schema_version, criteria_id, catalog_version, mode,
   published_at, sharing_enabled, updated_at)
VALUES (?, 1, 1, ?, ?, ?, ?, 1, ?)
ON CONFLICT (account_id) DO UPDATE SET
  revision        = ${SHADOW_TABLES.state}.revision + 1,
  schema_version  = excluded.schema_version,
  criteria_id     = excluded.criteria_id,
  catalog_version = excluded.catalog_version,
  mode            = excluded.mode,
  published_at    = excluded.published_at,
  updated_at      = excluded.updated_at`;

/**
 * 把本次发布涉及的号镜像成「账号级投影」。
 *
 * **永不抛错**：影子写是 Step 0 的旁路，失败只记日志；发现不一致靠
 * `node scripts/reconcile-account-resources.mjs`。
 */
export async function mirrorAccountResources(
  db: D1Database,
  input: MirrorInput,
): Promise<void> {
  const keys = touchedKeysOf(input.previousKeys, input.incomingKeys);
  if (keys.length === 0) return;

  try {
    const placeholders = keys.map(() => '?').join(', ');
    const projected = await db
      .prepare(`${PROJECTION_SELECT} WHERE game_account_key IN (${placeholders})`)
      .bind(...keys)
      .all<ProjectionRow>();
    const rows = projected.results ?? [];
    const projectedKeys = new Set(rows.map((row) => row.game_account_key));
    const stale = staleShadowKeys(keys, projectedKeys);
    const updatedAt = input.updatedAt ?? input.publishedAt ?? Date.now();

    const statements: D1PreparedStatement[] = rows.map((row) =>
      db
        .prepare(UPSERT_RESOURCE)
        .bind(
          row.game_account_key,
          row.owner_account_id,
          row.account_name,
          row.source_exported_at,
          row.egg_game_ids,
          row.lines_json,
          row.group_id,
          row.published_at,
          updatedAt,
        ),
    );

    if (stale.length > 0) {
      statements.push(
        db
          .prepare(`${DELETE_RESOURCES}${stale.map(() => '?').join(', ')})`)
          .bind(...stale),
      );
    }

    statements.push(
      db
        .prepare(UPSERT_STATE)
        .bind(
          input.accountId,
          input.criteriaId,
          input.catalogVersion,
          modeOfCriteriaId(input.criteriaId),
          input.publishedAt,
          updatedAt,
        ),
    );

    await db.batch(statements);
  } catch (error) {
    // 建表前部署到线上、D1 短暂不可用、视图缺失……都走这里。
    // 绝不让旁路影响用户发布：旧表已经写成功了。
    console.error(
      `[account-resources] 影子写失败（不影响发布，用 reconcile-account-resources 复核）：` +
        `group=${input.groupId} account=${input.accountId} keys=${keys.length}`,
      error,
    );
  }
}
