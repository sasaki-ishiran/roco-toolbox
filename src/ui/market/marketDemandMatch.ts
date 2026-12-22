import type { MarketListing } from '../../api/market';
import type { EggDemand } from '../../shared/eggMatching';
import type { MarketIntent } from './marketIntent';

/**
 * 计划收集「需求卡 → 集市匹配」纯函数（T-20261223-01 · 方案 §4.1① / AC-05）。
 *
 * 口径：
 * - 只算 `status === 'active'` 且不是当前账号（me）自己的挂单；
 * - 条件只来自需求卡已有字段：物种 eggGameId、性格 natures、体型 body、声音 voice、绿窝 greenNest；
 *   需求没设的条件不限；挂单快照缺字段 / 类型不符时，命中已设条件即不匹配（宁少不误报）；
 * - 物种条件用整数 eggGameId 精确比对；交给集市的 intent 用 `String(eggGameId)`（数值字符串），
 *   因为图鉴显示名不唯一（同名不同 gameId），按名匹配会多计；
 * - 体型 / 声音沿用 `shared/eggMatching.ts#canMatchDemand` 的兼容档位（大块头↔满体重、
 *   小不点↔零体重、婉转声↔+100、粗嗓门↔-100），并把可接受的原始值整体展开进 intent，
 *   保证候选集合与集市筛选结果一致；
 * - 本模块只读不写，不发起网络请求。
 */
export interface MarketDemand {
  eggGameId?: number;
  natures?: readonly string[];
  body?: string;
  voice?: string;
  greenNest?: boolean;
}

export type AnyMarketDemand = MarketDemand | EggDemand;

export interface DemandMatchOptions {
  /** 当前登录账号：自己的上架不计入可买候选。 */
  me?: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function demandEggGameId(demand: AnyMarketDemand): number | null {
  const value = demand.eggGameId;
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function demandNaturesOf(demand: AnyMarketDemand): string[] {
  const raw: unknown = demand.natures;
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((value): value is string => typeof value === 'string' && value.length > 0))];
}

/** 该体型需求可接受的挂单原始值（与 canMatchDemand 的兼容档位一致）。 */
export function demandBodyValues(body: unknown): string[] {
  if (typeof body !== 'string' || body === '') return [];
  if (body === '大块头') return ['大块头', '满体重'];
  if (body === '小不点') return ['小不点', '零体重'];
  return [body];
}

/** 该声音需求可接受的挂单原始值（与 canMatchDemand 的兼容档位一致）。 */
export function demandVoiceValues(voice: unknown): string[] {
  if (typeof voice !== 'string' || voice === '') return [];
  if (voice === '婉转声') return ['婉转声', '+100'];
  if (voice === '粗嗓门') return ['粗嗓门', '-100'];
  return [voice];
}

/** 单张挂单是否命中需求（只看 active、排除自己的上架、逐项校验快照字段）。 */
export function matchesDemandListing(
  listing: MarketListing,
  demand: AnyMarketDemand,
  opts: DemandMatchOptions = {},
): boolean {
  if (!listing || listing.status !== 'active') return false;
  const me = opts.me;
  if (me != null && listing.accountId === me) return false;
  const snapshot = listing.eggSnapshot;
  if (!isRecord(snapshot)) return false;

  const eggGameId = demandEggGameId(demand);
  if (eggGameId != null) {
    if (typeof snapshot.eggGameId !== 'number' || snapshot.eggGameId !== eggGameId) return false;
  }

  const natures = demandNaturesOf(demand);
  if (natures.length > 0) {
    if (typeof snapshot.nature !== 'string' || !natures.includes(snapshot.nature)) return false;
  }

  const bodies = demandBodyValues(demand.body);
  if (bodies.length > 0) {
    if (typeof snapshot.body !== 'string' || !bodies.includes(snapshot.body)) return false;
  }

  const voices = demandVoiceValues(demand.voice);
  if (voices.length > 0) {
    if (typeof snapshot.voice !== 'string' || !voices.includes(snapshot.voice)) return false;
  }

  if (demand.greenNest === true && snapshot.greenNest !== true) return false;
  return true;
}

/** 在售候选中符合需求的挂单（保持输入顺序；不修改输入）。 */
export function demandToListings(
  listings: readonly MarketListing[],
  demand: AnyMarketDemand,
  me: string,
): MarketListing[] {
  if (!Array.isArray(listings)) return [];
  return listings.filter((listing) => matchesDemandListing(listing, demand, { me }));
}

/** 命中数量（卡片摘要用）。 */
export function countDemandListings(
  listings: readonly MarketListing[],
  demand: AnyMarketDemand,
  me: string,
): number {
  return demandToListings(listings, demand, me).length;
}

/**
 * 需求 → 集市一次性意图。`replace: true` 让集市先清空其它筛选再应用，保证结果集合等于卡片计数；
 * 物种传数值字符串（`MarketFilters.species` / 买方模型按 `String(eggGameId)` 比较）。
 */
export function demandToMarketIntent(demand: AnyMarketDemand): MarketIntent {
  const eggGameId = demandEggGameId(demand);
  const natures = demandNaturesOf(demand);
  const bodies = demandBodyValues(demand.body);
  const voices = demandVoiceValues(demand.voice);
  return {
    ...(eggGameId != null ? { species: [String(eggGameId)] } : {}),
    natures,
    bodies,
    voices,
    ...(demand.greenNest === true ? { greenNest: true } : {}),
    activeOnly: true,
    replace: true,
  };
}
