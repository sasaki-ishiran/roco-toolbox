-- D1 免费档行读配额收口索引（2027-01-02）。
-- 纯增量幂等索引（全部 IF NOT EXISTS，可重复执行），与 functions/schema.sql 保持一致。
-- 目标：消除 events、egg_patrol_observations、egg_patrol_notifications 上的高频全表扫描。

-- 1. events：按账号统计活跃天数（pointsRewards.ts）、账号注销置空（auth.ts）、留存 CTE（events.ts）
--    昨日线上应急已手工补建同名同列索引，这里收口进迁移与 schema.sql。
CREATE INDEX IF NOT EXISTS idx_events_account_server_ts
  ON events (account_id, server_ts);

-- 2. egg_patrol_observations：按 task_key 查最新观察状态（eggPatrolStore.ts）
--    与上窝防回退查 produced（eggPatrol.ts），覆盖索引免回表、免排序。
CREATE INDEX IF NOT EXISTS idx_egg_patrol_observations_task_observed
  ON egg_patrol_observations (task_key, observed_at DESC, status);

-- 3. egg_patrol_notifications：
--    a) 集市事件按 (trade_id, side) 幂等去重（market/events.ts）
--       与巡查通知按 (group_id, trade_id, side) 取最新一条（eggPatrolStore.ts）
CREATE INDEX IF NOT EXISTS idx_egg_patrol_notifications_trade_side
  ON egg_patrol_notifications (trade_id, side, group_id, created_at DESC);

--    b) 换蛋催办状态按 (group_id, side='reminder') 倒序读取（eggReminders.ts）
CREATE INDEX IF NOT EXISTS idx_egg_patrol_notifications_group_side_created
  ON egg_patrol_notifications (group_id, side, created_at DESC);

--    c) 巡查清理已收走蛋的 pending 提醒（eggPatrol.ts），部分索引仅覆盖待发队列
CREATE INDEX IF NOT EXISTS idx_egg_patrol_notifications_uid_pending
  ON egg_patrol_notifications (uid, side, actor_id)
  WHERE status = 'pending';
