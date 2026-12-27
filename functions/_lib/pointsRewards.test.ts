// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { bindQqAccount, createBindCode } from './botPoints';
import { handlePoints } from './market/http';
import {
  confirmOrder,
  createListing,
  ensurePointsAccount,
  placeOrder,
  readPoints,
  signIn,
} from './market/store';
import { asD1, openFullDb, type SqliteDatabase } from './market/testing/sqliteD1';
import {
  POINTS_CUTOFF_TS,
  QQ_MIGRATION_WINDOW_END_TS,
  evaluateAndGrantRewards,
  getPointsRewardsSummary,
  grantReward,
  grantWeeklyTradeReward,
  listRewardLedgerEntries,
  mergeRewardPointsLedger,
  shanghaiIsoWeek,
} from './pointsRewards';
import { route } from './router';
import { handleSyncPut } from './sync';
import { sha256Hex, type Env } from './util';

const MIGRATION_SQL = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../migrations/2026-12-28-points-rewards.sql',
  ),
  'utf8',
);

const DAY = 24 * 3_600_000;
const HOUR = 3_600_000;
/** 2026-12-28 10:00:00 +08:00（周一，刚过切分点） */
const LAUNCH_DAY = Date.parse('2026-12-28T10:00:00+08:00');
const BEFORE_CUTOFF = Date.parse('2026-12-20T12:00:00+08:00');
const AFTER_CUTOFF = Date.parse('2026-12-28T09:00:00+08:00');

const EGG_SNAPSHOT = {
  eggGameId: 3001,
  nature: '平和',
  body: '大块头',
  voice: '婉转声',
  labelSource: 'manual',
  location: 'bag',
  status: 'available',
  kind: 'ordinary',
};

