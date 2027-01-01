/**
 * 集市测试用的极简 D1 适配层（node:sqlite，真 SQL）。
 *
 * 与 `accountResources.test.ts` 同一套路：不 mock SQL，直接跑真实的 SQLite，
 * 这样唯一索引、CHECK、触发器、batch 回滚这些「并发与一致性」的保证才真的被测到。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSqliteDatabase, type SqliteDatabase } from '../../testing/sqliteD1';

export { asD1, type SqliteDatabase } from '../../testing/sqliteD1';

export const MARKET_MIGRATION_SQL = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../migrations/2026-12-07-market.sql',
  ),
  'utf8',
);

export const MARKET_UPGRADE_MIGRATION_SQL = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../migrations/2026-12-23-market-upgrade.sql',
  ),
  'utf8',
);

export const MARKET_M3_MIGRATION_SQL = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../migrations/2026-12-23-market-m3.sql',
  ),
  'utf8',
);

const FULL_SCHEMA_SQL = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../schema.sql'),
  'utf8',
);
/** schema.sql 已并入 2026-12-18 egg-state-split 区块；此处再跑一次幂等 migration 验证兼容。 */
const EGG_STATE_SPLIT_SQL = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../migrations/2026-12-18-egg-state-split.sql'),
  'utf8',
);

/** 新库：账号 / 令牌最小表 + 集市 migration（migration 自己建全部集市表）。
 *  另建最小的事件队列表，让下单时的 created 事件写入不报错（没有绑定组 → 事件跳过）。 */
export function openMarketDb(): SqliteDatabase {
  const db = openSqliteDatabase();
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec(`
    CREATE TABLE accounts (
      id         TEXT PRIMARY KEY,
      username   TEXT,
      created_at INTEGER
    );
    CREATE TABLE tokens (
      token_hash   TEXT PRIMARY KEY,
      account_id   TEXT NOT NULL,
      created_at   INTEGER NOT NULL,
      last_used_at INTEGER
    );
    CREATE TABLE mother_group_members (
      group_id   TEXT NOT NULL,
      account_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      joined_at  INTEGER NOT NULL,
      PRIMARY KEY (group_id, account_id)
    );
    CREATE TABLE mother_group_accounts (
      group_id          TEXT NOT NULL,
      game_account_key  TEXT NOT NULL,
      member_account_id TEXT NOT NULL,
      PRIMARY KEY (group_id, game_account_key)
    );
    CREATE TABLE egg_bot_bindings (
      group_id        TEXT PRIMARY KEY,
      qq_group_id     TEXT NOT NULL,
      bot_id          TEXT NOT NULL,
      binding_version TEXT NOT NULL,
      enabled         INTEGER NOT NULL DEFAULT 1,
      updated_at      INTEGER NOT NULL
    );
    CREATE TABLE egg_patrol_notifications (
      id              TEXT PRIMARY KEY,
      group_id        TEXT NOT NULL,
      binding_version TEXT NOT NULL,
      trade_id        TEXT NOT NULL,
      side            TEXT NOT NULL,
      uid             TEXT NOT NULL,
      actor_id        TEXT NOT NULL,
      payload_json    TEXT NOT NULL,
      status          TEXT NOT NULL DEFAULT 'pending',
      attempts        INTEGER NOT NULL DEFAULT 0,
      next_at         INTEGER NOT NULL,
      lease_token     TEXT NOT NULL DEFAULT '',
      lease_until     INTEGER NOT NULL DEFAULT 0,
      created_at      INTEGER NOT NULL,
      sent_at         INTEGER,
      error_code      TEXT
    );
  `);
  db.exec(MARKET_MIGRATION_SQL);
  // 2026-12-23 升级：挂单备注/免费赠送、订单交付信息、评价/争议/统计表。
  db.exec(MARKET_UPGRADE_MIGRATION_SQL);
  // 2026-12-23 M3：需求到货/降价提醒（纯 additive 新表）。
  db.exec(MARKET_M3_MIGRATION_SQL);
  const account = db.prepare('INSERT INTO accounts (id, username) VALUES (?, ?)');
  account.run('acc-seller', '卖家阿甲');
  account.run('acc-buyer', '买家阿乙');
  account.run('acc-other', '路人阿丙');
  return db;
}

/** 完整 schema（含现有桥的 egg_patrol_notifications / 小组 / 绑定），用于 tick 与 claim 测试。 */
export function openFullDb(): SqliteDatabase {
  const db = openSqliteDatabase();
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec(FULL_SCHEMA_SQL);
  db.exec(EGG_STATE_SPLIT_SQL);

  const stamp = 1_764_000_000_000;
  const account = db.prepare(
    `INSERT INTO accounts (id, created_at, last_seen_at, recovery_hash, username)
     VALUES (?, ?, ?, ?, ?)`,
  );
  account.run('acc-seller', stamp, stamp, 'hash-seller', '卖家阿甲');
  account.run('acc-buyer', stamp, stamp, 'hash-buyer', '买家阿乙');
  account.run('acc-other', stamp, stamp, 'hash-other', '路人阿丙');

  db.prepare(
    `INSERT INTO mother_groups (id, owner_account_id, name, invite_hash, created_at)
     VALUES ('g1', 'acc-seller', '测试群', 'invite-g1', ?)`,
  ).run(stamp);
  const member = db.prepare(
    `INSERT INTO mother_group_members (group_id, account_id, display_name, joined_at)
     VALUES ('g1', ?, ?, ?)`,
  );
  member.run('acc-seller', '卖家阿甲', stamp);
  member.run('acc-buyer', '买家阿乙', stamp + 1);
  member.run('acc-other', '路人阿丙', stamp + 2);

  const shared = db.prepare(
    `INSERT INTO mother_group_accounts
       (group_id, game_account_key, member_account_id, account_name, source_exported_at, egg_game_ids)
     VALUES ('g1', ?, ?, ?, '2026-12-07T00:00:00.000Z', '[]')`,
  );
  shared.run('uid:100001', 'acc-seller', '卖家阿甲');
  shared.run('uid:200002', 'acc-buyer', '买家阿乙');
  shared.run('uid:300003', 'acc-other', '路人阿丙');

  db.prepare(
    `INSERT INTO egg_bot_bindings
       (group_id, qq_group_id, bot_id, binding_version, enabled, updated_at)
     VALUES ('g1', '1124313894', '2946301083', 'binding-1', 1, ?)`,
  ).run(stamp);
  return db;
}
