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
  INVITE_INVITEE_DELTA,
  INVITE_INVITER_DELTA,
  INVITE_REWARD_CAP,
  POINTS_CUTOFF_TS,
  QQ_MIGRATION_WINDOW_END_TS,
  claimInviteCode,
  ensureInviteCode,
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

const INVITE_MIGRATION_SQL = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../migrations/2027-01-01-points-invite.sql',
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

    // 4) 集市上架 → 首次集市 +50 + 每日社区互动 +10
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
      ['daily:community:newbie:2026-12-28', 10],
    ]);

    // 总计：100 初始 + 50 + 15 + 100 + 50 + 30 + 50 + 10 = 405
    expect(await readPoints(d1, 'newbie', LAUNCH_DAY)).toEqual({ available: 405, settling: 0 });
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
    expect(body1.periodic).toHaveLength(5);
    expect(body1.invite).toMatchObject({
      invitedCount: 0,
      maxInvites: null,
      inviterDelta: INVITE_INVITER_DELTA,
      inviteeDelta: INVITE_INVITEE_DELTA,
      totalEarned: 0,
      canClaim: false,
      claimedCode: null,
      claimStatus: null,
    });
    expect(INVITE_INVITER_DELTA).toBe(500);
    expect(INVITE_INVITEE_DELTA).toBe(100);
    expect(INVITE_REWARD_CAP).toBeNull();
    expect(body1.invite.myCode).toMatch(/^[2-9A-HJ-NP-Z]{8}$/);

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

