-- 积分制平滑过渡礼包、新手里程碑与轻量周期任务（2026-12-28）。
-- 纯增量新表，绝不改既有 points_ledger 的 CHECK 约束；可重复执行。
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
