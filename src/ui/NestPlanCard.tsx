import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { eggGroupNames, species, targetNatureNames } from '../data/catalog';
import { heightMetersOf, weightKgOf, type TargetGrade, type TargetMode } from '../domain/petFilters';
import { petBodyMedalIcon, petVoiceMedalIcon, voiceMedalName } from '../domain/petIcons';
import type { NestPairing, NestPet, NestPlan } from '../domain/nestPlan';
import { sortIndividualBonuses } from '../domain/individualBonuses';
import type { IndividualBonus, OwnedPet } from '../domain/types';
import type { CoverageSlot } from '../domain/studCoverage';
import type { MotherCriteria } from '../domain/motherCriteria';
import { ShinyNestPanel } from './ShinyNestPanel';
import {
  recommendedNatureChance,
  type MotherHelpItem,
  type MotherNestAccount,
  type MotherNestPairing,
  type MotherNestTask,
} from '../domain/motherNest';
import { GenderMark } from './GenderMark';
import { compareAccountNames } from './accountOrder';
import { genderShareOf } from '../domain/genderRatio';
import type { StudRecommendation } from '../domain/suggestions';
import { PetAvatar } from './PetAvatar';
import { pairingColor, pairingDashed } from './pairingColors';
import { formatPercent } from './formatPercent';
import { getMyPetsCardDetail, getMyPetsSizeUnit } from './myPetsFilterStore';
import { useNestCardLayout } from './nestCardLayoutStore';
import { setNestPicked, useNestPicks } from './nestPicksStore';
import { PetCardPortrait } from './PetCardPortrait';
import { compactPetName } from './petNameLabel';
import { useLandscape } from './useWideLandscape';
import { useStackingCards } from './primitives/useStackingCards';
import { useFirstScreenStagger } from './primitives/useStagger';

const speciesByGameId = new Map(species.map((entry) => [entry.gameId, entry]));
/** 玩家说的「八大性格」：只有这些性格才配在母本卡头上单独写概率 */
const EIGHT_NATURES = new Set(targetNatureNames);

/**
 * 配窝建议默认先放 5 条，滚动到底每次再自动放 20 条（2026-11-24 引入渐进展开，
 * 2026-12-18 改为懒加载、去掉「显示更多」按钮）。
 * 母本跨号传蛋可能上百条，一次性铺开会把看板拉得很长，所以留一个渐进展开。
 */
const SUGGESTION_FIRST_PAGE = 5;
const SUGGESTION_PAGE_SIZE = 20;

/**
 * 2026-12-17 用户口径：首屏优先展示满一页配窝卡，再触发加载更多。
 * 按视口高度估算能放下的行数（每行两列配对卡）；测试环境 / 矮屏保留原来的 5 条，
 * 宽高大屏（如 1528×836）首屏约 8 条，一屏放满后再加载。
 */
export function initialSuggestionPageSize(): number {
  if (typeof window === 'undefined' || !window.innerHeight) return SUGGESTION_FIRST_PAGE;
  const height = window.innerHeight;
  if (height <= 800) return SUGGESTION_FIRST_PAGE;
  const rows = Math.max(2, Math.floor((height - 140) / 170));
  return Math.max(SUGGESTION_FIRST_PAGE, rows * 2);
}

export const groupName = (groupId: number): string => eggGroupNames[groupId] ?? `蛋组${groupId}`;

/** 一条配对的展示键（同一对精灵补多个性格 → 同一行；同名同内容的两只精灵 key 不同，不会被并） */
const viewKeyOf = (pairing: NestPairing): string =>
  pairing.academyParent
    ? `academy|${pairing.academyParent.key}|${pairing.grade}`
    : `normal|${pairing.mother.key}|${pairing.father.key}|${pairing.grade}`;

/** 一条配对（同一对精灵能补多个性格 → 合并成一条；学院 1:2 也合并成一条） */
interface PairingView {
  key: string;
  groupIds: number[];
  /** 这一对能补的性格 + 各自的遗传概率（普通 30% / 60%、学院 100%） */
  natures: Array<{ name: string; chance: number }>;
  grade: string;
  /** 左边那只：学院档 = 学院小窝那只，普通档 = 母本 */
  left: NestPet;
  /** 这一窝的母本（性别折算看它） */
  mother: NestPet;
  /** 期望补格数：概率 × 组数 × 母方性别折算（排序与界面都用它） */
  expectedValue: number;
  /** 子代是目标性别的比例（种公线看出公；按母方物种性别比例，缺数据 5:5） */
  genderShare: number;
  /** 右边：普通档 1 只；学院那只挂 2 个配对方时并排写多只 */
  partners: NestPet[];
  academyParent: NestPet | null;
  expected: NestPairing['expected'];
  /** 这一条在摆位图里的线色（卡片也用同一色） */
  color: string;
  /** 颜色轮回到同一色时用虚线/空心点区分 */
  dashed: boolean;
}

/**
 * 这条建议**产出目标性格的总概率**（各性格互斥：一颗蛋只会有一个性格 → 相加）。
 * 只用于排序；卡片上每个性格单独写各自概率（2026-11-18）。
 */
const viewChance = (view: Pick<PairingView, 'natures'>): number =>
  view.natures.reduce((sum, item) => sum + item.chance, 0);

/**
 * 种公推荐的高/低概率分界（2026-11-20 用户口径）：看卡片上写的**实际概率**
 * （性格概率 × 出公比例），和母本那条 30% 线一致——界面上不到 30% 的进低概率。
 */
const STUD_HIGH_CHANCE = 0.3;
/** 这张卡最高的那个性格实际能拿到多少（多个性格各自算，取最高） */
const viewTopChance = (view: PairingView): number =>
  view.natures.reduce((best, item) => Math.max(best, item.chance * view.genderShare), 0);

/** 种公推荐按精灵合并：同一只精灵的多个性格 / 蛋组合成一张卡（和看板推荐卡同口径） */
export interface StudRecommendationGroup {
  gameId: number;
  displayName: string;
  natureNames: string[];
  groupLabels: string[];
  /** 原始推荐条目：点卡开「怎么补」要拿第一条的蛋组 / 性格 / 档位定位 */
  records: StudRecommendation[];
}
export const groupStudRecommendations = (
  items: readonly StudRecommendation[],
): StudRecommendationGroup[] => {
  const groups = new Map<number, StudRecommendationGroup>();
  for (const item of items) {
    let group = groups.get(item.gameId);
    if (!group) {
      group = {
        gameId: item.gameId,
        displayName: item.displayName,
        natureNames: [],
        groupLabels: [],
        records: [],
      };
      groups.set(item.gameId, group);
    }
    group.records.push(item);
    if (!group.natureNames.includes(item.natureName)) group.natureNames.push(item.natureName);
    for (const label of item.groupLabels) {
      if (!group.groupLabels.includes(label)) group.groupLabels.push(label);
    }
  }
  return [...groups.values()];
};


const percentLabel = (chance: number): string => `${Math.round(chance * 100)}%`;

/**
 * 卡头声音：公、母各取平均后两边再平均，向下取整（2026-11-19 用户口径）。
 * 一对 100 / 97 → (100 + 97) / 2 = 98.5 → 98dB；学院 1:2 时母方两只先平均。
 */
export const averageVoiceOf = (
  pets: readonly { gender: '公' | '母' | '未知'; voiceDb?: number | null }[],
): number | null => {
  const meanOf = (list: number[]): number => list.reduce((sum, value) => sum + value, 0) / list.length;
  const voices = (gender: '公' | '母'): number[] =>
    pets
      .filter(
        (pet) =>
          pet.gender === gender && typeof pet.voiceDb === 'number' && Number.isFinite(pet.voiceDb),
      )
      .map((pet) => pet.voiceDb as number);
  const males = voices('公');
  const females = voices('母');
  if (males.length === 0 || females.length === 0) return null;
  return Math.floor((meanOf(males) + meanOf(females)) / 2);
};

const mergePairings = (pairings: NestPairing[]): PairingView[] => {
  const views: PairingView[] = [];
  const byKey = new Map<string, PairingView>();
  for (const pairing of pairings) {
    // 键用个体身份 + 档位，**不含性格**：同一对精灵补多个性格要并成一行；
    // 同名同内容的两只精灵 key 不同，不会被并；学院那只挂 2 个配对方也只并到它自己这一行。
    const key = viewKeyOf(pairing);
    const existing = byKey.get(key);
    if (existing) {
      if (!existing.partners.some((partner) => partner.key === pairing.partner.key)) {
        existing.partners.push(pairing.partner);
      }
      for (const groupId of pairing.groupIds) {
        if (!existing.groupIds.includes(groupId)) existing.groupIds.push(groupId);
      }
      // 同一对可能对不同性格分别有 60% / 30%：概率按性格各自记，不能一律用档位算
      const existingNature = existing.natures.find((item) => item.name === pairing.natureName);
      if (existingNature) {
        existingNature.chance = Math.max(existingNature.chance, pairing.natureChance);
      } else {
        existing.natures.push({ name: pairing.natureName, chance: pairing.natureChance });
      }
      existing.expectedValue += pairing.expectedValue;
      continue;
    }
    const view: PairingView = {
      key,
      groupIds: [...pairing.groupIds],
      natures: [{ name: pairing.natureName, chance: pairing.natureChance }],
      grade: pairing.grade,
      left: pairing.academyParent ?? pairing.mother,
      mother: pairing.mother,
      expectedValue: pairing.expectedValue,
      genderShare: genderShareOf(speciesByGameId.get(pairing.mother.gameId), '公'),
      partners: [pairing.partner],
      academyParent: pairing.academyParent,
      expected: pairing.expected,
      color: pairingColor(views.length),
      dashed: pairingDashed(views.length),
    };
    byKey.set(key, view);
    views.push(view);
  }
  // 产出目标性格概率高的排前面（同率时按蛋组、性格稳定排序）
  views.sort(
    (a, b) =>
      b.expectedValue - a.expectedValue ||
      viewChance(b) - viewChance(a) ||
      (a.groupIds[0] ?? 0) - (b.groupIds[0] ?? 0) ||
      (a.natures[0]?.name ?? '').localeCompare(b.natures[0]?.name ?? '') ||
      a.key.localeCompare(b.key),
  );
  return views;
};

/** 种公建议的一张卡：普通一对，或者同一只种公配多个母本的「共用种公」卡 */
interface SharedStudGroup {
  kind: 'shared';
  /** 共用的那只种公（按个体 key，不是同名物种） */
  stud: NestPet;
  views: PairingView[];
}
interface SingleStudView {
  kind: 'single';
  view: PairingView;
}
type StudCardLayout = SharedStudGroup | SingleStudView;

/** 普通「一公一母」配对里那只公；学院 1:2 或没有唯一公的视图返回 null */
const studOfView = (view: PairingView): NestPet | null => {
  const cards = [view.left, ...view.partners];
  if (cards.length !== 2) return null;
  const males = cards.filter((pet) => pet.gender === '公');
  return males.length === 1 ? males[0] : null;
};

/**
 * 种公建议里**同一只种公**配多只母本时并成一张卡（2026-11-20 用户口径，和家园一样）：
 * 种公只画一次，母本并排画，勾一次就把这几个窝一起占上。
 *
 * 只合并「一只公 + 一只母」的普通卡；学院 1:2 的三只卡本来就把公只画一次，保持原样。
 * 同名但不同个体的公（盒子位置不同）不合并。
 */
const groupSharedStudViews = (views: readonly PairingView[]): StudCardLayout[] => {
  const groups = new Map<string, SharedStudGroup>();
  const layouts: StudCardLayout[] = [];
  for (const view of views) {
    const stud = studOfView(view);
    if (!stud) {
      layouts.push({ kind: 'single', view });
      continue;
    }
    const existing = groups.get(stud.key);
    if (existing) {
      existing.views.push(view);
      continue;
    }
    const group: SharedStudGroup = { kind: 'shared', stud, views: [view] };
    groups.set(stud.key, group);
    layouts.push(group);
  }
  // 只有一张卡的「共用种公」没有共用对象，退回普通卡，不写多余的标题
  return layouts.map((layout) =>
    layout.kind === 'shared' && layout.views.length === 1
      ? { kind: 'single', view: layout.views[0] }
      : layout,
  );
};

/** 种公推荐的「一公二母」一组：一只种公 + 两只母本（两只母本各是一条普通种公线） */
interface StudDuoGroup {
  stud: NestPet;
  views: [PairingView, PairingView];
}

/**
 * 种公推荐侧的「一公二母」分组（2026-12-19 用户口径：种公建议也要有同级的一公二母分组）。
 * 从高概率「配窝建议」的卡片里按种公归组：同一只种公（同个体 key）每 2 只母本并一组，
 * 与母本侧 `buildMotherDuos` 同一口径；第 3、4 只母本再成一组，落单的只在配窝建议里出现。
 * 学院 1:2 的三只卡不算普通「一公一母」线，不并进来（原样留在配窝建议里）。
 */
function buildStudDuos(layouts: readonly StudCardLayout[]): StudDuoGroup[] {
  const flat: Array<{ stud: NestPet; view: PairingView }> = [];
  for (const layout of layouts) {
    if (layout.kind === 'shared') {
      for (const view of layout.views) flat.push({ stud: layout.stud, view });
      continue;
    }
    const stud = studOfView(layout.view);
    if (stud) flat.push({ stud, view: layout.view });
  }
  const open = new Map<string, { stud: NestPet; views: PairingView[] }>();
  const groups: Array<{ stud: NestPet; views: PairingView[] }> = [];
  for (const { stud, view } of flat) {
    const waiting = open.get(stud.key);
    if (waiting) {
      waiting.views.push(view);
      open.delete(stud.key);
    } else {
      const group = { stud, views: [view] };
      open.set(stud.key, group);
      groups.push(group);
    }
  }
  return groups
    .filter(
      (group): group is { stud: NestPet; views: [PairingView, PairingView] } =>
        group.views.length === 2,
    )
    .map((group) => ({ stud: group.stud, views: group.views }));
}

/**
 * 一行「概率 + 性格 + 性别」：**每个性格一枚「50%固执 ♂」**。
 *
 * 2026-11-19 用户口径：卡片上方的蛋组也去掉（每只精灵卡左上角已有蛋组）；
 * 2026-11-18 口径：不标「普通 / 学院（绿窝）」档位，也不写「单组 / 双组 / 补 / 种公」。
 * 性别用图标（GenderMark）。
 */
function PairingHead({
  natures,
  genderShare,
  voiceDb,
  noWrap = false,
  alignEnd = false,
}: Pick<PairingView, 'natures' | 'genderShare'> & {
  voiceDb: number | null;
  /** 一公二母种公分组：子代性格 / 声音贴合母本、不得换行（2026-12-19 用户口径） */
  noWrap?: boolean;
  alignEnd?: boolean;
}) {
  return (
    <div
      className={`flex items-center gap-1 ${
        noWrap
          ? `flex-none flex-nowrap whitespace-nowrap${alignEnd ? ' justify-end' : ''}`
          : 'flex-wrap'
      }`}
      data-testid="pairing-head"
    >
      {natures.map(({ name, chance }) => (
        <span
          key={name}
          className={`md-nature-chip inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] leading-none font-semibold${
            noWrap ? ' shrink-0 whitespace-nowrap' : ''
          } ${
            chance > 0 ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-500'
          }`}
        >
          {percentLabel(chance * genderShare)}
          {name}
          <GenderMark gender="公" />
        </span>
      ))}
      {voiceDb !== null ? (
        <span
          className={`md-voice-db text-[10px] leading-none text-slate-500${noWrap ? ' shrink-0 whitespace-nowrap' : ''}`}
          data-testid="pairing-voice"
        >
          {voiceDb}dB
        </span>
      ) : null}
    </div>
  );
}

