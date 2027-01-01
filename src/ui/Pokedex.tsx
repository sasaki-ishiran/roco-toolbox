import { type CSSProperties, useLayoutEffect, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { track } from '../api/analytics';
import { eggGroupNames, species } from '../data/catalog';
import skillIcons from '../data/skill-icons.json';
import eggIconUrls from '../data/eggIconUrls.json';
import type {
  PokedexSkill,
  PokedexSkillGroupKey,
  PokedexSkillSet,
} from '../data/petSkills';
import type { OwnedPet } from '../domain/types';
import {
  DEFAULT_POKEDEX_FILTERS,
  POKEDEX_ATTRIBUTION,
  POKEDEX_DUAL_HIDDEN_EGG_GROUPS,
  POKEDEX_EGG_GROUPS,
  POKEDEX_EGG_GROUP_PARTNERS,
  POKEDEX_ENTRIES,
  POKEDEX_NATURES,
  POKEDEX_SORT_OPTIONS,
  POKEDEX_STAGES,
  POKEDEX_STAT_LABELS,
  POKEDEX_TYPE_PARTNERS,
  POKEDEX_TYPES,
  canPairWithSelection,
  filterPokedex,
  formatGenderRatio,
  ownedCountsByEntry,
  ownedPetsForEvolutionChain,
  sanitizeDualSelection,
  sortPokedex,
  type PokedexEntry,
  type PokedexFilters,
  type PokedexOwnedFilter,
  type PokedexSortDirection,
  type PokedexSortKey,
} from '../domain/pokedex';
import { EggGroupTile } from './primitives/EggGroupTile';
import { FilterAccordion } from './FilterAccordion';
import { PokedexTypeIcon } from './PokedexTypeIcon';
import { PokedexAvatar } from './pokedex/PokedexAvatar';
import { useOwnedPets } from './useOwnedPets';
import { useAccountFilter } from './accountFilterStore';
import { useLandscape } from './useWideLandscape';
import { useCollapsibleRailContext, useCollapsibleRailPanel } from './primitives/collapsibleRail';
import { PortraitPetCard } from './PetList';
import { getMyPetsCardLabel } from './myPetsFilterStore';
import { useBackStackEntry } from './historyBackStack';

export interface PokedexProps {
  onDetailChange?: (open: boolean) => void;
}

/** 首屏卡片数；滚到底部哨兵进入预加载区后每次再露出 48 张。 */
const PAGE_SIZE = 48;
/** 列表下滑超过这个距离才显示「回到顶部」悬浮按钮。 */
const SCROLL_TOP_BUTTON_THRESHOLD = 360;

const OWNED_OPTIONS: ReadonlyArray<{ value: PokedexOwnedFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'owned', label: '已拥有' },
  { value: 'unowned', label: '未拥有' },
];

function eggGroupLabel(id: number): string {
  const label = eggGroupNames[id] ?? `蛋组${id}`;
  return label === '未发现' ? '未发现蛋组' : label;
}

/** 阶级展示：4 阶对应游戏内「首领」，其余保持 N 阶。 */
function stageLabel(stage: number | null): string {
  if (stage === null) return '';
  return stage === 4 ? '首领' : `${stage}阶`;
}

/**
 * 图鉴列表筛选区的系别短名：去掉末尾「系」（草系 → 草、普通系 → 普通）。
 * 详情页与卡片仍用领域完整名；仅瓦片/浮窗选项展示用短名。未知系同样只去尾字，不猜图标。
 */
export function pokedexTypeLabel(type: string): string {
  const short = type.endsWith('系') ? type.slice(0, -1) : type;
  return short.length > 0 ? short : type;
}

const TYPE_OPTIONS = POKEDEX_TYPES.map((type) => ({ value: type, label: pokedexTypeLabel(type) }));
const EGG_GROUP_OPTIONS = POKEDEX_EGG_GROUPS.map((group) => ({ value: String(group.id), label: group.name }));
const NATURE_OPTIONS = POKEDEX_NATURES.map((nature) => ({ value: nature, label: nature }));
/** 背包卡按物种 gameId 取外观 / 蛋组 / 身高体重基数；与 PetList 同一份 catalog。 */
const SPECIES_BY_GAME_ID = new Map(species.map((item) => [item.gameId, item]));

/** 折叠其他形态：只保留当前筛选结果里同编号的第一项（原始顺序第一项即默认展示形态）。 */
function keepFirstFormPerNumber(entries: PokedexEntry[]): PokedexEntry[] {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (seen.has(entry.number)) return false;
    seen.add(entry.number);
    return true;
  });
}

function joinOrMissing(names: string[]): string {
  return names.length > 0 ? names.join('、') : '暂无收录';
}

/** 蛋重展示统一用千克，保留到克（3 位小数）：1267 克 → `1.267`，1840 克 → `1.840`。 */
function formatEggKg(grams: number): string {
  return (grams / 1000).toFixed(3);
}

const WIKI_EGG_FILE_BASE = 'https://wiki.biligame.com/nrc/Special:Redirect/file/';

/**
 * 蛋重行开头的蛋图候选：优先用该条目自己收录的蛋素材（`entry.image.egg`，如喵喵的 `Item_107001.png`），
 * 经 wiki 文件重定向取原图；加载失败再退回按物种 gameId 映射的直链（`eggIconUrls`，与蛋仓 `EggArt` 同源）。
 */
function eggSizeIconSources(eggFile: string | undefined, gameId: number): string[] {
  const sources: string[] = [];
  if (eggFile) sources.push(`${WIKI_EGG_FILE_BASE}${encodeURIComponent(eggFile)}`);
  const mapped = (eggIconUrls as Record<string, string>)[String(gameId)];
  if (mapped && !sources.includes(mapped)) sources.push(mapped);
  return sources;
}

/**
 * 繁殖区的对应蛋图（不是通用蛋图标）：两者都没有或都加载失败时不出图，不留破图。
 * 调用方按条目给 `key`，切到别的精灵时重置失败记录。
 */
function EggSizeIcon({ eggFile, gameId, name }: { eggFile: string | undefined; gameId: number; name: string }) {
  const [failed, setFailed] = useState<string[]>([]);
  const url = eggSizeIconSources(eggFile, gameId).find((source) => !failed.includes(source));
  if (!url) {
    return (
      <span
        data-testid="pokedex-egg-size-icon-fallback"
        role="img"
        aria-label={`${name}的蛋图暂无收录`}
        title="暂无蛋图"
        className="inline-flex h-24 w-24 shrink-0 items-center justify-center rounded-lg bg-slate-50 text-meta text-slate-500"
      >
        暂无蛋图
      </span>
    );
  }
  return (
    <img
      data-testid="pokedex-egg-size-icon"
      src={url}
      alt={`${name}的蛋`}
      title={`${name}的蛋`}
      referrerPolicy="no-referrer"
      onError={() => setFailed((values) => (values.includes(url) ? values : [...values, url]))}
      className="h-24 w-24 shrink-0 object-contain"
    />
  );
}

