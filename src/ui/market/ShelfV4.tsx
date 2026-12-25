import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MarketListing, SellerStatusView } from '../../api/market';
import { PRICE_MAX, PRICE_MIN } from '../../domain/market';
import { bodyMedalIconByLabel, voiceMedalIconByLabel, GREEN_NEST_ICON } from '../../domain/petIcons';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { EggArt } from '../plan/EggStockPanel';
import { formatEggObtainedAtFull } from '../plan/eggTime';
import { formatHeight, formatWeight } from '../plan/eggStoreView';
import { clearPrice, setPrice } from './marketActions';
import {
  activeOrderForEgg,
  isSold,
  myListingRows,
  nameOf,
  priceOf,
  type MarketData,
  type MarketRow,
} from './marketModel';
import { eggTradability, isEggOnShelf } from './tradable';
import type { MarketActions } from './MarketPage';
import {
  activePriceRangeText,
  DELIVERY_LIMITS,
  listingKindOf,
  listingOf,
  priceReferenceText,
  type ListingKind,
} from './marketUpgradeModel';

export interface ShelfV4Props {
  data: MarketData;
  eggs: readonly WorkflowEgg[];
  me: string;
  now: number;
  busy: boolean;
  actions?: MarketActions;
  onChange: (next: MarketData) => void;
  onToggleListed: (eggId: string, listed: boolean) => Promise<void>;
  onGoOrders?: () => void;
  onGoStock?: () => void;
  serverBlocked?: 'unauthorized' | 'error' | null;
  onRefreshServer?: () => void;
}

type ShelfView = 'onsale' | 'warehouse';
type WarehouseFilter = 'all' | 'green' | 'self';
type SheetMode = 'edit' | 'list' | 'batch';
interface SheetState {
  mode: SheetMode;
  ids: string[];
  value: string;
  kind: ListingKind;
  note: string;
}

/** 逐颗上架结果四态（T-20261224-01，已确认 Q-A = A1）。 */
type ShelfListStatus = 'success' | 'failed' | 'unverified' | 'untried';

interface ShelfListResult {
  eggId: string;
  name: string;
  status: ShelfListStatus;
  message: string;
}

const LIST_STATUS_TEXT: Record<ShelfListStatus, string> = {
  success: '已成功',
  failed: '已失败',
  unverified: '待核对',
  untried: '未尝试',
};

const LIST_STATUS_STYLE: Record<ShelfListStatus, { background: string; color: string }> = {
  success: { background: '#ecfdf5', color: '#047857' },
  failed: { background: '#fff1f2', color: '#be123c' },
  unverified: { background: '#fffbeb', color: '#b45309' },
  untried: { background: '#f1f5f9', color: '#64748b' },
};

const TIMEOUT_TEXT = /超时|timeout|timed[\s-]?out/i;
const NETWORK_TEXT = /断网|断线|网络|network|offline|failed to fetch|fetch failed|connection|连接失败|连接中断/i;

interface ClassifiedListFailure {
  status: 'failed' | 'unverified';
  message: string;
}

/**
 * 把上架失败分成「已失败」（明确拒绝）与「待核对」（结果未知）：
 * - MarketApiError：status 401 = 登录失效；>=400 = 明确失败；0（NETWORK）= 待核对；
 * - 普通 Error：超时 / 断网 / 网络类 = 待核对；其余（第二颗拒绝、重复提交、蛋仓拒绝写入）= 已失败。
 */
function classifyListFailure(failure: unknown): ClassifiedListFailure {
  const raw = failure instanceof Error && failure.message ? failure.message : '';
  const text = raw || '操作失败，请稍后再试';
  let code: number | undefined;
  if (failure && typeof failure === 'object' && 'status' in failure) {
    const value = (failure as { status?: unknown }).status;
    if (typeof value === 'number' && Number.isFinite(value)) code = value;
  }
  if (code === 0) {
    return TIMEOUT_TEXT.test(text)
      ? { status: 'unverified', message: '请求超时，结果待核对，请刷新在售列表确认' }
      : { status: 'unverified', message: '网络中断，结果待核对，请刷新在售列表确认' };
  }
  if (code !== undefined && code >= 400) {
    if (code === 401) {
      return { status: 'failed', message: '登录状态已失效，本次未上架' };
    }
    return { status: 'failed', message: text };
  }
  if (TIMEOUT_TEXT.test(text)) {
    return { status: 'unverified', message: '请求超时，结果待核对，请刷新在售列表确认' };
  }
  if (NETWORK_TEXT.test(text)) {
    return { status: 'unverified', message: '网络中断，结果待核对，请刷新在售列表确认' };
  }
  return { status: 'failed', message: text };
}

/** 允许重试的项：仅「已失败 + 未尝试」；已成功、待核对绝不重发。 */
function retryTargetsOf(rows: readonly ShelfListResult[]): string[] {
  return rows
    .filter((row) => row.status === 'failed' || row.status === 'untried')
    .map((row) => row.eggId);
}

/** 汇总本批次所有结果，包括此前已成功或待核对的项。 */
function summarizeListResults(rows: readonly ShelfListResult[]): string {
  const count = (status: ShelfListStatus): number => rows.filter((row) => row.status === status).length;
  const success = count('success');
  const failed = count('failed');
  const unverified = count('unverified');
  const untried = count('untried');
  let summary = `本次上架：成功 ${success} 颗 · 失败 ${failed} 颗 · 未尝试 ${untried} 颗`;
  if (unverified > 0) summary += ` · 待核对 ${unverified} 颗`;
  const notes: string[] = [];
  if (unverified > 0) {
    const row = rows.find((item) => item.status === 'unverified');
    if (row) notes.push(row.message);
  }
  if (failed > 0) {
    const row = rows.find((item) => item.status === 'failed');
    if (row) notes.push(row.message);
  }
  if (notes.length > 0) summary += `。${notes.join('；')}`;
  return summary;
}

const LAST_PRICE_KEY = 'roco.shelfV4.lastPrice';
const SELLER_STATUS_TTL_MS = 2 * 60 * 60 * 1000;

function remainingDeliveryText(expiresAt: number | null, now: number): string {
  if (expiresAt == null) return '';
  const left = expiresAt - now;
  if (left <= 0) return '已到期';
  const minutes = Math.max(1, Math.ceil(left / 60_000));
  if (minutes >= 60) return `剩余约 ${Math.floor(minutes / 60)} 小时`;
  return `剩余约 ${minutes} 分钟`;
}

/** 本地演示（未登录）没有服务端挂单表：把 kind / note / price 写进 data.listings，卡片与弹层读同一份。 */
function withLocalListing(
  data: MarketData,
  egg: WorkflowEgg,
  patch: { price: number; kind: ListingKind; note: string; status: MarketListing['status'] },
  at: number,
): MarketData {
  const existing = listingOf(data, egg.id);
  const listing: MarketListing = {
    id: existing?.id ?? `local-${egg.id}`,
    accountId: egg.accountId,
    eggKey: egg.id,
    eggSnapshot: existing?.eggSnapshot ?? egg,
    price: patch.price,
    kind: patch.kind,
    note: patch.note,
    status: patch.status,
    createdAt: existing?.createdAt ?? at,
    updatedAt: at,
    sellerName: egg.accountName ?? existing?.sellerName ?? null,
    ...(existing?.sellerStats ? { sellerStats: existing.sellerStats } : {}),
    ...(existing?.sellerStatus !== undefined ? { sellerStatus: existing.sellerStatus } : {}),
    ...(existing?.priceStats ? { priceStats: existing.priceStats } : {}),
  };
  return {
    ...data,
    listings: [...(data.listings ?? []).filter((item) => item.eggKey !== egg.id), listing],
  };
}

function readLastPrices(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(LAST_PRICE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value)) out[id] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function writeLastPrices(next: Record<string, number>): void {
  try {
    window.localStorage.setItem(LAST_PRICE_KEY, JSON.stringify(next));
  } catch {
    // 存不下只影响下次打开能不能看到上次定价，不影响本次操作。
  }
}

