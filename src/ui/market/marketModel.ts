import type { MarketListing, MarketOrder, MarketState } from '../../domain/market';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { eggGroupNames, species } from '../../data/catalog';
import { groupEggStock, type EggGroup, type EggGroupFacts } from '../plan/eggStockGroups';

/**
 * 集市页的展示模型（2026-12-06 第 2 段；2026-12-06 下午改为吃蛋仓真实蛋）。
 *
 * 蛋本身来自蛋仓（`EggMatchingHub` 把同一份 `egg-matching` 的 `state.eggs` 传进来，
 * 与 `EggStockPanel` 同源），这里只把「价格 / 单据 / 账本」拼上去，**不再复制一份蛋**。
 * 「挂出」以蛋仓的 `egg.listed` 为准；价格是本地状态，服务端落地后换成 listing 表。
 */
export interface MarketPrice {
  price: number;
  /** 定价时间（= 上架时间；服务端接单后由 listing.createdAt 提供）。 */
  at: number;
}

export interface MarketData {
  prices: Record<string, MarketPrice>;
  orders: MarketOrder[];
  ledger: MarketState['ledger'];
}

export const emptyMarketData = (): MarketData => ({ prices: {}, orders: [], ledger: [] });

export type MarketSort = 'price' | 'listed' | 'species' | 'number' | 'group';

/** 排序方向：正序 = 各排序键的默认方向（价格低→高、上架新→旧、名称与编号 A→Z）。 */
export type MarketSortOrder = 'asc' | 'desc';

export interface MarketFilters {
  query: string;
  natures: string[];
  bodies: string[];
  voices: string[];
  /** 输入框原值；空串 = 不限。 */
  minPrice: string;
  maxPrice: string;
}

export const emptyFilters = (): MarketFilters => ({
  query: '',
  natures: [],
  bodies: [],
  voices: [],
  minPrice: '',
  maxPrice: '',
});

export const BODY_OPTIONS = ['大块头', '小不点', '满体重', '零体重'] as const;
export const VOICE_OPTIONS = ['婉转声', '粗嗓门', '+100', '-100'] as const;

export const nameOf = (eggGameId: number): string =>
  species.find((entry) => entry.gameId === eggGameId)?.name ?? '未收录精灵';

/** 2026-12-07 用户批注：排序加「编号」「蛋组」。 */
const metaOf = (eggGameId: number) => species.find((entry) => entry.gameId === eggGameId);
/** 图鉴编号（零填充字符串，直接比较即可）；未收录排最后。 */
export const dexNumberOf = (eggGameId: number): string => metaOf(eggGameId)?.number ?? '9999';
/** 蛋组名键：同物种多个蛋组时按字典序拼接，保证排序稳定。 */
export const eggGroupKeyOf = (eggGameId: number): string => {
  const groups = metaOf(eggGameId)?.eggGroups ?? [];
  return [...groups]
    .map((id) => eggGroupNames[id] ?? String(id))
    .sort()
    .join('/');
};

export const listingIdOf = (eggId: string): string => `l-${eggId}`;

export const priceOf = (data: MarketData, eggId: string): MarketPrice | undefined =>
  data.prices[eggId];

const orderOfListing = (data: MarketData, listingId: string): MarketOrder | undefined =>
  data.orders.find(
    (order) =>
      order.listingId === listingId && (order.status === 'placed' || order.status === 'delivered'),
  );

/** 这颗蛋有没有在途订单（决定改价 / 下架按钮是否禁用）。 */
export const activeOrderForEgg = (data: MarketData, eggId: string): MarketOrder | undefined =>
  orderOfListing(data, listingIdOf(eggId));

/** 已经成交（不再出现在集市）。 */
export const isSold = (data: MarketData, eggId: string): boolean =>
  data.orders.some(
    (order) => order.listingId === listingIdOf(eggId) && order.status === 'done',
  );

