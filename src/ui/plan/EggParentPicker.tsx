import { useEffect, useMemo, useState } from 'react';
import type { SpeciesEntry } from '../../domain/types';
import type { EggParentInfo, EggParentsInfo } from '../../shared/eggMatching';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { allNatureNames } from '../../data/catalog';
import { LIST_BODY_MEDALS, LIST_VOICE_MEDALS } from '../../shared/eggStore';
import { bodyMedalIconByLabel, voiceMedalIconByLabel } from '../../domain/petIcons';
import { sortIndividualBonuses } from '../../domain/individualBonuses';
import { GenderMark } from '../GenderMark';
import { groupName } from '../NestPlanCard';
import { PetAvatar } from '../PetAvatar';
import { Button } from '../primitives/Button';
import { ModalSurface } from '../primitives/ModalSurface';
import { NatureChips } from '../primitives/NatureChips';
import { NatureFilterPanel } from '../primitives/NatureFilterPanel';
import { pairCanProduce } from './eggStoreView';
import { PendingParentCard } from './PendingParentCard';

/**
 * 选择亲本弹窗（2026-12-10 用户确认口径）。
 *
 * 只做「从已采集的精灵里挑一对父母」：母本限定同物种（`gameId === egg.eggGameId`），
 * 种公只列与所选母本**有共同蛋组**的精灵（图鉴 `eggGroups` 求交集，与 `eggStoreView`
 * 里的 `shareEggGroup` 同一判据，本文件不引用那个模块，避免把展示模型拉进弹窗）。
 * 换母本后若已选种公与新母本不同组，种公清空，避免留下「配不出的组合」。
 *
 * 选项使用三列紧凑卡（2026-12-13 用户口径）：蛋组 / 性别性格 / dB / 高% / 重% 全部保留，
 * 不再沿用两列宽卡的右侧数值列，避免 108px 列宽把数值截成半截。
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
  /**
   * 待标注批量流的本次待标注蛋：传了就按「能孵化至少一颗本次待标注蛋」过滤
   * 母本 / 种公（AC-B15），并启用 v5 的线上性格面板与精灵卡布局。
   * 不传 = 保留蛋详情里的旧选择亲本行为。
   */
  targetEggs?: readonly WorkflowEgg[];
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
  /** 个体三维（物攻+8 等）：选亲本卡片下方要显示（2026-12-12 用户标注）。 */
  individualBonuses?: readonly { name: string; value: number }[];
  /** 住学院小窝 = 绿窝亲本，可用作筛选条件。 */
  academy?: boolean;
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

/** 分贝 → 声音档（与蛋仓奖牌同一口径）。 */
const voiceLabelOfPicker = (db: number | null | undefined): string =>
  typeof db !== 'number' ? ''
    : db === 100 ? '+100'
      : db === -100 ? '-100'
        : db >= 96 && db < 100 ? '婉转声'
          : db <= -96 && db > -100 ? '粗嗓门' : '';

const VOICE_CHOICES = ['婉转声', '粗嗓门', '+100', '-100'] as const;

