import './hubResponsive.css';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { SpeciesEntry } from '../../domain/types';
import { GREEN_NEST_ICON, bodyMedalIconByLabel, voiceMedalIconByLabel } from '../../domain/petIcons';
import { allNatureNames, targetNatureNames } from '../../data/catalog';
import { deleteBirthRecord, type BirthRecord } from '../../shared/birthLog';
import { DEMAND_NATURE_MAX, isDemandBody, isDemandVoice, type DemandBody, type DemandVoice } from '../../shared/collectionGroups';
import { batchLabelEggs, greenNestOfParents, healAutoLabeledActivityEggs, inferLabelsFromParents, labelEggManually, type BatchLabelInput } from '../../shared/eggLabeling';
import type { EggParentInfo, EggParentsInfo } from '../../shared/eggMatching';
import type { ManualPairRecord } from '../../api/manualPairs';
import { batchListEggs, listBlockedReason } from '../../shared/eggStore';
import type { EggWorkflowState, WorkflowEgg } from '../../shared/eggWorkflow';
import { BODY_LABELS, PICKABLE_BODIES, PICKABLE_VOICES, VOICE_LABELS } from '../DemandPublishSheet';
import { EggFacts, eggBodyMedalOf, eggWeightPercentOf } from '../EggFacts';
import { PairingPetCard } from '../NestPlanCard';
import { eggTradability, tradableBlockedReason, tradableBlockedText } from '../market/tradable';
import { Button } from '../primitives/Button';
import { ModalSurface } from '../primitives/ModalSurface';
import { useLandscape } from '../useWideLandscape';
import { EggArt } from './EggStockPanel';
import './hubResponsive.css';
import { EggParentPicker, type ParentPoolPet } from './EggParentPicker';
import { PendingParentCard } from './PendingParentCard';
import { formatEggObtainedAtFull } from './eggTime';
import {
  batchLabelConfirmOf,
  batchListConfirmOf,
  candidatePairsOf,
  chuanwoEggsOf,
  formatHeight,
  formatWeight,
  labelInputOfPair,
  manualCandidatePairsOf,
  pairCanProduce,
  pendingEggsOf,
  sortStockEggs,
  stockEggsOf,
  type CandidatePair,
  type EggStockSortDir,
  type EggStockSortMode,
} from './eggStoreView';

/**
 * 蛋仓（背包快照）· 生蛋记录 · 待标注三页（2026-12-07，S30）。
 *
 * 一个页面组件里放三个 tab：Home 的「蛋仓」入口进来先落在蛋仓；生蛋记录与待标注
 * 都是它的同级页。数据全部来自 `state`（已叠过本地采集快照），操作只调用共享纯函数，
 * 通过 `onChange(next)` 交回容器落库 / 叠本地。
 *
 * 口径见 `docs/验收/蛋仓-生蛋记录-待标注-验收用例-2026-12-06.md`。
 */
export type EggStoreTab = 'stock' | 'birth' | 'pending';

export interface EggStorePageProps {
  state: EggWorkflowState;
  accountId: string;
  gameAccountKey: string;
  species: readonly SpeciesEntry[];
  /** 已采集到的精灵池（选择亲本弹窗的候选）；不传时「选择亲本」禁用并提示还没有采集到的精灵。 */
  parentPool?: readonly ParentPoolPet[];
  onChange: (next: EggWorkflowState) => void;
  /** 采集快照无效：页面提示「数据可能过期」。 */
  stale?: boolean;
  initialTab?: EggStoreTab;
  busy?: boolean;
  /** 横屏标题栏的返回（家园页传入）。 */
  railBack?: { label?: string; onClick: () => void };
  /** 顶部 tabs 右侧的账号（上层传入账号名 / 切换器；不传则不显示）。 */
  accountLabel?: ReactNode;
  /** 角色筛选节点（竖屏由家园页 portal 到标题行；横屏放筛选栏）。 */
  characterSelect?: ReactNode;
  /** 从集市改价弹窗「标注」跳进来时，直接打开这颗蛋。 */
  initialSelectedId?: string | null;
  /** 服务端实际 listing 的蛋 id；传了就以此覆盖本地 listed，避免假「已上架」。 */
  listedEggIds?: ReadonlySet<string>;
  /** 已上架 / 有未结单 / 已完成的蛋：不进蛋仓列表。 */
  hiddenEggIds?: ReadonlySet<string>;
  /** 批量挂出的服务端接口位（S29）；未接时只走本地叠加层。 */
  onPublishListings?: (eggIds: readonly string[]) => void;
  /** 换蛋页横屏：把蛋卡上方所有控件移进右侧筛选列，主区只留蛋卡。 */
  sidePanel?: boolean;
  /** 右侧筛选列已由外层的「收起筛选」收起。 */
  sideCollapsed?: boolean;
  /** 服务端手动配对（当前角色）；由 EggStoreScreen 的 useManualPairs 注入。 */
  manualPairs?: readonly ManualPairRecord[];
  /** 确认手动父母后 PUT，返回服务端保存的配对。 */
  onSaveManualPair?: (input: { eggGameId: number; motherPetId: string; fatherPetId: string }) => Promise<ManualPairRecord>;
  /** 换蛋 → 蛋仓入口：不显示「生蛋记录」页签（生蛋记录只放在家园蛋仓，2026-12-18 用户口径）。 */
  hideBirthTab?: boolean;
  /** 家园入口（2026-12-18 用户标注）：只渲染生蛋记录，不再渲染蛋仓 tab / 蛋卡 / 流程。 */
  birthOnly?: boolean;
}

/** 蛋仓工具行的本机记忆（C1 折叠 / C2 只看可上架），按账号分开。 */
const TOOLS_KEY = (accountId: string): string => `roco.eggStockTools.v1:${accountId}`;
type EggStockTools = { collapsed: boolean; onlyTradable: boolean };

function readTools(accountId: string): EggStockTools {
  try {
    const raw = window.localStorage.getItem(TOOLS_KEY(accountId));
    if (!raw) return { collapsed: false, onlyTradable: true };
    const parsed = JSON.parse(raw) as Partial<EggStockTools> | null;
    return {
      collapsed: parsed?.collapsed === true,
      onlyTradable: parsed?.onlyTradable !== false,
    };
  } catch {
    return { collapsed: false, onlyTradable: true };
  }
}

function writeTools(accountId: string, tools: EggStockTools): void {
  try {
    window.localStorage.setItem(TOOLS_KEY(accountId), JSON.stringify(tools));
  } catch {
    // 隐私模式写不了：本次仍生效
  }
}

const nameOf = (species: readonly SpeciesEntry[], gameId: number): string =>
  species.find((entry) => entry.gameId === gameId)?.name ?? '未收录精灵';

const isSpecialOrShiny = (egg: WorkflowEgg): boolean => egg.kind === 'special' || egg.kind === 'shiny';

const timeText = (at?: number): string =>
  at ? formatEggObtainedAtFull(new Date(at).toISOString()) : '—';

const labelSourceText = (egg: WorkflowEgg): string =>
  egg.labelSource === 'manual' ? '手动标注' : egg.labelSource === 'system' ? '系统标注' : '未标注';

/**
 * 一对父母 → 手动标注输入：性格 / 体型 / 声音按父母推算，推不出就留给蛋自己的值。
 * 与 `eggStoreView.labelInputOfPair` 同一口径，只是数据来自「选亲本弹窗确认的那对」，不依赖生蛋记录。
 */
const labelInputOfParents = (parents: EggParentsInfo, egg: WorkflowEgg) => {
  const inferred = inferLabelsFromParents(parents);
  return {
    nature: inferred.nature,
    // 与 labelInputOfPair 同口径：蛋自身已知体型（含满体重 / 零体重）优先保留，未知 / 空才用父母推断值。
    body: isDemandBody(egg.body) && egg.body !== ''
      ? egg.body
      : (inferred.body !== 'unknown' ? inferred.body : ''),
    voice: inferred.voice !== 'unknown' ? inferred.voice : (isDemandVoice(egg.voice) ? egg.voice : ''),
    parents,
    ...(inferred.greenNest === undefined ? {} : { greenNest: inferred.greenNest }),
  };
};

const hasParentText = (value: string | null | undefined): value is string =>
  typeof value === 'string' && value.trim().length > 0;

/**
 * 2026-12-19：父母显示/保存兜底：已有非空值优先，缺的 name/voiceDb/高/重/个体值由本机
 * parentPool 同 id 补齐；池里没有该父母或没有个体值时保留原样，不伪造。
 */
/**
 * 真实家园记录的 parent.id 是 pet_gid（如 "69641"），本机 parentPool 的 id 是
 * captureId（如 "capture_293143_69641"）。先精确匹配；找不到再按 captureId 最后一段
 * 实例号匹配。多个候选优先同 gameId，仍不唯一就不补（不猜）。返回的 id 仍是调用方
 * 传入的原始 id（不把数字 id 改成 captureId）。
 */
const matchParentPool = (
  id: string,
  fallback: EggParentInfo,
  parentPool: readonly ParentPoolPet[],
): ParentPoolPet | undefined => {
  const exact = parentPool.filter((pet) => pet.id === id);
  let candidates = exact;
  if (!candidates.length && id) {
    candidates = parentPool.filter((pet) => {
      const separator = pet.id.lastIndexOf('_');
      return separator >= 0 && pet.id.slice(separator + 1) === id;
    });
  }
  if (!candidates.length) return undefined;
  const sameGame = candidates.filter((pet) => pet.gameId === fallback.gameId);
  if (sameGame.length) candidates = sameGame;
  return candidates.length === 1 ? candidates[0] : undefined;
};

