import { useMemo, useState } from 'react';
import {
  availableBalance,
  frozenBalance,
  hasSignedInToday,
  PRICE_MAX,
  PRICE_MIN,
  SIGN_IN_POINTS,
} from '../../domain/market';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { Button } from '../primitives/Button';
import { ModalSurface } from '../primitives/ModalSurface';
import { SearchField } from '../primitives/SearchField';
import { CARD } from '../primitives/styles';
import { EggArt } from '../plan/EggStockPanel';
import { EggGroupCard } from '../plan/EggGroupCard';
import { MarketEggCard } from './MarketEggCard';
import { buy, cancelMine, setPrice, signInToday } from './marketActions';
import {
  BODY_OPTIONS,
  VOICE_OPTIONS,
  browseGroups,
  dexNumberOf,
  eggGroupKeyOf,
  emptyFilters,
  listingStatusText,
  listingIdOf,
  marketEggOf,
  myListingRows,
  myOrderRows,
  nameOf,
  natureOptions,
  orderStatusText,
  priceOf,
  sortRows,
  stateOf,
  type MarketData,
  type MarketEggDetail,
  type MarketFilters,
  type MarketRow,
  type MarketSort,
  type MarketSortOrder,
} from './marketModel';

/**
 * 集市页（2026-12-06 第 2 段；同日下午接蛋仓真实蛋 + 筛选）。
 *
 * 蛋来自蛋仓（`eggs` 与 `EggStockPanel` 同一份），价格 / 订单 / 积分在本地
 * `marketStore`；蛋仓「挂出」= 集市出现，价格未填显示「待定价」，补价后即可买。
 * 版式沿用已确认原型（三 tab + ×N 聚合卡）。
 *
 * 2026-12-06 卡片移植：点组卡不再行内展开，改为 `ModalSurface` 悬浮窗，窗内两列网格渲染
 * `MarketEggCard`（设计稿 `原型/蛋卡片-市集编辑器-2026-12-06.html`）；购买 / 改价 / 下架 /
 * 撤单 / 签到仍走原来那套动作。
 */
type MarketTab = 'browse' | 'mine' | 'orders';

type SheetState =
  | { kind: 'price'; egg: WorkflowEgg; current?: number }
  | { kind: 'buy'; listingId: string; price: number; name: string; sellerName: string };

export interface MarketPageProps {
  data: MarketData;
  eggs: readonly WorkflowEgg[];
  me: string;
  now: number;
  busy: boolean;
  /**
   * 嵌在「换蛋」页里（2026-12-06 入口改版）：不画自己的大标题和二级 tab，
   * 只留积分条 + 筛选 + 蛋卡 + 我的挂单 / 我的订单入口。
   */
  embedded?: boolean;
  /**
   * 卡面额外展示数据（按蛋 id）：目前只有声音分贝。
   * 不传 = 卡面分贝写「—」；蛋高 / 蛋重 / 亲本仍从蛋仓的 `heightCm` / `weightGrams` / `parents` 取。
   */
  eggDetails?: Record<string, MarketEggDetail>;
  onChange: (next: MarketData) => void;
  /** 蛋仓「下架」：与 EggStockPanel 的 `{type:'list', id, listed}` 同一个 action。 */
  onToggleListed: (eggId: string, listed: boolean) => Promise<void>;
}

const TABS: Array<{ id: MarketTab; label: string; testId: string }> = [
  { id: 'browse', label: '集市', testId: 'market-tab-browse' },
  { id: 'mine', label: '我的挂单', testId: 'market-tab-mine' },
  { id: 'orders', label: '我的订单', testId: 'market-tab-orders' },
];

const SORTS: Array<{ id: MarketSort; label: string; testId: string }> = [
  { id: 'price', label: '价格', testId: 'market-sort-price' },
  { id: 'listed', label: '上架时间', testId: 'market-sort-listed' },
  { id: 'species', label: '物种', testId: 'market-sort-species' },
  { id: 'number', label: '编号', testId: 'market-sort-number' },
  { id: 'group', label: '蛋组', testId: 'market-sort-group' },
];

