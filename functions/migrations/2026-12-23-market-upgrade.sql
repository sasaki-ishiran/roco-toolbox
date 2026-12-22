-- >>> market-upgrade (2026-12-23)
-- 换蛋集市升级夜间批 T-20261223-01：挂单说明/免费赠送、订单交付信息、评价、卖家统计、
-- 争议、成交参考、卖家可交付状态、订单备注。
--
-- 一次升级要点：
-- 1) market_listings 增加 kind/note，price 约束扩到 0..999，并绑定 kind：
--    points ⇒ price 1..999；free ⇒ price = 0。kind 建好以后代码不允许互转。
-- 2) market_orders 增加 kind/buyer_role/buyer_contact/buyer_note/listing_note，
--    price 约束从 CHECK(price > 0) 改成 0..999；旧数据全部按 points 回填。
-- 3) 新表：market_ratings / market_seller_stats / market_disputes / market_price_stats /
--    market_seller_status / market_order_notes / market_order_effects。
-- 4) 回填历史 completed 付费单到 market_seller_stats / market_price_stats。
--
-- 关于「可重复执行」：SQLite 没有 ADD COLUMN IF NOT EXISTS，且两张表必须重建才能改 CHECK。
-- 本文件按「旧库首次升级」编写；重复执行请先用 functions/_lib/market/migrate.ts 的
-- applyMarketUpgrade()（检测到 market_listings.kind 已存在就跳过），本地测试覆盖了
-- 「旧库升级 → 再执行一次 → 旧数据/新字段都不丢」。除这两张重建表外其余语句全部
-- IF NOT EXISTS / INSERT OR IGNORE。
--
-- 回滚（上线前先备份；仅本地/演练）：
--   DROP TABLE IF EXISTS market_order_effects;
--   DROP TABLE IF EXISTS market_order_notes;
--   DROP TABLE IF EXISTS market_seller_status;
--   DROP TABLE IF EXISTS market_price_stats;
--   DROP TABLE IF EXISTS market_disputes;
--   DROP TABLE IF EXISTS market_seller_stats;
--   DROP TABLE IF EXISTS market_ratings;
--   两张 market_listings / market_orders 的回滚需按原 2026-12-07-market.sql 结构重建并丢掉新列。

PRAGMA defer_foreign_keys = ON;

-- ---------- market_orders 重建（旧数据按 points 保留） ----------
DROP TABLE IF EXISTS market_orders_new;
CREATE TABLE market_orders_new (
  id                TEXT PRIMARY KEY,
  listing_id        TEXT NOT NULL REFERENCES market_listings(id) ON DELETE CASCADE,
  buyer_account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  seller_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  price             INTEGER NOT NULL CHECK(price BETWEEN 0 AND 999),
  kind              TEXT NOT NULL DEFAULT 'points' CHECK(kind IN ('points', 'free')),
  buyer_role        TEXT NOT NULL DEFAULT '' CHECK(length(buyer_role) <= 30),
  buyer_contact     TEXT NOT NULL DEFAULT '' CHECK(length(buyer_contact) <= 60),
  buyer_note        TEXT NOT NULL DEFAULT '' CHECK(length(buyer_note) <= 100),
  listing_note      TEXT NOT NULL DEFAULT '' CHECK(length(listing_note) <= 80),
  status            TEXT NOT NULL DEFAULT 'settling'
                    CHECK(status IN ('settling', 'shipped', 'completed', 'cancelled')),
  created_at        INTEGER NOT NULL,
  shipped_at        INTEGER,
  remind_count      INTEGER NOT NULL DEFAULT 0,
  completed_at      INTEGER,
  cancelled_at      INTEGER,
  CHECK((kind = 'points' AND price BETWEEN 1 AND 999) OR (kind = 'free' AND price = 0))
);
INSERT INTO market_orders_new
  (id, listing_id, buyer_account_id, seller_account_id, price, kind, buyer_role, buyer_contact,
   buyer_note, listing_note, status, created_at, shipped_at, remind_count, completed_at, cancelled_at)
SELECT id, listing_id, buyer_account_id, seller_account_id, price, 'points', '', '', '', '',
       status, created_at, shipped_at, remind_count, completed_at, cancelled_at
  FROM market_orders;
-- SQLite 的 DROP TABLE 会触发外键级联（node:sqlite 默认开启外键）。重建挂单表前先把订单原样
-- 放进不带外键的临时表，等挂单表重建好再把订单装回去，避免旧订单被 ON DELETE CASCADE 带走。
DROP TABLE IF EXISTS market_orders_hold;
CREATE TABLE market_orders_hold AS SELECT * FROM market_orders_new;
DROP TABLE market_orders;
DROP TABLE market_orders_new;

