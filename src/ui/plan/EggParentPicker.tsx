import { useEffect, useMemo, useState } from 'react';
import type { SpeciesEntry } from '../../domain/types';
import type { PetTag } from '../../domain/petFilters';
import { allNatureNames } from '../../data/catalog';
import type { EggParentInfo, EggParentsInfo } from '../../shared/eggMatching';
import { PairingPetCard, type PairCardPet } from '../NestPlanCard';
import { Button } from '../primitives/Button';
import { FilterOptionRow } from '../primitives/FilterOptionRow';
import { ModalSurface } from '../primitives/ModalSurface';
import { NatureFilterPanel } from '../primitives/NatureFilterPanel';

/**
 * 选择亲本弹窗（2026-12-10 用户确认口径）。
 *
 * 只做「从已采集的精灵里挑一对父母」：母本限定同物种（`gameId === egg.eggGameId`），
 * 种公只列与所选母本**有共同蛋组**的精灵（图鉴 `eggGroups` 求交集，与 `eggStoreView`
 * 里的 `shareEggGroup` 同一判据，本文件不引用那个模块，避免把展示模型拉进弹窗）。
 * 换母本后若已选种公与新母本不同组，种公清空，避免留下「配不出的组合」。
 *
 * 选项就是家园页那套精灵卡（`PairingPetCard`，2026-12-10 用户口径）：
 * 一张一行、撑满宽度；名字 / 性格 / 分贝 / 身高 / 体重 / 奖牌都在卡上，不再另写一行摘要。
 *
 * 结果只回给调用方，落库由页面决定（详情弹窗里先记内存，点「完成」才写）。
 */
export interface EggParentPickerProps {
  open: boolean;
  /** 待标注蛋的物种：母本只从这里开始选。 */
  eggGameId: number;
  species: readonly SpeciesEntry[];
  /** 已采集到的精灵池（父 / 母都从这里挑）。 */
  pool: readonly ParentPoolPet[];
  onCancel: () => void;
  onConfirm: (parents: EggParentsInfo) => void;
}

/**
 * 「选择亲本」候选池里的一只精灵（2026-12-10 用户口径）。
 *
 * 在 `EggParentInfo` 的基础上补齐家园精灵卡（`PairingPetCard`）要展示的个体字段；
 * 旧调用方（生蛋记录的父母、手工标注）只有基础字段时，这些都按缺省处理。
 */
export interface ParentPoolPet extends EggParentInfo {
  /** 性别：缺省按「未知」展示。 */
  gender?: '公' | '母' | '未知';
  voiceDb?: number | null;
  medalBody?: string | null;
  heightPercent?: number | null;
  weightPercent?: number | null;
}

const eggGroupsOf = (gameId: number, species: readonly SpeciesEntry[]): number[] =>
  species.find((entry) => entry.gameId === gameId)?.eggGroups ?? [];

function shareEggGroup(motherGameId: number, fatherGameId: number, species: readonly SpeciesEntry[]): boolean {
  const mother = eggGroupsOf(motherGameId, species);
  const father = eggGroupsOf(fatherGameId, species);
  return mother.length > 0 && father.length > 0 && mother.some((group) => father.includes(group));
}

/** 拿不到的数据写「未知」，不猜。 */
const knownText = (value: string | undefined): string => {
  if (typeof value !== 'string') return '未知';
  const trimmed = value.trim();
  return trimmed && trimmed !== 'unknown' ? trimmed : '未知';
};

const parentNameOf = (item: EggParentInfo): string => item.name.trim() || `精灵 ${item.id}`;

/** 这个号已收齐哪些蛋组：选择亲本弹窗不参与收集度，固定空集合（模块级，别每次 render 新建）。 */
const NO_COLLECTED_GROUPS: ReadonlySet<number> = new Set();

/** 候选池的一只 → 家园精灵卡的数据（id 当 key，缺省性别「未知」）。 */
const cardOf = (item: ParentPoolPet): PairCardPet => ({
  key: item.id,
  gameId: item.gameId,
  name: parentNameOf(item),
  gender: item.gender ?? '未知',
  nature: knownText(item.nature),
  voiceDb: item.voiceDb ?? null,
  medalBody: item.medalBody ?? null,
  heightPercent: item.heightPercent ?? null,
  weightPercent: item.weightPercent ?? null,
});

