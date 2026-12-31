-- >>> blessings (2026-12-28)
-- 精灵赐福公共池：登录用户手动发布的「可赐福精灵」；只保存展示与筛选所需字段。
-- 归属账号注销时级联删除；同一登录账号 + pet_key 唯一（重复发布 = 更新原条目）。
CREATE TABLE IF NOT EXISTS blessings (
  id              TEXT PRIMARY KEY,
  owner_id        TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  pet_key         TEXT NOT NULL,
  game_account    TEXT NOT NULL DEFAULT '',
  species_id      INTEGER NOT NULL CHECK(species_id > 0),
  species_name    TEXT NOT NULL,
  is_shiny        INTEGER NOT NULL DEFAULT 0 CHECK(is_shiny IN (0, 1)),
  nature          TEXT NOT NULL,
  nature_by_item  INTEGER NOT NULL DEFAULT 0 CHECK(nature_by_item IN (0, 1)),
  speciality      TEXT NOT NULL DEFAULT '',
  speciality_id   INTEGER,
  bonuses_json    TEXT NOT NULL DEFAULT '[]',
  note            TEXT NOT NULL DEFAULT '',
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  CHECK(length(pet_key) BETWEEN 1 AND 160),
  CHECK(length(game_account) <= 40),
  CHECK(length(species_name) BETWEEN 1 AND 40),
  CHECK(length(nature) BETWEEN 1 AND 8),
  CHECK(length(speciality) <= 12),
  CHECK(length(note) <= 80)
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_blessings_owner_pet
  ON blessings(owner_id, pet_key);
CREATE INDEX IF NOT EXISTS idx_blessings_created
  ON blessings(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_blessings_species
  ON blessings(species_id, is_shiny);
-- <<< blessings (2026-12-28)