-- ---------- market_listings 重建（kind 默认 points / note 默认空） ----------
DROP TABLE IF EXISTS market_listings_new;
CREATE TABLE market_listings_new (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  egg_key       TEXT NOT NULL,
  egg_snapshot  TEXT NOT NULL,
  price         INTEGER NOT NULL CHECK(price BETWEEN 0 AND 999),
  kind          TEXT NOT NULL DEFAULT 'points' CHECK(kind IN ('points', 'free')),
  note          TEXT NOT NULL DEFAULT '' CHECK(length(note) <= 80),
  status        TEXT NOT NULL DEFAULT 'active'
                CHECK(status IN ('active', 'ordered', 'sold', 'cancelled')),
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  CHECK((kind = 'points' AND price BETWEEN 1 AND 999) OR (kind = 'free' AND price = 0))
);
INSERT INTO market_listings_new
  (id, account_id, egg_key, egg_snapshot, price, kind, note, status, created_at, updated_at)
SELECT id, account_id, egg_key, egg_snapshot, price, 'points', '', status, created_at, updated_at
  FROM market_listings;
DROP TABLE market_listings;
ALTER TABLE market_listings_new RENAME TO market_listings;
CREATE INDEX IF NOT EXISTS idx_market_listings_status_account
  ON market_listings(status, account_id);
