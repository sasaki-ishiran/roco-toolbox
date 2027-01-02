import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CoverageSlot } from '../domain/studCoverage';
import type { MotherCriteria } from '../domain/motherCriteria';
import { eggGroupNames, species } from '../data/catalog';
import { boxNumberFromPet, formatBoxPosition } from './boxPosition';
import { createNaturesResolver, type NatureOverrides } from '../domain/recommendedNatures';
import { speciesDisplayName } from '../domain/speciesName';
import {
  gradeLabel,
  type TargetGrade,
  type TargetMode,
} from '../domain/petFilters';
import {
  SHINY_GROUPS,
  buildShinyStudPlans,
  buildShinyPlans,
  evaluateShinyPair,
  meetsShinyTarget,
  SHINY_EIGHT_NATURES,
  isShinyCapableSpecies,
  isTrueShinyPet,
  mainNatureChance,
  qualityScore,
  buildShinyFallbackPlans,
  shinyPlansForView,
  analyzeShinyMotherLineages,
  withPlanStud,
  type ShinyPairEvaluation,
  type ShinyPairGroup,
  type ShinyPanelFocus,
  type ShinyPairState,
  type ShinyPlan,
  type ShinyTargetScope,
} from '../domain/shinyCollection';
import { isBreedableGroup } from '../domain/eggs';
import { shinyLineageKey } from '../domain/shinyIdentity';
import type { OwnedPet } from '../domain/types';
import { initialSuggestionPageSize, LazySentinel, MotherCardHead, NestLayoutTabs, PairingPetCard, type PairCardPet } from './NestPlanCard';
import { PetAvatar } from './PetAvatar';
import { useNatureOverrides } from './natureOverrideStore';
import { buildPriorityStuds, priorityStudRank } from '../domain/studPriority';

export interface ShinyNestPanelProps {
  /** 当前选中账号的宠物；组件内部仍按单账号出方案（同一只种公可配多母，只提醒不拦截）。 */
  owned: readonly OwnedPet[];
  accounts?: readonly string[];
  collectedGroupIdsByAccount?: ReadonlyMap<string, ReadonlySet<number>>;
  /** 目标旁勾选「异色」：只展示能出异色蛋的配对（双方普通、异色率 0% 的形态不展示）。 */
  shinyTarget?: boolean;
  /** 当前看板目标模式（单牌 / 双牌 / 满分双牌）；不传时保持旧版「任一双满分/双牌」口径。 */
  mode?: TargetMode;
  /** 当前选中的条件奖牌；与 mode 一起传入后，异色路线按该目标的方向与阈值计算。 */
  targetGrade?: TargetGrade | null;
  /**
   * 并入看板后的视角：
   * - studs：种公推荐，只留能直接达成或可迭代到当前目标的路线（缺锚点的不算推荐）；
   * - mothers：母本缺口，已达成的路线不再算缺口，只留还要迭代 / 冲满分 / 缺锚点的母本线。
   */
  focus?: ShinyPanelFocus;
  /** 复用普通面板的账号格：由外层传入当前账号。 */
  account?: string | null;
  /** 复用普通面板的一公一母 / 一公二母页签。 */
  coverageSlots?: readonly CoverageSlot[];
  motherCriteria?: MotherCriteria;
  listHost?: HTMLElement | null;
  cardsOnly?: boolean;
  onLayoutChange?: (next: 'high' | 'duo') => void;
  layoutTab?: 'all' | 'high' | 'duo';
}

type SortKey = 'smart' | 'quality' | 'nature';

interface ShinyUnit {
  kind: 'single' | 'duo';
  key: string;
  plans: ShinyPlan[];
}

interface SwapCandidate {
  pet: OwnedPet;
  petKey: string;
  worstState: number;
  minHit: number;
  sumHit: number;
}

const EMPTY_GROUPS: ReadonlySet<number> = new Set<number>();
const SHINY_SPECIES_BY_GAME_ID = new Map(species.map((entry) => [entry.gameId, entry]));
const isTrueShiny = (pet: OwnedPet): boolean => isTrueShinyPet(pet, SHINY_SPECIES_BY_GAME_ID);
/** 母本准入：该个体所属物种登记了可异色形态（查不到物种 / 无形态一律不算）。种公不再要求此项。 */
const isCapablePet = (pet: OwnedPet): boolean => {
  const base = SHINY_SPECIES_BY_GAME_ID.get(pet.gameId);
  return base != null && isShinyCapableSpecies(base);
};
const STATE_RANK: Record<ShinyPairState, number> = { done: 0, double: 1, iter: 2, gap: 3 };
const PAIR_COLORS = ['#7c3aed', '#d97706', '#0d9488', '#65a30d', '#4f46e5', '#c026d3', '#e11d48', '#0891b2'];
const EMPTY_GROUPS_BY_ACCOUNT: ReadonlyMap<string, ReadonlySet<number>> = new Map();

function petKeyOf(pet: OwnedPet, fallbackIndex = 0): string {
  return (
    pet.captureId ??
    `${pet.account}:${pet.gameId}:${pet.boxGroup ?? ''}:${pet.boxNumber ?? ''}:${pet.slotOrder ?? fallbackIndex}`
  );
}

function pairCardPet(pet: OwnedPet, index = 0): PairCardPet {
  const entry = SHINY_SPECIES_BY_GAME_ID.get(pet.gameId);
  // 有形态的用户展示完整形态名（加油蟹_单只海葵的样子）；无形态的沿用个体名（测试夹具/普通物种）。
  const name =
    entry && (entry.form || entry.officialName) ? speciesDisplayName(entry, pet.name) : pet.name;
  return {
    key: petKeyOf(pet, index),
    gameId: pet.gameId,
    name,
    fullName: name,
    gender: pet.gender,
    nature: pet.nature,
    voiceDb: pet.voiceDb,
    medalBody: pet.medalBody,
    heightPercent: pet.heightPercent,
    weightPercent: pet.weightPercent,
    individualBonuses: pet.individualBonuses,
    // 盒位统一走 boxPosition：`N盒N行N列`（无盒号→盒外精灵），不再写「盒子01 第3位」。
    box: formatBoxPosition(boxNumberFromPet(pet), pet.slotOrder),
  };
}

/**
 * Rust 桥以 JSON.stringify 序列化入参，会无条件读取背包精灵的每个展示属性。
 * 异色方案计算并不使用身高百分位，桥接入参剔除该字段，避免尚未渲染的亲本被读取。
 */
