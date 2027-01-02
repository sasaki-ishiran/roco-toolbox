import type { DemandBody, DemandVoice } from './collectionGroups';
import type { EggParentInfo, EggParentsInfo } from './eggMatching';
import { heightPercentOf, weightPercentOf, type BodySize, type HeightSize } from './bodySize.js';
import type { PatrolEgg, PatrolParent } from './eggPatrol';
import { ACADEMY_NEST_CONFIG_ID, ORDINARY_NEST_CONFIG_ID } from './eggPatrol';
import { averageVoice, bodyMedalOfWeight, voiceLabelOf } from './eggLabels';
import { hasAcademyParent } from './eggWorkflow';

/** 标注推理用的图鉴索引（物种→体型阈值、性格 id→名字、物种→物种名/身高区间）。 */
export interface EggLabelIndex {
  bodySizeByGameId: ReadonlyMap<number, BodySize>;
  natureNameById: ReadonlyMap<number, string>;
  /** 2026-12-19：生蛋记录父母名称；可选，旧调用/测试未带时 name 留空。 */
  speciesNameByGameId?: ReadonlyMap<number, string>;
  /** 2026-12-19：亲本身高区间（米）；可选，旧调用/测试未带时不算身高百分位。 */
  heightSizeByGameId?: ReadonlyMap<number, HeightSize>;
}

function natureOf(parent: PatrolParent, index?: EggLabelIndex): string {
  if (parent.natureId === null || !index) return '';
  return index.natureNameById.get(parent.natureId) ?? '';
}

function bodyOf(parent: PatrolParent, index?: EggLabelIndex): DemandBody | 'unknown' {
  if (!index || parent.speciesGameId === null) return 'unknown';
  const size = index.bodySizeByGameId.get(parent.speciesGameId);
  const label = size ? bodyMedalOfWeight(size, parent.weightKg) : '';
  return label || 'unknown';
}

function parentInfo(parent: PatrolParent, index?: EggLabelIndex): EggParentInfo {
  const academy = parent.nestConfigId === ACADEMY_NEST_CONFIG_ID;
  const ordinary = parent.nestConfigId === ORDINARY_NEST_CONFIG_ID;
  const heightPercent = parent.speciesGameId !== null
    ? heightPercentOf(index?.heightSizeByGameId?.get(parent.speciesGameId), parent.heightCm) ?? undefined
    : undefined;
  const weightPercent = parent.speciesGameId !== null
    ? weightPercentOf(index?.bodySizeByGameId.get(parent.speciesGameId), parent.weightKg) ?? undefined
    : undefined;
  return {
    id: parent.petId,
    gameId: parent.speciesGameId ?? 0,
    name: parent.speciesGameId != null
      ? (index?.speciesNameByGameId?.get(parent.speciesGameId) ?? '')
      : '',
    nature: natureOf(parent, index),
    body: bodyOf(parent, index),
    voice: voiceLabelOf(parent.voiceDb),
    ...(parent.voiceDb != null ? { voiceDb: parent.voiceDb } : {}),
    ...(heightPercent !== undefined ? { heightPercent } : {}),
    ...(weightPercent !== undefined ? { weightPercent } : {}),
    ...(academy ? { nestName: '学院小窝', academy: true } : ordinary ? { nestName: '普通小窝' } : {}),
  };
}

/** 家园蛋 → 蛋仓父母信息（巡查 / 机器人入库共用）；生蛋记录也用它，口径只有这一份。 */
export function parentsInfo(egg: PatrolEgg, index?: EggLabelIndex): EggParentsInfo | undefined {
  const mother = egg.mother ? parentInfo(egg.mother, index) : undefined;
  const fathers = egg.fathers.map(father => parentInfo(father, index));
  if (!mother && fathers.length === 0) return undefined;
  return {
    ...(mother ? { mother } : {}),
    ...(fathers.length ? { fathers } : {}),
    confirmed: egg.biologicalParentageConfirmed,
  };
}

/** 单个亲本的补缺合并：已有非空值不覆盖，只补缺失/unknown。 */
function mergeParentInfo(existing: EggParentInfo, incoming: EggParentInfo): EggParentInfo {
  const body = existing.body && existing.body !== 'unknown' ? existing.body : incoming.body;
  const voice = existing.voice && existing.voice !== 'unknown' ? existing.voice : incoming.voice;
  const heightPercent = existing.heightPercent != null ? existing.heightPercent : incoming.heightPercent;
  const weightPercent = existing.weightPercent != null ? existing.weightPercent : incoming.weightPercent;
  const voiceDb = existing.voiceDb != null ? existing.voiceDb : incoming.voiceDb;
  const academy = existing.academy !== undefined ? existing.academy : incoming.academy;
  const nestName = existing.nestName || incoming.nestName;
  const individualBonuses = existing.individualBonuses?.length
    ? existing.individualBonuses
    : incoming.individualBonuses;
  return {
    ...existing,
    id: existing.id || incoming.id,
    gameId: existing.gameId || incoming.gameId,
    name: existing.name || incoming.name,
    nature: existing.nature || incoming.nature,
    body,
    voice,
    ...(voiceDb !== undefined ? { voiceDb } : {}),
    ...(academy !== undefined ? { academy } : {}),
    ...(nestName ? { nestName } : {}),
    ...(heightPercent !== undefined ? { heightPercent } : {}),
    ...(weightPercent !== undefined ? { weightPercent } : {}),
    ...(individualBonuses ? { individualBonuses } : {}),
  };
}