CREATE INDEX IF NOT EXISTS idx_market_listings_account_created
  ON market_listings(account_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_market_listings_open_egg
  ON market_listings(egg_key) WHERE status IN ('active', 'ordered');
CREATE INDEX IF NOT EXISTS idx_market_listings_account_kind_status
  ON market_listings(account_id, kind, status);

-- ---------- 挂单表重建完成，装回 market_orders（新结构，外键指向新挂单表） ----------
CREATE TABLE market_orders (
  id                TEXT PRIMARY KEY,
  listing_id        TEXT NOT NULL REFERENCES market_listings(id) ON DELETE CASCADE,
  buyer_account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  seller_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  price             INTEGER NOT NULL CHECK(price BETWEEN 0 AND 999),
  kind              TEXT NOT NULL DEFAULT 'points' CHECK(kind IN ('points', 'free')),
  buyer_role        TEXT NOT NULL DEFAULT '' CHECK(length(buyer_role) <= 30),
  buyer_contact     TEXT NOT NULL DEFAULT '' CHECK(length(buyer_contact) <= 60),
  buyer_note        TEXT NOT NULL DEFAULT '' CHECK(length(buyer_note) <= 100),
  listing_note      TEXT NOT NULL DEFAULT '' CHECK(length(listing_note) <= 80),
  status            TEXT NOT NULL DEFAULT 'settling'
                    CHECK(status IN ('settling', 'shipped', 'completed', 'cancelled')),
  created_at        INTEGER NOT NULL,
  shipped_at        INTEGER,
  remind_count      INTEGER NOT NULL DEFAULT 0,
  completed_at      INTEGER,
  cancelled_at      INTEGER,
  CHECK((kind = 'points' AND price BETWEEN 1 AND 999) OR (kind = 'free' AND price = 0))
);
INSERT INTO market_orders
  (id, listing_id, buyer_account_id, seller_account_id, price, kind, buyer_role, buyer_contact,
   buyer_note, listing_note, status, created_at, shipped_at, remind_count, completed_at, cancelled_at)
SELECT id, listing_id, buyer_account_id, seller_account_id, price, kind, buyer_role, buyer_contact,
       buyer_note, listing_note, status, created_at, shipped_at, remind_count, completed_at, cancelled_at
  FROM market_orders_hold;
DROP TABLE market_orders_hold;
CREATE INDEX IF NOT EXISTS idx_market_orders_buyer_status
  ON market_orders(buyer_account_id, status);
CREATE INDEX IF NOT EXISTS idx_market_orders_seller_status
  ON market_orders(seller_account_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_market_orders_open_listing
  ON market_orders(listing_id) WHERE status IN ('settling', 'shipped');
CREATE INDEX IF NOT EXISTS idx_market_orders_buyer_kind_status
  ON market_orders(buyer_account_id, kind, status);

-- ---------- 评价 ----------
CREATE TABLE IF NOT EXISTS market_ratings (
  order_id          TEXT PRIMARY KEY REFERENCES market_orders(id) ON DELETE CASCADE,
  buyer_account_id  TEXT NOT NULL,
  seller_account_id TEXT NOT NULL,
  rating            TEXT NOT NULL CHECK(rating IN ('good', 'neutral', 'bad')),
  note              TEXT NOT NULL DEFAULT '' CHECK(length(note) <= 60),
  created_at        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_market_ratings_seller
  ON market_ratings(seller_account_id, created_at DESC);

-- ---------- 卖家聚合统计（付费成交 / 评价 / 取消 / 免费送出分开记） ----------
CREATE TABLE IF NOT EXISTS market_seller_stats (
  account_id        TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  completed_count   INTEGER NOT NULL DEFAULT 0,
  rated_count       INTEGER NOT NULL DEFAULT 0,
  good_count        INTEGER NOT NULL DEFAULT 0,
  neutral_count     INTEGER NOT NULL DEFAULT 0,
  bad_count         INTEGER NOT NULL DEFAULT 0,
  cancelled_count   INTEGER NOT NULL DEFAULT 0,
  free_given_count  INTEGER NOT NULL DEFAULT 0,
  updated_at        INTEGER NOT NULL
);

-- ---------- 争议（每单最多一条；不改订单四状态 CHECK） ----------
CREATE TABLE IF NOT EXISTS market_disputes (
  order_id         TEXT PRIMARY KEY REFERENCES market_orders(id) ON DELETE CASCADE,
  opened_by        TEXT NOT NULL,
  reason           TEXT NOT NULL CHECK(reason IN ('not_received', 'wrong_egg', 'other')),
  statement        TEXT NOT NULL DEFAULT '' CHECK(length(statement) <= 200),
  status           TEXT NOT NULL DEFAULT 'open'
                   CHECK(status IN ('open', 'resolved_refund', 'resolved_release')),
  created_at       INTEGER NOT NULL,
  resolved_at      INTEGER,
  resolver         TEXT,
  resolution_note  TEXT
);
CREATE INDEX IF NOT EXISTS idx_market_disputes_status
  ON market_disputes(status, created_at);

-- ---------- 近期成交参考（一笔已完成付费单一行，读时按物种 + 近 30 天聚合） ----------
CREATE TABLE IF NOT EXISTS market_price_stats (
  order_id      TEXT PRIMARY KEY REFERENCES market_orders(id) ON DELETE CASCADE,
  egg_game_id   INTEGER NOT NULL,
  price         INTEGER NOT NULL CHECK(price > 0),
  completed_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_market_price_stats_egg_time
  ON market_price_stats(egg_game_id, completed_at);
CREATE INDEX IF NOT EXISTS idx_market_price_stats_completed
  ON market_price_stats(completed_at);

-- ---------- 卖家自报可交付状态 ----------
CREATE TABLE IF NOT EXISTS market_seller_status (
  account_id     TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  available      INTEGER NOT NULL DEFAULT 0 CHECK(available IN (0, 1)),
  expires_at     INTEGER,
  schedule_text  TEXT NOT NULL DEFAULT '' CHECK(length(schedule_text) <= 40),
  updated_at     INTEGER NOT NULL
);

-- ---------- 订单备注（卖家快捷交付语，仅本单双方可见） ----------
CREATE TABLE IF NOT EXISTS market_order_notes (
  id                 TEXT PRIMARY KEY,
  order_id           TEXT NOT NULL REFERENCES market_orders(id) ON DELETE CASCADE,
  author_account_id  TEXT NOT NULL,
  body               TEXT NOT NULL CHECK(length(body) <= 80),
  created_at         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_market_order_notes_order
  ON market_order_notes(order_id, created_at);

-- ---------- 一次性状态迁移的幂等锚（每个订单每种效果只允许一次） ----------
CREATE TABLE IF NOT EXISTS market_order_effects (
  id          TEXT PRIMARY KEY,
  order_id    TEXT NOT NULL REFERENCES market_orders(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  UNIQUE(order_id, kind)
);

-- ---------- 回填历史统计 ----------
INSERT OR IGNORE INTO market_seller_stats
  (account_id, completed_count, rated_count, good_count, neutral_count, bad_count,
   cancelled_count, free_given_count, updated_at)
SELECT seller_account_id,
       SUM(CASE WHEN status = 'completed' AND price > 0 THEN 1 ELSE 0 END),
       0, 0, 0, 0,
       SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END),
       SUM(CASE WHEN status = 'completed' AND price = 0 THEN 1 ELSE 0 END),
       CAST(strftime('%s', 'now') AS INTEGER) * 1000
  FROM market_orders
 GROUP BY seller_account_id;

INSERT OR IGNORE INTO market_price_stats (order_id, egg_game_id, price, completed_at)
SELECT o.id,
       CAST(json_extract(l.egg_snapshot, '$.eggGameId') AS INTEGER),
       o.price,
       COALESCE(o.completed_at, o.created_at)
  FROM market_orders o
  JOIN market_listings l ON l.id = o.listing_id
 WHERE o.status = 'completed'
   AND o.price > 0
   AND CAST(json_extract(l.egg_snapshot, '$.eggGameId') AS INTEGER) > 0;
-- <<< market-upgrade (2026-12-23)