describe('日常活跃任务升级（每日社区互动 + 本周采集同步满 3 天）', () => {
  test('每日社区互动：当日发布赐福或集市上架触发 +10，同日幂等、次日可再领', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 'comm-u', AFTER_CUTOFF);

    // 当日无记录 → 不发
    expect((await evaluateAndGrantRewards(d1, 'comm-u', LAUNCH_DAY)).newlyGranted).toEqual([]);

    // 当日发布 1 条赐福 → 触发 daily_community +10
    db.prepare(
      `INSERT INTO blessings
         (id, owner_id, pet_key, game_account, species_id, species_name, is_shiny, nature,
          nature_by_item, speciality, speciality_id, bonuses_json, note, created_at, updated_at)
       VALUES ('b-1', 'comm-u', 'pet-1', 'uid1', 1001, '火花', 0, '平和', 0, '强壮', 10, '[]', '', ?, ?)`,
    ).run(LAUNCH_DAY, LAUNCH_DAY);

    const day1 = await evaluateAndGrantRewards(d1, 'comm-u', LAUNCH_DAY + HOUR);
    expect(day1.newlyGranted.map((g) => [g.grantKey, g.delta, g.label])).toEqual([
      ['daily:community:comm-u:2026-12-28', 10, '每日赐福/上架蛋奖励'],
    ]);

    const day1Summary = await getPointsRewardsSummary(d1, 'comm-u', LAUNCH_DAY + HOUR);
    expect(day1Summary.periodic.find((i) => i.id === 'daily_community')).toMatchObject({
      id: 'daily_community',
      title: '每日赐福 / 上架蛋',
      status: 'claimed',
      hint: '今天发布 1 条精灵赐福，或在集市上架 1 颗蛋即可自动到账',
    });

    // 同日再上架 1 颗蛋：只触发首次集市 +50，不重复发 daily_community
    await createListing(d1, {
      accountId: 'comm-u',
      eggKey: 'egg-comm-1',
      eggSnapshot: EGG_SNAPSHOT,
      price: 20,
      now: LAUNCH_DAY + 2 * HOUR,
    });
    const day1Again = await evaluateAndGrantRewards(d1, 'comm-u', LAUNCH_DAY + 2 * HOUR);
    expect(day1Again.newlyGranted.map((g) => [g.grantKey, g.delta])).toEqual([
      ['onboard:market:comm-u', 50],
    ]);

    // 次日未操作：不发
    const day2 = LAUNCH_DAY + DAY;
    expect((await evaluateAndGrantRewards(d1, 'comm-u', day2)).newlyGranted).toEqual([]);

    // 次日上架 1 颗蛋：再次获得 daily_community +10
    await createListing(d1, {
      accountId: 'comm-u',
      eggKey: 'egg-comm-2',
      eggSnapshot: EGG_SNAPSHOT,
      price: 20,
      now: day2 + HOUR,
    });
    const day2Res = await evaluateAndGrantRewards(d1, 'comm-u', day2 + HOUR);
    expect(day2Res.newlyGranted.map((g) => [g.grantKey, g.delta])).toEqual([
      ['daily:community:comm-u:2026-12-29', 10],
    ]);
    db.close();
  });

  test('本周采集同步满 3 天：前 2 天累计进度，第 3 天当次自动发 +40，跨周重置', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    const env = makeEnv(db);
    createAccount(db, 'sync3-u', AFTER_CUTOFF);
    await addToken(db, 'sync3-u', 'tok-sync3-u');

    const put = (baseVersion: number, at: number) =>
      handleSyncPut(
        new Request('https://example.com/api/sync', {
          method: 'PUT',
          headers: {
            Authorization: 'Bearer tok-sync3-u',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ baseVersion, payload: `payload-${baseVersion}`, deviceId: 'dev-1' }),
        }),
        env,
        null,
        at,
      );

    // 周一、周二各同步 1 次：进度 2/3，未发周同步奖
    expect((await put(0, LAUNCH_DAY)).status).toBe(200);
    expect((await put(1, LAUNCH_DAY + DAY)).status).toBe(200);
    const midSummary = await getPointsRewardsSummary(d1, 'sync3-u', LAUNCH_DAY + DAY + HOUR);
    expect(midSummary.periodic.find((i) => i.id === 'weekly_sync3')).toMatchObject({
      status: 'locked',
      progress: { current: 2, target: 3 },
    });

    // 周四同步第 3 天：当次即发 daily_sync +15 与 weekly_sync3 +40
    const thu = LAUNCH_DAY + 3 * DAY;
    expect((await put(2, thu)).status).toBe(200);
    const doneSummary = await getPointsRewardsSummary(d1, 'sync3-u', thu + HOUR);
    expect(doneSummary.periodic.find((i) => i.id === 'weekly_sync3')).toMatchObject({
      status: 'claimed',
      progress: { current: 3, target: 3 },
    });
    // 100 初始 + 50 首次同步 + 3*15 每日同步 + 40 周同步3天 = 235
    expect(doneSummary.balance).toBe(235);

    // 下周一（2027-W01）同步 1 次：新周期进度重置为 1/3
    const nextMon = Date.parse('2027-01-04T10:00:00+08:00');
    expect((await put(3, nextMon)).status).toBe(200);
    const nextSummary = await getPointsRewardsSummary(d1, 'sync3-u', nextMon + HOUR);
    expect(nextSummary.periodic.find((i) => i.id === 'weekly_sync3')).toMatchObject({
      status: 'locked',
      progress: { current: 1, target: 3 },
    });
    db.close();
  });
});