/** 候选池的一只 → 三列横向卡；左蛋组/奖牌/头像，右性别性格/数值，底部保留三个个体槽。 */
function PickerPetCard({
  item,
  species,
  active,
  selected,
  statsWide,
}: {
  item: ParentPoolPet;
  species: readonly SpeciesEntry[];
  active: boolean;
  selected: boolean;
  statsWide: boolean;
}) {
  const groups = (species.find((entry) => entry.gameId === item.gameId)?.eggGroups ?? []);
  const bodyIcon = bodyMedalIconByLabel(item.medalBody ?? item.body);
  const voice = typeof item.voiceDb === 'number' ? `${item.voiceDb}dB` : '—';
  const height = typeof item.heightPercent === 'number' ? `高${item.heightPercent}%` : '高—';
  const weight = typeof item.weightPercent === 'number' ? `重${item.weightPercent}%` : '重—';
  const bonuses = sortIndividualBonuses(item.individualBonuses ?? []).slice(0, 3);
  const slots = [0, 1, 2].map((index) => bonuses[index] ? `${bonuses[index].name}+${bonuses[index].value}` : '—');
  const tint = item.gender === '母'
    ? 'border-pink-200 bg-pink-50'
    : item.gender === '公'
      ? 'border-sky-200 bg-sky-50'
      : 'border-slate-200 bg-slate-50';
  return (
    <div
      className={`flex min-w-0 flex-col gap-0.5 rounded-lg border p-1 text-left ${
        active ? 'border-emerald-500 bg-white ring-2 ring-emerald-400' : tint
      }`}
      data-testid="picker-pet-card"
    >
      <div className="flex min-w-0 items-center gap-1">
        <div className="flex min-w-0 flex-[0.95] flex-col items-center gap-0.5">
          <div
            className={`flex min-w-0 flex-wrap items-center gap-0.5 ${statsWide ? 'grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]' : ''}`}
            data-testid="pair-card-header"
            data-stats-wide={statsWide ? 'true' : 'false'}
          >
            {groups.map((groupId) => (
              <span
                key={groupId}
                className="max-w-full truncate rounded bg-sky-100 px-0.5 text-[8px] leading-3 text-sky-800"
                title={groupName(groupId)}
              >
                {groupName(groupId)}
              </span>
            ))}
            {bodyIcon ? <img src={bodyIcon} alt={item.medalBody ?? item.body} title={item.medalBody ?? item.body} className="ml-auto h-3 w-3 shrink-0" /> : null}
          </div>
          <PetAvatar gameId={item.gameId} name={item.name} size={selected ? 40 : 32} />
          <strong className="w-full truncate text-center text-[10px] leading-3 text-slate-800">{parentNameOf(item)}</strong>
        </div>
        <div className="flex min-w-0 flex-1 flex-col items-end gap-0.5">
          <div className="flex min-w-0 items-center gap-0.5 text-[9px] leading-3 text-slate-500">
            <GenderMark gender={item.gender ?? '未知'} />
            <span className="truncate rounded bg-amber-100 px-0.5 font-medium text-amber-900">{knownText(item.nature)}</span>
          </div>
          <div className="grid grid-cols-1 gap-0 text-[8px] leading-[10px] text-slate-500" data-testid="pair-card-stats">
            <span className="whitespace-nowrap">{voice}</span>
            <span className="whitespace-nowrap">{height}</span>
            <span className="whitespace-nowrap">{weight}</span>
          </div>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-0 border-t border-slate-200/70 pt-0.5 text-center text-[8px] leading-3 text-slate-400" data-testid="picker-pet-slots">
        {slots.map((text, index) => <span key={index} className="truncate">{text}</span>)}
      </div>
    </div>
  );
}

