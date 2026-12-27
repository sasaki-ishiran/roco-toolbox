/**
 * 积分制平滑过渡：老用户过渡礼包、新手里程碑与轻量周期任务（2026-12-28）。
 *
 * 沿用 botPoints.ts 的纯增量零风险模式：
 * - 独立表 `points_reward_grants` 负责幂等锚点与防刷唯一约束（绝不修改 `points_ledger` 的 CHECK）；
 * - 发放时先 `INSERT OR IGNORE` 落库，仅当 `meta.changes === 1` 才给 `points_accounts.available` 加分；
 * - 流水通过 `mergeRewardPointsLedger` 合并进 `GET /api/points/ledger`；
 * - 缺失表时静默降级，绝不影响同步、绑定、下单、确认收货等主流程。
 */
import { shanghaiDayKey } from '../../src/domain/market';
import { ensurePointsAccount, peekPoints } from './market/store';
import { authenticate, type Env, json } from './util';

const SHANGHAI_OFFSET_MS = 8 * 3_600_000;
const DAY_MS = 24 * 3_600_000;

/** 积分制平滑过渡切换时间点（北京时间 2026-12-28 00:00:00）。 */
export const POINTS_CUTOFF_TS = Date.parse('2026-12-28T00:00:00+08:00');
/** QQ 群老友 14 天迁移窗口截止时间（北京时间 2027-01-12 00:00:00）。 */
export const QQ_MIGRATION_WINDOW_END_TS = Date.parse('2027-01-12T00:00:00+08:00');

export const MIGRATION_BASE_DELTA = 150;
export const MIGRATION_CORE_DELTA = 150;
export const MIGRATION_QQ_DELTA = 100;
export const ONBOARD_SYNC_DELTA = 50;
export const ONBOARD_BIND_BOT_DELTA = 50;
export const ONBOARD_GOAL_DELTA = 30;
export const ONBOARD_MARKET_DELTA = 50;
export const DAILY_SYNC_DELTA = 15;
export const WEEKLY_SIGNIN5_DELTA = 80;
export const WEEKLY_SIGNIN5_TARGET = 5;
export const WEEKLY_TRADE_DELTA = 20;
export const WEEKLY_TRADE_WEEKLY_CAP = 3;

export type PointsRewardStatus = 'claimed' | 'available' | 'locked';

export interface PointsRewardItem {
  id: string;
  title: string;
  delta: number;
  status: PointsRewardStatus;
  progress?: { current: number; target: number };
  hint: string;
}

export interface GrantedRewardItem {
  grantKey: string;
  rewardType: string;
  delta: number;
  label: string;
}

export interface PointsRewardsSummary {
  balance: number;
  newlyGranted: GrantedRewardItem[];
  newlyGrantedTotal: number;
  migration: PointsRewardItem[];
  onboarding: PointsRewardItem[];
  periodic: PointsRewardItem[];
}

export interface RewardLedgerEntry {
  id: string;
  delta: number;
  kind: 'reward';
  refId: string | null;
  createdAt: number;
  label: string;
}

export interface GrantRewardInput {
  grantKey: string;
  accountId: string;
  rewardType: string;
  delta: number;
  label: string;
  refId?: string | null;
  now?: number;
}

export interface GrantRewardResult {
  granted: boolean;
  delta: number;
}

export interface EvaluateRewardsResult {
  newlyGranted: GrantedRewardItem[];
  newlyGrantedTotal: number;
}

export interface ShanghaiWeekInfo {
  isoWeek: string;
  mondayDayKey: string;
  sundayDayKey: string;
  weekStartTs: number;
  weekEndTs: number;
}

function isMissingTableError(error: unknown): boolean {
  return /no such table/i.test(String(error));
}