function bridgeOwnedPet(pet: OwnedPet): OwnedPet {
  const {
    account, gameId, name, form, gender, nature, voiceDb, medalBody, isShiny,
    weightPercent, captureId, individualBonuses, boxGroup, boxNumber, slotOrder,
  } = pet;
  return {
    account, gameId, name, form, gender, nature, voiceDb, medalBody, isShiny,
    weightPercent, captureId, individualBonuses, boxGroup, boxNumber, slotOrder,
  };
}

/** 桥返回的亲本是普通 JSON 副本；回绑到原背包对象，使卡片只读取实际展示的亲本。 */
function rebindPlanPets(plans: readonly ShinyPlan[], owned: readonly OwnedPet[]): ShinyPlan[] {
  const byKey = new Map<string, OwnedPet>();
  owned.forEach((pet, index) => byKey.set(petKeyOf(pet, index), pet));
  return plans.map((plan) => {
    const mother = byKey.get(plan.motherKey) ?? byKey.get(petKeyOf(plan.mother)) ?? plan.mother;
    const stud = byKey.get(plan.studKey) ?? byKey.get(petKeyOf(plan.stud)) ?? plan.stud;
    if (mother === plan.mother && stud === plan.stud) return plan;
    return {
      ...plan,
      mother,
      stud,
      alternatives: plan.alternatives.map((pet) => byKey.get(petKeyOf(pet)) ?? pet),
    };
  });
}

const GROUP_RANK: Record<ShinyPairGroup, number> = { double: 0, single: 1, form: 2 };

function comparePlans(a: ShinyPlan, b: ShinyPlan, sort: SortKey): number {
  const stateDiff = STATE_RANK[a.evaluation.state] - STATE_RANK[b.evaluation.state];
  const hitDiff = b.mainHit - a.mainHit;
  const overallDiff = b.overall - a.overall;
  if (sort === 'nature') return hitDiff || stateDiff || overallDiff || a.id.localeCompare(b.id);
  if (sort === 'quality') return stateDiff || overallDiff || hitDiff || a.id.localeCompare(b.id);
  return stateDiff || hitDiff || overallDiff || a.id.localeCompare(b.id);
}

function unitsOf(plans: readonly ShinyPlan[]): ShinyUnit[] {
  const order = new Map(plans.map((plan, index) => [plan.id, index]));
  const byStud = new Map<string, ShinyPlan[]>();
  for (const plan of plans) {
    const list = byStud.get(plan.studKey) ?? [];
    // 换公后两条性格路线可能落到同一对亲本，同一母本只能占一个位置。
    if (list.some((other) => other.motherKey === plan.motherKey)) continue;
    list.push(plan);
    byStud.set(plan.studKey, list);
  }
  const units: ShinyUnit[] = [];
  for (const [studKey, list] of byStud) {
    for (let index = 0; index < list.length; index += 2) {
      const pair = list.slice(index, index + 2);
      if (pair.length === 2) {
        units.push({
          kind: 'duo',
          key: `duo:${studKey}:${pair[0].id}+${pair[1].id}`,
          plans: pair,
        });
      } else {
        units.push({ kind: 'single', key: `single:${pair[0].id}`, plans: pair });
      }
    }
  }
  units.sort((a, b) => {
    const ai = Math.min(...a.plans.map((plan) => order.get(plan.id) ?? 9999));
    const bi = Math.min(...b.plans.map((plan) => order.get(plan.id) ?? 9999));
    return ai - bi;
  });
  return units;
}

function compatibleBase(mother: OwnedPet, candidate: OwnedPet): boolean {
  const motherBase = SHINY_SPECIES_BY_GAME_ID.get(mother.gameId);
  const candidateBase = SHINY_SPECIES_BY_GAME_ID.get(candidate.gameId);
  if (!motherBase || !candidateBase) return false;
  return motherBase.eggGroups.some((id) => id >= 2 && id <= 15 && candidateBase.eggGroups.includes(id));
}

interface RouteMeta {
  text: string;
  className: string;
}

function routeOf(
  evaluation: ShinyPairEvaluation,
  scope: ShinyTargetScope | null = null,
): RouteMeta {
  const targetName = scope ? gradeLabel(scope.grade, scope.mode) : '';
  const shortGrade = scope?.grade ?? '';
  if (scope) {
    switch (evaluation.state) {
      case 'done':
        return {
          text: `已配成 · 稳出目标「${targetName}」`,
          className: 'font-medium text-emerald-700',
        };
      case 'double':
        return {
          text: `已稳出${shortGrade} · 满分需双满分互配`,
          className: 'font-medium text-teal-700',
        };
      case 'iter':
        if (scope.mode === 'perfect') {
          return {
            text: `预计再迭代 ${evaluation.gens ?? '—'} 代到${shortGrade} · 再冲「${targetName}」（体型估）`,
            className: 'font-medium text-sky-700',
          };
        }
        return {
          text:
            scope.mode === 'single'
              ? `预计再迭代 ${evaluation.gens ?? '—'} 代到单牌「${targetName}」（体型估）`
              : `预计再迭代 ${evaluation.gens ?? '—'} 代到双牌「${targetName}」（体型估）`,
          className: 'font-medium text-sky-700',
        };
      default:
        return {
          text:
            scope.mode === 'single'
              ? `缺可迭代种公 · 当前种公到不了「${targetName}」`
              : `缺同向双牌种公 · 当前种公到不了「${targetName}」`,
          className: 'font-medium text-amber-700',
        };
    }
  }
  switch (evaluation.state) {
    case 'done':
      return {
        text: '已配成 · 双满分互配稳出满分蛋',
        className: 'font-medium text-emerald-700',
      };
    case 'double':
      return {
        text: '已稳出双牌蛋 · 满分需双满分互配',
        className: 'font-medium text-teal-700',
      };
    case 'iter':
      return {
        text: `预计再迭代 ${evaluation.gens ?? '—'} 代到双牌（体型估）`,
        className: 'font-medium text-sky-700',
      };
    default:
      return {
        text: '缺同向双牌种公 · 暂无迭代路线',
        className: 'font-medium text-amber-700',
      };
  }
}

/**
 * 异色配窝卡头复用普通母本配窝卡的 MotherCardHead（2026-12-26 用户口径：一公一母 / 一公二母卡壳同普通配窝卡）：
 * 概率仍按母 30% × 公 30%（同性格 60%）算，推荐主性格排最前，dB 为双亲均值。
 */
