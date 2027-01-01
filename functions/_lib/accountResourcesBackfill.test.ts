/// <reference types="node" />
// @vitest-environment node
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { modeOfCriteriaId } from './accountResourcesStore';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string) => { exec(sql: string): void; prepare(sql: string): { get(): Record<string, unknown> | undefined; run(...params: unknown[]): void }; close(): void };
};

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_SQL = readFileSync(path.resolve(DIR, '../../functions/schema.sql'), 'utf8');
const BACKFILL_SQL = readFileSync(
  path.resolve(DIR, '../migrations/2026-11-28-account-resources-backfill.sql'),
  'utf8',
);

describe('account-resources 回填 SQL 的 mode 口径', () => {
  test('criteria_id=all-mothers-v4-single 回填出 single，与 modeOfCriteriaId 一致', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(SCHEMA_SQL);
    const stamp = 1_764_000_000_000;
    db.prepare('INSERT INTO accounts (id, created_at, last_seen_at, recovery_hash) VALUES (?, ?, ?, ?)')
      .run('acc-a', stamp, stamp, 'hash-a');
    db.prepare('INSERT INTO mother_groups (id, owner_account_id, name, invite_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('g1', 'acc-a', '组一', 'hash-1', stamp);
    db.prepare(
      `INSERT INTO mother_group_members
         (group_id, account_id, display_name, joined_at, criteria_id, catalog_version, published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('g1', 'acc-a', '甲', stamp, 'all-mothers-v4-single', 'cat-1', stamp);
    // 模拟已有账号级资源行（回填语句 ④ 从 account_resources 取 owner）
    db.prepare(
      `INSERT INTO account_resources
         (game_account_key, owner_account_id, account_name, source_exported_at,
          egg_game_ids, lines_json, source_group_id, source_published_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('uid:100001', 'acc-a', '甲', stamp, '[]', '[]', 'g1', stamp, stamp);

    db.exec(BACKFILL_SQL);
    const state = db.prepare('SELECT criteria_id, mode FROM account_resource_state WHERE account_id = ?').get('acc-a');
    expect(state?.criteria_id).toBe('all-mothers-v4-single');
    expect(state?.mode).toBe(modeOfCriteriaId('all-mothers-v4-single'));
    expect(state?.mode).toBe('single');
    db.close();
  });
});