export function EggParentPicker({ open, eggGameId, species, pool, onCancel, onConfirm }: EggParentPickerProps) {
  const [motherId, setMotherId] = useState<string | null>(null);
  const [fatherId, setFatherId] = useState<string | null>(null);
  const [perfectOnly, setPerfectOnly] = useState(true);
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const [selectedNatures, setSelectedNatures] = useState<ReadonlySet<string>>(new Set());
  const [selectedVoices, setSelectedVoices] = useState<ReadonlySet<string>>(new Set());
  const [selectedBodies, setSelectedBodies] = useState<ReadonlySet<string>>(new Set());
  const [showAllNatures, setShowAllNatures] = useState(false);
  const [query, setQuery] = useState('');

  // 每次打开都从「没选」开始：上一次取消的半成品不能带进下一次。
  useEffect(() => {
    if (open) {
      setMotherId(null);
      setFatherId(null);
      setPerfectOnly(true);
      setMoreFiltersOpen(false);
      setSelectedNatures(new Set());
      setSelectedVoices(new Set());
      setSelectedBodies(new Set());
      setShowAllNatures(false);
      setQuery('');
    }
  }, [open, eggGameId]);

  const natureTags = useMemo(
    () => allNatureNames.map((name): PetTag => ({ id: `nature:${name}`, kind: 'nature', label: name })),
    [],
  );
  const voiceTags = useMemo(
    () => ['+100', '-100', '婉转声', '粗嗓门'].map((label): PetTag => ({ id: `voice:${label}`, kind: 'voice', label })),
    [],
  );
  const bodyTags = useMemo(
    () => ['大块头', '小不点', '满体重', '零体重'].map((label): PetTag => ({ id: `body:${label}`, kind: 'body', label })),
    [],
  );
  const counts = useMemo(() => {
    const result: Record<string, number> = {};
    for (const nature of allNatureNames) {
      result[`nature:${nature}`] = pool.filter((item) => item.nature === nature).length;
    }
    return result;
  }, [pool]);
  const filteredPool = useMemo(() => {
    const keyword = query.trim();
    return pool.filter((item) => {
      if (perfectOnly && (item.heightPercent !== 100 || item.weightPercent !== 100)) return false;
      if (selectedNatures.size > 0 && !selectedNatures.has(`nature:${item.nature}`)) return false;
      if (selectedVoices.size > 0 && !selectedVoices.has(`voice:${item.voice}`)) return false;
      if (selectedBodies.size > 0 && !selectedBodies.has(`body:${item.medalBody ?? item.body}`)) return false;
      if (keyword && !item.name.toLocaleLowerCase().includes(keyword.toLocaleLowerCase())) return false;
      return true;
    });
  }, [pool, perfectOnly, selectedNatures, selectedVoices, selectedBodies, query]);

  const toggleMany = (
    tags: readonly PetTag[],
    setter: (next: ReadonlySet<string>) => void,
    selected: ReadonlySet<string>,
  ) => {
    const allOn = tags.every((tag) => selected.has(tag.id));
    const next = new Set(selected);
    for (const tag of tags) {
      if (allOn) next.delete(tag.id);
      else next.add(tag.id);
    }
    setter(next);
  };
  const filterCount = selectedNatures.size + selectedVoices.size + selectedBodies.size;
  const filtersActive = perfectOnly || filterCount > 0 || query.trim().length > 0;
  const mothers = useMemo(
    () => filteredPool.filter((item) => item.gameId === eggGameId && item.gender === '母'),
    [filteredPool, eggGameId],
  );
  const mother = motherId ? mothers.find((item) => item.id === motherId) ?? null : null;
  const fathers = useMemo(
    () => (mother
      ? filteredPool.filter((item) => item.gender === '公' && item.id !== mother.id && shareEggGroup(mother.gameId, item.gameId, species))
      : []),
    [filteredPool, mother, species],
  );
  const father = fatherId ? fathers.find((item) => item.id === fatherId) ?? null : null;

  const selectMother = (item: ParentPoolPet) => {
    setMotherId(item.id);
    // 换母本：已选种公与新母本不同组（或就是同一只 / 已不是公）→ 清空种公。
    if (fatherId) {
      const current = pool.find((candidate) => candidate.id === fatherId);
      if (!current || current.gender !== '公' || current.id === item.id || !shareEggGroup(item.gameId, current.gameId, species)) setFatherId(null);
    }
  };

  /** 一个选项：外层按钮保留 testid / 选中态，里面直接是家园精灵卡（一张一行、撑满）。 */
  const optionOf = (
    item: ParentPoolPet,
    active: boolean,
    testId: 'picker-mother-option' | 'picker-father-option',
    onPick: (item: ParentPoolPet) => void,
  ) => (
    <div
      key={item.id}
      role="button"
      tabIndex={0}
      data-testid={testId}
      data-parent-id={item.id}
      aria-pressed={active}
      onClick={() => onPick(item)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onPick(item);
        }
      }}
      className={`w-full min-w-0 rounded-xl text-left${active ? ' ring-2 ring-emerald-500' : ''}`}
    >
      <PairingPetCard pet={cardOf(item)} collectedGroupIds={NO_COLLECTED_GROUPS} statsWide />
    </div>
  );

  return (
    <ModalSurface
      open={open}
      title="选择亲本"
      size="lg"
      testId="egg-parent-picker"
      onClose={onCancel}
      footer={(
        <div className="flex justify-center gap-1.5">
          <Button size="sm" variant="secondary" onClick={onCancel}>取消</Button>
          <Button
            size="sm"
            data-testid="picker-confirm"
            disabled={!mother || !father}
            onClick={() => {
              if (!mother || !father) return;
              onConfirm({ mother, fathers: [father] });
            }}
          >
            确认这对父母
          </Button>
        </div>
      )}
    >
      <div className="flex flex-col gap-2 p-3 text-sm">
        <div className="flex min-w-0 items-center gap-1" data-testid="parent-picker-filters">
          <label className="flex shrink-0 items-center gap-1 whitespace-nowrap text-[10px] text-slate-600">
            <input
              type="checkbox"
              checked={perfectOnly}
              onChange={(event) => setPerfectOnly(event.target.checked)}
              data-testid="parent-perfect-only"
              className="size-3 accent-emerald-600"
            />
            只看满分
          </label>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索精灵名"
            aria-label="搜索精灵名"
            data-testid="parent-search"
            className="min-h-[28px] min-w-0 flex-1 rounded-md border border-slate-200 px-1.5 text-[10px] text-slate-700"
          />
          <button
            type="button"
            aria-expanded={moreFiltersOpen}
            onClick={() => setMoreFiltersOpen((open) => !open)}
            data-testid="parent-filters-toggle"
            className={`min-h-[28px] shrink-0 rounded-md border px-2 text-[10px] font-medium ${
              moreFiltersOpen || filterCount > 0
                ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
          >
            筛选{filterCount > 0 ? `（${filterCount}）` : ''}
          </button>
        </div>
        {moreFiltersOpen ? (
          <div className="max-h-[42vh] space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/70 p-1.5" data-testid="parent-filters-more">
            <NatureFilterPanel
              tags={natureTags}
              counts={counts}
              selected={selectedNatures}
              onToggle={(id) => setSelectedNatures((current) => {
                const next = new Set(current);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })}
              onToggleMany={(tags) => toggleMany(tags, setSelectedNatures, selectedNatures)}
              onClear={() => setSelectedNatures(new Set())}
              showAll={showAllNatures}
              onShowAllChange={setShowAllNatures}
              testId="parent-nature-filter"
            />
            <FilterOptionRow
              kind="voice"
              label="声音:"
              tags={voiceTags}
              selected={selectedVoices}
              counts={{}}
              onToggle={(id) => setSelectedVoices((current) => {
                const next = new Set(current);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })}
              onClear={() => setSelectedVoices(new Set())}
              testIdPrefix="parent-voice"
              compact
              disableZeroCount={false}
            />
            <FilterOptionRow
              kind="body"
              label="体型:"
              tags={bodyTags}
              selected={selectedBodies}
              counts={{}}
              onToggle={(id) => setSelectedBodies((current) => {
                const next = new Set(current);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })}
              onClear={() => setSelectedBodies(new Set())}
              testIdPrefix="parent-body"
              compact
              disableZeroCount={false}
            />
          </div>
        ) : null}
        <div className="grid grid-cols-2 items-stretch gap-2">
          <section data-testid="picker-mother-section" className="flex h-full min-w-0 flex-col gap-1.5">
            <h3 className="text-[10px] font-semibold text-slate-600">母本</h3>
            {mothers.length ? (
              <div className="flex flex-col gap-1.5">
                {mothers.map((item) => optionOf(item, item.id === motherId, 'picker-mother-option', selectMother))}
              </div>
            ) : (
              <p data-testid="picker-mother-empty" className="rounded-lg border border-dashed border-slate-200 p-2 text-[10px] text-slate-400">
                {filtersActive ? '当前筛选下没有母本' : '这个号里没有该物种的母本 · 去「收集」确认公母标注'}
              </p>
            )}
          </section>
          <section data-testid="picker-father-section" className="flex h-full min-w-0 flex-col gap-1.5 border-l border-slate-400 pl-2">
            <h3 className="text-[10px] font-semibold text-slate-600">种公</h3>
            {mother && fathers.length ? (
              <div className="flex flex-col gap-1.5">
                {fathers.map((item) => optionOf(item, item.id === fatherId, 'picker-father-option', (picked) => setFatherId(picked.id)))}
              </div>
            ) : null}
            {mother && !fathers.length ? (
              <p data-testid="picker-father-empty" className="rounded-lg border border-dashed border-slate-200 p-2 text-[10px] text-slate-400">
                {filtersActive ? '当前筛选下没有公本' : '这个号里没有同蛋组的公本 · 去「收集」确认公母标注'}
              </p>
            ) : null}
          </section>
        </div>
      </div>
    </ModalSurface>
  );
}
