/**
 * Functions 单测用的极简 D1 适配层（node:sqlite，真 SQL）。
 *
 * 与 `accountResources.test.ts`、`market/testing/sqliteD1.ts` 同一套路：不 mock SQL，
 * 直接跑真实的 SQLite，这样唯一索引、CHECK、外键级联这些「数据库自己保证」的行为才真的被测到。
 *
 * 只放通用适配；各模块自己负责建表 / 跑 migration / 播种数据。
 */
import { createRequire } from 'node:module';

interface SqliteStatement {
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Record<string, unknown>[];
  run(...params: unknown[]): { changes: number | bigint };
}

export interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  exec(sql: string): void;
  close(): void;
}

export class SqliteD1Statement {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly sql: string,
    private readonly params: readonly unknown[] = [],
  ) {}

  bind(...params: unknown[]): SqliteD1Statement {
    return new SqliteD1Statement(this.db, this.sql, params);
  }

  first<T>(): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.params);
    return Promise.resolve((row ?? null) as T | null);
  }

  all<T>(): Promise<{ results: T[] }> {
    return Promise.resolve({ results: this.db.prepare(this.sql).all(...this.params) as T[] });
  }

  run(): Promise<{ meta: { changes: number } }> {
    const result = this.db.prepare(this.sql).run(...this.params);
    return Promise.resolve({ meta: { changes: Number(result.changes) } });
  }
}

/** D1 的 batch 是「一个事务里顺序执行」，这里照做（失败整批回滚）。
 *  并发 batch 按队列串行（真实 D1 也是单写者），这样测试才能用 Promise.all 模拟两人同时写。 */
export class SqliteD1 {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly db: SqliteDatabase) {}

  prepare(sql: string): SqliteD1Statement {
    return new SqliteD1Statement(this.db, sql);
  }

  /** D1 `exec`：多语句一次执行（迁移脚本用）。 */
  exec(sql: string): Promise<{ count: number; duration: number }> {
    this.db.exec(sql);
    return Promise.resolve({ count: 1, duration: 0 });
  }

  batch(statements: SqliteD1Statement[]): Promise<{ meta: { changes: number } }[]> {
    const work = this.queue.then(
      () => this.runBatch(statements),
      () => this.runBatch(statements),
    );
    this.queue = work.then(
      () => undefined,
      () => undefined,
    );
    return work;
  }

  private async runBatch(
    statements: SqliteD1Statement[],
  ): Promise<{ meta: { changes: number } }[]> {
    const results: { meta: { changes: number } }[] = [];
    this.db.exec('BEGIN');
    try {
      for (const statement of statements) results.push(await statement.run());
      this.db.exec('COMMIT');
      return results;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string) => SqliteDatabase;
};

/** 新的内存库；外键 / 其他 PRAGMA 由调用方按需设置。 */
export function openSqliteDatabase(): SqliteDatabase {
  return new DatabaseSync(':memory:');
}

export function asD1(db: SqliteDatabase): D1Database {
  return new SqliteD1(db) as unknown as D1Database;
}
