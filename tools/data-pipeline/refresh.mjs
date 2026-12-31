// 一键刷新：抓取上游 → 快照 → 解析 → 与本地对比 → 写报告与数据。
// 用法：
//   node refresh.mjs             抓取上游并刷新
//   node refresh.mjs --from-raw  不联网，直接用 data/raw 里的快照重算

import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseLuaReturn } from './src/lua-tables.mjs';
import { diffCatalogs, isBreedable, renderChangeReport } from './src/pet-diff.mjs';
import { fetchAllModules } from './src/fetch-modules.mjs';
import { pickTargetNatures, rankNaturesByEggGroup } from './src/pvp-natures.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const rawDir = join(root, 'data', 'raw');
const changesDir = join(root, 'data', 'changes');
const petsPath = join(root, 'data', 'pets.json');
const indexPath = join(root, 'data', 'index.json');

const SOURCE_URL = 'https://wiki.biligame.com/nrc/';
/** 每个蛋组取前几个性格作为目标性格（用户决定：3 个）。 */
const TARGET_NATURES_PER_GROUP = 3;

/**
 * 上游模块（2026-12-18 适配新版 wiki）：
 * - 数据模块迁到 `模块:Pets/Editable*`（中文命名空间，`Module:` 是别名）；
 * - 旧的 `Module:Pets/data/Catalog` / `Config` / `Index` 停在 12-05、不含新赛季精灵；
 * - `Module:Pets/SeasonConfig` / `Module:精灵图鉴/S5/...` 已删除，赛季新增精灵直接并进
 *   `模块:Pets/EditableCatalog`，不再需要赛季分片合并（`模块:Pets/SeasonData` 现在是
 *   Codex 的技能/特性定义代码，不是精灵数据）；
 * - `Module:Pets/data/TrainingReference` 已删除：性格表沿用本地 `data/natures.json` 与
 *   `data/pvp-natures.json`，不阻塞图鉴刷新。
 * 本地快照文件名沿用 Catalog.lua / Config.lua / Index.lua，避免改动 `--from-raw` 入口。
 */
const MODULES = [
  { title: '模块:Pets/EditableCatalog', file: 'Catalog.lua', snapshot: true },
  { title: '模块:Pets/EditableSettings', file: 'Config.lua', snapshot: true },
  { title: '模块:Pets/EditableIndex', file: 'Index.lua', snapshot: true },
  // 图鉴「技能」页：学习路线、学习表与技能/特性定义（由 build-pet-skills.mjs 汇总）。
  { title: '模块:Pets/EditableLearningRoutes', file: 'LearningRoutes.lua', snapshot: true },
  { title: '模块:Pets/EditableLearnsets', file: 'Learnsets.lua', snapshot: true },
  { title: '模块:Pets/data/Skills', file: 'Skills.lua', snapshot: true },
  { title: '模块:Skills/data/Edited', file: 'SkillsEdited.lua', snapshot: true },
];
const CATALOG_SOURCE_MODULE = '模块:Pets/EditableCatalog';

/** 原子写：先写临时文件再改名，中途失败不会留下半个文件。 */
function writeAtomic(path, content) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, content, 'utf8');
  renameSync(tmp, path);
}

async function fetchAll() {
  // 先把所有模块全部抓齐，再一起落盘；中途失败不会留下半套快照。
  const fetched = await fetchAllModules({ modules: MODULES });
  mkdirSync(rawDir, { recursive: true });
  for (const item of fetched) {
    const module = MODULES.find((m) => m.file === item.file);
    if (module?.snapshot) {
      writeAtomic(join(rawDir, item.file), item.text);
      console.log(`已抓取 ${item.title}（${(item.text.length / 1024).toFixed(0)} KB）`);
    } else {
      console.log(`已抓取 ${item.title}（${(item.text.length / 1024).toFixed(0)} KB，只取性格表）`);
    }
  }
  return fetched;
}

function buildPetRecord(catalog) {
  const pets = {};
  for (const [key, pet] of Object.entries(catalog)) {
    pets[key] = { ...pet, key, egg_group: Array.isArray(pet.egg_group) ? pet.egg_group : [] };
  }
  return pets;
}

function readLocalCatalog() {
  if (!existsSync(petsPath)) return {};
  const existing = JSON.parse(readFileSync(petsPath, 'utf8'));
  return Object.fromEntries((existing.pets ?? []).map((pet) => [pet.key, pet]));
}