/** 余额 / 签到只用到账本与单据，不需要挂单。 */
export const stateOf = (data: MarketData): MarketState => ({
  listings: [],
  orders: data.orders,
  ledger: data.ledger,
});

/**
 * 把「蛋仓里挂出且已定价的蛋」投影成领域层的 listings，钱规则仍走 `domain/market`。
 * 投影只读：`placeOrder` 收到的下一份 state 只取回 orders / ledger。
 */
export function stateWithListings(data: MarketData, eggs: readonly WorkflowEgg[]): MarketState {
  const listings: MarketListing[] = [];
  for (const egg of eggs) {
    const priced = priceOf(data, egg.id);
    if (!egg.listed || !priced) continue;
    const id = listingIdOf(egg.id);
    const sold = data.orders.some((order) => order.listingId === id && order.status === 'done');    listings.push({
      id,
      eggId: egg.id,
      sellerAccountId: egg.accountId,
      price: priced.price,
      status: sold ? 'sold' : 'active',
      createdAt: priced.at,
      updatedAt: priced.at,
    });
  }
  return { listings, orders: data.orders, ledger: data.ledger };
}

export interface MarketRow {
  egg: WorkflowEgg;
  price?: number;
  listedAt?: number;
  /** 有在途订单：不能改价、不能下架；买家也买不了。 */
  ordered: boolean;
  own: boolean;
  sellerName: string;
}

/**
 * 集市蛋卡片的展示模型（2026-12-06 卡片移植）。
 *
 * 蛋本身仍是蛋仓的 `WorkflowEgg`（同源、不复制一份蛋）；卡片只多解释三样东西：
 * - 亲本：领域层 `parents` 是 `EggParentInfo` 对象，卡面与亲本弹窗只要「母 / 父」两行名字；
 * - 蛋高 / 蛋重：领域层本来就有可选的 `heightCm` / `weightGrams`，缺就是没采集到；
 * - 声音分贝：领域层只有档位字符串（婉转声 / 粗嗓门），分贝由调用方按 `eggDetails` 补。
 *
 * 「缺」是正常状态：卡面缺数据写「—」，两个亲本名字都缺就不渲染「查看亲本」。
 */
export interface MarketEggParents {
  mother?: string;
  father?: string;
}

/** 卡面额外展示数据（目前只有分贝）。 */
export interface MarketEggDetail {
  voiceDb?: number;
}

export type MarketEgg = Omit<WorkflowEgg, 'parents'> & {
  /** 蛋高（厘米）；缺 = 未采集到。 */
  heightCm?: number;
  /** 蛋重（克）；缺 = 未采集到。 */
  weightGrams?: number;
  /** 亲本显示名；两项都缺 = 没有亲本数据。 */
  parents?: MarketEggParents;
  /** 声音分贝；缺 = 未知（档位仍在 `voice`）。 */
  voiceDb?: number;
};

/** 领域蛋 → 卡面蛋：只换 `parents` 的表示，不编造缺的数据。 */
export function marketEggOf(egg: WorkflowEgg, detail?: MarketEggDetail): MarketEgg {
  const { parents: domainParents, ...rest } = egg;
  const mother = domainParents?.mother?.name?.trim() || undefined;
  const father = domainParents?.fathers?.[0]?.name?.trim() || undefined;
  const voiceDb = detail?.voiceDb;
  return {
    ...rest,
    ...(mother || father
      ? { parents: { ...(mother ? { mother } : {}), ...(father ? { father } : {}) } }
      : {}),
    ...(typeof voiceDb === 'number' && Number.isFinite(voiceDb) ? { voiceDb } : {}),
  };
}

/** 有亲本数据才出「查看亲本」：两个名字都缺 = 没有。 */
export const hasParents = (egg: MarketEgg): boolean =>
  Boolean(egg.parents?.mother || egg.parents?.father);

export interface MarketGroup {
  group: EggGroup;
  rowById: Map<string, MarketRow>;
  /** 同物种「全部挂出」的颗数（未筛选），给 ×N/M 用。 */
  total: number;
}