const compactHeight = (egg: WorkflowEgg): string =>
  typeof egg.heightCm === 'number' && Number.isFinite(egg.heightCm) && egg.heightCm > 0
    ? `${(egg.heightCm / 100).toFixed(3)}m`
    : '—';
const compactWeight = (egg: WorkflowEgg): string =>
  typeof egg.weightGrams === 'number' && Number.isFinite(egg.weightGrams) && egg.weightGrams > 0
    ? `${(egg.weightGrams / 1000).toFixed(3)}kg`
    : '—';
const measureText = (egg: WorkflowEgg): string => `高 ${compactHeight(egg)} · 重 ${compactWeight(egg)}`;
const detailHeight = (egg: WorkflowEgg): string => {
  const text = formatHeight(egg.heightCm);
  return text === '未采集' ? '—' : text;
};
const detailWeight = (egg: WorkflowEgg): string => {
  const text = formatWeight(egg.weightGrams);
  return text === '未采集' ? '—' : text;
};
const obtainedText = (egg: WorkflowEgg): string => {
  const fromEgg = egg.obtainedAt ? formatEggObtainedAtFull(egg.obtainedAt) : '';
  if (fromEgg) return fromEgg;
  if (egg.lastConfirmedAt) {
    const fromConfirm = formatEggObtainedAtFull(new Date(egg.lastConfirmedAt).toISOString());
    if (fromConfirm) return fromConfirm;
  }
  return '—';
};
const isSelfBred = (egg: WorkflowEgg): boolean => egg.provenance === 'self-bred';
const isSystemLabel = (egg: WorkflowEgg): boolean => egg.labelSource === 'system';

function EggWrap({
  egg,
  variant = '',
  size = 36,
}: {
  egg: WorkflowEgg;
  variant?: '' | 'w' | 'dt';
  size?: number;
}) {
  return (
    <span className={`sv4-egg-wrap${variant ? ` ${variant}` : ''}`}>
      <EggArt
        eggGameId={egg.eggGameId}
        name={nameOf(egg.eggGameId)}
        size={size}
        kind={egg.kind}
        itemConfId={egg.itemConfId}
      />
      {egg.greenNest === true ? (
        <img className="sv4-nest-mark" src={GREEN_NEST_ICON} alt="" />
      ) : null}
    </span>
  );
}

function Medal({ icon, label }: { icon: string | null; label: string }) {
  return icon ? <img className="sv4-medal-ico" src={icon} alt="" title={label} /> : null;
}

function TrustTag({ egg, testId }: { egg: WorkflowEgg; testId: string }) {
  if (!isSystemLabel(egg)) return null;
  return (
    <span className="sv4-tag trust" data-testid={testId}>
      放心买
    </span>
  );
}

function Badges({ egg, ids }: { egg: WorkflowEgg; ids: { badges: string; trust: string } }) {
  const topTags = egg.greenNest === true || isSelfBred(egg);
  return (
    <>
      {egg.greenNest === true ? <span className="sv4-tag green">绿窝</span> : null}
      {isSelfBred(egg) ? <span className="sv4-tag self">自产</span> : null}
      {!topTags ? <TrustTag egg={egg} testId={ids.trust} /> : null}
    </>
  );
}

function ParentCard({
  role,
  parent,
}: {
  role: '母' | '公';
  parent: { id?: string; name: string; nature?: string; body?: string; voice?: string; heightPercent?: number | null; weightPercent?: number | null };
}) {
  const body = parent.body ?? 'unknown';
  const voice = parent.voice ?? 'unknown';
  return (
    <div className="sv4-dt-parent">
      <div className="sv4-dt-parent-head">
        <span className={`sv4-dt-role ${role === '母' ? 'mu' : 'gong'}`}>{role}</span>
        <strong>{parent.name || '—'}</strong>
        <span className="sv4-dt-nature">{parent.nature || '—'}</span>
      </div>
      <div className="sv4-dt-parent-traits">
        <span>
          <Medal icon={bodyMedalIconByLabel(body)} label={body} />
          {body}
        </span>
        <span>
          <Medal icon={voiceMedalIconByLabel(voice)} label={voice} />
          {voice}
        </span>
      </div>
      <div className="sv4-dt-parent-measure">
        高 {parent.heightPercent != null ? `${parent.heightPercent}%` : '—'} · 重{' '}
        {parent.weightPercent != null ? `${parent.weightPercent}%` : '—'}
      </div>
    </div>
  );
}

/**
 * 换蛋 → 货架 v4（2026-12-20）。
 *
 * 在售货架 / 备货仓库两个子页签 + 高密度卖家卡 / 单列行 + 全选上架（按当前搜索/筛选结果）
 * + 居中蛋详情弹窗（只读，仅改价/下架）。数据来自真实蛋仓与集市既有 actions；本组件不新增后端字段。
 */
