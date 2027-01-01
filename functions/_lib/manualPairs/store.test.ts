// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { asD1 } from '../market/testing/sqliteD1';
import {
  ManualPairsError,
  bindManualPairs,
  listManualPairs,
  type BindManualPairsInput,
  type ManualPairEggInput,
  type ManualPairParentInput,
} from './store';
import { MANUAL_PAIRS_MIGRATION_SQL, openManualPairsDb } from './testing/sqliteD1';

/**
 * 手动父母服务端一期（2026-12-18）：
 * 真 SQLite 跑 migration + store，覆盖 migration 可重复、幂等、跨号过滤（RV-50）、
 * 已上架 / 下单 / 完成排除（Q-115）、推算不符只提醒不拒绝（Q-121）、查询收口。
 */

const NOW = Date.UTC(2026, 11, 18, 4, 0, 0);
const UID_A = 'uid:100001';
const UID_B = 'uid:200002';

const mother = (overrides: Record<string, unknown> = {}): ManualPairParentInput => ({
  id: 'm1',
  name: '布是石',
  gameId: 3001,
  nature: '平和',
  body: '大块头',
  voice: '+100',
  ...overrides,
});

const father = (overrides: Record<string, unknown> = {}): ManualPairParentInput => ({
  id: 'f1',
  name: '空空颅',
  gameId: 3002,
  nature: '平和',
  body: '大块头',
  voice: '+100',
  ...overrides,
});

const egg = (overrides: Record<string, unknown> = {}): ManualPairEggInput => ({
  eggKey: 'egg-1',
  accountId: 'acc-a',
  uid: UID_A,
  eggGameId: 3001,
  listed: false,
  status: 'available',
  ...overrides,
});

const input = (overrides: Record<string, unknown> = {}): BindManualPairsInput => ({
  accountId: 'acc-a',
  uid: UID_A,
  mother: mother(),
  father: father(),
  eggs: [egg()],
  now: NOW,
  ...overrides,
});

const errorCode = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return 'OK';
  } catch (error) {
    return error instanceof ManualPairsError ? error.code : `UNEXPECTED:${String(error)}`;
  }
};

describe('migration', () => {
  test('可重复执行，建出 manual_pairs 表与两张索引', () => {
    const db = openManualPairsDb();
    expect(() => db.exec(MANUAL_PAIRS_MIGRATION_SQL)).not.toThrow();
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'index')")
      .all()
      .map((row) => String(row.name));
    expect(names).toEqual(
      expect.arrayContaining([
        'manual_pairs',
        'idx_manual_pairs_account_uid',
        'idx_manual_pairs_parents',
      ]),
    );
    db.close();
  });

  test('DDL 含 uid / egg_key / mother_id / father_id / created_at 五个必备列', () => {
    const db = openManualPairsDb();
    const columns = db.prepare('PRAGMA table_info(manual_pairs)').all().map((row) => String(row.name));
    expect(columns).toEqual(
      expect.arrayContaining(['uid', 'egg_key', 'mother_id', 'father_id', 'created_at', 'account_id']),
    );
    db.close();
  });
});

describe('幂等', () => {
  test('同一颗蛋重复绑定只留一行，第二次 inserted=0 且记入 duplicate', async () => {
    const db = openManualPairsDb();
    const d1 = asD1(db);
    const first = await bindManualPairs(d1, input());
    const second = await bindManualPairs(d1, input({ now: NOW + 1000 }));

    expect(first.inserted).toBe(1);
    expect(second.inserted).toBe(0);
    expect(second.bound).toBe(1);
    expect(second.skipped.duplicate).toEqual(['egg-1']);
    expect(db.prepare('SELECT COUNT(*) AS n FROM manual_pairs').get()).toMatchObject({ n: 1 });
    db.close();
  });

  test('一次请求里重复给同一颗蛋也只写一行', async () => {
    const db = openManualPairsDb();
    const d1 = asD1(db);
    const result = await bindManualPairs(
      d1,
      input({ eggs: [egg({ eggKey: 'egg-1' }), egg({ eggKey: 'egg-1' })] }),
    );
    expect(result.bound).toBe(1);
    expect(result.inserted).toBe(1);
    expect(db.prepare('SELECT COUNT(*) AS n FROM manual_pairs').get()).toMatchObject({ n: 1 });
    db.close();
  });
});

