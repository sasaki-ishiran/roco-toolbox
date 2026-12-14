import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { SpeciesEntry } from '../../domain/types';
import { GREEN_NEST_ICON, bodyMedalIconByLabel, voiceMedalIconByLabel } from '../../domain/petIcons';
import { allNatureNames, targetNatureNames } from '../../data/catalog';
import { deleteBirthRecord, type BirthRecord } from '../../shared/birthLog';
import { DEMAND_NATURE_MAX, isDemandBody, isDemandVoice, type DemandBody, type DemandVoice } from '../../shared/collectionGroups';
import { batchLabelEggs, inferLabelsFromParents, labelEggManually, type BatchLabelInput } from '../../shared/eggLabeling';
import type { EggParentInfo, EggParentsInfo } from '../../shared/eggMatching';
import { batchListEggs } from '../../shared/eggStore';
import type { EggWorkflowState, WorkflowEgg } from '../../shared/eggWorkflow';
import { BODY_LABELS, PICKABLE_BODIES, PICKABLE_VOICES, VOICE_LABELS } from '../DemandPublishSheet';
import { EggFacts, eggBodyMedalOf, eggWeightPercentOf } from '../EggFacts';
import { PairingPetCard } from '../NestPlanCard';
import { TRADABLE_BLOCKED_TEXT, eggTradability, tradableBlockedReason } from '../market/tradable';
import { Button } from '../primitives/Button';
import { ModalSurface } from '../primitives/ModalSurface';
import { useLandscape } from '../useWideLandscape';
import { EggArt } from './EggStockPanel';
import { EggParentPicker, type ParentPoolPet } from './EggParentPicker';
import { formatEggObtainedAtFull } from './eggTime';
import {
  batchLabelConfirmOf,
  batchListConfirmOf,
  chuanwoEggsOf,
  formatHeight,
  formatWeight,
  pendingEggsOf,
  stockEggsOf,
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
    body: inferred.body !== 'unknown' ? inferred.body : (isDemandBody(egg.body) ? egg.body : ''),
    voice: inferred.voice !== 'unknown' ? inferred.voice : (isDemandVoice(egg.voice) ? egg.voice : ''),
    parents,
    ...(inferred.greenNest === undefined ? {} : { greenNest: inferred.greenNest }),
  };
};