/**
 * 父母信息补缺合并（2026-12-19）：mother 按角色对齐，fathers 按 id 对齐；
 * 已有非空值不覆盖，只补缺。刷新旧生蛋记录/家园蛋行时与最新场景父母合并。
 */
export function mergeParentsInfo(
  existing: EggParentsInfo | undefined,
  incoming: EggParentsInfo | undefined,
): EggParentsInfo | undefined {
  if (!incoming) return existing;
  if (!existing) return incoming;
  const mother = existing.mother
    ? (incoming.mother && incoming.mother.id === existing.mother.id
      ? mergeParentInfo(existing.mother, incoming.mother)
      : existing.mother)
    : incoming.mother;
  const fathers = [...(existing.fathers ?? [])];
  for (const incomingFather of incoming.fathers ?? []) {
    const position = fathers.findIndex(father => father.id === incomingFather.id);
    if (position >= 0) fathers[position] = mergeParentInfo(fathers[position], incomingFather);
    else fathers.push(incomingFather);
  }
  const confirmed = existing.confirmed !== undefined ? existing.confirmed : incoming.confirmed;
  const stale = existing.stale !== undefined ? existing.stale : incoming.stale;
  return {
    ...existing,
    ...(mother ? { mother } : {}),
    ...(fathers.length ? { fathers } : {}),
    ...(confirmed !== undefined ? { confirmed } : {}),
    ...(stale !== undefined ? { stale } : {}),
  };
}

export interface InferredLabels {
  nature: string;
  body: DemandBody | 'unknown';
  voice: DemandVoice | 'unknown';
}

/**
 * 绿窝（学院小窝）：蛋自己或任一亲本住在学院小窝就是绿窝蛋。
 *
 * 2026-11-25 用户实证：rc「生蛋了吗」入库的蛋永远没有绿窝标记——这两条入库函数以前完全不写
 * `greenNest`。判定与展示/合并共用 `hasAcademyParent`（父母里有 `academy: true` 即可，
 * 不要求恰好一只、也不要求它有性格）。
 */
export function isGreenNestEgg(egg: PatrolEgg, parents?: EggParentsInfo): boolean {
  return egg.nestConfigId === ACADEMY_NEST_CONFIG_ID || hasAcademyParent(parents);
}

/** 由父母本推蛋的标注（与抓包导入 `homeEggAdapter` 同一套口径）。 */
export function inferEggLabels(egg: PatrolEgg, index: EggLabelIndex): InferredLabels {
  const mother = egg.mother;
  const fathers = egg.fathers;

  const motherNature = mother ? natureOf(mother, index) : '';
  const fatherNatures = fathers.map(father => natureOf(father, index));
  // 学院小窝（绿窝）那只的当前性格 100% 遗传；只有一只且它有性格时优先按它标。
  const academy = [mother, ...fathers].filter(
    (parent): parent is PatrolParent => !!parent &&
      parent.nestConfigId === ACADEMY_NEST_CONFIG_ID && !!natureOf(parent, index),
  );
  const nature = academy.length === 1
    ? natureOf(academy[0], index)
    : motherNature && fatherNatures.length > 0 &&
      fatherNatures.every(value => value === motherNature) ? motherNature : '';

  const motherBody = mother ? bodyOf(mother, index) : 'unknown';
  const fatherBodies = fathers.map(father => bodyOf(father, index));
  const body = motherBody !== 'unknown' && fatherBodies.length > 0 &&
    fatherBodies.every(value => value === motherBody) ? motherBody : 'unknown';

  let voice: DemandVoice | 'unknown' = 'unknown';
  const motherDb = mother?.voiceDb ?? null;
  const fatherDbs = fathers.map(father => father.voiceDb);
  if (typeof motherDb === 'number' && fatherDbs.length > 0 &&
    fatherDbs.every((db): db is number => typeof db === 'number')) {
    const labels = new Set(fatherDbs.map(db => voiceLabelOf(averageVoice(db, motherDb))));
    if (labels.size === 1) voice = [...labels][0] as DemandVoice | 'unknown';
  }

  return { nature, body, voice };
}