function shinyHeadOf(plan: ShinyPlan, studTarget: boolean) {
  const { mother, stud, mainNature } = plan;
  const voice = Math.floor(((mother.voiceDb ?? 0) + (stud.voiceDb ?? 0)) / 2);
  const chances = new Map<string, number>();
  chances.set(mother.nature, 30);
  if (stud.nature === mother.nature) chances.set(mother.nature, 60);
  else chances.set(stud.nature, (chances.get(stud.nature) ?? 0) + 30);
  const entries = [...chances.entries()].sort((a, b) => {
    const am = a[0] === mainNature ? 1 : 0;
    const bm = b[0] === mainNature ? 1 : 0;
    return bm - am || b[1] - a[1];
  });
  return {
    targetGender: studTarget ? '公' as const : '母' as const,
    natures: entries.filter(([nature]) => !studTarget || plan.recommended.includes(nature)).map(([nature, chance]) => ({ nature, chance: chance / 100 })),
    voiceDb: voice,
    fatherNature: stud.nature,
  };
}

function OddsLine({ plan, tag }: { plan: ShinyPlan; tag?: string }) {
  return (
    <div
      className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-0.5 text-[10px] leading-4 text-slate-500"
      data-testid="shiny-pair-odds"
    >
      {tag ? (
        <span className="inline-flex h-3.5 items-center rounded bg-white px-1 text-[9px] font-semibold text-slate-500 ring-1 ring-slate-200">
          {tag}
        </span>
      ) : null}
      <span>
        异色蛋{' '}
        <b className="font-semibold text-slate-700">
          {plan.group === 'form' ? '听天由命' : `${plan.shinyRate.toFixed(2)}%`}
        </b>
      </span>
      <span>
        主性格命中 <b className="font-semibold text-slate-700">{plan.mainHit}%</b>
      </span>
      <span>
        综合 <b className="font-semibold text-emerald-700">{plan.overall.toFixed(3)}%</b>
      </span>
    </div>
  );
}

function RouteLine({
  plan,
  tag,
  scope = null,
}: {
  plan: ShinyPlan;
  tag?: string;
  scope?: ShinyTargetScope | null;
}) {
  const route = plan.id.startsWith('fallback:')
    ? { text: '异色怎么补 · 普通 × 普通孵蛋极低概率', className: 'text-amber-700' }
    : routeOf(plan.evaluation, scope);
  return (
    <div className={`flex items-center gap-1 px-0.5 text-[10px] leading-4 ${route.className}`} data-testid="shiny-pair-route">
      {tag ? <span className="shrink-0 text-slate-500">{tag}</span> : null}
      <span className="truncate" title={route.text}>
        {route.text}
      </span>
    </div>
  );
}

/** 母本缺口卡底部的「怎么补」：说明这对亲本怎样孵出异色蛋，以及下一步方向。 */
function FillTip({ plan }: { plan: ShinyPlan }) {
  const studShiny = isTrueShiny(plan.stud);
  const text =
    plan.group === 'form'
      ? '怎么补：普通 × 普通也可能孵出异色蛋，概率听天由命；换一只异色公本可提高到 0.72%（单异色）/ 1.44%（双异色）。'
      : plan.group === 'single'
        ? `怎么补：${studShiny ? '公异色' : '母异色'} × ${studShiny ? '普通母本' : '普通公本'}也能生异色蛋（0.72%）；先孵出异色${studShiny ? '母本' : '公本'}，再按目标继续迭代。`
        : '怎么补：双方已是异色；换一只更接近目标的种公，或继续孵蛋迭代。';
  return (
    <p
      className="mt-1 rounded-lg bg-sky-50 px-1.5 py-1 text-[10px] leading-4 text-sky-800"
      data-testid="shiny-fill-tip"
    >
      {text}
    </p>
  );
}

