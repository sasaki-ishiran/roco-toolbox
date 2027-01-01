import { useMemo } from 'react';
import {
  addMarketOrderNote,
  cancelMarketOrder,
  confirmMarketOrder,
  createMarketListing,
  createMarketOrder,
  deleteMarketListing,
  openMarketDispute,
  rateMarketOrder,
  shipMarketOrder,
  signInMarketPoints,
  updateMarketListing,
  updateMarketListingPrice,
  updateSellerStatus,
} from '../../api/market';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { MarketPage, type MarketActions } from './MarketPage';
import { clearPrice } from './marketActions';
import { marketStore } from './marketStore';
import { mergeServerEggs, serverMarketData } from './marketServerModel';
import { refreshServerMarket, useServerMarket } from './serverMarketStore';

/**
 * 集市内容（2026-12-06 入口改版后；2026-12-08 接服务端）。
 *
 * 已登录且有服务端快照：列表 / 订单 / 积分 / 流水都读同一份 `serverMarketStore`；
 * 未登录 / 401 / 首次加载失败：回退本地 `marketStore` 演示数据，页面不空。
 * 所有动作走 `/api/market/*`、`/api/points/*`，成功后刷新共享快照。
 */
export function MarketPane({
  eggs,
  me,
  busy,
  initialTab,
  tab,
  onTabChange,
  onToggleListed,
  onOpenEggDetail,
  sideCollapsed = false,
  shelfV4 = false,
  buyerP1 = true,
  onGoOrders,
  onGoStock,
}: {
  eggs: readonly WorkflowEgg[];
  me: string;
  busy: boolean;
  /** 从「我的」页的货架 / 订单入口进来时落地到对应视图（2026-12-07）。 */
  initialTab?: 'browse' | 'mine' | 'orders';
  /** 受控二级视图（换蛋页切子视图时不重建本组件，保留筛选 / 搜索状态）。 */
  tab?: 'browse' | 'mine' | 'orders';
  onTabChange?: (tab: 'browse' | 'mine' | 'orders') => void;
  onToggleListed: (eggId: string, listed: boolean) => Promise<void>;
  onOpenEggDetail?: (egg: WorkflowEgg) => void;
  /** 换蛋页横屏：蛋卡上方控件已移进右侧筛选列，由外层的「收起筛选」统一收起。 */
  sideCollapsed?: boolean;
  /** 换蛋 → 货架 v4（在售货架 / 备货仓库 / 蛋详情居中弹窗）。 */
  shelfV4?: boolean;
  /** 集市买方体验 P1（2026-12-21，T-20261220-18）：真实 App 默认启用。 */
  buyerP1?: boolean;
  onGoOrders?: () => void;
  onGoStock?: () => void;
}) {
  const local = marketStore.use();
  const server = useServerMarket(me || null);
  const serverMode = Boolean(me) && server.loaded && server.status === 'ready';

  const data = useMemo(
    () => (serverMode ? serverMarketData(server, me) : local),
    [serverMode, server, me, local],
  );
  const mergedEggs = useMemo(
    () => (serverMode ? mergeServerEggs(eggs, server.listings, server.orders) : eggs),
    [serverMode, eggs, server.listings, server.orders],
  );
  const listingIdByEgg = useMemo(
    () => new Map(server.listings.map((listing) => [listing.eggKey, listing.id])),
    [server.listings],
  );

  const actions = useMemo<MarketActions>(() => {
    const after = () => refreshServerMarket(me);
    const listingIdOfEgg = (egg: WorkflowEgg): string => {
      const id = listingIdByEgg.get(egg.id);
      if (!id) throw new Error('这个蛋还没有上架，请刷新后重试');
      return id;
    };
    return {
      list: async (egg, price, options) => {
        const kind = options?.kind ?? 'points';
        await createMarketListing({
          eggKey: egg.id,
          eggSnapshot: egg,
          price: kind === 'free' ? 0 : price,
          kind,
          ...(options?.note !== undefined ? { note: options.note } : {}),
        });
        if (!options?.skipRefresh) await after();
      },
      refresh: async () => {
        await after();
      },
      reprice: async (egg, price, note) => {
        const listingId = listingIdOfEgg(egg);
        if (note !== undefined) {
          await updateMarketListing(listingId, { price, note });
        } else {
          await updateMarketListingPrice(listingId, price);
        }
        await after();
      },
      unlist: async (egg) => {
        await deleteMarketListing(listingIdOfEgg(egg));
        // 服务端模式不把快照写回本地；仅本地演示模式清掉本地价格缓存。
        if (!serverMode) marketStore.set(clearPrice(local, egg.id));
        await after();
      },
      buy: async (egg, delivery) => {
        const listing = server.listings.find((item) => item.eggKey === egg.id);
        if (!listing) throw new Error('这个蛋已经不在售，请刷新后重试');
        await createMarketOrder(listing.id, delivery);
        await after();
      },
      cancel: async (orderId) => {
        await cancelMarketOrder(orderId);
        await after();
      },
      ship: async (orderId) => {
        await shipMarketOrder(orderId);
        await after();
      },
      confirm: async (orderId) => {
        await confirmMarketOrder(orderId);
        await after();
      },
      signIn: async () => {
        await signInMarketPoints();
        await after();
      },
      rate: async (orderId, rating, note) => {
        await rateMarketOrder(orderId, { rating, ...(note !== undefined ? { note } : {}) });
        await after();
      },
      dispute: async (orderId, reason, statement) => {
        await openMarketDispute(orderId, { reason, ...(statement !== undefined ? { statement } : {}) });
        await after();
      },
      orderNote: async (orderId, body) => {
        await addMarketOrderNote(orderId, body);
        await after();
      },
      setDeliverable: async (input) => {
        await updateSellerStatus(input);
        await after();
      },
    };
  }, [local, me, listingIdByEgg, server.listings, serverMode]);

  return (
    <MarketPage
      data={data}
      eggs={mergedEggs}
      me={me}
      now={Date.now()}
      busy={busy || (Boolean(me) && server.status === 'loading')}
      embedded
      sideCollapsed={sideCollapsed}
      initialTab={initialTab}
      tab={tab}
      onTabChange={onTabChange}
      shelfV4={shelfV4}
      buyerP1={buyerP1}
      onGoOrders={onGoOrders}
      onGoStock={onGoStock}
      onOpenEggDetail={onOpenEggDetail}
      onChange={(next) => {
        // 服务端模式不把快照（尤其 points / serverMode）写回本地；本地只留演示价格。
        if (!serverMode) marketStore.set(next);
      }}
      onToggleListed={onToggleListed}
      actions={serverMode ? actions : undefined}
      server={{
        loading: Boolean(me) && server.status === 'loading',
        error: server.status === 'error' ? server.error ?? '集市读取失败' : undefined,
        unauthorized: server.status === 'unauthorized',
        onRetry: me ? () => { void refreshServerMarket(me); } : undefined,
      }}
    />
  );
}
