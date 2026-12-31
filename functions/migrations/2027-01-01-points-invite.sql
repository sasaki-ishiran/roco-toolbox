-- 积分任务「邀请新人」奖励体系（2027-01-01）。
-- 纯增量新表，绝不改既有表结构或 points_ledger 的 CHECK 约束；可重复执行。
-- 本文件与 functions/schema.sql 的 `>>> points-invite (2027-01-01)` 区块必须一致。

-- >>> points-invite (2027-01-01)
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
