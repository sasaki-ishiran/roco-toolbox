-- 付费查游戏在线状态（2027-01-01）：10 分钟全站共享缓存 + 按次扣分记账。
-- 纯增量新表，不修改既有表结构或 points_ledger 的 CHECK 约束；线上执行可重复幂等。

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