const resolveParentById = (
  id: string,
  fallback: EggParentInfo,
  role: '母本' | '种公',
  parentPool: readonly ParentPoolPet[],
): ParentPoolPet => {
  const found = matchParentPool(id, fallback, parentPool);
  const base = fallback as EggParentInfo & Partial<ParentPoolPet>;
  if (!found) {
    return {
      ...(base as ParentPoolPet),
      id,
      gender: base.gender ?? (role === '母本' ? '母' : '公'),
      heightPercent: base.heightPercent ?? null,
      weightPercent: base.weightPercent ?? null,
    };
  }
  const bonuses = base.individualBonuses?.length ? base.individualBonuses : found.individualBonuses;
  return {
    ...found,
    ...(hasParentText(base.name) ? { name: base.name } : {}),
    ...(hasParentText(base.nature) ? { nature: base.nature } : {}),
    ...(base.body && base.body !== 'unknown' ? { body: base.body } : {}),
    ...(base.voice && base.voice !== 'unknown' ? { voice: base.voice } : {}),
    ...(base.voiceDb !== undefined && base.voiceDb !== null ? { voiceDb: base.voiceDb } : {}),
    ...(base.heightPercent !== undefined && base.heightPercent !== null ? { heightPercent: base.heightPercent } : {}),
    ...(base.weightPercent !== undefined && base.weightPercent !== null ? { weightPercent: base.weightPercent } : {}),
    ...(hasParentText(base.nestName) ? { nestName: base.nestName } : {}),
    ...(base.academy !== undefined ? { academy: base.academy } : {}),
    ...(bonuses?.length ? { individualBonuses: bonuses } : {}),
    ...(base.gender ? { gender: base.gender } : {}),
    ...(base.medalBody !== undefined ? { medalBody: base.medalBody } : {}),
    id,
    gameId: base.gameId || found.gameId,
  };
};

/** 一对父母按 id 逐个补本机个体值/缺项；不改变父母 id、数量与派生标签。 */
const resolveEggParents = (
  parents: EggParentsInfo | undefined,
  parentPool: readonly ParentPoolPet[],
): EggParentsInfo | undefined => {
  if (!parents) return undefined;
  const mother = parents.mother ? resolveParentById(parents.mother.id, parents.mother, '母本', parentPool) : undefined;
  const fathers = parents.fathers?.map((father) => resolveParentById(father.id, father, '种公', parentPool));
  return {
    ...parents,
    ...(mother ? { mother } : {}),
    ...(parents.fathers ? { fathers: fathers ?? [] } : {}),
  };
};

export function EggStorePage({
  state: rawState,
  accountId,
  gameAccountKey,
  species,
  parentPool,
  onChange,
  stale = false,
  initialTab = 'stock',
  initialSelectedId = null,
  listedEggIds,
  hiddenEggIds,
  busy = false,
  railBack,
  characterSelect,
  accountLabel,
  onPublishListings,
  sidePanel = false,
  sideCollapsed = false,
  manualPairs = [],
  onSaveManualPair,
  hideBirthTab = false,
  birthOnly = false,
}: EggStorePageProps) {
  // 2026-12-26：读取/展示保护——旧规则误标的活动/礼包蛋按同一口径清掉自动写入的 parents / 标注来源等；
  // 只命中这类被旧规则自动标注的非自产活动蛋，不碰蛋重推算与奖牌渲染（问题25保持）。
  const state = useMemo(() => healAutoLabeledActivityEggs(rawState), [rawState]);
  const [tab, setTab] = useState<EggStoreTab>(
    hideBirthTab && initialTab === 'birth' ? 'stock' : initialTab,
  );
  /** 2026-12-12：蛋仓 tab 内部的筛选（全部 / 自产 / 特殊）。 */
  const [eggStockFilter, setEggStockFilter] = useState<'all' | 'self-bred' | 'special'>('all');
  /** 2026-12-18：蛋仓列表排序，默认品质升序。 */
  const [stockSort, setStockSort] = useState<{ mode: EggStockSortMode; dir: EggStockSortDir }>({
    mode: 'quality',
    dir: 'asc',
  });
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId ?? null);
  useEffect(() => {
    if (initialSelectedId) setSelectedId(initialSelectedId);
  }, [initialSelectedId]);
  const [confirm, setConfirm] = useState<'list' | 'batch-label' | null>(null);
  const [batchInput, setBatchInput] = useState<BatchLabelInput | null>(null);
  const [notice, setNotice] = useState('');
  const parentPoolSafe = parentPool ?? [];
  const landscape = useLandscape();
  const sideLandscape = sidePanel && landscape;
  const [sideHost, setSideHost] = useState<HTMLElement | null>(null);

  const withServerListed = (egg: WorkflowEgg): WorkflowEgg => listedEggIds
    ? { ...egg, listed: listedEggIds.has(egg.id) || listedEggIds.has(egg.capturedEggId ?? '') }
    : egg;
  const isHeldByUser = (egg: WorkflowEgg): boolean =>
    egg.listed !== true &&
    !hiddenEggIds?.has(egg.id) &&
    !hiddenEggIds?.has(egg.capturedEggId ?? '');
  const stock = useMemo(
    () => stockEggsOf(state, accountId, gameAccountKey).map(withServerListed).filter(isHeldByUser),
    [state, accountId, gameAccountKey, listedEggIds, hiddenEggIds],
  );
  const stockCount = stock.length;
  const pending = useMemo(
    () => sortStockEggs(
      pendingEggsOf(state, accountId, gameAccountKey).map(withServerListed).filter(isHeldByUser),
      species,
      'quality',
      'asc',
    ),
    [state, accountId, gameAccountKey, listedEggIds, hiddenEggIds, species],
  );
  const chuanwo = useMemo(
    () => chuanwoEggsOf(state, accountId, gameAccountKey).filter(isHeldByUser),
    [state, accountId, gameAccountKey, listedEggIds, hiddenEggIds],
  );
  const birth = useMemo(() => (state.birthLog ?? [])
    .filter((record) => record.accountId === accountId && record.gameAccountKey === gameAccountKey)
    .sort((a, b) => b.firstSeenAt - a.firstSeenAt), [state, accountId, gameAccountKey]);
  const selectedBase = state.eggs.find((egg) => egg.id === selectedId) ?? null;
  const selected = selectedBase ? withServerListed(selectedBase) : null;
  /**
   * 批量挂出确认数必须和实际写入同一批蛋（2026-12-18 RV-125）：`batchListEggs` 按 state 里本账号
   * 本角色的蛋遍历（含孵化中的蛋，它会记 skipped.unavailable），不再先经 `stockEggsOf` 把孵化蛋漏掉；
   * 否则确认数按 stock、实际按 state，两边对不上。普通已上架的蛋 `batchListEggs` 静默不改也不计跳过，
   * 确认数同样排除；被阻断的已上架蛋（如孵化中 / 家园 / 串窝）仍会实际计入跳过，保留在确认数里。
   */
  const listConfirm = batchListConfirmOf(state.eggs.filter((egg) => (
    egg.accountId === accountId &&
    (gameAccountKey === '' || egg.gameAccountKey === gameAccountKey) &&
    (egg.listed !== true || listBlockedReason(egg) !== null)
  )));

  const change = (next: EggWorkflowState) => {
    setNotice('');
    onChange(next);
  };

  const birthOnlyPage = birthOnly ? (
    <div className="flex min-w-0 flex-col gap-2" data-testid="egg-store-page" data-tab="birth">
      {characterSelect ? (
        <div className="flex min-w-0 items-center" data-testid="egg-store-character">{characterSelect}</div>
      ) : null}
      {stale ? (
        <p role="status" data-testid="egg-store-stale" className="rounded-lg bg-amber-50 px-2 py-1 text-[11px] leading-4 text-amber-800">
          数据可能过期，建议重新采集
        </p>
      ) : null}
      {notice ? <p role="status" data-testid="egg-store-notice" className="text-[11px] leading-4 text-emerald-700">{notice}</p> : null}
      <BirthTab
        records={birth}
        species={species}
        onDelete={(id) => change(deleteBirthRecord(state, accountId, id))}
      />
    </div>
  ) : null;

  /**
   * 保存这对父母 = 即刻落库（2026-12-12 用户标注）：改成「保存」，保存后**回到蛋详情页**，
   * 不再直接关掉详情；只关选亲本弹窗并提示。失败把错误抛回详情，由它在原 error 位置显示。
   */
  const applyParents = (egg: WorkflowEgg, parents: EggParentsInfo) => {
    change(labelEggManually(state, accountId, egg.id, labelInputOfParents(parents, egg)));
    setNotice('已标注 1 颗');
  };

  /**
   * 2026-12-12 用户标注：三个条件分开成独立标签——全部 / 自产 / 特殊；「蛋仓」字样改成「全部」。
   * 前三个是蛋仓 tab 内部的筛选，后两个是换页签；换到生蛋记录 / 待标注后回来保留选中的筛选。
   */
  const selfBredCount = stock.filter((egg) => egg.provenance === 'self-bred').length;
  const specialCount = stock.filter(isSpecialOrShiny).length;
  const stockFilters = [
    { id: 'all', label: '全部', count: stockCount },
    { id: 'self-bred', label: '自产', count: selfBredCount },
    { id: 'special', label: '特殊', count: specialCount },
  ] as const;
  const tabs: readonly { id: EggStoreTab | `stock-${string}`; label: string; count: number }[] = [
    ...stockFilters.map((item) => ({ id: `stock-${item.id}` as const, label: item.label, count: item.count })),
    ...(hideBirthTab ? [] : [{ id: 'birth' as const, label: '生蛋记录', count: birth.length }]),
    { id: 'pending', label: '待标注', count: pending.length },
  ];
  const activeKey = tab === 'stock' ? `stock-${eggStockFilter}` : tab;

  /**
   * 页签下划线（2026-12-10 用户口径：外观回到原来的下划线式，只把切换做成滑动动画）。
   * 按钮 el 存进 ref，量到 offsetLeft / offsetWidth 后给下划线；拿不到元素就归零，不报错。
   */
  const tabRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [underline, setUnderline] = useState<{ left: number; width: number }>({ left: 0, width: 0 });
  useLayoutEffect(() => {
    const measure = () => {
      const el = tabRefs.current.get(activeKey);
      if (!el) {
        setUnderline({ left: 0, width: 0 });
        return;
      }
      setUnderline({ left: el.offsetLeft, width: el.offsetWidth });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [activeKey, stockCount, birth.length, pending.length, sideCollapsed, sideLandscape]);

  const accountNode = accountLabel ? (
    <span className="egg-store-account-slot relative flex shrink-0" data-testid="egg-store-account">
      {accountLabel}
    </span>
  ) : null;

  const tabBar = (
    <div className="flex min-w-0 items-center gap-1">
      <div className="min-w-0 flex-1">
        <div
          role="tablist"
          aria-label="蛋仓分区"
          data-testid="egg-store-tabs"
          className="relative flex flex-nowrap items-center gap-1 border-b border-slate-200 pb-1"
        >
          {tabs.map((item) => {
            const active = activeKey === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  if (item.id === 'birth' || item.id === 'pending') setTab(item.id);
                  else {
                    setTab('stock');
                    setEggStockFilter(item.id.slice('stock-'.length) as 'all' | 'self-bred' | 'special');
                  }
                  setNotice('');
                }}
                data-testid={`egg-store-tab-${item.id}`}
                ref={(el) => {
                  if (el) tabRefs.current.set(item.id, el);
                  else tabRefs.current.delete(item.id);
                }}
                className={`min-h-[30px] whitespace-nowrap px-2 text-[11px] ${active ? 'font-semibold text-emerald-700' : 'text-slate-500'}`}
              >
                {item.label}
                <span className="ml-0.5 tabular-nums text-[10px] text-slate-400">{item.count}</span>
              </button>
            );
          })}
          <span
            aria-hidden
            data-testid="egg-store-tabs-underline"
            className="pointer-events-none absolute bottom-0 h-[2px] rounded bg-emerald-500 transition-all duration-200 ease-out motion-reduce:transition-none"
            style={{ left: underline.left, width: underline.width }}
          />
        </div>
      </div>
      {!sideLandscape ? accountNode : null}
    </div>
  );

  const headerControls = (
    <>
      {characterSelect ? <div className="flex min-w-0 items-center" data-testid="egg-store-character">{characterSelect}</div> : null}
      {tabBar}
      {stale ? (
        <p role="status" data-testid="egg-store-stale" className="rounded-lg bg-amber-50 px-2 py-1 text-[11px] leading-4 text-amber-800">
          数据可能过期，建议重新采集
        </p>
      ) : null}
      {notice ? <p role="status" data-testid="egg-store-notice" className="text-[11px] leading-4 text-emerald-700">{notice}</p> : null}
    </>
  );

  const content = tab === 'stock' || (hideBirthTab && tab === 'birth') ? (
    <StockTab
      eggs={stock}
      filter={eggStockFilter}
      accountId={accountId}
      species={species}
      sort={stockSort}
      onSortChange={setStockSort}
      onOpen={(id) => setSelectedId(id)}
      onBatchList={() => setConfirm('list')}
      busy={busy}
      sideMode={sideLandscape}
      sideHost={sideHost}
      accountSlot={sideLandscape ? accountNode : undefined}
    />
  ) : tab === 'birth' ? (
    <BirthTab
      records={birth}
      species={species}
      onDelete={(id) => change(deleteBirthRecord(state, accountId, id))}
    />
  ) : (
    <PendingTab
      state={state}
      accountId={accountId}
      gameAccountKey={gameAccountKey}
      eggs={pending}
      chuanwo={chuanwo}
      species={species}
      parentPool={parentPoolSafe}
      manualPairs={manualPairs}
      onSaveManualPair={onSaveManualPair}
      onOpenEgg={(id) => setSelectedId(id)}
      onChange={change}
    />
  );

  const page = sideLandscape ? (
    <div
      className="egg-store-landscape-shell min-w-0"
      data-collapsed={sideCollapsed ? 'true' : 'false'}
      data-testid="egg-store-page"
      data-tab={tab}
    >
      <div className="egg-store-main flex min-w-0 flex-col gap-2" data-testid="egg-store-main">
        {content}
      </div>
      {!sideCollapsed ? (
        <aside className="egg-store-side-filters" data-testid="egg-store-side-filters">
          {headerControls}
          <div ref={setSideHost} />
        </aside>
      ) : null}
    </div>
  ) : (
    <div className="flex min-w-0 flex-col gap-2" data-testid="egg-store-page" data-tab={tab}>
      {headerControls}
      {content}
    </div>
  );

  const body = railBack && landscape ? (
    <div className="egg-stock-layout" data-collapsed="true">
      <div className="egg-stock-main flex min-w-0 flex-col gap-2">{birthOnly ? birthOnlyPage : page}</div>
      <aside className="egg-stock-rail" data-testid="egg-stock-rail" aria-label="蛋仓标题栏">
        <button type="button" onClick={railBack.onClick} title={railBack.label ?? '返回家园'} className="egg-stock-rail-back" data-testid="egg-stock-rail-back">
          {railBack.label ?? '返回家园'}
        </button>
        <h2 className="egg-stock-rail-title" data-testid="egg-stock-rail-title">{birthOnly ? '生蛋记录' : '我的蛋仓'}</h2>
      </aside>
    </div>
  ) : birthOnly ? birthOnlyPage : page;

  return (
    <>
      {body}
      {!birthOnly && selected ? (
        <EggDetail
          state={state}
          egg={selected}
          species={species}
          busy={busy}
          parentPool={parentPoolSafe}
          onChange={change}
          onBatchLabel={(input) => { setBatchInput(input); setConfirm('batch-label'); }}
          onConfirmParents={(parents) => applyParents(selected, parents)}
          onClose={() => setSelectedId(null)}
        />
      ) : null}
      {!birthOnly ? (
        <>
          <ModalSurface
            open={confirm === 'list'}
            title="批量挂出"
        onClose={() => setConfirm(null)}
        footer={(
          <div className="flex gap-1.5">
            <Button
              size="sm"
              busy={busy}
              disabled={listConfirm.listable.length === 0}
              data-testid="egg-batch-list-confirm"
              onClick={() => {
                const result = batchListEggs(state, accountId, gameAccountKey);
                change(result.state);
                onPublishListings?.(result.listed);
                setConfirm(null);
                setNotice(`已挂出 ${result.listed.length} 颗，跳过 ${result.skipped.chuanwo + result.skipped.unlabeled + result.skipped.medal + result.skipped.unavailable} 颗`);
              }}
            >
              确认挂出 {listConfirm.listable.length} 颗
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setConfirm(null)}>取消</Button>
          </div>
        )}
      >
        <div className="flex flex-col gap-2 p-3 text-sm" data-testid="egg-batch-list-sheet">
          <p data-testid="egg-batch-list-text">
            {`将挂出 ${listConfirm.listable.length} 颗，跳过 ${listConfirm.skipped} 颗（已标注 ${listConfirm.annotated} / 待标注 ${listConfirm.pending}）`}
          </p>
          <p className="text-[11px] leading-4 text-slate-500">
            {`跳过原因：串窝 ${listConfirm.chuanwo} · 未标注 ${listConfirm.unlabeled} · 奖牌不齐 ${listConfirm.medal} · 异色蛋 ${listConfirm.shiny} · 活动蛋 / 首领蛋 / 珍贵精灵蛋（特殊） ${listConfirm.special} · 已上架 ${listConfirm.alreadyListed} · 其它 ${listConfirm.unavailable}`}
          </p>
          <p className="text-[11px] leading-4 text-slate-500">条件：非串窝 + 双奖牌 + 已标注；仅普通蛋（可交易）可挂出。</p>
        </div>
      </ModalSurface>
      <BatchLabelConfirm
        open={confirm === 'batch-label' && batchInput !== null}
        state={state}
        accountId={accountId}
        gameAccountKey={gameAccountKey}
        input={batchInput}
        busy={busy}
        onClose={() => setConfirm(null)}
        onNotice={(text) => { setConfirm(null); setNotice(text); }}
        onChange={change}
      />
        </>
      ) : null}
    </>
  );
}