/**
 * 蛋重档位：两枚奖牌固定在左右两端，中间居中写千克区间与区间数（数据跟着自己的奖牌走）。
 * 区间数按 0.001 kg（1 克）一档、首尾都算：0.280 ~ 0.288 kg 共 9 区间。
 * 左右顺序按区间读向：小不点极限（左）→ 小不点（右）；大块头（左）→ 大块头极限（右）。
 * 图标沿用全局体型奖牌素材（`/ui/medals/1001|1002` 与 `-max|-min` 极限缎带）。
 */
function EggSizeTier({
  testId,
  leftSrc,
  leftName,
  rightSrc,
  rightName,
  fromGrams,
  toGrams,
}: {
  testId: string;
  leftSrc: string;
  leftName: string;
  rightSrc: string;
  rightName: string;
  fromGrams: number;
  toGrams: number;
}) {
  const intervalCount = Math.round(toGrams - fromGrams) + 1;
  return (
    <span
      data-testid={testId}
      className="pokedex-egg-size-tier flex w-full shrink-0 items-center justify-between gap-1 rounded-lg bg-slate-50 px-2 py-1 text-center text-slate-700"
    >
      <img src={leftSrc} alt={leftName} title={leftName} className="h-6 w-6 shrink-0 object-contain" />
      <span className="flex min-w-0 flex-1 flex-col items-center leading-tight tabular-nums">
        <span data-testid={`${testId}-range`} className="whitespace-nowrap">
          {formatEggKg(fromGrams)} ~ {formatEggKg(toGrams)} kg
        </span>{' '}
        <span
          data-testid={`${testId}-count`}
          className="whitespace-nowrap text-meta leading-tight text-slate-500"
        >
          {intervalCount}区间
        </span>
      </span>
      <img src={rightSrc} alt={rightName} title={rightName} className="h-6 w-6 shrink-0 object-contain" />
    </span>
  );
}

function chipClass(active: boolean, compact = false): string {
  const base = compact
    ? 'rounded-full border px-2 py-0.5 text-meta'
    : 'min-h-[32px] rounded-full border px-2.5 text-meta';
  return `${base} ${
    active ? 'border-emerald-500 bg-emerald-50 font-medium text-emerald-700' : 'border-slate-200 bg-white text-slate-600'
  }`;
}

function PokedexAttribution() {
  return (
    <p data-testid="pokedex-attribution" className="pt-2 text-center text-meta text-ink-soft">
      数据来源：
      <a
        href={POKEDEX_ATTRIBUTION.sourceUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="text-emerald-700 underline"
      >
        {POKEDEX_ATTRIBUTION.sourceName}
      </a>
      {' · '}许可协议：{POKEDEX_ATTRIBUTION.license}
    </p>
  );
}

const TYPE_TONES: Record<string,string> = {
  光系: '#53b8ee', 火系: '#f78957', 草系: '#64bc75', 水系: '#50a3e3',
  萌系: '#f795bd', 龙系: '#9682d9', 电系: '#e5b630',
};
function tone(entry: PokedexEntry) {
  return { '--tone': TYPE_TONES[entry.types[entry.types.length - 1]] ?? '#70b9bc' } as CSSProperties;
}

function PokedexCard({
  sortKey,
  entry,
  ownedCount,
  onOpen,
}: {
  entry: PokedexEntry;
  ownedCount: number;
  sortKey: PokedexSortKey;
  onOpen: () => void;
}) {
  const metaParts = [
    stageLabel(entry.stage),
    entry.form,
    entry.types.join('、'),
    entry.eggGroups.map(eggGroupLabel).join('、'),
    ownedCount > 0 ? `已拥有 ×${ownedCount}` : '未拥有',
  ].filter(Boolean);

  return (
    <button
      type="button"
      data-testid={`pokedex-card-${entry.key}`}
      onClick={onOpen}
      style={tone(entry)}
      data-owned={ownedCount > 0}
      className="mini pokedex-card flex min-w-0 flex-col items-stretch rounded-xl border border-slate-200 bg-white text-left shadow-sm active:border-emerald-400"
    >
      <span className="pokedex-card-top row flex min-w-0 items-center justify-between gap-1">
        <small className="pokedex-card-no shrink-0 whitespace-nowrap text-meta leading-none text-ink-soft">
          No.{entry.number}
        </small>
        <span className="pokedex-card-types icons flex shrink-0 items-center gap-0.5">
          {entry.types.map((type) => (
            <PokedexTypeIcon key={type} type={type} />
          ))}
        </span>
      </span>
      <span className="pokedex-card-avatar-wrap art flex items-center justify-center">
        <PokedexAvatar gameId={entry.gameId} name={entry.name} size={72} className="pokedex-card-avatar" />
      </span>
      <strong className="pokedex-card-name block w-full truncate text-center text-sm font-semibold leading-tight text-slate-800">
        {entry.name}
      </strong>
      {sortKey !== 'number' && <small>
        {POKEDEX_STAT_LABELS.find(stat => stat.key === sortKey)?.label}{' '}
        <b className="value">{entry.stats?.[sortKey] ?? '—'}</b>
      </small>}
      <span data-testid="pokedex-mini-meta" className="pokedex-card-meta sr-only">
        {metaParts.join(' ')}
      </span>
    </button>
  );
}

function DetailSection({
  title,
  children,
  className = '',
  testId,
}: {
  title?: string;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <section
      data-testid={testId}
      className={`space-y-1 rounded-xl border border-slate-200 bg-white p-3 shadow-sm${className ? ` ${className}` : ''}`}
    >
      {title ? <h3 className="text-sm font-semibold text-slate-800">{title}</h3> : null}
      {children}
    </section>
  );
}

const SKILL_GROUP_LABELS: Record<Exclude<PokedexSkillGroupKey, 'all'>, string> = {
  native: '自学',
  stone: '技能石',
  blood: '血脉',
};

const WIKI_SKILL_FILE_BASE = 'https://wiki.biligame.com/nrc/Special:Redirect/file/';
/** Wiki 技能分类 / 能耗图标文件名（与精灵页技能卡同源）。 */
const SKILL_CATEGORY_ICON_FILE: Record<string, string> = {
  物攻: 'Stat_Atk.png',
  魔攻: 'Stat_Spa.png',
  防御: 'Stat_Def.png',
  状态: 'SkillCat_Status.png',
};
const SKILL_ENERGY_ICON_FILE = 'Stat_Energy.png';

/**
 * 技能 / 特性图标：只引用 Wiki 文件地址，不把游戏素材打包进应用；
 * 加载失败时退回文字占位，避免留下破图。
 */
function SkillIcon({
  file,
  name,
  category,
  testId,
  className,
}: {
  file: string;
  name: string;
  category: string;
  testId: string;
  className: string;
}) {
  const [failedFile, setFailedFile] = useState<string | null>(null);
  const url = file
    ? (skillIcons as Record<string, string>)[file] ?? `${WIKI_SKILL_FILE_BASE}${encodeURIComponent(file)}`
    : '';
  if (url && failedFile !== file) {
    return (
      <img
        data-testid={testId}
        src={url}
        alt={`${name}图标`}
        title={name}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailedFile(file)}
        className={`${className} shrink-0 bg-slate-50 object-contain`}
      />
    );
  }
  return (
    <span
      data-testid={`${testId}-fallback`}
      aria-hidden="true"
      className={`${className} flex shrink-0 items-center justify-center bg-slate-100 text-sm font-semibold text-slate-500`}
    >
      {category.slice(0, 1) || '技'}
    </span>
  );
}