/** 空集合：没有传「这个号已收齐哪些组」时，蛋组标签一律保持原蓝色 */
const NO_COLLECTED_GROUPS: ReadonlySet<number> = new Set();

/**
 * 配窝卡里的一只精灵（2026-11-19 用户口径）：配窝建议卡与家园共用同一张紧凑卡。
 *
 * - 蛋组在左上角（编号不再显示）：**这个号已收齐的组显示绿色**，没收齐的保持原来的蓝色；
 * - 体型 / 声音奖牌放在蛋组下方；
 * - 分贝、身高、体重纵向排在性格下方；
 * - 头像 44、名字 11px；配窝建议的卡高 86px，卡底留一行盒子位置；
 *   家园卡高 70px，不写盒子（数据里也没有）。
 */
export interface PairCardPet {
  key: string;
  gameId: number | null;
  name: string;
  /** 完整名字（含形态）：`name` 只放基础名时用它做 title */
  fullName?: string;
  gender: '公' | '母' | '未知';
  nature: string;
  voiceDb?: number | null;
  medalBody?: string | null;
  heightPercent?: number | null;
  weightPercent?: number | null;
  /** 卡底小字：配窝建议是盒子位置；家园不写 */
  box?: string;
  /** 个体三维（2026-11-22 用户口径）：家园卡底部一行「物攻+8·生命+9·速度+10」 */
  individualBonuses?: readonly IndividualBonus[];
  /** 异色：头像用 icon_yise.png；不传 / false 仍用普通头像 */
  isShiny?: boolean;
}

export function PairingPetCard({
  pet,
  collectedGroupIds,
  academy = false,
  home = false,
  eggCard = false,
  hideMeasurements = false,
  statsWide = false,
  size = 'sm',
  testId = 'breed-pet-card',
  compactName = false,
  shiny = false,
  statsAboveBox = false,
}: {
  pet: PairCardPet;
  collectedGroupIds: ReadonlySet<number>;
  /** 住学院小窝：绿框，和普通窝的卡片区分开 */
  academy?: boolean;
  /** 家园版：70px（配窝建议 86px，多一行盒子位置） */
  home?: boolean;
  /**
   * 蛋卡（家园「待补母本」，2026-12-05）：这张卡上只有蛋物种、没有个体数据，
   * 隐藏右上角性别/性格块与底部个体三维条，只留蛋组 + 头像 + 名字。
   */
  eggCard?: boolean;
  /** 只有物种没有个体（母本缺口）：奖牌照画（目标奖牌），不写分贝/身高/体重，避免假装有数据 */
  hideMeasurements?: boolean;
  /** 窄弹层（选择亲本）给右侧数值更多列宽，避免 100dB / 100% 被截成 10、高1。 */
  statsWide?: boolean;
  /**
   * 卡片尺寸。`sm` = 家园 / 配窝建议那套（高 86，名字和右侧数值挤在一行）；
   * `lg` = 蛋详情与认领页的「实际父母」用（高 108，名字单独一行、字大一号）。
   * 2026-11-25 用户口径：蛋详情那张卡太挤，可以适当大一些。
   */
  size?: 'sm' | 'lg';
  /** 覆盖默认 data-testid（接单上窝复用这张卡时用 `home-demand-parent`） */
  testId?: string;
  /** 2026-12-19 用户口径：配窝卡片的精灵名字复用精灵背包同款压缩名（compactPetName） */
  compactName?: boolean;
  /** 异色配窝：头像走官方异色图（失败时 PetAvatar 自动退回普通图再退回首字） */
  shiny?: boolean;
  /**
   * 2026-12-26 口径（看板异色配窝卡）：盒位上方再压一行三项个体（固定顺序，缺项留空、全无写「—」
   * 并带「该快照未采集个体三维」说明）。只在配窝紧凑卡（非家园版、非蛋卡）生效；
   * 不传时卡高 86px、DOM 与文案保持原样。传了则卡高 96px，名字略上移，个体行在上、盒位行在下。
   */
  statsAboveBox?: boolean;
}) {
  const entry = pet.gameId != null ? speciesByGameId.get(pet.gameId) : undefined;
  const groups = (entry?.eggGroups ?? []).filter((groupId) => groupId >= 2 && groupId <= 15);
  const bodyIcon = petBodyMedalIcon(pet.medalBody, pet.weightPercent);
  const voiceIcon = petVoiceMedalIcon(pet.voiceDb);
  const sizeValue = getMyPetsSizeUnit() === 'value';
  const meters = heightMetersOf(entry?.heightSize, pet.heightPercent);
  const kilograms = weightKgOf(entry?.bodySize, pet.weightPercent);
  /** 名字完整显示（含形态后缀）；越长字号越小，保证一行放得下（2026-11-19） */
  const displayName = compactName ? compactPetName(pet.name) : pet.name;
  const nameClass = home
    ? 'text-[11px] leading-4'
    : displayName.length > 8
      ? 'text-[10px] leading-3'
      : displayName.length > 5
        ? 'text-[10px] leading-3'
        : 'text-[11px] leading-[14px]';
  const heightText =
    sizeValue && meters !== null ? `${meters.toFixed(2)}m` : formatPercent(pet.heightPercent);
  const weightText =
    sizeValue && kilograms !== null ? `${kilograms.toFixed(1)}kg` : formatPercent(pet.weightPercent);
  /**
   * 家园卡底部的个体三维（2026-11-22 用户口径）：固定三格一行，
   * 按抓包里的实际三维填，缺的那格留空（没有三维数据时整行留空）。
   *
   * 2026-11-24：区分「这份快照没采到三维」与「这三项真的没加成」——
   * 一项都没有时三格写「—」并给 tooltip，用户能看出是没采到，而不是这版没这功能。
   */
  const bonuses = home ? sortIndividualBonuses(pet.individualBonuses ?? []).slice(0, 3) : [];
  const bonusesMissing = home && bonuses.length === 0;
  /** 盒位上方那行个体（新口径可选布局）：只有显式开启且不是家园版 / 蛋卡时才画 */
  const bonusesAboveBox = statsAboveBox && !home && !eggCard;
  const stackedBonuses = bonusesAboveBox ? sortIndividualBonuses(pet.individualBonuses ?? []).slice(0, 3) : [];
  const stackedBonusesMissing = bonusesAboveBox && stackedBonuses.length === 0;
  const stackedBonusText = stackedBonuses.map((bonus) => `${bonus.name}+${bonus.value}`).join(' ');
  const large = size === 'lg';

  return (
    <article
      className={`relative min-w-0 overflow-hidden rounded-xl p-1.5 shadow-sm ${
        large ? 'h-[108px]' : bonusesAboveBox ? 'h-[96px]' : 'h-[86px]'
      } ${
        pet.gender === '母'
          ? 'bg-pink-50'
          : pet.gender === '公'
            ? 'bg-sky-50'
            : 'bg-slate-50'
      } ${
        academy
          ? 'border-2 border-emerald-500'
          : pet.gender === '母'
            ? 'border border-pink-200'
            : pet.gender === '公'
              ? 'border border-sky-200'
              : 'border border-slate-200'
      }`}
      data-testid={testId}
    >
      <header
        data-testid="pair-card-header"
        data-stats-wide={statsWide ? 'true' : 'false'}
        className={`absolute inset-x-1.5 top-1.5 z-10 grid items-start gap-0.5 overflow-hidden ${
          statsWide ? 'grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]' : 'grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]'
        }`}
      >
        <div className="flex min-w-0 flex-col items-start gap-px">
          {groups.map((groupId) => {
            const collected = collectedGroupIds.has(groupId);
            return (
              <span
                key={groupId}
                className={`max-w-full truncate rounded px-1 py-px text-[10px] leading-3 ${
                  collected
                    ? 'bg-emerald-100 font-medium text-emerald-700'
                    : 'bg-sky-100 text-sky-800'
                }`}
                title={collected ? `${groupName(groupId)}（已收齐）` : groupName(groupId)}
              >
                {groupName(groupId)}
              </span>
            );
          })}
          {bodyIcon || voiceIcon ? (
            <span className="mt-0.5 flex items-center gap-1" data-testid="breed-pet-medals">
              {bodyIcon ? (
                <img
                  src={bodyIcon}
                  alt={pet.medalBody ?? ''}
                  title={pet.medalBody ?? undefined}
                  className="h-3.5 w-3.5 drop-shadow-sm"
                />
              ) : null}
              {voiceIcon ? (
                <img
                  src={voiceIcon}
                  alt=""
                  title={`声音 ${pet.voiceDb}dB`}
                  className="h-3.5 w-3.5 drop-shadow-sm"
                />
              ) : null}
            </span>
          ) : null}
        </div>
        {eggCard ? null : (
          <div data-testid="pair-card-stats" className={`flex min-w-0 flex-col items-end gap-px text-slate-600 ${large ? 'text-[11px] leading-[14px]' : home ? 'text-[10px] leading-[13px]' : 'text-[10px] leading-3'}`}>
            <span className="flex min-w-0 items-center justify-end gap-0.5">
              <GenderMark gender={pet.gender} />
              <span
                className="inline-flex max-w-full items-center truncate rounded bg-amber-100 px-1 text-[10px] leading-3 font-medium text-amber-900"
                title={pet.nature}
              >
                {pet.nature}
              </span>
            </span>
            {!hideMeasurements ? (
              <>
                <span className="whitespace-nowrap">
                  {pet.voiceDb != null ? `${pet.voiceDb}dB` : '—'}
                </span>
                <span className="whitespace-nowrap">高{heightText}</span>
                <span className="whitespace-nowrap">重{weightText}</span>
              </>
            ) : null}
          </div>
        )}
      </header>
      <div className={`absolute left-1/2 top-[6px] flex -translate-x-1/2 items-center justify-center ${large ? 'h-[46px] w-[46px]' : 'h-11 w-11'}`}>
        <PetAvatar gameId={pet.gameId} name={pet.name} size={44} shiny={shiny || Boolean(pet.isShiny)} />
      </div>
      <h4
        className={`absolute inset-x-1 truncate text-center font-bold text-slate-900 ${
          large
            ? bonusesAboveBox
              ? 'top-[54px] text-[12px] leading-[14px]'
              : 'top-[62px] text-[12px] leading-4'
            : home
              ? 'top-[52px]'
              : bonusesAboveBox
                ? `top-[52px] ${displayName.length > 5 ? 'text-[10px]' : 'text-[11px]'} leading-[13px]`
                : 'top-[56px]'
        } ${large || (bonusesAboveBox && !home) ? '' : nameClass}`}
        title={pet.fullName ?? pet.name}
      >
        {displayName}
      </h4>
      {home && !eggCard ? (
        <div
          className={`absolute inset-x-0 bottom-0 flex divide-x divide-slate-300/70 border-t border-slate-300/60 text-center leading-none text-slate-600 ${large ? 'h-5 text-[10px]' : 'h-4 text-[10px]'}`}
          data-testid="breed-pet-stats"
          title={bonusesMissing ? '该快照未采集个体三维' : undefined}
        >
          {[0, 1, 2].map((index) => {
            const bonus = bonuses[index];
            return (
              <span
                key={index}
                className="flex w-1/3 min-w-0 items-center justify-center"
                data-testid={`breed-pet-stat-${index}`}
              >
                {bonus ? `${bonus.name}+${bonus.value}` : bonusesMissing ? '—' : ''}
              </span>
            );
          })}
        </div>
      ) : null}
      {bonusesAboveBox ? (
        <div
          className={`absolute inset-x-0 ${large ? 'top-[70px]' : 'top-[66px]'} flex h-3 divide-x divide-slate-300/70 border-t border-slate-300/60 text-center text-[10px] leading-3 text-slate-600`}
          data-testid="breed-pet-individuals"
          title={stackedBonusesMissing ? '该快照未采集个体三维' : stackedBonusText}
        >
          {[0, 1, 2].map((index) => {
            const bonus = stackedBonuses[index];
            return (
              <span
                key={index}
                className="flex w-1/3 min-w-0 items-center justify-center whitespace-nowrap"
                data-testid={`breed-pet-individual-${index}`}
              >
                {bonus ? `${bonus.name}+${bonus.value}` : stackedBonusesMissing ? '—' : ''}
              </span>
            );
          })}
        </div>
      ) : null}
      {pet.box ? (
        <p
          className={`absolute inset-x-1 ${
            bonusesAboveBox ? (large ? 'top-[83px]' : 'top-[79px]') : 'top-[72px]'
          } truncate text-center text-[10px] leading-3 text-slate-500`}
          title={pet.box}
          data-testid={bonusesAboveBox ? 'breed-pet-box' : undefined}
        >
          {pet.box}
        </p>
      ) : null}
    </article>
  );
}

/**
 * 母本线卡头的性格概率：推荐性格（目标）优先，后面补上双亲自己的性格。
 * 这样即使推荐性格没命中双亲，卡头也有「性格 + 百分比 + 性别」，不会只剩蛋组 / dB
 * （2026-11-19 用户反馈）。
 */
const motherNatureChances = (
  mother: NestPet,
  father: NestPet,
  recommendedNatures: readonly string[],
  femaleChance: number,
): Array<{ nature: string; chance: number }> => {
  const chanceOf = (nature: string): number =>
    femaleChance * recommendedNatureChance(mother.nature, father.nature, [nature]);
  /** 只有双方都不是八大性格时，才把非八大性格也写出来；一方是八大就只写八大那一方 */
  const bothNonEight =
    Boolean(mother.nature) &&
    Boolean(father.nature) &&
    !EIGHT_NATURES.has(mother.nature) &&
    !EIGHT_NATURES.has(father.nature);
  const parentNatures = [mother.nature, father.nature].filter(
    (nature) => nature && (bothNonEight || EIGHT_NATURES.has(nature)),
  );
  const byNature = new Map<string, number>();
  // 2026-11-20 用户口径：有推荐性格就只按推荐写，不再把双亲自己的性格混进来
  const natures = recommendedNatures.length > 0 ? recommendedNatures : parentNatures;
  for (const nature of natures) {
    if (!nature) continue;
    const chance = chanceOf(nature);
    if (chance > 0) byNature.set(nature, Math.max(byNature.get(nature) ?? 0, chance));
  }
  return [...byNature].map(([nature, chance]) => ({ nature, chance }));
};

/**
 * 公不是八大性格时的标记（2026-11-19 用户口径）。
 *
 * 母本概率上它和八大公一样（母本自己带了推荐性格），但这只公补不了任何种公格；
 * 只有这一组实在没有八大公时才会退回来用它，所以要标出来，别让用户以为推荐错了。
 */
