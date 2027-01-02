import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSqliteDatabase, type SqliteDatabase } from './testing/sqliteD1';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const schemaSql = readFileSync(path.join(root, 'functions/schema.sql'), 'utf8');
const migrationSql = readFileSync(
  path.join(root, 'functions/migrations/2027-01-02-d1-free-tier-indexes.sql'),
  'utf8',
);

const EXPECTED_INDEXES = [
  'idx_events_account_server_ts',
  'idx_egg_patrol_observations_task_observed',
  'idx_egg_patrol_notifications_trade_side',
  'idx_egg_patrol_notifications_group_side_created',
  'idx_egg_patrol_notifications_uid_pending',
] as const;

function explainPlan(db: SqliteDatabase, sql: string): string {
  const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>;
  return rows.map((row) => row.detail).join(' | ');
}

describe('2027-01-02-d1-free-tier-indexes migration', () => {
  it('applies idempotently and matches schema.sql definitions', () => {
    const db = openSqliteDatabase();
    db.exec(schemaSql);
    // 幂等重跑两次不报错
    db.exec(migrationSql);
    db.exec(migrationSql);

    const rows = db
      .prepare(
        `SELECT name, sql FROM sqlite_master
          WHERE type = 'index' AND name IN (${EXPECTED_INDEXES.map(() => '?').join(',')})
          ORDER BY name`,
      )
      .all(...EXPECTED_INDEXES) as Array<{ name: string; sql: string }>;

    expect(rows.map((row) => row.name).sort()).toEqual([...EXPECTED_INDEXES].sort());
  });

  it('uses covering/composite indexes instead of full table scans for hot queries', () => {
    const db = openSqliteDatabase();
    db.exec(schemaSql);
    db.exec(migrationSql);

    // 1. pointsRewards.ts: 按 account_id 统计活跃天数（COVERING INDEX）
    const eventsPlan = explainPlan(
      db,
      `SELECT COUNT(DISTINCT date((server_ts + 28800000) / 1000, 'unixepoch')) AS days
         FROM events
        WHERE account_id = 'acc-1'`,
    );
    expect(eventsPlan).toContain('USING COVERING INDEX idx_events_account_server_ts');

    // 2. eggPatrolStore.ts: 按 task_key 查最新观察状态（COVERING INDEX，无 TEMP B-TREE）
    const obsLatestPlan = explainPlan(
      db,
      `SELECT status FROM egg_patrol_observations
        WHERE task_key = 'task-1'
        ORDER BY observed_at DESC LIMIT 1`,
    );
    expect(obsLatestPlan).toContain('USING COVERING INDEX idx_egg_patrol_observations_task_observed');
    expect(obsLatestPlan).not.toContain('TEMP B-TREE');

    // 3. eggPatrol.ts: 上窝防回退检查是否已 produced（COVERING INDEX）
    const obsProducedPlan = explainPlan(
      db,
      `SELECT 1 FROM egg_patrol_observations
        WHERE task_key = 'task-1' AND status = 'produced'`,
    );
    expect(obsProducedPlan).toContain('USING COVERING INDEX idx_egg_patrol_observations_task_observed');

    // 4. market/events.ts: 按 (trade_id, side) 幂等去重（COVERING INDEX）
    const marketDedupePlan = explainPlan(
      db,
      `SELECT 1 AS found FROM egg_patrol_notifications
        WHERE trade_id = 'order-1' AND side = 'market-order-created'
        LIMIT 1`,
    );
    expect(marketDedupePlan).toContain('USING COVERING INDEX idx_egg_patrol_notifications_trade_side');

    // 5. eggPatrolStore.ts: 按 (group_id, trade_id, side, binding_version) 取最新通知（无 TEMP B-TREE）
    const patrolNotifPlan = explainPlan(
      db,
      `SELECT status, error_code FROM egg_patrol_notifications
        WHERE group_id = 'g1' AND trade_id = 't1' AND side = 'give' AND binding_version = 'v1'
          AND json_extract(payload_json, '$.taskKey') = 'k1'
        ORDER BY created_at DESC LIMIT 1`,
    );
    expect(patrolNotifPlan).toContain('USING INDEX idx_egg_patrol_notifications_trade_side');
    expect(patrolNotifPlan).not.toContain('TEMP B-TREE');

    // 6. eggReminders.ts: 按 (group_id, side='reminder') 倒序读取催办状态（无 TEMP B-TREE）
    const reminderPlan = explainPlan(
      db,
      `SELECT trade_id, created_at, status, error_code, lease_until
         FROM egg_patrol_notifications
        WHERE group_id = 'g1' AND side = 'reminder'
        ORDER BY created_at DESC`,
    );
    expect(reminderPlan).toContain('USING INDEX idx_egg_patrol_notifications_group_side_created');
    expect(reminderPlan).not.toContain('TEMP B-TREE');

    // 7. eggPatrol.ts: 清理已收走蛋的 pending 提醒（部分索引）
    const cleanupPlan = explainPlan(
      db,
      `DELETE FROM egg_patrol_notifications
        WHERE uid = '123456' AND side IN ('give', 'return') AND status = 'pending'
          AND actor_id NOT IN ('a1')`,
    );
    expect(cleanupPlan).toContain('USING COVERING INDEX idx_egg_patrol_notifications_uid_pending');
  });
});