function readJson(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

async function main() {
  const fromRaw = process.argv.includes('--from-raw');
  const fetched = fromRaw ? [] : await fetchAll();

  for (const module of MODULES.filter((item) => item.snapshot)) {
    if (!existsSync(join(rawDir, module.file))) {
      throw new Error(`缺少快照文件 ${module.file}，请先联网刷新一次`);
    }
  }

  const catalog = parseLuaReturn(readFileSync(join(rawDir, 'Catalog.lua'), 'utf8'));
  const settings = parseLuaReturn(readFileSync(join(rawDir, 'Config.lua'), 'utf8'));
  // 新版 `模块:Pets/EditableSettings` 把版本号放在 `Config` 子表；旧快照是平铺的，兜底兼容。
  const config = settings.Config ?? settings;
  const index = parseLuaReturn(readFileSync(join(rawDir, 'Index.lua'), 'utf8'));
  const pets = buildPetRecord(catalog);

  const previous = readLocalCatalog();
  const diff = diffCatalogs(previous, pets);

  const breedableCount = Object.values(pets).filter(isBreedable).length;
  const meta = {
    fetchedAt: new Date().toISOString(),
    sourceUrl: SOURCE_URL,
    version: config.current_version ?? '未知',
    petCount: Object.keys(pets).length,
  };

  mkdirSync(changesDir, { recursive: true });
  const reportName = `${meta.fetchedAt.slice(0, 10)}-${meta.version}.md`;
  writeAtomic(join(changesDir, reportName), renderChangeReport(diff, meta));

  writeAtomic(
    petsPath,
    JSON.stringify(
      {
        source: '洛克王国：世界 Wiki (wiki.biligame.com/nrc)',
        sourceModule: CATALOG_SOURCE_MODULE,
        license: 'CC BY-SA 4.0（游戏素材不适用）',
        dataVersion: meta.version,
        fetchedAt: meta.fetchedAt,
        petCountDeclared: config.pet_count ?? null,
        petCountParsed: meta.petCount,
        breedableCount,
        eggGroups: {
          1: '未发现', 2: '巨灵组', 3: '两栖组', 4: '昆虫组', 5: '天空组',
          6: '动物组', 7: '妖精组', 8: '植物组', 9: '拟人组', 10: '软体组',
          11: '大地组', 12: '魔力组', 13: '海洋组', 14: '飞龙组', 15: '机械组',
        },
        pets: Object.values(pets),
      },
      null,
      1,
    ),
  );
  writeAtomic(indexPath, JSON.stringify({ source: SOURCE_URL, items: index }, null, 1));
  // 图鉴技能/特性数据：只依赖上面已落盘的 Lua 快照，不联网。
  await import('./build-pet-skills.mjs');

  // 性格表与 PVP 推荐：上游 `Module:Pets/data/TrainingReference` 已删除（2026-12-18 实测），
  // 沿用本地 `data/natures.json` 与 `data/pvp-natures.json`，排名与目标性格照常重算。
  const pvpPath = join(root, 'data', 'pvp-natures.json');
  const natures = readJson(join(root, 'data', 'natures.json'))?.natures ?? [];
  const recommendations = readJson(pvpPath)?.recommendations ?? {};

  if (natures.length > 0 && Object.keys(recommendations).length > 0) {
    const natureNames = Object.fromEntries(natures.map((nature) => [nature.id, nature.name]));
    const byEggGroup = rankNaturesByEggGroup(Object.values(pets), recommendations, natureNames);
    const targetNatures = pickTargetNatures(byEggGroup, TARGET_NATURES_PER_GROUP);
    writeAtomic(
      pvpPath,
      JSON.stringify(
        {
          source: SOURCE_URL,
          module: 'Module:Pets/data/TrainingReference',
          note:
            '计数单位是进化链 evolution_id：同一形态的不同进化阶段只算一票（取阶级最高那条，并列取热度更高）；不同形态各算一票；双蛋组各记一次；不可孵蛋的精灵不参与',
          targetNaturesPerGroup: TARGET_NATURES_PER_GROUP,
          recommendationCount: Object.keys(recommendations).length,
          recommendations: Object.fromEntries(
            Object.entries(recommendations).map(([gameId, item]) => [
              gameId,
              {
                ...item,
                name: natureNames[item.natureId] ?? '',
                candidates: (item.candidates ?? []).map((candidate) => ({
                  ...candidate,
                  name: natureNames[candidate.natureId] ?? '',
                })),
              },
            ]),
          ),
          byEggGroup,
          targetNatures,
          targetNatureNames: Object.fromEntries(
            Object.entries(targetNatures).map(([groupId, ids]) => [groupId, ids.map((id) => natureNames[id] ?? String(id))]),
          ),
        },
        null,
        1,
      ),
    );
    console.log(
      `PVP 推荐性格已更新：${Object.keys(recommendations).length} 只精灵，每个蛋组取前 ${TARGET_NATURES_PER_GROUP} 个性格（data/pvp-natures.json）`,
    );
  }

  console.log('');
  console.log(`数据版本 ${meta.version}｜精灵 ${meta.petCount} 只（可孵蛋 ${breedableCount}）`);
  console.log(`新增 ${diff.added.length}、数值变化 ${diff.changed.length}、移除 ${diff.removed.length}`);
  console.log(`变更报告：data/changes/${reportName}`);
  for (const pet of diff.added.slice(0, 10)) console.log(`  + ${pet.number} ${pet.name}${pet.breedable ? '' : '（不可孵蛋）'}`);
  for (const change of diff.changed.slice(0, 10)) console.log(`  ~ ${change.name} ${change.field}: ${JSON.stringify(change.from)} → ${JSON.stringify(change.to)}`);
}

main().catch((error) => {
  console.error(`刷新失败，本地数据未改动：${error.message}`);
  process.exitCode = 1;
});