function skillSourceLine(skill: PokedexSkill): string {
  const parts: string[] = [SKILL_GROUP_LABELS[skill.group]];
  if (skill.group === 'native' && skill.level !== null) parts.push(`Lv.${skill.level}`);
  if (skill.group === 'blood' && skill.blood) parts.push(`${skill.blood}血脉`);
  return parts.join(' · ');
}

/**
 * 详情页「技能」页签：把当前精灵的特性 + 学习表技能放在同一页展示。
 * 技能数据体积较大，只在用户真正打开技能页时按需加载，避免拖慢图鉴首屏。
 */
function PokedexSkillsPanel({ speciesKey }: { speciesKey: string }) {
  const [skillSet, setSkillSet] = useState<PokedexSkillSet | null | undefined>(undefined);
  const [query, setQuery] = useState('');
  const [groupKey, setGroupKey] = useState<PokedexSkillGroupKey>('all');

  useEffect(() => {
    let active = true;
    setGroupKey('all');
    import('../data/petSkills')
      .then(({ getPokedexSkillSet }) => {
        if (active) setSkillSet(getPokedexSkillSet(speciesKey));
      })
      .catch(() => {
        if (active) setSkillSet(null);
      });
    return () => {
      active = false;
    };
  }, [speciesKey]);

  const activeGroup = skillSet?.groups.find((group) => group.key === groupKey) ?? null;
  const keyword = query.trim().toLowerCase();
  const matches = activeGroup?.items.filter(skill =>
    [skill.name, skill.desc, skill.element, skill.category].some(text => text.toLowerCase().includes(keyword))
  ) ?? [];

  return (
    <section
      role="tabpanel"
      id="pokedex-detail-panel-skills"
      aria-labelledby="pokedex-detail-tab-skills"
      data-testid="pokedex-skills-panel"
      className="pokedex-detail-skills flex flex-col gap-3"
    >
      {skillSet === undefined ? (
        <div className="rounded-xl border border-slate-200 bg-white p-3 text-meta text-ink-soft shadow-sm">
          正在加载技能数据…
        </div>
      ) : skillSet === null ? (
        <>
          <DetailSection testId="pokedex-detail-trait" className="pokedex-detail-trait">
            <p data-testid="pokedex-trait-empty" className="text-meta text-ink-soft">
              暂无收录
            </p>
          </DetailSection>
          <section
            data-testid="pokedex-skills-section"
            className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-800">技能</h3>
              <span className="text-meta text-ink-soft">暂无收录</span>
            </div>
            <p data-testid="pokedex-skills-empty" className="mt-1 text-meta text-ink-soft">
              当前数据源没有这只精灵的技能信息。
            </p>
          </section>
        </>
      ) : (
        <>
          <DetailSection testId="pokedex-detail-trait" className="pokedex-detail-trait">
            {skillSet.trait ? (
              <div data-testid="pokedex-trait-card" className="flex items-start gap-2.5">
                <SkillIcon
                  key={skillSet.trait.id}
                  file={skillSet.trait.icon}
                  name={skillSet.trait.name}
                  category="特性"
                  testId="pokedex-trait-icon"
                  className="h-12 w-12 rounded-xl"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong data-testid="pokedex-trait-name" className="text-sm font-semibold text-emerald-800">
                      {skillSet.trait.name}
                    </strong>
                  </div>
                  <p data-testid="pokedex-trait-desc" className="text-meta leading-5 text-slate-600">
                    {skillSet.trait.desc}
                  </p>
                </div>
              </div>
            ) : (
              <p data-testid="pokedex-trait-empty" className="text-meta text-ink-soft">
                暂无收录
              </p>
            )}
          </DetailSection>

          <section
            data-testid="pokedex-skills-section"
            className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-800">技能</h3>
              <span data-testid="pokedex-skills-count" className="text-meta text-ink-soft">
                共 {skillSet.total} 个
              </span>
            </div>
            <input type="text" role="searchbox" data-testid="skill-query" aria-label="搜索技能"
              value={query} onChange={event => setQuery(event.target.value)}
              placeholder="搜索技能名、系别或效果" />
            <div
              data-testid="pokedex-skill-groups"
              className="stages mb-2 flex flex-wrap gap-1.5"
              role="group"
              aria-label="技能来源"
            >
              {skillSet.groups.map((group) => {
                const active = group.key === groupKey;
                return (
                  <button
                    key={group.key}
                    type="button"
                    data-testid={`pokedex-skill-group-${group.key}`}
                    aria-pressed={active}
                    onClick={() => setGroupKey(group.key)}
                    className={`min-h-[30px] rounded-full border px-2.5 text-meta transition-colors ${
                      active
                        ? 'border-emerald-500 bg-emerald-500 text-white'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    {group.label} {group.items.length}
                  </button>
                );
              })}
            </div>
            {matches.length > 0 ? (
              <ul data-testid="pokedex-skill-list" className="pokedex-skill-list">
                {matches.map((skill, index) => (
                  <li
                    key={`${skill.group}-${skill.id}-${skill.blood ?? ''}-${skill.level ?? ''}-${index}`}
                    data-testid={`pokedex-skill-${skill.id}`}
                    data-skill-group={skill.group}
                    className="skill pokedex-skill-card min-w-0"
                  >
                    <div className="pokedex-skill-head">
                      <SkillIcon
                        key={skill.id}
                        file={skill.icon}
                        name={skill.name}
                        category={skill.category}
                        testId={`pokedex-skill-icon-${skill.id}`}
                        className="pokedex-skill-icon h-10 w-10 rounded-xl"
                      />
                      <div className="pokedex-skill-meta min-w-0 flex-1">
                        <div className="pokedex-skill-title-row">
                          <strong className="pokedex-skill-name text-sm font-semibold text-slate-800">
                            {skill.name}
                          </strong>
                          {skill.element ? (
                            <span
                              data-testid={`pokedex-skill-element-${skill.id}`}
                              className="pokedex-skill-pill pokedex-skill-element inline-flex items-center gap-0.5 rounded-md bg-emerald-50 py-0.5 pl-1 pr-1.5 text-emerald-700"
                            >
                              <PokedexTypeIcon type={skill.element} />
                              <span>{skill.element}</span>
                            </span>
                          ) : null}
                          <span className="pokedex-skill-pill pokedex-skill-source inline-flex items-center rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-500">
                            {skillSourceLine(skill)}
                          </span>
                        </div>
                        <div className="pokedex-skill-stats">
                          <span
                            data-testid={`pokedex-skill-category-${skill.id}`}
                            className="inline-flex shrink-0 items-center gap-1 text-slate-600"
                          >
                            <SkillIcon
                              key={`${skill.id}-category`}
                              file={SKILL_CATEGORY_ICON_FILE[skill.category] ?? ''}
                              name={skill.category}
                              category={skill.category}
                              testId={`pokedex-skill-category-icon-${skill.id}`}
                              className="h-4 w-4 shrink-0 rounded-full"
                            />
                            <span>{skill.category}</span>
                          </span>
                          {skill.power !== null ? (
                            <span className="inline-flex items-center gap-0.5 text-slate-500">
                              威力 <strong className="font-semibold text-slate-700">{skill.power}</strong>
                            </span>
                          ) : null}
                          {skill.energy !== null ? (
                            <span
                              data-testid={`pokedex-skill-energy-${skill.id}`}
                              className="inline-flex items-center gap-0.5 text-slate-500"
                            >
                              <SkillIcon
                                key={`${skill.id}-energy`}
                                file={SKILL_ENERGY_ICON_FILE}
                                name="能耗"
                                category="能"
                                testId={`pokedex-skill-energy-icon-${skill.id}`}
                                className="h-3.5 w-3.5 shrink-0 rounded-full"
                              />
                              <span>
                                能耗 <strong className="font-semibold text-slate-700">{skill.energy}</strong>
                              </span>
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                    <p className="pokedex-skill-desc text-meta text-slate-600">{skill.desc}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p data-testid="pokedex-skills-empty" className="text-meta text-ink-soft">
                {keyword ? <span data-testid="no-skills">没有匹配的技能</span> : activeGroup?.key === 'all'
                  ? '当前数据源没有这只精灵的技能信息。'
                  : '该来源的技能暂无收录。'}
              </p>
            )}
          </section>
        </>
      )}
    </section>
  );
}

const STAT_COLORS = ['#ec937d','#f2ae54','#65bd96','#9282df','#64a6e4','#34b6be'];

function PokedexDetail({
  results,
  ownedCount,
  onSelect,
  entry,
  ownedPets,
  onBack,
}: {
  entry: PokedexEntry;
  results: PokedexEntry[];
  ownedCount: number;
  onSelect: (key: string) => void;
  ownedPets: OwnedPet[];
  onBack: () => void;
}) {
  const position = results.indexOf(entry);
  const forms = POKEDEX_ENTRIES.filter(other => other.number === entry.number);
  const ratio = formatGenderRatio(entry.genderRatio);
  const eggSize = entry.eggSize;
  const cardLabel = getMyPetsCardLabel();
  const [tab, setTab] = useState<'pets' | 'skills'>('pets');
  const statsTotal = entry.stats
    ? POKEDEX_STAT_LABELS.reduce((sum, { key }) => sum + (entry.stats?.[key] ?? 0), 0)
    : null;

  return (
    <div data-testid="pokedex-detail" className="pokedex-detail detail" style={tone(entry)}>
      <div data-testid="pokedex-detail-topbar" className="pokedex-detail-topbar row bar">
        <button
          type="button"
          data-testid="pokedex-detail-back"
          onClick={onBack}
          className="min-h-[36px] shrink-0 rounded-full border border-slate-200 bg-white px-3 text-meta text-slate-600"
        >
          ← 返回图鉴
        </button>
        <div className="switcher">
          <button type="button" data-testid="prev" aria-label="上一只" disabled={position <= 0}
            onClick={() => onSelect(results[position-1].key)}>‹</button>
          {position < 0 ? '其他形态' : (position + 1) + ' / ' + results.length}
          <button type="button" data-testid="next" aria-label="下一只"
            disabled={position < 0 || position >= results.length - 1}
            onClick={() => onSelect(results[position+1].key)}>›</button>
        </div>
      </div>
      <div data-testid="pokedex-detail-grid" className="pokedex-detail-grid columns">
        <div className="profile">
          <section className="pokedex-detail-identity identity">
            <div className="hero">
              <div className="art"><PokedexAvatar gameId={entry.gameId} name={entry.name} size={72} /></div>
              <div>
                <small className="dex-hero-meta">
                  No.{entry.number} {stageLabel(entry.stage)}{' '}
                  <span data-testid="pokedex-recommended-natures">推荐性格：{joinOrMissing(entry.recommendedNatures)}</span>
                </small>
                <h2 data-testid="identity-name">{entry.name}</h2>
                <div className="icons" data-testid="pokedex-detail-identity-tags">
                  {entry.types.map(type => (
                    <span key={type} data-testid={`pokedex-detail-type-${type}`}>
                      <PokedexTypeIcon type={type} />{type}
                    </span>
                  ))}
                  <small data-testid="owned-status">{ownedCount ? '已拥有' : '未拥有'}</small>
                </div>
                <small>{[entry.form, entry.className].filter(Boolean).join(' · ')}</small>
              </div>
            </div>
            {forms.length > 1 && <div className="forms">
              {forms.map(form => (
                <button type="button" key={form.key} data-testid={`form-${form.gameId}`}
                  aria-pressed={form.key === entry.key} title={[form.name,form.form].join(' ')}
                  onClick={() => onSelect(form.key)}>
                  <PokedexAvatar gameId={form.gameId} name={form.name} size={40} />
                  <span>
                    {form.stage === 4 && form.form && forms.some(other => other.stage !== 4 && other.form === form.form) ? '首领·' : ''}
                    {forms.some(other => other !== form && other.name === form.name) ? form.form || form.name : form.name}
                  </span>
                </button>
              ))}
            </div>}
          </section>
        </div>
        <div data-testid="pokedex-detail-main" className="pokedex-detail-col pokedex-detail-main content">
          <div
            role="tablist"
            aria-label="图鉴详情"
            data-active={tab}
            data-testid="pokedex-detail-tabs"
            className="pokedex-detail-tabs seg tabs"
          >
            <span aria-hidden="true" className="pokedex-detail-tab-thumb" data-testid="pokedex-detail-tab-thumb" />
            <button
              type="button"
              role="tab"
              id="pokedex-detail-tab-pets"
              data-testid="pokedex-detail-tab-pets"
              aria-selected={tab === 'pets'}
              aria-controls="pokedex-detail-panel-pets"
              onClick={() => setTab('pets')}
              className="pokedex-detail-tab"
            >
              精灵
            </button>
            <button
              type="button"
              role="tab"
              id="pokedex-detail-tab-skills"
              data-testid="pokedex-detail-tab-skills"
              aria-selected={tab === 'skills'}
              aria-controls="pokedex-detail-panel-skills"
              onClick={() => setTab('skills')}
              className="pokedex-detail-tab"
            >
              技能
            </button>
          </div>

          {tab === 'pets' ? (
            <>
              <section data-testid="pokedex-detail-stats" className="pokedex-detail-stats stats">
                <div className="row"><h3>种族值</h3>
                  {statsTotal !== null && <small data-testid="pokedex-stats-total">
                    六项合计 <strong>{statsTotal}</strong>
                  </small>}
                </div>
                {entry.stats ? (
                  <div data-testid="pokedex-stats-grid" className="pokedex-stats-grid">
                    {POKEDEX_STAT_LABELS.map(({key,label},index) => (
                      <div key={key} data-testid={`pokedex-stat-${key}`} className="stat">
                        {label}
                        <div><i style={{width: Math.min(100,(entry.stats?.[key] ?? 0)/2) + '%', background: STAT_COLORS[index]}} /></div>
                        <b>{entry.stats?.[key]}</b>
                      </div>
                    ))}
                  </div>
                ) : <p>暂无收录</p>}
              </section>
              <DetailSection title="孵蛋资料" className="pokedex-detail-breeding breed">
                <p data-testid="pokedex-egg-recommended-natures" className="text-meta text-slate-600">
                  孵蛋推荐性格：{joinOrMissing(entry.eggRecommendedNatures)}
                </p>
                <div
                  data-testid="pokedex-egg-size"
                  className="flex min-w-0 items-center gap-3 text-meta text-slate-600"
                >
                  <EggSizeIcon key={entry.key} eggFile={entry.image.egg} gameId={entry.gameId} name={entry.name} />
                  <div data-testid="pokedex-breeding-column" className="flex min-w-0 flex-1 flex-col gap-1.5">
                    {/* 第一行：蛋组、公母比例同行 */}
                    <div
                      data-testid="pokedex-breeding-meta"
                      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 leading-5"
                    >
                      <span data-testid="pokedex-egg-groups" className="whitespace-nowrap rounded-md bg-slate-100 px-1.5">
                        {entry.eggGroups.length > 0 ? entry.eggGroups.map(eggGroupLabel).join('、') : '暂无收录'}
                      </span>
                      <span data-testid="pokedex-gender-ratio" className="whitespace-nowrap">
                        {ratio ? `公 ${ratio.male}% · 母 ${ratio.female}%` : '暂无收录'}
                      </span>
                    </div>
                    {/* 第二行：小不点档；第三行：大块头档。各自奖牌分列左右两侧，区间数据居中写在中间 */}
                    {eggSize ? (
                      <>
                        <EggSizeTier
                          testId="pokedex-egg-size-mini"
                          leftSrc="/ui/medals/1002-min.png"
                          leftName="小不点极限"
                          rightSrc="/ui/medals/1002.png"
                          rightName="小不点"
                          fromGrams={eggSize.min}
                          toGrams={eggSize.miniMax}
                        />
                        <EggSizeTier
                          testId="pokedex-egg-size-huge"
                          leftSrc="/ui/medals/1001.png"
                          leftName="大块头"
                          rightSrc="/ui/medals/1001-max.png"
                          rightName="大块头极限"
                          fromGrams={eggSize.hugeMin}
                          toGrams={eggSize.max}
                        />
                      </>
                    ) : (
                      <span data-testid="pokedex-egg-size-empty" className="leading-5">
                        蛋重区间：暂无收录
                      </span>
                    )}
                  </div>
                </div>
              </DetailSection>

              <section
                role="tabpanel"
                id="pokedex-detail-panel-pets"
                aria-labelledby="pokedex-detail-tab-pets"
                data-testid="pokedex-pets-panel"
                className="pokedex-detail-pets rounded-xl border border-slate-200 bg-white p-3 shadow-sm"
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-800">我的精灵</h3>
                  <span className="text-meta text-ink-soft">同一进化链 · {ownedPets.length} 只</span>
                </div>
                {ownedPets.length > 0 ? (
                  <ul data-testid="pokedex-owned-pet-list" className="pokedex-owned-pets grid grid-cols-4 gap-1">
                    {ownedPets.map((pet, index) => {
                      const speciesEntry = SPECIES_BY_GAME_ID.get(pet.gameId);
                      return (
                        <li key={pet.captureId ?? `${pet.account}-${pet.gameId}-${pet.form ?? ''}-${index}`} className="relative min-w-0">
                          <PortraitPetCard
                            pet={pet}
                            species={speciesEntry}
                            eggGroupNames={eggGroupNames}
                            labelUnit={cardLabel}
                            number={speciesEntry?.number}
                          />
                          {speciesEntry && (
                            <button
                              type="button"
                              aria-label={`查看${speciesEntry.name}${speciesEntry.form ?? ''}图鉴`}
                              className="absolute inset-0 z-10 rounded-lg"
                              onClick={() => onSelect(speciesEntry.key)}
                            />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p data-testid="pokedex-pets-empty" className="text-meta text-ink-soft">
                    背包里还没有这条进化链的精灵
                  </p>
                )}
              </section>
            </>
          ) : (
            <PokedexSkillsPanel key={entry.key} speciesKey={entry.key} />
          )}
        </div>
      </div>

      <PokedexAttribution />
    </div>
  );
}

/** 查找当前容器之外的祖先 .collection-main（若自身已是 .collection-main 则不重复计入）。 */
function getAncestorCollectionMain(el: HTMLElement | null): HTMLElement | null {
  return el?.parentElement?.closest<HTMLElement>('.collection-main') ?? null;
}

function setContainerScrollTop(el: HTMLElement | null, top: number): void {
  if (!el) return;
  if (typeof el.scrollTo === 'function') {
    el.scrollTo({ top, left: 0, behavior: 'auto' });
  }
  el.scrollTop = top;
}

function setWindowScrollY(y: number): void {
  if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: y, left: 0, behavior: 'auto' });
  }
  if (typeof document !== 'undefined' && document.scrollingElement) {
    document.scrollingElement.scrollTop = y;
  }
}

/** 收集 · 图鉴：685 个形态的搜索 / 常驻筛选 / 详情。 */
export function Pokedex({ onDetailChange }: PokedexProps) {
  const { owned } = useOwnedPets();
  const { excluded } = useAccountFilter();
  const [expanded, setExpanded] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const listScroll = useRef({ y: 0, top: 0, ancestorTop: 0 });
  const prevSelectedKey = useRef<string | null>(null);
  const [filters, setFilters] = useState<PokedexFilters>(DEFAULT_POKEDEX_FILTERS);
  /** 折叠其他形态（用户偏好）：只影响列表展示，不清筛选；清除筛选也保留此偏好。 */
  const [collapseForms, setCollapseForms] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [sortKey, setSortKey] = useState<PokedexSortKey>('number');
  const [sortDirection, setSortDirection] = useState<PokedexSortDirection>('asc');
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const restoreFrame = useRef<number | null>(null);
  const restoreTimer = useRef<number | null>(null);

  const cancelPendingScrollRestore = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (restoreFrame.current !== null) {
      if (typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(restoreFrame.current);
      }
      restoreFrame.current = null;
    }
    if (restoreTimer.current !== null) {
      window.clearTimeout(restoreTimer.current);
      restoreTimer.current = null;
    }
  }, []);

  const scheduleScrollRestoreFrame = useCallback((callback: () => void) => {
    if (typeof window === 'undefined') return;
    if (typeof window.requestAnimationFrame === 'function') {
      restoreFrame.current = window.requestAnimationFrame(() => {
        restoreFrame.current = null;
        callback();
      });
      return;
    }
    restoreTimer.current = window.setTimeout(() => {
      restoreTimer.current = null;
      callback();
    }, 0);
  }, []);

  // 拥有统计只算未被账号筛选排除的精灵：与看板 / 收集进度口径一致。
  const effectiveOwned = useMemo(
    () => (excluded.size === 0 ? owned : owned.filter((pet) => !excluded.has(pet.account))),
    [owned, excluded],
  );
  const ownedCounts = useMemo(
    () => ownedCountsByEntry(POKEDEX_ENTRIES, effectiveOwned),
    [effectiveOwned],
  );
  const ownedCount = useCallback((key: string) => ownedCounts.get(key) ?? 0, [ownedCounts]);
  const collected = ownedCounts.size;

  const filtered = useMemo(
    () => filterPokedex(POKEDEX_ENTRIES, filters, ownedCount),
    [filters, ownedCount],
  );
  /** 折叠只作用于当前筛选结果：搜索只剩某异形态时，它就是该编号第一条，不会被误折叠。 */
  const canonicalEntries = useMemo(() => keepFirstFormPerNumber(filtered), [filtered]);
  const baseEntries = collapseForms ? canonicalEntries : filtered;
  const displayed = useMemo(
    () => sortPokedex(baseEntries, sortKey, sortDirection),
    [baseEntries, sortKey, sortDirection],
  );
  const hiddenFormCount = filtered.length - canonicalEntries.length;
  const visibleEntries = displayed.slice(0, visibleCount);
  const remaining = displayed.length - visibleEntries.length;
  const hasQuery = filters.query.trim().length > 0;

  const openCard = (key: string) => {
    const ancestor = getAncestorCollectionMain(scrollRef.current);
    listScroll.current = {
      y: window.scrollY ?? document.scrollingElement?.scrollTop ?? 0,
      top: scrollRef.current?.scrollTop ?? 0,
      ancestorTop: ancestor?.scrollTop ?? 0,
    };
    setSelectedKey(key);
    const entry = POKEDEX_ENTRIES.find((item) => item.key === key);
    if (entry) track('pokedex_detail_open', { number: entry.number });
  };
  useLayoutEffect(() => {
    const prev = prevSelectedKey.current;
    prevSelectedKey.current = selectedKey;
    if (prev === selectedKey) return;
    cancelPendingScrollRestore();
    const ancestor = getAncestorCollectionMain(scrollRef.current);
    if (selectedKey) {
      setContainerScrollTop(scrollRef.current, 0);
      setContainerScrollTop(ancestor, 0);
      setWindowScrollY(0);
      return;
    }
    if (!prev) return;
    const restore = () => {
      setContainerScrollTop(scrollRef.current, listScroll.current.top);
      setContainerScrollTop(
        getAncestorCollectionMain(scrollRef.current),
        listScroll.current.ancestorTop,
      );
      setWindowScrollY(listScroll.current.y);
    };
    restore();
    // 浏览器对 history 返回还有一次自己的滚动恢复，可能在 layout effect 之后
    // 把位置改回顶部；再补一帧（连同下一帧兜底），确保保留用户离开列表前的 scrollY。
    scheduleScrollRestoreFrame(() => {
      restore();
      scheduleScrollRestoreFrame(restore);
    });
  }, [selectedKey, cancelPendingScrollRestore, scheduleScrollRestoreFrame]);

  useLayoutEffect(() => {
    cancelPendingScrollRestore();
    setContainerScrollTop(scrollRef.current, 0);
    setContainerScrollTop(getAncestorCollectionMain(scrollRef.current), 0);
    setWindowScrollY(0);
    listScroll.current = { y: 0, top: 0, ancestorTop: 0 };
    setShowScrollTop(false);
  }, [filters, collapseForms, sortKey, sortDirection, cancelPendingScrollRestore]);

  useEffect(() => () => cancelPendingScrollRestore(), [cancelPendingScrollRestore]);

  const scrollListToTop = () => {
    cancelPendingScrollRestore();
    setContainerScrollTop(scrollRef.current, 0);
    setContainerScrollTop(getAncestorCollectionMain(scrollRef.current), 0);
    setWindowScrollY(0);
    listScroll.current = { y: 0, top: 0, ancestorTop: 0 };
    setShowScrollTop(false);
  };

  const updateFilters = (patch: Partial<PokedexFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setVisibleCount(PAGE_SIZE);
  };
  const clearFilters = () => {
    setFilters(DEFAULT_POKEDEX_FILTERS);
    setVisibleCount(PAGE_SIZE);
  };
  const toggleCollapseForms = () => {
    setCollapseForms((prev) => !prev);
    setVisibleCount(PAGE_SIZE);
  };
  const handleSortKeyChange = (key: PokedexSortKey) => {
    setSortKey(key);
    setVisibleCount(PAGE_SIZE);
  };
  const toggleSortDirection = () => {
    setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    setVisibleCount(PAGE_SIZE);
  };
  const handleTypeChange = (values: string[]) => {
    updateFilters({ types: values });
  };
  const handleTypeModeChange = (mode: PokedexFilters['typeMode']) => {
    if (mode === 'dual') {
      updateFilters({
        typeMode: mode,
        types: sanitizeDualSelection(filters.types, POKEDEX_TYPE_PARTNERS),
      });
      return;
    }
    updateFilters({ typeMode: mode });
  };
  const handleEggGroupChange = (values: string[]) => {
    updateFilters({ eggGroups: values.map(Number) });
  };
  const handleEggGroupModeChange = (mode: PokedexFilters['eggGroupMode']) => {
    if (mode === 'dual') {
      updateFilters({
        eggGroupMode: mode,
        eggGroups: sanitizeDualSelection(
          filters.eggGroups,
          POKEDEX_EGG_GROUP_PARTNERS,
          POKEDEX_DUAL_HIDDEN_EGG_GROUPS,
        ).map(Number),
      });
      return;
    }
    updateFilters({ eggGroupMode: mode });
  };

  const selectedEntry = selectedKey
    ? (POKEDEX_ENTRIES.find((entry) => entry.key === selectedKey) ?? null)
    : null;
  /** 详情页「我的精灵」：当前账号筛选后、同一进化链全部图鉴形态对应的背包精灵。 */
  const selectedOwnedPets = useMemo(
    () => (selectedEntry ? ownedPetsForEvolutionChain(selectedEntry, effectiveOwned) : []),
    [selectedEntry, effectiveOwned],
  );

  /** 懒加载：列表底部哨兵进入视口附近时追加一页；进出详情、筛选导致剩余数变化时重新挂载观察。 */
  useEffect(() => {
    if (selectedEntry || remaining <= 0) return;
    const node = loadMoreRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisibleCount((count) => Math.min(count + PAGE_SIZE, displayed.length));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setVisibleCount((count) => Math.min(count + PAGE_SIZE, displayed.length));
      },
      { rootMargin: '240px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [selectedEntry, remaining, displayed.length]);

  const landscape = useLandscape();
  const railSlide = useCollapsibleRailContext();
  const isList = selectedEntry === null;
  useBackStackEntry(!isList, () => setSelectedKey(null), 'pokedex-detail');
  useEffect(() => {
    if (isList) return;
    onDetailChange?.(true);
    return () => onDetailChange?.(false);
  }, [isList, onDetailChange]);
  /**
   * 横屏列表态右栏与左主区并排（收集页同一套右栏），详情态不渲染右栏。
   * useCollapsibleRailPanel 的挂载 effect 依赖 ref 身份：进出详情时换一个新的 ref，
   * 返回列表后重新挂上滑入/滑出控制器。
   */
  const railPanelRef = useMemo<RefObject<HTMLElement>>(
    () => ({ current: null }),
    [landscape, isList],
  );
  useCollapsibleRailPanel(railPanelRef);
  const showRail = landscape && isList;
  const railOpen = railSlide?.open ?? true;

  /** 「回到顶部」悬浮按钮：竖屏看 window 滚动，横屏看 .pokedex-main 内部滚动。 */
  useEffect(() => {
    if (!isList) {
      setShowScrollTop(false);
      return;
    }
    const node = scrollRef.current;
    const update = () => {
      const innerTop = node?.scrollTop ?? 0;
      const windowTop =
        typeof window === 'undefined'
          ? 0
          : window.scrollY || document.scrollingElement?.scrollTop || 0;
      setShowScrollTop(Math.max(innerTop, windowTop) > SCROLL_TOP_BUTTON_THRESHOLD);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    node?.addEventListener('scroll', update, { passive: true });
    return () => {
      window.removeEventListener('scroll', update);
      node?.removeEventListener('scroll', update);
    };
  }, [isList, landscape]);

  const tags = [
    { key: 'types', text: filters.types.map(pokedexTypeLabel).join('、') },
    { key: 'eggGroups', text: filters.eggGroups.map(eggGroupLabel).join('、') },
    { key: 'owned', text: filters.owned === 'all' ? '' : OWNED_OPTIONS.find(o => o.value === filters.owned)?.label },
    { key: 'stage', text: stageLabel(filters.stage) },
    { key: 'nature', text: filters.nature ?? '' },
    { key: 'shinyOnly', text: filters.shinyOnly ? '可异色' : '' },
  ] as const;
  const activeTags = tags.filter(t => t.text);
  const filterControls = (
    <>
      {showRail && <h3>筛选</h3>}
      <div className="pokedex-search-row search flex items-center gap-2">
        <div className="pokedex-search-box relative min-w-0 flex-1">
          <input
            type="text"
            role="searchbox"
            data-mat="search"
            data-testid="pokedex-search"
            aria-label="搜索图鉴"
            value={filters.query}
            onChange={(event) => updateFilters({ query: event.target.value })}
            placeholder="搜索名称 / 编号 / 形态"
            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 pr-10 text-sm text-slate-800 shadow-sm placeholder:text-slate-400"
          />
          {hasQuery ? (
            <button
              type="button"
              data-testid="pokedex-search-clear"
              aria-label="清空搜索词"
              onClick={() => updateFilters({ query: '' })}
              className="absolute right-1 top-1/2 min-h-[32px] min-w-[32px] -translate-y-1/2 rounded-full text-meta text-slate-500"
            >
              清空
            </button>
          ) : null}
        </div>
        {!showRail && <button type="button" data-testid="expand" aria-expanded={expanded}
          aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>
          筛选 {expanded ? '⌃' : '⌄'}
        </button>}
      </div>

      <div className="pokedex-filters">
        <div className="pokedex-filter-row">
            <div
              className="pokedex-owned-row seg"
              role="group"
              aria-label="拥有状态"
            >
              {OWNED_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  data-testid={`pokedex-owned-${option.value}`}
                  aria-pressed={filters.owned === option.value}
                  onClick={() => updateFilters({ owned: option.value })}
                  className={chipClass(filters.owned === option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          <div className="pokedex-tile-row pair">
            <EggGroupTile
              label="系别筛选"
              values={filters.types}
              options={TYPE_OPTIONS}
              onValuesChange={handleTypeChange}
              allLabel="系别"
              summaryUnit="个系别"
              mode={filters.typeMode}
              onModeChange={handleTypeModeChange}
              isDualCompatible={(candidate, chosen) =>
                canPairWithSelection(POKEDEX_TYPE_PARTNERS, candidate, chosen)
              }
              dualLabel="双系别"
              modeTestId={(mode) => `pokedex-type-mode-${mode}`}
              showAllOption={false}
              panelFill
              confirmSelection
              testId="pokedex-type-filter"
              menuTestId="pokedex-type-options"
              optionTestId={(value) => `pokedex-type-option-${value || 'all'}`}
              renderOptionIcon={(option) => <PokedexTypeIcon type={option.value} />}
              className="pokedex-type-tile shrink-0"
            />
            <EggGroupTile
              label="蛋组筛选"
              values={filters.eggGroups.map(String)}
              options={EGG_GROUP_OPTIONS}
              onValuesChange={handleEggGroupChange}
              allLabel="蛋组"
              mode={filters.eggGroupMode}
              onModeChange={handleEggGroupModeChange}
              hiddenValuesInDual={POKEDEX_DUAL_HIDDEN_EGG_GROUPS}
              isDualCompatible={(candidate, chosen) =>
                canPairWithSelection(POKEDEX_EGG_GROUP_PARTNERS, candidate, chosen)
              }
              modeTestId={(mode) => `pokedex-egg-mode-${mode}`}
              dualLabel="双蛋组"
              showAllOption={false}
              panelFill
              confirmSelection
              testId="pokedex-egg-filter"
              menuTestId="pokedex-egg-options"
              optionTestId={(value) => `pokedex-egg-option-${value || 'all'}`}
              className="pokedex-egg-tile shrink-0"
            />
          </div>
          <div
            data-testid="pokedex-stage-filter"
            className="pokedex-stage-row extras"
          >
            <span className="pokedex-stage-label shrink-0 text-meta text-ink-soft">阶数</span>
            <div className="stages" role="group" aria-label="阶数">
              <button
                type="button"
                data-testid="pokedex-stage-all"
                aria-pressed={filters.stage === null}
                onClick={() => updateFilters({ stage: null })}
                className={chipClass(filters.stage === null, true)}
              >
                全部
              </button>
              {POKEDEX_STAGES.map((stage) => (
                <button
                  key={stage}
                  type="button"
                  data-testid={`pokedex-stage-${stage}`}
                  aria-pressed={filters.stage === stage}
                  onClick={() => updateFilters({ stage: filters.stage === stage ? null : stage })}
                  className={chipClass(filters.stage === stage, true)}
                >
                  {stageLabel(stage)}
                </button>
              ))}
            </div>
            <button
              type="button"
              data-testid="pokedex-shiny-filter"
              aria-pressed={filters.shinyOnly}
              onClick={() => updateFilters({ shinyOnly: !filters.shinyOnly })}
              className="toggle"
            >
              只看可异色<i aria-hidden="true" />
            </button>
            <button
              type="button"
              data-testid="pokedex-forms-toggle"
              aria-pressed={collapseForms}
              onClick={toggleCollapseForms}
              className="toggle"
            >
              {collapseForms ? '展开其他形态' : '折叠其他形态'}
              {hiddenFormCount > 0 ? `（${hiddenFormCount}）` : ''}
              <i aria-hidden="true" />
            </button>
            <div
              data-testid="pokedex-sort-controls"
              className="pokedex-sort-controls row sort"
            >
              <span aria-hidden="true" className="pokedex-sort-label shrink-0 whitespace-nowrap text-[11px] leading-none text-ink-soft">
                排序
              </span>
              <select
                data-testid="pokedex-sort-select"
                aria-label="排序字段"
                value={sortKey}
                onChange={(event) => handleSortKeyChange(event.target.value as PokedexSortKey)}
                className="min-h-[32px] rounded-lg border border-slate-200 bg-white px-2 text-[13px] font-medium text-slate-700 outline-none transition focus:border-emerald-400"
              >
                {POKEDEX_SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                role="switch"
                aria-checked={sortDirection === 'desc'}
                aria-label="排序方向"
                data-testid="pokedex-sort-direction"
                onClick={toggleSortDirection}
                className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap px-0.5 text-[11px] leading-none text-ink-soft"
              >
                {sortDirection === 'asc' ? '↑ 升序' : '↓ 降序'}
              </button>
            </div>
            <div className="pokedex-nature-row mt-1.5">
              <FilterAccordion
                inline
                compact
                popover
                panelPortal
                dimensions={[
                  {
                    id: 'nature',
                    label: '推荐性格',
                    options: NATURE_OPTIONS,
                    selected: filters.nature ? [filters.nature] : [],
                    onToggle: (value) =>
                      updateFilters({ nature: filters.nature === value ? null : value }),
                    onClear: () => updateFilters({ nature: null }),
                    columns: 4,
                  },
                ]}
              />
            </div>
          </div>
        </div>
      </div>

    </>
  );

  const listBody = (
    <>
      <header className="row summary">
        <h2>精灵图鉴 <small><span data-testid="matches">{displayed.length}</span> 项</small></h2>
        <div data-testid="pokedex-progress" className="pokedex-progress">
          已收集 <strong>{collected}</strong> / {POKEDEX_ENTRIES.length}
          <progress aria-label="收集进度" value={collected} max={POKEDEX_ENTRIES.length} />
        </div>
      </header>
      {(activeTags.length > 0 || hasQuery) && <div className="tags">
        {activeTags.map(({ key, text }) => (
          <button key={key} type="button" data-testid={`remove-${key}`}
            onClick={() => updateFilters({[key]: DEFAULT_POKEDEX_FILTERS[key]})}>
            {text} ×
          </button>
        ))}
        {displayed.length > 0 && <button type="button" data-testid="pokedex-clear-filters"
          onClick={clearFilters}>清空筛选</button>}
      </div>}
      {displayed.length === 0 ? (
        <div
          data-testid="pokedex-empty"
          className="pokedex-empty space-y-2 rounded-xl border border-dashed border-slate-200 bg-white p-6 text-center"
        >
          <p className="text-sm text-slate-600">没有符合条件的精灵</p>
          <button
            type="button"
            data-testid="pokedex-clear-filters"
            onClick={clearFilters}
            className="min-h-[36px] rounded-full border border-emerald-500 px-4 text-meta font-medium text-emerald-700"
          >
            清除筛选
          </button>
        </div>
      ) : (
        <>
          <div data-testid="pokedex-list" className="pokedex-grid deck">
            {visibleEntries.map((entry) => (
              <PokedexCard
                key={entry.key}
                entry={entry}
                ownedCount={ownedCount(entry.key)}
                sortKey={sortKey}
                onOpen={() => openCard(entry.key)}
              />
            ))}
          </div>
          {remaining > 0 ? (
            <>
              <div
                ref={loadMoreRef}
                data-testid="pokedex-load-sentinel"
                data-remaining={remaining}
                aria-hidden="true"
                className="pokedex-load-sentinel h-px w-full"
              />
              <p className="sr-only" role="status">
                已显示 {visibleEntries.length} 个，继续下滑加载更多，还有 {remaining} 个
              </p>
            </>
          ) : null}
        </>
      )}

      <PokedexAttribution />
      {showScrollTop ? (
        <div
          data-testid="pokedex-back-to-top-spacer"
          aria-hidden="true"
          className="h-32 shrink-0 landscape:h-52"
        />
      ) : null}
    </>
  );

  return (
    <main data-testid="pokedex" className="pokedex-page dex mx-auto max-w-md space-y-2 px-3 pb-24 pt-2">
      {selectedEntry ? (
        <div ref={scrollRef} className="pokedex-main sheet">
          <PokedexDetail
            results={displayed}
            ownedCount={ownedCount(selectedEntry.key)}
            onSelect={setSelectedKey}
            entry={selectedEntry}
            ownedPets={selectedOwnedPets}
            onBack={() => setSelectedKey(null)}
          />
        </div>
      ) : showRail ? (
        <div className="collection-layout pokedex-layout">
          <aside
            ref={railPanelRef}
            className="sp-panel inventory-filter-only pokedex-filter-panel"
            data-side="right"
            data-open={railOpen ? 'true' : 'false'}
            data-testid="pokedex-filter-panel"
          >
            <div className="collection-rail pokedex-filter-rail panel expanded">{filterControls}</div>
          </aside>
          <div ref={scrollRef} className="pokedex-main collection-main browse">
            <div className="pokedex-list-view">{listBody}</div>
          </div>
        </div>
      ) : (
        <div ref={scrollRef} className="pokedex-main browse">
          <div className="pokedex-list-view">
            <div className={expanded ? 'panel expanded' : 'panel'}>{filterControls}</div>
            {listBody}
          </div>
        </div>
      )}
      {!selectedEntry && showScrollTop ? (
        <button
          type="button"
          data-testid="pokedex-back-to-top"
          aria-label="回到顶部"
          title="回到顶部"
          onClick={scrollListToTop}
          className="fixed bottom-40 right-4 z-40 inline-flex h-12 w-12 touch-manipulation items-center justify-center rounded-full border border-emerald-200 bg-white/95 text-xl font-semibold text-emerald-800 shadow-lg backdrop-blur active:scale-95"
        >
          <span aria-hidden="true">↑</span>
        </button>
      ) : null}
    </main>
  );
}