const NonEightStudNote = ({ nature }: { nature: string }) =>
  EIGHT_NATURES.has(nature) ? null : (
    <span
      className="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[10px] leading-none font-medium text-slate-500"
      title="这只公的性格不在八大里，补不了种公格；这一组没有八大公时才用它配母本"
      data-testid="mother-non-eight-stud"
    >
      非八大公·仅补母本
    </span>
  );

/** 少母精灵（出母 < 50%）才标出母率：这是游戏写死的公母比例（2026-11-20 用户口径） */
function FemaleScarceNote({
  femaleChance,
  effectiveChance,
}: {
  femaleChance: number;
  /** 性格概率 × 出母比例的实际到手概率；传了就在「出母」后面补「到手」 */
  effectiveChance?: number;
}) {
  if (!(femaleChance > 0 && femaleChance < 0.5)) return null;
  return (
    <span
      className="inline-flex shrink-0 items-center whitespace-nowrap rounded bg-rose-50 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-rose-600"
      title="这个蛋出母比例低（游戏写死的公母比例）"
      data-testid="mother-female-rate"
    >
      出母 {percentLabel(femaleChance)}
      {effectiveChance != null ? ` · 到手 ${percentLabel(effectiveChance)}` : ''}
    </span>
  );
}

/** 母本卡头：性格概率 + 平均分贝 + 非八大公标记（与配窝建议卡同一套卡头，2026-11-19 统一） */
export function MotherCardHead({
  targetGender = '母',
  natures,
  voiceDb,
  fatherNature,
  femaleChance,
  moreNatures = 0,
  naturesTitle,
  effectiveChance,
  hideTotal = false,
  noWrap = false,
  alignEnd = false,
  testId,
}: {
  targetGender?: '公' | '母';
  natures: Array<{ nature: string; chance: number }>;
  voiceDb: number | null;
  /** 公的性格；求助卡没有具体公，传空字符串，不显示「非八大公」 */
  fatherNature?: string;
  femaleChance: number;
  /** 求助卡推荐性格不止一个时，卡头补「+N」，完整列表放 title */
  moreNatures?: number;
  naturesTitle?: string;
  /** 性格概率 × 出母比例的实际到手概率（求助卡写「到手 12%」） */
  effectiveChance?: number;
  /**
   * 不补「合计」（2026-12-07 用户口径，跨号传蛋卡）：
   * 卡头只逐个列性格概率，不再给合计；百分比和性别符号仍然保留。
   */
  hideTotal?: boolean;
  /** 一公二母卡头：子代性格 + 声音排一行，不得换行（2026-12-19 用户口径） */
  noWrap?: boolean;
  /** 配合 noWrap：右列母本的卡头靠右对齐，贴着自己的卡片 */
  alignEnd?: boolean;
  testId: string;
}) {
  return (
    <div
      className={`flex items-center gap-1 ${
        noWrap
          ? `flex-none flex-nowrap whitespace-nowrap${alignEnd ? ' justify-end' : ''}`
          : 'flex-1 flex-wrap'
      }`}
      data-testid={testId}
    >
      {natures.map(({ nature, chance }) => (
        <span
          key={nature}
          className={`md-nature-chip inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] leading-none font-semibold${
            noWrap ? ' shrink-0 whitespace-nowrap' : ''
          } ${
            chance > 0 ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-500'
          }`}
        >
          {percentLabel(chance)}
          {nature}
          <GenderMark gender={targetGender} />
        </span>
      ))}
      {natures.length > 1 && !hideTotal ? (
        <span className={`md-total text-[10px] leading-none text-slate-400${noWrap ? ' shrink-0 whitespace-nowrap' : ''}`}>
          合计 {percentLabel(natures.reduce((sum, item) => sum + item.chance, 0))}
        </span>
      ) : null}
      {voiceDb !== null ? (
        <span className={`md-voice-db text-[10px] leading-none text-slate-500${noWrap ? ' shrink-0 whitespace-nowrap' : ''}`}>
          {voiceDb}dB
        </span>
      ) : null}
      <FemaleScarceNote femaleChance={femaleChance} effectiveChance={effectiveChance} />
      {moreNatures > 0 ? (
        <span className={`text-[10px] leading-none text-slate-400${noWrap ? ' shrink-0' : ''}`} title={naturesTitle}>
          +{moreNatures}
        </span>
      ) : null}
      {fatherNature ? <NonEightStudNote nature={fatherNature} /> : null}
    </div>
  );
}

/**
 * 配窝建议的懒加载哨兵（2026-12-18 用户口径：去掉「显示更多 +20 条」按钮，改为滚动到底自动加载）。
 *
 * 组件把 ref 挂到列表末尾的一个元素上：它进入视口附近（root=null，横屏内部容器滚动也能触发）
 * 就调 loadMore 多放一页；没有 IntersectionObserver（老 WebView / 单测）时退回看门狗式 window
 * scroll 判定。until 为 true（全部加载完）时不观察、不渲染哨兵。
 */
const LAZY_ROOT_MARGIN = '400px 0px';

export function LazySentinel({
  until,
  loadMore,
  testId,
  tone,
  label,
}: {
  until: boolean;
  loadMore: () => void;
  testId: string;
  tone: 'sky' | 'amber';
  label: string;
}) {
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loadRef = useRef(loadMore);
  loadRef.current = loadMore;

  useEffect(() => {
    if (until) return;
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const fire = () => loadRef.current();
    if (typeof IntersectionObserver !== 'undefined') {
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) fire();
        },
        { root: null, rootMargin: LAZY_ROOT_MARGIN },
      );
      observer.observe(sentinel);
      return () => observer.disconnect();
    }
    // 兜底：无 IntersectionObserver 时退回 window 滚动（竖屏）
    const onScroll = () => {
      const doc = document.documentElement;
      if (window.scrollY + window.innerHeight >= doc.scrollHeight - 400) fire();
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [until]);

  if (until) return null;
  return (
    <>
      <div ref={sentinelRef} aria-hidden data-testid={testId} data-stagger-skip />
      <p
        data-stagger-skip
        className={`mt-1.5 text-center text-[11px] ${
          tone === 'sky' ? 'text-sky-600' : 'text-amber-700'
        }`}
      >
        {label}
      </p>
    </>
  );
}

/**
 * 配窝卡右上角的「占窝」圆圈（2026-11-20 用户口径）：
 * 默认不勾 = 不占窝；种公卡和母本卡勾的是同一个窝数，由 NestPlanCard 统一记。
 */
