/**
 * 手动父母测试用的极简 D1 适配层（node:sqlite，真 SQL）。
 *
 * 不 mock SQL：直接跑 2026-12-18-manual-pairs.sql 的 DDL，唯一索引 / INSERT OR IGNORE
 * 的幂等保证才真的被测到。D1 适配层复用 market 的那一份（batch 事务语义一致）。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SqliteDatabase } from '../../market/testing/sqliteD1';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (file: string) => SqliteDatabase;
};

export const MANUAL_PAIRS_MIGRATION_SQL = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../migrations/2026-12-18-manual-pairs.sql',
  ),
  'utf8',
);

/** 最小账号表 + 手动父母 migration；foreign_keys 关掉与 market 测试一致（accounts 只做归属标记）。 */
export function openManualPairsDb(): SqliteDatabase {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec(`
    CREATE TABLE accounts (
      id       TEXT PRIMARY KEY,
      username TEXT
    );
    CREATE TABLE tokens (
      token_hash   TEXT PRIMARY KEY,
      account_id   TEXT NOT NULL,
      created_at   INTEGER NOT NULL,
      last_used_at INTEGER
    );
  `);
  db.exec(MANUAL_PAIRS_MIGRATION_SQL);
  const account = db.prepare('INSERT INTO accounts (id, username) VALUES (?, ?)');
  account.run('acc-a', '账号甲');
  account.run('acc-b', '账号乙');
  return db;
}