export function MarketPage({
  data,
  eggs,
  me,
  now,
  busy,
  embedded = false,
  eggDetails,
  onChange,
  onToggleListed,
}: MarketPageProps) {
  const [tab, setTab] = useState<MarketTab>('browse');
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [price, setPriceText] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  /** 2026-12-07 用户批注：「我的挂单 / 我的订单」改悬浮窗，不再切走集市列表。 */
  const [entryOverlay, setEntryOverlay] = useState<'mine' | 'orders' | null>(null);
  const [filters, setFilters] = useState<MarketFilters>(emptyFilters);
  const [sort, setSort] = useState<MarketSort>('price');
  /** 2026-12-07 用户批注：排序行最右侧加正序 / 倒序。 */
  const [order, setOrder] = useState<MarketSortOrder>('asc');
  const [pendingEggId, setPendingEggId] = useState<string | null>(null);

  const available = availableBalance(stateOf(data), me);
  const frozen = frozenBalance(stateOf(data), me);
  const signed = hasSignedInToday(stateOf(data), me, now);
  const groups = useMemo(
    () => browseGroups(data, eggs, me, filters, sort, order),
    [data, eggs, me, filters, sort, order],
  );
  const myListings = useMemo(() => myListingRows(data, eggs, me), [data, eggs, me]);
  const myOrders = useMemo(() => myOrderRows(data, eggs, me), [data, eggs, me]);
  const natures = useMemo(() => natureOptions(eggs), [eggs]);
  const selectedFilterCount =
    filters.natures.length +
    filters.bodies.length +
    filters.voices.length +
    (filters.minPrice.trim() || filters.maxPrice.trim() ? 1 : 0);

  const run = (produce: () => MarketData, done: string): void => {
    setError('');
    setNotice('');
    try {
      onChange(produce());
      setNotice(done);
      setSheet(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    }
  };

  const openPriceSheet = (egg: WorkflowEgg, current?: number): void => {
    setSheet({ kind: 'price', egg, current });
    setPriceText(current == null ? '' : String(current));
    setError('');
    setNotice('');
  };

  const confirmSheet = (): void => {
    if (!sheet) return;
    if (sheet.kind === 'buy') {
      run(
        () => buy(data, eggs, sheet.listingId, me, now),
        `已下单：冻结 ${sheet.price} 分，等卖家交付后确认。`,
      );
      return;
    }
    const value = Number(price);
    if (!Number.isInteger(value) || value < PRICE_MIN || value > PRICE_MAX) {
      setError(`价格必须是 ${PRICE_MIN}~${PRICE_MAX} 的整数`);
      return;
    }
    run(
      () => setPrice(data, sheet.egg.id, value, now),
      sheet.current == null ? `已定价 ${value} 分，可以出售了。` : `已改价：${value} 分。`,
    );
  };

  const toggleListed = (egg: WorkflowEgg): void => {
    setError('');
    setNotice('');
    setPendingEggId(egg.id);
    void onToggleListed(egg.id, false)
      .then(() => setNotice('已下架，集市里不再显示。'))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : '下架失败'))
      .finally(() => setPendingEggId(null));
  };

  const toggleFilter = (kind: 'natures' | 'bodies' | 'voices', value: string): void => {
    setFilters((current) => {
      const list = current[kind];
      return {
        ...current,
        [kind]: list.includes(value) ? list.filter((item) => item !== value) : [...list, value],
      };
    });
  };

  const chip = (label: string, active: boolean, onClick: () => void, testId: string) => (
    <button
      key={testId}
      type="button"
      aria-pressed={active}
      data-testid={testId}
      onClick={onClick}
      className={`min-h-[26px] rounded-md border px-2 text-[10.5px] ${
        active
          ? 'border-emerald-500 bg-emerald-50 font-medium text-emerald-700'
          : 'border-slate-200 bg-white text-slate-500'
      }`}
    >
      {label}
    </button>
  );

  const rowOfGroup = (egg: WorkflowEgg, rows: Map<string, MarketRow>): MarketRow => {
    const row = rows.get(egg.id);
    if (row) return row;
    const priced = priceOf(data, egg.id);
    return {
      egg,
      price: priced?.price,
      listedAt: priced?.at,
      ordered: false,
      own: egg.accountId === me,
      sellerName: egg.accountId === me ? '我' : egg.accountName || egg.gameAccountKey,
    };
  };

  /**
   * 卡面蛋：蛋仓行 + 卡面额外数据（分贝）。缺蛋高 / 蛋重 / 亲本都由卡面自己写「—」，
   * 这里不补默认值。
   */
  const eggCard = (row: MarketRow) => {
    const priced = row.price != null;
    const poor = priced && available < row.price!;
    const buyTitle = row.ordered ? '已被下单' : row.own ? '自己的挂单' : poor ? '积分不足' : undefined;
    return (
      <MarketEggCard
        key={row.egg.id}
        egg={marketEggOf(row.egg, eggDetails?.[row.egg.id])}
        name={nameOf(row.egg.eggGameId)}
        sellerName={row.sellerName}
        price={row.price}
        ordered={row.ordered}
        own={row.own}
        buyTitle={buyTitle}
        busy={busy}
        onAddToCart={() => {
          setError('');
          setNotice('购物车暂未开放');
        }}
        onBuy={() => {
          if (row.own || row.ordered) return;
          if (poor) {
            setNotice('');
            setError('积分不足');
            return;
          }
          setSheet({
            kind: 'buy',
            listingId: listingIdOf(row.egg.id),
            price: row.price!,
            name: nameOf(row.egg.eggGameId),
            sellerName: row.sellerName,
          });
          setError('');
          setNotice('');
        }}
        onSetPrice={row.own && !priced ? () => openPriceSheet(row.egg) : undefined}
      />
    );
  };

  /** 悬浮窗里的蛋卡：同物种的命中项按当前排序铺成两列（网格由父组件负责）。 */
  const browseCards = (entry: ReturnType<typeof browseGroups>[number]) =>
    sortRows(
      entry.group.items.map((item) => rowOfGroup(item.egg, entry.rowById)),
      sort,
      order,
    ).map((row) => eggCard(row));

  const openEntry =
    openGroup == null ? undefined : groups.find((entry) => entry.group.key === openGroup);

  /** 卡片左上角角标：按编号排显示图鉴编号，按蛋组排显示蛋组名。 */
  const cardBadge = (eggGameId: number): string | undefined =>
    sort === 'number' ? dexNumberOf(eggGameId) : sort === 'group' ? eggGroupKeyOf(eggGameId) : undefined;

  const groupCardNode = (entry: ReturnType<typeof browseGroups>[number]) => {
    const { group } = entry;
    const isOpen = openGroup === group.key;
    const pricedCount = group.items.filter((item) => priceOf(data, item.egg.id) != null).length;
    const unpriced = group.count - pricedCount;
    return (
      <EggGroupCard
        key={group.key}
        group={group}
        total={entry.total}
        name={nameOf}
        badge={cardBadge(group.eggGameId)}
        expanded={isOpen}
        onToggle={() => setOpenGroup(isOpen ? null : group.key)}
        footerText={
          unpriced > 0
            ? `${pricedCount} 在售 · ${unpriced} 待定价`
            : `${pricedCount} 颗在售`
        }
      />
    );
  };

  /** 按蛋组分类：保持 groups 的当前排序，只把它们按蛋组切成一段一段。 */
  const eggGroupSections = useMemo(() => {
    const sections = new Map<string, ReturnType<typeof browseGroups>>();
    for (const entry of groups) {
      const key = eggGroupKeyOf(entry.group.eggGameId) || '未分组';
      const list = sections.get(key) ?? [];
      list.push(entry);
      sections.set(key, list);
    }
    return [...sections.entries()];
  }, [groups]);

  const browsePanel =
    groups.length === 0 ? (
      <div data-testid="market-empty-browse" className="py-8 text-center">
        <strong className="block text-sm text-slate-700">集市还没有挂单</strong>
        <p className="mt-1 text-xs text-slate-500">到蛋仓把蛋挂出后，会出现在这里。</p>
      </div>
    ) : (
      <>
        <div data-testid="market-grid" data-tour="market-grid">
          {sort === 'group' ? (
            <div className="space-y-2" data-testid="market-group-sections">
              {eggGroupSections.map(([label, entries]) => (
                <section
                  key={label}
                  data-testid="market-group-section"
                  data-egg-group={label}
                  className="rounded-xl border border-slate-200 p-1.5"
                >
                  <h4 className="mb-1 flex items-baseline gap-1 text-[10.5px] font-semibold text-slate-600">
                    {label}
                    <span className="text-[9px] font-normal text-slate-400">{`${entries.length} 种`}</span>
                  </h4>
                  <div className="grid grid-cols-4 gap-1.5">{entries.map(groupCardNode)}</div>
                </section>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-1.5">{groups.map(groupCardNode)}</div>
          )}
        </div>
        {openEntry ? (
          <ModalSurface
            open
            title={`集市 · ${nameOf(openEntry.group.eggGameId)}`}
            placement="dialog"
            size="lg"
            testId="market-group-dialog"
            onClose={() => setOpenGroup(null)}
          >
            <div className="grid grid-cols-2 gap-2 p-2" data-testid="market-egg-grid">
              {browseCards(openEntry)}
            </div>
          </ModalSurface>
        ) : null}
      </>
    );

  const myListingRow = (row: MarketRow) => {
    const priced = row.price != null;
    const status = listingStatusText(data, row.egg);
    const sold = status === '已售出';
    const locked = row.ordered || busy || sold;
    return (
      <div
        key={row.egg.id}
        data-testid="market-my-listing"
        data-egg-id={row.egg.id}
        data-ordered={row.ordered ? 'true' : 'false'}
        data-price={row.price ?? ''}
        className="flex w-full items-center gap-1.5 border-t border-dashed border-slate-200 px-1 py-1.5 first:border-t-0"
      >
        <EggArt
          eggGameId={row.egg.eggGameId}
          name={nameOf(row.egg.eggGameId)}
          size={28}
          kind={row.egg.kind}
          itemConfId={row.egg.itemConfId}
        />
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-[11px] leading-4">{nameOf(row.egg.eggGameId)}</strong>
          <span className="block truncate text-[9.5px] leading-4 text-slate-500">
            {`${row.egg.body} · ${row.egg.voice} · ${status}`}
          </span>
        </span>
        {priced ? (
          <span className="shrink-0 text-[11.5px] font-bold tabular-nums text-emerald-700">{row.price}</span>
        ) : (
          <span className="shrink-0 rounded bg-amber-50 px-1 text-[10px] leading-4 text-amber-700">待定价</span>
        )}
        {!priced ? (
          <>
            <Button
              size="sm"
              data-testid="market-set-price"
              data-egg-id={row.egg.id}
              disabled={busy}
              onClick={() => openPriceSheet(row.egg)}
            >
              定价
            </Button>
            <Button
              size="sm"
              variant="secondary"
              data-testid="market-unlist"
              disabled={locked || pendingEggId === row.egg.id}
              onClick={() => toggleListed(row.egg)}
            >
              下架
            </Button>
          </>
        ) : sold ? null : (
          <>
            <Button
              size="sm"
              variant="secondary"
              data-testid="market-reprice"
              disabled={locked}
              title={row.ordered ? '已有订单，需先撤单' : undefined}
              onClick={() => openPriceSheet(row.egg, row.price)}
            >
              改价
            </Button>
            <Button
              size="sm"
              variant="secondary"
              data-testid="market-unlist"
              disabled={locked || pendingEggId === row.egg.id}
              title={row.ordered ? '已有订单，需先撤单' : undefined}
              onClick={() => toggleListed(row.egg)}
            >
              下架
            </Button>
          </>
        )}
      </div>
    );
  };

  const minePanel =
    myListings.length === 0 ? (
      <div data-testid="market-empty-mine" className="py-8 text-center">
        <strong className="block text-sm text-slate-700">你还没有挂出蛋</strong>
        <p className="mt-1 text-xs text-slate-500">到蛋仓点「挂出」，再回集市补价。</p>
      </div>
    ) : (
      <>
        <div className="rounded-xl border border-slate-200 p-2">{myListings.map(myListingRow)}</div>
        {myListings.some((row) => row.ordered) ? (
          <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
            已有人下单：改价与下架暂不可用，等买家撤单或单子结束。
          </p>
        ) : null}
      </>
    );

  const ordersPanel =
    myOrders.length === 0 ? (
      <div data-testid="market-empty-orders" className="py-8 text-center">
        <strong className="block text-sm text-slate-700">还没有订单</strong>
        <p className="mt-1 text-xs text-slate-500">下单后会出现在这里，交付前可以撤单。</p>
      </div>
    ) : (
      <>
        <div className="rounded-xl border border-slate-200 p-2">
          {myOrders.map(({ order, egg, sellerName }) => (
            <div
              key={order.id}
              data-testid="market-my-order"
              data-order-id={order.id}
              data-status={order.status}
              className="flex w-full items-center gap-1.5 border-t border-dashed border-slate-200 px-1 py-1.5 first:border-t-0"
            >
              {egg ? (
                <EggArt
                  eggGameId={egg.eggGameId}
                  name={nameOf(egg.eggGameId)}
                  size={28}
                  kind={egg.kind}
                  itemConfId={egg.itemConfId}
                />
              ) : null}
              <span className="min-w-0 flex-1">
                <strong className="block truncate text-[11px] leading-4">
                  {egg ? nameOf(egg.eggGameId) : '蛋'}
                </strong>
                <span className="block truncate text-[9.5px] leading-4 text-slate-500">
                  {`${sellerName} · ${orderStatusText(order)}`}
                </span>
              </span>
              <span className="shrink-0 text-[11.5px] font-bold tabular-nums text-emerald-700">{order.price}</span>
              {order.status === 'placed' ? (
                <Button
                  size="sm"
                  variant="secondary"
                  data-testid="market-cancel-order"
                  disabled={busy}
                  onClick={() =>
                    run(
                      () => cancelMine(data, order.id, now),
                      `已撤单：${order.price} 分退回，挂单恢复可售。`,
                    )
                  }
                >
                  撤单
                </Button>
              ) : null}
            </div>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-slate-500">卖家「已交付」之前都能撤单，冻结的积分全额退回。</p>
      </>
    );

  // 2026-12-07 用户批注：搜索框 / 筛选 / 重置 收成一行；面板本身只留条件 chips。
  const filterPanel = (
    <section className="mt-1.5 space-y-1.5 rounded-xl bg-white px-2 pb-2 pt-1.5 shadow-sm" data-testid="market-filters">
      <div className="flex flex-wrap items-center gap-1" data-testid="market-filter-natures">
        <span className="w-7 shrink-0 text-[9px] text-slate-400">性格</span>
        {natures.map((value) =>
          chip(
            value,
            filters.natures.includes(value),
            () => toggleFilter('natures', value),
            `market-nature-${value}`,
          ),
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1" data-testid="market-filter-bodies">
        <span className="w-7 shrink-0 text-[9px] text-slate-400">体型</span>
        {BODY_OPTIONS.map((value) =>
          chip(
            value,
            filters.bodies.includes(value),
            () => toggleFilter('bodies', value),
            `market-body-${value}`,
          ),
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1" data-testid="market-filter-voices">
        <span className="w-7 shrink-0 text-[9px] text-slate-400">声音</span>
        {VOICE_OPTIONS.map((value) =>
          chip(
            value,
            filters.voices.includes(value),
            () => toggleFilter('voices', value),
            `market-voice-${value}`,
          ),
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1" data-testid="market-filter-price">
        <span className="w-7 shrink-0 text-[9px] text-slate-400">价格</span>
        <input
          type="number"
          min={PRICE_MIN}
          max={PRICE_MAX}
          inputMode="numeric"
          aria-label="最低价格"
          data-testid="market-price-min"
          value={filters.minPrice}
          onChange={(event) => setFilters((current) => ({ ...current, minPrice: event.target.value }))}
          className="min-h-[26px] w-14 rounded border border-slate-200 px-1 text-[10.5px] tabular-nums"
        />
        <span className="text-[10px] text-slate-400">–</span>
        <input
          type="number"
          min={PRICE_MIN}
          max={PRICE_MAX}
          inputMode="numeric"
          aria-label="最高价格"
          data-testid="market-price-max"
          value={filters.maxPrice}
          onChange={(event) => setFilters((current) => ({ ...current, maxPrice: event.target.value }))}
          className="min-h-[26px] w-14 rounded border border-slate-200 px-1 text-[10.5px] tabular-nums"
        />
        <span className="text-[10px] text-slate-400">积分</span>
      </div>
    </section>
  );

  const sheetTitle =
    sheet?.kind === 'buy'
      ? '确认购买'
      : sheet?.kind === 'price'
        ? sheet.current == null
          ? '定价上架'
          : '修改价格'
        : '';
  const sheetOkText =
    sheet?.kind === 'buy'
      ? '确认购买'
      : sheet?.kind === 'price'
        ? sheet.current == null
          ? '定价'
          : '保存'
        : '';

  return (
    <section
      className={embedded ? 'flex min-w-0 flex-col' : CARD}
      data-testid="market-page"
      data-embedded={embedded ? 'true' : undefined}
    >
      {embedded ? null : (
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-semibold leading-6 text-slate-900">集市</h2>
            <p className="text-[11px] leading-4 text-slate-500">全服 · 不分组 · 只做上架与购买</p>
          </div>
        </div>
      )}
      {/* 2026-12-07 用户批注：可用 / 冻结 / 签到 / 我的挂单 / 我的订单 收成一行；
          两组互换位置：入口在左，余额+签到贴右边缘。 */}
      <div className={embedded ? 'flex items-center gap-1.5' : 'mt-1 flex items-center gap-1.5'}>
        {embedded && tab === 'browse' ? (
          <div className="flex min-w-0 items-center gap-1" data-testid="market-entries">
            <button
              type="button"
              data-testid="market-entry-mine"
              onClick={() => {
                setEntryOverlay('mine');
                setError('');
                setNotice('');
              }}
              className="min-h-[28px] shrink-0 rounded-md border border-slate-200 bg-white px-1.5 text-[10.5px] text-slate-600"
            >
              我的挂单<span className="ml-0.5 tabular-nums text-emerald-700">{myListings.length}</span>
            </button>
            <button
              type="button"
              data-testid="market-entry-orders"
              onClick={() => {
                setEntryOverlay('orders');
                setError('');
                setNotice('');
              }}
              className="min-h-[28px] shrink-0 rounded-md border border-slate-200 bg-white px-1.5 text-[10.5px] text-slate-600"
            >
              我的订单<span className="ml-0.5 tabular-nums text-emerald-700">{myOrders.length}</span>
            </button>
          </div>
        ) : null}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <span
            data-testid="market-balance"
            data-tour="market-balance"
            className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10.5px] tabular-nums text-emerald-700"
          >
            {`可用 ${available} · 冻结 ${frozen}`}
          </span>
          <Button
            size="sm"
            variant={signed ? 'secondary' : 'primary'}
            data-testid="market-signin"
            className="shrink-0 px-1.5 text-[11px]"
            disabled={signed}
            onClick={() => run(() => signInToday(data, me, now), `已签到：+${SIGN_IN_POINTS} 分`)}
          >
            {signed ? '今日已签' : `签到 +${SIGN_IN_POINTS}`}
          </Button>
        </div>
      </div>

      {embedded ? (
        tab === 'browse' ? null : (
          <div className="mt-2 flex items-center gap-1">
            <Button
              size="sm"
              variant="text"
              data-testid="market-back-browse"
              onClick={() => {
                setTab('browse');
                setError('');
                setNotice('');
              }}
            >
              ‹ 集市
            </Button>
            <strong className="text-sm font-semibold text-slate-900">
              {tab === 'mine' ? '我的挂单' : '我的订单'}
            </strong>
          </div>
        )
      ) : (
        <div className="mt-2 flex gap-1.5" role="tablist" aria-label="集市分区">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              data-testid={item.testId}
              onClick={() => {
                setTab(item.id);
                setError('');
                setNotice('');
              }}
              className={`min-h-[30px] flex-1 rounded-lg border px-1 text-[12px] ${
                tab === item.id
                  ? 'border-emerald-200 bg-emerald-50 font-semibold text-emerald-700'
                  : 'border-transparent bg-slate-100 text-slate-500'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {tab === 'browse' ? (
        <div className="mt-2 space-y-1.5" data-testid="market-browse-filters">
          {/* 2026-12-07 用户批注：搜索框 / 筛选 / 重置 收成一行。 */}
          <div className="flex items-center gap-1.5" data-testid="market-search-row">
            <SearchField
              label="搜索蛋名"
              value={filters.query}
              onValueChange={(query) => setFilters((current) => ({ ...current, query }))}
              placeholder="搜索蛋名"
              testId="market-search"
              className="min-w-0 flex-1 [&_input]:text-left"
            />
            <button
              type="button"
              aria-expanded={filtersOpen}
              data-testid="market-filters-toggle"
              onClick={() => setFiltersOpen(!filtersOpen)}
              className="min-h-[28px] shrink-0 whitespace-nowrap rounded-md border border-slate-200 bg-white px-1.5 text-[10.5px] font-medium text-emerald-700"
            >
              {`筛选${selectedFilterCount > 0 ? `（${selectedFilterCount}）` : ''}`}
              <span aria-hidden="true" className="ml-1 text-[10px] text-slate-400">{filtersOpen ? '▲' : '▼'}</span>
            </button>
            <button
              type="button"
              data-testid="market-filters-reset"
              onClick={() => setFilters(emptyFilters())}
              className="min-h-[28px] shrink-0 rounded-md border border-slate-200 bg-white px-1.5 text-[10.5px] text-slate-600"
            >
              重置
            </button>
          </div>
          {filtersOpen ? filterPanel : null}
          <div className="flex items-center gap-1" data-testid="market-sort">
            <span className="shrink-0 text-[9px] text-slate-400">排序</span>
            {SORTS.map((item) => chip(item.label, sort === item.id, () => setSort(item.id), item.testId))}
            <div
              className="ml-auto flex shrink-0 items-center gap-0.5 rounded-lg bg-slate-100 p-0.5"
              data-testid="market-sort-order"
              role="group"
              aria-label="排序方向"
            >
              {([['asc', '正序', 'market-sort-asc'], ['desc', '倒序', 'market-sort-desc']] as const).map(
                ([value, label, testId]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={order === value}
                    data-testid={testId}
                    onClick={() => setOrder(value)}
                    className={`flex min-h-6 min-w-0 items-center justify-center rounded-md px-1.5 text-[10.5px] ${
                      order === value
                        ? 'bg-white font-semibold text-emerald-700 shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    {label}
                  </button>
                ),
              )}
            </div>
          </div>
        </div>
      ) : null}

      {error && !sheet ? (
        <p role="alert" className="mt-2 text-xs text-rose-600">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="mt-2 text-xs text-emerald-700">
          {notice}
        </p>
      ) : null}
      <div className="mt-2">{tab === 'browse' ? browsePanel : tab === 'mine' ? minePanel : ordersPanel}</div>

      {sheet ? (
        <ModalSurface
          open
          title={sheetTitle}
          placement="sheet"
          onClose={() => setSheet(null)}
          footer={
            <div className="flex w-full gap-2">
              <Button size="sm" variant="secondary" className="flex-1" onClick={() => setSheet(null)}>
                取消
              </Button>
              <Button size="sm" className="flex-1" data-testid="market-sheet-ok" disabled={busy} onClick={confirmSheet}>
                {sheetOkText}
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-2 p-3">
            {sheet.kind === 'buy' ? (
              <p className="text-[11px] text-slate-500">{`${sheet.name} · ${sheet.sellerName}`}</p>
            ) : (
              <p className="text-[11px] text-slate-500">{`${nameOf(sheet.egg.eggGameId)} · ${sheet.egg.body} · ${sheet.egg.voice}`}</p>
            )}
            {sheet.kind === 'price' && sheet.current != null ? (
              <p className="text-[11px] text-slate-500">改了立刻生效；已有人下单后不能改。</p>
            ) : null}
            <label className="flex items-center gap-2">
              <span className="shrink-0 text-[11px] text-slate-600">价格</span>
              <input
                type="number"
                min={PRICE_MIN}
                max={PRICE_MAX}
                inputMode="numeric"
                aria-label="价格"
                data-testid="market-price-input"
                value={sheet.kind === 'buy' ? String(sheet.price) : price}
                readOnly={sheet.kind === 'buy'}
                onChange={(event) => setPriceText(event.target.value)}
                className="min-h-[34px] flex-1 rounded-lg border border-slate-200 px-2 text-sm tabular-nums text-slate-700 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-100"
              />
              <span className="shrink-0 text-[10px] text-slate-400">积分</span>
            </label>
            {sheet.kind === 'price' && sheet.current == null ? (
              <p className="text-[10px] text-slate-500">1~999；定价后这颗蛋会立刻出现在集市。</p>
            ) : null}
            {sheet.kind === 'buy' ? (
              <p className="text-[10px] text-slate-500">{`下单后冻结 ${sheet.price} 分；卖家 48 小时内未交付会自动退回。`}</p>
            ) : null}
            {error ? (
              <p role="alert" className="text-xs text-rose-600">
                {error}
              </p>
            ) : null}
          </div>
        </ModalSurface>
      ) : null}

      {entryOverlay ? (
        <ModalSurface
          open
          title={entryOverlay === 'mine' ? '我的挂单' : '我的订单'}
          testId="market-entries-overlay"
          size="lg"
          onClose={() => setEntryOverlay(null)}
        >
          <div className="p-3">{entryOverlay === 'mine' ? minePanel : ordersPanel}</div>
        </ModalSurface>
      ) : null}
    </section>
  );
}