// 翻页只追加新卡。已有单元、开窗回调和蛋组集合不变时，跳过卡片及其亲本的渲染。
const ShinyPairCard = memo(function ShinyPairCard({
  unit, embedded, focus, scope, studTarget, collectedGroupIds, openSwap,
}: {
  unit: ShinyUnit;
  embedded: boolean;
  focus: ShinyPanelFocus;
  scope: ShinyTargetScope | null;
  studTarget: boolean;
  collectedGroupIds: ReadonlySet<number>;
  openSwap: (unit: ShinyUnit) => void;
}) {
  const primary = unit.plans[0];
  const color = PAIR_COLORS[unit.plans.length > 1 ? unit.plans.length + 1 : Math.abs(primary.id.length) % PAIR_COLORS.length] ?? '#0d9488';
  if (unit.kind === 'duo') {
    const routes = unit.plans.map((plan) => routeOf(plan.evaluation, scope));
    const sameRoute = routes.every((item) => item.text === routes[0].text);
    const tags = ['母A', '母B'];
    return (
      <li
        className="relative list-none rounded-xl border-l-4 bg-slate-50 px-2 py-2"
        style={{ borderLeftColor: color }}
        data-testid="shiny-pair-card"
        data-shiny-kind="duo"
      >
        <div className="flex items-center gap-1.5">
          <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
            <i className="inline-block h-2 w-2 rounded-full bg-violet-600" />
            <i className="inline-block h-2 w-2 rounded-full bg-amber-500" />
          </span>
          <span className="flex-1 text-[11px] font-medium text-slate-600">共用种公</span>
          <span className="shrink-0 text-[10px] text-slate-400">
            1 只 · 配 {unit.plans.length} 只母本
          </span>
          <button
            type="button"
            onClick={() => openSwap(unit)}
            data-testid="shiny-swap-button"
            className="min-h-[26px] shrink-0 rounded-lg border border-slate-200 bg-white px-2 text-[10px] font-medium text-slate-600"
          >
            换一只
          </button>
        </div>
        <div className="mt-1.5 grid grid-cols-2 gap-1">
          <PairingPetCard
            compactName
            pet={pairCardPet(primary.stud)}
            collectedGroupIds={collectedGroupIds}
            shiny={isTrueShiny(primary.stud)}
            hideMeasurements={false}
            statsAboveBox
          />
        </div>
        <div className="mt-1.5 grid grid-cols-2 items-start gap-1">
          {unit.plans.map((plan, index) => (
            <div key={plan.id} className="flex min-w-0 flex-col gap-1" data-testid="shiny-duo-mother">
              <MotherCardHead
                {...shinyHeadOf(plan, studTarget)}
                femaleChance={1}
                hideTotal
                noWrap
                alignEnd
                testId="shiny-pairing-head"
              />
              <PairingPetCard
                compactName
                pet={pairCardPet(plan.mother, index)}
                collectedGroupIds={collectedGroupIds}
                shiny={isTrueShiny(plan.mother)}
                hideMeasurements={false}
                statsAboveBox
              />
            </div>
          ))}
        </div>
        <div className="mt-1.5 space-y-0.5">
          {unit.plans.map((plan, index) => (
            <OddsLine key={plan.id} plan={plan} tag={tags[index]} />
          ))}
        </div>
        {!embedded && <div className="mt-0.5 space-y-0.5">
          {sameRoute ? (
            <RouteLine plan={primary} scope={scope} />
          ) : (
            unit.plans.map((plan, index) => (
              <RouteLine key={plan.id} plan={plan} tag={tags[index]} scope={scope} />
            ))
          )}
        </div>}
        {!embedded && focus === 'mothers' && primary.evaluation.state !== 'done' ? (
          <FillTip plan={primary} />
        ) : null}
      </li>
    );
  }
  return (
    <li
      className="relative list-none rounded-xl border-l-4 bg-slate-50 px-2 py-2"
      style={{ borderLeftColor: color }}
      data-testid="shiny-pair-card"
      data-shiny-kind="single"
      data-plan-id={primary.id}
    >
      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-1">
          <MotherCardHead
            {...shinyHeadOf(primary, studTarget)}
            femaleChance={1}
            hideTotal
            testId="shiny-pairing-head"
          />
        </div>
        <button
          type="button"
          onClick={() => openSwap(unit)}
          data-testid="shiny-swap-button"
          className="min-h-[26px] shrink-0 rounded-lg border border-slate-200 bg-white px-2 text-[10px] font-medium text-slate-600"
        >
          换一只
        </button>
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-1">
        <PairingPetCard
          compactName
          pet={pairCardPet(primary.mother)}
          collectedGroupIds={collectedGroupIds}
          shiny={isTrueShiny(primary.mother)}
          hideMeasurements={false}
          statsAboveBox
        />
        <PairingPetCard
          compactName
          pet={pairCardPet(primary.stud)}
          collectedGroupIds={collectedGroupIds}
          shiny={isTrueShiny(primary.stud)}
          hideMeasurements={false}
          statsAboveBox
        />
      </div>
      <div className="mt-1.5 space-y-0.5">
        <OddsLine plan={primary} />
        {!embedded && <RouteLine plan={primary} scope={scope} />}
      </div>
      {!embedded && focus === 'mothers' && primary.evaluation.state !== 'done' ? (
        <FillTip plan={primary} />
      ) : null}
    </li>
  );
});

// 背包快照和性格覆盖表按引用失效。只缓存原始方案，手动换公与达标筛选在缓存外应用。
const plansByInventory = new WeakMap<readonly OwnedPet[], {
  overrides: NatureOverrides;
  recent: Map<string, ShinyPlan[]>;
}>();

function cachedPlans(
  owned: readonly OwnedPet[],
  overrides: NatureOverrides,
  key: string,
  build: () => ShinyPlan[],
): ShinyPlan[] {
  let entry = plansByInventory.get(owned);
  if (!entry || entry.overrides !== overrides) {
    entry = { overrides, recent: new Map() };
    plansByInventory.set(owned, entry);
  }
  const { recent } = entry;
  const plans = recent.get(key) ?? build();
  recent.delete(key);
  recent.set(key, plans);
  // 两个账号往返种公 / 母本时，各保留一份。
  if (recent.size > 4) recent.delete(recent.keys().next().value!);
  return plans;
}

/**
 * 看板 · 异色迭代路线（嵌入种公推荐 / 母本缺口，不再单独占页签）。
 * - 勾选「异色」条件后并入当前面板；只认本号背包，不跨号、不认异色蛋待孵；
 * - 每张配窝卡复用真实 PairingPetCard（同款卡面/蛋组/奖牌/数值）；
 * - 同一种公配到两只母本时合成「共用种公」卡；同种公被其他卡共用不拦截；
 * - 迭代路线直接写在卡底，不再给档位文案。
 */
