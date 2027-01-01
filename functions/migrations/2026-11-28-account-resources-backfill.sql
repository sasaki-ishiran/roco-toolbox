-- 资源归账号 · Step 0 数据回填（2026-11-28）
--
-- 做什么：把旧的「每人 × 每组 × 每个游戏 UID 一行」投影成「账号级一份」，落进
--         account_resources / account_resource_state；被淘汰的那些行原样写进
--         resource_migration_drops（只给回滚与核对看，不参与业务读）。
--
-- 执行顺序（见 docs/迁移-资源归账号-Step0-2026-11-28.md）：
--   建表 → 开双写 → 跑本文件 → 对账
--   npx wrangler d1 execute roco-toolbox-db --remote --file functions/migrations/2026-11-28-account-resources-backfill.sql
--
-- 为什么「双写在前、回填在后」是安全的：本文件所有写入都是 ON CONFLICT DO NOTHING，
-- 只补缺、不覆盖。双写写入的行来自最近一次真实发布，一定比回填算出来的旧数据新，必须以它为准。
--
-- 可重复执行：第二次是 no-op（已有行不覆盖，drops 有主键去重）。
--
-- 判据（与 docs/方案-资源归账号-2026-11-28.md §3.1 一致，实现集中在视图 account_resource_projection）：
--   ① 同一 owner 多版本 → source_exported_at 最大
--   ② 跨 owner → published_at 最大（最近发布者胜出）
--   ③ 完全平局 → group_id 字典序最小
--   键不规范的旧行不在视图里（视图只收 uid:<正整数>），它们只进 resource_migration_drops。

-- ① 投影里的胜出者 → 账号级资源行
INSERT INTO account_resources
  (game_account_key, owner_account_id, account_name, source_exported_at,
   egg_game_ids, lines_json, source_group_id, source_published_at, updated_at)
SELECT p.game_account_key,
       p.owner_account_id,
       p.account_name,
       p.source_exported_at,
       p.egg_game_ids,
       p.lines_json,
       p.group_id,
       p.published_at,
       CAST(strftime('%s', 'now') AS INTEGER) * 1000
  FROM account_resource_projection p
 WHERE p.owner_account_id IN (SELECT id FROM accounts)
ON CONFLICT (game_account_key) DO NOTHING;

-- ② 键不规范的旧行（例如早期 name:<账号名>）→ 不迁移，留底并标明原因
INSERT INTO resource_migration_drops
  (game_account_key, kept_account_id, dropped_account_id, dropped_group_id,
   source_exported_at, published_at, reason, created_at)
SELECT a.game_account_key,
       NULL,
       a.member_account_id,
       a.group_id,
       a.source_exported_at,
       COALESCE(m.published_at, 0),
       'invalid-key',
       CAST(strftime('%s', 'now') AS INTEGER) * 1000
  FROM mother_group_accounts a
  JOIN mother_group_members m
    ON m.group_id = a.group_id AND m.account_id = a.member_account_id
 WHERE NOT (a.game_account_key GLOB 'uid:[1-9]*'
            AND SUBSTR(a.game_account_key, 5) NOT GLOB '*[^0-9]*')
ON CONFLICT DO NOTHING;

-- ③ 键规范、但没被投影选中的旧行 → 留底（同 owner 的旧版本 / 被更晚发布者抢走的）
INSERT INTO resource_migration_drops
  (game_account_key, kept_account_id, dropped_account_id, dropped_group_id,
   source_exported_at, published_at, reason, created_at)
SELECT c.game_account_key,
       (SELECT p.owner_account_id
          FROM account_resource_projection p
         WHERE p.game_account_key = c.game_account_key),
       c.member_account_id,
       c.group_id,
       c.source_exported_at,
       COALESCE(m.published_at, 0),
       CASE
         WHEN EXISTS (SELECT 1
                        FROM account_resource_projection p2
                       WHERE p2.game_account_key = c.game_account_key
                         AND p2.owner_account_id = c.member_account_id)
         THEN 'older-version'
         ELSE 'other-owner'
       END,
       CAST(strftime('%s', 'now') AS INTEGER) * 1000
  FROM mother_group_accounts c
  JOIN mother_group_members m
    ON m.group_id = c.group_id AND m.account_id = c.member_account_id
 WHERE c.game_account_key GLOB 'uid:[1-9]*'
   AND SUBSTR(c.game_account_key, 5) NOT GLOB '*[^0-9]*'
   AND NOT EXISTS (SELECT 1
                     FROM account_resource_projection p3
                    WHERE p3.game_account_key = c.game_account_key
                      AND p3.group_id = c.group_id
                      AND p3.owner_account_id = c.member_account_id)
ON CONFLICT DO NOTHING;

-- ④ 账号级信封：口径取该账号「最后一次发布」的那一行（最近published_at），版本号取成员行最大值
WITH latest_member AS (
  SELECT m.account_id,
         m.criteria_id,
         m.catalog_version,
         m.published_at,
         ROW_NUMBER() OVER (
           PARTITION BY m.account_id
           ORDER BY COALESCE(m.published_at, 0) DESC, m.group_id ASC
         ) AS rn
    FROM mother_group_members m
   WHERE m.published_at IS NOT NULL
)
INSERT INTO account_resource_state
  (account_id, revision, schema_version, criteria_id, catalog_version, mode,
   published_at, sharing_enabled, updated_at)
SELECT r.owner_account_id,
       COALESCE((SELECT MAX(m2.resource_revision)
                   FROM mother_group_members m2
                  WHERE m2.account_id = r.owner_account_id), 0),
       1,
       COALESCE(lm.criteria_id, 'all-mothers-v4-perfect'),
       COALESCE(lm.catalog_version, ''),
       CASE WHEN COALESCE(lm.criteria_id, '') LIKE '%-single%' THEN 'single'
            WHEN COALESCE(lm.criteria_id, '') LIKE '%-medal%' THEN 'medal'
            ELSE 'perfect' END,
       lm.published_at,
       1,
       CAST(strftime('%s', 'now') AS INTEGER) * 1000
  FROM (SELECT DISTINCT owner_account_id FROM account_resources) r
  LEFT JOIN latest_member lm
    ON lm.account_id = r.owner_account_id AND lm.rn = 1
 WHERE r.owner_account_id IN (SELECT id FROM accounts)
ON CONFLICT (account_id) DO NOTHING;

-- ⑤ 有资源行、但一次都没发布成功的账号（published_at 全空）→ 也要有信封，口径按默认
INSERT INTO account_resource_state
  (account_id, revision, schema_version, criteria_id, catalog_version, mode,
   published_at, sharing_enabled, updated_at)
SELECT r.owner_account_id,
       0,
       1,
       'all-mothers-v4-perfect',
       '',
       'perfect',
       NULL,
       1,
       CAST(strftime('%s', 'now') AS INTEGER) * 1000
  FROM (SELECT DISTINCT owner_account_id FROM account_resources) r
 WHERE r.owner_account_id IN (SELECT id FROM accounts)
   AND NOT EXISTS (SELECT 1 FROM account_resource_state s WHERE s.account_id = r.owner_account_id)
ON CONFLICT DO NOTHING;
