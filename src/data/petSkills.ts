import raw from './petSkills.gen.json';

/** 图鉴「技能」页使用的一条技能 / 特性定义（来源：Wiki 技能与特性模块）。 */
export interface PokedexSkillDefinition {
  id: string;
  name: string;
  category: string;
  element: string;
  energy: number | null;
  power: number | null;
  desc: string;
  icon: string;
}

export type PokedexSkillGroupKey = 'all' | 'native' | 'stone' | 'blood';

export interface PokedexSkill extends PokedexSkillDefinition {
  group: Exclude<PokedexSkillGroupKey, 'all'>;
  /** 自学等级（自学技能）或血脉等级（血脉技能）；技能石没有等级。 */
  level: number | null;
  /** 血脉属性（仅血脉技能有）。 */
  blood: string | null;
}

export interface PokedexSkillGroup {
  key: PokedexSkillGroupKey;
  label: string;
  items: PokedexSkill[];
}

export interface PokedexSkillSet {
  trait: PokedexSkillDefinition | null;
  groups: PokedexSkillGroup[];
  total: number;
}

interface RawData {
  source: string;
  fetchedAt: string;
  license: string;
  counts: { pets: number; learnsets: number; definitions: number };
  routes: Record<string, string>;
  learnsets: Record<
    string,
    {
      trait: string;
      native: Array<[number, string]>;
      stones: string[];
      blood: Array<[string, number, string]>;
    }
  >;
  definitions: Record<
    string,
    {
      name: string;
      category: string;
      element: string;
      energy: number | null;
      power: number | null;
      desc: string;
      icon: string;
    }
  >;
}

const data = raw as unknown as RawData;

const GROUP_LABELS: Record<PokedexSkillGroupKey, string> = {
  all: '全部',
  native: '自学',
  stone: '技能石',
  blood: '血脉',
};

function definitionOf(id: string): PokedexSkillDefinition | null {
  const definition = data.definitions[id];
  if (!definition) return null;
  return { id, ...definition };
}

/** 把一只精灵（按图鉴 key，如 `pet_000001`）的学习表展开成技能页可直接渲染的分组。 */
export function getPokedexSkillSet(speciesKey: string): PokedexSkillSet | null {
  const routeId = data.routes[speciesKey];
  if (!routeId) return null;
  const learnset = data.learnsets[routeId];
  if (!learnset) return null;

  const native: PokedexSkill[] = [];
  for (const [level, id] of learnset.native) {
    const definition = definitionOf(id);
    if (definition) native.push({ ...definition, group: 'native', level, blood: null });
  }
  const stone: PokedexSkill[] = [];
  for (const id of learnset.stones) {
    const definition = definitionOf(id);
    if (definition) stone.push({ ...definition, group: 'stone', level: null, blood: null });
  }
  const blood: PokedexSkill[] = [];
  for (const [bloodType, level, id] of learnset.blood) {
    const definition = definitionOf(id);
    if (definition) blood.push({ ...definition, group: 'blood', level, blood: bloodType });
  }

  const all = [...native, ...stone, ...blood];
  const trait = learnset.trait ? definitionOf(learnset.trait) : null;
  const groups: PokedexSkillGroup[] = [
    { key: 'all', label: GROUP_LABELS.all, items: all },
    { key: 'native', label: GROUP_LABELS.native, items: native },
    { key: 'stone', label: GROUP_LABELS.stone, items: stone },
    { key: 'blood', label: GROUP_LABELS.blood, items: blood },
  ];

  return { trait, groups, total: all.length };
}

export const PET_SKILLS_SOURCE = data.source;
export const PET_SKILLS_FETCHED_AT = data.fetchedAt;