/* ───────────────────────── 蛋仓 tab ───────────────────────── */

function StockTab({
  eggs,
  filter,
  accountId,
  species,
  sort,
  onSortChange,
  onOpen,
  onBatchList,
  busy,
  sideMode = false,
  sideHost = null,
  accountSlot,
}: {
  eggs: readonly WorkflowEgg[];
  filter: 'all' | 'self-bred' | 'special';
  accountId: string;
  species: readonly SpeciesEntry[];
  sort: { mode: EggStockSortMode; dir: EggStockSortDir };
  onSortChange: (next: { mode: EggStockSortMode; dir: EggStockSortDir }) => void;
  onOpen: (id: string) => void;
  onBatchList: () => void;
  busy: boolean;
  sideMode?: boolean;
  sideHost?: HTMLElement | null;
  accountSlot?: ReactNode;
}) {
  // 2026-12-08 标注：折叠同种蛋；展开的子卡按「右侧放得下就放右侧」的规则排
  const [tools, setTools] = useState<EggStockTools>(() => readTools(accountId));
  const collapsed = tools.collapsed;
  const onlyTradable = tools.onlyTradable;
  const setCollapsed = (update: (value: boolean) => boolean) => {
    setTools((current) => ({ ...current, collapsed: update(current.collapsed) }));
  };
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set());
  /** 筛选条件上方的搜索词（2026-12-08） */
  const [stockQuery, setStockQuery] = useState('');
  useEffect(() => {
    writeTools(accountId, tools);
  }, [accountId, tools]);
  const keyword = stockQuery.trim();
  const filteredEggs = eggs
    .filter((egg) => filter === 'all'
      || (filter === 'self-bred' && egg.provenance === 'self-bred')
      || (filter === 'special' && isSpecialOrShiny(egg)))
    .filter((egg) => !onlyTradable || eggTradability(egg) === 'listable')
    .filter((egg) => !keyword || nameOf(species, egg.eggGameId).includes(keyword));
  // 2026-12-18：排序放在筛选之后、折叠分组之前，折叠组的组内顺序也跟着排序。
  const visibleEggs = sortStockEggs(filteredEggs, species, sort.mode, sort.dir);

  const pickSort = (mode: EggStockSortMode) => {
    onSortChange(
      sort.mode === mode
        ? { mode, dir: sort.dir === 'asc' ? 'desc' : 'asc' }
        : { mode, dir: 'asc' },
    );
  };
  const sortArrow = (mode: EggStockSortMode): string =>
    sort.mode === mode ? (sort.dir === 'asc' ? '↑' : '↓') : '⇅';

  const toggleGroup = (groupKey: string) => {
    setOpenGroups((current) => {
      const next = new Set(current);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const cardOf = (egg: WorkflowEgg) => (
    <div key={egg.id} className="egg-card-slot">
      <StockCard egg={egg} species={species} onOpen={onOpen} deriveBody={isSpecialOrShiny(egg)} />
    </div>
  );

  /** 竖屏四列；横屏由 CSS 按竖屏卡宽自动加列（组卡展开时子卡紧跟组卡顺排） */
  const cells: ReactNode[] = [];
  if (!collapsed) {
    for (const egg of visibleEggs) {
      cells.push(cardOf(egg));
    }
  } else {
    for (const { key, egg, count, group } of groupSameEggs(visibleEggs)) {
      if (count === 1) {
        cells.push(cardOf(egg));
        continue;
      }
      const open = openGroups.has(key);
      const groupCard = (
        <div key={key} className="egg-card-slot">
          <GroupEggCard
            egg={egg}
            name={nameOf(species, egg.eggGameId)}
            count={count}
            open={open}
            onToggle={() => toggleGroup(key)}
          />
        </div>
      );
      if (!open) {
        cells.push(groupCard);
        continue;
      }
      // 点开组卡：组卡后面紧跟子卡顺排，整页不留空位（2026-12-08）
      cells.push(groupCard);
      for (const child of group) {
        cells.push(cardOf(child));
      }
    }
  }

  const controls = (
    <>
      <div className="flex items-center gap-1.5" data-testid="egg-stock-search-row">
        <div className="min-w-0 flex-1" data-testid="egg-stock-search">
          <input
            type="search"
            value={stockQuery}
            onChange={(event) => setStockQuery(event.target.value)}
            placeholder="搜索蛋名"
            aria-label="搜索蛋名"
            className="min-h-[32px] w-full rounded-lg border border-slate-200 px-2 text-[12px] text-slate-700 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-100"
          />
        </div>
        {accountSlot ?? null}
      </div>
      <div
        className={sideMode ? 'flex flex-col items-stretch gap-1.5' : 'flex items-center justify-between gap-1.5'}
        data-testid="egg-stock-toolbar"
      >
        <Button
          size="sm"
          variant="secondary"
          busy={busy}
          data-testid="egg-batch-list"
          className={sideMode ? 'w-full' : undefined}
          onClick={onBatchList}
        >
          批量挂出
        </Button>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <button
            type="button"
            role="switch"
            aria-checked={onlyTradable}
            data-testid="egg-stock-only-tradable"
            onClick={() => setTools((current) => ({ ...current, onlyTradable: !current.onlyTradable }))}
            className={`min-h-[24px] whitespace-nowrap rounded-md border px-1.5 text-[10px] leading-none ${
              onlyTradable
                ? 'border-emerald-200 bg-emerald-50 font-semibold text-emerald-700'
                : 'border-slate-200 bg-white text-slate-500'
            }`}
          >
            只看可上架
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={collapsed}
            aria-label={collapsed ? '展开同种蛋' : '折叠同种蛋'}
            data-testid="egg-stock-tools-toggle"
            onClick={() => setCollapsed((value) => !value)}
            className="relative flex h-[24px] w-[64px] shrink-0 items-center overflow-hidden rounded-md border border-slate-200 bg-slate-100 text-[10px] leading-none"
          >
            <span
              aria-hidden
              className={`absolute top-[1px] h-[20px] w-[30px] rounded bg-emerald-500 shadow-sm transition-transform duration-200 ${
                collapsed ? 'translate-x-[1px]' : 'translate-x-[31px]'
              }`}
            />
            <span className={`relative z-10 flex-1 text-center ${collapsed ? 'font-semibold text-white' : 'text-slate-500'}`}>
              折叠
            </span>
            <span className={`relative z-10 flex-1 text-center ${collapsed ? 'text-slate-500' : 'font-semibold text-white'}`}>
              展开
            </span>
          </button>
        </div>
      </div>
      {/* 2026-12-18：游戏同款品质排序 / 获取时间排序 + 升序降序切换（默认品质升序）。 */}
      <div className="flex items-center gap-1.5" data-testid="egg-stock-sort-row">
        {([
          ['quality', '品质排序'],
          ['time', '获取时间'],
        ] as const).map(([mode, label]) => {
          const active = sort.mode === mode;
          return (
            <button
              key={mode}
              type="button"
              aria-pressed={active}
              aria-label={`${label}，${active ? (sort.dir === 'asc' ? '升序' : '降序') : '点击切换'}`}
              data-testid={`egg-stock-sort-${mode}`}
              data-sort-dir={active ? sort.dir : undefined}
              onClick={() => pickSort(mode)}
              className={`min-h-[24px] whitespace-nowrap rounded-md border px-1.5 text-[10px] leading-none ${
                active
                  ? 'border-emerald-200 bg-emerald-50 font-semibold text-emerald-700'
                  : 'border-slate-200 bg-white text-slate-500'
              }`}
            >
              {label}
              <span aria-hidden className="ml-0.5">{sortArrow(mode)}</span>
            </button>
          );
        })}
      </div>
    </>
  );

  return (
    <>
      {sideMode && sideHost ? createPortal(controls, sideHost) : null}
      <div className="flex min-w-0 flex-col gap-2" data-testid="egg-stock-page">
      {!sideMode ? controls : null}
      {visibleEggs.length ? (
        <div
          className={`egg-stock-grid grid grid-cols-4 gap-1${cells.length > 0 && cells.length <= 4 ? ' is-sparse-cards' : ''}`}
          data-testid="egg-stock-grid"
          data-collapsed={collapsed ? 'true' : 'false'}
        >
          {cells}
        </div>
      ) : (
        <p data-testid="egg-stock-empty" className="py-6 text-center text-xs text-slate-500">
          {eggs.length ? '没有可上架的蛋，关掉「只看可上架」看待标注' : '还没有采集到背包蛋'}
        </p>
      )}
      </div>
    </>
  );
}

/**
 * 同种蛋折叠：每个精灵只留一张组卡，并带上全部子卡（2026-12-08 标注）。
 * 特殊蛋 / 异色蛋不参与普通蛋的同种聚合，始终按独立单卡展示（避免普通蛋头像顶替异色蛋）。
 */
function groupSameEggs(
  eggs: readonly WorkflowEgg[],
): readonly { key: string; egg: WorkflowEgg; count: number; group: readonly WorkflowEgg[] }[] {
  const map = new Map<string, { key: string; egg: WorkflowEgg; group: WorkflowEgg[] }>();
  for (const egg of eggs) {
    const key = isSpecialOrShiny(egg) ? `egg:${egg.id}` : `species:${egg.eggGameId}`;
    const hit = map.get(key);
    if (hit) hit.group.push(egg);
    else map.set(key, { key, egg, group: [egg] });
  }
  return [...map.values()].map((item) => ({
    key: item.key,
    egg: item.egg,
    count: item.group.length,
    group: item.group,
  }));
}

/** 折叠后的组卡（2026-12-08 标注）：只显示头像、名字与「N颗」；点一下在下方展开子卡。 */
function GroupEggCard({
  egg,
  name,
  count,
  open,
  onToggle,
}: {
  egg: WorkflowEgg;
  name: string;
  count: number;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      data-testid="egg-stock-group"
      data-open={open ? 'true' : 'false'}
      aria-expanded={open}
      className="relative flex h-[119px] min-w-0 flex-col items-center overflow-hidden rounded-lg border border-slate-200 bg-white text-left"
    >
      <header className="h-[17px] w-full shrink-0" />
      {/* 展开指示：头像右侧的长箭头，高同头像（2026-12-08） */}
      <span
        aria-hidden
        data-testid="egg-stock-group-chevron"
        data-open={open ? 'true' : 'false'}
        className={`pointer-events-none absolute right-[5px] top-[53px] flex -translate-y-1/2 items-center justify-center text-slate-400 transition-transform duration-200 ${
          open ? 'rotate-180' : ''
        }`}
      >
        <svg viewBox="0 0 11 43" className="h-[43px] w-[11px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 6 L8 21.5 L3 37" />
        </svg>
      </span>
      <div className="flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 pb-1 [&>*]:shrink-0">
        <EggArt eggGameId={egg.eggGameId} name={name} kind={egg.kind} itemConfId={egg.itemConfId} />
        <strong className="w-full truncate px-0.5 text-center text-[10.5px] leading-[13px]">{name}</strong>
        <span data-testid="egg-stock-group-count" className="w-full text-center text-[10.5px] leading-[13px] text-slate-600">
          {count}颗
        </span>
      </div>
    </button>
  );
}

/**
 * 蛋卡（列表 / 待标注 / 蛋详情小卡共用，2026-12-10）：
 * - 默认渲染成 `<button>`（列表里点一下开详情）；
 * - `interactive={false}` 时渲染成 `<div>`，不带 onClick / role / tabIndex，供蛋详情左侧的只读小卡使用；
 * - `testId` 默认 `egg-stock-card`，蛋详情传 `egg-detail-mini-card`，避免同一页面出现两个同 testid 的元素。
 * - `deriveBody`：蛋没标体型时按物种蛋重区间推算奖牌（2026-12-10 详情小卡口径；2026-12-25
 *   蛋仓列表对 `kind === 'special'` 也启用，普通蛋列表保持 false）。
 */
export function StockCard({
  egg,
  species,
  onOpen,
  count,
  interactive = true,
  deriveBody = false,
  testId = 'egg-stock-card',
  selected = false,
  onActivate,
}: {
  egg: WorkflowEgg;
  species: readonly SpeciesEntry[];
  onOpen: (id: string) => void;
  count?: number;
  interactive?: boolean;
  /** 蛋详情小卡用：蛋没标体型时用 `eggBodyMedalOf(物种蛋重区间, 蛋重)` 推算奖牌（默认 false）。 */
  deriveBody?: boolean;
  testId?: string;
  /** 待标注页选中态：只由外层 ring 表达，卡片仍保持单层；默认 false 不影响蛋仓/详情/几何。 */
  selected?: boolean;
  /** 待标注页：点卡片本体切换选中（不再打开详情）；详情走独立入口。不传时保持原 onClick=onOpen。 */
  onActivate?: () => void;
}) {
  /**
   * 体型奖牌（2026-12-10）：蛋自己标了合法档位就用它；`deriveBody` 时没标注就按蛋重推算，
   * 推得出来才画（推不出来的名字是空串，仍走下面的「—」）。蛋重缺失 / 0 视为未采集，不推算。
   */
  const bodyLabel = bodyMedalIconByLabel(egg.body)
    ? egg.body
    : deriveBody && typeof egg.weightGrams === 'number' && egg.weightGrams > 0
      ? eggBodyMedalOf(species.find((entry) => entry.gameId === egg.eggGameId)?.eggSize, egg.weightGrams)
      : '';
  const bodyIcon = bodyMedalIconByLabel(bodyLabel);
  const voiceIcon = voiceMedalIconByLabel(egg.voice);
  const blocked = tradableBlockedReason(egg);
  const labelable = eggTradability(egg) === 'labelable';
  const cardClassName = `relative flex h-[119px] min-w-0 flex-col items-center overflow-hidden rounded-lg border border-slate-200 bg-white text-left${selected ? ' ring-2 ring-rose-400' : ''}`;
  const content = (
    <>
      {/* 头部：左不可交易原因；右上角第一行性格（未知写「未知」）、下面竖排奖牌 */}
      <header className="flex w-full items-start justify-between gap-1 px-1 pt-1">
        <span className="relative flex min-w-0 flex-col items-start gap-0.5">
          {/* 2026-12-08：自产角标放左上角 */}
          {egg.provenance === 'self-bred' ? (
            <span
              data-testid="egg-card-self-bred"
              className="shrink-0 rounded bg-emerald-50 px-1 text-[8.5px] font-semibold leading-none text-emerald-700"
            >
              自产
            </span>
          ) : null}
          {egg.chuanwo ? (
            <span data-testid="egg-card-chuanwo" className="shrink-0 rounded bg-amber-50 px-1 text-[8.5px] font-semibold leading-none text-amber-700">串窝</span>
          ) : null}
          {egg.listed === true ? (
            <span
              data-testid="egg-card-tradable"
              className="shrink-0 rounded bg-emerald-50 px-1 text-[8.5px] font-semibold leading-none text-emerald-700"
            >
              已上架
            </span>
          ) : labelable ? (
            <span
              data-testid="egg-card-status"
              data-tradable="pending"
              className="shrink-0 rounded bg-sky-50 px-1 text-[8.5px] font-semibold leading-none text-sky-700"
            >
              待标注
            </span>
          ) : blocked ? (
            <span
              data-testid="egg-card-status"
              data-tradable="false"
              className="shrink-0 rounded bg-amber-50 px-1 text-[8.5px] font-semibold leading-none text-amber-700"
            >
              {tradableBlockedText(blocked, egg)}
            </span>
          ) : (
            <span
              data-testid="egg-card-status"
              data-tradable="unlisted"
              className="shrink-0 rounded bg-slate-100 px-1 text-[8.5px] font-semibold leading-none text-slate-500"
            >
              未上架
            </span>
          )}
          {egg.greenNest ? (
            <img
              data-testid="egg-card-green-nest"
              src={GREEN_NEST_ICON}
              alt="绿窝"
              title="绿窝"
              className="pointer-events-none absolute left-0 top-full z-10 size-2.5 object-contain"
            />
          ) : null}
        </span>
        <span
          data-testid="egg-card-nature"
          className="max-w-[4.4rem] shrink-0 truncate text-[9px] leading-[11px] text-slate-600"
          title={egg.nature?.trim() || '未知'}
        >
          {egg.nature?.trim() || '未知'}
        </span>
      </header>
      {/* 体型 / 声音奖牌：右边缘竖排，与蛋图同高 */}
      <span className="absolute right-0.5 top-[15px] z-10 flex flex-col items-end gap-0.5">
        {bodyIcon ? (
          <img src={bodyIcon} alt={bodyLabel} title={bodyLabel} className="size-3.5 object-contain" data-testid="egg-body-medal" />
        ) : (
          <span data-testid="egg-body-unlabeled" className="text-[9px] leading-none text-slate-300">—</span>
        )}
        {voiceIcon ? (
          <img src={voiceIcon} alt={egg.voice} title={egg.voice} className="size-3.5 object-contain" data-testid="egg-voice-medal" />
        ) : (
          <span data-testid="egg-voice-unlabeled" className="text-[9px] leading-none text-slate-300">—</span>
        )}
      </span>
      {/* 折叠同种蛋时显示总数（2026-12-08） */}
      {count && count > 1 ? (
        <span
          data-testid="egg-card-count"
          className="absolute right-1 bottom-1 rounded bg-slate-700 px-1 text-[8px] leading-[12px] text-white"
        >
          ×{count}
        </span>
      ) : null}
      <div data-testid="egg-card-content" className="flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 pb-1 [&>*]:shrink-0">
        <EggArt eggGameId={egg.eggGameId} name={nameOf(species, egg.eggGameId)} kind={egg.kind} itemConfId={egg.itemConfId} />
        <strong className="w-full truncate px-0.5 text-center text-[10.5px] leading-[13px]">{nameOf(species, egg.eggGameId)}</strong>
        <span data-testid="egg-card-measure" className="flex w-full flex-col items-center">
          <span className="w-full truncate text-center text-[10px] leading-[12px] text-slate-600">
            {typeof egg.heightCm === 'number' && egg.heightCm > 0 ? `高${formatHeight(egg.heightCm)}` : '未采集'}
          </span>
          <span className="w-full truncate text-center text-[10px] leading-[12px] text-slate-600">
            {typeof egg.weightGrams === 'number' && egg.weightGrams > 0 ? `重${formatWeight(egg.weightGrams)}` : '未采集'}
          </span>
        </span>
        {/* 状态统一在左上角，卡底不再重复 */}
      </div>
    </>
  );
  if (!interactive) {
    return (
      <div data-testid={testId} data-egg-id={egg.id} data-interactive="false" className={cardClassName}>
        {content}
      </div>
    );
  }
  return (
    <button
      type="button"
      data-testid={testId}
      data-egg-id={egg.id}
      aria-pressed={onActivate ? selected : undefined}
      onClick={() => (onActivate ? onActivate() : onOpen(egg.id))}
      className={cardClassName}
    >
      {content}
    </button>
  );
}

/* ───────────────────────── 生蛋记录 tab ───────────────────────── */

function BirthTab({
  records,
  species,
  onDelete,
}: {
  records: readonly BirthRecord[];
  species: readonly SpeciesEntry[];
  onDelete: (id: string) => void;
}) {
  const parentName = (parent: EggParentInfo): string => {
    const explicit = parent.name?.trim();
    if (explicit) return explicit;
    if (parent.gameId > 0) {
      // 旧记录只留 gameId、name 为空：按图鉴回填物种名；查不到不要拿「未收录精灵」冒充。
      const catalogName = species.find((entry) => entry.gameId === parent.gameId)?.name?.trim();
      if (catalogName) return catalogName;
    }
    return '未知';
  };
  const nestTextOf = (record: BirthRecord, hasParents: boolean): string => {
    if (record.greenNest === true) return '绿窝';
    if (record.greenNest === false) return '普窝';
    // 旧写入路径普通蛋省略 greenNest(false)；有父母信息时按「普窝」兼容，完全没有父母才保留未知。
    if (record.greenNest === undefined && hasParents) return '普窝';
    return '窝型未知';
  };
  const [confirmId, setConfirmId] = useState<string | null>(null);
  if (!records.length) {
    return <p data-testid="birth-log-empty" className="py-6 text-center text-xs text-slate-500">还没有生蛋记录</p>;
  }
  return (
    <div className="birth-log-grid min-w-0" data-testid="birth-log-page">
      {records.map((record) => {
        const mothers = record.parents.mother ? [record.parents.mother] : [];
        const fathers = record.parents.fathers ?? [];
        const parentList = [...mothers, ...fathers];
        const taken = record.takenAt
          ? `${record.takenAtApprox ? '约 ' : ''}${timeText(record.takenAt)}（${record.takenAtSource === 'capture' ? '采集' : '巡查发现'}）`
          : '—';
        return (
          <article key={record.id} data-testid="birth-record" data-record-id={record.id} className="flex min-w-0 items-start gap-1.5 rounded-lg border border-slate-200 bg-white p-1.5">
            <EggArt eggGameId={record.eggGameId} name={nameOf(species, record.eggGameId)} size={30} />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1">
                <strong className="min-w-0 truncate text-[11px] leading-4">{nameOf(species, record.eggGameId)}的蛋</strong>
                <span data-testid="birth-nest" className="shrink-0 rounded bg-slate-50 px-1 text-[8.5px] leading-4 text-slate-500">
                  {nestTextOf(record, parentList.length > 0)}
                </span>
              </div>
              <p className="truncate text-[9.5px] leading-3 text-slate-500" data-testid="birth-parents">
                父母：{parentList.map((parent) => parentName(parent)).join(' × ') || '没有记录'}
              </p>
              <p className="truncate text-[9.5px] leading-3 text-slate-500" data-testid="birth-first-seen">
                发现 {timeText(record.firstSeenAt)}
              </p>
              <p className="truncate text-[9.5px] leading-3 text-slate-600" data-testid="birth-taken-at">
                取蛋 {taken}
              </p>
            </div>
            {confirmId === record.id ? (
              <span className="flex shrink-0 flex-col gap-1">
                <Button size="sm" variant="danger" data-testid="birth-delete-confirm" onClick={() => { onDelete(record.id); setConfirmId(null); }}>确认删除</Button>
                <Button size="sm" variant="secondary" onClick={() => setConfirmId(null)}>取消</Button>
              </span>
            ) : (
              <Button size="sm" variant="text" data-testid="birth-delete" onClick={() => setConfirmId(record.id)}>删除</Button>
            )}
          </article>
        );
      })}
    </div>
  );
}

/* ───────────────────────── 待标注 tab ───────────────────────── */

function PendingTab({
  state,
  accountId,
  gameAccountKey,
  eggs,
  chuanwo,
  species,
  parentPool,
  manualPairs,
  onSaveManualPair,
  onOpenEgg,
  onChange,
}: {
  state: EggWorkflowState;
  accountId: string;
  gameAccountKey: string;
  eggs: readonly WorkflowEgg[];
  chuanwo: readonly WorkflowEgg[];
  species: readonly SpeciesEntry[];
  parentPool: readonly ParentPoolPet[];
  manualPairs: readonly ManualPairRecord[];
  onSaveManualPair?: (input: { eggGameId: number; motherPetId: string; fatherPetId: string }) => Promise<ManualPairRecord>;
  onOpenEgg: (id: string) => void;
  onChange: (next: EggWorkflowState) => void;
}) {
  /** 独立页面测试没有服务端注入时，仍允许确认手动配对（仅本次挂载）。 */
  const [localManualPairs, setLocalManualPairs] = useState<ManualPairRecord[]>([]);
  const [selectedPairKey, setSelectedPairKey] = useState<string | null>(null);
  const [selectedEggIds, setSelectedEggIds] = useState<ReadonlySet<string>>(new Set());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [mismatch, setMismatch] = useState<{ pairKey: string; eggIds: string[]; badIds: string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const sourceManualPairs = onSaveManualPair ? manualPairs : [...manualPairs, ...localManualPairs];
  const homePairs = useMemo(
    () => candidatePairsOf(state, accountId, gameAccountKey, species),
    [state, accountId, gameAccountKey, species],
  );
  const manualPairCards = useMemo(
    () => manualCandidatePairsOf(sourceManualPairs, parentPool, eggs, species),
    [sourceManualPairs, parentPool, eggs, species],
  );
  const pairLabelByKey = useMemo(() => {
    const labels = new Map<string, string>();
    let index = 0;
    for (const pair of [...homePairs, ...manualPairCards]) {
      labels.set(pair.key, String.fromCharCode(65 + (index % 26)));
      index += 1;
    }
    return labels;
  }, [homePairs, manualPairCards]);
  const displayedPairs = useMemo(
    () => [...manualPairCards, ...homePairs],
    [manualPairCards, homePairs],
  );
  const selectedPair = displayedPairs.find((pair) => pair.key === selectedPairKey) ?? null;
  const mismatchPair = mismatch ? displayedPairs.find((pair) => pair.key === mismatch.pairKey) ?? null : null;

  useEffect(() => {
    if (selectedPairKey && !displayedPairs.some((pair) => pair.key === selectedPairKey)) {
      setSelectedPairKey(null);
    }
  }, [displayedPairs, selectedPairKey]);

  /** 显示沿用同一 id 合并：已有非空优先、缺的字段/个体值由 parentPool 补。 */
  const parentById = (id: string, fallback: EggParentInfo, role: '母本' | '种公'): ParentPoolPet => (
    resolveParentById(id, fallback, role, parentPool)
  );
  const pairIsGreenNest = (pair: CandidatePair): boolean => (
    pair.greenNest === true ||
    (pair.greenNest === undefined && greenNestOfParents(pair.parents) === true)
  );
  const pairMother = (pair: CandidatePair) => parentById(pair.mother.id, pair.mother, '母本');
  const pairFather = (pair: CandidatePair) => {
    const father = pair.fathers[0] ?? pair.parents.fathers?.[0];
    return father ? parentById(father.id, father, '种公') : null;
  };

  if (!eggs.length && !chuanwo.length) {
    return (
      <div>
        <p data-testid="pending-empty" className="py-6 text-center text-xs text-slate-500">现在没有待标注的蛋</p>
        {message ? (
          <p role="status" data-testid="pending-notice" className="rounded-lg bg-emerald-50 px-2 py-1 text-[11px] text-emerald-700">
            {message}
          </p>
        ) : null}
      </div>
    );
  }

  const applyLabel = (pair: CandidatePair, eggIds: readonly string[]) => {
    let next = state;
    let labeled = 0;
    // 写入前把父母按 id 与本机池补全（重点 individualBonuses，以及缺的 name/voiceDb/高/重）。
    const resolvedParents = resolveEggParents(pair.parents, parentPool);
    for (const eggId of eggIds) {
      const egg = state.eggs.find((item) => item.id === eggId && item.accountId === accountId);
      if (!egg) continue;
      const input = labelInputOfPair(pair, egg);
      next = labelEggManually(
        next,
        accountId,
        egg.id,
        resolvedParents ? { ...input, parents: resolvedParents } : input,
      );
      // labelEggManually 带 parents 时会按父母重算绿窝；候选配对已有的 greenNest 结论要保留。
      if (input.greenNest !== undefined) {
        next = {
          ...next,
          eggs: next.eggs.map((item) => (
            item.id === egg.id && item.accountId === accountId ? { ...item, greenNest: input.greenNest } : item
          )),
        };
      }
      labeled += 1;
    }
    onChange(next);
    setSelectedEggIds(new Set());
    setMismatch(null);
    setMessage(`已标注 ${labeled} 颗：写入父母 + 推算性格/体型/声音`);
  };

  const finishLabel = () => {
    if (!selectedPair) {
      setMessage('先选左边一对父母');
      return;
    }
    if (!selectedEggIds.size) {
      setMessage('先勾右边的蛋');
      return;
    }
    const chosen = eggs.filter((egg) => selectedEggIds.has(egg.id));
    const bad = chosen.filter((egg) => !pairCanProduce(selectedPair.parents, egg, species));
    if (bad.length) {
      setMismatch({ pairKey: selectedPair.key, eggIds: chosen.map((egg) => egg.id), badIds: bad.map((egg) => egg.id) });
      return;
    }
    applyLabel(selectedPair, chosen.map((egg) => egg.id));
  };

  const confirmMismatch = () => {
    if (!mismatch) return;
    const pair = displayedPairs.find((item) => item.key === mismatch.pairKey) ?? null;
    if (!pair) {
      setMismatch(null);
      return;
    }
    applyLabel(pair, mismatch.eggIds);
  };

  const saveManualPair = async (parents: EggParentsInfo) => {
    const mother = parents.mother;
    const father = parents.fathers?.[0];
    if (!mother || !father) return;
    setSaving(true);
    try {
      const saved = onSaveManualPair
        ? await onSaveManualPair({ eggGameId: mother.gameId, motherPetId: mother.id, fatherPetId: father.id })
        : {
            id: `local-${Date.now()}`,
            gameAccountKey,
            eggGameId: mother.gameId,
            motherPetId: mother.id,
            fatherPetId: father.id,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            deletedAt: null,
          };
      if (!onSaveManualPair) setLocalManualPairs((current) => [saved, ...current]);
      setSelectedPairKey(`manual:${saved.id}`);
      setPickerOpen(false);
      setMessage('已添加手动配对');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '手动配对保存失败');
    } finally {
      setSaving(false);
    }
  };

  const toggleEgg = (id: string) => {
    setSelectedEggIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setMessage('');
  };
  const togglePair = (key: string) => {
    setSelectedPairKey((current) => (current === key ? null : key));
  };

  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="pending-page">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1.06fr)] gap-2" data-testid="pending-two-columns">
        <section className="flex min-w-0 flex-col gap-1" data-testid="pending-candidate-column">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>候选父母</span>
            <span data-testid="pending-pair-count">{displayedPairs.length}</span>
          </div>
          <button
            type="button"
            data-testid="pending-manual-pair"
            onClick={() => setPickerOpen(true)}
            className="w-full rounded-xl border border-dashed border-rose-200 bg-rose-50 py-2 text-xs font-semibold text-rose-600"
          >
            ＋ 手动指定父母
          </button>
          <div className="text-[10px] leading-4 text-slate-500" data-testid="pending-manual-sync-note">
            手动配对保存到账号，换设备登录后仍在
          </div>
          <div className="mt-1 flex flex-col gap-2" data-testid="pending-pair-list">
            {displayedPairs.map((pair) => {
              const mother = pairMother(pair);
              const father = pairFather(pair);
              const isManual = pair.source === 'manual';
              const greenNest = pairIsGreenNest(pair);
              return (
                <div
                  key={pair.key}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selectedPairKey === pair.key}
                  data-testid="pending-pair"
                  data-pair-key={pair.key}
                  data-pair-source={isManual ? 'manual' : 'home'}
                  onClick={() => togglePair(pair.key)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    togglePair(pair.key);
                  }}
                  className={`min-w-0 rounded-xl border bg-white p-1 ${
                    selectedPairKey === pair.key ? 'border-rose-400 ring-2 ring-rose-200' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 px-1 pb-1">
                    <span className="text-[10px] font-semibold text-slate-800">
                      配对 {pairLabelByKey.get(pair.key) ?? 'A'}
                    </span>
                    <span className="flex items-center gap-1">
                      {greenNest ? (
                        <span
                          data-testid="pending-pair-green-nest"
                          className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-px text-[9px] text-emerald-700"
                        >
                          绿窝
                        </span>
                      ) : null}
                      <span className={`rounded border px-1.5 py-px text-[9px] ${
                        isManual ? 'border-blue-200 bg-blue-50 text-blue-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      }`}>
                        {isManual ? '〔手动〕' : '家园记录'}
                      </span>
                    </span>
                  </div>
                  {isManual ? <div className="px-1 pb-1 text-[9px] leading-3 text-sky-600">随账号同步 · 换设备也在</div> : null}
                  <PendingParentCard pet={mother} role="母本" species={species} />
                  {father ? <PendingParentCard pet={father} role="种公" species={species} /> : null}
                </div>
              );
            })}
            {!homePairs.length ? (
              <div
                data-testid="pending-pair-empty-home"
                className="rounded-xl border border-dashed border-slate-200 p-3 text-center text-[11px] leading-relaxed text-slate-500"
              >
                家园记录里没有能生出右侧这些蛋的配对
                <br />
                可用「＋ 手动指定父母」
              </div>
            ) : null}
          </div>
        </section>
        <section className="flex min-w-0 flex-col gap-1" data-testid="pending-egg-column">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>待标注蛋</span>
            <span data-testid="pending-egg-count">{eggs.length}</span>
          </div>
          {eggs.length ? (
            <div className="grid grid-cols-2 gap-1.5 pb-16" data-testid="pending-egg-grid">
              {eggs.map((egg) => {
                const checked = selectedEggIds.has(egg.id);
                return (
                  <div
                    key={egg.id}
                    data-testid="pending-egg"
                    data-egg-id={egg.id}
                    data-selected={checked ? 'true' : 'false'}
                    className="flex min-w-0 flex-col gap-1"
                  >
                    <StockCard
                      egg={egg}
                      species={species}
                      onOpen={onOpenEgg}
                      onActivate={() => toggleEgg(egg.id)}
                      selected={checked}
                    />
                    <div className="flex min-w-0 items-center justify-end px-0.5">
                      <button
                        type="button"
                        data-testid="pending-egg-detail"
                        onClick={(event) => {
                          event.stopPropagation();
                          onOpenEgg(egg.id);
                        }}
                        className="min-h-5 px-1 text-[9px] leading-none text-slate-500 underline underline-offset-2"
                      >
                        详情
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="rounded-lg border border-dashed border-slate-200 p-2 text-[10px] text-slate-400">没有待标注的蛋</p>
          )}
        </section>
      </div>
      <div
        className="sticky bottom-0 z-30 flex items-center gap-2 rounded-t-lg border-t border-slate-200 bg-white/95 px-2 py-2 text-xs text-slate-500 shadow-[0_-2px_8px_rgba(15,23,42,0.08)] backdrop-blur-sm"
        data-testid="pending-footer"
        style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
      >
        <div className="min-w-0 flex-1 truncate">
          已选 <b className="text-slate-800">{selectedEggIds.size}</b> 颗 ·{' '}
          <span data-testid="pending-selected-pair">
            {selectedPair
              ? `配对 ${pairLabelByKey.get(selectedPair.key) ?? 'A'}（${selectedPair.source === 'manual' ? '手动' : '家园记录'}）`
              : '未选父母'}
          </span>
        </div>
        <Button
          size="sm"
          variant="secondary"
          data-testid="pending-clear-selection"
          onClick={() => { setSelectedEggIds(new Set()); setMismatch(null); }}
        >
          取消选择
        </Button>
        <Button
          size="sm"
          variant="danger"
          data-testid="pending-finish"
          style={{ backgroundColor: '#e11d48', borderColor: '#e11d48', color: '#fff' }}
          disabled={saving}
          onClick={finishLabel}
        >
          完成标注
        </Button>
      </div>
      {message ? (
        <p role="status" data-testid="pending-notice" className="rounded-lg bg-emerald-50 px-2 py-1 text-[11px] text-emerald-700">
          {message}
        </p>
      ) : null}
      {chuanwo.length ? (
        <section className="flex min-w-0 flex-col gap-1.5" data-testid="pending-chuanwo">
          <h3 className="text-[10px] font-semibold text-slate-600">串窝蛋 · 不可勾选</h3>
          <div className="grid grid-cols-4 gap-1">
            {chuanwo.map((egg) => (
              <div key={egg.id} data-testid="pending-chuanwo-egg" data-egg-id={egg.id} className="flex min-w-0 [&>button]:w-full">
                <StockCard egg={egg} species={species} onOpen={onOpenEgg} />
              </div>
            ))}
          </div>
        </section>
      ) : null}
      <EggParentPicker
        open={pickerOpen}
        eggGameId={0}
        species={species}
        pool={parentPool}
        targetEggs={eggs}
        onCancel={() => setPickerOpen(false)}
        onConfirm={(parents) => { void saveManualPair(parents); }}
      />
      <ModalSurface
        open={mismatch !== null}
        title={`其中 ${mismatch?.badIds.length ?? 0} 颗与这对父母推算不符`}
        onClose={() => setMismatch(null)}
        testId="pending-mismatch-confirm"
        footer={(
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" data-testid="pending-mismatch-back" onClick={() => setMismatch(null)}>返回修改</Button>
            <Button
              size="sm"
              variant="danger"
              data-testid="pending-mismatch-submit"
              style={{ backgroundColor: '#e11d48', borderColor: '#e11d48', color: '#fff' }}
              onClick={confirmMismatch}
            >
              仍然提交 {mismatch?.eggIds.length ?? 0} 颗
            </Button>
          </div>
        )}
      >
        <div className="flex flex-col gap-2 p-3 text-xs text-slate-600">
          <p>
            选中的蛋里，有 {mismatch?.badIds.length ?? 0} 颗和
            「{(mismatchPair ? pairMother(mismatchPair).name : '母本')} ♀ × {(mismatchPair ? pairFather(mismatchPair)?.name ?? '种公' : '种公')} ♂」
            的推算法不一致。仍然可以标注，提交后会写入这对父母与推算结果。
          </p>
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] leading-5 text-amber-800" data-testid="pending-mismatch-list">
            {(mismatch?.badIds ?? []).map((id) => {
              const egg = eggs.find((item) => item.id === id);
              if (!egg) return null;
              const mother = mismatchPair ? pairMother(mismatchPair) : null;
              const reason = mother && mother.gameId !== egg.eggGameId
                ? '蛋名与母本物种不一致'
                : '体型与父母推算不符';
              return <div key={id}>· {nameOf(species, egg.eggGameId)}（{reason}）</div>;
            })}
          </div>
        </div>
      </ModalSurface>
    </div>
  );
}

/* ───────────────────────── 蛋详情 / 标注 ───────────────────────── */

function EggDetail({
  state,
  egg,
  species,
  busy,
  parentPool,
  onChange,
  onBatchLabel,
  onConfirmParents,
  onClose,
}: {
  state: EggWorkflowState;
  egg: WorkflowEgg;
  species: readonly SpeciesEntry[];
  busy: boolean;
  /** 选择亲本弹窗的候选池；空 = 没有采集到的精灵，「选择亲本」禁用。 */
  parentPool: readonly ParentPoolPet[];
  onChange: (next: EggWorkflowState) => void;
  onBatchLabel: (input: BatchLabelInput) => void;
  /** 确认这对父母：调用方直接落库并关弹窗；失败会 throw，由本组件显示错误。 */
  onConfirmParents: (parents: EggParentsInfo) => void;
  onClose: () => void;
}) {
  const [labeling, setLabeling] = useState(false);
  const [picking, setPicking] = useState(false);
  const [natures, setNatures] = useState<string[]>([]);
  const [moreNatures, setMoreNatures] = useState(false);
  const [body, setBody] = useState<DemandBody>('大块头');
  const [voice, setVoice] = useState<DemandVoice>('婉转声');
  const [greenNest, setGreenNest] = useState(false);
  const [error, setError] = useState('');
  /** 实际父母以蛋自己记录的为准；显示/保存时按 id 用 parentPool 补个体值与缺项（不写回未保存数据）。 */
  const parents = egg.parents;
  const displayParents = resolveEggParents(parents, parentPool);
  const allParents = [displayParents?.mother, ...(displayParents?.fathers ?? [])]
    .filter((parent): parent is EggParentInfo => !!parent);
  /**
   * 蛋重百分比（2026-12-10 修正）：按蛋对应物种的 `eggSize`（蛋重区间，**克**）线性换算到 0~100。
   * 物种查不到 / 没有 `eggSize` 时给 null，EggFacts 就不显示那一行（不编造假百分比）。
   * 不再拿去比成体体重 `bodySize`（kg），也不先 `/ 1000`；「尺寸」格没有区间，不显示百分比。
   */
  const speciesEntry = species.find((entry) => entry.gameId === egg.eggGameId);
  const weightPercent = eggWeightPercentOf(speciesEntry?.eggSize, egg.weightGrams);
  /** 父母推算结论里可选带上「为什么没声音」；老的 shared 实现没有这个字段时按没有处理。 */
  const voiceReason = egg.voice === 'unknown'
    ? (inferLabelsFromParents(parents) as ReturnType<typeof inferLabelsFromParents> & { voiceReason?: string }).voiceReason
    : undefined;
  const voiceReasonText = voiceReason === 'no-voice-data'
    ? '父母无声音数据'
    : voiceReason === 'voice-mismatch'
      ? '父母声音档位不一致'
      : voiceReason === 'no-parents'
        ? '缺少父母信息'
        : '';
  const untradable = egg.kind === 'special' || egg.kind === 'shiny';
  const visibleNatures = moreNatures ? allNatureNames : targetNatureNames;
  const moreCount = allNatureNames.length - targetNatureNames.length;
  const extraNatures = natures.filter((value) => !targetNatureNames.includes(value));

  const begin = () => {
    setNatures(egg.nature.split(/[·/、,，]+/).map((part) => part.trim()).filter(Boolean));
    setBody(egg.body !== 'unknown' && egg.body !== '' ? egg.body : '大块头');
    setVoice(egg.voice !== 'unknown' && egg.voice !== '' ? egg.voice : '婉转声');
    setGreenNest(egg.greenNest === true);
    setError('');
    setLabeling(true);
  };
  const toggleNature = (value: string) => setNatures((current) =>
    current.includes(value) ? current.filter((item) => item !== value)
      : current.length >= DEMAND_NATURE_MAX ? current : [...current, value]);
  const save = () => {
    try {
      // 旧标注蛋重新保存时把兜底补全的父母（含 individualBonuses）一并写回；无父母保持原逻辑。
      let next = labelEggManually(state, egg.accountId, egg.id, {
        nature: natures.join(' / '), body, voice, greenNest,
        ...(displayParents ? { parents: displayParents } : {}),
      });
      // labelEggManually 带 parents 时会按父母重算绿窝；「标注此蛋」以编辑器的绿窝勾选为准。
      next = {
        ...next,
        eggs: next.eggs.map((item) => (
          item.id === egg.id && item.accountId === egg.accountId ? { ...item, greenNest } : item
        )),
      };
      onChange(next);
      setLabeling(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '标注失败');
    }
  };
  /** 批量标注用「当前编辑器里的值」；没打开编辑器就用这颗蛋已有的值。 */
  const batchValues = (): BatchLabelInput => ({
    eggGameId: egg.eggGameId,
    nature: labeling ? natures.join(' / ') : egg.nature,
    body: labeling ? body : (egg.body !== 'unknown' && egg.body !== '' ? egg.body : '大块头'),
    voice: labeling ? voice : (egg.voice !== 'unknown' && egg.voice !== '' ? egg.voice : '婉转声'),
  });

  return (
    <ModalSurface
      open
      title="蛋详情"
      size="xl"
      onClose={onClose}
      footer={untradable && !egg.listed ? undefined : (
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          {egg.listed ? (
            <span className="text-[11px] leading-5 text-slate-500">已上架，标注只读</span>
          ) : (
            <>
              <Button
                size="sm"
                variant="secondary"
                busy={busy}
                disabled={!parentPool.length}
                data-testid="egg-detail-pick-parents"
                onClick={() => setPicking(true)}
              >
                {/* 2026-12-12 用户标注：已有亲本时改为「更换亲本」 */}
                {egg.parents?.mother ? '更换亲本' : '选择亲本'}
              </Button>
              <Button size="sm" variant="secondary" busy={busy} data-testid="egg-detail-label" onClick={() => (labeling ? save() : begin())}>
                {labeling ? '保存标注' : '标注此蛋'}
              </Button>
              <Button size="sm" variant="secondary" busy={busy} data-testid="egg-detail-batch-label" onClick={() => onBatchLabel(batchValues())}>
                批量标注同类蛋
              </Button>
            </>
          )}
          {!egg.listed && !parentPool.length ? (
            <p data-testid="egg-detail-no-parents-pool" className="w-full text-center text-[10px] leading-4 text-slate-400">
              还没有采集到的精灵
            </p>
          ) : null}
        </div>
      )}
    >
      <div className="flex flex-col gap-2 p-3 text-sm" data-testid="egg-detail">
        {/* 2026-12-09 标注：与货架蛋详情同构——左小卡 + 三格（尺寸/重量/声音）+ 获取时间 */}
        {/* 2026-12-12 用户标注：蛋卡外侧的「自产」来源标签移除，只留串窝标记 */}
        {egg.chuanwo ? (
          <span className="flex flex-wrap items-center gap-1 text-[10px] leading-4">
            <span data-testid="egg-detail-chuanwo" className="rounded bg-amber-50 px-1 text-amber-700">串窝</span>
          </span>
        ) : null}
        <div className="flex items-start gap-2">
          {/* 2026-12-10：左侧小卡直接复用列表里的 StockCard（只读、宽度 95px），两处长得一致；
              状态 / 性格 / 体型奖牌 / 尺寸重量都由 StockCard 渲染。体型奖牌传 deriveBody：
              蛋没标体型时按蛋重推算（用户 2026-12-10 口径），列表卡不传、行为不变 */}
          <div className="w-[95px] shrink-0">
            <StockCard egg={egg} species={species} interactive={false} deriveBody testId="egg-detail-mini-card" onOpen={() => {}} />
          </div>
          <div className="min-w-0 flex-1">
            <EggFacts
              heightCm={egg.heightCm}
              weightGrams={egg.weightGrams}
              weightPercent={weightPercent}
              voice={egg.voice}
              obtainedAt={egg.obtainedAt}
              blockTestId="egg-detail-facts"
              obtainedTestId="egg-detail-obtained"
            />
            <p data-testid="egg-detail-label-source" className="mt-1 text-[10px] leading-4 text-slate-500">
              标注来源：{labelSourceText(egg)}
            </p>
          </div>
        </div>
        {voiceReasonText && !untradable ? (
          <p data-testid="egg-detail-voice-reason" className="rounded-lg bg-amber-50 px-2 py-1 text-[10px] leading-4 text-amber-800">
            声音未标注：{voiceReasonText}
          </p>
        ) : null}
        {allParents.length ? (
          <div data-testid="egg-detail-parents" className="flex flex-col gap-1">
            {/* 2026-12-12 用户标注：标题改「亲本信息」，父母改用家园页同款精灵卡（底部带个体值） */}
            <h4 className="text-[11px] font-semibold text-slate-700">亲本信息</h4>
            <div className="grid grid-cols-2 gap-1.5">
              {allParents.map((parent, index) => {
                const gender = index === 0 ? '母' : '公';
                const displayName = parent.name || nameOf(species, parent.gameId);
                const groups = (species.find((entry) => entry.gameId === parent.gameId)?.eggGroups ?? [])
                  .filter((id) => id >= 2 && id <= 15);
                const extra = parent as EggParentInfo & Partial<Pick<ParentPoolPet, 'heightPercent' | 'weightPercent' | 'medalBody'>>;
                return (
                  <div key={`${parent.id}-${index}`} data-testid="egg-detail-parent" title={`编号 ${parent.id}`}>
                    <PairingPetCard
                      pet={{
                        key: parent.id,
                        gameId: parent.gameId,
                        name: displayName,
                        gender,
                        nature: parent.nature || '未知',
                        voiceDb: parent.voiceDb ?? null,
                        medalBody: (extra.medalBody ?? parent.body) || null,
                        heightPercent: extra.heightPercent ?? null,
                        weightPercent: extra.weightPercent ?? null,
                        ...(parent.individualBonuses?.length ? { individualBonuses: parent.individualBonuses } : {}),
                      }}
                      collectedGroupIds={new Set(groups)}
                      academy={parent.academy === true}
                      home
                      size="lg"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
        {labeling ? (
          <div className="flex flex-col gap-1 rounded-lg bg-slate-50 p-2" data-testid="egg-label-editor">
            <div className="flex items-center justify-between text-[10px] text-slate-500">
              <span>性格</span><span>最多选 {DEMAND_NATURE_MAX} 个</span>
            </div>
            <div className="grid grid-cols-4 gap-0.5">
              {visibleNatures.map((value) => (
                <button key={value} type="button" aria-pressed={natures.includes(value)} onClick={() => toggleNature(value)}
                  className={`min-h-[26px] rounded border px-0.5 text-[10px] leading-tight ${natures.includes(value) ? 'border-emerald-500 bg-emerald-50 font-medium text-emerald-700' : 'border-slate-200 bg-white text-slate-500'}`}>
                  {value}
                </button>
              ))}
              {moreCount > 0 ? (
                <button type="button" aria-expanded={moreNatures} onClick={() => setMoreNatures((value) => !value)}
                  className={`min-h-[26px] rounded border border-dashed px-0.5 text-[10px] ${extraNatures.length || moreNatures ? 'border-emerald-500 bg-emerald-50 text-emerald-700' : 'border-slate-300 bg-white text-slate-500'}`}>
                  {moreNatures ? `收起 +${moreCount}` : `更多 +${moreCount}`}
                </button>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-0.5">
              <span className="w-7 shrink-0 text-[9px] text-slate-400">体型</span>
              {PICKABLE_BODIES.map((value) => (
                <button key={value} type="button" aria-pressed={body === value} onClick={() => setBody(value)}
                  className={`min-h-[26px] rounded border px-1 text-[10px] ${body === value ? 'border-emerald-500 bg-emerald-50 font-medium text-emerald-700' : 'border-slate-200 bg-white text-slate-500'}`}>
                  {BODY_LABELS[value]}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-0.5">
              <span className="w-7 shrink-0 text-[9px] text-slate-400">声音</span>
              {PICKABLE_VOICES.map((value) => (
                <button key={value} type="button" aria-pressed={voice === value} onClick={() => setVoice(value)}
                  className={`min-h-[26px] rounded border px-1 text-[10px] ${voice === value ? 'border-emerald-500 bg-emerald-50 font-medium text-emerald-700' : 'border-slate-200 bg-white text-slate-500'}`}>
                  {VOICE_LABELS[value]}
                </button>
              ))}
            </div>
            <label className="flex min-h-[24px] items-center gap-1.5 text-[11px] text-slate-500">
              <input type="checkbox" checked={greenNest} onChange={(event) => setGreenNest(event.target.checked)} className="size-3.5 accent-emerald-600" />
              <img src={GREEN_NEST_ICON} alt="" aria-hidden data-testid="egg-label-green-nest-icon" className="size-3.5 shrink-0 object-contain" />
              绿窝蛋
            </label>
          </div>
        ) : null}
        {error ? <p role="alert" className="text-xs text-rose-600">{error}</p> : null}
        <EggParentPicker
          open={picking}
          eggGameId={egg.eggGameId}
          species={species}
          pool={parentPool}
          onCancel={() => setPicking(false)}
          onConfirm={(chosen) => {
            try {
              onConfirmParents(chosen);
              setPicking(false);
            } catch (failure) {
              setError(failure instanceof Error ? failure.message : '标注失败');
            }
          }}
        />
      </div>
    </ModalSurface>
  );
}

/* ───────────────────────── 批量标注确认 ───────────────────────── */

function BatchLabelConfirm({
  open,
  state,
  accountId,
  gameAccountKey,
  input,
  busy,
  onClose,
  onNotice,
  onChange,
}: {
  open: boolean;
  state: EggWorkflowState;
  accountId: string;
  gameAccountKey: string;
  input: BatchLabelInput | null;
  busy: boolean;
  onClose: () => void;
  onNotice: (notice: string) => void;
  onChange: (next: EggWorkflowState) => void;
}) {
  const confirm = batchLabelConfirmOf(state, accountId, gameAccountKey, input?.eggGameId ?? 0);
  return (
    <ModalSurface
      open={open}
      title="批量标注"
      onClose={onClose}
      footer={(
        <div className="flex justify-center gap-1.5">
          <Button
            size="sm"
            busy={busy}
            data-testid="egg-batch-label-confirm"
            disabled={!input || confirm.editable === 0}
            onClick={() => {
              if (!input) return;
              const result = batchLabelEggs(state, accountId, gameAccountKey, input);
              onChange(result.state);
              const skipped = result.skipped.labeled + result.skipped.pending;
              onNotice(`已更新 ${result.changed} 颗，跳过 ${skipped} 颗（已标注 ${result.skipped.labeled} / 待标注 ${result.skipped.pending}）`);
            }}
          >
            确认修改 {confirm.editable} 颗
          </Button>
          <Button size="sm" variant="secondary" onClick={onClose}>取消</Button>
        </div>
      )}
    >
      <div className="flex flex-col gap-2 p-3 text-sm" data-testid="egg-batch-label-sheet">
        <p data-testid="egg-batch-label-text">
          {`将改 ${confirm.editable} 颗，跳过 ${confirm.skipped} 颗（已标注 ${confirm.annotated} / 待标注 ${confirm.pending}）`}
        </p>
        <p className="text-[11px] leading-4 text-slate-500">只改未标注 / 系统标注；手动标注与待标注清单里的蛋不动。</p>
      </div>
    </ModalSurface>
  );
}
