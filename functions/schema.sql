-- 洛克工具箱后端表结构（Cloudflare Pages Functions + D1）
--
-- 应用（在仓库根执行，库名见根 wrangler.toml 的 [[d1_databases]]）：
--   npx wrangler d1 execute roco-toolbox-db --remote --file functions/schema.sql
-- 本地预览库：把 --remote 换成 --local
--
-- 全部用 IF NOT EXISTS，可重复执行；表已存在时不会改动线上数据。
--
-- 新库只跑本文件（一次建好全部表），不要再把 functions/migrations/ 里的迁移全跑一遍：
-- 其中 2026-10-27-mother-production-lines.sql 与 2026-10-27-collection-demand-criteria.sql
-- 只能执行一次，重复跑会报 duplicate column / table already exists。
-- 迁移是给「已有数据的旧库」打补丁用的。

-- 账号：用户名 + 密码登录（2026-11-18）。
-- 老账号只有恢复码：recovery_hash 仍然保留，新账号写一个用不到的随机哈希占位。
-- 用户名可空（老账号未设置），username_lower 用于大小写不敏感的唯一性判断。
CREATE TABLE IF NOT EXISTS accounts (
  id             TEXT PRIMARY KEY,      -- crypto.randomUUID()
  created_at     INTEGER NOT NULL,
  last_seen_at   INTEGER NOT NULL,
  recovery_hash  TEXT NOT NULL,         -- 老账号：sha256(标准化后的恢复码)；新账号：随机占位
  label          TEXT,                  -- 用户自填备注，可空
  username       TEXT,                  -- 登录用户名，3-16 位字母/数字/下划线/中文
  username_lower TEXT,                  -- 小写后的用户名（唯一索引用它）
  password_hash  TEXT                   -- pbkdf2$迭代次数$盐$哈希
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_username_lower
  ON accounts (username_lower) WHERE username_lower IS NOT NULL;

-- 会话令牌：明文不落库，只存 SHA-256
CREATE TABLE IF NOT EXISTS tokens (
  token_hash   TEXT PRIMARY KEY,
  account_id   TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tokens_account ON tokens (account_id);

-- 设备：匿名 deviceId（前端随机生成）→ 用于「设备数 / 同账号几台设备」统计
CREATE TABLE IF NOT EXISTS devices (
  device_id     TEXT PRIMARY KEY,
  account_id    TEXT,
  first_seen_at INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_devices_account ON devices (account_id);

-- 云同步快照：一个账号一行，整份全量覆盖
-- account_id 为主键 → PUT 里的 `ON CONFLICT(account_id)` 与条件更新（乐观锁）都依赖它
CREATE TABLE IF NOT EXISTS snapshots (
  account_id TEXT PRIMARY KEY,
  version    INTEGER NOT NULL DEFAULT 0,  -- 乐观锁版本号，每次成功写入 +1
  updated_at INTEGER NOT NULL,
  device_id  TEXT,
  payload    TEXT NOT NULL,               -- gzip + base64 的整份快照
  bytes      INTEGER NOT NULL
);

-- 匿名埋点：只记事件名与少量参数，不记精灵内容
CREATE TABLE IF NOT EXISTS events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id   TEXT NOT NULL,
  account_id  TEXT,
  name        TEXT NOT NULL,
  props       TEXT,
  app_version TEXT,
  platform    TEXT,
  client_ts   INTEGER NOT NULL,
  server_ts   INTEGER NOT NULL
);
-- /api/stats 的按天聚合、留存 CTE 都按 server_ts 过滤
CREATE INDEX IF NOT EXISTS idx_events_server_ts ON events (server_ts);
CREATE INDEX IF NOT EXISTS idx_events_account_server_ts ON events (account_id, server_ts);
CREATE INDEX IF NOT EXISTS idx_events_device ON events (device_id);
CREATE INDEX IF NOT EXISTS idx_events_name ON events (name);

-- 固定窗口限流计数（见 _lib/util.ts 的 rateLimit）：按 bucket 复用同一行，
-- 行数上限 = 不同 bucket 数（IP / deviceId），不会无限增长
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket       TEXT PRIMARY KEY,   -- 形如 'register:1.2.3.4' / 'event:<deviceId>'
  window_start INTEGER NOT NULL,   -- 当前窗口起点（毫秒）
  count        INTEGER NOT NULL    -- 本窗口内已放行次数
);

-- >>> mother-groups (2026-10-23)
-- 多人母本资源共享：小组 / 组成员 / 成员共享的游戏账号。
-- 增量文件 functions/migrations/2026-10-23-mother-groups.sql 必须与本区块定义一致
-- （tools/test/verify-mother-groups-schema.mjs 会逐列比较）。

-- 小组：组主负责重置邀请码和解散；邀请码只存 SHA-256，明文只在创建/重置时返回一次
CREATE TABLE IF NOT EXISTS mother_groups (
  id               TEXT PRIMARY KEY,
  owner_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  invite_hash      TEXT NOT NULL UNIQUE,
  created_at       INTEGER NOT NULL
);

-- 组成员：资源版本留在成员行；write_token 由服务端每次写入生成，永不接受客户端传值
CREATE TABLE IF NOT EXISTS mother_group_members (
  group_id          TEXT NOT NULL REFERENCES mother_groups(id) ON DELETE CASCADE,
  account_id        TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  display_name      TEXT NOT NULL,
  joined_at         INTEGER NOT NULL,
  resource_revision INTEGER NOT NULL DEFAULT 0,
  published_at      INTEGER,
  catalog_version   TEXT,
  criteria_id       TEXT,
  write_token       TEXT,
  PRIMARY KEY (group_id, account_id)
);
-- 跨设备发现「我加入的组」
CREATE INDEX IF NOT EXISTS idx_mother_group_members_account
  ON mother_group_members (account_id, group_id);

-- 成员共享的游戏账号：同一游戏 UID 在一个组内只归一位成员
CREATE TABLE IF NOT EXISTS mother_group_accounts (
  group_id          TEXT NOT NULL,
  game_account_key  TEXT NOT NULL,
  member_account_id TEXT NOT NULL,
  account_name      TEXT NOT NULL,
  source_exported_at TEXT NOT NULL,
  egg_game_ids      TEXT NOT NULL,
  -- 同账号产线（2026-10-27）：JSON 数组；NULL = 旧摘要没带（未知）
  lines_json        TEXT,
  PRIMARY KEY (group_id, game_account_key),
  FOREIGN KEY (group_id, member_account_id)
    REFERENCES mother_group_members (group_id, account_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_mother_group_accounts_member
  ON mother_group_accounts (group_id, member_account_id);
-- <<< mother-groups (2026-10-23)

-- >>> account-resources (2026-11-28)
-- 资源归账号（Step 0：只建表 + 影子写，旧表仍是唯一读取来源）。
-- 方案：docs/方案-资源归账号-2026-11-28.md；执行步骤：docs/迁移-资源归账号-Step0-2026-11-28.md
-- 增量文件 functions/migrations/2026-11-28-account-resources.sql 必须与本区块一致
-- （tools/test/verify-mother-groups-schema.mjs 会逐列比较）。
--
-- 唯一一处不用 IF NOT EXISTS：SQLite 的 CREATE VIEW 不支持它，所以视图用 DROP + CREATE，
-- 仍然可重复执行（表与索引照旧用 IF NOT EXISTS）。

-- 资源本体：一个游戏 UID 全局只归一个账号（「一个 UID 不能同时属于两个账号」就靠这个主键）
CREATE TABLE IF NOT EXISTS account_resources (
  game_account_key    TEXT PRIMARY KEY,  -- 规范形式 uid:<正整数>（见 src/shared/motherGroups.ts）
  owner_account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  account_name        TEXT NOT NULL,
  source_exported_at  TEXT NOT NULL,     -- 这份游戏数据本身的导出时间（新旧判据）
  egg_game_ids        TEXT NOT NULL,     -- 达标母本蛋血脉 ID（JSON，升序）
  lines_json          TEXT,              -- 产线（JSON）；NULL = 旧摘要没带（未知）
  -- 以下两列只为「影子写 / 回填 / 对账」能复现同一套排序而留，不参与业务读取（Step 1 后可删）
  source_group_id     TEXT,              -- 这一行来自哪个组的发布
  source_published_at INTEGER,           -- 那次发布的成员级 published_at（毫秒）
  updated_at          INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_account_resources_owner
  ON account_resources (owner_account_id);

-- 账号级信封：整份资源的版本与口径，外加「要不要共享出去」
CREATE TABLE IF NOT EXISTS account_resource_state (
  account_id      TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  revision        INTEGER NOT NULL DEFAULT 0,   -- 每次写入 +1（客户端判新鲜度用）
  schema_version  INTEGER NOT NULL DEFAULT 1,
  criteria_id     TEXT NOT NULL,                -- 由用户自己的模式算出
  catalog_version TEXT NOT NULL,
  mode            TEXT NOT NULL,                -- 'perfect' | 'medal'
  published_at    INTEGER,
  sharing_enabled INTEGER NOT NULL DEFAULT 1,   -- 1 = 组里能看到；0 = 所有组都看不到
  updated_at      INTEGER NOT NULL
);

-- 旧的按组数据（mother_group_accounts）→ 账号级「应有一份」的唯一排序口径。
-- 回填 SQL、影子写、对账脚本都只认这个视图，避免三处各写一份排序规则。
-- 排序规则（与 docs/方案-资源归账号-2026-11-28.md §3.1 一致）：
--   ① 同一个 owner 的多个版本 → source_exported_at 最大（数据最新）
--   ② 跨 owner → published_at 最大（最近发布者胜出）
--   ③ 完全平局按 group_id 字典序最小，保证任何一次执行结果都一样
-- 键不规范的旧行（早期 `name:<账号名>`）**不进视图**：它们永远不能进新表，
-- 由回填写进 resource_migration_drops 留底（reason='invalid-key'）。
DROP VIEW IF EXISTS account_resource_projection;
CREATE VIEW account_resource_projection AS
WITH owner_best AS (
  SELECT a.game_account_key,
         a.member_account_id AS owner_account_id,
         a.account_name,
         a.source_exported_at,
         a.egg_game_ids,
         a.lines_json,
         a.group_id,
         COALESCE(m.published_at, 0) AS published_at,
         ROW_NUMBER() OVER (
           PARTITION BY a.game_account_key, a.member_account_id
           ORDER BY a.source_exported_at DESC, COALESCE(m.published_at, 0) DESC, a.group_id ASC
         ) AS owner_rank
    FROM mother_group_accounts a
    JOIN mother_group_members m
      ON m.group_id = a.group_id AND m.account_id = a.member_account_id
   WHERE LENGTH(a.game_account_key) > 4
     AND SUBSTR(a.game_account_key, 1, 4) = 'uid:'
     AND SUBSTR(a.game_account_key, 5) NOT GLOB '*[^0-9]*'
     AND SUBSTR(a.game_account_key, 5) NOT GLOB '0*'
)
SELECT game_account_key, owner_account_id, account_name, source_exported_at,
       egg_game_ids, lines_json, group_id, published_at
  FROM (
    SELECT owner_best.*,
           ROW_NUMBER() OVER (
             PARTITION BY game_account_key
             ORDER BY published_at DESC, source_exported_at DESC, group_id ASC
           ) AS key_rank
      FROM owner_best
     WHERE owner_rank = 1
  )
 WHERE key_rank = 1;

-- 迁移留底：只给回滚与核对用，不参与业务读
CREATE TABLE IF NOT EXISTS resource_migration_drops (
  game_account_key   TEXT NOT NULL,
  -- NULL = 这一行没有可归属的账号（键不是 uid:<正整数>，例如旧版本的 name:<账号名>）
  kept_account_id    TEXT,
  dropped_account_id TEXT NOT NULL,
  dropped_group_id   TEXT NOT NULL,
  source_exported_at TEXT NOT NULL,
  published_at       INTEGER,
  reason             TEXT NOT NULL,   -- 'other-owner' | 'older-version' | 'invalid-key'
  created_at         INTEGER NOT NULL,
  PRIMARY KEY (game_account_key, dropped_group_id, dropped_account_id)
);
-- <<< account-resources (2026-11-28)

-- >>> collection-groups (2026-10-25)
-- 小组收集二期：组类型 / 组目标 / 种公摘要 / 认领任务。
-- 增量文件 functions/migrations/2026-10-25-collection-groups.sql 必须与本区块一致
-- （tools/test/verify-mother-groups-schema.mjs 会逐列比较）。
--
-- 刻意不改 mother_groups 表：SQLite 的 ADD COLUMN 不能 IF NOT EXISTS，改旧表会让
-- 增量迁移不可重复执行。旧组没有 configs 行时按「母本组 + 默认口径」读取。

-- 组配置：一个组只能有一种类型，创建后不可修改；target_revision 由组长改目标时递增
CREATE TABLE IF NOT EXISTS collection_group_configs (
  group_id        TEXT PRIMARY KEY REFERENCES mother_groups(id) ON DELETE CASCADE,
  group_type      TEXT NOT NULL DEFAULT 'mother',
  target_revision INTEGER NOT NULL DEFAULT 0,
  resource_epoch  INTEGER NOT NULL DEFAULT 0,
  target_json     TEXT NOT NULL DEFAULT '',
  updated_at      INTEGER NOT NULL
);

-- 种公摘要：按游戏账号保存已覆盖 / 可迭代槽位；目标修订不同的摘要视为不可比
CREATE TABLE IF NOT EXISTS collection_group_stud_accounts (
  group_id           TEXT NOT NULL,
  game_account_key   TEXT NOT NULL,
  member_account_id  TEXT NOT NULL,
  account_name       TEXT NOT NULL,
  source_exported_at TEXT NOT NULL,
  target_revision    INTEGER NOT NULL,
  slots_json         TEXT NOT NULL,
  PRIMARY KEY (group_id, game_account_key),
  FOREIGN KEY (group_id, member_account_id)
    REFERENCES mother_group_members (group_id, account_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_collection_group_stud_member
  ON collection_group_stud_accounts (group_id, member_account_id);

-- 认领任务：同一目标修订下每个目标键只有一个未关闭轮次；owner 退出时置空保留历史
CREATE TABLE IF NOT EXISTS collection_group_tasks (
  group_id          TEXT NOT NULL,
  target_revision   INTEGER NOT NULL,
  target_key        TEXT NOT NULL,
  round             INTEGER NOT NULL DEFAULT 0,
  status            TEXT NOT NULL,
  owner_account_id  TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  version           INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  closed_at         INTEGER,
  PRIMARY KEY (group_id, target_revision, target_key, round),
  FOREIGN KEY (group_id) REFERENCES mother_groups (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_collection_group_tasks_owner
  ON collection_group_tasks (group_id, owner_account_id);
-- <<< collection-groups (2026-10-25)

-- >>> collection-demands (2026-10-26)
-- 需求承接：成员发布「我要哪颗蛋 + 哪个性格 + 性别 / 体型 / 声音」，组内其他人可以接单，完成后需求方确认。
-- 一个性格算一条；空字符串统一表示「不挑 / 不限」，不参与匹配。
-- 主键含性别 / 体型 / 声音，同蛋同性格的母、公需求可以并存，发布不会覆盖已接单的行。
-- 增量文件 functions/migrations/2026-10-27-collection-demand-criteria.sql 必须与本区块一致。
-- placed_at（2026-11-08「已上窝」同步服务端）由
-- functions/migrations/2026-11-08-collection-demand-placed-at.sql 单独加列。
CREATE TABLE IF NOT EXISTS collection_group_demands (
  group_id            TEXT NOT NULL,
  demander_account_id TEXT NOT NULL,
  egg_game_id         INTEGER NOT NULL,
  nature              TEXT NOT NULL DEFAULT '',
  gender              TEXT NOT NULL DEFAULT '母',
  body                TEXT NOT NULL DEFAULT '大块头',
  voice               TEXT NOT NULL DEFAULT '+100',
  require_green_nest  INTEGER NOT NULL DEFAULT 0,
  status              TEXT NOT NULL DEFAULT 'open',
  claimer_account_id  TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  -- 认领人标记「已上窝」的时间；NULL = 还没上窝。发布人据此看到「待我确认」
  placed_at           INTEGER,
  -- 上窝用的游戏账号（uid:<gameId>），多账号时便于发布人确认是谁放的；
  -- 别人的视图只展示昵称，不展示这个标识本身
  placed_by_account_key TEXT,
  version             INTEGER NOT NULL DEFAULT 0,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL,
  PRIMARY KEY (group_id, demander_account_id, egg_game_id, nature, gender, body, voice),
  FOREIGN KEY (group_id, demander_account_id)
    REFERENCES mother_group_members (group_id, account_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_collection_group_demands_claimer
  ON collection_group_demands (group_id, claimer_account_id);
-- <<< collection-demands (2026-10-26)

-- >>> collection-demand-completions (2026-10-29)
-- 已完成需求的归档：与成员行解耦，成员退出 / 被移除 / 注销账号都不再删除「已结单」凭据。
-- 需求表只保留 open / claimed；完成时把整行搬到这里，所以同一颗蛋结单后可以再次发布。
-- 增量文件 functions/migrations/2026-10-29-collection-demand-completions.sql 必须与本区块一致。
CREATE TABLE IF NOT EXISTS collection_group_demand_completions (
  group_id            TEXT NOT NULL,
  demander_account_id TEXT NOT NULL,
  claimer_account_id  TEXT NOT NULL,
  egg_game_id         INTEGER NOT NULL,
  nature              TEXT NOT NULL DEFAULT '',
  gender              TEXT NOT NULL DEFAULT '母',
  body                TEXT NOT NULL DEFAULT '大块头',
  voice               TEXT NOT NULL DEFAULT '+100',
  require_green_nest  INTEGER NOT NULL DEFAULT 0,
  created_at          INTEGER NOT NULL,
  completed_at        INTEGER NOT NULL,
  FOREIGN KEY (group_id) REFERENCES mother_groups (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_collection_group_demand_completions_claimer
  ON collection_group_demand_completions (group_id, claimer_account_id);
CREATE INDEX IF NOT EXISTS idx_collection_group_demand_completions_demand
  ON collection_group_demand_completions
    (group_id, demander_account_id, egg_game_id, nature, gender, body, voice);
-- <<< collection-demand-completions (2026-10-29)

-- >>> collection-plans (2026-11-08)
-- 收集计划：组内可见、成员级、按蛋（物种 / 进化链）粗粒度。同一位成员在同一个组里
-- 同一颗蛋只有一条计划，重复导入按 UNIQUE 合并而不是新增。
--
-- status：backlog（想收，默认）/ active（进行中）/ done（已完成）。
--   backlog → active：成员点「开始」，或直接给这条计划发需求（发需求自动进行中）。
--   active → done：成员手动完成，或该蛋关联的需求「全部结单」自动完成（中途撤回不算）。
--   删除 = 物理删除，plan_offers 级联清理。
--
-- 刻意**不存 demand_id**：需求主键是「发布人 + 蛋 + 性格 + 性别 + 体型 + 声音」，
-- 且结单时整行搬进归档表，存 id 会悬空。计划与需求的关联统一按「同组成员 + 同蛋」现算。
--
-- 增量文件 functions/migrations/2026-11-08-collection-plans.sql 必须与本区块一致
-- （tools/test/verify-mother-groups-schema.mjs 会逐列比较）。
CREATE TABLE IF NOT EXISTS collection_plans (
  id                TEXT PRIMARY KEY,
  group_id          TEXT NOT NULL,
  member_account_id TEXT NOT NULL,
  egg_game_id       INTEGER NOT NULL,
  note              TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'backlog',
  version           INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  UNIQUE (group_id, member_account_id, egg_game_id),
  FOREIGN KEY (group_id, member_account_id)
    REFERENCES mother_group_members (group_id, account_id) ON DELETE CASCADE
);
-- 组内广场按「组 + 状态」取成员计划；「我的收集」走 (group_id, member_account_id)
CREATE INDEX IF NOT EXISTS idx_collection_plans_group_status
  ON collection_plans (group_id, status);
CREATE INDEX IF NOT EXISTS idx_collection_plans_member
  ON collection_plans (group_id, member_account_id);

-- 「我能提供」标记：一位成员对一条计划最多一条，可带自由备注。
-- status 预留给后续的「已提供 / 已谢绝」，一期只有 pending（标记即生效）。
CREATE TABLE IF NOT EXISTS plan_offers (
  id               TEXT PRIMARY KEY,
  group_id         TEXT NOT NULL,
  plan_id          TEXT NOT NULL REFERENCES collection_plans (id) ON DELETE CASCADE,
  offer_account_id TEXT NOT NULL,
  note             TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'pending',
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  UNIQUE (plan_id, offer_account_id),
  FOREIGN KEY (group_id, offer_account_id)
    REFERENCES mother_group_members (group_id, account_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_plan_offers_account
  ON plan_offers (group_id, offer_account_id);
-- <<< collection-plans (2026-11-08)

-- >>> egg-matching (2026-11-16)
-- Additive only: legacy demand/history rows are retained as migration evidence.
CREATE TABLE IF NOT EXISTS egg_matching_groups (
  group_id TEXT PRIMARY KEY REFERENCES mother_groups(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 0,
  state_json TEXT NOT NULL,
  mutation_id TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS egg_matching_locks (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL,
  group_id TEXT NOT NULL REFERENCES mother_groups(id) ON DELETE CASCADE,
  trade_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('reserved', 'transferred')),
  PRIMARY KEY (account_id, resource_id)
);
CREATE INDEX IF NOT EXISTS idx_egg_matching_locks_group ON egg_matching_locks(group_id);

CREATE TABLE IF NOT EXISTS egg_matching_parent_reservations (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  game_account_key TEXT NOT NULL,
  mother_id TEXT NOT NULL,
  father_id TEXT NOT NULL,
  green_parent_id TEXT,
  group_id TEXT NOT NULL REFERENCES mother_groups(id) ON DELETE CASCADE,
  trade_id TEXT NOT NULL,
  PRIMARY KEY(account_id,game_account_key,mother_id,father_id)
);
CREATE INDEX IF NOT EXISTS idx_egg_matching_parents_group ON egg_matching_parent_reservations(group_id);
CREATE TRIGGER IF NOT EXISTS egg_matching_parent_capacity
BEFORE INSERT ON egg_matching_parent_reservations
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM egg_matching_parent_reservations p
    WHERE p.account_id=NEW.account_id AND p.game_account_key=NEW.game_account_key AND (
      (NEW.green_parent_id IS NOT NULL AND p.green_parent_id IS NOT NULL AND NEW.green_parent_id<>p.green_parent_id)
      OR ((NEW.mother_id IN(p.mother_id,p.father_id) OR NEW.father_id IN(p.mother_id,p.father_id)) AND (
        (NEW.green_parent_id IS NULL)<>(p.green_parent_id IS NULL)
        OR (NEW.green_parent_id IS NOT NULL AND (
          (NEW.mother_id IN(p.mother_id,p.father_id) AND NEW.mother_id<>NEW.green_parent_id)
          OR (NEW.father_id IN(p.mother_id,p.father_id) AND NEW.father_id<>NEW.green_parent_id)
        ))
      ))
    )
  ) THEN RAISE(ABORT,'parent academy constraint') END;
  SELECT CASE WHEN (
    SELECT COUNT(*) FROM egg_matching_parent_reservations p
    WHERE p.account_id=NEW.account_id AND p.game_account_key=NEW.game_account_key
      AND NEW.mother_id IN(p.mother_id,p.father_id)
  )>=2 OR (
    SELECT COUNT(*) FROM egg_matching_parent_reservations p
    WHERE p.account_id=NEW.account_id AND p.game_account_key=NEW.game_account_key
      AND NEW.father_id IN(p.mother_id,p.father_id)
  )>=2 THEN RAISE(ABORT,'parent capacity constraint') END;
  SELECT CASE WHEN (
    SELECT COUNT(*) FROM (
      SELECT mother_id FROM egg_matching_parent_reservations WHERE account_id=NEW.account_id AND game_account_key=NEW.game_account_key
      UNION SELECT father_id FROM egg_matching_parent_reservations WHERE account_id=NEW.account_id AND game_account_key=NEW.game_account_key
      UNION SELECT NEW.mother_id UNION SELECT NEW.father_id
    )
  )>11 THEN RAISE(ABORT,'parent nest capacity constraint') END;
END;

-- Monotonic legacy revision closes the read/initialize race. New groups are fenced
-- at statement execution, including requests that passed the old HTTP gate earlier.
CREATE TABLE IF NOT EXISTS egg_matching_legacy_revisions (
  group_id TEXT PRIMARY KEY REFERENCES mother_groups(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0
);
CREATE TRIGGER IF NOT EXISTS egg_fence_collection_group_demands_insert
BEFORE INSERT ON collection_group_demands
WHEN EXISTS(SELECT 1 FROM egg_matching_groups WHERE group_id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_group_members WHERE group_id=NEW.group_id)
BEGIN SELECT RAISE(ABORT,'WORKFLOW_UPGRADED'); END;
CREATE TRIGGER IF NOT EXISTS egg_revision_collection_group_demands_insert
AFTER INSERT ON collection_group_demands
BEGIN
  INSERT INTO egg_matching_legacy_revisions(group_id,revision)
    SELECT NEW.group_id,1 WHERE EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
    ON CONFLICT(group_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS egg_fence_collection_group_demands_update
BEFORE UPDATE ON collection_group_demands
WHEN EXISTS(SELECT 1 FROM egg_matching_groups WHERE group_id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_group_members WHERE group_id=NEW.group_id)
BEGIN SELECT RAISE(ABORT,'WORKFLOW_UPGRADED'); END;
CREATE TRIGGER IF NOT EXISTS egg_revision_collection_group_demands_update
AFTER UPDATE ON collection_group_demands
BEGIN
  INSERT INTO egg_matching_legacy_revisions(group_id,revision)
    SELECT NEW.group_id,1 WHERE EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
    ON CONFLICT(group_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS egg_fence_collection_group_demands_delete
BEFORE DELETE ON collection_group_demands
WHEN EXISTS(SELECT 1 FROM egg_matching_groups WHERE group_id=OLD.group_id)
AND EXISTS(SELECT 1 FROM mother_groups WHERE id=OLD.group_id)
AND EXISTS(SELECT 1 FROM mother_group_members WHERE group_id=OLD.group_id AND account_id=OLD.demander_account_id)
BEGIN SELECT RAISE(ABORT,'WORKFLOW_UPGRADED'); END;
CREATE TRIGGER IF NOT EXISTS egg_revision_collection_group_demands_delete
AFTER DELETE ON collection_group_demands
BEGIN
  INSERT INTO egg_matching_legacy_revisions(group_id,revision)
    SELECT OLD.group_id,1 WHERE EXISTS(SELECT 1 FROM mother_groups WHERE id=OLD.group_id)
    ON CONFLICT(group_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS egg_fence_collection_group_demand_completions_insert
BEFORE INSERT ON collection_group_demand_completions
WHEN EXISTS(SELECT 1 FROM egg_matching_groups WHERE group_id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_group_members WHERE group_id=NEW.group_id)
BEGIN SELECT RAISE(ABORT,'WORKFLOW_UPGRADED'); END;
CREATE TRIGGER IF NOT EXISTS egg_revision_collection_group_demand_completions_insert
AFTER INSERT ON collection_group_demand_completions
BEGIN
  INSERT INTO egg_matching_legacy_revisions(group_id,revision)
    SELECT NEW.group_id,1 WHERE EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
    ON CONFLICT(group_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS egg_fence_collection_group_demand_completions_update
BEFORE UPDATE ON collection_group_demand_completions
WHEN EXISTS(SELECT 1 FROM egg_matching_groups WHERE group_id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_group_members WHERE group_id=NEW.group_id)
BEGIN SELECT RAISE(ABORT,'WORKFLOW_UPGRADED'); END;
CREATE TRIGGER IF NOT EXISTS egg_revision_collection_group_demand_completions_update
AFTER UPDATE ON collection_group_demand_completions
BEGIN
  INSERT INTO egg_matching_legacy_revisions(group_id,revision)
    SELECT NEW.group_id,1 WHERE EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
    ON CONFLICT(group_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS egg_fence_collection_group_demand_completions_delete
BEFORE DELETE ON collection_group_demand_completions
WHEN EXISTS(SELECT 1 FROM egg_matching_groups WHERE group_id=OLD.group_id)
AND EXISTS(SELECT 1 FROM mother_groups WHERE id=OLD.group_id)
AND EXISTS(SELECT 1 FROM mother_group_members WHERE group_id=OLD.group_id)
BEGIN SELECT RAISE(ABORT,'WORKFLOW_UPGRADED'); END;
CREATE TRIGGER IF NOT EXISTS egg_revision_collection_group_demand_completions_delete
AFTER DELETE ON collection_group_demand_completions
BEGIN
  INSERT INTO egg_matching_legacy_revisions(group_id,revision)
    SELECT OLD.group_id,1 WHERE EXISTS(SELECT 1 FROM mother_groups WHERE id=OLD.group_id)
    ON CONFLICT(group_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS egg_fence_collection_plans_insert
BEFORE INSERT ON collection_plans
WHEN EXISTS(SELECT 1 FROM egg_matching_groups WHERE group_id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_group_members WHERE group_id=NEW.group_id)
BEGIN SELECT RAISE(ABORT,'WORKFLOW_UPGRADED'); END;
CREATE TRIGGER IF NOT EXISTS egg_revision_collection_plans_insert
AFTER INSERT ON collection_plans
BEGIN
  INSERT INTO egg_matching_legacy_revisions(group_id,revision)
    SELECT NEW.group_id,1 WHERE EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
    ON CONFLICT(group_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS egg_fence_collection_plans_update
BEFORE UPDATE ON collection_plans
WHEN EXISTS(SELECT 1 FROM egg_matching_groups WHERE group_id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_group_members WHERE group_id=NEW.group_id)
BEGIN SELECT RAISE(ABORT,'WORKFLOW_UPGRADED'); END;
CREATE TRIGGER IF NOT EXISTS egg_revision_collection_plans_update
AFTER UPDATE ON collection_plans
BEGIN
  INSERT INTO egg_matching_legacy_revisions(group_id,revision)
    SELECT NEW.group_id,1 WHERE EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
    ON CONFLICT(group_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS egg_fence_collection_plans_delete
BEFORE DELETE ON collection_plans
WHEN EXISTS(SELECT 1 FROM egg_matching_groups WHERE group_id=OLD.group_id)
AND EXISTS(SELECT 1 FROM mother_groups WHERE id=OLD.group_id)
AND EXISTS(SELECT 1 FROM mother_group_members WHERE group_id=OLD.group_id AND account_id=OLD.member_account_id)
BEGIN SELECT RAISE(ABORT,'WORKFLOW_UPGRADED'); END;
CREATE TRIGGER IF NOT EXISTS egg_revision_collection_plans_delete
AFTER DELETE ON collection_plans
BEGIN
  INSERT INTO egg_matching_legacy_revisions(group_id,revision)
    SELECT OLD.group_id,1 WHERE EXISTS(SELECT 1 FROM mother_groups WHERE id=OLD.group_id)
    ON CONFLICT(group_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS egg_fence_plan_offers_insert
BEFORE INSERT ON plan_offers
WHEN EXISTS(SELECT 1 FROM egg_matching_groups WHERE group_id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_group_members WHERE group_id=NEW.group_id)
BEGIN SELECT RAISE(ABORT,'WORKFLOW_UPGRADED'); END;
CREATE TRIGGER IF NOT EXISTS egg_revision_plan_offers_insert
AFTER INSERT ON plan_offers
BEGIN
  INSERT INTO egg_matching_legacy_revisions(group_id,revision)
    SELECT NEW.group_id,1 WHERE EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
    ON CONFLICT(group_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS egg_fence_plan_offers_update
BEFORE UPDATE ON plan_offers
WHEN EXISTS(SELECT 1 FROM egg_matching_groups WHERE group_id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
AND EXISTS(SELECT 1 FROM mother_group_members WHERE group_id=NEW.group_id)
BEGIN SELECT RAISE(ABORT,'WORKFLOW_UPGRADED'); END;
CREATE TRIGGER IF NOT EXISTS egg_revision_plan_offers_update
AFTER UPDATE ON plan_offers
BEGIN
  INSERT INTO egg_matching_legacy_revisions(group_id,revision)
    SELECT NEW.group_id,1 WHERE EXISTS(SELECT 1 FROM mother_groups WHERE id=NEW.group_id)
    ON CONFLICT(group_id) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS egg_fence_plan_offers_delete
BEFORE DELETE ON plan_offers
WHEN EXISTS(SELECT 1 FROM egg_matching_groups WHERE group_id=OLD.group_id)
AND EXISTS(SELECT 1 FROM mother_groups WHERE id=OLD.group_id)
AND EXISTS(SELECT 1 FROM mother_group_members WHERE group_id=OLD.group_id AND account_id=OLD.offer_account_id)
AND EXISTS(SELECT 1 FROM collection_plans WHERE id=OLD.plan_id)
BEGIN SELECT RAISE(ABORT,'WORKFLOW_UPGRADED'); END;
CREATE TRIGGER IF NOT EXISTS egg_revision_plan_offers_delete
AFTER DELETE ON plan_offers
BEGIN
  INSERT INTO egg_matching_legacy_revisions(group_id,revision)
    SELECT OLD.group_id,1 WHERE EXISTS(SELECT 1 FROM mother_groups WHERE id=OLD.group_id)
    ON CONFLICT(group_id) DO UPDATE SET revision=revision+1;
END;
-- <<< egg-matching (2026-11-16)

-- Additive patrol state; historical exchange and legacy records are untouched.
CREATE TABLE IF NOT EXISTS egg_bot_codes (
  group_id TEXT PRIMARY KEY REFERENCES mother_groups(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL, consumed_at INTEGER,
  owner_account_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS egg_bot_bindings (
  group_id TEXT PRIMARY KEY REFERENCES mother_groups(id) ON DELETE CASCADE,
  qq_group_id TEXT NOT NULL, bot_id TEXT NOT NULL, binding_version TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS egg_patrol_cache (
  uid TEXT PRIMARY KEY, next_at INTEGER NOT NULL DEFAULT 0, success_at INTEGER,
  lease_token TEXT NOT NULL DEFAULT '', lease_until INTEGER NOT NULL DEFAULT 0,
  scene_json TEXT, task_keys_json TEXT NOT NULL DEFAULT '[]',
  pending_task_id TEXT, status TEXT NOT NULL DEFAULT 'pending'
);
CREATE TABLE IF NOT EXISTS egg_patrol_quota (
  day TEXT PRIMARY KEY, used INTEGER NOT NULL DEFAULT 0 CHECK(used>=0 AND used<=100)
);
CREATE TABLE IF NOT EXISTS egg_patrol_observations (
  uid TEXT NOT NULL, actor_id TEXT NOT NULL, task_key TEXT NOT NULL,
  group_id TEXT NOT NULL REFERENCES mother_groups(id) ON DELETE CASCADE,
  trade_id TEXT NOT NULL, side TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('placed','produced','ambiguous')),
  observed_at INTEGER NOT NULL, PRIMARY KEY(uid,actor_id,task_key)
);
CREATE INDEX IF NOT EXISTS idx_egg_patrol_observations_task_observed
  ON egg_patrol_observations (task_key, observed_at DESC, status);
-- 提醒节流：同一颗蛋 2 小时内不重复、当天最多 4 次；蛋收走后不再匹配，提醒自然停止
CREATE TABLE IF NOT EXISTS egg_patrol_reminders (
  uid TEXT NOT NULL, actor_id TEXT NOT NULL, task_key TEXT NOT NULL,
  day TEXT NOT NULL, sent_today INTEGER NOT NULL DEFAULT 0, last_sent_at INTEGER NOT NULL,
  PRIMARY KEY(uid,actor_id,task_key)
);
CREATE TABLE IF NOT EXISTS egg_patrol_notifications (
  id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES mother_groups(id) ON DELETE CASCADE,
  binding_version TEXT NOT NULL, trade_id TEXT NOT NULL, side TEXT NOT NULL,
  uid TEXT NOT NULL, actor_id TEXT NOT NULL, payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL, lease_token TEXT NOT NULL DEFAULT '', lease_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, sent_at INTEGER, error_code TEXT
);
CREATE INDEX IF NOT EXISTS idx_egg_patrol_notifications_trade_side
  ON egg_patrol_notifications (trade_id, side, group_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_egg_patrol_notifications_group_side_created
  ON egg_patrol_notifications (group_id, side, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_egg_patrol_notifications_uid_pending
  ON egg_patrol_notifications (uid, side, actor_id)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS egg_patrol_notification_due ON egg_patrol_notifications(status,next_at,lease_until);

-- >>> market (2026-12-07；2026-12-23 market-upgrade)
-- 集市服务端。增量文件 functions/migrations/2026-12-07-market.sql（一期）与
-- functions/migrations/2026-12-23-market-upgrade.sql（升级）必须与本区块一致。
-- 挂单：egg_snapshot 是上架那一刻的蛋资料快照（JSON）；同一颗蛋同时只能有一个 active / ordered 挂单。
-- kind='points' ⇒ price 1..999；kind='free' ⇒ price=0（0 积分免费赠送，类型建好后不可互转）。
CREATE TABLE IF NOT EXISTS market_listings (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  egg_key       TEXT NOT NULL,
  egg_snapshot  TEXT NOT NULL,
  price         INTEGER NOT NULL CHECK(price BETWEEN 0 AND 999),
  kind          TEXT NOT NULL DEFAULT 'points' CHECK(kind IN ('points', 'free')),
  note          TEXT NOT NULL DEFAULT '' CHECK(length(note) <= 80),
  status        TEXT NOT NULL DEFAULT 'active'
                CHECK(status IN ('active', 'ordered', 'sold', 'cancelled')),
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  CHECK((kind = 'points' AND price BETWEEN 1 AND 999) OR (kind = 'free' AND price = 0))
);
CREATE INDEX IF NOT EXISTS idx_market_listings_status_account
  ON market_listings(status, account_id);
CREATE INDEX IF NOT EXISTS idx_market_listings_account_created
  ON market_listings(account_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_market_listings_open_egg
  ON market_listings(egg_key) WHERE status IN ('active', 'ordered');
CREATE INDEX IF NOT EXISTS idx_market_listings_account_kind_status
  ON market_listings(account_id, kind, status);

-- 订单：买家可直接确认（settling → completed），卖家先发货则 settling → shipped → completed。
-- buyer_role / buyer_contact / buyer_note / listing_note 是下单时快照，只随订单详情给买卖双方。
CREATE TABLE IF NOT EXISTS market_orders (
  id                TEXT PRIMARY KEY,
  listing_id        TEXT NOT NULL REFERENCES market_listings(id) ON DELETE CASCADE,
  buyer_account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  seller_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  price             INTEGER NOT NULL CHECK(price BETWEEN 0 AND 999),
  kind              TEXT NOT NULL DEFAULT 'points' CHECK(kind IN ('points', 'free')),
  buyer_role        TEXT NOT NULL DEFAULT '' CHECK(length(buyer_role) <= 30),
  buyer_contact     TEXT NOT NULL DEFAULT '' CHECK(length(buyer_contact) <= 60),
  buyer_note        TEXT NOT NULL DEFAULT '' CHECK(length(buyer_note) <= 100),
  listing_note      TEXT NOT NULL DEFAULT '' CHECK(length(listing_note) <= 80),
  status            TEXT NOT NULL DEFAULT 'settling'
                    CHECK(status IN ('settling', 'shipped', 'completed', 'cancelled')),
  created_at        INTEGER NOT NULL,
  shipped_at        INTEGER,
  remind_count      INTEGER NOT NULL DEFAULT 0,
  completed_at      INTEGER,
  cancelled_at      INTEGER,
  CHECK((kind = 'points' AND price BETWEEN 1 AND 999) OR (kind = 'free' AND price = 0))
);
CREATE INDEX IF NOT EXISTS idx_market_orders_buyer_status
  ON market_orders(buyer_account_id, status);
CREATE INDEX IF NOT EXISTS idx_market_orders_seller_status
  ON market_orders(seller_account_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_market_orders_open_listing
  ON market_orders(listing_id) WHERE status IN ('settling', 'shipped');
CREATE INDEX IF NOT EXISTS idx_market_orders_active_status
  ON market_orders(status, created_at) WHERE status IN ('settling', 'shipped');
CREATE INDEX IF NOT EXISTS idx_market_orders_buyer_kind_status
  ON market_orders(buyer_account_id, kind, status);

-- 评价（仅 completed 付费单的买家可写一次；匿名聚合展示）。
CREATE TABLE IF NOT EXISTS market_ratings (
  order_id          TEXT PRIMARY KEY REFERENCES market_orders(id) ON DELETE CASCADE,
  buyer_account_id  TEXT NOT NULL,
  seller_account_id TEXT NOT NULL,
  rating            TEXT NOT NULL CHECK(rating IN ('good', 'neutral', 'bad')),
  note              TEXT NOT NULL DEFAULT '' CHECK(length(note) <= 60),
  created_at        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_market_ratings_seller
  ON market_ratings(seller_account_id, created_at DESC);

-- 卖家聚合统计：付费成交 / 评价 / 取消 / 免费送出分开记（读接口只查这一行，不扫订单）。
CREATE TABLE IF NOT EXISTS market_seller_stats (
  account_id        TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  completed_count   INTEGER NOT NULL DEFAULT 0,
  rated_count       INTEGER NOT NULL DEFAULT 0,
  good_count        INTEGER NOT NULL DEFAULT 0,
  neutral_count     INTEGER NOT NULL DEFAULT 0,
  bad_count         INTEGER NOT NULL DEFAULT 0,
  cancelled_count   INTEGER NOT NULL DEFAULT 0,
  free_given_count  INTEGER NOT NULL DEFAULT 0,
  updated_at        INTEGER NOT NULL
);

-- 争议（每单最多一条；不改订单四状态 CHECK，UI 用「争议中」叠加显示）。
CREATE TABLE IF NOT EXISTS market_disputes (
  order_id         TEXT PRIMARY KEY REFERENCES market_orders(id) ON DELETE CASCADE,
  opened_by        TEXT NOT NULL,
  reason           TEXT NOT NULL CHECK(reason IN ('not_received', 'wrong_egg', 'other')),
  statement        TEXT NOT NULL DEFAULT '' CHECK(length(statement) <= 200),
  status           TEXT NOT NULL DEFAULT 'open'
                   CHECK(status IN ('open', 'resolved_refund', 'resolved_release')),
  created_at       INTEGER NOT NULL,
  resolved_at      INTEGER,
  resolver         TEXT,
  resolution_note  TEXT
);
CREATE INDEX IF NOT EXISTS idx_market_disputes_status
  ON market_disputes(status, created_at);

-- 近期成交参考：一笔已完成付费单一行，读时按物种 + 近 30 天聚合（不扫订单 JSON）。
CREATE TABLE IF NOT EXISTS market_price_stats (
  order_id      TEXT PRIMARY KEY REFERENCES market_orders(id) ON DELETE CASCADE,
  egg_game_id   INTEGER NOT NULL,
  price         INTEGER NOT NULL CHECK(price > 0),
  completed_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_market_price_stats_egg_time
  ON market_price_stats(egg_game_id, completed_at);
CREATE INDEX IF NOT EXISTS idx_market_price_stats_completed
  ON market_price_stats(completed_at);

-- 卖家自报「现在可交付」（2h 过期）与常在时段；不是系统检测在线。
CREATE TABLE IF NOT EXISTS market_seller_status (
  account_id     TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  available      INTEGER NOT NULL DEFAULT 0 CHECK(available IN (0, 1)),
  expires_at     INTEGER,
  schedule_text  TEXT NOT NULL DEFAULT '' CHECK(length(schedule_text) <= 40),
  updated_at     INTEGER NOT NULL
);

-- 订单备注：卖家快捷交付语，仅本单买卖双方可见。
CREATE TABLE IF NOT EXISTS market_order_notes (
  id                 TEXT PRIMARY KEY,
  order_id           TEXT NOT NULL REFERENCES market_orders(id) ON DELETE CASCADE,
  author_account_id  TEXT NOT NULL,
  body               TEXT NOT NULL CHECK(length(body) <= 80),
  created_at         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_market_order_notes_order
  ON market_order_notes(order_id, created_at);

-- 一次性状态迁移的幂等锚：每个订单每种效果只允许一次（确认/取消/评价/争议裁定）。
CREATE TABLE IF NOT EXISTS market_order_effects (
  id          TEXT PRIMARY KEY,
  order_id    TEXT NOT NULL REFERENCES market_orders(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  UNIQUE(order_id, kind)
);

-- 积分账户：可用 / 结算中；CHECK 保证余额不会被扣成负数。
CREATE TABLE IF NOT EXISTS points_accounts (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  available  INTEGER NOT NULL DEFAULT 0 CHECK(available >= 0),
  settling   INTEGER NOT NULL DEFAULT 0 CHECK(settling >= 0),
  updated_at INTEGER NOT NULL
);

-- 积分流水：只追加；ref_id 对 buy / sell / refund 存订单 id，对 signin 存北京日期。
CREATE TABLE IF NOT EXISTS points_ledger (
  id         TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  delta      INTEGER NOT NULL,
  kind       TEXT NOT NULL CHECK(kind IN ('signin', 'buy', 'sell', 'refund', 'initial')),
  ref_id     TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_points_ledger_account_created
  ON points_ledger(account_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_points_ledger_buy
  ON points_ledger(ref_id) WHERE kind = 'buy';
CREATE UNIQUE INDEX IF NOT EXISTS uniq_points_ledger_sell
  ON points_ledger(ref_id) WHERE kind = 'sell';
CREATE UNIQUE INDEX IF NOT EXISTS uniq_points_ledger_refund
  ON points_ledger(ref_id) WHERE kind = 'refund';
CREATE UNIQUE INDEX IF NOT EXISTS uniq_points_ledger_signin
  ON points_ledger(account_id, ref_id) WHERE kind = 'signin';

CREATE TRIGGER IF NOT EXISTS points_signin_credit
AFTER INSERT ON points_ledger
WHEN NEW.kind = 'signin'
BEGIN
  UPDATE points_accounts
     SET available = available + NEW.delta,
         updated_at = NEW.created_at
   WHERE account_id = NEW.account_id;
END;

-- >>> market-m3 demand alerts (2026-12-23)
-- 换蛋集市 M3（T-20261223-03）：需求到货/降价提醒。additive；与
-- functions/migrations/2026-12-23-market-m3.sql 必须一致（IF NOT EXISTS 可重复执行）。
CREATE TABLE IF NOT EXISTS market_demand_watches (
  demand_id            TEXT PRIMARY KEY,
  group_id             TEXT NOT NULL,
  demander_account_id  TEXT NOT NULL,
  egg_game_id          INTEGER NOT NULL CHECK(egg_game_id > 0),
  natures_json         TEXT NOT NULL DEFAULT '[]',
  body                 TEXT NOT NULL DEFAULT '',
  voice                TEXT NOT NULL DEFAULT '',
  green_nest           INTEGER NOT NULL DEFAULT 0 CHECK(green_nest IN (0, 1)),
  budget_points        INTEGER CHECK(budget_points IS NULL OR budget_points BETWEEN 0 AND 999),
  notify_enabled       INTEGER NOT NULL DEFAULT 0 CHECK(notify_enabled IN (0, 1)),
  active               INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)),
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_market_demand_watches_egg_active
  ON market_demand_watches (egg_game_id, active, notify_enabled);
CREATE INDEX IF NOT EXISTS idx_market_demand_watches_demander
  ON market_demand_watches (demander_account_id, active);

CREATE TABLE IF NOT EXISTS market_demand_alerts (
  id                    TEXT PRIMARY KEY,
  demand_id             TEXT NOT NULL,
  listing_id            TEXT NOT NULL,
  demander_account_id   TEXT NOT NULL,
  egg_game_id           INTEGER NOT NULL,
  price                 INTEGER NOT NULL CHECK(price BETWEEN 0 AND 999),
  price_band            TEXT NOT NULL,
  listing_summary_json  TEXT NOT NULL,
  created_at            INTEGER NOT NULL,
  UNIQUE(demand_id, listing_id, price_band)
);
CREATE INDEX IF NOT EXISTS idx_market_demand_alerts_account_created
  ON market_demand_alerts (demander_account_id, created_at);
CREATE INDEX IF NOT EXISTS idx_market_demand_alerts_listing
  ON market_demand_alerts (listing_id);
-- <<< market-m3 demand alerts (2026-12-23)
-- <<< market (2026-12-07；2026-12-23 market-upgrade)

-- >>> manual-pairs (2026-12-13)
-- 手动配对：同一登录账号 + 角色 + 蛋物种只有一行；deleted_at 非空 = 已删除（保留给跨设备同步）。
CREATE TABLE IF NOT EXISTS manual_pairs (
  id               TEXT PRIMARY KEY,
  account_id       TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  game_account_key TEXT NOT NULL,
  egg_game_id      INTEGER NOT NULL CHECK(egg_game_id > 0),
  mother_pet_id    TEXT NOT NULL,
  father_pet_id    TEXT NOT NULL,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  deleted_at       INTEGER,
  CHECK(mother_pet_id <> father_pet_id),
  CHECK(length(game_account_key) BETWEEN 1 AND 64),
  CHECK(length(mother_pet_id) BETWEEN 1 AND 128),
  CHECK(length(father_pet_id) BETWEEN 1 AND 128)
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_manual_pairs_scope
  ON manual_pairs(account_id, game_account_key, egg_game_id);
CREATE INDEX IF NOT EXISTS idx_manual_pairs_account_updated
  ON manual_pairs(account_id, updated_at DESC);
-- <<< manual-pairs (2026-12-13)

-- >>> egg-state-split (2026-12-18)
-- 每颗蛋一行，按 (group_id, account_id, egg_id) 唯一；ord 保留原 eggs 数组顺序。
-- state_json 只留轻量 meta（demands / trades / lines / birthLog / ...），不再有 eggs。
CREATE TABLE IF NOT EXISTS egg_matching_group_eggs (
  group_id   TEXT NOT NULL REFERENCES egg_matching_groups(group_id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  egg_id     TEXT NOT NULL,
  ord        INTEGER NOT NULL CHECK(ord >= 0),
  data_json  TEXT NOT NULL,
  PRIMARY KEY (group_id, account_id, egg_id)
);
CREATE INDEX IF NOT EXISTS idx_egg_matching_group_eggs_order
  ON egg_matching_group_eggs(group_id, ord);
CREATE INDEX IF NOT EXISTS idx_egg_matching_group_eggs_account
  ON egg_matching_group_eggs(group_id, account_id, ord);

-- 把既有所有小组的 $.eggs 无损搬进子表；空 / 非法 state 跳过，不炸迁移。
INSERT OR IGNORE INTO egg_matching_group_eggs (group_id, account_id, egg_id, ord, data_json)
SELECT g.group_id,
       COALESCE(json_extract(e.value, '$.accountId'), ''),
       COALESCE(json_extract(e.value, '$.id'), ''),
       CAST(e.key AS INTEGER),
       json(e.value)
  FROM egg_matching_groups g,
       json_each(
         CASE WHEN json_valid(g.state_json) THEN g.state_json ELSE '{}' END,
         '$.eggs'
       ) e
 WHERE CASE WHEN json_valid(g.state_json)
            THEN json_type(g.state_json, '$.eggs')
            ELSE NULL END = 'array';

UPDATE egg_matching_groups
   SET state_json = json_remove(state_json, '$.eggs')
 WHERE json_valid(state_json)
   AND json_type(state_json, '$.eggs') = 'array';
-- <<< egg-state-split (2026-12-18)

-- >>> qq-bot-points (2026-12-27)
-- 小阿布 QQ 群积分桥接（T-20261227-15）：纯增量新表，绝不改既有 points_ledger 的 CHECK。
CREATE TABLE IF NOT EXISTS qq_bot_bind_codes (
  code_hash   TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL,
  consumed_at INTEGER
);

CREATE TABLE IF NOT EXISTS qq_bot_user_bindings (
  qq_user_id  TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  qq_group_id TEXT NOT NULL DEFAULT '',
  bot_id      TEXT NOT NULL DEFAULT '',
  bound_at    INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_qq_bot_user_bindings_account
  ON qq_bot_user_bindings(account_id);

CREATE TABLE IF NOT EXISTS qq_bot_points_events (
  request_id    TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  qq_user_id    TEXT NOT NULL,
  qq_group_id   TEXT NOT NULL DEFAULT '',
  command       TEXT NOT NULL,
  detail        TEXT NOT NULL DEFAULT '',
  amount        INTEGER NOT NULL CHECK(amount > 0),
  status        TEXT NOT NULL CHECK(status IN ('charged', 'refunded')),
  refunded_at   INTEGER,
  refund_reason TEXT,
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_qq_bot_points_events_account_created
  ON qq_bot_points_events(account_id, created_at DESC);
-- <<< qq-bot-points (2026-12-27)

-- >>> points-rewards (2026-12-28)
-- 积分制平滑过渡礼包、新手里程碑与轻量周期任务：纯增量新表，绝不改既有 points_ledger 的 CHECK。
-- 增量文件 functions/migrations/2026-12-28-points-rewards.sql 与本区块一致。
CREATE TABLE IF NOT EXISTS points_reward_grants (
  grant_key TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  reward_type TEXT NOT NULL,
  delta INTEGER NOT NULL CHECK (delta > 0),
  label TEXT NOT NULL,
  ref_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_points_reward_grants_account
  ON points_reward_grants(account_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_points_reward_unique_ref
  ON points_reward_grants(reward_type, ref_id)
  WHERE ref_id IS NOT NULL;
-- <<< points-rewards (2026-12-28)

-- >>> blessings (2026-12-28)
-- 精灵赐福公共池：登录用户手动发布的「可赐福精灵」；只保存展示与筛选所需字段。
-- 归属账号注销时级联删除；同一登录账号 + pet_key 唯一（重复发布 = 更新原条目）。
CREATE TABLE IF NOT EXISTS blessings (
  id              TEXT PRIMARY KEY,
  owner_id        TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  pet_key         TEXT NOT NULL,
  game_account    TEXT NOT NULL DEFAULT '',
  species_id      INTEGER NOT NULL CHECK(species_id > 0),
  species_name    TEXT NOT NULL,
  is_shiny        INTEGER NOT NULL DEFAULT 0 CHECK(is_shiny IN (0, 1)),
  nature          TEXT NOT NULL,
  nature_by_item  INTEGER NOT NULL DEFAULT 0 CHECK(nature_by_item IN (0, 1)),
  speciality      TEXT NOT NULL DEFAULT '',
  speciality_id   INTEGER,
  bonuses_json    TEXT NOT NULL DEFAULT '[]',
  note            TEXT NOT NULL DEFAULT '',
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  CHECK(length(pet_key) BETWEEN 1 AND 160),
  CHECK(length(game_account) <= 40),
  CHECK(length(species_name) BETWEEN 1 AND 40),
  CHECK(length(nature) BETWEEN 1 AND 8),
  CHECK(length(speciality) <= 12),
  CHECK(length(note) <= 80)
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_blessings_owner_pet
  ON blessings(owner_id, pet_key);
CREATE INDEX IF NOT EXISTS idx_blessings_created
  ON blessings(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_blessings_species
  ON blessings(species_id, is_shiny);
-- <<< blessings (2026-12-28)

-- >>> points-invite (2027-01-01)
-- 积分任务「邀请新人」奖励体系：纯增量新表，绝不改既有表结构或 points_ledger 的 CHECK 约束。
-- 增量文件 functions/migrations/2027-01-01-points-invite.sql 与本区块一致。
CREATE TABLE IF NOT EXISTS points_invite_codes (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  code       TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS points_invite_claims (
  invitee_account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  inviter_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  code               TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'rewarded')),
  created_at         INTEGER NOT NULL,
  rewarded_at        INTEGER
);
CREATE INDEX IF NOT EXISTS idx_points_invite_claims_inviter
  ON points_invite_claims(inviter_account_id, status, created_at DESC);
-- <<< points-invite (2027-01-01)

-- >>> online-status (2027-01-01)
-- 付费查游戏在线状态：10 分钟全站共享缓存 + 按次扣分记账（纯增量新表，不改 points_ledger CHECK 约束）。
-- 增量文件 functions/migrations/2027-01-01-online-status.sql 与本区块一致。
CREATE TABLE IF NOT EXISTS online_status_cache (
  game_uid    TEXT PRIMARY KEY,
  online      INTEGER NOT NULL CHECK (online IN (0, 1)),
  status_text TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  checked_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS online_status_queries (
  request_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  game_uid   TEXT NOT NULL,
  cost       INTEGER NOT NULL CHECK (cost > 0),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_online_status_queries_account_time
  ON online_status_queries(account_id, created_at DESC);
-- <<< online-status (2027-01-01)