export function EggParentPicker({ open, eggGameId, species, pool, targetEggs, onCancel, onConfirm }: EggParentPickerProps) {
  const pendingMode = targetEggs !== undefined;
  const [motherId, setMotherId] = useState<string | null>(null);
  const [fatherId, setFatherId] = useState<string | null>(null);
  /**
   * 2026-12-12 用户标注：候选列表加性格 / 奖牌 / 声音筛选。
   * 三个条件同时生效（交集），每栏各自过滤，互不影响；选中的蛋即使被筛掉也保留选择。
   */
  const [natureFilter, setNatureFilter] = useState('');
  const [medalFilter, setMedalFilter] = useState('');
  const [voiceFilter, setVoiceFilter] = useState('');
  const [pendingNatures, setPendingNatures] = useState<ReadonlySet<string>>(new Set());
  const [pendingBodies, setPendingBodies] = useState<ReadonlySet<string>>(new Set());
  const [pendingVoices, setPendingVoices] = useState<ReadonlySet<string>>(new Set());
  const [pendingShowAll, setPendingShowAll] = useState(false);
  const [pendingFilterOpen, setPendingFilterOpen] = useState<'body' | 'voice' | null>(null);
  const [pendingNotice, setPendingNotice] = useState('');

  // 每次打开都从「没选」开始：上一次取消的半成品不能带进下一次。
  useEffect(() => {
    if (open) {
      setMotherId(null);
      setFatherId(null);
      setNatureFilter('');
      setMedalFilter('');
      setVoiceFilter('');
      setPendingNatures(new Set());
      setPendingBodies(new Set());
      setPendingVoices(new Set());
      setPendingShowAll(false);
      setPendingFilterOpen(null);
      setPendingNotice('');
    }
  }, [open, eggGameId]);

  // 历史返回栈统一由内部 ModalSurface 经 useBackStackEntry 托管，不再手写独立 popstate 监听器。

  const mothers = useMemo(() => {
    if (!pendingMode) return pool.filter((item) => item.gameId === eggGameId && item.gender === '母');
    const targets = targetEggs ?? [];
    return pool.filter((item) => item.gender === '母' && targets.some((egg) =>
      egg.eggGameId === item.gameId
      && pool.some((candidate) =>
        candidate.gender === '公'
        && candidate.id !== item.id
        && pairCanProduce({ mother: item, fathers: [candidate] }, egg, species))));
  }, [pool, eggGameId, species, pendingMode, targetEggs]);
  const mother = motherId ? mothers.find((item) => item.id === motherId) ?? null : null;
  const fathers = useMemo(() => {
    if (!mother) return [];
    if (!pendingMode) {
      return pool.filter((item) => item.gender === '公' && item.id !== mother.id && shareEggGroup(mother.gameId, item.gameId, species));
    }
    return pool.filter((item) => item.gender === '公' && item.id !== mother.id
      && (targetEggs ?? []).some((egg) => pairCanProduce({ mother, fathers: [item] }, egg, species)));
  }, [pool, mother, species, pendingMode, targetEggs]);
  const father = fatherId ? fathers.find((item) => item.id === fatherId) ?? null : null;

  const matchesFilters = (item: ParentPoolPet): boolean =>
    (!natureFilter || knownText(item.nature) === natureFilter)
    && (!medalFilter || (item.medalBody ?? '') === medalFilter)
    && (!voiceFilter || voiceLabelOfPicker(item.voiceDb) === voiceFilter);

  const matchesPendingFilters = (item: ParentPoolPet): boolean => {
    if (pendingNatures.size && !pendingNatures.has(`nature:${knownText(item.nature)}`)) return false;
    if (pendingBodies.size && !pendingBodies.has(item.body ?? '')) return false;
    if (pendingVoices.size && !pendingVoices.has(voiceLabelOfPicker(item.voiceDb))) return false;
    return true;
  };

  const visibleMothers = mothers.filter(pendingMode ? matchesPendingFilters : matchesFilters);
  const visibleFathers = fathers.filter(pendingMode ? matchesPendingFilters : matchesFilters);
  const natureTags = useMemo(
    () => allNatureNames.map((name) => ({ id: `nature:${name}`, kind: 'nature' as const, label: name })),
    [],
  );
  const natureCounts = useMemo(() => {
    const list = mother ? fathers : mothers;
    const counts: Record<string, number> = {};
    for (const tag of natureTags) counts[tag.id] = list.filter((item) => knownText(item.nature) === tag.label).length;
    return counts;
  }, [fathers, mothers, mother, natureTags]);

  const selectMother = (item: ParentPoolPet) => {
    // 再次点击已选中的母本 = 取消选中（联动清种公，2026-12-19）。
    if (motherId === item.id) {
      setMotherId(null);
      setFatherId(null);
      return;
    }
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
      <PickerPetCard item={item} species={species} active={active} selected={false} statsWide />
    </div>
  );

  const selectedCardOf = (
    item: ParentPoolPet,
    label: string,
    testId: string,
    clearTestId: string,
    onClear: () => void,
  ) => (
    <div
      className="flex min-w-0 cursor-pointer flex-col gap-0.5"
      data-testid={testId}
      role="button"
      tabIndex={0}
      aria-label={`取消${label}`}
      onClick={onClear}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onClear();
      }}
    >
      <span className="sr-only">{label}</span>
      <PickerPetCard item={item} species={species} active={false} selected statsWide />
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onClear();
        }}
        data-testid={clearTestId}
        className="w-full rounded bg-slate-100 px-1 py-0.5 text-[9px] font-medium text-slate-500"
      >
        清除
      </button>
    </div>
  );

  if (pendingMode) {
    const targetCount = targetEggs?.length ?? 0;
    const list = mother ? visibleFathers : visibleMothers;
    const baseList = mother ? fathers : mothers;
    const hasPendingFilter = pendingNatures.size > 0 || pendingBodies.size > 0 || pendingVoices.size > 0;
    const togglePendingValue = (
      current: ReadonlySet<string>,
      update: (next: ReadonlySet<string>) => void,
      value: string,
    ) => {
      const next = new Set(current);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      update(next);
    };
    const optionButton = (value: string, current: ReadonlySet<string>, update: (next: ReadonlySet<string>) => void) => (
      <button
        key={value}
        type="button"
        aria-pressed={current.has(value)}
        onClick={() => togglePendingValue(current, update, value)}
        className={`min-h-[28px] rounded-md border px-2 text-[10px] ${
          current.has(value) ? 'border-emerald-500 bg-emerald-50 font-semibold text-emerald-700' : 'border-slate-200 bg-white text-slate-500'
        }`}
      >
        {value}
      </button>
    );
    const selectedPending = (item: ParentPoolPet, role: '母本' | '种公', testId: string, clearId: string, onClear: () => void) => (
      <div
        className="flex min-w-0 cursor-pointer flex-col gap-1"
        data-testid={testId}
        role="button"
        tabIndex={0}
        aria-label={`取消已选${role}`}
        onClick={onClear}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          onClear();
        }}
      >
        <div className="rounded-xl ring-2 ring-emerald-500">
          <PendingParentCard pet={item} role={role} species={species} />
        </div>
        <button
          type="button"
          className="self-start text-[10px] text-rose-500"
          data-testid={clearId}
          onClick={(event) => {
            event.stopPropagation();
            onClear();
          }}
        >
          清除
        </button>
      </div>
    );
    return (
      <ModalSurface
        open={open}
        title="选择亲本"
        size="xl"
        fullScreen
        closeLabel="取消"
        testId="pending-parent-picker"
        onClose={onCancel}
        footer={(
          <div className="flex items-center justify-end gap-2">
            <Button size="md" variant="secondary" data-testid="pending-picker-close" onClick={onCancel}>关闭</Button>
            <Button
              size="md"
              variant="danger"
              data-testid="pending-confirm-pair"
              style={{ backgroundColor: '#e11d48', borderColor: '#e11d48', color: '#fff' }}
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
        <div className="flex min-h-0 flex-col gap-2 text-sm" data-testid="pending-parent-picker-body">
          <div className="grid grid-cols-2 items-start gap-2 px-3 pt-3">
            <div className="min-w-0" data-testid="pending-picked-mother">
              <div className="mb-1 text-[10px] font-semibold text-slate-500">母本 ♀</div>
              {mother ? (
                <div
                  className="flex min-w-0 cursor-pointer flex-col gap-1"
                  data-testid="pending-selected-mother-card"
                  role="button"
                  tabIndex={0}
                  aria-label="取消已选母本"
                  onClick={() => { setMotherId(null); setFatherId(null); }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    setMotherId(null);
                    setFatherId(null);
                  }}
                >
                  <div className="rounded-xl ring-2 ring-emerald-500">
                    <PendingParentCard pet={mother} role="母本" species={species} />
                  </div>
                  <button type="button" className="self-start text-[10px] text-rose-500" data-testid="pending-clear-mother" onClick={(event) => { event.stopPropagation(); setMotherId(null); setFatherId(null); }}>
                    清除
                  </button>
                </div>
              ) : (
                <div className="flex min-h-[121px] flex-col justify-center gap-1 rounded-xl border border-dashed border-pink-200 bg-pink-50/50 p-2 text-pink-800" data-testid="pending-mother-empty">
                  <div className="text-xs font-semibold">母本 ♀</div>
                  <div className="text-[10px] leading-4">从下方候选里点一只本号同物种的母本。</div>
                  <div className="text-[10px] leading-4 opacity-70">选好后，种公位才会列出可配的种公。</div>
                </div>
              )}
            </div>
            <div className="min-w-0" data-testid="pending-picked-father">
              <div className="mb-1 text-[10px] font-semibold text-slate-500">种公 ♂</div>
              {father ? (
                selectedPending(father, '种公', 'pending-selected-father-card', 'pending-clear-father', () => setFatherId(null))
              ) : !mother ? (
                <div
                  role="button"
                  tabIndex={0}
                  data-testid="pending-stud-empty"
                  onClick={() => setPendingNotice('先选母本：种公按母本共同蛋组匹配，选好母本后才能选')}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setPendingNotice('先选母本：种公按母本共同蛋组匹配，选好母本后才能选');
                    }
                  }}
                  className="flex min-h-[121px] flex-col justify-center gap-1 rounded-xl border border-dashed border-sky-200 bg-sky-50/50 p-2 text-sky-900"
                >
                  <div className="text-xs font-semibold">先选母本</div>
                  <div className="text-[10px] leading-4">种公按「与母本共蛋组」匹配；还没选母本时没有可配对象，所以这里现在点不了。</div>
                  <div className="text-[10px] leading-4 opacity-70">选好母本后，这里和下方会自动列出可配种公。</div>
                </div>
              ) : (
                <div className="flex min-h-[121px] flex-col justify-center gap-1 rounded-xl border border-dashed border-sky-200 bg-sky-50/40 p-2 text-slate-600" data-testid="pending-stud-pending">
                  <div className="text-xs font-semibold text-sky-900">选种公 ♂</div>
                  <div className="text-[10px] leading-4">从下方同蛋组种公里点一只，或点「清除」重选母本。</div>
                </div>
              )}
            </div>
          </div>
          <div className="border-b border-slate-200 px-3 pb-2">
            <NatureFilterPanel
              tags={natureTags}
              counts={natureCounts}
              selected={new Set([...pendingNatures])}
              onToggle={(tagId) => {
                const next = new Set(pendingNatures);
                if (next.has(tagId)) next.delete(tagId);
                else next.add(tagId);
                setPendingNatures(next);
              }}
              onToggleMany={(tagsToToggle) => {
                const next = new Set(pendingNatures);
                const allOn = tagsToToggle.every((tag) => next.has(tag.id));
                for (const tag of tagsToToggle) {
                  if (allOn) next.delete(tag.id);
                  else next.add(tag.id);
                }
                setPendingNatures(next);
              }}
              onClear={() => setPendingNatures(new Set())}
              showAll={pendingShowAll}
              onShowAllChange={setPendingShowAll}
              testId="pending-nature-panel"
            />
            <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="pending-picker-filters">
              <span className="text-[10px] text-slate-400">筛选</span>
              <button
                type="button"
                aria-expanded={pendingFilterOpen === 'body'}
                data-testid="pending-filter-body"
                onClick={() => setPendingFilterOpen((current) => (current === 'body' ? null : 'body'))}
                className={`rounded-xl border px-2 py-1.5 text-xs ${pendingBodies.size ? 'border-emerald-500 bg-emerald-50 font-semibold text-emerald-700' : 'border-slate-200 bg-white text-slate-600'}`}
              >
                体型 {pendingBodies.size ? pendingBodies.size : '▾'}
              </button>
              <button
                type="button"
                aria-expanded={pendingFilterOpen === 'voice'}
                data-testid="pending-filter-voice"
                onClick={() => setPendingFilterOpen((current) => (current === 'voice' ? null : 'voice'))}
                className={`rounded-xl border px-2 py-1.5 text-xs ${pendingVoices.size ? 'border-emerald-500 bg-emerald-50 font-semibold text-emerald-700' : 'border-slate-200 bg-white text-slate-600'}`}
              >
                声音 {pendingVoices.size ? pendingVoices.size : '▾'}
              </button>
              <span className="ml-auto text-[10px] text-slate-400" data-testid="pending-picker-scope">
                {mother ? '种公：仅本号 · 与母本共蛋组' : '母本：仅本号 · 与蛋同物种'}
              </span>
            </div>
            {pendingFilterOpen === 'body' ? (
              <div className="mt-1 flex flex-wrap gap-1" data-testid="pending-filter-body-options">
                {LIST_BODY_MEDALS.map((value) => optionButton(value, pendingBodies, setPendingBodies))}
              </div>
            ) : null}
            {pendingFilterOpen === 'voice' ? (
              <div className="mt-1 flex flex-wrap gap-1" data-testid="pending-filter-voice-options">
                {LIST_VOICE_MEDALS.map((value) => optionButton(value, pendingVoices, setPendingVoices))}
              </div>
            ) : null}
            {hasPendingFilter ? (
              <button
                type="button"
                data-testid="pending-filter-reset"
                onClick={() => { setPendingNatures(new Set()); setPendingBodies(new Set()); setPendingVoices(new Set()); }}
                className="mt-1 rounded px-1 text-[10px] text-slate-500 underline"
              >
                清除筛选
              </button>
            ) : null}
            {pendingNotice ? <p role="status" data-testid="pending-picker-notice" className="mt-1 text-[10px] text-slate-500">{pendingNotice}</p> : null}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2" data-testid="pending-parent-list">
            {list.length ? (
              <div className="grid grid-cols-2 items-start gap-1.5" data-testid="pending-parent-grid">
                {list.map((item) => (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    data-testid="pending-parent-option"
                    data-parent-id={item.id}
                    aria-pressed={item.id === (mother ? fatherId : motherId)}
                    onClick={() => {
                      setPendingFilterOpen(null);
                      if (!mother) selectMother(item);
                      else setFatherId((current) => (current === item.id ? null : item.id));
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return;
                      event.preventDefault();
                      if (!mother) selectMother(item);
                      else setFatherId((current) => (current === item.id ? null : item.id));
                    }}
                    className={`min-w-0 rounded-xl text-left ${item.id === (mother ? fatherId : motherId) ? 'ring-2 ring-emerald-400' : ''}`}
                  >
                    <PendingParentCard pet={item} role={mother ? '种公' : '母本'} species={species} />
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-slate-200 p-3 text-center text-[11px] leading-relaxed text-slate-500" data-testid={mother ? 'pending-father-empty' : 'pending-mother-empty-list'}>
                {baseList.length === 0
                  ? (targetCount && mother ? '这个号里没有能孵出本次待标注蛋的种公' : '这个号里没有符合条件的精灵')
                  : '当前筛选下没有可选项，点上面的「清除筛选」恢复'}
              </p>
            )}
          </div>
        </div>
      </ModalSurface>
    );
  }

  return (
    <ModalSurface
      open={open}
      title="选择亲本"
      size="lg"
      testId="egg-parent-picker"
      onClose={onCancel}
      footer={(
        <div className="flex items-center gap-2">
          <Button size="md" variant="secondary" className="flex-1" data-testid="picker-cancel" onClick={onCancel}>取消</Button>
          <Button
            size="md"
            className="flex-[2]"
            data-testid="picker-confirm"
            disabled={!mother || !father}
            onClick={() => {
              if (!mother || !father) return;
              onConfirm({ mother, fathers: [father] });
            }}
          >
            保存
          </Button>
        </div>
      )}
    >
      <div className="flex min-h-0 flex-col gap-2 p-3 text-sm">
        {/* 2026-12-13 用户口径：上方配对卡，下方单列候选精灵；不再左右两栏。 */}
        <div className="grid min-h-0 grid-cols-2 items-start gap-1" data-testid="picker-selected-pair">
          {mother ? selectedCardOf(mother, '已选母本', 'picker-selected-mother', 'picker-clear-mother', () => {
            setMotherId(null);
            setFatherId(null);
          }) : (
            <div className="rounded-xl border border-dashed border-pink-200 bg-pink-50/40 px-3 py-2 text-[11px] text-pink-700" data-testid="picker-selected-mother-empty">
              先选母本
            </div>
          )}
          {father ? selectedCardOf(father, '已选种公', 'picker-selected-father', 'picker-clear-father', () => setFatherId(null)) : (
            <div className="rounded-xl border border-dashed border-sky-200 bg-sky-50/40 px-3 py-2 text-[11px] text-sky-700" data-testid="picker-selected-father-empty">
              选好母本后自动匹配
            </div>
          )}
        </div>
        {/* 2026-12-12 用户标注：候选列表加 性格 / 奖牌 / 声音 筛选 */}
        <div className="flex flex-col gap-1" data-testid="picker-filters">
          <div data-testid="picker-nature-filter">
            <NatureChips
              testIdPrefix="picker-nature"
              value={natureFilter ? [natureFilter] : []}
              onToggle={(nature) => setNatureFilter((current) => (current === nature ? '' : nature))}
            />
          </div>
          {/* 2026-12-12 用户标注：奖牌条件用奖牌图标，体型 / 声音分两行；另补绿窝条件 */}
          <div className="flex flex-col gap-1" data-testid="picker-filter-medals">
            <div className="flex flex-wrap items-center gap-1" data-testid="picker-filter-body-row">
              <span className="w-6 shrink-0 text-[9px] text-slate-400">体型</span>
              {LIST_BODY_MEDALS.map((value) => {
                const icon = bodyMedalIconByLabel(value);
                const active = medalFilter === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-label={value}
                    aria-pressed={active}
                    title={value}
                    onClick={() => setMedalFilter((current) => (current === value ? '' : value))}
                    data-testid={`picker-filter-body-${value}`}
                    className={`flex size-9 items-center justify-center rounded border ${active ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200 bg-white'}`}
                  >
                    {icon ? <img src={icon} alt={value} className="size-6 object-contain" /> : <span className="text-[10px] text-slate-500">{value}</span>}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-1" data-testid="picker-filter-voice-row">
              <span className="w-6 shrink-0 text-[9px] text-slate-400">声音</span>
              {VOICE_CHOICES.map((value) => {
                const icon = voiceMedalIconByLabel(value);
                const active = voiceFilter === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-label={value}
                    aria-pressed={active}
                    title={value}
                    onClick={() => setVoiceFilter((current) => (current === value ? '' : value))}
                    data-testid={`picker-filter-voice-${value}`}
                    className={`flex size-9 items-center justify-center rounded border ${active ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200 bg-white'}`}
                  >
                    {icon ? <img src={icon} alt={value} className="size-6 object-contain" /> : <span className="text-[10px] text-slate-500">{value}</span>}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-1" data-testid="picker-filter-extra-row">
              {natureFilter || medalFilter || voiceFilter ? (
                <button
                  type="button"
                  data-testid="picker-filter-reset"
                  onClick={() => { setNatureFilter(''); setMedalFilter(''); setVoiceFilter(''); }}
                  className="min-h-[32px] rounded-lg px-1.5 text-[11px] text-slate-500 underline"
                >
                  清除筛选
                </button>
              ) : null}
            </div>
          </div>
        </div>
        {/** 2026-12-13：候选三列；母本未选时列母本，选完母本后列同蛋组种公。 */}
        <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain" data-testid={mother ? 'picker-father-list' : 'picker-mother-list'}>
          {!mother ? (
            visibleMothers.length ? (
              <div className="grid grid-cols-3 items-start gap-1">
                {visibleMothers.map((item) => optionOf(item, item.id === motherId, 'picker-mother-option', selectMother))}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-slate-200 p-2 text-[10px] text-slate-400" data-testid="picker-mother-empty">
                {mothers.length ? '没有符合筛选的母本' : '这个号里没有该物种的母本 · 去「收集」确认公母标注'}
              </p>
            )
          ) : visibleFathers.length ? (
            <div className="grid grid-cols-3 items-start gap-1">
              {visibleFathers.map((item) => optionOf(item, item.id === fatherId, 'picker-father-option', (picked) => setFatherId((current) => (current === picked.id ? null : picked.id))))}
            </div>
          ) : (
            <>
              {fathers.length ? (
                <p data-testid="picker-father-filtered-empty" className="rounded-lg border border-dashed border-slate-200 p-2 text-[10px] text-slate-400">
                  没有符合筛选的种公
                </p>
              ) : (
                <p data-testid="picker-father-empty" className="rounded-lg border border-dashed border-slate-200 p-2 text-[10px] text-slate-400">
                  选好母本后自动匹配
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </ModalSurface>
  );
}