function NestPickButton({
  picked,
  onToggle,
  label,
}: {
  picked: boolean;
  onToggle?: () => void;
  /** 读屏用：写清勾的是哪一对，不只是一个空圆圈 */
  label: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={picked}
      aria-label={label}
      title={picked ? '取消勾选' : '勾选这组配窝'}
      data-testid="nest-pick"
      onClick={(event) => {
        event.stopPropagation();
        onToggle?.();
      }}
      className="absolute right-0.5 top-0.5 z-20 flex h-7 w-7 items-center justify-center"
    >
      {/* 视觉圆圈 18px，点击区域 28px：手机上不用瞄准 */}
      <span
        className={`flex h-[18px] w-[18px] items-center justify-center rounded-full border-2 transition-colors ${
          picked
            ? 'border-emerald-500 bg-emerald-500 text-on-accent'
            : 'border-slate-300 bg-white active:bg-slate-100'
        }`}
      >
        {picked ? (
          <svg viewBox="0 0 12 12" className="h-2.5 w-2.5" aria-hidden="true">
            <path
              d="M2.5 6.2 4.9 8.6 9.5 3.6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : null}
      </span>
    </button>
  );
}

/**
 * 「一公二母」竖屏三卡行用的精灵背包竖屏同款卡片（2026-12-19 用户口径）：
 * 复用 `PetCardPortrait`（竖屏四列背包卡，卡宽 ~86.5 设计），把 NestPet 的字段映射到
 * 它需要的展示项：蛋组（这张卡固定显示蛋组）、声音 dB、奖牌、成长数据（跟背包的
 * 身高 / 体重与数值 / 百分比偏好）、个体三维 + 盒位（2026-12-19 用户口径：底部
 * 「账号名换成个体」——不写账号名，换成这只精灵的个体三维；老备份没有三维时写「—」）。
 */
function NestPetPortraitCard({ pet }: { pet: NestPet }) {
  const entry = speciesByGameId.get(pet.gameId);
  const eggGroups = (entry?.eggGroups ?? [])
    .filter((groupId) => groupId >= 2 && groupId <= 15)
    .map((groupId) => groupName(groupId));
  const bodyIcon = petBodyMedalIcon(pet.medalBody, pet.weightPercent);
  const voiceIcon = petVoiceMedalIcon(pet.voiceDb);
  const sizeValue = getMyPetsSizeUnit() === 'value';
  const detailMetric = getMyPetsCardDetail();
  const kilograms = weightKgOf(entry?.bodySize, pet.weightPercent);
  const weightText =
    sizeValue && kilograms !== null ? `${kilograms.toFixed(1)}kg` : formatPercent(pet.weightPercent);
  const meters = heightMetersOf(entry?.heightSize, pet.heightPercent);
  const heightText =
    sizeValue && meters !== null ? `${meters.toFixed(2)}m` : formatPercent(pet.heightPercent);
  const detailText = detailMetric === 'height' ? `高${heightText}` : `重${weightText}`;
  const bonuses = sortIndividualBonuses([...(pet.individualBonuses ?? [])]).slice(0, 3);
  const individualText =
    bonuses.length > 0 ? bonuses.map((bonus) => `${bonus.name}+${bonus.value}`).join(' ') : '—';
  const boxLine = pet.box ?? '';
  const individualTitle = bonuses.length > 0 ? individualText : '该快照未采集个体三维';
  const position = boxLine ? `${individualTitle}·${boxLine}` : individualTitle;
  return (
    <PetCardPortrait
      name={pet.name}
      gender={pet.gender}
      avatarGameId={pet.gameId}
      isShiny={false}
      eggGroups={eggGroups}
      labelUnit="eggGroup"
      nature={pet.nature}
      bodyIcon={bodyIcon}
      bodyName={pet.medalBody}
      voiceIcon={voiceIcon}
      voiceName={voiceMedalName(pet.voiceDb)}
      voiceDb={pet.voiceDb}
      detailText={detailText}
      accountLine={individualText}
      boxLine={boxLine}
      position={position}
    />
  );
}

/**
 * 可点的母本卡（2026-12-07 用户口径）：点开复用家园「母本详情」悬浮窗。
 *
 * 只有上层传了 `onOpenMother` 才包可点击外壳——收集页、蛋仓等其他调用方保持原样，
 * 不会因为这次改动凭空多出点击态。点击区域就是卡片本身，不加任何标记。
 */
function ClickablePairCard({
  node,
  anchor,
  partners,
  collectedGroupIds,
  academy = false,
  onOpenMother,
  testId = 'mother-clickable',
  portrait = false,
  compactName = false,
}: {
  /** 卡片上显示的精灵（种公卡就是种公） */
  node: NestPet;
  /** 悬浮窗展示的母本：点种公卡时传对应的母本，默认本卡 */
  anchor?: NestPet;
  partners: readonly NestPet[];
  collectedGroupIds: ReadonlySet<number>;
  academy?: boolean;
  onOpenMother?: (mother: NestPet, partners: readonly NestPet[]) => void;
  testId?: string;
  /** 竖屏「一公二母」三卡行：画精灵背包竖屏同款卡（PetCardPortrait），不画配窝紧凑卡 */
  portrait?: boolean;
  /** 横屏配窝紧凑卡：名字改用精灵背包同款压缩名 */
  compactName?: boolean;
}) {
  const card = portrait ? (
    <NestPetPortraitCard pet={node} />
  ) : (
    <PairingPetCard
      pet={node}
      collectedGroupIds={collectedGroupIds}
      academy={academy}
      compactName={compactName}
    />
  );
  if (!onOpenMother) return card;
  const target = anchor ?? node;
  return (
    <div
      role="button"
      tabIndex={0}
      className="min-w-0 cursor-pointer rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500"
      data-testid={testId}
      onClick={() => onOpenMother(target, partners)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onOpenMother(target, partners);
      }}
    >
      {card}
    </div>
  );
}

/** 母本配窝：一条「未收集母本 × 公」的线（同种时同时补种公，记双收益） */
function MotherPairingCard({
  pairing,
  collectedGroupIds,
  low = false,
  picked = false,
  onTogglePick,
  onOpenMother,
}: {
  pairing: MotherNestPairing;
  collectedGroupIds: ReadonlySet<number>;
  /** 点母本卡：交给上层开家园同款母本详情（2026-12-07） */
  onOpenMother?: (mother: NestPet, partners: readonly NestPet[]) => void;
  /** 本号内概率不到 30% 的线：列出来，勾选后同样占窝（2026-11-20 用户口径） */
  low?: boolean;
  /** 卡片右上角的占窝圆圈（2026-11-20） */
  picked?: boolean;
  onTogglePick?: () => void;
}) {
  /** 每个推荐性格单独算「出母 × 拿到这个性格」：6~30 个百分点的独立目标 */
  const natureChances = motherNatureChances(
    pairing.mother,
    pairing.father,
    pairing.recommendedNatures,
    pairing.femaleChance,
  );
  const voiceDb = averageVoiceOf([pairing.mother, pairing.father]);
  return (
    <li
      className={`relative list-none rounded-xl border-l-4 bg-slate-50 px-2 py-2 ${
        low ? 'border-slate-300' : 'border-amber-400'
      } ${picked ? 'ring-1 ring-emerald-300' : ''}`}
      data-testid="mother-pairing"
      data-low={low ? 'true' : undefined}
      data-picked={picked ? 'true' : undefined}
    >
      <NestPickButton
        picked={picked}
        onToggle={onTogglePick}
        label={`${picked ? '取消勾选' : '勾选'}：${pairing.mother.name} × ${pairing.father.name}`}
      />
      <div className="flex items-start gap-1.5 pr-7">
        <span
          className={`mt-1 inline-block h-2 w-2 shrink-0 rounded-full ${
            low ? 'bg-slate-300' : 'bg-amber-400'
          }`}
          aria-hidden="true"
        />
        <MotherCardHead
          natures={natureChances}
          voiceDb={voiceDb}
          fatherNature={pairing.father.nature}
          femaleChance={pairing.femaleChance}
          testId="mother-pairing-head"
        />
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-1">
        <ClickablePairCard
          node={pairing.mother}
          partners={[pairing.father]}
          collectedGroupIds={collectedGroupIds}
          onOpenMother={onOpenMother}
        />
        <ClickablePairCard
          node={pairing.father}
          anchor={pairing.mother}
          partners={[pairing.father]}
          collectedGroupIds={collectedGroupIds}
          onOpenMother={onOpenMother}
          testId="stud-clickable"
        />
      </div>
      {low ? (
        <div className="mt-1 flex justify-end">
        </div>
      ) : (
        <div className="mt-1 flex items-center justify-between gap-2">
          <p
            className="min-w-0 truncate text-[11px] font-medium text-amber-700"
            data-testid="mother-pairing-action"
          >
            本号自己配
          </p>
        </div>
      )}
    </li>
  );
}

/** 跨号母本建议：源号最高概率的一对 → 传蛋过来 */
function MotherTaskCard({
  task,
  targets,
  collectedGroupIds,
  picked = false,
  onTogglePick,
  readOnly = false,
  onOpenMother,
}: {
  task: MotherNestTask;
  /** 这一对要传给哪些号（同一对只出现一次，2026-11-20） */
  targets: string[];
  collectedGroupIds: ReadonlySet<number>;
  /** 点母本卡：交给上层开家园同款母本详情（2026-12-07） */
  onOpenMother?: (mother: NestPet, partners: readonly NestPet[]) => void;
  /** 卡片右上角的占窝圆圈（2026-11-20） */
  picked?: boolean;
  onTogglePick?: () => void;
  /** 本号缺口卡：别人补我，只读；窝在出蛋号上，不占本号（2026-11-24） */
  readOnly?: boolean;
}) {
  const natureChances = motherNatureChances(
    task.mother,
    task.father,
    task.recommendedNatures,
    task.femaleChance,
  );
  const voiceDb = averageVoiceOf([task.mother, task.father]);

  return (
    <li
      className={`relative list-none rounded-xl border-l-4 border-sky-400 bg-slate-50 px-2 py-2 ${
        picked ? 'ring-1 ring-emerald-300' : ''
      }`}
      data-testid="mother-task"
      data-picked={picked ? 'true' : undefined}
      data-readonly={readOnly ? 'true' : undefined}
    >
      {readOnly ? null : (
        <NestPickButton
          picked={picked}
          onToggle={onTogglePick}
          label={`${picked ? '取消勾选' : '勾选'}：${task.mother.name} × ${task.father.name}`}
        />
      )}
      <div className={`flex items-start gap-1.5 ${readOnly ? 'pr-1' : 'pr-7'}`}>
        <MotherCardHead
          natures={natureChances}
          voiceDb={voiceDb}
          fatherNature={task.father.nature}
          femaleChance={task.femaleChance}
          hideTotal
          testId="mother-task-head"
        />
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-1">
        <ClickablePairCard
          node={task.mother}
          partners={[task.father]}
          collectedGroupIds={collectedGroupIds}
          onOpenMother={onOpenMother}
        />
        <ClickablePairCard
          node={task.father}
          anchor={task.mother}
          partners={[task.father]}
          collectedGroupIds={collectedGroupIds}
          onOpenMother={onOpenMother}
          testId="stud-clickable"
        />
      </div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <p
          className="min-w-0 truncate text-[11px] font-semibold text-sky-700"
          data-testid="mother-task-flow"
        >
          {readOnly
            ? `从 ${task.sourceAccount} 传蛋 · 不占本号窝`
            : `传给 ${targets.slice(0, 2).join('、')}${targets.length > 2 ? ` 等 ${targets.length} 个号` : ''}`}
        </p>
      </div>
    </li>
  );
}

/**
 * 「一公二母」分组（2026-12-19 用户口径）：
 * 一只种公能补两个母本缺口，和「配窝建议 / 低概率」同级的第三个分组；
 * 一组一行三张精灵卡，按 母-公-母 横排，种公只画一次，两只母本各带自己的性格概率卡头。
 * 整组共用右上角一个占窝圆圈：勾一次把两条线的占窝键一起写上（共 3 个窝位）。
 * 竖屏三张（每张仅约 90~101px 宽）用精灵背包竖屏同款卡（PetCardPortrait，见 `portrait`）；
 * 横屏沿用配窝紧凑卡。
 */
function MotherDuoCard({
  items,
  collectedGroupIds,
  picked = false,
  readOnly = false,
  portrait = false,
  onTogglePick,
  onOpenMother,
}: {
  items: readonly [MotherHighItem, MotherHighItem];
  collectedGroupIds: ReadonlySet<number>;
  picked?: boolean;
  readOnly?: boolean;
  /** 竖屏：三张精灵卡改画精灵背包竖屏同款卡（PetCardPortrait） */
  portrait?: boolean;
  onTogglePick?: () => void;
  onOpenMother?: (mother: NestPet, partners: readonly NestPet[]) => void;
}) {
  const [first, second] = items;
  const motherOf = (item: MotherHighItem): NestPet =>
    item.kind === 'local' ? item.pairing.mother : item.task.mother;
  const fatherOf = (item: MotherHighItem): NestPet =>
    item.kind === 'local' ? item.pairing.father : item.task.father;
  const father = fatherOf(first);
  const motherA = motherOf(first);
  const motherB = motherOf(second);
  const local = first.kind === 'local';
  const flowOf = (item: MotherHighItem): string => {
    if (item.kind === 'local') return '本号自己配';
    if (item.readOnly) return `从 ${item.task.sourceAccount} 传蛋 · 不占本号窝`;
    return `传给 ${item.targets.slice(0, 2).join('、')}${
      item.targets.length > 2 ? ` 等 ${item.targets.length} 个号` : ''
    }`;
  };
  const flows = [...new Set(items.map(flowOf))];
  const renderMotherHead = (item: MotherHighItem, alignEnd: boolean) => {
    const mother = motherOf(item);
    const itemFather = fatherOf(item);
    const recommended = item.kind === 'local' ? item.pairing.recommendedNatures : item.task.recommendedNatures;
    const femaleChance = item.kind === 'local' ? item.pairing.femaleChance : item.task.femaleChance;
    const natureChances = motherNatureChances(mother, itemFather, recommended, femaleChance);
    const voiceDb = averageVoiceOf([mother, itemFather]);
    return (
      <MotherCardHead
        natures={natureChances}
        voiceDb={voiceDb}
        fatherNature={itemFather.nature}
        femaleChance={femaleChance}
        hideTotal={item.kind === 'transfer'}
        noWrap
        alignEnd={alignEnd}
        testId={item.kind === 'local' ? 'mother-pairing-head' : 'mother-task-head'}
      />
    );
  };
  return (
    <li
      className={`duo-card relative list-none rounded-xl border-l-4 bg-slate-50 ${
        // 无文案卡头：可勾选的卡顶部给右上角占窝圆圈留出 32px；只读卡没有圆圈，不用留
        readOnly ? 'px-2 py-2' : 'px-2 pb-2 pt-8'
      } ${
        local ? 'border-amber-400' : 'border-sky-400'
      } ${picked ? 'ring-1 ring-emerald-300' : ''}`}
      data-testid="mother-duo-card"
      data-picked={picked ? 'true' : undefined}
      data-readonly={readOnly ? 'true' : undefined}
    >
      {readOnly ? null : (
        <NestPickButton
          picked={picked}
          onToggle={onTogglePick}
          label={`${picked ? '取消勾选' : '勾选'}：一公二母 ${father.name} × ${motherA.name}、${motherB.name}`}
        />
      )}
      {/*
       * 2026-12-19 用户口径：配窝卡片里「一公二母…」那一行文案去掉（页签已经写着分组名）。
       * 子代性格 / 声音不得换行，且要贴合自己的母本：两行卡头同处卡片上方一行，
       * 左母本卡头左对齐贴左卡、右母本卡头右对齐贴右卡，紧挨着下面的三张精灵卡。
       */}
      <div
        className="duo-heads flex min-w-0 items-center justify-between gap-1.5"
        data-testid="mother-duo-heads"
      >
        <div className="flex min-w-0 items-center" data-testid="mother-duo-mother-a-head">
          {renderMotherHead(first, false)}
        </div>
        <div className="flex min-w-0 items-center" data-testid="mother-duo-mother-b-head">
          {renderMotherHead(second, true)}
        </div>
      </div>
      {/* 一行三张卡（母-公-母）：种公只画一次 */}
      <div className="duo-cards mt-1.5 grid grid-cols-3 items-end gap-1" data-testid="mother-duo-cards">
        <ClickablePairCard
          node={motherA}
          partners={[father]}
          collectedGroupIds={collectedGroupIds}
          onOpenMother={onOpenMother}
          portrait={portrait}
          compactName
        />
        <ClickablePairCard
          node={father}
          anchor={motherA}
          partners={[father]}
          collectedGroupIds={collectedGroupIds}
          onOpenMother={onOpenMother}
          testId="stud-clickable"
          portrait={portrait}
          compactName
        />
        <ClickablePairCard
          node={motherB}
          partners={[father]}
          collectedGroupIds={collectedGroupIds}
          onOpenMother={onOpenMother}
          portrait={portrait}
          compactName
        />
      </div>
      <p
        className={`mt-1 min-w-0 truncate text-[11px] font-semibold ${
          local ? 'text-amber-700' : 'text-sky-700'
        }`}
        data-testid="mother-duo-action"
      >
        {flows.join(' · ')}
      </p>
    </li>
  );
}

/**
 * 种公推荐的「一公二母」分组卡（2026-12-19 用户口径：种公建议也缺这个同级分组，
 * 以及刚才提到的全部要求）：一只种公 + 两只母本一行三张（母-公-母），种公只画一次；
 * 没有「一公二母」文案行；两只母本的子代性格 / 声音卡头同处卡片上方一行，
 * 左对齐贴左卡、右对齐贴右卡且不换行；竖屏三张用精灵背包竖屏同款卡；横屏精灵名用压缩名；
 * 整组一个占窝圆圈，一次写两条 stud pick key（2 母 + 共用 1 公 = 3 窝）。
 */
function StudDuoCard({
  duo,
  account,
  receivers,
  collectedGroupIds,
  picked = false,
  portrait = false,
  onTogglePick,
  onOpenMother,
}: {
  duo: StudDuoGroup;
  account: string;
  receivers: string[];
  collectedGroupIds: ReadonlySet<number>;
  picked?: boolean;
  portrait?: boolean;
  onTogglePick?: () => void;
  onOpenMother?: (mother: NestPet, partners: readonly NestPet[]) => void;
}) {
  const { stud } = duo;
  const [first, second] = duo.views;
  const motherA = first.mother;
  const motherB = second.mother;
  const headOf = (view: PairingView, alignEnd: boolean) => (
    <PairingHead
      natures={view.natures}
      genderShare={view.genderShare}
      voiceDb={averageVoiceOf([view.left, ...view.partners])}
      noWrap
      alignEnd={alignEnd}
    />
  );
  return (
    <li
      className={`duo-card relative list-none rounded-xl border-l-4 bg-slate-50 px-2 pb-2 pt-8 ${
        picked ? 'ring-1 ring-emerald-300' : ''
      }`}
      style={{ borderLeftColor: first.color }}
      data-testid="stud-duo-card"
      data-layout="shared-stud-duo"
      data-picked={picked ? 'true' : undefined}
    >
      <NestPickButton
        picked={picked}
        onToggle={onTogglePick}
        label={`${picked ? '取消勾选' : '勾选'}：一公二母 ${stud.name} 的 2 个窝（${motherA.name}、${motherB.name}）`}
      />
      <div
        className="duo-heads flex min-w-0 items-center justify-between gap-1.5"
        data-testid="stud-duo-heads"
      >
        <div className="flex min-w-0 items-center" data-testid="stud-duo-mother-a-head">
          {headOf(first, false)}
        </div>
        <div className="flex min-w-0 items-center" data-testid="stud-duo-mother-b-head">
          {headOf(second, true)}
        </div>
      </div>
      <div
        className="duo-cards mt-1.5 grid grid-cols-3 items-end gap-1"
        data-testid="stud-duo-cards"
      >
        <ClickablePairCard
          node={motherA}
          partners={first.partners}
          collectedGroupIds={collectedGroupIds}
          onOpenMother={onOpenMother}
          portrait={portrait}
          compactName
        />
        <ClickablePairCard
          node={stud}
          anchor={motherA}
          partners={first.partners}
          collectedGroupIds={collectedGroupIds}
          onOpenMother={onOpenMother}
          testId="stud-clickable"
          portrait={portrait}
          compactName
        />
        <ClickablePairCard
          node={motherB}
          partners={second.partners}
          collectedGroupIds={collectedGroupIds}
          onOpenMother={onOpenMother}
          portrait={portrait}
          compactName
        />
      </div>
      {receivers.length > 0 ? (
        <p
          className="mt-1 text-center text-[11px] font-medium text-sky-700"
          data-testid="stud-duo-receivers"
        >
          {account} → {receivers.slice(0, 3).join('、')}
          {receivers.length > 3 ? ` 等 ${receivers.length} 个号` : ''}
        </p>
      ) : null}
    </li>
  );
}

/** 本号没有这只母本时，右边不再是「去求助」按钮，只留一张同高的空位卡（2026-12-08 小组下线）。 */
function MissingMotherCard() {
  return (
    <div
      data-testid="mother-help-action-card"
      className="flex h-[86px] flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-200 bg-white p-1.5 text-slate-400"
    >
      <span className="text-[11px] font-semibold">本号还没有这只母本</span>
    </div>
  );
}
/**
 * 求助里的一只母本（2026-11-20 用户口径）：
 * - 本号有这只母本：左右两张真实精灵卡（母本 + 配对种公）；
 * - 本号没有这只母本：左边只写缺口物种卡（不编分贝/身高/体重/奖牌），右边留同高空位卡。
 * 卡头写子代推荐性格概率、出母比例和实际到手概率。
 */
function MotherHelpCard({
  help,
  collectedGroupIds,
  targetBodyMedal,
  targetVoiceDb,
  onOpenMother,
}: {
  help: MotherHelpItem;
  collectedGroupIds: ReadonlySet<number>;
  targetBodyMedal?: string | null;
  targetVoiceDb?: number | null;
  /** 点母本卡：交给上层开家园同款母本详情（2026-12-07） */
  onOpenMother?: (mother: NestPet, partners: readonly NestPet[]) => void;
}) {
  const mother = help.mother;
  const father = help.father;
  /** 卡头按推荐性格逐个写「到手概率」（已乘出母比例） */
  const natureChances =
    help.natureChances ?? [
      {
        nature: help.recommendedNatures[0] ?? '不限',
        chance: help.bestNatureChance * help.femaleChance,
      },
    ];
  /** 缺口物种卡上写卡头第一个有概率的性格，避免卡头写急躁、卡上写胆小 */
  const nature =
    natureChances.find((item) => item.chance > 0)?.nature ??
    natureChances[0]?.nature ??
    help.recommendedNatures[0] ??
    '不限';
  const missingPet: PairCardPet = {
    key: `help-${help.eggGameId}`,
    gameId: help.eggGameId,
    name: help.eggName,
    gender: '母',
    nature,
    voiceDb: targetVoiceDb ?? null,
    medalBody: targetBodyMedal ?? null,
    box: '未收集',
  };
  return (
    <li className="list-none rounded-xl border-l-4 border-slate-300 bg-slate-50 px-2 py-2" data-testid="mother-help">
      <div className="flex items-start gap-1.5">
        <span
          className="mt-1 inline-block h-2 w-2 shrink-0 rounded-full bg-slate-300"
          aria-hidden="true"
        />
        <MotherCardHead
          natures={natureChances}
          voiceDb={mother && father ? averageVoiceOf([mother, father]) : null}
          fatherNature={father?.nature ?? ''}
          femaleChance={1}
          testId="mother-help-head"
        />
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-1">
        {mother && father ? (
          <>
            <ClickablePairCard
              node={mother}
              partners={[father]}
              collectedGroupIds={collectedGroupIds}
              onOpenMother={onOpenMother}
            />
            <ClickablePairCard
              node={father}
              anchor={mother}
              partners={[father]}
              collectedGroupIds={collectedGroupIds}
              onOpenMother={onOpenMother}
              testId="stud-clickable"
            />
          </>
        ) : (
          <>
            <PairingPetCard pet={missingPet} collectedGroupIds={collectedGroupIds} hideMeasurements />
            <MissingMotherCard />
          </>
        )}
      </div>
    </li>
  );
}

/** 配对卡片：一条配窝建议（左侧色条 + 圆点 = 摆位图里那条线的颜色，便于对号入座） */
function PairingCard({
  view,
  testId,
  receivers,
  collectedGroupIds,
  picked = false,
  onTogglePick,
}: {
  view: PairingView;
  testId: string;
  /** 这一格还有哪些号在等蛋（缺口分工算出来的收蛋方） */
  receivers: string[];
  /** 本号已经收齐的蛋组（卡里标绿） */
  collectedGroupIds: ReadonlySet<number>;
  /** 卡片右上角的占窝圆圈（2026-11-20） */
  picked?: boolean;
  onTogglePick?: () => void;
}) {
  const cards = [view.left, ...view.partners];
  const voiceDb = averageVoiceOf(cards);
  return (
    <li
      className={`relative rounded-xl border-l-4 bg-slate-50 px-2 py-2 ${
        picked ? 'ring-1 ring-emerald-300' : ''
      }`}
      style={{ borderLeftColor: view.color }}
      data-testid={testId}
      data-picked={picked ? 'true' : undefined}
    >
      <NestPickButton
        picked={picked}
        onToggle={onTogglePick}
        label={`${picked ? '取消勾选' : '勾选'}：${view.mother.name} × ${view.partners
          .map((partner) => partner.name)
          .join('、')}`}
      />
      <div className="flex items-start gap-1.5 pr-7">
        <PairingHead
          natures={view.natures}
          genderShare={view.genderShare}
          voiceDb={voiceDb}
        />
      </div>
      {/* 一对 = 两张精灵背包卡（学院 1:2 时三张）；卡片里自带盒子位置，外面不再重复 */}
      <div
        className="mt-1.5 grid gap-1"
        style={{ gridTemplateColumns: `repeat(${cards.length}, minmax(0, 1fr))` }}
      >
        {cards.map((pet, index) => (
          <PairingPetCard
            key={`${pet.key}-${index}`}
            pet={pet}
            collectedGroupIds={collectedGroupIds}
            academy={view.academyParent?.key === pet.key}
          />
        ))}
      </div>
      {/* 谁传给谁（2026-11-18）：放在两张精灵卡下方正中，不埋在卡片底部 */}
      {receivers.length > 0 ? (
        <p
          className="mt-1 text-center text-[11px] font-medium text-sky-700"
          data-testid="breed-receivers"
        >
          {view.mother.account} → {receivers.slice(0, 3).join('、')}
          {receivers.length > 3 ? ` 等 ${receivers.length} 个号` : ''}
        </p>
      ) : null}
    </li>
  );
}

/**
 * 「共用种公」卡（2026-11-20 用户口径，和家园一样）：同一只种公配 2~3 只母本时，
 * 种公只画一次放在上面，母本两列并排在下面；右上角一个圆圈把这几个窝一起勾上。
 */
function SharedStudCard({
  stud,
  views,
  account,
  receiversOf,
  collectedGroupIds,
  picked = false,
  onTogglePick,
  onOpenMother,
}: {
  stud: NestPet;
  views: PairingView[];
  /** 出蛋的号（卡片底部写「本号 → 收蛋方」） */
  account: string;
  receiversOf: (view: PairingView) => string[];
  collectedGroupIds: ReadonlySet<number>;
  picked?: boolean;
  onTogglePick?: () => void;
  /** 点母本卡：交给上层开家园同款母本详情（2026-12-07） */
  onOpenMother?: (mother: NestPet, partners: readonly NestPet[]) => void;
}) {
  const motherNames = views.map((view) => view.mother.name).join('、');
  /** 这几窝合起来能帮到的号：同一个号只写一次，按账号名自然排序 */
  const receivers = [...new Set(views.flatMap((view) => receiversOf(view)))].sort(
    compareAccountNames,
  );
  return (
    <li
      className={`relative rounded-xl border-l-4 bg-slate-50 px-2 py-2 ${
        picked ? 'ring-1 ring-emerald-300' : ''
      }`}
      style={{ borderLeftColor: views[0]?.color }}
      data-testid="breed-suggestion"
      data-layout="shared-stud"
      data-picked={picked ? 'true' : undefined}
    >
      <NestPickButton
        picked={picked}
        onToggle={onTogglePick}
        label={`${picked ? '取消勾选' : '勾选'}：共用种公 ${stud.name} 的 ${views.length} 个窝（${motherNames}）`}
      />
      <div className="flex items-center gap-1.5 pr-7">
        <span className="flex shrink-0 items-center gap-1">
          {/* 每种母本一条线：保留摆位图里的颜色，合卡后也能对上号 */}
          {views.map((view) => (
            <span
              key={view.key}
              className="inline-block h-2 w-2 rounded-full"
              style={
                view.dashed
                  ? { border: `2px solid ${view.color}` }
                  : { backgroundColor: view.color }
              }
              aria-hidden="true"
            />
          ))}
        </span>
        <span className="flex-1 text-[11px] font-medium text-slate-600">共用种公</span>
        <span className="shrink-0 text-[10px] text-slate-400">
          1 只 · 配 {views.length} 只母本
        </span>
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-1">
        <ClickablePairCard
          node={stud}
          anchor={views[0]?.mother}
          partners={views[0]?.partners ?? []}
          collectedGroupIds={collectedGroupIds}
          academy={views.some((view) => view.academyParent?.key === stud.key)}
          onOpenMother={onOpenMother}
          testId="stud-clickable"
        />
      </div>
      <div className="mt-1.5 grid grid-cols-2 items-start gap-1">
        {views.map((view) => (
          <div key={view.key} className="flex min-w-0 flex-col gap-1">
            <PairingHead
              natures={view.natures}
              genderShare={view.genderShare}
              voiceDb={averageVoiceOf([view.left, ...view.partners])}
            />
            <ClickablePairCard
              node={view.mother}
              partners={view.partners}
              collectedGroupIds={collectedGroupIds}
              academy={view.academyParent?.key === view.mother.key}
              onOpenMother={onOpenMother}
            />
          </div>
        ))}
      </div>
      {/* 这几个窝合起来能帮到哪些号：并成一行写在卡底，和普通配窝卡同一个位置 */}
      {receivers.length > 0 ? (
        <p
          className="mt-1 text-center text-[11px] font-medium text-sky-700"
          data-testid="shared-stud-receivers"
        >
          {account} → {receivers.slice(0, 3).join('、')}
          {receivers.length > 3 ? ` 等 ${receivers.length} 个号` : ''}
        </p>
      ) : null}
    </li>
  );
}

/** 只在母本建议里出现的源号（测试 / 极端数据）没有种公方案，给一个空壳，避免整段消失 */
const emptyNestPlan = (account: string): NestPlan => ({
  account,
  pairings: [],
  blockedLinks: [],
  slots: [],
  nestsUsed: 0,
  nestsTotal: 0,
  clusters: [],
  unfilled: [],
  delegated: [],
  alternatives: [],
});

/** 跨号传蛋按「出蛋号 + 这一对」合并：同一对只出现一次，后面写要传给哪些号（2026-11-20） */
interface SourceTransfer {
  task: MotherNestTask;
  targets: string[];
}

/** 母本「配窝建议」里的一张卡：本号自己配，或从别的号传蛋过来 */
type MotherHighItem =
  | { kind: 'local'; pairing: MotherNestPairing }
  | {
      kind: 'transfer';
      task: MotherNestTask;
      targets: string[];
      /** 本号缺口：别人补我，只读不占本号窝（2026-11-24） */
      readOnly?: boolean;
    };

const transferKeyOf = (task: MotherNestTask): string =>
  `${task.eggGameId}|${task.mother.key}|${task.father.key}`;

/** 占窝勾选的卡片身份：同一张卡跨一次排序 / 切换分区都还能对上（2026-11-20） */
const motherPickKeyOf = (pairing: MotherNestPairing, low = false): string =>
  `${low ? 'low' : 'mother'}:${pairing.eggGameId}:${pairing.mother.key}:${pairing.father.key}`;
const transferPickKeyOf = (task: MotherNestTask): string => `transfer:${transferKeyOf(task)}`;

/** 「一公二母」一组：同一只种公（同个体 key）连着补两个母本缺口 */
interface MotherDuo {
  fatherKey: string;
  items: [MotherHighItem, MotherHighItem];
}

/**
 * 把「配窝建议」里的线按种公归组（2026-12-19 用户口径：一个种公能补两个母本缺口）。
 * 一只种公每 2 个缺口并成一组（按第一次出现的顺序）；第 3、4 个缺口再成一组；
 * 最后落单的留在「配窝建议」里照旧显示，不硬凑。只在出蛋号自己的建议里配，
 * 跨号传蛋的 father.key 带账号，不会把不同号的同名公并在一起。
 */
function buildMotherDuos(items: readonly MotherHighItem[]): MotherDuo[] {
  const open = new Map<string, { fatherKey: string; first: MotherHighItem; items: MotherHighItem[] }>();
  const groups: Array<{ fatherKey: string; first: MotherHighItem; items: MotherHighItem[] }> = [];
  for (const item of items) {
    const fatherKey = item.kind === 'local' ? item.pairing.father.key : item.task.father.key;
    const waiting = open.get(fatherKey);
    if (waiting) {
      waiting.items.push(item);
      open.delete(fatherKey);
    } else {
      const group = { fatherKey, first: item, items: [item] };
      open.set(fatherKey, group);
      groups.push(group);
    }
  }
  return groups
    .filter((group): group is { fatherKey: string; first: MotherHighItem; items: [MotherHighItem, MotherHighItem] } => group.items.length === 2)
    .map((group) => ({ fatherKey: group.fatherKey, items: group.items }));
}

/** 「缺口」横条里的母本缺口卡（看板构建，配窝卡只负责画） */
export interface MotherGapCard {
  chainKey: string;
  name: string;
  number?: string;
  eggGameId: number;
  eggGroups: string[];
  natures: string[];
  title: string;
  ariaLabel?: string;
}

/** 母本缺口的内层页签：配窝建议 / 一公二母 / 低概率 */
export type MotherTab = 'high' | 'duo' | 'low';
/** 种公推荐的内层页签：配窝建议 / 一公二母 / 低概率 */
export type StudTab = 'high' | 'duo' | 'low';


/**
 * 「一键配窝」卡片：按账号给出**哪只进哪个窝、和谁配、小窝怎么摆**。
 * 数据来自 `buildNestPlans`（第一期：可配建议）。候选配对默认收起，用户可自行替换。
 *
 * `emptyNote`：没有可排方案时的提示语。目标已全收齐时由页面改写成「已全部收集」，
 * 不再让用户去覆盖度找不存在的缺口（2026-10-24）。
 */
function OrdinaryNestPlanCard({
  plans,
  emptyNote,
  gapsByAccount,
  collectedGroupIdsByAccount,
  motherSuggestions,
  onOpenMother,
  section,
  targetBodyMedal,
  targetVoiceDb,
  studRecommendationsByAccount,
  studCompleteAccounts,
  selectedAccounts,
  accountFilterActive = false,
  listHost = null,
  cardsOnly = false,
  motherTab: controlledMotherTab,
  onMotherTabChange,
  studTab: controlledStudTab,
  onStudTabChange,
}: {
  plans: NestPlan[];
  /** 皮肤：'studio' = 极简工作室（选中胶囊纯黑）；默认不变 */
  tone?: 'default' | 'studio';
  emptyNote?: string;
  /** 每个号自己还差几个种公目标（按号各算，2026-11-18） */
  gapsByAccount?: ReadonlyMap<string, number>;
  /**
   * 种公已经全齐的号（2026-11-20 用户口径：全齐的号不能从配窝建议里消失）。
   * 它们会常驻账号格，并带上替别的号出蛋的配对。
   */
  studCompleteAccounts?: ReadonlySet<string>;
  /** 每个号已经收齐的蛋组（配窝卡里标绿；没传就全是原来的蓝色） */
  collectedGroupIdsByAccount?: ReadonlyMap<string, ReadonlySet<number>>;
  /**
   * 账号筛选里选中的号（2026-11-24）：只有这些号是「本号缺口」的目标；
   * 其他号仍作为出蛋来源显示。不传 = 不看账号筛选（全选旧行为）。
   */
  selectedAccounts?: readonly string[];
  /** 账号筛选是否真的排除了账号；false = 全选，按出蛋号分组（旧行为） */
  accountFilterActive?: boolean;
  /** 母本配窝建议（2026-11-18）：本号内母本线 + 跨号传蛋；按账号索引 */
  motherSuggestions?: ReadonlyMap<string, MotherNestAccount>;
  /**
   * 点配窝建议里的母本卡：交给上层开「母本详情」悬浮窗（2026-12-07 用户口径，
   * 复用家园那套）；不传 = 母本卡保持原来的不可点。
   */
  onOpenMother?: (mother: NestPet, partners: readonly NestPet[]) => void;
  /** 只看种公配对 / 只看母本配窝；不传 = 两段都显示（看板按「看板行动」开关联动，2026-11-20） */
  section?: 'studs' | 'mothers';
  /** 求助卡的奖牌按当前目标写（只画奖牌，不编分贝/身高/体重） */
  targetBodyMedal?: string | null;
  targetVoiceDb?: number | null;
  /** 种公推荐「缺口」页签：每个号自己的种公推荐（按本号缺口算，不是全设备合并的） */
  studRecommendationsByAccount?: ReadonlyMap<string, StudRecommendation[]>;
  /** 点缺口页签的推荐卡：按这个号开「怎么补」 */
  onOpenStudRecommendation?: (account: string, group: StudRecommendationGroup) => void;
  /** 上方的母本缺口卡移进「缺口」横条（2026-11-20 用户口径） */
  motherGaps?: MotherGapCard[];
  onOpenMotherGap?: (chainKey: string) => void;
  onOpenMotherGaps?: () => void;
  /** 看板横屏：把种公配窝建议列表挂到主区居中显示；不传则留在原卡片里 */
  listHost?: HTMLElement | null;
  /** 看板收起右栏：只显示配窝卡片列表，账号页签 / 标题 / 切换控件都隐藏 */
  cardsOnly?: boolean;
  /**
   * 母本缺口内层页签（配窝建议 / 一公二母 / 低概率）。传了 = 受控：
   * 2026-12-19 用户口径：看板收起/展开右栏时 NestPlanCard 会重挂载，页签状态提到看板持有，
   * 不能再回到默认「配窝建议」。不传 = 组件自己 useState（收集页等独立调用不受影响）。
   */
  motherTab?: MotherTab;
  onMotherTabChange?: (tab: MotherTab) => void;
  /** 种公推荐内层页签（配窝建议 / 一公二母 / 低概率）；同样由看板持有，收起/展开右栏不丢 */
  studTab?: StudTab;
  onStudTabChange?: (tab: StudTab) => void;
}) {
  /** 只看种公 / 只看母本：不传 = 两段都显示（2026-11-20 用户口径：跟「看板行动」开关联动） */
  const showStuds = section !== 'mothers';
  const showMothers = section !== 'studs';
  /** 当前看哪个号（多账号账号格切换；默认第一个有内容的号） */
  const [activeAccount, setActiveAccount] = useState<string | null>(null);
  /**
   * 母本区分组横条（2026-11-20 用户口径：高概率 / 低概率）：
   * 2026-12-19 用户口径在「配窝建议」右侧新增同级分组「一公二母」——
   * 一只种公能补两个母本缺口，一行三张卡（母-公-母）。
   */
  const [innerMotherTab, setInnerMotherTab] = useState<MotherTab>('high');
  const motherTab = controlledMotherTab ?? innerMotherTab;
  /** 种公推荐分组横条：配窝建议 / 一公二母 / 低概率（2026-12-19 加同级一公二母） */
  const [innerStudTab, setInnerStudTab] = useState<StudTab>('high');
  const studTab = controlledStudTab ?? innerStudTab;
  /** 首屏先铺满一页配窝卡（矮屏 / 测试环境 5 条，大屏按视口高度约 8~10 条）；之后滚动到底懒加载一页 */
  const firstPage = initialSuggestionPageSize();
  /** 种公推荐「配窝建议」当前展示几条 */
  const [studShown, setStudShown] = useState(firstPage);
  /** 母本缺口「配窝建议」当前展示几条 */
  const [motherShown, setMotherShown] = useState(firstPage);
  /** 切母本内层页签：受控（看板持有）时通知上层，否则改本地；都回到首屏条数 */
  const selectMotherTab = (tab: MotherTab): void => {
    if (controlledMotherTab === undefined) setInnerMotherTab(tab);
    onMotherTabChange?.(tab);
    setMotherShown(firstPage);
  };
  /** 切种公内层页签：受控（看板持有）时通知上层，否则改本地；都回到首屏条数 */
  const selectStudTab = (tab: StudTab): void => {
    if (controlledStudTab === undefined) setInnerStudTab(tab);
    onStudTabChange?.(tab);
    setStudShown(firstPage);
  };
  /**
   * 配窝卡底部堆叠：竖屏的配窝卡列表（种公 breed-list / 母本 mother-high）
   * 保留文档流位置，未浏览的卡片在视口下沿错开露边，随滚动平滑展开。
   * sc-glass 液态玻璃覆盖整张配窝卡及里面的精灵卡。横屏有自己的滚动布局，不参与堆叠。
   * 控制器带 MutationObserver：懒加载追加 / 切页签换卡时自动重新收集。
   */
  const landscape = useLandscape();
  /** 用户可切「平铺」关闭竖屏堆叠；横屏本来不跑堆叠，偏好保留待转回竖屏继续生效。 */
  const cardLayout = useNestCardLayout();
  const stackEnabled = !landscape && cardLayout === 'stack';
  const studListClass = `mt-1.5 space-y-1.5${
    landscape ? '' : stackEnabled ? ' sc-list sc-column sc-glass' : ' sc-glass'
  }`;
  const motherHighListClass = `space-y-1.5${
    stackEnabled ? ' sc-list sc-column sc-glass' : ' sc-glass'
  }`;
  const studListRef = useStackingCards<HTMLUListElement>({
    enabled: stackEnabled,
    listKey: `${activeAccount ?? ''}|${studTab}`,
  });
  const motherListRef = useStackingCards<HTMLDivElement>({
    enabled: stackEnabled,
    listKey: `${activeAccount ?? ''}|${motherTab}`,
  });
  /** 首屏 stagger：切账号 / 页签时重播当前首屏；滚动懒追加的后续配窝卡不重播 */
  const studStaggerRef = useFirstScreenStagger<HTMLUListElement>(
    `stud|${section ?? 'all'}|${activeAccount ?? ''}|${studTab}|${landscape ? 'landscape' : 'portrait'}`,
  );
  const motherHighStaggerRef = useFirstScreenStagger<HTMLDivElement>(
    `mother-high|${section ?? 'all'}|${activeAccount ?? ''}|${motherTab}|${landscape ? 'landscape' : 'portrait'}`,
  );
  const motherLowStaggerRef = useFirstScreenStagger<HTMLDivElement>(
    `mother-low|${section ?? 'all'}|${activeAccount ?? ''}|${landscape ? 'landscape' : 'portrait'}`,
  );
  const motherDuoStaggerRef = useFirstScreenStagger<HTMLDivElement>(
    `mother-duo|${section ?? 'all'}|${activeAccount ?? ''}|${landscape ? 'landscape' : 'portrait'}`,
  );
  const breedListRef = useCallback(
    (node: HTMLUListElement | null) => {
      studListRef(node);
      studStaggerRef(node);
    },
    [studListRef, studStaggerRef],
  );
  const motherHighListRef = useCallback(
    (node: HTMLDivElement | null) => {
      motherListRef(node);
      motherHighStaggerRef(node);
    },
    [motherListRef, motherHighStaggerRef],
  );
  /**
   * 占窝勾选（2026-11-20 用户口径）：默认 **零个窝**，不按方案自动算；
   * 用户在对应号的配窝卡右上角自己点圆圈，种公卡和母本卡记在同一份窝数里。
   *
   * 2026-11-22（R2-P1-02）：状态提到 `nestPicksStore`，做到**唯一一份**。
   * 看板宽横屏两边各挂一个本组件，以前各持一份 useState、各自整份回写，
   * 后写会覆盖先写（刷新后勾选凭空消失）；现在两个实例订阅同一份 store。
   */
  const nestPicks = useNestPicks();
  const pickKeyOf = (account: string, cardKey: string): string => `${account}|${cardKey}`;
  const isPicked = (account: string, cardKey: string): boolean =>
    nestPicks[pickKeyOf(account, cardKey)] === true;
  /** 一次改一组卡的勾选：共用种公卡勾一次就把这几窝一起勾上 / 一起取消（2026-11-20） */
  const setPicks = (account: string, cardKeys: readonly string[], picked: boolean): void => {
    setNestPicked(
      cardKeys.map((cardKey) => pickKeyOf(account, cardKey)),
      picked,
    );
  };
  const togglePick = (account: string, cardKey: string): void => {
    setPicks(account, [cardKey], !isPicked(account, cardKey));
  };
  /**
   * 这个号一共占几个窝：**一窝一只精灵**，所以勾一对 = 母 + 公两个窝；
   * 种公卡和母本卡共用同一份窝数，同一只精灵被勾的多张卡共用只算一次（2026-11-20 用户口径）。
   */
  const pickedNestsOf = (account: string): number => {
    const pets = new Set<string>();
    for (const card of selectableCardsOf(account)) {
      if (!isPicked(account, card.key)) continue;
      for (const petKey of card.petKeys) pets.add(petKey);
    }
    return pets.size;
  };

  /**
   * 账号全集：配窝方案里的号 + 母本建议里出现的源号 / 目标号。
   * 2026-11-20 用户口径：母本配窝按**出蛋的号**分组；源号可能不在种公方案里，
   * 只从 plans 取会把卡片整段弄丢。
   */
  const planByAccount = new Map(plans.map((plan) => [plan.account, plan]));
  const accountNames = [
    ...new Set([
      ...plans.map((plan) => plan.account),
      ...(motherSuggestions ? [...motherSuggestions.keys()] : []),
      ...(motherSuggestions
        ? [...motherSuggestions.values()].flatMap((suggestion) =>
            suggestion.tasks.map((task) => task.sourceAccount),
          )
        : []),
    ]),
  ];
  const entries = accountNames.map((account) => {
    const plan = planByAccount.get(account);
    return {
      plan: plan ?? emptyNestPlan(account),
      views: plan ? mergePairings(plan.pairings) : [],
    };
  });
  const viewsByAccount = new Map(entries.map((entry) => [entry.plan.account, entry.views]));

  /** 母本建议里属于这个号的「本号内」线：达到门槛的 + 概率低的 */
  const localPairingsOf = (
    account: string,
  ): { accepted: MotherNestPairing[]; low: MotherNestPairing[] } => {
    const suggestion = motherSuggestions?.get(account);
    return { accepted: suggestion?.pairings ?? [], low: suggestion?.lowPairings ?? [] };
  };

  /**
   * 这个号作为**出蛋方**的跨号线（2026-11-20 用户口径：卡片归到出蛋的号下面，
   * 同一对只出现一次，后面写传给哪些号）。
   */
  const sourceTransfersOf = (account: string): SourceTransfer[] => {
    if (!motherSuggestions) return [];
    // 同一颗蛋只留这个源号最高概率的一对：不同目标号可能算出不同的公，
    // 但给用户的配窝数应按「蛋」算，不能同一颗蛋出现两张卡（2026-11-20 用户口径）
    const byEgg = new Map<number, SourceTransfer>();
    for (const suggestion of motherSuggestions.values()) {
      for (const task of suggestion.tasks) {
        if (task.sourceAccount !== account) continue;
        const existing = byEgg.get(task.eggGameId);
        if (existing) {
          if (!existing.targets.includes(task.account)) existing.targets.push(task.account);
          if (task.natureChance > existing.task.natureChance) existing.task = task;
        } else {
          byEgg.set(task.eggGameId, { task, targets: [task.account] });
        }
      }
    }
    return [...byEgg.values()].sort(
      (a, b) =>
        b.task.chance - a.task.chance ||
        a.task.eggName.localeCompare(b.task.eggName, 'zh-Hans-CN'),
    );
  };

  /**
   * 账号筛选生效时，这个号作为**收蛋方**的跨号线（2026-11-24 用户口径）：
   * 单选莱茵时，其他号的传蛋线要归到莱茵下面，才看得见、算得进“本号缺口”。
   */
  const scoped = accountFilterActive && selectedAccounts != null;
  const targetAccountSet = scoped ? new Set(selectedAccounts) : null;
  const isTargetAccount = (account: string): boolean =>
    scoped && targetAccountSet?.has(account) === true;
  const incomingTransfersOf = (account: string): SourceTransfer[] => {
    if (!isTargetAccount(account) || !motherSuggestions) return [];
    const byEgg = new Map<number, SourceTransfer>();
    for (const suggestion of motherSuggestions.values()) {
      for (const task of suggestion.tasks) {
        if (task.account !== account) continue;
        const existing = byEgg.get(task.eggGameId);
        if (existing) {
          // 同一颗蛋只留概率最高的一对；目标号就是本号
          if (task.chance > existing.task.chance) existing.task = task;
        } else {
          byEgg.set(task.eggGameId, { task, targets: [account] });
        }
      }
    }
    return [...byEgg.values()].sort(
      (a, b) =>
        b.task.chance - a.task.chance ||
        a.task.eggName.localeCompare(b.task.eggName, 'zh-Hans-CN'),
    );
  };

  const helpsOf = (account: string): MotherHelpItem[] =>
    motherSuggestions?.get(account)?.helps ?? [];

  /**
   * 这个号当前能勾的卡片：种公卡 + 本号内母本卡（含低概率）+ 跨号传蛋卡，
   * 每张卡带上它要摆的精灵。统计窝数时只认这些，上一次数据留下的旧勾选不会虚增；
   * 同一只精灵出现在多张卡里时按一只算（共用小窝数）。
   */
  const selectableCardsOf = (account: string): Array<{ key: string; petKeys: string[] }> => {
    const cards = (viewsByAccount.get(account) ?? []).map((view) => ({
      key: `stud:${view.key}`,
      petKeys: [view.left, ...view.partners].map((pet) => pet.key),
    }));
    const local = localPairingsOf(account);
    for (const pairing of local.accepted) {
      cards.push({
        key: motherPickKeyOf(pairing),
        petKeys: [pairing.mother.key, pairing.father.key],
      });
    }
    for (const pairing of local.low) {
      cards.push({
        key: motherPickKeyOf(pairing, true),
        petKeys: [pairing.mother.key, pairing.father.key],
      });
    }
    for (const { task } of sourceTransfersOf(account)) {
      cards.push({
        key: transferPickKeyOf(task),
        petKeys: [task.mother.key, task.father.key],
      });
    }
    return cards;
  };

  /**
   * 这个号有几张**正经配窝**卡（达到门槛的本号内线 + 跨号线；低概率线不算“可配”）。
   * 账号筛选生效时，选中的号把“别人补我”的线也算进来（2026-11-24）。
   */
  const mainCardCountOf = (account: string): number => {
    const { accepted } = localPairingsOf(account);
    return (
      accepted.length +
      incomingTransfersOf(account).length +
      sourceTransfersOf(account).length
    );
  };

  /** 这个号一共几张母本卡（含低概率线，用来判断要不要进账号格） */
  const sourceCardCountOf = (account: string): number =>
    mainCardCountOf(account) + localPairingsOf(account).low.length;

  /** 这个号有没有种公方案内容（出窝的、等蛋的、还有缺口的） */
  const hasStudContent = (entry: (typeof entries)[number]): boolean =>
    entry.views.length > 0 || entry.plan.unfilled.length > 0 || entry.plan.delegated.length > 0;
  /**
   * 种公已全齐的号（2026-11-20 用户口径）：即使这一次没有可排的配对，
   * 也要留在账号格里，点开写「种公都收齐了」，不能从配窝建议里消失。
   */
  const isCompleteOf = (account: string): boolean =>
    studCompleteAccounts?.has(account) === true;
  /** 有内容（或种公已全齐）的号才进账号格：按 section 只看种公或只看母本 */
  const visible = entries.filter(
    (entry) =>
      (showStuds && (hasStudContent(entry) || isCompleteOf(entry.plan.account))) ||
      (showMothers &&
        (sourceCardCountOf(entry.plan.account) > 0 || helpsOf(entry.plan.account).length > 0)),
  );
  const hasContent = visible.length > 0;

  /**
   * 账号格上的小字：种公和母本**共用**已勾选的窝数（2026-11-20 用户口径），默认 0。
   * 种公都收齐的号不再挂小字；一张可勾的配窝卡都没有时，才写「待补」。
   */
  const tabBadgeOf = (plan: NestPlan): string => {
    const picked = pickedNestsOf(plan.account);
    // 种公都收齐的号不再挂「全齐」小字（母本不一定齐，容易误读），统一写窝数
    if (isCompleteOf(plan.account)) return `${picked} 窝`;
    const selectable =
      (showStuds && plan.pairings.length > 0) ||
      (showMothers &&
        (localPairingsOf(plan.account).accepted.length > 0 ||
          localPairingsOf(plan.account).low.length > 0 ||
          incomingTransfersOf(plan.account).length > 0 ||
          sourceTransfersOf(plan.account).length > 0));
    if (!selectable) return '待补';
    return `${picked} 窝`;
  };

  /** 每一格还有哪些号在等蛋：来自别的号的 delegated 清单（2026-11-18 多账号） */
  const receiversByCell = new Map<string, string[]>();
  for (const plan of plans) {
    for (const item of plan.delegated) {
      const key = `${item.groupId}|${item.natureName}|${item.grade}`;
      const list = receiversByCell.get(key) ?? [];
      if (!list.includes(plan.account)) list.push(plan.account);
      receiversByCell.set(key, list);
    }
  }
  const receiversOf = (view: PairingView): string[] => {
    const set = new Set<string>();
    for (const groupId of view.groupIds) {
      for (const nature of view.natures) {
        const key = `${groupId}|${nature.name}|${view.grade}`;
        for (const account of receiversByCell.get(key) ?? []) set.add(account);
      }
    }
    // 收蛋方也按账号名自然排序（账号2 在 账号10 前面），和账号格一致
    return [...set].sort(compareAccountNames);
  };

  if (!hasContent) {
    // 2026-11-22 用户口径：母本缺口卡不再铺到看板，缺口去「收集 → 母本」看。
    return (
      <p className="mt-1 text-sm text-slate-400" data-testid="breed-empty">
        {emptyNote ?? '当前没有能排的配窝方案——先到「覆盖度」挑要补的缺口，或缺的配对方/母本还没到位。'}
      </p>
    );
  }
  // 默认看「要出的窝最多」的那个号，而不是按账号名排第一个（多号时第一个往往是空壳）。
  // 种公全齐的号没有自己的缺口，种公侧权重记 0，不抢默认选中；母本侧照常按母本内容算。
  const weightOf = (entry: (typeof entries)[number]): number => {
    const studWeight = showStuds
      ? isCompleteOf(entry.plan.account)
        ? 0
        : entry.views.length + entry.plan.unfilled.length
      : 0;
    const motherWeight = showMothers
      ? mainCardCountOf(entry.plan.account) * 2 + helpsOf(entry.plan.account).length
      : 0;
    return studWeight + motherWeight;
  };
  const ranked = [...visible].sort(
    (a, b) =>
      weightOf(b) - weightOf(a) ||
      compareAccountNames(a.plan.account, b.plan.account),
  );
  /** 账号格按账号名自然排序（名字里的数字按数值），默认选中仍是内容最多的号 */
  const tabOrder = [...visible].sort((a, b) =>
    compareAccountNames(a.plan.account, b.plan.account),
  );
  const defaultAccount = ranked[0];
  const active = visible.find((entry) => entry.plan.account === activeAccount) ?? defaultAccount;
  const activeName = active?.plan.account ?? '';
  /** 当前号已勾选的窝数：种公 + 母本同一份（2026-11-20） */
  const activePicked = pickedNestsOf(activeName);
  const activeLocal = localPairingsOf(activeName);
  /** 选中号的“别人补我”线（只读）；其他号的出蛋线仍可勾选（2026-11-24） */
  const activeIncoming = incomingTransfersOf(activeName);
  const activeTransfers = sourceTransfersOf(activeName);
  /** 「配窝建议」卡合成一条列表再分页：本号的线在前，跨号传蛋在后（2026-11-24） */
  const activeMotherHigh: MotherHighItem[] = [
    ...activeLocal.accepted.map((pairing) => ({ kind: 'local' as const, pairing })),
    ...activeIncoming.map(({ task, targets }) => ({
      kind: 'transfer' as const,
      task,
      targets,
      readOnly: true,
    })),
    ...activeTransfers.map(({ task, targets }) => ({ kind: 'transfer' as const, task, targets })),
  ];
  const visibleMotherHigh =
    motherTab === 'high' ? activeMotherHigh.slice(0, motherShown) : activeMotherHigh;
  const motherRemaining = activeMotherHigh.length - visibleMotherHigh.length;
  /** 「一公二母」分组：从同一份高概率配窝建议里按种公归组，一只种公每 2 个母本缺口一组 */
  const activeMotherDuos = buildMotherDuos(activeMotherHigh);
  const visibleMotherDuos =
    motherTab === 'duo' ? activeMotherDuos.slice(0, motherShown) : activeMotherDuos;
  const motherDuoRemaining = activeMotherDuos.length - visibleMotherDuos.length;
  const activeHelps = helpsOf(activeName);
  /**
   * 低概率里的求助卡（2026-11-20 用户口径修正）：只放**本号已经有这只母本**的线，
   * 按出母比例从高到低排；未收集的母本不进低概率，去「缺口」页签里看。
   */
  const lowHelps = activeHelps
    .filter((help) => help.mother != null && help.father != null)
    .sort(
      (a, b) =>
        b.femaleChance - a.femaleChance ||
        a.eggName.localeCompare(b.eggName, 'zh-Hans-CN'),
    );
  const hasMotherContent =
    activeLocal.accepted.length +
      activeLocal.low.length +
      activeIncoming.length +
      activeTransfers.length +
      activeHelps.length >
    0;
  /** 种公推荐：实际概率 ≥30% 进高概率，其余进低概率；缺口 = 本号没排上 + 等别的号出蛋 */
  /**
   * 种公推荐先按「同一只种公」并卡（2026-11-20 用户口径），再看这张卡进高概率还是低概率：
   * 组里只要有一窝是高概率，整张卡就进高概率——低概率的那只母本既然共用这只种公，
   * 也跟到高概率卡里一起勾（用户 2026-11-20 补充口径），不再在低概率里单独占一张。
   */
  const activeStudCards = groupSharedStudViews(active?.views ?? []);
  const isHighStudCard = (layout: StudCardLayout): boolean =>
    layout.kind === 'shared'
      ? layout.views.some((view) => viewTopChance(view) >= STUD_HIGH_CHANCE)
      : viewTopChance(layout.view) >= STUD_HIGH_CHANCE;
  /** 页签数量按合并后的卡片数算 */
  const activeHighLayouts = activeStudCards.filter(isHighStudCard);
  const activeLowLayouts = activeStudCards.filter((layout) => !isHighStudCard(layout));
  /** 一公二母（种公侧）：来自高概率配窝建议里同一只种公每 2 只母本一组 */
  const activeStudDuos = buildStudDuos(activeHighLayouts);
  /** 种公区分组横条：配窝建议（高概率）/ 一公二母 / 低概率（缺口页签已移除，2026-11-22 用户口径） */
  const activeStudLayouts = studTab === 'low' ? activeLowLayouts : activeHighLayouts;
  /**
   * 「配窝建议」渐进展开（2026-11-24）：只有高概率页分页，低概率页照旧整列铺出；
   * 切账号 / 切页签都会回到前 5 条（在对应 onClick 里 reset）。
   */
  const visibleStudLayouts =
    studTab === 'high' ? activeStudLayouts.slice(0, studShown) : activeStudLayouts;
  const studRemaining = activeStudLayouts.length - visibleStudLayouts.length;
  const visibleStudDuos =
    studTab === 'duo' ? activeStudDuos.slice(0, studShown) : activeStudDuos;
  const studDuoRemaining = activeStudDuos.length - visibleStudDuos.length;
  /** 本号的种公推荐（按本号自己的缺口算）；没传时退回计划里没排上的条目当缺口提示 */
  const activeRecommendations = studRecommendationsByAccount?.get(activeName) ?? [];
  const activeGapTargets = gapsByAccount?.get(activeName) ?? activeRecommendations.length;
  const activeGapCount = activeGapTargets;
  /** 当前号的种公是否已全齐（看板按选中账号给集合） */
  const activeComplete = isCompleteOf(activeName);
  /** 当前号的供蛋配对能帮到哪些号（显示在标题里，点开还有每张卡的「源 → 目标」） */
  const activeReceiverNames = [
    ...new Set((active?.views ?? []).flatMap((view) => receiversOf(view))),
  ];
  return (
    <div className={cardsOnly ? 'nest-cards-only mt-0' : 'mt-1'}>
      {visible.length > 1 ? (
        <div
          className="mb-1.5 grid gap-1.5"
          style={{
            gridTemplateColumns: `repeat(${Math.min(visible.length, 3)}, minmax(0, 1fr))`,
          }}
          data-testid="breed-account-tabs"
        >
          {/* 绿色胶囊账号格（2026-12-10 退回原外观）：账号名 + 「N 窝 / 待补」小字，
              只靠按钮自带的 transition-colors 过渡，不做滑块。 */}
          {tabOrder.map((entry) => {
            const selected = entry.plan.account === active?.plan.account;
            return (
              <button
                key={entry.plan.account}
                type="button"
                data-testid="breed-account-tab"
                aria-pressed={selected}
                onClick={() => {
                  setActiveAccount(entry.plan.account);
                  setStudShown(firstPage);
                  setMotherShown(firstPage);
                }}
                className={`flex w-full min-w-0 items-center justify-center whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium transition-colors ${
                  selected
                    ? 'bg-accent-strong text-white'
                    : 'bg-slate-100 text-slate-600 active:bg-slate-200'
                }`}
              >
                {entry.plan.account}
                <span
                  className={`ml-1 shrink-0 text-[10px] ${
                    selected ? 'text-emerald-50' : 'text-slate-600'
                  }`}
                >
                  {tabBadgeOf(entry.plan)}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      {active ? (
        <div data-testid="breed-account">
          <h3 className="mb-1 text-sm font-medium text-slate-700" data-testid="breed-account-name">
            {active.plan.account}
            {active.plan.nestsTotal > 0
              ? ` · 用 ${activePicked}/${active.plan.nestsTotal} 个窝`
              : activePicked > 0
                ? ` · 用 ${activePicked} 个窝`
                : ''}
            {showStuds && (activeComplete || gapsByAccount?.get(active.plan.account) != null) ? (
              <span className="ml-1 text-xs font-normal text-slate-500">
                {activeComplete || gapsByAccount?.get(active.plan.account) === 0 ? (
                  <>
                    · 种公都收齐了
                    {activeReceiverNames.length > 0
                      ? ` · 可帮 ${activeReceiverNames.length} 个号补种公`
                      : ''}
                  </>
                ) : (
                  <>
                    · 差{' '}
                    <b className="text-rose-600">{gapsByAccount?.get(active.plan.account)}</b>{' '}
                    个种公目标
                  </>
                )}
              </span>
            ) : null}
          </h3>
          {showStuds &&
          active.views.length === 0 &&
          activeGapCount === 0 &&
          (!showMothers || !hasMotherContent) ? (
            <p className="mt-1 text-xs text-ink-muted" data-testid="breed-idle">
              {activeComplete
                ? '本号种公都收齐了；暂时没有能从本号补的号。'
                : '这个号不用出窝：缺口由别的号补，孵好再把蛋传过来。'}
            </p>
          ) : null}
          {showStuds && (active.views.length > 0 || activeGapCount > 0) ? (
            <>
              <div
                className="mt-1.5 flex w-fit items-center gap-1"
                data-testid="stud-tabs"
              >
                {(
                  [
                    { key: 'high', label: '配窝建议', count: activeHighLayouts.length },
                    { key: 'duo', label: '一公二母', count: activeStudDuos.length },
                    { key: 'low', label: '低概率', count: activeLowLayouts.length },
                  ] as const
                ).map((item) => {
                  const selected = studTab === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => selectStudTab(item.key)}
                      aria-pressed={selected}
                      data-testid={`stud-tab-${item.key}`}
                      className={`flex min-h-[26px] items-center justify-center gap-0.5 whitespace-nowrap rounded-full px-2.5 text-[11px] transition-colors ${
                        selected
                          ? 'bg-emerald-600 font-semibold text-white'
                          : 'bg-slate-100 text-slate-600 active:bg-slate-200'
                      }`}
                    >
                      {item.label}
                      {item.count != null ? (
                        <span
                          className={`ml-1 text-[10px] ${
                            selected ? 'text-emerald-50' : 'text-slate-400'
                          }`}
                        >
                          {item.count}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {studTab === 'duo' ? (
                activeStudDuos.length > 0 ? (
                  <>
                    {(() => {
                      const list = (
                        <ul
                          className={studListClass}
                          data-stagger-grid
                          data-testid="breed-list"
                          ref={breedListRef}
                        >
                          {visibleStudDuos.map((duo) => {
                            const collectedGroupIds =
                              collectedGroupIdsByAccount?.get(active.plan.account) ??
                              NO_COLLECTED_GROUPS;
                            const pickKeys = duo.views.map((view) => `stud:${view.key}`);
                            const picked = pickKeys.every((key) =>
                              isPicked(active.plan.account, key),
                            );
                            const receivers = [
                              ...new Set(duo.views.flatMap((view) => receiversOf(view))),
                            ].sort(compareAccountNames);
                            return (
                              <StudDuoCard
                                key={`stud-duo:${duo.stud.key}:${duo.views
                                  .map((view) => view.key)
                                  .join('|')}`}
                                duo={duo}
                                account={active.plan.account}
                                receivers={receivers}
                                collectedGroupIds={collectedGroupIds}
                                picked={picked}
                                portrait={!landscape}
                                onTogglePick={() =>
                                  setPicks(active.plan.account, pickKeys, !picked)
                                }
                                onOpenMother={onOpenMother}
                              />
                            );
                          })}
                        </ul>
                      );
                      return listHost ? createPortal(list, listHost) : list;
                    })()}
                    <LazySentinel
                      until={studDuoRemaining <= 0}
                      loadMore={() => setStudShown((count) => count + SUGGESTION_PAGE_SIZE)}
                      testId="stud-duo-lazy-sentinel"
                      tone="sky"
                      label={`已显示 ${visibleStudDuos.length} / ${activeStudDuos.length} 条，继续下滑加载更多`}
                    />
                  </>
                ) : (
                  <p className="mt-1.5 text-[11px] text-slate-400" data-testid="stud-empty">
                    本号没有「一公二母」的种公配窝建议。
                  </p>
                )
              ) : activeStudLayouts.length > 0 ? (
                <>
                  {(() => {
                    const list = (
                  <ul
                    className={studListClass}
                    data-stagger-grid
                    data-testid="breed-list"
                    ref={breedListRef}
                  >
                    {visibleStudLayouts.map((layout) => {
                      const collectedGroupIds =
                        collectedGroupIdsByAccount?.get(active.plan.account) ??
                        NO_COLLECTED_GROUPS;
                      if (layout.kind === 'single') {
                        const view = layout.view;
                        const pickKey = `stud:${view.key}`;
                        return (
                          <PairingCard
                            key={view.key}
                            view={view}
                            testId="breed-suggestion"
                            receivers={receiversOf(view)}
                            collectedGroupIds={collectedGroupIds}
                            picked={isPicked(active.plan.account, pickKey)}
                            onTogglePick={() => togglePick(active.plan.account, pickKey)}
                          />
                        );
                      }
                      const pickKeys = layout.views.map((view) => `stud:${view.key}`);
                      const picked = pickKeys.every((key) => isPicked(active.plan.account, key));
                      return (
                        <SharedStudCard
                          key={`shared:${layout.stud.key}`}
                          stud={layout.stud}
                          views={layout.views}
                          account={active.plan.account}
                          receiversOf={receiversOf}
                          collectedGroupIds={collectedGroupIds}
                          picked={picked}
                          onTogglePick={() =>
                            setPicks(active.plan.account, pickKeys, !picked)
                          }
                          onOpenMother={onOpenMother}
                        />
                      );
                    })}
                  </ul>
                    );
                    return listHost ? createPortal(list, listHost) : list;
                  })()}
                  {studTab === 'high' ? (
                    <LazySentinel
                      until={studRemaining <= 0}
                      loadMore={() => setStudShown((count) => count + SUGGESTION_PAGE_SIZE)}
                      testId="stud-lazy-sentinel"
                      tone="sky"
                      label={`已显示 ${visibleStudLayouts.length} / ${activeStudLayouts.length} 条，继续下滑加载更多`}
                    />
                  ) : null}
                </>
              ) : (
                <p className="mt-1.5 text-[11px] text-slate-400" data-testid="stud-empty">
                  {studTab === 'high' ? '本号没有配窝建议。' : '没有低概率种公配对。'}
                </p>
              )}
            </>
          ) : null}

          {showMothers && hasMotherContent ? (
            <div className="mt-2 border-t border-dashed border-slate-200 pt-2" data-testid="mother-nest">
              <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1" data-testid="mother-tabs">
                {(
                  [
                    {
                      key: 'high',
                      label: '配窝建议',
                      count: activeMotherHigh.length,
                    },
                    {
                      key: 'duo',
                      label: '一公二母',
                      count: activeMotherDuos.length,
                    },
                    {
                      key: 'low',
                      label: '低概率',
                      count: activeLocal.low.length + lowHelps.length,
                    },
                  ] as const
                ).map((item) => {
                  const selected = motherTab === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => selectMotherTab(item.key)}
                      aria-pressed={selected}
                      data-testid={`mother-tab-${item.key}`}
                      className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        selected
                          ? 'bg-amber-700 text-white'
                          : 'bg-slate-100 text-slate-600 active:bg-slate-200'
                      }`}
                    >
                      {item.label}
                      {item.count != null ? (
                        <span
                          className={`ml-1 text-[10px] ${
                            selected ? 'text-amber-50' : 'text-slate-600'
                          }`}
                        >
                          {item.count}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {motherTab === 'high' ? (() => {
                /** 配窝卡本体：横屏直接挂在 mother-high 网格下当格子，竖屏放进 sc-list 包裹层做滚动堆叠 */
                const cards = visibleMotherHigh.map((item) =>
                  item.kind === 'local' ? (
                    <MotherPairingCard
                      key={`${item.pairing.eggGameId}-${item.pairing.mother.key}-${item.pairing.father.key}`}
                      pairing={item.pairing}
                      collectedGroupIds={
                        collectedGroupIdsByAccount?.get(active.plan.account) ??
                        NO_COLLECTED_GROUPS
                      }
                      picked={isPicked(active.plan.account, motherPickKeyOf(item.pairing))}
                      onTogglePick={() =>
                        togglePick(active.plan.account, motherPickKeyOf(item.pairing))
                      }
                      onOpenMother={onOpenMother}
                    />
                  ) : (
                    <MotherTaskCard
                      key={`${item.readOnly ? 'in' : 'out'}:${transferKeyOf(item.task)}`}
                      task={item.task}
                      targets={item.targets}
                      collectedGroupIds={
                        collectedGroupIdsByAccount?.get(active.plan.account) ??
                        NO_COLLECTED_GROUPS
                      }
                      readOnly={item.readOnly === true}
                      picked={
                        !item.readOnly &&
                        isPicked(active.plan.account, transferPickKeyOf(item.task))
                      }
                      onTogglePick={
                        item.readOnly
                          ? undefined
                          : () => togglePick(active.plan.account, transferPickKeyOf(item.task))
                      }
                      onOpenMother={onOpenMother}
                    />
                  ),
                );
                const block = (
                <div
                  className="space-y-1.5"
                  data-testid="mother-high"
                  /* 2026-12-19 回归：横屏的 mother-high 本身是两列网格，卡片必须是它的直接子项；
                     之前横屏也套一层包裹 div，整个列表只占网格第一列 → 收起右栏时两列变一列。
                     横屏不跑堆叠，直接把卡片挂在网格下、stagger 挂到网格上；只有竖屏保留 sc-list 包裹层。 */
                  data-stagger-grid={landscape ? 'true' : undefined}
                  ref={landscape ? motherHighStaggerRef : undefined}
                >
                  {activeIncoming.length > 0 ? (
                    <p
                      className="rounded-lg border border-sky-200 bg-sky-50 px-2 py-1 text-[10px] leading-4 text-sky-700"
                      data-testid="mother-incoming-note"
                      data-stagger-skip
                    >
                      本号缺口 {activeIncoming.length} 条：带「从 X 传蛋」的卡在出蛋号出窝，不占本号窝；到出蛋号页签勾选占窝。
                    </p>
                  ) : null}
                  {activeMotherHigh.length === 0 ? (
                    <p className="text-[11px] text-slate-400" data-stagger-skip>
                      本号没有配窝建议。
                    </p>
                  ) : null}
                  {/* 竖屏：只有配窝卡进 sc-list：上面的说明 / 空态和下面的哨兵不参与堆叠 */}
                  {landscape ? (
                    cards
                  ) : (
                    <div
                      className={motherHighListClass}
                      data-testid="mother-high-list"
                      data-stagger-grid
                      ref={motherHighListRef}
                    >
                      {cards}
                    </div>
                  )}
                  <LazySentinel
                    until={motherRemaining <= 0}
                    loadMore={() => setMotherShown((count) => count + SUGGESTION_PAGE_SIZE)}
                    testId="mother-lazy-sentinel"
                    tone="amber"
                    label={`已显示 ${visibleMotherHigh.length} / ${activeMotherHigh.length} 条，继续下滑加载更多`}
                  />
                </div>
                );
                return listHost ? createPortal(block, listHost) : block;
              })() : null}

              {motherTab === 'duo' ? (() => {
                const collectedGroupIds =
                  collectedGroupIdsByAccount?.get(active.plan.account) ?? NO_COLLECTED_GROUPS;
                const keyOfItem = (item: MotherHighItem): string =>
                  item.kind === 'local'
                    ? `l:${item.pairing.eggGameId}:${item.pairing.mother.key}:${item.pairing.father.key}`
                    : `${item.readOnly ? 'in' : 'out'}:${transferKeyOf(item.task)}:${item.task.mother.key}`;
                const cards = visibleMotherDuos.map((duo) => {
                  const pickKeys = duo.items.flatMap((item) => {
                    if (item.kind === 'local') return [motherPickKeyOf(item.pairing)];
                    return item.readOnly ? [] : [transferPickKeyOf(item.task)];
                  });
                  const readOnly = pickKeys.length === 0;
                  const picked =
                    pickKeys.length > 0 &&
                    pickKeys.every((key) => isPicked(active.plan.account, key));
                  return (
                    <MotherDuoCard
                      key={`duo:${duo.fatherKey}:${duo.items.map(keyOfItem).join('|')}`}
                      items={duo.items}
                      collectedGroupIds={collectedGroupIds}
                      picked={picked}
                      readOnly={readOnly}
                      portrait={!landscape}
                      onTogglePick={() => setPicks(active.plan.account, pickKeys, !picked)}
                      onOpenMother={onOpenMother}
                    />
                  );
                });
                const block = (
                  <div
                    className={`space-y-1.5${landscape ? '' : ' sc-glass'}`}
                    data-testid="mother-duo"
                    data-stagger-grid
                    ref={motherDuoStaggerRef}
                  >
                    {activeMotherDuos.length === 0 ? (
                      <p className="text-[11px] text-slate-400" data-stagger-skip>
                        本号没有「一公二母」的配窝建议。
                      </p>
                    ) : null}
                    {cards}
                    <LazySentinel
                      until={motherDuoRemaining <= 0}
                      loadMore={() => setMotherShown((count) => count + SUGGESTION_PAGE_SIZE)}
                      testId="mother-duo-lazy-sentinel"
                      tone="amber"
                      label={`已显示 ${visibleMotherDuos.length} / ${activeMotherDuos.length} 条，继续下滑加载更多`}
                    />
                  </div>
                );
                return listHost ? createPortal(block, listHost) : block;
              })() : null}

              {motherTab === 'low' ? (() => {
                const block = (
                <div
                  className={`space-y-1.5${landscape ? '' : ' sc-glass'}`}
                  data-stagger-grid
                  ref={motherLowStaggerRef}
                  data-testid="mother-low"
                >
                  {activeLocal.low.length === 0 && lowHelps.length === 0 ? (
                    <p className="text-[11px] text-slate-400">没有低概率配窝。</p>
                  ) : null}
                  {activeLocal.low.map((pairing) => (
                    <MotherPairingCard
                      key={`low-${pairing.eggGameId}-${pairing.mother.key}-${pairing.father.key}`}
                      pairing={pairing}
                      low
                      collectedGroupIds={
                        collectedGroupIdsByAccount?.get(active.plan.account) ?? NO_COLLECTED_GROUPS
                      }
                      picked={isPicked(active.plan.account, motherPickKeyOf(pairing, true))}
                      onTogglePick={() =>
                        togglePick(active.plan.account, motherPickKeyOf(pairing, true))
                      }
                      onOpenMother={onOpenMother}
                    />
                  ))}
                  {lowHelps.map((help) => (
                    <MotherHelpCard
                      key={help.eggGameId}
                      help={help}
                      collectedGroupIds={
                        collectedGroupIdsByAccount?.get(active.plan.account) ?? NO_COLLECTED_GROUPS
                      }
                      targetBodyMedal={targetBodyMedal}
                      targetVoiceDb={targetVoiceDb}
                      onOpenMother={onOpenMother}
                    />
                  ))}
                </div>
                );
                return listHost ? createPortal(block, listHost) : block;
              })() : null}
            </div>
          ) : null}

          {showStuds && active.plan.blockedLinks.length > 0 ? (
            <p className="mt-1 text-[11px] text-rose-600" data-testid="breed-blocked">
              注意：有 {active.plan.blockedLinks.length} 条连线会产出非目标蛋
            </p>
          ) : null}
        </div>
      ) : null}

    </div>
  );
}

export function NestLayoutTabs({
  mothers, tab, onChange, high, duo, gapCount,
}: {
  mothers: boolean;
  tab: 'high' | 'duo';
  onChange: (next: 'high' | 'duo') => void;
  high: number;
  duo: number;
  gapCount?: number;
}) {
  const prefix = mothers ? 'mother' : 'stud';
  const base = mothers
    ? 'shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors'
    : 'flex min-h-[26px] shrink-0 items-center justify-center gap-0.5 whitespace-nowrap rounded-full px-2.5 text-[11px] transition-colors';
  const active = mothers ? 'bg-amber-700 text-white' : 'bg-emerald-600 font-semibold text-white';
  return (
    <div
      className={mothers
        ? 'flex items-center justify-between gap-1.5 pb-1'
        : 'mt-1.5 flex items-center justify-between gap-1.5'}
      data-testid={prefix + '-tabs-row'}
    >
      <div
        className={mothers
          ? 'flex min-w-0 flex-1 gap-1 overflow-x-auto'
          : 'flex min-w-0 flex-1 items-center gap-1 overflow-x-auto'}
        data-testid={prefix + '-tabs'}
      >
        {(['high', 'duo'] as const).map((key) => {
          const selected = tab === key;
          const countColor = mothers
            ? selected ? 'text-amber-50' : 'text-slate-600'
            : selected ? 'text-emerald-50' : 'text-slate-400';
          return (
            <button
              key={key}
              type="button"
              onClick={() => onChange(key)}
              aria-pressed={selected}
              data-testid={prefix + '-tab-' + key}
              className={base + ' border ' + (selected ? 'border-transparent ' + active : 'border-slate-300 bg-slate-50 text-slate-600 active:bg-slate-200')}
            >
              {key === 'high' ? '一公一母' : '一公二母'}
              <span className={'ml-1 text-[10px] ' + countColor}>{key === 'high' ? high : duo}</span>
            </button>
          );
        })}
      </div>
      {gapCount != null && <span className="shrink-0 text-[11px] text-slate-600">缺口 {gapCount}</span>}
    </div>
  );
}

/** 异色条件交给同一张看板配窝面板：勾选异色时由这里切到异色迭代卡，不再在外部另挂一块。 */
export interface NestPlanShinyInput {
  coverageSlots?: readonly CoverageSlot[];
  motherCriteria?: MotherCriteria;
  owned: readonly OwnedPet[];
  accounts: readonly string[];
  mode: TargetMode;
  targetGrade: TargetGrade | null;
}

function ShinyNestPlanCard({
  shiny,
  rest,
}: {
  shiny: NestPlanShinyInput;
  rest: Parameters<typeof OrdinaryNestPlanCard>[0];
}) {
  const section = rest.section === 'mothers' ? 'mothers' : 'studs';
  const accounts = shiny.accounts;
  const [activeAccount, setActiveAccount] = useState<string | null>(null);
  const current =
    activeAccount && accounts.includes(activeAccount) ? activeAccount : accounts[0] ?? '';
  const [innerTab, setInnerTab] = useState<'high' | 'duo'>('high');
  const tab = (section === 'mothers' ? rest.motherTab : rest.studTab) ?? innerTab;
  const setTab = (next: 'high' | 'duo') => {
    setInnerTab(next);
    if (section === 'mothers') rest.onMotherTabChange?.(next);
    else rest.onStudTabChange?.(next);
  };
  return (
    <div className="mt-1" data-testid="breed-account">
      {!rest.cardsOnly && accounts.length > 1 ? (
        <div
          className="mb-1.5 grid gap-1.5"
          style={{ gridTemplateColumns: `repeat(${Math.min(accounts.length, 3)}, minmax(0, 1fr))` }}
          data-testid="breed-account-tabs"
        >
          {accounts.map((name) => {
            const selected = name === current;
            return (
              <button
                key={name}
                type="button"
                data-testid="breed-account-tab"
                aria-pressed={selected}
                onClick={() => setActiveAccount(name)}
                className={`flex w-full min-w-0 items-center justify-center whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium transition-colors ${
                  selected
                    ? 'bg-accent-strong text-white'
                    : 'bg-slate-100 text-slate-600 active:bg-slate-200'
                }`}
              >
                {name}
              </button>
            );
          })}
        </div>
      ) : null}
      <ShinyNestPanel
        coverageSlots={shiny.coverageSlots}
        motherCriteria={shiny.motherCriteria}
        listHost={rest.listHost}
        cardsOnly={rest.cardsOnly}
        onLayoutChange={setTab}
        owned={shiny.owned}
        accounts={accounts}
        account={current}
        layoutTab={tab === 'low' ? 'high' : tab}
        collectedGroupIdsByAccount={rest.collectedGroupIdsByAccount}
        shinyTarget
        mode={shiny.mode}
        targetGrade={shiny.targetGrade}
        focus={section === 'mothers' ? 'mothers' : 'studs'}
      />
    </div>
  );
}

export function NestPlanCard(
  props: Parameters<typeof OrdinaryNestPlanCard>[0] & { shiny?: NestPlanShinyInput | null },
) {
  const { shiny, ...rest } = props;
  if (shiny) return <ShinyNestPlanCard shiny={shiny} rest={rest} />;
  return <OrdinaryNestPlanCard {...rest} />;
}