export function ShelfV4({
  data,
  eggs,
  me,
  now,
  busy,
  actions,
  onChange,
  onToggleListed,
  onGoOrders,
  onGoStock,
  serverBlocked,
  onRefreshServer,
}: ShelfV4Props) {
  const [view, setView] = useState<ShelfView>('onsale');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<WarehouseFilter>('all');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [detailId, setDetailId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [results, setResults] = useState<ShelfListResult[]>([]);
  const resultRef = useRef<HTMLDivElement | null>(null);
  const [sheetError, setSheetError] = useState('');
  const [sheetNoteError, setSheetNoteError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const [lastPrices, setLastPrices] = useState<Record<string, number>>(() => readLastPrices());
  const [noteMemory, setNoteMemory] = useState<Record<string, string>>({});
  const [localSellerStatus, setLocalSellerStatus] = useState<SellerStatusView | null | undefined>(undefined);
  const [scheduleDraft, setScheduleDraft] = useState('');
  const [deliveryError, setDeliveryError] = useState('');
  const [deliveryNotice, setDeliveryNotice] = useState('');
  const [deliveryPending, setDeliveryPending] = useState(false);
  const detailRef = useRef<HTMLElement | null>(null);
  const actionBusy = busy || pending;

  const rememberPrices = useCallback((updates: Array<{ id: string; price: number }>) => {
    if (!updates.length) return;
    setLastPrices((prev) => {
      const next = { ...prev };
      for (const item of updates) next[item.id] = item.price;
      writeLastPrices(next);
      return next;
    });
  }, []);

  const rememberNotes = useCallback((updates: Array<{ id: string; note: string }>) => {
    if (!updates.length) return;
    setNoteMemory((prev) => {
      const next = { ...prev };
      for (const item of updates) {
        const note = item.note.trim();
        if (note) next[item.id] = note;
        else delete next[item.id];
      }
      return next;
    });
  }, []);

  const isOnShelf = useCallback(
    (egg: WorkflowEgg, price: number | undefined): boolean => {
      if (price == null) return false;
      if (isEggOnShelf(egg, price)) return true;
      // 免费赠送：服务端挂单 kind='free' 且 price=0；价格 0 本身不算免费（必须显式 kind）。
      if (price !== 0 || egg.listed !== true) return false;
      return listingKindOf(listingOf(data, egg.id)) === 'free';
    },
    [data],
  );

  const noteOf = (eggId: string): string => {
    const fromListing = listingOf(data, eggId)?.note?.trim();
    return fromListing || (noteMemory[eggId] ?? '').trim();
  };

  const serverSellerStatus = useMemo<SellerStatusView | null | undefined>(() => {
    for (const listing of data.listings ?? []) {
      if (listing.accountId === me && listing.sellerStatus !== undefined) return listing.sellerStatus;
    }
    return undefined;
  }, [data.listings, me]);

  // 服务端快照带回自己的可交付状态后，以快照为准；本地乐观值只用于动作返回前的即时反馈。
  useEffect(() => {
    if (serverSellerStatus !== undefined) setLocalSellerStatus(undefined);
  }, [serverSellerStatus]);

  const sellerStatus = localSellerStatus !== undefined ? localSellerStatus : serverSellerStatus;
  const deliverableNow = Boolean(
    sellerStatus?.available === true &&
      (sellerStatus.expiresAt == null || sellerStatus.expiresAt > now),
  );
  const savedScheduleText = sellerStatus?.scheduleText ?? '';
  const canSetDeliverable = Boolean(actions?.setDeliverable);

  useEffect(() => {
    setScheduleDraft(savedScheduleText);
  }, [savedScheduleText]);

  const activeRows = useMemo<MarketRow[]>(() => {
    const orderOfEgg = new Map(eggs.map((egg, index) => [egg.id, index] as const));
    return myListingRows(data, eggs, me)
      .filter((row) => !row.ordered && isOnShelf(row.egg, row.price))
      .sort((a, b) => (orderOfEgg.get(a.egg.id) ?? 0) - (orderOfEgg.get(b.egg.id) ?? 0));
  }, [data, eggs, me, isOnShelf]);
  const orderedCount = useMemo(
    () => myListingRows(data, eggs, me).filter((row) => row.ordered).length,
    [data, eggs, me],
  );
  const warehouseList = useMemo<WorkflowEgg[]>(
    () =>
      eggs.filter(
        (egg) =>
          egg.accountId === me &&
          !activeOrderForEgg(data, egg.id) &&
          !isSold(data, egg.id) &&
          !isOnShelf(egg, priceOf(data, egg.id)?.price) &&
          eggTradability(egg) === 'listable',
      ),
    [data, eggs, me, isOnShelf],
  );
  const activeById = useMemo(
    () => new Map(activeRows.map((row) => [row.egg.id, row] as const)),
    [activeRows],
  );
  const eggById = useMemo(() => new Map(eggs.map((egg) => [egg.id, egg] as const)), [eggs]);

  const keyword = query.trim().toLowerCase();
  const filteredWarehouse = useMemo(
    () =>
      warehouseList.filter((egg) => {
        if (filter === 'green' && egg.greenNest !== true) return false;
        if (filter === 'self' && !isSelfBred(egg)) return false;
        if (!keyword) return true;
        return [nameOf(egg.eggGameId), egg.nature, egg.body, egg.voice].some((text) =>
          String(text).toLowerCase().includes(keyword),
        );
      }),
    [warehouseList, filter, keyword],
  );
  const visibleSet = useMemo(() => new Set(filteredWarehouse.map((egg) => egg.id)), [filteredWarehouse]);

  // 搜索/筛选变化时清掉已被隐藏的选择：不跨筛选误带隐藏项。
  useEffect(() => {
    setSelected((prev) => {
      const next = new Set([...prev].filter((id) => visibleSet.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [visibleSet]);

  useEffect(() => {
    // 短屏下失败后露出逐颗结果，弹层自身可继续滚动查看操作。
    if (results.length) resultRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [results]);

  const lastPriceOf = (eggId: string): number | undefined => {
    const stored = data.prices[eggId]?.price;
    if (typeof stored === 'number') return stored;
    return lastPrices[eggId];
  };

  useEffect(() => {
    if (!detailId) return undefined;
    if (!activeById.has(detailId)) {
      setDetailId(null);
      return undefined;
    }
    const frame = requestAnimationFrame(() => detailRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [detailId, activeById]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      if (sheet) {
        event.preventDefault();
        setSheet(null);
        setResults([]);
        setSheetError('');
        setSheetNoteError('');
      } else if (detailId) {
        event.preventDefault();
        setDetailId(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [sheet, detailId]);

  const openSheet = (
    mode: SheetMode,
    ids: string[],
    value = '',
    options?: { kind?: ListingKind; note?: string },
  ): void => {
    const firstId = ids[0];
    const listing = firstId ? listingOf(data, firstId) : undefined;
    const kind = options?.kind ?? (mode === 'edit' ? listingKindOf(listing) : 'points');
    const note = options?.note ?? (mode === 'batch' || !firstId ? '' : noteOf(firstId));
    setResults([]);
    setSheet({ mode, ids, value, kind, note });
    setSheetError('');
    setSheetNoteError('');
    setError('');
    setNotice('');
  };
  const closeSheet = (): void => {
    setSheet(null);
    setResults([]);
    setSheetError('');
    setSheetNoteError('');
  };
  const openDetail = (id: string): void => {
    if (!activeById.has(id)) return;
    setDetailId(id);
    setSheet(null);
    setResults([]);
    setSheetError('');
    setSheetNoteError('');
    setError('');
    setNotice('');
  };
  const closeDetail = (): void => setDetailId(null);

  const repriceEgg = async (egg: WorkflowEgg, price: number, note: string): Promise<void> => {
    if (actions) {
      await actions.reprice(egg, price, note);
    } else {
      const priced = setPrice(data, egg.id, price, now);
      onChange(withLocalListing(priced, egg, { price, kind: 'points', note, status: 'active' }, now));
    }
    rememberPrices([{ id: egg.id, price }]);
    rememberNotes([{ id: egg.id, note }]);
  };
  /** 每轮只提交明确失败及未尝试的蛋。已成功、结果未知的项保留原记录。 */
  const listEggs = async (
    ids: string[],
    price: number,
    kind: ListingKind,
    note: string,
  ): Promise<ShelfListResult[]> => {
    const previous = new Map(results.map((row) => [row.eggId, row]));
    const rows: ShelfListResult[] = ids.map((eggId) => {
      const row = previous.get(eggId);
      if (row && (row.status === 'success' || row.status === 'unverified')) return row;
      const egg = eggById.get(eggId);
      return {
        eggId,
        name: egg ? nameOf(egg.eggGameId) : row?.name ?? '—',
        status: 'untried',
        message: '本轮中止，尚未提交',
      };
    });
    let next = data;
    const succeeded: string[] = [];
    for (const row of rows) {
      if (row.status !== 'untried') continue;
      const egg = eggById.get(row.eggId);
      if (serverBlocked || !egg) {
        row.status = 'failed';
        row.message = serverBlocked === 'unauthorized'
          ? '登录状态已失效，本次未上架'
          : serverBlocked === 'error' ? '集市数据读取失败，本次未上架' : '这颗蛋已不在货架';
        break;
      }
      try {
        if (actions) {
          await actions.list(egg, price, { kind, note });
        } else {
          // 仅在未被服务端阻断的演示环境写入，成功后再更新本地价格和备注。
          const priced = kind === 'free'
            ? { ...next, prices: { ...next.prices, [egg.id]: { price: 0, at: now } } }
            : setPrice(next, egg.id, price, now);
          await onToggleListed(egg.id, true);
          next = withLocalListing(priced, egg, { price, kind, note, status: 'active' }, now);
        }
        row.status = 'success';
        row.message = kind === 'free' ? '免费赠送' : `售价 ${price} 分`;
        succeeded.push(egg.id);
      } catch (failure) {
        const classified = classifyListFailure(failure);
        row.status = classified.status;
        row.message = classified.message;
        break;
      }
    }
    if (succeeded.length) {
      if (!actions) onChange(next);
      if (kind === 'points') rememberPrices(succeeded.map((id) => ({ id, price })));
      rememberNotes(succeeded.map((id) => ({ id, note })));
    }
    return rows;
  };
  const unlistEgg = async (egg: WorkflowEgg, price: number | undefined): Promise<void> => {
    if (actions) {
      await actions.unlist(egg);
    } else {
      await onToggleListed(egg.id, false);
      const existing = listingOf(data, egg.id);
      const withStatus = existing
        ? {
            ...data,
            listings: (data.listings ?? []).map((item) =>
              item.eggKey === egg.id ? { ...item, status: 'cancelled' as const, updatedAt: now } : item,
            ),
          }
        : data;
      onChange(clearPrice(withStatus, egg.id));
    }
    if (price != null && price >= PRICE_MIN) rememberPrices([{ id: egg.id, price }]);
  };

  const errorText = (failure: unknown): string =>
    failure instanceof Error ? failure.message : '操作失败，请稍后再试';

  const toggleDeliverable = (): void => {
    if (!actions?.setDeliverable || deliveryPending) return;
    const nextAvailable = !deliverableNow;
    const previous = sellerStatus;
    const nextStatus: SellerStatusView = {
      available: nextAvailable,
      expiresAt: nextAvailable ? now + SELLER_STATUS_TTL_MS : null,
      scheduleText: savedScheduleText,
      updatedAt: now,
    };
    setDeliveryPending(true);
    setDeliveryError('');
    setDeliveryNotice('');
    setLocalSellerStatus(nextStatus);
    void actions
      .setDeliverable({ available: nextAvailable })
      .then(() => {
        setDeliveryNotice(nextAvailable ? '已标记现在可交付，2 小时后自动失效' : '已取消现在可交付');
      })
      .catch((failure: unknown) => {
        setLocalSellerStatus(previous);
        setDeliveryError(errorText(failure));
      })
      .finally(() => setDeliveryPending(false));
  };

  const saveSchedule = (): void => {
    if (!actions?.setDeliverable || deliveryPending) return;
    const nextText = scheduleDraft.trim();
    if (nextText.length > DELIVERY_LIMITS.scheduleText) {
      setDeliveryNotice('');
      setDeliveryError(`常在时段最多 ${DELIVERY_LIMITS.scheduleText} 字`);
      return;
    }
    const previous = sellerStatus;
    const nextStatus: SellerStatusView = {
      available: deliverableNow,
      expiresAt: deliverableNow ? (sellerStatus?.expiresAt ?? null) : null,
      scheduleText: nextText,
      updatedAt: now,
    };
    setDeliveryPending(true);
    setDeliveryError('');
    setDeliveryNotice('');
    setLocalSellerStatus(nextStatus);
    void actions
      .setDeliverable({ scheduleText: nextText })
      .then(() => {
        setDeliveryNotice('常在时段已保存');
      })
      .catch((failure: unknown) => {
        setLocalSellerStatus(previous);
        setDeliveryError(errorText(failure));
      })
      .finally(() => setDeliveryPending(false));
  };

  const confirmSheet = (): void => {
    if (!sheet || actionBusy) return;
    const note = sheet.note.trim();
    if (note.length > DELIVERY_LIMITS.listingNote) {
      setSheetNoteError(`挂单说明最多 ${DELIVERY_LIMITS.listingNote} 字`);
      return;
    }
    const free = sheet.kind === 'free';
    const value = free ? 0 : Number(sheet.value.trim());
    if (!free && (sheet.value.trim() === '' || !Number.isInteger(value) || value < PRICE_MIN || value > PRICE_MAX)) {
      setSheetError(`价格必须是 ${PRICE_MIN}~${PRICE_MAX} 的整数`);
      return;
    }
    setSheetError('');
    setSheetNoteError('');
    setError('');
    setNotice('');
    const ids = sheet.ids;
    const mode = sheet.mode;
    const kind = sheet.kind;
    setPending(true);
    void (async () => {
      try {
        if (mode === 'edit') {
          const egg = eggById.get(ids[0]);
          if (!egg) throw new Error('这颗蛋已不在货架');
          if (free) throw new Error('免费赠送挂单不能改价，可下架后重新上架');
          await repriceEgg(egg, value, note);
          setSheet(null);
          setResults([]);
          setNotice(`已改价为 ${value} 分`);
          return;
        }
        if (results.length && !retryTargetsOf(results).length) return;
        const rows = await listEggs(ids, value, kind, note);
        if (rows.some((row) => row.status !== 'success')) {
          setResults(rows);
          const singleBlocked = rows.length === 1 && (serverBlocked || rows[0].message === '登录状态已失效，本次未上架');
          setSheetError(singleBlocked ? rows[0].message : summarizeListResults(rows));
          return;
        }
        setSheet(null);
        setResults([]);
        setSelected(new Set());
        setQuery('');
        setFilter('all');
        setView('onsale');
        setNotice(
          free
            ? rows.length === 1
              ? '已上架：1 颗，免费赠送'
              : `已上架 ${rows.length} 颗，免费赠送`
            : rows.length === 1
              ? `已上架：1 颗，售价 ${value} 分`
              : `已上架 ${rows.length} 颗，售价 ${value} 分`,
        );
      } catch (failure) {
        setSheetError(errorText(failure));
      } finally {
        setPending(false);
      }
    })();
  };

  const handleDelist = (egg: WorkflowEgg, price: number | undefined): void => {
    if (actionBusy) return;
    setError('');
    setNotice('');
    setPending(true);
    void (async () => {
      try {
        await unlistEgg(egg, price);
        setDetailId(null);
        setSheet(null);
        setResults([]);
        setView('warehouse');
        setQuery('');
        setFilter('all');
        setSelected(new Set());
        setNotice('已下架，可在备货仓库重新上架');
      } catch (failure) {
        setError(errorText(failure));
      } finally {
        setPending(false);
      }
    })();
  };

  const handleAllList = (): void => {
    const ids = filteredWarehouse.map((egg) => egg.id);
    if (!ids.length) return;
    setSelected(new Set(ids));
    openSheet('batch', ids, '');
  };

  const openBatchFromSelected = (): void => {
    const ids = filteredWarehouse.filter((egg) => selected.has(egg.id)).map((egg) => egg.id);
    if (!ids.length) return;
    openSheet('batch', ids, '');
  };

  const toggleSelected = (id: string): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const sheetTitle =
    sheet?.mode === 'edit'
      ? `改价 · ${nameOf(eggById.get(sheet.ids[0])?.eggGameId ?? 0)}`
      : sheet?.mode === 'batch'
        ? `批量上架 ${sheet.ids.length} 颗`
        : '上架到货架';
  const sheetEditRow = sheet?.mode === 'edit' ? activeById.get(sheet.ids[0]) : undefined;
  const sheetEditFree =
    sheetEditRow != null &&
    sheetEditRow.price === 0 &&
    listingKindOf(listingOf(data, sheetEditRow.egg.id)) === 'free';
  const sheetSub =
    sheet?.mode === 'edit'
      ? sheetEditFree
        ? '正在售卖 免费送'
        : `正在售卖 ${activeById.get(sheet.ids[0])?.price ?? ''} 分`
      : sheet?.mode === 'batch'
        ? sheet?.kind === 'free'
          ? '免费赠送，确认后一起上架'
          : '填统一售价后上架'
        : sheet?.kind === 'free'
          ? '免费赠送，确认后买家可领取'
          : '填好售价后买家可见';
  const sheetHasResults = Boolean(sheet) && sheet?.mode !== 'edit' && results.length > 0;
  const sheetRetryCount = sheetHasResults ? retryTargetsOf(results).length : 0;
  const sheetHasUnverified = sheetHasResults && results.some((row) => row.status === 'unverified');
  /** 仅剩待核对：主按钮换成「刷新在售」，不提供自动/手动重试。 */
  const sheetRefreshOnly = sheetHasUnverified && sheetRetryCount === 0;
  const sheetConfirmText =
    sheet?.mode === 'edit'
      ? '保存价格'
      : sheetHasResults && sheetRetryCount > 0
        ? `重试未成功（${sheetRetryCount} 颗）`
        : sheet?.mode === 'batch'
          ? `上架 ${sheet.ids.length} 颗`
          : '确认上架';
  const handleRefreshServer = (): void => {
    onRefreshServer?.();
  };

  const priceReferenceRows = useMemo(() => {
    if (!sheet || sheet.kind === 'free') return [];
    const gameIds: number[] = [];
    for (const id of sheet.ids) {
      const egg = eggById.get(id);
      if (egg && !gameIds.includes(egg.eggGameId)) gameIds.push(egg.eggGameId);
    }
    return gameIds.map((gameId) => {
      let stats: MarketListing['priceStats'] | null = null;
      for (const listing of data.listings ?? []) {
        const candidate = listing.priceStats;
        if (!candidate) continue;
        const snapshot = listing.eggSnapshot as { eggGameId?: unknown } | null | undefined;
        const listingGameId =
          typeof candidate.eggGameId === 'number'
            ? candidate.eggGameId
            : typeof snapshot?.eggGameId === 'number'
              ? snapshot.eggGameId
              : null;
        if (listingGameId !== gameId) continue;
        if (!stats || (candidate.sampleCount > 0 && stats.sampleCount === 0)) stats = candidate;
        if (stats.sampleCount > 0) break;
      }
      return {
        gameId,
        name: nameOf(gameId),
        text: priceReferenceText(stats),
        activeRange: activePriceRangeText(data.listings, gameId),
      };
    });
  }, [sheet, eggById, data.listings]);

  const detailRow = detailId ? activeById.get(detailId) : undefined;
  const detailEgg = detailRow?.egg;
  const detailPrice = detailRow?.price;
  const detailFree =
    detailEgg != null && detailPrice === 0 && listingKindOf(listingOf(data, detailEgg.id)) === 'free';
  const detailNote = detailEgg ? noteOf(detailEgg.id) : '';

  const orderedNotice = orderedCount > 0 ? (
    <div className="sv4-order-notice" data-testid="shelf-ordered-notice">
      <span className="sv4-dot" aria-hidden="true">!</span>
      <span className="sv4-notice-txt">{orderedCount} 颗已被下单，不在在售货架；去订单页处理</span>
      <button type="button" data-testid="shelf-ordered-go" onClick={() => onGoOrders?.()}>
        去订单 →
      </button>
    </div>
  ) : null;

  const listingCard = (row: MarketRow) => {
    const egg = row.egg;
    const hasTopTags = egg.greenNest === true || isSelfBred(egg);
    const ids = { badges: `onsale-badges-${egg.id}`, trust: `onsale-trust-${egg.id}` };
    const free = row.price === 0 && listingKindOf(listingOf(data, egg.id)) === 'free';
    const note = noteOf(egg.id);
    return (
      <article
        key={egg.id}
        className="sv4-listing-card"
        data-testid={`onsale-card-${egg.id}`}
        data-egg-id={egg.id}
        data-label-source={egg.labelSource ?? 'unknown'}
        data-price={row.price ?? ''}
        role="listitem"
        tabIndex={0}
        aria-label={`查看蛋详情：${nameOf(egg.eggGameId)}`}
        onClick={() => openDetail(egg.id)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openDetail(egg.id);
          }
        }}
      >
        <div className="sv4-lc-top">
          <EggWrap egg={egg} />
          <div className="sv4-lc-main">
            <div className="sv4-lc-title">
              <h3 data-testid={`onsale-name-${egg.id}`}>{nameOf(egg.eggGameId)}</h3>
              <span className="sv4-lc-badges" data-testid={ids.badges}>
                <Badges egg={egg} ids={ids} />
              </span>
            </div>
            <div className="sv4-lc-pricerow">
              {free ? (
                <span className="sv4-price" data-testid={`onsale-price-${egg.id}`}>
                  <strong>免费送</strong>
                </span>
              ) : (
                <span className="sv4-price" data-testid={`onsale-price-${egg.id}`}>
                  <strong>{row.price}</strong>
                  {' '}
                  <span className="sv4-unit">分</span>
                </span>
              )}
              {hasTopTags ? <TrustTag egg={egg} testId={ids.trust} /> : null}
            </div>
          </div>
        </div>
        <div className="sv4-traits" data-testid={`onsale-traits-${egg.id}`}>
          <span className="sv4-chip nature">{egg.nature}</span>
          <span className="sv4-chip medal">
            <Medal icon={bodyMedalIconByLabel(egg.body)} label={egg.body} />
            {egg.body}
          </span>
          <span className="sv4-chip medal">
            <Medal icon={voiceMedalIconByLabel(egg.voice)} label={egg.voice} />
            {egg.voice}
          </span>
        </div>
        <div className="sv4-measure" data-testid={`onsale-measure-${egg.id}`}>
          {measureText(egg)}
        </div>
        {note ? (
          <p
            className="sv4-lc-note"
            data-testid={`onsale-note-${egg.id}`}
            style={{
              margin: '4px 0 0',
              fontSize: 10.5,
              lineHeight: 1.45,
              color: '#475569',
              wordBreak: 'break-word',
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}
          >
            {note}
          </p>
        ) : null}
        <div className="sv4-lc-actions">
          {!free ? (
            <button
              type="button"
              className="sv4-btn primary-soft"
              data-testid={`onsale-edit-${egg.id}`}
              disabled={actionBusy}
              onClick={(event) => {
                event.stopPropagation();
                openSheet('edit', [egg.id], row.price == null ? '' : String(row.price));
              }}
            >
              改价
            </button>
          ) : null}
          <button
            type="button"
            className="sv4-btn subtle"
            data-testid={`onsale-delist-${egg.id}`}
            disabled={actionBusy}
            onClick={(event) => {
              event.stopPropagation();
              handleDelist(egg, row.price);
            }}
          >
            下架
          </button>
        </div>
      </article>
    );
  };

  const remainingDelivery = remainingDeliveryText(sellerStatus?.expiresAt ?? null, now);
  const deliveryPanel = (
    <section
      className="sv4-delivery"
      data-testid="seller-delivery-panel"
      aria-label="卖家可交付状态"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        padding: '8px 10px',
        border: '1px solid #e2e8f0',
        borderRadius: 12,
        background: '#f8fafc',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <strong style={{ display: 'block', fontSize: 12, lineHeight: '17px', color: '#0f172a' }}>
            现在可交付
          </strong>
          <span
            data-testid="seller-delivery-status"
            style={{ display: 'block', fontSize: 10.5, lineHeight: '15px', color: '#475569' }}
          >
            {deliverableNow
              ? `已开启${remainingDelivery ? ` · ${remainingDelivery}` : ''}`
              : '当前未开启'}
            {savedScheduleText ? ` · 常在 ${savedScheduleText}` : ''}
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={deliverableNow}
          aria-label="现在可交付"
          data-testid="seller-available-toggle"
          disabled={!canSetDeliverable || deliveryPending}
          onClick={toggleDeliverable}
          style={{
            flex: '0 0 auto',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            minHeight: 32,
            padding: '0 9px',
            border: `1px solid ${deliverableNow ? '#059669' : '#cbd5e1'}`,
            borderRadius: 999,
            background: deliverableNow ? '#ecfdf5' : '#fff',
            color: deliverableNow ? '#047857' : '#475569',
            fontSize: 11,
            fontWeight: 600,
          }}
        >
          <span
            aria-hidden="true"
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: deliverableNow ? '#059669' : '#cbd5e1',
            }}
          />
          {deliverableNow ? '已开启' : '未开启'}
        </button>
      </div>
      <p
        data-testid="seller-delivery-self-report"
        style={{ margin: 0, fontSize: 10.5, lineHeight: 1.45, color: '#475569' }}
      >
        卖家自报，不是系统在线检测；开启后 2 小时自动失效。
      </p>
      {!actions ? (
        <p
          data-testid="seller-delivery-login-hint"
          style={{ margin: 0, fontSize: 10.5, lineHeight: 1.45, color: '#64748b' }}
        >
          登录后可设置可交付状态与常在时段
        </p>
      ) : null}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <label
          htmlFor="shelf-v4-schedule-input"
          style={{ flex: '0 0 auto', fontSize: 11, fontWeight: 600, color: '#475569' }}
        >
          常在时段
        </label>
        <input
          id="shelf-v4-schedule-input"
          data-testid="seller-schedule-input"
          type="text"
          value={scheduleDraft}
          placeholder="如 工作日 20:00–22:00"
          disabled={!canSetDeliverable || deliveryPending}
          onChange={(event) => {
            setScheduleDraft(event.target.value);
            if (deliveryError) setDeliveryError('');
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              saveSchedule();
            }
          }}
          style={{
            flex: 1,
            minWidth: 0,
            height: 32,
            padding: '0 8px',
            border: '1px solid #cbd5e1',
            borderRadius: 8,
            background: '#fff',
            color: '#0f172a',
            fontSize: 11,
          }}
        />
        <button
          type="button"
          className="sv4-btn primary-soft"
          data-testid="seller-schedule-save"
          disabled={!canSetDeliverable || deliveryPending}
          onClick={saveSchedule}
          style={{ flex: '0 0 auto', minHeight: 32, padding: '0 10px', fontSize: 11 }}
        >
          保存
        </button>
      </div>
      {deliveryError ? (
        <p data-testid="seller-delivery-error" style={{ margin: 0, color: '#be123c', fontSize: 10.5 }}>
          {deliveryError}
        </p>
      ) : null}
      {deliveryNotice ? (
        <p
          data-testid="seller-delivery-notice"
          aria-live="polite"
          style={{ margin: 0, color: '#047857', fontSize: 10.5 }}
        >
          {deliveryNotice}
        </p>
      ) : null}
    </section>
  );

  const onsalePanel = (
    <>
      {deliveryPanel}
      {orderedNotice}
      {activeRows.length === 0 ? (
        <div className="sv4-empty-card" data-testid="shelf-empty">
          <span className="sv4-empty-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M4 9h16M6 9l1-5h10l1 5M5 9v10h14V9M9 13h6" /></svg>
          </span>
          <strong>在售货架是空的</strong>
          <p>备货仓库有 {warehouseList.length} 颗可卖，填好价格即可上架。</p>
          <button
            type="button"
            className="sv4-btn primary"
            data-testid="shelf-empty-go-warehouse"
            onClick={() => setView('warehouse')}
          >
            去备货仓库上架
          </button>
        </div>
      ) : (
        <div
          className="sv4-listing-list"
          data-testid="onsale-list"
          role="list"
          aria-label={`在售货架，共 ${activeRows.length} 颗`}
        >
          {activeRows.map(listingCard)}
        </div>
      )}
    </>
  );

  const filtering = keyword !== '' || filter !== 'all';
  const warehouseRow = (egg: WorkflowEgg) => {
    const checked = selected.has(egg.id);
    const lastPrice = lastPriceOf(egg.id);
    const shownLastPrice = lastPrice != null && lastPrice >= PRICE_MIN ? lastPrice : undefined;
    const note = noteOf(egg.id);
    return (
      <div
        key={egg.id}
        className={`sv4-stock-row${checked ? ' selected' : ''}`}
        data-testid={`warehouse-row-${egg.id}`}
        data-egg-id={egg.id}
        data-label-source={egg.labelSource ?? 'unknown'}
        role="listitem"
        onClick={() => toggleSelected(egg.id)}
      >
        <button
          type="button"
          className="sv4-check-btn"
          role="checkbox"
          aria-checked={checked}
          aria-label={`选择 ${nameOf(egg.eggGameId)}`}
          data-testid={`warehouse-check-${egg.id}`}
          onClick={(event) => {
            event.stopPropagation();
            toggleSelected(egg.id);
          }}
        >
          <span className="sv4-box" aria-hidden="true">
            <svg viewBox="0 0 16 16"><path d="m3.2 8.2 3 3 6.6-6.8" /></svg>
          </span>
        </button>
        <EggWrap egg={egg} variant="w" size={30} />
        <div className="sv4-stock-info">
          <div className="sv4-stock-title">
            <strong data-testid={`warehouse-name-${egg.id}`}>{nameOf(egg.eggGameId)}</strong>
            {egg.greenNest === true ? <span className="sv4-tag green">绿窝</span> : null}
            {isSelfBred(egg) ? <span className="sv4-tag self">自产</span> : null}
            <TrustTag egg={egg} testId={`warehouse-trust-${egg.id}`} />
          </div>
          <div className="sv4-stock-traits" data-testid={`warehouse-traits-${egg.id}`}>
            {egg.nature}
            <i>·</i>
            {egg.body}
            <i>·</i>
            {egg.voice}
          </div>
          <div className="sv4-stock-measure" data-testid={`warehouse-measure-${egg.id}`}>
            {measureText(egg)}
          </div>
          {note ? (
            <div
              className="sv4-stock-note"
              data-testid={`warehouse-note-${egg.id}`}
              style={{
                marginTop: 2,
                fontSize: 10.5,
                lineHeight: 1.4,
                color: '#475569',
                wordBreak: 'break-word',
              }}
            >
              {note}
            </div>
          ) : null}
        </div>
        <div className="sv4-stock-side">
          {shownLastPrice != null ? (
            <span className="sv4-last-price" data-testid={`warehouse-lastprice-${egg.id}`}>
              上次定价 {shownLastPrice} 分
            </span>
          ) : null}
          <button
            type="button"
            className="sv4-btn primary-soft sv4-list-btn"
            data-testid={`warehouse-list-${egg.id}`}
            disabled={actionBusy}
            onClick={(event) => {
              event.stopPropagation();
              openSheet('list', [egg.id], shownLastPrice != null ? String(shownLastPrice) : '');
            }}
          >
            上架
          </button>
        </div>
      </div>
    );
  };

  const warehousePanel = (
    <>
      <div className="sv4-wh-tools" data-testid="warehouse-tools">
        <button
          type="button"
          className="sv4-btn primary sv4-wh-all-btn"
          data-testid="warehouse-all-list"
          disabled={filteredWarehouse.length === 0 || actionBusy}
          onClick={handleAllList}
        >
          全选上架
        </button>
        <div className="sv4-search-box" data-testid="warehouse-search-box">
          <input
            id="shelf-v4-warehouse-search"
            type="search"
            data-testid="warehouse-search"
            aria-label="搜索备货蛋"
            placeholder="搜索蛋名 / 性格 / 体型"
            autoComplete="off"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <span className="sv4-search-ico" aria-hidden="true">
            <svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></svg>
          </span>
        </div>
        <div className="sv4-filter-row" data-testid="warehouse-filters" role="group" aria-label="筛选备货">
          {([['all', '全部'], ['green', '绿窝'], ['self', '自产']] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="sv4-chip-btn"
              aria-pressed={filter === value}
              data-testid={`warehouse-filter-${value}`}
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {warehouseList.length > 0 && filtering ? (
        <div className="sv4-hit-line" data-testid="warehouse-hit-count" role="status">
          命中 <b>{filteredWarehouse.length}</b> / {warehouseList.length} 颗
        </div>
      ) : null}
      {warehouseList.length === 0 ? (
        <div className="sv4-empty-card" data-testid="warehouse-empty">
          <span className="sv4-empty-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M4 8.5 12 4l8 4.5V19H4V8.5ZM4 8.5 12 13l8-4.5M12 13v6" /></svg>
          </span>
          <strong>备货仓库是空的</strong>
          <p>新标注好、可卖的蛋会出现在这里；待标注的蛋先在蛋仓处理。</p>
          <button
            type="button"
            className="sv4-btn primary-soft"
            data-testid="warehouse-empty-go-stock"
            onClick={() => onGoStock?.()}
          >
            去蛋仓看看
          </button>
        </div>
      ) : filteredWarehouse.length === 0 ? (
        <div className="sv4-empty-card" data-testid="warehouse-no-match">
          <span className="sv4-empty-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg>
          </span>
          <strong>没有符合条件的备货</strong>
          <p>换个关键词或清空筛选再试。</p>
          <button
            type="button"
            className="sv4-btn primary-soft"
            data-testid="warehouse-clear-filters"
            onClick={() => {
              setQuery('');
              setFilter('all');
            }}
          >
            清空筛选
          </button>
        </div>
      ) : (
        <div
          className="sv4-stock-list"
          data-testid="warehouse-list"
          role="list"
          aria-label={`备货仓库，共 ${filteredWarehouse.length} 颗`}
        >
          {filteredWarehouse.map(warehouseRow)}
        </div>
      )}
      <div className="sv4-stock-footnote" data-testid="warehouse-unsellable-note">
        <span>待标注、父母不全或缺奖牌的蛋不在这里，统一在蛋仓处理。</span>
        <button
          type="button"
          className="sv4-btn link"
          data-testid="warehouse-go-stock"
          onClick={() => onGoStock?.()}
        >
          去蛋仓 →
        </button>
      </div>
    </>
  );

  const batchBar =
    view === 'warehouse' && selected.size > 0 && !sheet && !detailId ? (
      <div className="sv4-batch-bar" data-testid="warehouse-batch-bar">
        <span className="sv4-batch-count" data-testid="warehouse-batch-count">
          已选 <b>{selected.size}</b> 颗
        </span>
        <button
          type="button"
          className="sv4-btn primary"
          data-testid="warehouse-batch-button"
          disabled={actionBusy}
          onClick={openBatchFromSelected}
        >
          批量上架
        </button>
      </div>
    ) : null;

  const sheetBatchNames = sheet?.mode === 'batch'
    ? [...new Set(sheet.ids.map((id) => nameOf(eggById.get(id)?.eggGameId ?? 0)).filter(Boolean))]
    : [];

  return (
    <div className="sv4-root">
      <div className="sv4-sub-tabs" role="tablist" aria-label="货架子页" data-testid="shelf-sub-tabs">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'onsale'}
          data-testid="shelf-tab-onsale"
          onClick={() => {
            setView('onsale');
            setSheet(null);
            setResults([]);
            setSheetError('');
            setError('');
          }}
        >
          在售货架
          <span className="sv4-cnt" data-testid="shelf-tab-onsale-count">{activeRows.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'warehouse'}
          data-testid="shelf-tab-warehouse"
          onClick={() => {
            setView('warehouse');
            setSheet(null);
            setResults([]);
            setSheetError('');
            setError('');
          }}
        >
          备货仓库
          <span className="sv4-cnt" data-testid="shelf-tab-warehouse-count">{warehouseList.length}</span>
        </button>
      </div>

      {error && !sheet ? (
        <p role="alert" className="sv4-inline-error">{error}</p>
      ) : null}

      {view === 'onsale' ? onsalePanel : warehousePanel}
      {batchBar}

      {detailEgg && detailPrice != null ? (
        <div className="sv4-detail-mask" data-testid="egg-detail-mask">
          <button
            type="button"
            className="sv4-detail-backdrop"
            data-testid="detail-backdrop"
            aria-label="关闭弹层"
            onClick={closeDetail}
          />
          <section
            className="sv4-detail-dialog"
            id="shelf-v4-detail-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="shelf-v4-detail-title"
            data-testid="egg-detail"
            data-egg-id={detailEgg.id}
            data-label-source={detailEgg.labelSource ?? 'unknown'}
            tabIndex={-1}
            ref={detailRef}
          >
            <header className="sv4-dt-bar">
              <h2 id="shelf-v4-detail-title" data-testid="detail-title">蛋详情</h2>
              <span className="sv4-dt-ro" data-testid="detail-readonly">已标注，信息只读</span>
              <button
                type="button"
                className="sv4-dt-close"
                data-testid="detail-close"
                aria-label="关闭"
                onClick={closeDetail}
              >
                ×
              </button>
            </header>
            <div className="sv4-dt-scroll" data-testid="detail-scroll">
              <section className="sv4-dt-hero" data-testid="detail-hero">
                <div className="sv4-dt-mini" data-testid="detail-mini-card">
                  <EggWrap egg={detailEgg} variant="dt" size={52} />
                  <strong data-testid="detail-name">{nameOf(detailEgg.eggGameId)}</strong>
                  <span className="sv4-dt-mini-sub">{detailEgg.nature} · {detailEgg.body}</span>
                </div>
                <div className="sv4-dt-facts" data-testid="detail-facts">
                  <div className="sv4-dt-fact-grid">
                    <div className="sv4-dt-fact">
                      <span>身高</span>
                      <b>{detailHeight(detailEgg)}</b>
                    </div>
                    <div className="sv4-dt-fact">
                      <span>体重</span>
                      <b>{detailWeight(detailEgg)}</b>
                    </div>
                    <div className="sv4-dt-fact">
                      <span>声音</span>
                      <b>
                        <Medal icon={voiceMedalIconByLabel(detailEgg.voice)} label={detailEgg.voice} />
                        {detailEgg.voice}
                      </b>
                    </div>
                  </div>
                  <div className="sv4-dt-meta">
                    <div className="sv4-dt-row">
                      <span className="k">获取时间</span>
                      <span className="v" data-testid="detail-obtained">{obtainedText(detailEgg)}</span>
                    </div>
                    <div className="sv4-dt-row">
                      <span className="k">标注来源</span>
                      <span className="v" data-testid="detail-label-source">
                        {isSystemLabel(detailEgg) ? '系统标注' : '手动标注'}
                      </span>
                      <TrustTag egg={detailEgg} testId="detail-trust" />
                    </div>
                    <div className="sv4-dt-row">
                      <span className="k">售价</span>
                      <span className="v" data-testid="detail-price">
                        {detailFree ? '免费送' : `${detailPrice} 分`}
                      </span>
                    </div>
                    {detailNote ? (
                      <div className="sv4-dt-row">
                        <span className="k">挂单说明</span>
                        <span
                          className="v"
                          data-testid="detail-note"
                          style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
                        >
                          {detailNote}
                        </span>
                      </div>
                    ) : null}
                    {isSystemLabel(detailEgg) ? (
                      <p className="sv4-dt-trust-note" data-testid="detail-trust-note">
                        放心买：系统全程追踪记录，性格资质不会出错。
                      </p>
                    ) : null}
                  </div>
                </div>
              </section>
              <section className="sv4-dt-section" data-testid="detail-parents">
                <h3>亲本信息</h3>
                <div className="sv4-dt-parent-grid">
                  {[detailEgg.parents?.mother, ...(detailEgg.parents?.fathers ?? [])]
                    .filter((parent): parent is NonNullable<typeof parent> => Boolean(parent))
                    .slice(0, 2)
                    .map((parent, index) => (
                      <ParentCard key={`${index}-${parent.id || parent.name}`} role={index === 0 ? '母' : '公'} parent={parent} />
                    ))}
                </div>
              </section>
            </div>
            <footer className="sv4-dt-actions" data-testid="detail-actions">
              {!detailFree ? (
                <button
                  type="button"
                  className="sv4-btn primary"
                  data-testid="detail-edit"
                  disabled={actionBusy}
                  onClick={() => openSheet('edit', [detailEgg.id], String(detailPrice))}
                >
                  改价
                </button>
              ) : null}
              <button
                type="button"
                className="sv4-btn subtle"
                data-testid="detail-delist"
                disabled={actionBusy}
                onClick={() => handleDelist(detailEgg, detailPrice)}
              >
                下架
              </button>
            </footer>
          </section>
        </div>
      ) : null}

      {sheet ? (
        <div className="sv4-sheet-mask" data-testid="price-sheet-mask" onClick={closeSheet}>
          <section
            className="sv4-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="shelf-v4-price-title"
            data-testid="price-sheet"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="sv4-sheet-grab" aria-hidden="true" />
            <div className="sv4-sheet-head">
              <div>
                <h2 id="shelf-v4-price-title" data-testid="price-sheet-title">{sheetTitle}</h2>
                <div className="sv4-sub" data-testid="price-sheet-sub">{sheetSub}</div>
              </div>
              <button
                type="button"
                className="sv4-sheet-close"
                data-testid="price-sheet-close"
                aria-label="关闭"
                onClick={closeSheet}
              >
                ×
              </button>
            </div>

            {sheet.mode === 'batch' ? (
              <div className="sv4-sheet-item" data-testid="price-sheet-summary">
                <span className="sv4-sheet-mini" aria-hidden="true" />
                <div className="sv4-info">
                  <strong>{sheet.ids.length} 颗待上架</strong>
                  <span>
                    {sheetBatchNames.join('、')}
                    {sheetBatchNames.length < sheet.ids.length ? ' 等' : ''}
                  </span>
                  <em>
                    {sheet.kind === 'free'
                      ? '免费赠送，同一条挂单说明应用到每颗蛋'
                      : '统一售价，确认后一起进入在售货架'}
                  </em>
                </div>
              </div>
            ) : sheet.mode === 'list' || sheet.mode === 'edit' ? (
              (() => {
                const egg = eggById.get(sheet.ids[0]);
                if (!egg) return null;
                const last = lastPriceOf(egg.id);
                return (
                  <div className="sv4-sheet-item" data-testid="price-sheet-summary">
                    <EggWrap egg={egg} variant="w" size={30} />
                    <div className="sv4-info">
                      <strong>{nameOf(egg.eggGameId)}</strong>
                      <span>{egg.nature} · {egg.body} · {egg.voice}</span>
                      {sheet.mode === 'list' && last != null && last >= PRICE_MIN ? (
                        <em data-testid="price-last-hint">上次定价 {last} 分，已预填</em>
                      ) : (
                        <em>{measureText(egg)}</em>
                      )}
                    </div>
                  </div>
                );
              })()
            ) : null}

            {sheet.mode !== 'edit' ? (
              <div
                className="sv4-kind-group"
                role="radiogroup"
                aria-label="挂单类型"
                data-testid="sheet-kind-group"
                style={{ display: 'flex', gap: 6, marginTop: 10 }}
              >
                {([['points', '积分出售'], ['free', '免费赠送']] as const).map(([value, label]) => {
                  const active = sheet.kind === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      data-testid={`sheet-kind-${value}`}
                      onClick={() => {
                        setSheet({ ...sheet, kind: value });
                        setSheetError('');
                        setSheetNoteError('');
                      }}
                      style={{
                        flex: 1,
                        minHeight: 36,
                        borderRadius: 9,
                        border: `1px solid ${active ? '#059669' : '#e2e8f0'}`,
                        background: active ? '#ecfdf5' : '#f8fafc',
                        color: active ? '#047857' : '#475569',
                        fontSize: 12,
                        fontWeight: 600,
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            ) : null}

            <label className="sv4-field-label" htmlFor="shelf-v4-price-input">
              <span>{sheet.mode === 'batch' ? '统一售价（分）' : '售价（分）'}</span>
              <small>{sheet.kind === 'free' ? '免费赠送固定 0' : '整数，大于 0'}</small>
            </label>
            <div className="sv4-price-field">
              <input
                id="shelf-v4-price-input"
                data-testid="price-input"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={sheet.kind === 'free' ? '0' : sheet.value}
                disabled={sheet.kind === 'free'}
                placeholder="输入售价"
                aria-describedby={sheetError ? 'shelf-v4-price-error' : undefined}
                onChange={(event) => {
                  if (sheet.kind === 'free') return;
                  setSheet({ ...sheet, value: event.target.value });
                  if (sheetError) setSheetError('');
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    confirmSheet();
                  }
                }}
              />
              <span>分</span>
            </div>
            {sheet.kind === 'points' ? (
              <div className="sv4-price-quick" data-testid="price-quick">
                {['30', '45', '60', '65'].map((quick) => (
                  <button
                    key={quick}
                    type="button"
                    data-testid={`price-quick-${quick}`}
                    onClick={() => {
                      setSheet({ ...sheet, value: quick });
                      setSheetError('');
                    }}
                  >
                    {quick}
                  </button>
                ))}
              </div>
            ) : null}

            {sheet.kind === 'points' ? (
              <div
                className="sv4-price-ref"
                data-testid="price-reference"
                style={{
                  marginTop: 9,
                  padding: '7px 9px',
                  border: '1px solid #e2e8f0',
                  borderRadius: 9,
                  background: '#f8fafc',
                  fontSize: 10.5,
                  lineHeight: 1.5,
                  color: '#475569',
                }}
              >
                <span
                  style={{
                    display: 'block',
                    marginBottom: 1,
                    fontSize: 10,
                    fontWeight: 600,
                    color: '#64748b',
                  }}
                >
                  成交参考
                </span>
                {priceReferenceRows.length === 0 ? (
                  <span>暂无成交</span>
                ) : (
                  priceReferenceRows.map((row) => (
                    <div key={row.gameId} data-testid={`price-reference-${row.gameId}`}>
                      {priceReferenceRows.length > 1 ? <strong>{row.name} </strong> : null}
                      <span>{row.text ?? '暂无成交'}</span>
                      <span
                        data-testid={`price-active-${row.gameId}`}
                        style={{ display: 'block', marginTop: 1, color: '#0f766e' }}
                      >
                        {row.activeRange ?? '当前暂无在售'}
                      </span>
                    </div>
                  ))
                )}
              </div>
            ) : null}

            <label className="sv4-field-label" htmlFor="shelf-v4-note-input">
              <span>挂单说明（选填）</span>
              <small>
                {sheet.note.trim().length}/{DELIVERY_LIMITS.listingNote} 字
              </small>
            </label>
            <textarea
              id="shelf-v4-note-input"
              data-testid="note-input"
              className="sv4-note-input"
              rows={2}
              value={sheet.note}
              placeholder="写给买家的话，如交付方式、时间"
              style={{
                display: 'block',
                width: '100%',
                minHeight: 52,
                padding: '7px 9px',
                border: '1.5px solid #cbd5e1',
                borderRadius: 10,
                background: '#fff',
                color: '#0f172a',
                fontSize: 12,
                lineHeight: 1.5,
                resize: 'vertical',
              }}
              onChange={(event) => {
                setSheet({ ...sheet, note: event.target.value });
                if (sheetNoteError) setSheetNoteError('');
              }}
            />
            {sheetNoteError ? (
              <p className="sv4-price-error" id="shelf-v4-note-error" data-testid="note-error" role="alert">
                {sheetNoteError}
              </p>
            ) : null}
            {sheetHasResults ? (
              <div ref={resultRef} data-testid="price-results-wrap" style={{ marginTop: 8 }}>
                <ul
                  data-testid="price-results"
                  aria-label="逐颗上架结果"
                  style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}
                >
                  {results.map((row) => (
                    <li
                      key={row.eggId}
                      data-testid={`price-result-${row.eggId}`}
                      data-status={row.status}
                      style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 11, lineHeight: 1.45 }}
                    >
                      <span style={{ flex: '0 0 auto', fontWeight: 600, color: '#334155' }}>{row.name}</span>
                      <span
                        data-testid={`price-result-badge-${row.eggId}`}
                        style={{
                          flex: '0 0 auto',
                          padding: '1px 6px',
                          borderRadius: 999,
                          fontSize: 10.5,
                          fontWeight: 600,
                          ...LIST_STATUS_STYLE[row.status],
                        }}
                      >
                        {LIST_STATUS_TEXT[row.status]}
                      </span>
                      <span
                        data-testid={`price-result-msg-${row.eggId}`}
                        style={{ minWidth: 0, overflowWrap: 'anywhere', color: '#64748b' }}
                      >
                        {row.message}
                      </span>
                    </li>
                  ))}
                </ul>
                {sheetHasUnverified ? (
                  <p
                    data-testid="price-unverified-guide"
                    style={{ margin: '6px 0 0', fontSize: 10.5, lineHeight: 1.45, color: '#b45309' }}
                  >
                    有待核对的蛋：请刷新在售列表确认；确认不在售后，再重新上架（不会自动重试）。
                  </p>
                ) : null}
              </div>
            ) : null}
            {sheetError ? (
              <p className="sv4-price-error" id="shelf-v4-price-error" data-testid="price-error" role="alert">
                {sheetError}
              </p>
            ) : null}
            <div className="sv4-sheet-actions">
              <button type="button" className="sv4-btn" data-testid="price-cancel" onClick={closeSheet}>
                取消
              </button>
              {sheetHasUnverified && !sheetRefreshOnly ? (
                <button type="button" className="sv4-btn" data-testid="price-refresh" onClick={handleRefreshServer}>
                  刷新在售
                </button>
              ) : null}
              {sheetRefreshOnly ? (
                <button
                  type="button"
                  className="sv4-btn primary"
                  data-testid="price-refresh"
                  onClick={handleRefreshServer}
                >
                  刷新在售
                </button>
              ) : (
                <button
                  type="button"
                  className="sv4-btn primary"
                  data-testid="price-confirm"
                  disabled={actionBusy}
                  onClick={confirmSheet}
                >
                  {sheetConfirmText}
                </button>
              )}
            </div>
          </section>
        </div>
      ) : null}

      {notice ? (
        <div role="status" className="sv4-toast">{notice}</div>
      ) : null}
    </div>
  );
}