function createAccount(db: SqliteDatabase, id: string, createdAt: number, username = id): void {
  db.prepare(
    `INSERT INTO accounts (id, created_at, last_seen_at, recovery_hash, username)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(id, createdAt, createdAt, `hash-${id}`, username);
}

async function addToken(db: SqliteDatabase, accountId: string, token: string): Promise<void> {
  db.prepare(
    'INSERT INTO tokens (token_hash, account_id, created_at, last_used_at) VALUES (?, ?, ?, ?)',
  ).run(await sha256Hex(token), accountId, LAUNCH_DAY, LAUNCH_DAY);
}

function makeEnv(db: SqliteDatabase): Env {
  return { DB: asD1(db) } as unknown as Env;
}

describe('迁移与时间工具', () => {
  test('points-rewards migration 可重复执行且索引完整', () => {
    const db = openFullDb();
    expect(() => db.exec(MIGRATION_SQL)).not.toThrow();
    expect(() => db.exec(MIGRATION_SQL)).not.toThrow();

    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'points_reward_grants'")
      .all()
      .map((row) => String(row.name));
    expect(indexes).toEqual(
      expect.arrayContaining([
        'idx_points_reward_grants_account',
        'idx_points_reward_unique_ref',
      ]),
    );
    db.close();
  });

  test('shanghaiIsoWeek 按北京时间周一至周日切周', () => {
    const mon = shanghaiIsoWeek(Date.parse('2026-12-28T00:00:00+08:00'));
    const sun = shanghaiIsoWeek(Date.parse('2027-01-03T23:59:59+08:00'));
    const nextMon = shanghaiIsoWeek(Date.parse('2027-01-04T00:00:00+08:00'));
    expect(mon.isoWeek).toBe('2026-W53');
    expect(sun.isoWeek).toBe('2026-W53');
    expect(mon.mondayDayKey).toBe('2026-12-28');
    expect(mon.sundayDayKey).toBe('2027-01-03');
    expect(nextMon.isoWeek).toBe('2027-W01');
    expect(nextMon.mondayDayKey).toBe('2027-01-04');
  });
});

describe('老用户过渡礼包（基础档 + 核心多号加成档）', () => {
  test('老用户凭 snapshots 获基础档 +150，重复评估幂等不重复发分', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 'old-snap', BEFORE_CUTOFF);
    db.prepare(
      `INSERT INTO snapshots (account_id, version, updated_at, device_id, payload, bytes)
       VALUES (?, 1, ?, 'dev-1', 'abc', 3)`,
    ).run('old-snap', BEFORE_CUTOFF);

    const first = await evaluateAndGrantRewards(d1, 'old-snap', LAUNCH_DAY);
    // 老基础 +150 + 首次同步里程碑 +50 = +200（昨天之前的快照不触发今日同步）
    expect(first.newlyGranted.map((g) => g.grantKey)).toEqual([
      'migration:v1:base:old-snap',
      'onboard:sync:old-snap',
    ]);
    expect(first.newlyGrantedTotal).toBe(200);
    expect(await readPoints(d1, 'old-snap', LAUNCH_DAY)).toEqual({ available: 300, settling: 0 });

    const second = await evaluateAndGrantRewards(d1, 'old-snap', LAUNCH_DAY + 1000);
    expect(second.newlyGranted).toEqual([]);
    expect(second.newlyGrantedTotal).toBe(0);
    expect(await readPoints(d1, 'old-snap', LAUNCH_DAY + 1000)).toEqual({ available: 300, settling: 0 });
    db.close();
  });

  test('老用户凭 events 活跃 >= 2 天可领基础档；无任何活跃记录的僵尸老号不可领', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 'old-events', BEFORE_CUTOFF);
    createAccount(db, 'old-zombie', BEFORE_CUTOFF);

    const insertEvent = db.prepare(
      `INSERT INTO events (device_id, account_id, name, client_ts, server_ts)
       VALUES ('dev-1', ?, 'app_open', ?, ?)`,
    );
    insertEvent.run('old-events', BEFORE_CUTOFF, BEFORE_CUTOFF);
    insertEvent.run('old-events', BEFORE_CUTOFF + DAY, BEFORE_CUTOFF + DAY);
    insertEvent.run('old-zombie', BEFORE_CUTOFF, BEFORE_CUTOFF); // 仅 1 天

    const activeRes = await evaluateAndGrantRewards(d1, 'old-events', LAUNCH_DAY);
    expect(activeRes.newlyGranted.map((g) => g.grantKey)).toEqual(['migration:v1:base:old-events']);
    expect(activeRes.newlyGrantedTotal).toBe(150);

    const zombieRes = await evaluateAndGrantRewards(d1, 'old-zombie', LAUNCH_DAY);
    expect(zombieRes.newlyGranted).toEqual([]);
    expect(zombieRes.newlyGrantedTotal).toBe(0);
    db.close();
  });

  test('老核心多号用户（多 UID / 签到 >= 5 / 集市挂单）获得基础 +150 + 核心 +150 = +300', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 'old-multi', BEFORE_CUTOFF);
    db.prepare(
      `INSERT INTO points_ledger (id, account_id, delta, kind, ref_id, created_at)
       VALUES ('initial:old-multi', 'old-multi', 100, 'initial', NULL, ?)`,
    ).run(BEFORE_CUTOFF);
    db.prepare(
      'INSERT INTO points_accounts (account_id, available, settling, updated_at) VALUES (?, 100, 0, ?)',
    ).run('old-multi', BEFORE_CUTOFF);
    db.prepare(
      `INSERT INTO account_resources
         (game_account_key, owner_account_id, account_name, source_exported_at, egg_game_ids, updated_at)
       VALUES ('uid:1001', 'old-multi', '号1', '2026-12-20T00:00:00Z', '[]', ?),
              ('uid:1002', 'old-multi', '号2', '2026-12-20T00:00:00Z', '[]', ?)`,
    ).run(BEFORE_CUTOFF, BEFORE_CUTOFF);

    const res = await evaluateAndGrantRewards(d1, 'old-multi', LAUNCH_DAY);
    expect(res.newlyGranted.map((g) => g.grantKey)).toEqual([
      'migration:v1:base:old-multi',
      'migration:v1:core:old-multi',
    ]);
    expect(res.newlyGrantedTotal).toBe(300);
    expect(await readPoints(d1, 'old-multi', LAUNCH_DAY)).toEqual({ available: 400, settling: 0 });
    db.close();
  });

  test('老用户历史签到 >= 5 次触发核心档', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 'old-signin5', BEFORE_CUTOFF);
    for (let i = 0; i < 5; i += 1) {
      await signIn(d1, 'old-signin5', BEFORE_CUTOFF - (5 - i) * DAY);
    }
    const res = await evaluateAndGrantRewards(d1, 'old-signin5', LAUNCH_DAY);
    expect(res.newlyGranted.map((g) => g.grantKey)).toEqual([
      'migration:v1:base:old-signin5',
      'migration:v1:core:old-signin5',
    ]);
    expect(res.newlyGrantedTotal).toBe(300);
    db.close();
  });
});

describe('QQ 群老友 14 天迁移礼 & 首次绑定小阿布防刷', () => {
  test('新用户在 14 天窗口内绑定小阿布获得迁移礼 +100 与绑定里程碑 +50；同 QQ 换绑小号两项均不可重领', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 'new-a', AFTER_CUTOFF);
    createAccount(db, 'new-b', AFTER_CUTOFF);

    // 账号 A 生成绑定码并由机器人绑定 QQ 88880001
    const codeA = await createBindCode(d1, 'new-a', LAUNCH_DAY);
    const bindA = await bindQqAccount(
      d1,
      { qqUserId: '88880001', code: codeA.code, qqGroupId: '1124313894', botId: 'bot-1' },
      LAUNCH_DAY,
    );
    // 开户 100 + QQ 迁移礼 100 + 首次绑定 50 = 250
    expect(bindA.body).toEqual({ ok: true, balance: 250 });

    const grantsA = db
      .prepare('SELECT grant_key, reward_type, delta, ref_id FROM points_reward_grants WHERE account_id = ? ORDER BY grant_key')
      .all('new-a');
    expect(grantsA).toEqual([
      { grant_key: 'migration:v1:qq:new-a', reward_type: 'migration_qq', delta: 100, ref_id: '88880001' },
      { grant_key: 'onboard:bind_bot:new-a', reward_type: 'onboard_bind_bot', delta: 50, ref_id: '88880001' },
    ]);

    // 同一 QQ 换绑到账号 B：UNIQUE(reward_type, ref_id) 拦截刷分，余额仍为 100
    const codeB = await createBindCode(d1, 'new-b', LAUNCH_DAY + 10_000);
    const bindB = await bindQqAccount(
      d1,
      { qqUserId: '88880001', code: codeB.code, qqGroupId: '1124313894', botId: 'bot-1' },
      LAUNCH_DAY + 10_000,
    );
    expect(bindB.body).toEqual({ ok: true, balance: 100 });

    const summaryB = await getPointsRewardsSummary(d1, 'new-b', LAUNCH_DAY + 20_000);
    expect(summaryB.newlyGrantedTotal).toBe(0);
    expect(summaryB.balance).toBe(100);
    expect(summaryB.migration.find((item) => item.id === 'migration_qq')?.status).toBe('locked');
    expect(summaryB.onboarding.find((item) => item.id === 'onboard_bind_bot')?.status).toBe('locked');
    db.close();
  });

  test('超过 14 天迁移窗口后不再发放 QQ 迁移礼，但仍可领首次绑定里程碑 +50', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    const afterWindow = QQ_MIGRATION_WINDOW_END_TS + HOUR;
    createAccount(db, 'late-new', afterWindow);

    const code = await createBindCode(d1, 'late-new', afterWindow);
    const bound = await bindQqAccount(
      d1,
      { qqUserId: '99990001', code: code.code },
      afterWindow,
    );
    // 开户 100 + 首次绑定 50 = 150（无迁移礼 +100）
    expect(bound.body).toEqual({ ok: true, balance: 150 });
    db.close();
  });
});

describe('4 项一次性新手里程碑', () => {
  test('采集同步 / 绑定小阿布 / 手动配窝或想收 / 集市上架或成交 全部正确校验与发放', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 'newbie', AFTER_CUTOFF);

    // 1) bytes = 0 不算有效同步
    db.prepare(
      `INSERT INTO snapshots (account_id, version, updated_at, device_id, payload, bytes)
       VALUES ('newbie', 1, ?, 'dev', '', 0)`,
    ).run(LAUNCH_DAY);
    expect((await evaluateAndGrantRewards(d1, 'newbie', LAUNCH_DAY)).newlyGranted).toEqual([]);

    // 改为 bytes > 0 → 触发首次同步 +50 与今日同步 +15
    db.prepare('UPDATE snapshots SET payload = ?, bytes = 12 WHERE account_id = ?').run('validpayload', 'newbie');
    const step1 = await evaluateAndGrantRewards(d1, 'newbie', LAUNCH_DAY);
    expect(step1.newlyGranted.map((g) => [g.grantKey, g.delta])).toEqual([
      ['onboard:sync:newbie', 50],
      ['daily:sync:newbie:2026-12-28', 15],
    ]);

    // 2) 绑定小阿布（QQ 迁移礼 +100 + 首次绑定 +50）
    db.prepare(
      `INSERT INTO qq_bot_user_bindings (qq_user_id, account_id, qq_group_id, bot_id, bound_at, updated_at)
       VALUES ('77770001', 'newbie', 'g1', 'b1', ?, ?)`,
    ).run(LAUNCH_DAY, LAUNCH_DAY);
    const step2 = await evaluateAndGrantRewards(d1, 'newbie', LAUNCH_DAY);
    expect(step2.newlyGranted.map((g) => [g.grantKey, g.delta])).toEqual([
      ['migration:v1:qq:newbie', 100],
      ['onboard:bind_bot:newbie', 50],
    ]);

    // 3) 设定想收目标（market_demand_watches）→ +30
    db.prepare(
      `INSERT INTO market_demand_watches
         (demand_id, group_id, demander_account_id, egg_game_id, created_at, updated_at)
       VALUES ('d-1', 'g1', 'newbie', 3001, ?, ?)`,
    ).run(LAUNCH_DAY, LAUNCH_DAY);
    const step3 = await evaluateAndGrantRewards(d1, 'newbie', LAUNCH_DAY);
    expect(step3.newlyGranted.map((g) => [g.grantKey, g.delta])).toEqual([
      ['onboard:goal:newbie', 30],
    ]);

    // 4) 集市上架 → +50
    await createListing(d1, {
      accountId: 'newbie',
      eggKey: 'egg-newbie-1',
      eggSnapshot: EGG_SNAPSHOT,
      price: 20,
      now: LAUNCH_DAY,
    });
    const step4 = await evaluateAndGrantRewards(d1, 'newbie', LAUNCH_DAY);
    expect(step4.newlyGranted.map((g) => [g.grantKey, g.delta])).toEqual([
      ['onboard:market:newbie', 50],
    ]);

    // 总计：100 初始 + 50 + 15 + 100 + 50 + 30 + 50 = 395
    expect(await readPoints(d1, 'newbie', LAUNCH_DAY)).toEqual({ available: 395, settling: 0 });
    db.close();
  });

  test('manual_pairs 也可触发 onboard:goal +30；已完成订单也可触发 onboard:market +50', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 'goal-user', AFTER_CUTOFF);

    db.prepare(
      `INSERT INTO manual_pairs
         (id, account_id, game_account_key, egg_game_id, mother_pet_id, father_pet_id, created_at, updated_at)
       VALUES ('mp-1', 'goal-user', 'uid:1001', 3001, 'p1', 'p2', ?, ?)`,
    ).run(LAUNCH_DAY, LAUNCH_DAY);

    const listing = await createListing(d1, {
      accountId: 'acc-seller',
      eggKey: 'egg-for-goal-user',
      eggSnapshot: EGG_SNAPSHOT,
      price: 10,
      now: LAUNCH_DAY,
    });
    const placed = await placeOrder(d1, {
      buyerAccountId: 'goal-user',
      listingId: listing.id,
      buyerRole: '收蛋角色',
      now: LAUNCH_DAY,
    });
    await confirmOrder(d1, 'goal-user', placed.order.id, LAUNCH_DAY + 1000);

    const res = await evaluateAndGrantRewards(d1, 'goal-user', LAUNCH_DAY + 2000);
    expect(res.newlyGranted.map((g) => [g.grantKey, g.delta])).toEqual([
      ['onboard:goal:goal-user', 30],
      ['onboard:market:goal-user', 50],
    ]);
    db.close();
  });
});

describe('轻量周期任务（每日同步 / 周签满 5 天 / 每周集市成交与赠送）', () => {
  test('PUT /api/sync 自动触发首次同步 +50 与每日同步 +15；同日重复不加分；次日再加 +15', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    const env = makeEnv(db);
    createAccount(db, 'sync-u', AFTER_CUTOFF);
    await addToken(db, 'sync-u', 'tok-sync-u');

    const put = (baseVersion: number, at: number) =>
      handleSyncPut(
        new Request('https://example.com/api/sync', {
          method: 'PUT',
          headers: {
            Authorization: 'Bearer tok-sync-u',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ baseVersion, payload: 'gzip-payload-data', deviceId: 'dev-1' }),
        }),
        env,
        null,
        at,
      );

    expect((await put(0, LAUNCH_DAY)).status).toBe(200);
    // 100 初始 + 50 首次同步 + 15 今日同步 = 165
    expect(await readPoints(d1, 'sync-u', LAUNCH_DAY)).toEqual({ available: 165, settling: 0 });

    // 同日第二次同步：不再加分
    expect((await put(1, LAUNCH_DAY + 2 * HOUR)).status).toBe(200);
    expect(await readPoints(d1, 'sync-u', LAUNCH_DAY + 2 * HOUR)).toEqual({ available: 165, settling: 0 });

    // 次日（北京时间 2026-12-29）同步：再加 15 -> 180
    expect((await put(2, LAUNCH_DAY + DAY)).status).toBe(200);
    expect(await readPoints(d1, 'sync-u', LAUNCH_DAY + DAY)).toEqual({ available: 180, settling: 0 });
    db.close();
  });

  test('本周累计签到满 5 天发放 +80；未满 5 天不发；跨周重新计数', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 'sign-u', AFTER_CUTOFF);

    // 周一至周四签 4 天（2026-12-28..31）
    for (let i = 0; i < 4; i += 1) {
      await signIn(d1, 'sign-u', LAUNCH_DAY + i * DAY);
    }
    expect((await evaluateAndGrantRewards(d1, 'sign-u', LAUNCH_DAY + 3 * DAY)).newlyGranted).toEqual([]);

    // 周六（跳过周五，验证非连续累计）签第 5 天（2027-01-02）
    const sat = LAUNCH_DAY + 5 * DAY;
    await signIn(d1, 'sign-u', sat);
    const granted = await evaluateAndGrantRewards(d1, 'sign-u', sat);
    expect(granted.newlyGranted).toEqual([
      {
        grantKey: 'weekly:signin5:sign-u:2026-W53',
        rewardType: 'weekly_signin5',
        delta: 80,
        label: '本周累计签到满5天奖励',
      },
    ]);
    // 100 初始 + 5*50 签到 + 80 周签 = 430
    expect(await readPoints(d1, 'sign-u', sat)).toEqual({ available: 430, settling: 0 });

    // 同一周重复评估不重复发
    expect((await evaluateAndGrantRewards(d1, 'sign-u', sat + HOUR)).newlyGranted).toEqual([]);

    // 下周一（2027-01-04，2027-W01）只有 1 次签到，进度重置为 1/5
    const nextMon = Date.parse('2027-01-04T10:00:00+08:00');
    await signIn(d1, 'sign-u', nextMon);
    const nextSummary = await getPointsRewardsSummary(d1, 'sign-u', nextMon);
    const weeklyItem = nextSummary.periodic.find((item) => item.id === 'weekly_signin5');
    expect(weeklyItem).toMatchObject({ status: 'locked', progress: { current: 1, target: 5 } });
    db.close();
  });

  test('每周集市成交/赠送：卖家 +20/笔、每周上限 3 笔、同买卖双方每周去重、免费单每日限 1 笔', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 's1', AFTER_CUTOFF);
    for (const buyer of ['b1', 'b2', 'b3', 'b4']) {
      createAccount(db, buyer, AFTER_CUTOFF);
    }

    // 1) 周一免费单给 b1 → +20（daily:free_trade:s1:2026-12-28）
    const r1 = await grantWeeklyTradeReward(d1, {
      sellerAccountId: 's1',
      buyerAccountId: 'b1',
      orderId: 'o1',
      isFree: true,
      now: LAUNCH_DAY,
    });
    expect(r1).toEqual({ granted: true, delta: 20 });

    // 2) 周一同日再免费单给 b2 → 受免费每日 1 笔限制，不发
    const r2 = await grantWeeklyTradeReward(d1, {
      sellerAccountId: 's1',
      buyerAccountId: 'b2',
      orderId: 'o2',
      isFree: true,
      now: LAUNCH_DAY + HOUR,
    });
    expect(r2).toEqual({ granted: false, delta: 0 });

    // 3) 周一付费单给同一买家 b1 → 受 (seller, buyer, isoWeek) 去重，不发
    const r3 = await grantWeeklyTradeReward(d1, {
      sellerAccountId: 's1',
      buyerAccountId: 'b1',
      orderId: 'o3',
      isFree: false,
      now: LAUNCH_DAY + 2 * HOUR,
    });
    expect(r3).toEqual({ granted: false, delta: 0 });

    // 4) 周一付费单给 b2 → +20（本周第 2 笔）
    const r4 = await grantWeeklyTradeReward(d1, {
      sellerAccountId: 's1',
      buyerAccountId: 'b2',
      orderId: 'o4',
      isFree: false,
      now: LAUNCH_DAY + 3 * HOUR,
    });
    expect(r4).toEqual({ granted: true, delta: 20 });

    // 5) 周二免费单给 b3 → +20（新一天 + 本周第 3 笔）
    const r5 = await grantWeeklyTradeReward(d1, {
      sellerAccountId: 's1',
      buyerAccountId: 'b3',
      orderId: 'o5',
      isFree: true,
      now: LAUNCH_DAY + DAY,
    });
    expect(r5).toEqual({ granted: true, delta: 20 });

    // 6) 周三付费单给 b4 → 本周已满 3 笔上限，不发
    const r6 = await grantWeeklyTradeReward(d1, {
      sellerAccountId: 's1',
      buyerAccountId: 'b4',
      orderId: 'o6',
      isFree: false,
      now: LAUNCH_DAY + 2 * DAY,
    });
    expect(r6).toEqual({ granted: false, delta: 0 });

    // 100 初始 + 3*20 = 160
    expect(await readPoints(d1, 's1', LAUNCH_DAY + 2 * DAY)).toEqual({ available: 160, settling: 0 });

    // 7) 下周一新周期（2027-W01）与 b1 再次成交 → 重新计数 +20
    const nextMon = Date.parse('2027-01-04T10:00:00+08:00');
    const r7 = await grantWeeklyTradeReward(d1, {
      sellerAccountId: 's1',
      buyerAccountId: 'b1',
      orderId: 'o7',
      isFree: false,
      now: nextMon,
    });
    expect(r7).toEqual({ granted: true, delta: 20 });
    expect(await readPoints(d1, 's1', nextMon)).toEqual({ available: 180, settling: 0 });
    db.close();
  });

  test('confirmOrder 成交后自动给卖家发放周常成交奖励 +20（重复确认不重复发）', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 'seller-t', AFTER_CUTOFF);
    createAccount(db, 'buyer-t', AFTER_CUTOFF);

    const listing = await createListing(d1, {
      accountId: 'seller-t',
      eggKey: 'egg-trade-1',
      eggSnapshot: EGG_SNAPSHOT,
      price: 30,
      now: LAUNCH_DAY,
    });
    const placed = await placeOrder(d1, {
      buyerAccountId: 'buyer-t',
      listingId: listing.id,
      buyerRole: '收蛋角色',
      now: LAUNCH_DAY,
    });
    await confirmOrder(d1, 'buyer-t', placed.order.id, LAUNCH_DAY + 1000);
    // 卖家：100 初始 + 30 卖蛋 + 20 成交奖励 = 150
    expect(await readPoints(d1, 'seller-t', LAUNCH_DAY + 1000)).toEqual({ available: 150, settling: 0 });

    // 重复确认幂等
    await confirmOrder(d1, 'buyer-t', placed.order.id, LAUNCH_DAY + 2000);
    expect(await readPoints(d1, 'seller-t', LAUNCH_DAY + 2000)).toEqual({ available: 150, settling: 0 });
    db.close();
  });
});

describe('HTTP 路由、流水合并与缺表降级', () => {
  test('GET /api/points/rewards 与 POST /api/points/rewards/claim 鉴权及返回结构', async () => {
    const db = openFullDb();
    const env = makeEnv(db);
    createAccount(db, 'http-u', BEFORE_CUTOFF);
    await addToken(db, 'http-u', 'tok-http-u');
    db.prepare(
      `INSERT INTO snapshots (account_id, version, updated_at, device_id, payload, bytes)
       VALUES ('http-u', 1, ?, 'dev', 'payload', 7)`,
    ).run(BEFORE_CUTOFF);

    const unauth = await route(new Request('https://example.com/api/points/rewards'), env);
    expect(unauth.status).toBe(401);

    const first = await route(
      new Request('https://example.com/api/points/rewards', {
        headers: { Authorization: 'Bearer tok-http-u' },
      }),
      env,
    );
    expect(first.status).toBe(200);
    const body1 = (await first.json()) as Record<string, any>;
    expect(body1).toMatchObject({
      ok: true,
      balance: 300,
      newlyGrantedTotal: 200,
    });
    expect(body1.migration).toHaveLength(2);
    expect(body1.onboarding).toHaveLength(4);
    expect(body1.periodic).toHaveLength(3);

    const claim = await route(
      new Request('https://example.com/api/points/rewards/claim', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-http-u' },
      }),
      env,
    );
    expect(claim.status).toBe(200);
    const body2 = (await claim.json()) as Record<string, any>;
    expect(body2).toMatchObject({
      ok: true,
      balance: 300,
      newlyGrantedTotal: 0,
      newlyGranted: [],
    });
    db.close();
  });

  test('GET /api/points/ledger 合并奖励流水并按 createdAt DESC 排序', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    const env = makeEnv(db);
    createAccount(db, 'ledger-u', BEFORE_CUTOFF);
    await addToken(db, 'ledger-u', 'tok-ledger-u');
    await ensurePointsAccount(d1, 'ledger-u', LAUNCH_DAY - 10_000);
    await grantReward(d1, {
      grantKey: 'migration:v1:base:ledger-u',
      accountId: 'ledger-u',
      rewardType: 'migration_base',
      delta: 150,
      label: '老用户过渡礼包',
      now: LAUNCH_DAY + 1000,
    });
    await grantReward(d1, {
      grantKey: 'onboard:sync:ledger-u',
      accountId: 'ledger-u',
      rewardType: 'onboard_sync',
      delta: 50,
      label: '首次采集同步奖励',
      now: LAUNCH_DAY + 2000,
    });

    const response = await handlePoints(
      new Request('https://example.com/api/points/ledger', {
        headers: { Authorization: 'Bearer tok-ledger-u' },
      }),
      env,
      null,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ledger: Array<Record<string, any>> };
    expect(body.ledger.map((row) => [row.kind, row.delta, row.label ?? null])).toEqual([
      ['reward', 50, '首次采集同步奖励'],
      ['reward', 150, '老用户过渡礼包'],
      ['initial', 100, null],
    ]);
    expect(await listRewardLedgerEntries(d1, 'ledger-u')).toHaveLength(2);
    db.close();
  });

  test('points_reward_grants 表缺失时所有发分、摘要与流水合并均静默降级不抛错', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    db.exec('DROP TABLE points_reward_grants');

    expect(
      await grantReward(d1, {
        grantKey: 'test:missing',
        accountId: 'acc-seller',
        rewardType: 'test',
        delta: 50,
        label: '测试',
        now: LAUNCH_DAY,
      }),
    ).toEqual({ granted: false, delta: 0 });

    expect(await evaluateAndGrantRewards(d1, 'acc-seller', LAUNCH_DAY)).toEqual({
      newlyGranted: [],
      newlyGrantedTotal: 0,
    });

    expect(
      await grantWeeklyTradeReward(d1, {
        sellerAccountId: 'acc-seller',
        buyerAccountId: 'acc-buyer',
        orderId: 'o-missing',
        isFree: false,
        now: LAUNCH_DAY,
      }),
    ).toEqual({ granted: false, delta: 0 });

    const existing = [
      { id: 'initial:acc-seller', delta: 100, kind: 'initial', refId: null, createdAt: LAUNCH_DAY },
    ];
    expect(await mergeRewardPointsLedger(d1, 'acc-seller', existing)).toEqual(existing);

    const summary = await getPointsRewardsSummary(d1, 'acc-seller', LAUNCH_DAY);
    expect(summary.balance).toBe(100);
    expect(summary.newlyGrantedTotal).toBe(0);

    // 切分点之前也不发分
    expect(POINTS_CUTOFF_TS).toBe(Date.parse('2026-12-28T00:00:00+08:00'));
    db.close();
  });
});