export function sellerNameOf(egg: WorkflowEgg, me: string): string {
  if (egg.accountId === me) return '我';
  return egg.accountName || egg.gameAccountKey || '对方账号';
}

const rowOf = (egg: WorkflowEgg, data: MarketData, me: string): MarketRow => {
  const priced = priceOf(data, egg.id);
  return {
    egg,
    price: priced?.price,
    listedAt: priced?.at,
    ordered: Boolean(activeOrderForEgg(data, egg.id)),
    own: egg.accountId === me,
    sellerName: sellerNameOf(egg, me),
  };
};

const groupFacts: EggGroupFacts = {
  natureText: (egg) => egg.nature,
  isGreenNest: (egg) => egg.greenNest === true,
  isSelfProduced: () => false,
  isAnnotated: () => true,
  isSpecial: (egg) => egg.kind !== undefined && egg.kind !== 'ordinary',
};

const numberOrNull = (value: string): number | null => {
  if (value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

/** 蛋仓里所有「挂出且未换出」的蛋：集市 / 我的挂单的唯一来源。 */
export const listedEggs = (eggs: readonly WorkflowEgg[]): WorkflowEgg[] =>
  eggs.filter((egg) => egg.listed && egg.status !== 'transferred');

/** 筛选只作用于展开后的行（2026-12-06 用户口径）。 */
export function matchesFilters(egg: WorkflowEgg, data: MarketData, filters: MarketFilters): boolean {
  if (filters.query && !nameOf(egg.eggGameId).includes(filters.query)) return false;
  if (filters.natures.length > 0 && !filters.natures.includes(egg.nature)) return false;
  if (filters.bodies.length > 0 && !filters.bodies.includes(egg.body)) return false;
  if (filters.voices.length > 0 && !filters.voices.includes(egg.voice)) return false;
  const min = numberOrNull(filters.minPrice);
  const max = numberOrNull(filters.maxPrice);
  if (min != null || max != null) {
    const priced = priceOf(data, egg.id);
    if (!priced) return false;
    if (min != null && priced.price < min) return false;
    if (max != null && priced.price > max) return false;
  }
  return true;
}

/** 聚合卡里出现的性格（按实际在售的蛋收窄，避免一堆用不上的选项）。 */
export function natureOptions(eggs: readonly WorkflowEgg[]): string[] {
  const values = new Set(
    listedEggs(eggs)
      .map((egg) => egg.nature)
      .filter(Boolean),
  );
  return [...values].sort((a, b) => a.localeCompare(b, 'zh'));
}

const rowsOfGroup = (group: EggGroup, data: MarketData, me: string): Map<string, MarketRow> =>
  new Map(group.items.map((item) => [item.egg.id, rowOf(item.egg, data, me)] as const));

const minPriceOf = (group: MarketGroup): number => {
  const values = [...group.rowById.values()]
    .map((row) => row.price)
    .filter((price): price is number => price != null);
  return values.length > 0 ? Math.min(...values) : Number.POSITIVE_INFINITY;
};

const latestListedAt = (group: MarketGroup): number =>
  [...group.rowById.values()].reduce((max, row) => Math.max(max, row.listedAt ?? 0), 0);

/** 集市列表：挂出的蛋 → 筛掉未挂出 / 命中的；再按蛋仓口径聚合成 ×N 卡。 */
export function browseGroups(
  data: MarketData,
  eggs: readonly WorkflowEgg[],
  me: string,
  filters: MarketFilters,
  sort: MarketSort,
  order: MarketSortOrder = 'asc',
): MarketGroup[] {
  const all = listedEggs(eggs).filter((egg) => !isSold(data, egg.id));
  const filtered = all.filter((egg) => matchesFilters(egg, data, filters));
  if (filtered.length === 0) return [];

  const totalBySpecies = new Map<number, number>();
  for (const egg of all) {
    totalBySpecies.set(egg.eggGameId, (totalBySpecies.get(egg.eggGameId) ?? 0) + 1);
  }

  const groups = groupEggStock(filtered, groupFacts).map((group) => ({
    group,
    rowById: rowsOfGroup(group, data, me),
    total: group.key.startsWith('special:')
      ? 1
      : (totalBySpecies.get(group.eggGameId) ?? group.count),
  }));

  return groups.sort((a, b) => {
    const base = sort === 'price'
      ? minPriceOf(a) - minPriceOf(b)
      : sort === 'listed'
        ? latestListedAt(b) - latestListedAt(a)
        : sort === 'number'
          ? dexNumberOf(a.group.eggGameId).localeCompare(dexNumberOf(b.group.eggGameId))
          : sort === 'group'
            ? eggGroupKeyOf(a.group.eggGameId).localeCompare(eggGroupKeyOf(b.group.eggGameId), 'zh')
            : nameOf(a.group.eggGameId).localeCompare(nameOf(b.group.eggGameId), 'zh');
    return order === 'desc' ? -base : base;
  });
}

/** 展开面板里的行：价格升序 / 最新定价优先 / 同物种按性格。 */
export function sortRows(
  rows: readonly MarketRow[],
  sort: MarketSort,
  order: MarketSortOrder = 'asc',
): MarketRow[] {
  const copy = [...rows];
  const sorted = copy.sort((a, b) => {
    if (sort === 'price') {
      return (a.price ?? Number.POSITIVE_INFINITY) - (b.price ?? Number.POSITIVE_INFINITY);
    }
    if (sort === 'listed') return (b.listedAt ?? 0) - (a.listedAt ?? 0);
    if (sort === 'number') return dexNumberOf(a.egg.eggGameId).localeCompare(dexNumberOf(b.egg.eggGameId));
    if (sort === 'group') {
      return eggGroupKeyOf(a.egg.eggGameId).localeCompare(eggGroupKeyOf(b.egg.eggGameId), 'zh');
    }
    return (
      nameOf(a.egg.eggGameId).localeCompare(nameOf(b.egg.eggGameId), 'zh') ||
      a.egg.nature.localeCompare(b.egg.nature, 'zh')
    );
  });
  return order === 'desc' ? sorted.reverse() : sorted;
}

/** 我的挂单：本账号挂出的蛋（含待定价）。 */
export function myListingRows(
  data: MarketData,
  eggs: readonly WorkflowEgg[],
  me: string,
): MarketRow[] {
  return listedEggs(eggs)
    .filter((egg) => egg.accountId === me)
    .map((egg) => rowOf(egg, data, me))
    .sort((a, b) => (b.listedAt ?? 0) - (a.listedAt ?? 0));
}

export interface MyOrderRow {
  order: MarketOrder;
  egg?: WorkflowEgg;
  sellerName: string;
}

export function myOrderRows(
  data: MarketData,
  eggs: readonly WorkflowEgg[],
  me: string,
): MyOrderRow[] {
  const byId = new Map(eggs.map((egg) => [egg.id, egg] as const));
  return data.orders
    .filter((order) => order.buyerAccountId === me)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((order) => {
      const egg = byId.get(order.eggId);
      return {
        order,
        egg,
        sellerName: egg ? sellerNameOf(egg, me) : '对方账号',
      };
    });
}

/** 挂单状态文案（集市展开行 / 我的挂单共用）。 */
export function listingStatusText(data: MarketData, egg: WorkflowEgg): string {
  const order = activeOrderForEgg(data, egg.id);
  if (order) return '已被下单';
  if (isSold(data, egg.id)) return '已售出';
  return priceOf(data, egg.id) ? '在售' : '待定价';
}

/** 订单状态文案（我的订单）。 */
export function orderStatusText(order: MarketOrder): string {
  switch (order.status) {
    case 'placed':
      return '已下单，等卖家交付';
    case 'delivered':
      return '卖家已交付，等确认';
    case 'done':
      return '已完成';
    case 'cancelled':
      return '已撤单';
  }
}