describe('邀请新人奖励体系（防刷、上限、HTTP 与缺表降级）', () => {
  test('points-invite migration 可重复执行且索引完整', () => {
    const db = openFullDb();
    expect(() => db.exec(INVITE_MIGRATION_SQL)).not.toThrow();
    expect(() => db.exec(INVITE_MIGRATION_SQL)).not.toThrow();
    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'points_invite_claims'")
      .all()
      .map((row) => String(row.name));
    expect(indexes).toContain('idx_points_invite_claims_inviter');
    db.close();
  });

  test('固定邀请码幂等生成；新人分步完成 4 项新手任务，邀请人逐项拿 150+100+50+100+100满贯=500 分且幂等', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    const env = makeEnv(db);
    createAccount(db, 'inviter-1', BEFORE_CUTOFF);
    createAccount(db, 'invitee-1', LAUNCH_DAY);
    await addToken(db, 'invitee-1', 'tok-invitee-1');

    const code1 = await ensureInviteCode(d1, 'inviter-1', LAUNCH_DAY);
    const code2 = await ensureInviteCode(d1, 'inviter-1', LAUNCH_DAY + 1000);
    expect(code1).toBeTruthy();
    expect(code1).toBe(code2);
    expect(code1).toMatch(/^[2-9A-HJ-NP-Z]{8}$/);

    // 新号通过 HTTP 填写邀请码（支持小写与空格）→ pending
    const claimResp = await route(
      new Request('https://example.com/api/points/rewards/invite/claim', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-invitee-1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: ` ${code1!.toLowerCase()} ` }),
      }),
      env,
    );
    expect(claimResp.status).toBe(200);
    const claimBody = (await claimResp.json()) as Record<string, any>;
    expect(claimBody.invite).toMatchObject({
      canClaim: false,
      claimedCode: code1,
      claimStatus: 'pending',
    });
    // 尚未完成新手任务，双方都未收到邀请奖励
    expect(await readPoints(d1, 'invitee-1', LAUNCH_DAY)).toEqual({ available: 100, settling: 0 });
    expect(await readPoints(d1, 'inviter-1', LAUNCH_DAY)).toEqual({ available: 100, settling: 0 });

    // 1) 新人完成首次非空采集同步 → 新人 +50 首同步 +15 日同步 +100 见面礼 = 265；邀请人 +150 = 250
    db.prepare(
      `INSERT INTO snapshots (account_id, version, updated_at, device_id, payload, bytes)
       VALUES ('invitee-1', 1, ?, 'dev', 'non-empty', 9)`,
    ).run(LAUNCH_DAY + HOUR);

    const step1 = await evaluateAndGrantRewards(d1, 'invitee-1', LAUNCH_DAY + HOUR);
    expect(step1.newlyGranted.map((g) => [g.grantKey, g.delta])).toEqual([
      ['onboard:sync:invitee-1', 50],
      ['daily:sync:invitee-1:2026-12-28', 15],
      ['invite:invitee:invitee-1', 100],
    ]);
    expect(await readPoints(d1, 'invitee-1', LAUNCH_DAY + HOUR)).toEqual({ available: 265, settling: 0 });
    expect(await readPoints(d1, 'inviter-1', LAUNCH_DAY + HOUR)).toEqual({ available: 250, settling: 0 });

    // 2) 新人完成首次绑定小阿布 → 邀请人 +100（累计返利 250，余额 350）
    db.prepare(
      `INSERT INTO qq_bot_user_bindings (qq_user_id, account_id, qq_group_id, bot_id, bound_at, updated_at)
       VALUES ('66660001', 'invitee-1', 'g1', 'b1', ?, ?)`,
    ).run(LAUNCH_DAY + 2 * HOUR, LAUNCH_DAY + 2 * HOUR);
    await evaluateAndGrantRewards(d1, 'invitee-1', LAUNCH_DAY + 2 * HOUR);
    expect(await readPoints(d1, 'inviter-1', LAUNCH_DAY + 2 * HOUR)).toEqual({ available: 350, settling: 0 });

    // 3) 新人首次设定想收目标 → 邀请人 +50（累计返利 300，余额 400）
    db.prepare(
      `INSERT INTO market_demand_watches
         (demand_id, group_id, demander_account_id, egg_game_id, created_at, updated_at)
       VALUES ('d-inv-1', 'g1', 'invitee-1', 3001, ?, ?)`,
    ).run(LAUNCH_DAY + 3 * HOUR, LAUNCH_DAY + 3 * HOUR);
    await evaluateAndGrantRewards(d1, 'invitee-1', LAUNCH_DAY + 3 * HOUR);
    expect(await readPoints(d1, 'inviter-1', LAUNCH_DAY + 3 * HOUR)).toEqual({ available: 400, settling: 0 });

    // 4) 新人首次集市上架 → 邀请人 +100（集市）+ 100（4 项全完成满贯奖），累计返利 500，余额 600
    await createListing(d1, {
      accountId: 'invitee-1',
      eggKey: 'egg-invitee-1',
      eggSnapshot: EGG_SNAPSHOT,
      price: 20,
      now: LAUNCH_DAY + 4 * HOUR,
    });
    await evaluateAndGrantRewards(d1, 'invitee-1', LAUNCH_DAY + 4 * HOUR);
    expect(await readPoints(d1, 'inviter-1', LAUNCH_DAY + 4 * HOUR)).toEqual({ available: 600, settling: 0 });

    // 校验邀请人流水文案与幂等
    const mirrorRows = db
      .prepare(
        `SELECT grant_key, reward_type, delta, label
           FROM points_reward_grants
          WHERE account_id = 'inviter-1' AND reward_type = 'invite_mirror'
          ORDER BY grant_key`,
      )
      .all();
    expect(mirrorRows).toEqual([
      {
        grant_key: 'invite:mirror:full_bonus:inviter-1:invitee-1',
        reward_type: 'invite_mirror',
        delta: 100,
        label: '老带新 · 好友完成全部新手任务满贯奖',
      },
      {
        grant_key: 'invite:mirror:onboard_bind_bot:inviter-1:invitee-1',
        reward_type: 'invite_mirror',
        delta: 100,
        label: '老带新 · 好友完成首次绑定小阿布',
      },
      {
        grant_key: 'invite:mirror:onboard_goal:inviter-1:invitee-1',
        reward_type: 'invite_mirror',
        delta: 50,
        label: '老带新 · 好友完成首次设定目标',
      },
      {
        grant_key: 'invite:mirror:onboard_market:inviter-1:invitee-1',
        reward_type: 'invite_mirror',
        delta: 100,
        label: '老带新 · 好友完成首次集市上架/成交',
      },
      {
        grant_key: 'invite:mirror:onboard_sync:inviter-1:invitee-1',
        reward_type: 'invite_mirror',
        delta: 150,
        label: '老带新 · 好友完成首次采集同步',
      },
    ]);

    // 双方重复评估均幂等不重发；邀请人摘要显示已邀 1 人、累计 +500，新人状态为 rewarded
    expect((await evaluateAndGrantRewards(d1, 'invitee-1', LAUNCH_DAY + 5 * HOUR)).newlyGranted).toEqual([]);
    const inviterSummary = await getPointsRewardsSummary(d1, 'inviter-1', LAUNCH_DAY + 5 * HOUR);
    expect(inviterSummary.newlyGrantedTotal).toBe(0);
    expect(inviterSummary.invite).toMatchObject({
      invitedCount: 1,
      maxInvites: null,
      totalEarned: 500,
    });
    const inviteeSummary = await getPointsRewardsSummary(d1, 'invitee-1', LAUNCH_DAY + 5 * HOUR);
    expect(inviteeSummary.invite.claimStatus).toBe('rewarded');
    db.close();
  });

  test('邀请人打开任务弹窗自动补发受邀人已完成的新手里程碑返利与满贯奖并计入 newlyGranted', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 'inviter-backfill', BEFORE_CUTOFF);
    createAccount(db, 'invitee-backfill', LAUNCH_DAY);
    const code = (await ensureInviteCode(d1, 'inviter-backfill', LAUNCH_DAY))!;

    // 模拟绑定关系已写入且受邀人已在 points_reward_grants 中领完全部 4 项新手任务，但尚未触发邀请人发分
    db.prepare(
      `INSERT INTO points_invite_claims
         (invitee_account_id, inviter_account_id, code, status, created_at, rewarded_at)
       VALUES ('invitee-backfill', 'inviter-backfill', ?, 'pending', ?, NULL)`,
    ).run(code, LAUNCH_DAY);
    await grantReward(d1, {
      grantKey: 'onboard:sync:invitee-backfill',
      accountId: 'invitee-backfill',
      rewardType: 'onboard_sync',
      delta: 50,
      label: '首次采集同步奖励',
      now: LAUNCH_DAY + HOUR,
    });
    await grantReward(d1, {
      grantKey: 'onboard:bind_bot:invitee-backfill',
      accountId: 'invitee-backfill',
      rewardType: 'onboard_bind_bot',
      delta: 50,
      label: '首次绑定小阿布奖励',
      now: LAUNCH_DAY + HOUR,
    });
    await grantReward(d1, {
      grantKey: 'onboard:goal:invitee-backfill',
      accountId: 'invitee-backfill',
      rewardType: 'onboard_goal',
      delta: 30,
      label: '首次设定配窝/想收目标奖励',
      now: LAUNCH_DAY + HOUR,
    });
    await grantReward(d1, {
      grantKey: 'onboard:market:invitee-backfill',
      accountId: 'invitee-backfill',
      rewardType: 'onboard_market',
      delta: 50,
      label: '首次集市上架/成交奖励',
      now: LAUNCH_DAY + HOUR,
    });

    // 邀请人打开「任务与礼包」→ 自动扫描并补发 150 + 100 + 50 + 100 + 100满贯 = 500 分，计入 newlyGranted
    const summary = await getPointsRewardsSummary(d1, 'inviter-backfill', LAUNCH_DAY + 2 * HOUR);
    expect(summary.newlyGranted.map((g) => [g.grantKey, g.delta])).toEqual([
      ['invite:mirror:onboard_sync:inviter-backfill:invitee-backfill', 150],
      ['invite:mirror:onboard_bind_bot:inviter-backfill:invitee-backfill', 100],
      ['invite:mirror:onboard_goal:inviter-backfill:invitee-backfill', 50],
      ['invite:mirror:onboard_market:inviter-backfill:invitee-backfill', 100],
      ['invite:mirror:full_bonus:inviter-backfill:invitee-backfill', 100],
    ]);
    expect(summary.newlyGrantedTotal).toBe(500);
    expect(summary.balance).toBe(600);
    expect(summary.invite).toMatchObject({
      invitedCount: 1,
      totalEarned: 500,
    });

    // 再次拉取不再重复发
    const again = await getPointsRewardsSummary(d1, 'inviter-backfill', LAUNCH_DAY + 3 * HOUR);
    expect(again.newlyGranted).toEqual([]);
    expect(again.balance).toBe(600);
    db.close();
  });

  test('新人已完成首次同步后再填码当场发分；校验自填/老号/重复/无效码', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 'inviter-2', BEFORE_CUTOFF);
    createAccount(db, 'old-acct', LAUNCH_DAY - 8 * DAY);
    createAccount(db, 'new-synced', LAUNCH_DAY - 2 * DAY);

    const inviterCode = (await ensureInviteCode(d1, 'inviter-2', LAUNCH_DAY))!;
    const selfCode = (await ensureInviteCode(d1, 'new-synced', LAUNCH_DAY))!;

    // 各种防刷拦截
    expect(await claimInviteCode(d1, 'new-synced', 'BAD', LAUNCH_DAY)).toMatchObject({
      ok: false,
      status: 400,
      code: 'INVALID_INVITE_CODE',
    });
    expect(await claimInviteCode(d1, 'old-acct', inviterCode, LAUNCH_DAY)).toMatchObject({
      ok: false,
      status: 400,
      code: 'INVITE_NOT_NEW_ACCOUNT',
    });
    expect(await claimInviteCode(d1, 'new-synced', 'ZZZZZZZZ', LAUNCH_DAY)).toMatchObject({
      ok: false,
      status: 404,
      code: 'INVITE_CODE_NOT_FOUND',
    });
    expect(await claimInviteCode(d1, 'new-synced', selfCode, LAUNCH_DAY)).toMatchObject({
      ok: false,
      status: 400,
      code: 'INVITE_SELF_FORBIDDEN',
    });

    // 已完成首次同步的新号填码 → 当场双边发分（邀请人返利首同步 +150，新人见面礼 +100）
    db.prepare(
      `INSERT INTO snapshots (account_id, version, updated_at, device_id, payload, bytes)
       VALUES ('new-synced', 1, ?, 'dev', 'ok', 2)`,
    ).run(LAUNCH_DAY - DAY);
    const okRes = await claimInviteCode(d1, 'new-synced', inviterCode, LAUNCH_DAY);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.summary.invite.claimStatus).toBe('rewarded');
      expect(okRes.summary.newlyGranted.map((g) => g.grantKey)).toContain('invite:invitee:new-synced');
    }
    expect(await readPoints(d1, 'inviter-2', LAUNCH_DAY)).toEqual({ available: 250, settling: 0 });

    // 不能重复绑定
    expect(await claimInviteCode(d1, 'new-synced', inviterCode, LAUNCH_DAY + 1000)).toMatchObject({
      ok: false,
      status: 409,
      code: 'INVITE_ALREADY_CLAIMED',
    });
    db.close();
  });

  test('取消邀请人数上限：第 11 位受邀新人同样正常给邀请人返利，且新人照常得 +100 见面礼', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 'top-inviter', BEFORE_CUTOFF);
    const code = (await ensureInviteCode(d1, 'top-inviter', LAUNCH_DAY))!;

    for (let i = 1; i <= 11; i += 1) {
      const inviteeId = `fresh-${i}`;
      createAccount(db, inviteeId, LAUNCH_DAY);
      db.prepare(
        `INSERT INTO snapshots (account_id, version, updated_at, device_id, payload, bytes)
         VALUES (?, 1, ?, 'dev', 'ok', 2)`,
      ).run(inviteeId, LAUNCH_DAY);
      db.prepare(
        `INSERT INTO market_demand_watches
           (demand_id, group_id, demander_account_id, egg_game_id, created_at, updated_at)
         VALUES (?, 'g1', ?, 3001, ?, ?)`,
      ).run(`d-fresh-${i}`, inviteeId, LAUNCH_DAY, LAUNCH_DAY);
      const res = await claimInviteCode(d1, inviteeId, code, LAUNCH_DAY + i * 1000);
      expect(res.ok).toBe(true);
    }

    // 邀请人：100 初始 + 11 * (150 首同步 + 50 设目标) = 2300（第 11 人照常返利，无上限）
    expect(await readPoints(d1, 'top-inviter', LAUNCH_DAY + 20_000)).toEqual({
      available: 2300,
      settling: 0,
    });
    // 第 11 个受邀人：100 初始 + 50 首同步 + 15 日同步 + 30 设目标 + 100 见面礼 = 295
    expect(await readPoints(d1, 'fresh-11', LAUNCH_DAY + 20_000)).toEqual({
      available: 295,
      settling: 0,
    });
    const inviterSummary = await getPointsRewardsSummary(d1, 'top-inviter', LAUNCH_DAY + 20_000);
    expect(inviterSummary.newlyGrantedTotal).toBe(0);
    expect(inviterSummary.balance).toBe(2300);
    expect(inviterSummary.invite).toMatchObject({
      invitedCount: 11,
      maxInvites: null,
      totalEarned: 2200,
    });
    db.close();
  });

  test('兼容旧版 invite:inviter 奖励记录：不崩溃且累计进 totalEarned', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 'legacy-inviter', BEFORE_CUTOFF);
    await grantReward(d1, {
      grantKey: 'invite:inviter:legacy-inviter:old-invitee',
      accountId: 'legacy-inviter',
      rewardType: 'invite_inviter',
      delta: 80,
      label: '邀请新人奖励',
      now: LAUNCH_DAY,
    });

    const summary = await getPointsRewardsSummary(d1, 'legacy-inviter', LAUNCH_DAY + HOUR);
    expect(summary.invite).toMatchObject({
      invitedCount: 1,
      totalEarned: 80,
    });
    db.close();
  });

  test('邀请表缺失时 summary 与 evaluate 优雅降级、claim 返回 503 不抛错', async () => {
    const db = openFullDb();
    const d1 = asD1(db);
    createAccount(db, 'degrade-u', LAUNCH_DAY);
    db.exec('DROP TABLE points_invite_claims; DROP TABLE points_invite_codes;');

    const summary = await getPointsRewardsSummary(d1, 'degrade-u', LAUNCH_DAY);
    expect(summary.invite).toMatchObject({
      myCode: null,
      invitedCount: 0,
      canClaim: false,
      claimedCode: null,
      claimStatus: null,
    });

    const claim = await claimInviteCode(d1, 'degrade-u', 'ABCD2345', LAUNCH_DAY);
    expect(claim).toMatchObject({ ok: false, status: 503, code: 'INVITE_UNAVAILABLE' });
    db.close();
  });
});
