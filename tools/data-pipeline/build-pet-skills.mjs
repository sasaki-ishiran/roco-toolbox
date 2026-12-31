// 将上游 Wiki 的学习表、技能/特性定义整理成图鉴「技能」页使用的精简数据。
// 数据来源（CC BY-SA 4.0）：
//   - 模块:Pets/EditableLearningRoutes  -> data/raw/LearningRoutes.lua
//   - 模块:Pets/EditableLearnsets        -> data/raw/Learnsets.lua
//   - 模块:Pets/data/Skills              -> data/raw/Skills.lua
//   - 模块:Skills/data/Edited            -> data/raw/SkillsEdited.lua
// 用法：node tools/data-pipeline/build-pet-skills.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLuaReturn } from './src/lua-tables.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const rawDir = path.join(root, 'data', 'raw');
const outPath = path.join(root, 'src', 'data', 'petSkills.gen.json');

const readLua = (file) => parseLuaReturn(fs.readFileSync(path.join(rawDir, file), 'utf8'));

const routes = readLua('LearningRoutes.lua');
const learnsets = readLua('Learnsets.lua');
const skillDefs = readLua('Skills.lua');
const editedDefs = readLua('SkillsEdited.lua');

const toNumber = (value) => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
};

const toText = (value) => (typeof value === 'string' ? value.trim() : '');

/** 合并 Skills（稳定基础表）与 SkillsEdited（较新的手改表）；Edited 优先。 */
function resolveSkill(id) {
  const edited = editedDefs[id] ?? {};
  const base = skillDefs[id] ?? {};
  const isTrait = Boolean(toText(edited['特性名称']) || toText(edited['特性效果']));
  const name = toText(edited['特性名称']) || toText(edited['页面标题']) || toText(base.name);
  const desc = toText(edited['特性效果']) || toText(edited['技能效果']) || toText(base.desc);
  const category = isTrait ? '特性' : toText(edited['分类']) || toText(base.category);
  const element = toText(edited['系别']) || toText(base.element);
  const energy = toNumber(edited['能耗']) ?? toNumber(base.energy);
  const editedPower = toNumber(edited['威力']);
  const basePower = toNumber(base.power) ?? toNumber(base.power_text);
  const power = editedPower ?? basePower;
  const icon = toText(edited['特性图标']) || toText(edited['技能图标']) || toText(base.icon);
  return { name, category, element, energy, power, desc, icon };
}

const usedSkillIds = new Set();
const outLearnsets = {};

for (const [routeId, raw] of Object.entries(learnsets)) {
  const traitId = toText(raw.feature_skill);
  const native = (Array.isArray(raw.native_skills) ? raw.native_skills : [])
    .map((item) => ({
      level: toNumber(item?.level) ?? 0,
      skill: toText(item?.skill),
      stage: toNumber(item?.stage) ?? 1,
    }))
    .filter((item) => item.skill)
    .sort((a, b) => a.level - b.level);
  const stones = (Array.isArray(raw.skill_stones) ? raw.skill_stones : [])
    .map((item) => (typeof item === 'string' ? item : toText(item?.skill)))
    .filter(Boolean);
  const blood = (Array.isArray(raw.blood_skills) ? raw.blood_skills : [])
    .map((item) => ({
      blood: toText(item?.blood),
      level: toNumber(item?.level) ?? 0,
      skill: toText(item?.skill),
    }))
    .filter((item) => item.skill);

  for (const item of native) usedSkillIds.add(item.skill);
  for (const id of stones) usedSkillIds.add(id);
  for (const item of blood) usedSkillIds.add(item.skill);
  if (traitId) usedSkillIds.add(traitId);

  outLearnsets[routeId] = {
    trait: traitId,
    native: native.map((item) => [item.level, item.skill]),
    stones,
    blood: blood.map((item) => [item.blood, item.level, item.skill]),
  };
}

const definitions = {};
const missing = [];
for (const id of [...usedSkillIds].sort()) {
  const definition = resolveSkill(id);
  if (!definition.name || !definition.desc) {
    missing.push(id);
    continue;
  }
  definitions[id] = definition;
}
if (missing.length > 0) {
  throw new Error(`以下技能/特性缺少名称或描述：${missing.join('、')}`);
}

const petRoutes = routes.pets ?? {};
const dangling = Object.entries(petRoutes).filter(([, routeId]) => !outLearnsets[routeId]);
if (dangling.length > 0) {
  throw new Error(`以下精灵指向不存在的学习表：${dangling.map(([pet]) => pet).join('、')}`);
}

const output = {
  source: '洛克王国：世界 Wiki (wiki.biligame.com/nrc)',
  fetchedAt: new Date().toISOString(),
  license: 'CC BY-SA 4.0（游戏素材不适用）',
  modules: {
    routes: '模块:Pets/EditableLearningRoutes',
    learnsets: '模块:Pets/EditableLearnsets',
    skills: '模块:Pets/data/Skills',
    editedSkills: '模块:Skills/data/Edited',
  },
  counts: {
    pets: Object.keys(petRoutes).length,
    learnsets: Object.keys(outLearnsets).length,
    definitions: Object.keys(definitions).length,
  },
  routes: petRoutes,
  learnsets: outLearnsets,
  definitions,
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
const tmp = `${outPath}.tmp`;
fs.writeFileSync(tmp, JSON.stringify(output), 'utf8');
fs.renameSync(tmp, outPath);

console.log(
  `精灵技能数据已生成：${output.counts.pets} 只精灵 / ${output.counts.learnsets} 份学习表 / ${output.counts.definitions} 条技能与特性定义`,
);
console.log(`wrote ${outPath} (${JSON.stringify(output).length} bytes)`);