describe('跨号过滤（RV-50 / AC-B7）', () => {
  test('别号精灵不进候选：账号不符与角色不符的蛋都被跳过', async () => {
    const db = openManualPairsDb();
    const d1 = asD1(db);
    const result = await bindManualPairs(
      d1,
      input({
        eggs: [
          egg({ eggKey: 'mine' }),
          egg({ eggKey: 'other-account', accountId: 'acc-b' }),
          egg({ eggKey: 'other-role-uid', uid: UID_B }),
          egg({ eggKey: 'other-role-key', gameAccountKey: UID_B }),
        ],
      }),
    );

    expect(result.bound).toBe(1);
    expect(result.inserted).toBe(1);
    expect(result.skipped.foreign.map((entry) => entry.eggKey).sort()).toEqual([
      'other-account',
      'other-role-key',
      'other-role-uid',
    ]);
    expect(db.prepare('SELECT egg_key FROM manual_pairs').all().map((row) => row.egg_key)).toEqual([
      'mine',
    ]);
    db.close();
  });

  test('查询只返回本账号；带 uid 时再收口到本角色', async () => {
    const db = openManualPairsDb();
    const d1 = asD1(db);
    await bindManualPairs(d1, input({ eggs: [egg({ eggKey: 'a-role1' })] }));
    await bindManualPairs(
      d1,
      input({
        uid: UID_B,
        eggs: [egg({ eggKey: 'a-role2', uid: UID_B, gameAccountKey: UID_B })],
      }),
    );
    await bindManualPairs(
      d1,
      input({
        accountId: 'acc-b',
        eggs: [egg({ eggKey: 'b-role1', accountId: 'acc-b' })],
      }),
    );

    expect((await listManualPairs(d1, 'acc-a')).map((row) => row.eggKey).sort()).toEqual([
      'a-role1',
      'a-role2',
    ]);
    expect((await listManualPairs(d1, 'acc-a', UID_B)).map((row) => row.eggKey)).toEqual(['a-role2']);
    expect((await listManualPairs(d1, 'acc-b')).map((row) => row.eggKey)).toEqual(['b-role1']);
    db.close();
  });
});

describe('已上架 / 已下单 / 已完成排除（Q-115 / AC-B9）', () => {
  test('六种来源的不可标注蛋都被跳过，只有普通蛋写入', async () => {
    const db = openManualPairsDb();
    const d1 = asD1(db);
    const result = await bindManualPairs(
      d1,
      input({
        eggs: [
          egg({ eggKey: 'ok' }),
          egg({ eggKey: 'listed-flag', listed: true }),
          egg({ eggKey: 'market-active', listingStatus: 'active' }),
          egg({ eggKey: 'market-ordered', listingStatus: 'ordered' }),
          egg({ eggKey: 'market-sold', listingStatus: 'sold' }),
          egg({ eggKey: 'market-completed', listingStatus: 'completed' }),
          egg({ eggKey: 'workflow-reserved', status: 'reserved' }),
          egg({ eggKey: 'workflow-transferred', status: 'transferred' }),
        ],
      }),
    );

    expect(result.bound).toBe(1);
    expect(result.inserted).toBe(1);
    expect(result.skipped.ineligible.map((entry) => entry.eggKey).sort()).toEqual([
      'listed-flag',
      'market-active',
      'market-completed',
      'market-ordered',
      'market-sold',
      'workflow-reserved',
      'workflow-transferred',
    ]);
    expect(db.prepare('SELECT egg_key FROM manual_pairs').all().map((row) => row.egg_key)).toEqual([
      'ok',
    ]);
    db.close();
  });
});

describe('推算不符只提醒不拒绝（Q-121 / AC-B13）', () => {
  test('不符蛋仍写库，响应里 mismatches 列清原因', async () => {
    const db = openManualPairsDb();
    const d1 = asD1(db);
    const result = await bindManualPairs(
      d1,
      input({
        eggs: [
          egg({ eggKey: 'good' }),
          egg({ eggKey: 'bad-species', eggGameId: 9999 }),
          egg({ eggKey: 'bad-nature', nature: '忧郁' }),
        ],
      }),
    );

    expect(result.bound).toBe(3);
    expect(result.inserted).toBe(3);
    expect(result.mismatches).toEqual(
      expect.arrayContaining([
        { eggKey: 'bad-species', reasons: ['species'] },
        { eggKey: 'bad-nature', reasons: ['nature'] },
      ]),
    );
    expect(result.mismatches).toHaveLength(2);
    expect(db.prepare('SELECT COUNT(*) AS n FROM manual_pairs').get()).toMatchObject({ n: 3 });
    db.close();
  });

  test('体型 / 声音冲突也进提醒，body/voice 原因可并列', async () => {
    const db = openManualPairsDb();
    const d1 = asD1(db);
    const result = await bindManualPairs(
      d1,
      input({
        eggs: [
          egg({ eggKey: 'bad-body', body: '小不点' }),
          egg({ eggKey: 'bad-voice', voice: '粗嗓门' }),
        ],
      }),
    );
    expect(result.inserted).toBe(2);
    expect(result.mismatches).toEqual(
      expect.arrayContaining([
        { eggKey: 'bad-body', reasons: ['body'] },
        { eggKey: 'bad-voice', reasons: ['voice'] },
      ]),
    );
    db.close();
  });

  test('preview 只算提醒不写库（提交前确认那一步）', async () => {
    const db = openManualPairsDb();
    const d1 = asD1(db);
    const result = await bindManualPairs(
      d1,
      input({ preview: true, eggs: [egg({ eggKey: 'preview-bad', eggGameId: 9999 })] }),
    );
    expect(result.inserted).toBe(0);
    expect(result.mismatches).toEqual([{ eggKey: 'preview-bad', reasons: ['species'] }]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM manual_pairs').get()).toMatchObject({ n: 0 });
    db.close();
  });
});

describe('入参校验', () => {
  test('蛋列表为空 / 父母 id 缺失返回 INVALID_INPUT', async () => {
    const db = openManualPairsDb();
    const d1 = asD1(db);
    expect(await errorCode(bindManualPairs(d1, input({ eggs: [] })))).toBe('INVALID_INPUT');
    expect(
      await errorCode(bindManualPairs(d1, input({ mother: { ...mother(), id: '' } }))),
    ).toBe('INVALID_INPUT');
    db.close();
  });
});