function formatUtcYmd(utcMs: number): string {
  const date = new Date(utcMs);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** 计算给定时间戳对应的北京时间自然周（周一 00:00 ~ 周日 23:59:59.999）与 ISO 周号（YYYY-Www）。 */
export function shanghaiIsoWeek(at: number): ShanghaiWeekInfo {
  const shifted = new Date(at + SHANGHAI_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const day = shifted.getUTCDate();
  const dow = shifted.getUTCDay();
  const isoDow = dow === 0 ? 7 : dow;

  const mondayShiftedMs = Date.UTC(year, month, day - (isoDow - 1));
  const sundayShiftedMs = mondayShiftedMs + 6 * DAY_MS;

  const thursdayShifted = new Date(mondayShiftedMs + 3 * DAY_MS);
  const isoYear = thursdayShifted.getUTCFullYear();
  const jan4Ms = Date.UTC(isoYear, 0, 4);
  const jan4Dow = new Date(jan4Ms).getUTCDay() || 7;
  const week1MondayMs = jan4Ms - (jan4Dow - 1) * DAY_MS;
  const weekNo = Math.floor((mondayShiftedMs - week1MondayMs) / (7 * DAY_MS)) + 1;

  return {
    isoWeek: `${isoYear}-W${String(weekNo).padStart(2, '0')}`,
    mondayDayKey: formatUtcYmd(mondayShiftedMs),
    sundayDayKey: formatUtcYmd(sundayShiftedMs),
    weekStartTs: mondayShiftedMs - SHANGHAI_OFFSET_MS,
    weekEndTs: mondayShiftedMs + 7 * DAY_MS - SHANGHAI_OFFSET_MS,
  };
}

async function safeFirst<T>(
  db: D1Database,
  sql: string,
  ...binds: unknown[]
): Promise<T | null> {
  try {
    return (await db.prepare(sql).bind(...binds).first<T>()) ?? null;
  } catch (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
}

async function safeAll<T>(
  db: D1Database,
  sql: string,
  ...binds: unknown[]
): Promise<T[]> {
  try {
    const res = await db.prepare(sql).bind(...binds).all<T>();
    return res.results ?? [];
  } catch (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }
}

/**
 * 幂等原子发分辅助：
 * 1) 先 `INSERT OR IGNORE INTO points_reward_grants`；若表尚未创建则静默返回未发放；
 * 2) 仅当 `meta.changes === 1` 才调用 `ensurePointsAccount` 并给 `points_accounts.available` 加分。
 */
export async function grantReward(
  db: D1Database,
  input: GrantRewardInput,
): Promise<GrantRewardResult> {
  const now = input.now ?? Date.now();
  const delta = Math.trunc(input.delta);
  if (!Number.isFinite(delta) || delta <= 0) {
    return { granted: false, delta: 0 };
  }
  const refId = input.refId ?? null;

  let inserted: D1Result;
  try {
    inserted = await db
      .prepare(
        `INSERT OR IGNORE INTO points_reward_grants
           (grant_key, account_id, reward_type, delta, label, ref_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(input.grantKey, input.accountId, input.rewardType, delta, input.label, refId, now)
      .run();
  } catch (error) {
    if (isMissingTableError(error)) return { granted: false, delta: 0 };
    throw error;
  }

  if ((inserted.meta.changes ?? 0) !== 1) {
    return { granted: false, delta: 0 };
  }

  await ensurePointsAccount(db, input.accountId, now);
  await db
    .prepare(
      'UPDATE points_accounts SET available = available + ?, updated_at = ? WHERE account_id = ?',
    )
    .bind(delta, now, input.accountId)
    .run();

  return { granted: true, delta };
}

interface AccountRewardFacts {
  accountCreatedAt: number | null;
  isOldUser: boolean;
  isNewUser: boolean;
  hasSnapshot: boolean;
  hasNonEmptySnapshot: boolean;
  snapshotUpdatedAt: number | null;
  hasLedgerEvidence: boolean;
  eventActiveDays: number;
  distinctGameAccounts: number;
  totalSigninCount: number;
  weeklySigninCount: number;
  hasMarketListing: boolean;
  hasAnyMarketOrder: boolean;
  hasCompletedMarketOrder: boolean;
  hasManualPairOrWatch: boolean;
  activeQqUserId: string | null;
  shanghaiDay: string;
  week: ShanghaiWeekInfo;
}

async function collectAccountFacts(
  db: D1Database,
  accountId: string,
  now: number,
): Promise<AccountRewardFacts> {
  const shanghaiDay = shanghaiDayKey(now);
  const week = shanghaiIsoWeek(now);

  const [
    accountRow,
    snapshotRow,
    ledgerEvidenceRow,
    eventDaysRow,
    accountResourceKeys,
    motherGroupKeys,
    totalSigninRow,
    weeklySigninRow,
    listingRow,
    anyOrderRow,
    completedOrderRow,
    manualPairRow,
    demandWatchRow,
    qqBindingRow,
  ] = await Promise.all([
    safeFirst<{ created_at: number | null }>(db, 'SELECT created_at FROM accounts WHERE id = ?', accountId),
    safeFirst<{ bytes: number; updated_at: number }>(
      db,
      'SELECT bytes, updated_at FROM snapshots WHERE account_id = ?',
      accountId,
    ),
    safeFirst<{ found: number }>(
      db,
      `SELECT 1 AS found FROM points_ledger
        WHERE account_id = ?
          AND (kind <> 'initial' OR created_at < ?)
        LIMIT 1`,
      accountId,
      POINTS_CUTOFF_TS,
    ),
    safeFirst<{ days: number }>(
      db,
      `SELECT COUNT(DISTINCT date((server_ts + 28800000) / 1000, 'unixepoch')) AS days
         FROM events
        WHERE account_id = ?`,
      accountId,
    ),
    safeAll<{ game_account_key: string }>(
      db,
      'SELECT DISTINCT game_account_key FROM account_resources WHERE owner_account_id = ?',
      accountId,
    ),
    safeAll<{ game_account_key: string }>(
      db,
      'SELECT DISTINCT game_account_key FROM mother_group_accounts WHERE member_account_id = ?',
      accountId,
    ),
    safeFirst<{ n: number }>(
      db,
      "SELECT COUNT(*) AS n FROM points_ledger WHERE account_id = ? AND kind = 'signin'",
      accountId,
    ),
    safeFirst<{ n: number }>(
      db,
      `SELECT COUNT(*) AS n FROM points_ledger
        WHERE account_id = ?
          AND kind = 'signin'
          AND (
            (ref_id IS NOT NULL AND ref_id >= ? AND ref_id <= ?)
            OR (ref_id IS NULL AND created_at >= ? AND created_at < ?)
          )`,
      accountId,
      week.mondayDayKey,
      week.sundayDayKey,
      week.weekStartTs,
      week.weekEndTs,
    ),
    safeFirst<{ found: number }>(
      db,
      'SELECT 1 AS found FROM market_listings WHERE account_id = ? LIMIT 1',
      accountId,
    ),
    safeFirst<{ found: number }>(
      db,
      'SELECT 1 AS found FROM market_orders WHERE buyer_account_id = ? OR seller_account_id = ? LIMIT 1',
      accountId,
      accountId,
    ),
    safeFirst<{ found: number }>(
      db,
      `SELECT 1 AS found FROM market_orders
        WHERE (buyer_account_id = ? OR seller_account_id = ?) AND status = 'completed'
        LIMIT 1`,
      accountId,
      accountId,
    ),
    safeFirst<{ found: number }>(
      db,
      'SELECT 1 AS found FROM manual_pairs WHERE account_id = ? LIMIT 1',
      accountId,
    ),
    safeFirst<{ found: number }>(
      db,
      'SELECT 1 AS found FROM market_demand_watches WHERE demander_account_id = ? LIMIT 1',
      accountId,
    ),
    safeFirst<{ qq_user_id: string }>(
      db,
      `SELECT qq_user_id FROM qq_bot_user_bindings
        WHERE account_id = ?
        ORDER BY updated_at DESC
        LIMIT 1`,
      accountId,
    ),
  ]);

  const gameAccounts = new Set<string>();
  for (const row of accountResourceKeys) if (row.game_account_key) gameAccounts.add(row.game_account_key);
  for (const row of motherGroupKeys) if (row.game_account_key) gameAccounts.add(row.game_account_key);

  const accountCreatedAt =
    typeof accountRow?.created_at === 'number' && Number.isFinite(accountRow.created_at)
      ? accountRow.created_at
      : null;

  return {
    accountCreatedAt,
    isOldUser: accountCreatedAt !== null && accountCreatedAt < POINTS_CUTOFF_TS,
    isNewUser: accountCreatedAt !== null && accountCreatedAt >= POINTS_CUTOFF_TS,
    hasSnapshot: snapshotRow !== null,
    hasNonEmptySnapshot: snapshotRow !== null && snapshotRow.bytes > 0,
    snapshotUpdatedAt: snapshotRow?.updated_at ?? null,
    hasLedgerEvidence: ledgerEvidenceRow !== null,
    eventActiveDays: Number(eventDaysRow?.days ?? 0),
    distinctGameAccounts: gameAccounts.size,
    totalSigninCount: Number(totalSigninRow?.n ?? 0),
    weeklySigninCount: Number(weeklySigninRow?.n ?? 0),
    hasMarketListing: listingRow !== null,
    hasAnyMarketOrder: anyOrderRow !== null,
    hasCompletedMarketOrder: completedOrderRow !== null,
    hasManualPairOrWatch: manualPairRow !== null || demandWatchRow !== null,
    activeQqUserId: qqBindingRow?.qq_user_id ?? null,
    shanghaiDay,
    week,
  };
}

interface EligibilityFlags {
  migrationBase: boolean;
  migrationCore: boolean;
  migrationQq: boolean;
  onboardSync: boolean;
  onboardBindBot: boolean;
  onboardGoal: boolean;
  onboardMarket: boolean;
  dailySync: boolean;
  weeklySignin5: boolean;
}

function computeEligibility(facts: AccountRewardFacts, now: number): EligibilityFlags {
  const migrationBase =
    facts.isOldUser &&
    (facts.hasSnapshot || facts.hasLedgerEvidence || facts.eventActiveDays >= 2);
  const migrationCore =
    migrationBase &&
    (facts.distinctGameAccounts >= 2 ||
      facts.totalSigninCount >= 5 ||
      facts.hasMarketListing ||
      facts.hasAnyMarketOrder);
  const migrationQq =
    facts.isNewUser &&
    now <= QQ_MIGRATION_WINDOW_END_TS &&
    facts.activeQqUserId !== null;

  const onboardSync = facts.hasNonEmptySnapshot;
  const onboardBindBot = facts.activeQqUserId !== null;
  const onboardGoal = facts.hasManualPairOrWatch;
  const onboardMarket = facts.hasMarketListing || facts.hasCompletedMarketOrder;

  const dailySync =
    facts.hasNonEmptySnapshot &&
    facts.snapshotUpdatedAt !== null &&
    shanghaiDayKey(facts.snapshotUpdatedAt) === facts.shanghaiDay;
  const weeklySignin5 = facts.weeklySigninCount >= WEEKLY_SIGNIN5_TARGET;

  return {
    migrationBase,
    migrationCore,
    migrationQq,
    onboardSync,
    onboardBindBot,
    onboardGoal,
    onboardMarket,
    dailySync,
    weeklySignin5,
  };
}

/**
 * 幂等评估并发放当前账号已达标的全部奖励（老用户过渡礼包、QQ 迁移礼、4 项新手里程碑、每日同步、周签满 5 天）。
 * 在 POINTS_CUTOFF_TS 之前或奖励表尚未迁移时安全返回空结果。
 */
export async function evaluateAndGrantRewards(
  db: D1Database,
  accountId: string,
  now = Date.now(),
): Promise<EvaluateRewardsResult> {
  if (now < POINTS_CUTOFF_TS) {
    return { newlyGranted: [], newlyGrantedTotal: 0 };
  }

  const facts = await collectAccountFacts(db, accountId, now);
  const eligible = computeEligibility(facts, now);
  const newlyGranted: GrantedRewardItem[] = [];

  const tryGrant = async (
    grantKey: string,
    rewardType: string,
    delta: number,
    label: string,
    refId: string | null = null,
  ): Promise<void> => {
    const res = await grantReward(db, {
      grantKey,
      accountId,
      rewardType,
      delta,
      label,
      refId,
      now,
    });
    if (res.granted) {
      newlyGranted.push({ grantKey, rewardType, delta: res.delta, label });
    }
  };

  if (eligible.migrationBase) {
    await tryGrant(
      `migration:v1:base:${accountId}`,
      'migration_base',
      MIGRATION_BASE_DELTA,
      '老用户过渡礼包',
    );
  }
  if (eligible.migrationCore) {
    await tryGrant(
      `migration:v1:core:${accountId}`,
      'migration_core',
      MIGRATION_CORE_DELTA,
      '老核心多号加成礼包',
    );
  }
  if (eligible.migrationQq && facts.activeQqUserId) {
    await tryGrant(
      `migration:v1:qq:${accountId}`,
      'migration_qq',
      MIGRATION_QQ_DELTA,
      'QQ群老友绑定迁移礼',
      facts.activeQqUserId,
    );
  }
  if (eligible.onboardSync) {
    await tryGrant(
      `onboard:sync:${accountId}`,
      'onboard_sync',
      ONBOARD_SYNC_DELTA,
      '首次采集同步奖励',
    );
  }
  if (eligible.onboardBindBot && facts.activeQqUserId) {
    await tryGrant(
      `onboard:bind_bot:${accountId}`,
      'onboard_bind_bot',
      ONBOARD_BIND_BOT_DELTA,
      '首次绑定小阿布奖励',
      facts.activeQqUserId,
    );
  }
  if (eligible.onboardGoal) {
    await tryGrant(
      `onboard:goal:${accountId}`,
      'onboard_goal',
      ONBOARD_GOAL_DELTA,
      '首次设定配窝/想收目标奖励',
    );
  }
  if (eligible.onboardMarket) {
    await tryGrant(
      `onboard:market:${accountId}`,
      'onboard_market',
      ONBOARD_MARKET_DELTA,
      '首次集市上架/成交奖励',
    );
  }
  if (eligible.dailySync) {
    await tryGrant(
      `daily:sync:${accountId}:${facts.shanghaiDay}`,
      'daily_sync',
      DAILY_SYNC_DELTA,
      '每日采集同步奖励',
    );
  }
  if (eligible.weeklySignin5) {
    await tryGrant(
      `weekly:signin5:${accountId}:${facts.week.isoWeek}`,
      'weekly_signin5',
      WEEKLY_SIGNIN5_DELTA,
      '本周累计签到满5天奖励',
    );
  }

  const newlyGrantedTotal = newlyGranted.reduce((sum, item) => sum + item.delta, 0);
  return { newlyGranted, newlyGrantedTotal };
}

export interface GrantWeeklyTradeInput {
  sellerAccountId: string;
  buyerAccountId: string;
  orderId: string;
  isFree: boolean;
  now?: number;
}

/**
 * 集市成交 / 免费赠送完成时的卖家周常奖励（+20/笔，每周上限 3 笔）：
 * - 仅发给卖家，自买自卖不发；
 * - 按 `(seller, buyer, isoWeek)` 去重（依赖 `idx_points_reward_unique_ref` 防两号互刷）；
 * - 免费赠送每日最多 1 笔（`daily:free_trade:<seller>:<day>` 主键唯一）；
 * - 缺失奖励表或在 `POINTS_CUTOFF_TS` 之前静默跳过。
 */
export async function grantWeeklyTradeReward(
  db: D1Database,
  input: GrantWeeklyTradeInput,
): Promise<GrantRewardResult> {
  const now = input.now ?? Date.now();
  if (now < POINTS_CUTOFF_TS) {
    return { granted: false, delta: 0 };
  }
  if (!input.sellerAccountId || !input.buyerAccountId || input.sellerAccountId === input.buyerAccountId) {
    return { granted: false, delta: 0 };
  }

  const shanghaiDay = shanghaiDayKey(now);
  const week = shanghaiIsoWeek(now);
  const refId = `${input.sellerAccountId}:${input.buyerAccountId}:${week.isoWeek}`;

  let existingRows: Array<{ grant_key: string; ref_id: string | null }>;
  try {
    const res = await db
      .prepare(
        `SELECT grant_key, ref_id
           FROM points_reward_grants
          WHERE account_id = ?
            AND reward_type = 'weekly_trade'
            AND created_at >= ?
            AND created_at < ?`,
      )
      .bind(input.sellerAccountId, week.weekStartTs, week.weekEndTs)
      .all<{ grant_key: string; ref_id: string | null }>();
    existingRows = res.results ?? [];
  } catch (error) {
    if (isMissingTableError(error)) return { granted: false, delta: 0 };
    throw error;
  }

  if (existingRows.length >= WEEKLY_TRADE_WEEKLY_CAP) {
    return { granted: false, delta: 0 };
  }
  if (existingRows.some((row) => row.ref_id === refId)) {
    return { granted: false, delta: 0 };
  }

  if (input.isFree) {
    const freeKey = `daily:free_trade:${input.sellerAccountId}:${shanghaiDay}`;
    return grantReward(db, {
      grantKey: freeKey,
      accountId: input.sellerAccountId,
      rewardType: 'weekly_trade',
      delta: WEEKLY_TRADE_DELTA,
      label: '集市成交/赠送奖励',
      refId,
      now,
    });
  }

  const usedKeys = new Set(existingRows.map((row) => row.grant_key));
  for (let slot = 1; slot <= WEEKLY_TRADE_WEEKLY_CAP; slot += 1) {
    const candidateKey = `weekly:trade:${input.sellerAccountId}:${week.isoWeek}:${slot}`;
    if (usedKeys.has(candidateKey)) continue;
    return grantReward(db, {
      grantKey: candidateKey,
      accountId: input.sellerAccountId,
      rewardType: 'weekly_trade',
      delta: WEEKLY_TRADE_DELTA,
      label: '集市成交/赠送奖励',
      refId,
      now,
    });
  }

  return { granted: false, delta: 0 };
}

export async function listRewardLedgerEntries(
  db: D1Database,
  accountId: string,
  limit = 100,
): Promise<RewardLedgerEntry[]> {
  const { results } = await db
    .prepare(
      `SELECT grant_key, delta, label, ref_id, created_at
         FROM points_reward_grants
        WHERE account_id = ?
        ORDER BY created_at DESC, grant_key DESC
        LIMIT ?`,
    )
    .bind(accountId, Math.max(1, Math.min(200, Math.trunc(limit))))
    .all<{
      grant_key: string;
      delta: number;
      label: string;
      ref_id: string | null;
      created_at: number;
    }>();

  return results.map((row) => ({
    id: `reward:${row.grant_key}`,
    delta: row.delta,
    kind: 'reward',
    refId: row.ref_id,
    createdAt: row.created_at,
    label: row.label,
  }));
}

/** 把积分奖励记录合并进集市积分流水；新表尚未创建时静默回退。 */
export async function mergeRewardPointsLedger<T extends { id: string; createdAt: number }>(
  db: D1Database,
  accountId: string,
  entries: T[],
  limit = 100,
): Promise<Array<T | RewardLedgerEntry>> {
  let rewardEntries: RewardLedgerEntry[];
  try {
    rewardEntries = await listRewardLedgerEntries(db, accountId, limit);
  } catch {
    return entries;
  }
  if (rewardEntries.length === 0) return entries;
  return [...entries, ...rewardEntries]
    .sort((a, b) => b.createdAt - a.createdAt || String(b.id).localeCompare(String(a.id)))
    .slice(0, Math.max(1, Math.min(200, Math.trunc(limit))));
}

/**
 * 评估并发放当前可领奖励后，返回前端展示所需的结构化进度摘要。
 */
export async function getPointsRewardsSummary(
  db: D1Database,
  accountId: string,
  now = Date.now(),
): Promise<PointsRewardsSummary> {
  const evaluated = await evaluateAndGrantRewards(db, accountId, now);
  const facts = await collectAccountFacts(db, accountId, now);
  const eligible = computeEligibility(facts, now);

  const accountGrants = await safeAll<{
    grant_key: string;
    reward_type: string;
    created_at: number;
  }>(
    db,
    'SELECT grant_key, reward_type, created_at FROM points_reward_grants WHERE account_id = ?',
    accountId,
  );
  const claimedKeys = new Set(accountGrants.map((row) => row.grant_key));

  // 检查当前绑定的 QQ 是否已在其他账号领取过绑定/迁移奖励（用于准确提示）
  let qqMigrationUsedByOther = false;
  let qqBindUsedByOther = false;
  if (facts.activeQqUserId) {
    const [qqMigOwner, qqBindOwner] = await Promise.all([
      safeFirst<{ account_id: string }>(
        db,
        "SELECT account_id FROM points_reward_grants WHERE reward_type = 'migration_qq' AND ref_id = ?",
        facts.activeQqUserId,
      ),
      safeFirst<{ account_id: string }>(
        db,
        "SELECT account_id FROM points_reward_grants WHERE reward_type = 'onboard_bind_bot' AND ref_id = ?",
        facts.activeQqUserId,
      ),
    ]);
    qqMigrationUsedByOther = Boolean(qqMigOwner && qqMigOwner.account_id !== accountId);
    qqBindUsedByOther = Boolean(qqBindOwner && qqBindOwner.account_id !== accountId);
  }

  const weeklyTradeCount = accountGrants.filter(
    (row) =>
      row.reward_type === 'weekly_trade' &&
      row.created_at >= facts.week.weekStartTs &&
      row.created_at < facts.week.weekEndTs,
  ).length;

  const statusOf = (
    grantKey: string,
    isEligible: boolean,
    blockedByUniqueRef = false,
  ): PointsRewardStatus => {
    if (claimedKeys.has(grantKey)) return 'claimed';
    if (isEligible && !blockedByUniqueRef) return 'available';
    return 'locked';
  };

  const migration: PointsRewardItem[] = [];
  const baseKey = `migration:v1:base:${accountId}`;
  const coreKey = `migration:v1:core:${accountId}`;
  const qqMigKey = `migration:v1:qq:${accountId}`;

  if (facts.isOldUser || claimedKeys.has(baseKey) || claimedKeys.has(coreKey)) {
    migration.push({
      id: 'migration_base',
      title: '老用户过渡礼包',
      delta: MIGRATION_BASE_DELTA,
      status: statusOf(baseKey, eligible.migrationBase),
      hint: '已有采集同步、历史流水或活跃 ≥2 天可领',
    });
    migration.push({
      id: 'migration_core',
      title: '老核心多号加成礼包',
      delta: MIGRATION_CORE_DELTA,
      status: statusOf(coreKey, eligible.migrationCore),
      hint: '多号绑定 ≥2 个、累计签到 ≥5 天或有集市记录可领',
    });
  } else if (
    (facts.isNewUser && now <= QQ_MIGRATION_WINDOW_END_TS) ||
    claimedKeys.has(qqMigKey)
  ) {
    migration.push({
      id: 'migration_qq',
      title: 'QQ群老友绑定迁移礼',
      delta: MIGRATION_QQ_DELTA,
      status: statusOf(qqMigKey, eligible.migrationQq, qqMigrationUsedByOther),
      hint: qqMigrationUsedByOther
        ? '该 QQ 已在其他账号领取过迁移礼'
        : '14 天内绑定小阿布可领（同 QQ 限领 1 次）',
    });
  }

  const onboardSyncKey = `onboard:sync:${accountId}`;
  const onboardBindKey = `onboard:bind_bot:${accountId}`;
  const onboardGoalKey = `onboard:goal:${accountId}`;
  const onboardMarketKey = `onboard:market:${accountId}`;

  const onboarding: PointsRewardItem[] = [
    {
      id: 'onboard_sync',
      title: '首次采集同步',
      delta: ONBOARD_SYNC_DELTA,
      status: statusOf(onboardSyncKey, eligible.onboardSync),
      hint: '完成 1 次游戏数据采集同步',
    },
    {
      id: 'onboard_bind_bot',
      title: '首次绑定小阿布',
      delta: ONBOARD_BIND_BOT_DELTA,
      status: statusOf(onboardBindKey, eligible.onboardBindBot, qqBindUsedByOther),
      hint: qqBindUsedByOther
        ? '该 QQ 已在其他账号领取过绑定奖励'
        : '在 QQ 群发送绑定码完成绑定',
    },
    {
      id: 'onboard_goal',
      title: '首次设定配窝/想收目标',
      delta: ONBOARD_GOAL_DELTA,
      status: statusOf(onboardGoalKey, eligible.onboardGoal),
      hint: '添加 1 条手动配窝或集市想收提醒',
    },
    {
      id: 'onboard_market',
      title: '首次集市上架/成交',
      delta: ONBOARD_MARKET_DELTA,
      status: statusOf(onboardMarketKey, eligible.onboardMarket),
      hint: '在集市上架 1 颗蛋或完成 1 笔订单',
    },
  ];

  const dailySyncKey = `daily:sync:${accountId}:${facts.shanghaiDay}`;
  const weeklySigninKey = `weekly:signin5:${accountId}:${facts.week.isoWeek}`;
  const dailySyncClaimed = claimedKeys.has(dailySyncKey);
  const weeklySigninClaimed = claimedKeys.has(weeklySigninKey);

  const periodic: PointsRewardItem[] = [
    {
      id: 'daily_sync',
      title: '每日采集同步',
      delta: DAILY_SYNC_DELTA,
      status: statusOf(dailySyncKey, eligible.dailySync),
      progress: { current: dailySyncClaimed ? 1 : 0, target: 1 },
      hint: '当日采集同步成功自动到账',
    },
    {
      id: 'weekly_signin5',
      title: '本周累计签到满 5 天',
      delta: WEEKLY_SIGNIN5_DELTA,
      status: statusOf(weeklySigninKey, eligible.weeklySignin5),
      progress: {
        current: weeklySigninClaimed
          ? WEEKLY_SIGNIN5_TARGET
          : Math.min(facts.weeklySigninCount, WEEKLY_SIGNIN5_TARGET),
        target: WEEKLY_SIGNIN5_TARGET,
      },
      hint: '本周累计签到 5 天自动发放',
    },
    {
      id: 'weekly_trade',
      title: '每周集市成交/赠送',
      delta: WEEKLY_TRADE_DELTA,
      status: weeklyTradeCount >= WEEKLY_TRADE_WEEKLY_CAP ? 'claimed' : 'locked',
      progress: {
        current: Math.min(weeklyTradeCount, WEEKLY_TRADE_WEEKLY_CAP),
        target: WEEKLY_TRADE_WEEKLY_CAP,
      },
      hint: '卖家每笔 +20，每周最多 3 笔（免费赠送每日限 1 笔）',
    },
  ];

  // 读取余额：若已有账户或刚发了分则确保账户存在，否则也按常规积分账户返回余额
  const points =
    evaluated.newlyGrantedTotal > 0
      ? await ensurePointsAccount(db, accountId, now)
      : await peekPoints(db, accountId).then(async (p) => {
          const exists = await safeFirst<{ found: number }>(
            db,
            'SELECT 1 AS found FROM points_accounts WHERE account_id = ?',
            accountId,
          );
          if (exists) return p;
          return ensurePointsAccount(db, accountId, now);
        });

  return {
    balance: points.available,
    newlyGranted: evaluated.newlyGranted,
    newlyGrantedTotal: evaluated.newlyGrantedTotal,
    migration,
    onboarding,
    periodic,
  };
}

export async function handlePointsRewards(
  request: Request,
  env: Env,
  origin: string | null,
  now = Date.now(),
): Promise<Response> {
  const accountId = await authenticate(request, env);
  if (!accountId) {
    const response = json({ ok: false, code: 'UNAUTHENTICATED', error: '未登录' }, 401, origin);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }

  const method = request.method.toUpperCase();
  const pathname = new URL(request.url).pathname;
  if (
    (pathname === '/api/points/rewards' && method === 'GET') ||
    (pathname === '/api/points/rewards/claim' && method === 'POST')
  ) {
    const summary = await getPointsRewardsSummary(env.DB, accountId, now);
    const response = json({ ok: true, ...summary }, 200, origin);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }

  const response = json({ ok: false, code: 'NOT_FOUND', error: '没有这个接口' }, 404, origin);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