export function EggStorePage({
  state,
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
}: EggStorePageProps) {
  const [tab, setTab] = useState<EggStoreTab>(initialTab);
  /** 2026-12-12：蛋仓 tab 内部的筛选（全部 / 自产 / 特殊）。 */
  const [eggStockFilter, setEggStockFilter] = useState<'all' | 'self-bred' | 'special'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId ?? null);
  useEffect(() => {
    if (initialSelectedId) setSelectedId(initialSelectedId);
  }, [initialSelectedId]);
  const [confirm, setConfirm] = useState<'list' | 'batch-label' | null>(null);
  const [batchInput, setBatchInput] = useState<BatchLabelInput | null>(null);
  const [notice, setNotice] = useState('');
  const parentPoolSafe = parentPool ?? [];
  const landscape = useLandscape();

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
    () => pendingEggsOf(state, accountId, gameAccountKey).map(withServerListed).filter(isHeldByUser),
    [state, accountId, gameAccountKey, listedEggIds, hiddenEggIds],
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
  const listConfirm = batchListConfirmOf(stock);

  const change = (next: EggWorkflowState) => {
    setNotice('');
    onChange(next);
  };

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
  const specialCount = stock.filter((egg) => egg.kind === 'special').length;
  const stockFilters = [
    { id: 'all', label: '全部', count: stockCount },
    { id: 'self-bred', label: '自产', count: selfBredCount },
    { id: 'special', label: '特殊', count: specialCount },
  ] as const;
  const tabs: readonly { id: EggStoreTab | `stock-${string}`; label: string; count: number }[] = [
    ...stockFilters.map((item) => ({ id: `stock-${item.id}` as const, label: item.label, count: item.count })),
    { id: 'birth', label: '生蛋记录', count: birth.length },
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
  }, [activeKey, stockCount, birth.length, pending.length]);

  const tabBar = (
    <div className="flex min-w-0 items-center gap-1">
      <div className="min-w-0 flex-1">
        <div
          role="tablist"
          aria-label="蛋仓分区"
          data-testid="egg-store-tabs"
          className="relative flex flex-wrap items-center gap-1 border-b border-slate-200 pb-1"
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
                className={`min-h-[30px] px-2 text-[11px] ${active ? 'font-semibold text-emerald-700' : 'text-slate-500'}`}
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
      {accountLabel ? (
        <span className="shrink-0" data-testid="egg-store-account">
          {accountLabel}
        </span>
      ) : null}
    </div>
  );

  const page = (
    <div className="flex min-w-0 flex-col gap-2" data-testid="egg-store-page" data-tab={tab}>
      {characterSelect ? <div className="flex min-w-0 items-center" data-testid="egg-store-character">{characterSelect}</div> : null}
      {tabBar}
      {stale ? (
        <p role="status" data-testid="egg-store-stale" className="rounded-lg bg-amber-50 px-2 py-1 text-[11px] leading-4 text-amber-800">
          数据可能过期，建议重新采集
        </p>
      ) : null}
      {notice ? <p role="status" data-testid="egg-store-notice" className="text-[11px] leading-4 text-emerald-700">{notice}</p> : null}
      {tab === 'stock' ? (
        <StockTab
          eggs={stock}
          filter={eggStockFilter}
          accountId={accountId}
          species={species}
          onOpen={(id) => setSelectedId(id)}
          onBatchList={() => setConfirm('list')}
          busy={busy}
        />
      ) : tab === 'birth' ? (
        <BirthTab
          records={birth}
          species={species}
          onDelete={(id) => change(deleteBirthRecord(state, accountId, id))}
        />
      ) : (
        <PendingTab
          eggs={pending}
          chuanwo={chuanwo}
          species={species}
          onOpenEgg={(id) => setSelectedId(id)}
        />
      )}
    </div>
  );

  const body = railBack && landscape ? (
    <div className="egg-stock-layout" data-collapsed="true">
      <div className="egg-stock-main flex min-w-0 flex-col gap-2">{page}</div>
      <aside className="egg-stock-rail" data-testid="egg-stock-rail" aria-label="蛋仓标题栏">
        <button type="button" onClick={railBack.onClick} title={railBack.label ?? '返回家园'} className="egg-stock-rail-back" data-testid="egg-stock-rail-back">
          {railBack.label ?? '返回家园'}
        </button>
        <h2 className="egg-stock-rail-title" data-testid="egg-stock-rail-title">我的蛋仓</h2>
      </aside>
    </div>
  ) : page;

  return (
    <>
      {body}
      {selected ? (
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
            {`跳过原因：串窝 ${listConfirm.chuanwo} · 未标注 ${listConfirm.unlabeled} · 奖牌不齐 ${listConfirm.medal} · 异色 ${listConfirm.shiny} · 特殊 ${listConfirm.special} · 已上架 ${listConfirm.alreadyListed} · 其它 ${listConfirm.unavailable}`}
          </p>
          <p className="text-[11px] leading-4 text-slate-500">条件：非串窝 + 双奖牌 + 已标注；异色 / 特殊蛋不可交易。</p>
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
  );
}

/* ───────────────────────── 蛋仓 tab ───────────────────────── */

function StockTab({
  eggs,
  filter,
  accountId,
  species,
  onOpen,
  onBatchList,
  busy,
}: {
  eggs: readonly WorkflowEgg[];
  filter: 'all' | 'self-bred' | 'special';
  accountId: string;
  species: readonly SpeciesEntry[];
  onOpen: (id: string) => void;
  onBatchList: () => void;
  busy: boolean;
}) {
  // 2026-12-08 标注：折叠同种蛋；展开的子卡按「右侧放得下就放右侧」的规则排
  const [tools, setTools] = useState<EggStockTools>(() => readTools(accountId));
  const collapsed = tools.collapsed;
  const onlyTradable = tools.onlyTradable;
  const setCollapsed = (update: (value: boolean) => boolean) => {
    setTools((current) => ({ ...current, collapsed: update(current.collapsed) }));
  };
  const [openGroups, setOpenGroups] = useState<ReadonlySet<number>>(new Set());
  /** 筛选条件上方的搜索词（2026-12-08） */
  const [stockQuery, setStockQuery] = useState('');
  useEffect(() => {
    writeTools(accountId, tools);
  }, [accountId, tools]);
  const keyword = stockQuery.trim();
  const visibleEggs = eggs
    .filter((egg) => filter === 'all'
      || (filter === 'self-bred' && egg.provenance === 'self-bred')
      || (filter === 'special' && egg.kind === 'special'))
    .filter((egg) => !onlyTradable || eggTradability(egg) === 'listable')
    .filter((egg) => !keyword || nameOf(species, egg.eggGameId).includes(keyword));

  const toggleGroup = (gameId: number) => {
    setOpenGroups((current) => {
      const next = new Set(current);
      if (next.has(gameId)) next.delete(gameId);
      else next.add(gameId);
      return next;
    });
  };

  const cardOf = (egg: WorkflowEgg) => (
    <StockCard key={egg.id} egg={egg} species={species} onOpen={onOpen} />
  );

  /** 一行最多 4 格；组卡展开时按「右侧空位」决定子卡放哪 */
  const rows: ReactNode[][] = [];
  let row: ReactNode[] = [];
  const flush = () => {
    if (row.length) {
      rows.push(row);
      row = [];
    }
  };

  if (!collapsed) {
    for (const egg of visibleEggs) {
      row.push(cardOf(egg));
      if (row.length === 4) flush();
    }
    flush();
  } else {
    for (const { egg, count, group } of groupSameEggs(visibleEggs)) {
      if (count === 1) {
        row.push(cardOf(egg));
        if (row.length === 4) flush();
        continue;
      }
      const open = openGroups.has(egg.eggGameId);
      const groupCard = (
        <GroupEggCard
          key={egg.id}
          egg={egg}
          name={nameOf(species, egg.eggGameId)}
          count={count}
          open={open}
          onToggle={() => toggleGroup(egg.eggGameId)}
        />
      );
      if (!open) {
        row.push(groupCard);
        if (row.length === 4) flush();
        continue;
      }
      // 点开组卡：组卡留在当前行，子卡紧接其后顺排，整页不留空位（2026-12-08）
      row.push(groupCard);
      for (const child of group) {
        row.push(cardOf(child));
        if (row.length === 4) flush();
      }
    }
    flush();
  }

  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="egg-stock-page">
      <div data-testid="egg-stock-search">
        <input
          type="search"
          value={stockQuery}
          onChange={(event) => setStockQuery(event.target.value)}
          placeholder="搜索蛋名"
          aria-label="搜索蛋名"
          className="min-h-[32px] w-full rounded-lg border border-slate-200 px-2 text-[12px] text-slate-700 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-100"
        />
      </div>
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="secondary" busy={busy} data-testid="egg-batch-list" onClick={onBatchList}>
            批量挂出
          </Button>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            role="switch"
            aria-checked={onlyTradable}
            data-testid="egg-stock-only-tradable"
            onClick={() => setTools((current) => ({ ...current, onlyTradable: !current.onlyTradable }))}
            className={`min-h-[24px] whitespace-nowrap rounded-[6px] border px-1.5 text-[9px] leading-none ${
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
            className="relative flex h-[24px] w-[64px] shrink-0 items-center overflow-hidden rounded-[6px] border border-slate-200 bg-slate-100 text-[9px] leading-none"
          >
            <span
              aria-hidden
              className={`absolute top-[1px] h-[20px] w-[30px] rounded-[4px] bg-emerald-500 shadow-sm transition-transform duration-200 ${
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
      {visibleEggs.length ? (
        <div
          className="egg-stock-grid flex flex-col gap-1"
          data-testid="egg-stock-grid"
          data-collapsed={collapsed ? 'true' : 'false'}
        >
          {rows.map((cells, index) => (
            <div key={index} className="grid grid-cols-4 gap-1" data-testid="egg-stock-row">
              {cells}
            </div>
          ))}
        </div>
      ) : (
        <p data-testid="egg-stock-empty" className="py-6 text-center text-xs text-slate-500">
          {eggs.length ? '没有可上架的蛋，关掉「只看可上架」看待标注' : '还没有采集到背包蛋'}
        </p>
      )}
    </div>
  );
}

/** 同种蛋折叠：每个精灵只留一张组卡，并带上全部子卡（2026-12-08 标注）。 */
function groupSameEggs(
  eggs: readonly WorkflowEgg[],
): readonly { egg: WorkflowEgg; count: number; group: readonly WorkflowEgg[] }[] {
  const map = new Map<number, { egg: WorkflowEgg; group: WorkflowEgg[] }>();
  for (const egg of eggs) {
    const hit = map.get(egg.eggGameId);
    if (hit) hit.group.push(egg);
    else map.set(egg.eggGameId, { egg, group: [egg] });
  }
  return [...map.values()].map((item) => ({ egg: item.egg, count: item.group.length, group: item.group }));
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
 * - `deriveBody` 只有蛋详情小卡传（2026-12-10 用户口径）：蛋没标体型时按物种蛋重区间推算奖牌；
 *   列表卡默认 false，行为完全不变。
 */
export function StockCard({
  egg,
  species,
  onOpen,
  count,
  interactive = true,
  deriveBody = false,
  testId = 'egg-stock-card',
}: {
  egg: WorkflowEgg;
  species: readonly SpeciesEntry[];
  onOpen: (id: string) => void;
  count?: number;
  interactive?: boolean;
  /** 蛋详情小卡用：蛋没标体型时用 `eggBodyMedalOf(物种蛋重区间, 蛋重)` 推算奖牌（默认 false）。 */
  deriveBody?: boolean;
  testId?: string;
}) {
  /**
   * 体型奖牌（2026-12-10）：蛋自己标了合法档位就用它；`deriveBody` 时没标注就按蛋重推算，
   * 推得出来才画（推不出来的名字是空串，仍走下面的「—」）。列表卡不传，保持只看 `egg.body`。
   */
  const bodyLabel = bodyMedalIconByLabel(egg.body)
    ? egg.body
    : deriveBody
      ? eggBodyMedalOf(species.find((entry) => entry.gameId === egg.eggGameId)?.eggSize, egg.weightGrams)
      : '';
  const bodyIcon = bodyMedalIconByLabel(bodyLabel);
  const voiceIcon = voiceMedalIconByLabel(egg.voice);
  const blocked = tradableBlockedReason(egg);
  const labelable = eggTradability(egg) === 'labelable';
  const cardClassName = 'relative flex h-[119px] min-w-0 flex-col items-center overflow-hidden rounded-lg border border-slate-200 bg-white text-left';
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
              {TRADABLE_BLOCKED_TEXT[blocked]}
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
    <button type="button" data-testid={testId} data-egg-id={egg.id} onClick={() => onOpen(egg.id)} className={cardClassName}>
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
  const [confirmId, setConfirmId] = useState<string | null>(null);
  if (!records.length) {
    return <p data-testid="birth-log-empty" className="py-6 text-center text-xs text-slate-500">还没有生蛋记录</p>;
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-testid="birth-log-page">
      {records.map((record) => {
        const mothers = record.parents.mother ? [record.parents.mother] : [];
        const fathers = record.parents.fathers ?? [];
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
                  {record.greenNest === true ? '绿窝' : record.greenNest === false ? '普窝' : '窝型未知'}
                </span>
              </div>
              <p className="truncate text-[9.5px] leading-3 text-slate-500" data-testid="birth-parents">
                父母：{[...mothers, ...fathers].map((parent) => `${parent.name || '未知名'}`).join(' × ') || '没有记录'}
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
  eggs,
  chuanwo,
  species,
  onOpenEgg,
}: {
  eggs: readonly WorkflowEgg[];
  chuanwo: readonly WorkflowEgg[];
  species: readonly SpeciesEntry[];
  onOpenEgg: (id: string) => void;
}) {
  if (!eggs.length && !chuanwo.length) {
    return <p data-testid="pending-empty" className="py-6 text-center text-xs text-slate-500">现在没有待标注的蛋</p>;
  }
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="pending-page">
      {/* 2026-12-10：去掉「待标注蛋」标题行与底部批量栏，选完亲本当即落库，网格直接顶上去 */}
      <section className="flex min-w-0 flex-col gap-1.5" data-testid="pending-egg-column">
        <div className="grid grid-cols-4 gap-1" data-testid="pending-egg-grid">
          {eggs.map((egg) => (
            <div key={egg.id} data-testid="pending-egg" data-egg-id={egg.id} className="flex min-w-0 rounded-lg [&>button]:w-full">
              <StockCard egg={egg} species={species} onOpen={onOpenEgg} />
            </div>
          ))}
        </div>
        {!eggs.length ? <p className="rounded-lg border border-dashed border-slate-200 p-2 text-[10px] text-slate-400">没有待标注的蛋</p> : null}
      </section>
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
  /** 实际父母只看蛋自己记录的（2026-12-10：选完亲本就落库，不再有内存里的临时父母）。 */
  const parents = egg.parents;
  const allParents = [parents?.mother, ...(parents?.fathers ?? [])].filter((parent): parent is EggParentInfo => !!parent);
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
      onChange(labelEggManually(state, egg.accountId, egg.id, {
        nature: natures.join(' / '), body, voice, greenNest,
      }));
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