export function ShinyNestPanel({
  owned,
  accounts,
  collectedGroupIdsByAccount,
  shinyTarget = false,
  mode,
  targetGrade = null,
  focus = 'all',
  account: controlledAccount = null,
  coverageSlots,
  motherCriteria,
  listHost,
  cardsOnly = false,
  onLayoutChange,
  layoutTab = 'all',
}: ShinyNestPanelProps) {
  const embedded = controlledAccount != null;
  const studTarget = focus === 'studs' && coverageSlots != null;
  const natureOverrides = useNatureOverrides();
  const naturesOf = useMemo(
    () => createNaturesResolver({ species, overrides: natureOverrides }),
    [natureOverrides],
  );
  const waitingGrade = mode != null && targetGrade == null;
  const scope = useMemo<ShinyTargetScope | null>(
    () => (mode != null && targetGrade != null ? { mode, grade: targetGrade } : null),
    [mode, targetGrade],
  );
  const perfectOnly = scope?.mode === 'perfect';
  const targetName = scope ? gradeLabel(scope.grade, scope.mode) : '';
  // 空号仍是已选账号。只有未提供账号范围时才从背包推导，显式空数组不回退。
  const activeAccount = controlledAccount != null
    ? accounts == null || accounts.includes(controlledAccount) ? controlledAccount : ''
    : accounts == null ? owned[0]?.account ?? '' : accounts[0] ?? '';
  const [sort] = useState<SortKey>('smart');
  const [onlyIterable] = useState(false);
  const [onlyMainHit] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, { pet: OwnedPet; key: string }>>({});
  const [swapTarget, setSwapTarget] = useState<{ plans: ShinyPlan[]; candidates: SwapCandidate[] } | null>(null);

  useEffect(() => {
    setOverrides((prev) => Object.keys(prev).length ? {} : prev);
    setSwapTarget(null);
  }, [owned, activeAccount, focus, mode, targetGrade, layoutTab]);

  useEffect(() => {
    if (!swapTarget) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSwapTarget(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [swapTarget]);

  const scopedOwned = useMemo(
    () => (activeAccount ? owned.filter((pet) => pet.account === activeAccount) : []),
    [activeAccount, owned],
  );
  const bridgeOwned = useMemo(() => scopedOwned.map(bridgeOwnedPet), [scopedOwned]);
  const basePlans = useMemo(() => {
    if (waitingGrade) return [];
    // 切回相同条件时覆盖度会重建槽位数组，按内容识别。母本配对不依赖种公的目标槽位。
    const key = JSON.stringify([activeAccount, scope, studTarget ? coverageSlots : null]);
    return cachedPlans(owned, natureOverrides, key, () => {
      if (studTarget) {
        return scope ? rebindPlanPets(buildShinyStudPlans(species, bridgeOwned, scope, coverageSlots), scopedOwned) : [];
      }
      const built = rebindPlanPets(buildShinyPlans(species, bridgeOwned, naturesOf, scope), scopedOwned);
      if (built.length > 0 || scope?.mode === 'perfect') return built;
      // 常规方案已按 scope 评估。只有兜底路线需要补算目标档位。
      const fallback = rebindPlanPets(buildShinyFallbackPlans(species, bridgeOwned, naturesOf), scopedOwned);
      return scope ? fallback.map((plan) => ({
        ...plan, evaluation: evaluateShinyPair(plan.mother, plan.stud, scope),
      })) : fallback;
    });
  }, [owned, activeAccount, scopedOwned, bridgeOwned, natureOverrides, naturesOf, scope, studTarget, coverageSlots, waitingGrade]);
  /**
   * 真实缺口（2026-12-26 用户口径）：当前账号 + 当前 mode 下，buildShinyMotherGroups 里 quality===true
   * 的蛋物种形态链集合。只在 focus==='mothers' 生效；mode 未选时不传该集合，退回「已配成(done)不算缺口」。
   */
  const motherSummary = useMemo(
    () => (focus === 'mothers' && mode != null && !waitingGrade
      ? analyzeShinyMotherLineages(species, scopedOwned, mode, motherCriteria, naturesOf)
      : null),
    [focus, scopedOwned, mode, motherCriteria, naturesOf, waitingGrade],
  );
  const qualifiedLineages = motherSummary?.qualifiedLineages;
  const gapCount = embedded && activeAccount && motherSummary
    ? motherSummary.groups.length - motherSummary.qualifiedLineages.size : undefined;
  const isQualifiedMother = (mother: OwnedPet): boolean => {
    if (!qualifiedLineages) return false;
    const motherBase = SHINY_SPECIES_BY_GAME_ID.get(mother.gameId);
    const lineage = motherBase ? shinyLineageKey(motherBase) : null;
    return lineage != null && qualifiedLineages.has(lineage);
  };

  /** 优先补种公：只补清单里还没有异色公本的物种，且必须有能生异色蛋的母本蛋组；种公不要求有异色形态。 */
  const priorityFills = useMemo(() => {
    // 还没选奖牌（waitingGrade）或只看一公二母时不展示单母本的优先补种公区块。
    if (embedded || studTarget || waitingGrade || layoutTab === 'duo') return [];
    const fits = (pet: OwnedPet) =>
      SHINY_EIGHT_NATURES.includes(pet.nature) &&
      (scope == null ||
        meetsShinyTarget(
          { voiceDb: pet.voiceDb, weightPercent: pet.weightPercent },
          scope.mode,
          scope.grade,
        ));
    const breedableGroups = (pet: OwnedPet) =>
      (SHINY_SPECIES_BY_GAME_ID.get(pet.gameId)?.eggGroups ?? []).filter(
        (groupId) => groupId >= 2 && groupId <= 15,
      );
    const priorityItems = buildPriorityStuds(species, eggGroupNames)
      .filter((item) => {
        const natures = item.entry.eggRecommendedNatures ?? [];
        return natures.length === 0 || natures.some((nature) => SHINY_EIGHT_NATURES.includes(nature));
      })
      .map((item) => {
        const motherPet = scopedOwned.find(
          (pet) =>
            pet.gender === '母' &&
            pet.gameId === item.gameId &&
            isCapablePet(pet) &&
            fits(pet),
        );
        if (!motherPet) return null;
        const motherGroups = new Set(breedableGroups(motherPet));
        if (motherGroups.size === 0) return null;
        // 真实缺口：该母本所属蛋物种的异色母本图鉴已达标 → 不再作为缺口推荐（只影响母本缺口视角）。
        if (focus === 'mothers' && isQualifiedMother(motherPet)) return null;
        const motherShiny = isTrueShinyPet(motherPet, SHINY_SPECIES_BY_GAME_ID);
        const studCandidates = scopedOwned
          .filter(
            (pet) =>
              pet.gender === '公' &&
              fits(pet) &&
              breedableGroups(pet).some((groupId) => motherGroups.has(groupId)),
          )
          // 排序：优先清单内的物种按清单顺序靠前；其次异色公 > 普通公；再按真实奖牌质量分（qualityScore）、声音、体型分贝。
          .sort(
            (a, b) =>
              priorityStudRank(a.gameId) - priorityStudRank(b.gameId) ||
              Number(isTrueShinyPet(b, SHINY_SPECIES_BY_GAME_ID)) -
                Number(isTrueShinyPet(a, SHINY_SPECIES_BY_GAME_ID)) ||
              qualityScore(b) - qualityScore(a) ||
              (b.voiceDb ?? 0) - (a.voiceDb ?? 0),
          );
        const studPet = studCandidates[0];
        if (!studPet) return null;
        if (
          focus === 'mothers' &&
          evaluateShinyPair(
            { voiceDb: motherPet.voiceDb, weightPercent: motherPet.weightPercent },
            { voiceDb: studPet.voiceDb, weightPercent: studPet.weightPercent },
            scope,
          ).state === 'done'
        ) {
          return null;
        }
        const studShiny = isTrueShinyPet(studPet, SHINY_SPECIES_BY_GAME_ID);
        const group = motherShiny && studShiny ? 'double' : motherShiny || studShiny ? 'single' : 'form';
        return {
          ...item,
          key: `priority-${item.gameId}`,
          motherKey: petKeyOf(motherPet, scopedOwned.indexOf(motherPet)),
          motherCard: pairCardPet(motherPet, scopedOwned.indexOf(motherPet)),
          studCard: pairCardPet(studPet),
          studShiny,
          motherShiny,
          oddsLabel:
            group === 'double'
              ? '1.44%（双异色）'
              : group === 'single'
                ? '0.72%（单异色）'
                : '听天由命（双非异色）',
        };
      })
      .filter((item): item is NonNullable<typeof item> => item != null);
    const coveredMothers = new Set(priorityItems.map((item) => item.motherKey));
    const others = scopedOwned
      .filter(
        (pet) =>
          pet.gender === '母' &&
          isCapablePet(pet) &&
          fits(pet) &&
          !coveredMothers.has(petKeyOf(pet, scopedOwned.indexOf(pet))),
      )
      .map((motherPet) => {
        const motherKey = petKeyOf(motherPet, scopedOwned.indexOf(motherPet));
        const motherGroups = new Set(breedableGroups(motherPet));
        if (motherGroups.size === 0) return null;
        if (focus === 'mothers' && isQualifiedMother(motherPet)) return null;
        const motherShiny = isTrueShinyPet(motherPet, SHINY_SPECIES_BY_GAME_ID);
        const studPet = scopedOwned
          .filter(
            (pet) =>
              pet.gender === '公' &&
              fits(pet) &&
              breedableGroups(pet).some((groupId) => motherGroups.has(groupId)),
          )
          .sort(
            (a, b) =>
              priorityStudRank(a.gameId) - priorityStudRank(b.gameId) ||
              Number(isTrueShinyPet(b, SHINY_SPECIES_BY_GAME_ID)) -
                Number(isTrueShinyPet(a, SHINY_SPECIES_BY_GAME_ID)) ||
              qualityScore(b) - qualityScore(a) ||
              (b.voiceDb ?? 0) - (a.voiceDb ?? 0),
          )[0];
        if (!studPet) return null;
        if (
          focus === 'mothers' &&
          evaluateShinyPair(
            { voiceDb: motherPet.voiceDb, weightPercent: motherPet.weightPercent },
            { voiceDb: studPet.voiceDb, weightPercent: studPet.weightPercent },
            scope,
          ).state === 'done'
        ) {
          return null;
        }
        const studShiny = isTrueShinyPet(studPet, SHINY_SPECIES_BY_GAME_ID);
        const group = motherShiny && studShiny ? 'double' : motherShiny || studShiny ? 'single' : 'form';
        return {
          key: `other-${motherKey}`,
          gameId: motherPet.gameId,
          displayName: motherPet.name,
          groups: [...motherGroups],
          groupLabels: [],
          entry: SHINY_SPECIES_BY_GAME_ID.get(motherPet.gameId),
          motherCard: pairCardPet(motherPet, scopedOwned.indexOf(motherPet)),
          studCard: pairCardPet(studPet),
          studShiny,
          motherShiny,
          oddsLabel:
            group === 'double'
              ? '1.44%（双异色）'
              : group === 'single'
                ? '0.72%（单异色）'
                : '听天由命（双非异色）',
        };
      })
      .filter((item): item is NonNullable<typeof item> => item != null);
    return [...priorityItems, ...others];
  }, [scopedOwned, scope, focus, layoutTab, waitingGrade, qualifiedLineages, embedded, studTarget]);
  /**
   * 形态准入 + focus 焦点 + 真实母本缺口的统一过滤结果（不含满分门槛）。
   * 空态要用它区分「本号根本没有真实母本缺口」与「有缺口但都被满分门槛筛掉」。
   */
  const focusedPlans = useMemo(() => {
    const mapped = basePlans
      .map((plan) => {
        const override = overrides[plan.id];
        if (override && studTarget && !plan.recommended.every((nature) =>
          mainNatureChance(plan.mother.nature, override.pet.nature, nature) > 0)) return plan;
        return override
          ? withPlanStud(
              plan,
              override.pet,
              override.key,
              scope,
              SHINY_SPECIES_BY_GAME_ID.get(override.pet.gameId) ?? null,
            )
          : plan;
      });
    // fallback 兜底线与普通计划走同一套过滤：形态准入 + focus 焦点 + 母本图鉴达标（真实缺口）。
    return shinyPlansForView(
      mapped,
      qualifiedLineages ? { focus, qualifiedLineages } : { focus },
    );
  }, [basePlans, overrides, focus, scope, qualifiedLineages, studTarget]);
  /**
   * 2026-12-26 用户口径（第三轮）：满分双牌下只展示「父母双方满分（evaluation.state === 'done'）」的配对——
   * 种公推荐、母本缺口、不指定 focus 一律同一口径，母本缺口不再把非满分配对列成「怎么补」。
   */
  const displayPlans = useMemo(() => {
    const visible = perfectOnly
      ? focusedPlans.filter((plan) => plan.evaluation.state === 'done')
      : focusedPlans;
    return waitingGrade ? [] : [...visible].sort((a, b) =>
      (a.studPriority ?? 0) - (b.studPriority ?? 0) ||
      GROUP_RANK[a.group] - GROUP_RANK[b.group] || comparePlans(a, b, sort));
  }, [focusedPlans, perfectOnly, waitingGrade, sort, shinyTarget]);

  const visiblePlans = useMemo(
    () =>
      displayPlans.filter((plan) => {
        if (onlyIterable && plan.evaluation.state === 'gap') return false;
        if (onlyMainHit && plan.mainHit <= 0) return false;
        return true;
      }),
    [displayPlans, onlyIterable, onlyMainHit],
  );
  const groupCounts = useMemo(() => {
    const counts: Record<ShinyPairGroup, number> = { double: 0, single: 0, form: 0 };
    for (const plan of visiblePlans) counts[plan.group] += 1;
    return counts;
  }, [visiblePlans]);
  // 看板两页签分别枚举，成组的母本仍保留一对一建议。不同异色档也能共用同一只种公。
  const duos = useMemo(
    () => unitsOf(visiblePlans).filter((unit) => unit.kind === 'duo'),
    [visiblePlans],
  );
  const visibleUnits = useMemo(() => {
    if (embedded && layoutTab === 'high') {
      return visiblePlans.map((plan) => ({
        kind: 'single' as const, key: 'single:' + plan.id, plans: [plan], group: plan.group,
      }));
    }
    if (embedded && layoutTab === 'duo') {
      return duos.map((unit) => ({ ...unit, group: unit.plans[0].group }));
    }
    return SHINY_GROUPS.flatMap((item) =>
      unitsOf(visiblePlans.filter((plan) => plan.group === item.key))
        .filter((unit) => layoutTab === 'all' || unit.kind === (layoutTab === 'duo' ? 'duo' : 'single'))
        .map((unit) => ({ ...unit, group: item.key })),
    );
  }, [visiblePlans, layoutTab, duos, embedded]);
  // 切条件直接回到首屏，避免先渲染上一次滚到底的整份列表。换公时保持展示数量。
  const pageKey = useMemo(() => ({}), [basePlans, focus, layoutTab, motherSummary]);
  const [page, setPage] = useState<{ key: object; count: number } | null>(null);
  const firstPage = initialSuggestionPageSize();
  const shown = page?.key === pageKey ? page.count : firstPage;
  const pageUnits = embedded && typeof IntersectionObserver !== 'undefined'
    ? visibleUnits.slice(0, shown) : visibleUnits;
  const collectedFor = (account: string): ReadonlySet<number> =>
    (collectedGroupIdsByAccount ?? EMPTY_GROUPS_BY_ACCOUNT).get(account) ?? EMPTY_GROUPS;

  const openSwap = useCallback((unit: ShinyUnit) => {
    const currentKeys = new Set(unit.plans.map((plan) => plan.studKey));
    const seen = new Set<string>();
    const candidates: SwapCandidate[] = [];
    scopedOwned.forEach((pet, index) => {
      if (pet.gender !== '公') return;
      // 2026-12-26 第五轮口径：换一只的候选公本不要求物种有异色形态，只要求可繁育（蛋组兼容在下一行校验）。
      if (!unit.plans.every((plan) => compatibleBase(plan.mother, pet))) return;
      if (studTarget && !unit.plans.every((plan) => plan.recommended.every((nature) =>
        mainNatureChance(plan.mother.nature, pet.nature, nature) > 0))) return;
      const key = petKeyOf(pet, index);
      if (currentKeys.has(key) || seen.has(key)) return;
      seen.add(key);
      const evals = unit.plans.map((plan) => evaluateShinyPair(plan.mother, pet, scope));
      // 满分双牌只允许双方满分的配对：换种公候选也必须是所有母本都能配成双方满分。
      if (studTarget && evals.some((item) => item.state === 'gap')) return;
      if (perfectOnly && evals.some((item) => item.state !== 'done')) return;
      const worstState = Math.max(...evals.map((item) => STATE_RANK[item.state]));
      const hits = unit.plans.map((plan) => mainNatureChance(plan.mother.nature, pet.nature, plan.mainNature));
      candidates.push({
        pet,
        petKey: key,
        worstState,
        minHit: Math.min(...hits),
        sumHit: hits.reduce((total, value) => total + value, 0),
      });
    });
    candidates.sort(
      (a, b) =>
        priorityStudRank(a.pet.gameId) - priorityStudRank(b.pet.gameId) ||
        a.worstState - b.worstState ||
        b.minHit - a.minHit ||
        b.sumHit - a.sumHit ||
        Number(isTrueShiny(b.pet)) - Number(isTrueShiny(a.pet)) ||
        (b.pet.voiceDb ?? 0) - (a.pet.voiceDb ?? 0),
    );
    setSwapTarget({ plans: unit.plans, candidates });
  }, [scopedOwned, studTarget, scope, perfectOnly]);

  const applySwap = (candidate: SwapCandidate) => {
    if (!swapTarget) return;
    setOverrides((previous) => {
      const next = { ...previous };
      for (const plan of swapTarget.plans) {
        const base = basePlans.find((item) => item.id === plan.id);
        if (base) next[plan.id] = { pet: candidate.pet, key: candidate.petKey };
      }
      return next;
    });
    setSwapTarget(null);
  };

  // 满分候选在构建方案之前已被过滤。仅在空态按蛋组线性查找兼容亲本，
  // 不重新生成配对，也不把低于当前奖牌门槛的亲本放回推荐。
  const emptyText = useMemo(() => {
    if (visibleUnits.length || priorityFills.length) return '';
    if (!activeAccount) return '当前没有选中任何账号';
    if (waitingGrade) return '请在「目标奖牌」选择双牌条件';
    if (layoutTab === 'duo') return '本号没有「一公二母」的配窝建议。';
    const noPair = '暂无异色配对';
    if (!scopedOwned.length) return noPair;
    // 种公覆盖度可能已通，也可能没有可传的目标性格，不能单凭亲本兼容断言缺满分。
    if (studTarget) return '暂无符合条件的异色种公';
    if (perfectOnly && visiblePlans.length === 0) {
      const studGroups = new Set<number>();
      for (const pet of scopedOwned) {
        if (pet.gender !== '公') continue;
        const base = SHINY_SPECIES_BY_GAME_ID.get(pet.gameId);
        for (const group of base?.eggGroups ?? []) {
          if (isBreedableGroup(group)) studGroups.add(group);
        }
      }
      let hasQualifiedPair = false;
      for (const pet of scopedOwned) {
        if (pet.gender !== '母') continue;
        const base = SHINY_SPECIES_BY_GAME_ID.get(pet.gameId);
        const lineage = shinyLineageKey(base);
        if (!base || !lineage || !isShinyCapableSpecies(base)) continue;
        if (!base.eggGroups.some((group) => studGroups.has(group))) continue;
        if (focus !== 'mothers' || !qualifiedLineages?.has(lineage)) {
          return '当前没有双方满分的异色配对';
        }
        hasQualifiedPair = true;
      }
      if (!hasQualifiedPair) return noPair;
    } else if (!basePlans.length) {
      return noPair;
    }
    if (focus === 'mothers' && !visiblePlans.length) {
      if (gapCount) return noPair;
      return scope
        ? `本号没有需要迭代的异色母本缺口：现有路线都已达成「${targetName} + 异色」`
        : '没有需要迭代的异色母本缺口';
    }
    return focus === 'studs' ? '暂无符合条件的异色种公' : noPair;
  }, [
    visibleUnits.length, priorityFills.length, activeAccount, waitingGrade, layoutTab, scopedOwned,
    studTarget, perfectOnly, visiblePlans.length, focus, gapCount, qualifiedLineages, basePlans.length, scope, targetName,
  ]);
  const targetNote = waitingGrade
    ? '还没有选双牌的条件奖牌'
    : scope
      ? `当前目标「${targetName} + 异色」` +
        (perfectOnly
          ? focus === 'mothers'
            ? '；母本缺口只展示双方满分的配对'
            : focus === 'studs'
              ? '；种公推荐只展示双方满分的配对'
              : '；种公推荐与母本缺口都只展示双方满分的配对'
          : '；种公推荐与母本缺口都按该目标计算。')
      : '';
  const list = (
    <>
      {priorityFills.length > 0 ? (
        <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50/60 p-2" data-testid="shiny-priority-fill">
          <p className="text-[11px] font-semibold text-amber-800">优先补异色种公（按清单）</p>
          <ul className="space-y-2">
            {priorityFills.map((item) => (
              <li
                key={item.key}
                data-testid={`shiny-priority-fill-${item.key}`}
                className="rounded-xl border border-line bg-surface p-2 text-[10px] text-slate-700"
              >
                <div className="mb-1 flex items-center justify-between gap-1">
                  <span className="truncate font-medium text-ink">{item.displayName}</span>
                  <span className="shrink-0 text-amber-700">{item.oddsLabel}</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <PairingPetCard
                    compactName
                    pet={item.motherCard}
                    collectedGroupIds={collectedFor(activeAccount)}
                    shiny={item.motherShiny}
                    statsAboveBox
                    testId="shiny-priority-mother"
                  />
                  <PairingPetCard
                    compactName
                    pet={item.studCard}
                    collectedGroupIds={collectedFor(activeAccount)}
                    shiny={item.studShiny}
                    statsAboveBox
                    testId={`shiny-priority-stud-${item.gameId}`}
                  />
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {visibleUnits.length === 0 ? null : (
        <ul
          className={embedded ? 'space-y-1.5 sc-glass' : 'space-y-2'}
          data-testid={listHost || cardsOnly
            ? focus === 'mothers' ? 'mother-' + layoutTab : 'breed-list'
            : 'shiny-pair-list'}
        >
          {pageUnits.map((unit) => (
            <ShinyPairCard
              key={unit.key}
              unit={unit}
              embedded={embedded}
              focus={focus}
              scope={scope}
              studTarget={studTarget}
              collectedGroupIds={collectedFor(unit.plans[0].account)}
              openSwap={openSwap}
            />
          ))}
        </ul>
      )}
      {pageUnits.length < visibleUnits.length && (
        <LazySentinel
          key={shown}
          until={false}
          loadMore={() => setPage({ key: pageKey, count: shown + 10 })}
          testId="shiny-lazy-sentinel"
          tone={focus === 'mothers' ? 'amber' : 'sky'}
          label={`已显示 ${pageUnits.length} / ${visibleUnits.length} 条，继续下滑加载更多`}
        />
      )}
      {visibleUnits.length === 0 && priorityFills.length === 0 ? (
        <p
          className="rounded-xl border border-dashed border-slate-200 px-3 py-4 text-center text-[11px] leading-4 text-slate-500"
          data-testid="shiny-empty"
        >
          {emptyText}
        </p>
      ) : null}

    </>
  );
  const showCounters = Boolean(activeAccount) && !waitingGrade;

  return (
    <div
      className="space-y-2"
      data-testid="shiny-nest-panel"
      data-account={activeAccount}
      data-shiny-focus={focus}
    >
      {!embedded && mode != null ? (
        <p className="px-0.5 text-[10px] leading-4 text-slate-500" data-testid="shiny-target-note">
          {targetNote}
        </p>
      ) : null}
      {!embedded && showCounters ? (
        <div className="flex flex-wrap items-center gap-1" data-testid="shiny-group-summary">
          {SHINY_GROUPS.map((item) => (
            <span
              key={item.key}
              data-testid={`shiny-tab-${item.key}`}
              className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] leading-3 text-slate-600"
            >
              {item.label} {groupCounts[item.key]}
            </span>
          ))}
        </div>
      ) : null}
      {!cardsOnly && onLayoutChange && layoutTab !== 'all' && (
        <NestLayoutTabs
          mothers={focus === 'mothers'}
          tab={layoutTab}
          onChange={onLayoutChange}
          high={visiblePlans.length}
          gapCount={gapCount}
          duo={duos.length}
        />
      )}
      {listHost ? createPortal(list, listHost) : list}

      {swapTarget ? (
        <div
          className="fixed inset-0 flex items-end justify-center bg-slate-900/35 p-0 sm:items-center sm:p-4"
          style={{ zIndex: 90 }}
          onClick={() => setSwapTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="换一只种公"
            className="w-full max-w-md rounded-t-2xl bg-white p-3 shadow-xl sm:rounded-2xl"
            style={{ maxHeight: '80vh', overflowY: 'auto' }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">换一只种公</h3>
              <button
                type="button"
                onClick={() => setSwapTarget(null)}
                aria-label="关闭"
                className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 text-slate-500"
              >
                ×
              </button>
            </div>
            <p className="mt-1 text-meta text-slate-500">
              当前种公：{swapTarget.plans[0].stud.name}（{swapTarget.plans[0].stud.nature}）
              {swapTarget.plans.length > 1 ? ' · 两只母本共用，换一只会一起重算。' : '。'}
            </p>
            <div className="mt-2 space-y-1">
              {swapTarget.candidates.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-200 px-3 py-4 text-center text-meta text-slate-500">
                  {perfectOnly
                    ? '本号没有其他能让双方都满分的可配公本。'
                    : '本号没有其他可配的公本。'}
                </p>
              ) : (
                swapTarget.candidates.map((candidate) => {
                  const { pet } = candidate;
                  const matchesMain = swapTarget.plans.some((plan) => plan.mainNature === pet.nature);
                  return (
                    <button
                      key={candidate.petKey}
                      type="button"
                      onClick={() => applySwap(candidate)}
                      data-testid="shiny-swap-candidate"
                      className="flex w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-left hover:bg-slate-50"
                    >
                      <PetAvatar gameId={pet.gameId} name={pet.name} shiny={isTrueShiny(pet)} size={36} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-slate-800">
                          {pet.name}
                          {isTrueShiny(pet) ? ' · 异色' : ''}
                        </span>
                        <span className="block truncate text-meta text-slate-500">
                          {pet.nature} · {pet.voiceDb}dB
                          {pet.weightPercent != null ? ` · 重${pet.weightPercent.toFixed(1)}%` : ''}
                        </span>
                      </span>
                      {matchesMain ? (
                        <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                          主性格
                        </span>
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default ShinyNestPanel;
