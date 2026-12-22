/**
 * 集市 2026-12-23 升级迁移的重复执行守卫（T-20261223-01）。
 *
 * `functions/migrations/2026-12-23-market-upgrade.sql` 需要重建 market_listings / market_orders
 * 才能改 CHECK（SQLite 不支持 ADD COLUMN IF NOT EXISTS / 改 CHECK）。为了让重复执行安全：
 * - 第一次：PRAGMA table_info('market_listings') 没有 kind → 执行整份 SQL；
 * - 之后再执行：检测到 kind 已存在 → 直接跳过（不再重建，不丢新字段/新数据）。
 *
 * 本地测试与运维脚本用它包一层即可；迁移文件本身仍是唯一 schema 事实来源。
 */
export const MARKET_UPGRADE_VERSION = '2026-12-23';

export async function isMarketUpgradeApplied(db: D1Database): Promise<boolean> {
  const { results } = await db
    .prepare("PRAGMA table_info('market_listings')")
    .all<{ name: string }>();
  return results.some((column) => column.name === 'kind');
}

/** 幂等执行升级：返回 true = 本次真的执行了；false = 之前已经升级过。 */
export async function applyMarketUpgrade(db: D1Database, sql: string): Promise<boolean> {
  if (await isMarketUpgradeApplied(db)) return false;
  await db.exec(sql);
  return true;
}
