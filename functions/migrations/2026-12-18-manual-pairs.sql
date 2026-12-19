-- 待标注「手动指定父母」跨设备同步（2026-12-18，Q-122）
--
-- ⚠️ 本轮只写代码，不执行 migration。发版窗口由用户单独点头后再跑：
--   npx wrangler d1 execute roco-toolbox-db --remote --file functions/migrations/2026-12-18-manual-pairs.sql
--   本地预览把 --remote 换成 --local
--
-- 回滚：DROP TABLE IF EXISTS manual_pairs;（两张索引随表一起删除）
-- 可重复执行：表 / 索引全部 IF NOT EXISTS。
-- 本文件与 functions/schema.sql 的 `>>> manual-pairs (2026-12-18)` 区块必须逐列一致。

-- >>> manual-pairs (2026-12-18)
-- 一对父母（mother_id / father_id）绑定 N 颗蛋，每颗蛋一行；跨设备同步归属服务端账号。
-- account_id = 服务端账号（用户身份，跨设备同步的归属键）。
-- uid        = 游戏账号 / 角色（规范形式 uid:<正整数>）；候选池按「账号 + 角色」收口，
--              别号精灵不得混入（RV-50 / 验收 AC-B7）。
-- egg_key    = 蛋的唯一标识（与 market_listings.egg_key 同一口径）。
-- 幂等：UNIQUE(account_id, egg_key) + 写入侧 INSERT OR IGNORE，同一颗蛋重复绑定不产生重复行。
CREATE TABLE IF NOT EXISTS manual_pairs (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  uid           TEXT NOT NULL,
  egg_key       TEXT NOT NULL,
  mother_id     TEXT NOT NULL,
  father_id     TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  UNIQUE (account_id, egg_key)
);
-- 跨设备拉取：按账号 + 角色取本角色的手动配对（别号精灵不进候选）
CREATE INDEX IF NOT EXISTS idx_manual_pairs_account_uid
  ON manual_pairs (account_id, uid);
-- 按父母反查这一对父母标过哪些蛋
CREATE INDEX IF NOT EXISTS idx_manual_pairs_parents
  ON manual_pairs (account_id, mother_id, father_id);
-- <<< manual-pairs (2026-12-18)
