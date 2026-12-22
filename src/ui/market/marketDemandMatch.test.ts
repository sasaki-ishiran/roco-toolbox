import { describe, expect, test } from 'vitest';
import type { MarketListing } from '../../api/market';
import { serverEggOf } from './marketServerModel';
import {
  buildBuyerRows,
  emptyBuyerFilters,
  matchesBuyerFilters,
  type BuyerFilters,
} from './marketBuyerModel';
import type { MarketData } from './marketModel';
import {
  demandBodyValues,
  demandToMarketIntent,
  demandToListings,
  demandVoiceValues,
  matchesDemandListing,
  type MarketDemand,
} from './marketDemandMatch';

const ME = 'me';
const OTHER = 'seller-other';

const snapshotOf = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  eggGameId: 3103, // 布是石
  nature: '固执',
  body: '大块头',
  voice: '婉转声',
  greenNest: true,
  labelSource: 'manual',
  kind: 'ordinary',
  ...over,
});

const listingOf = (
  id: string,
  snapshot: unknown = snapshotOf(),
  over: Partial<MarketListing> = {},
): MarketListing => ({
  id,
  accountId: OTHER,
  eggKey: `egg-${id}`,
  eggSnapshot: snapshot,
  price: 50,
  status: 'active',
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  sellerName: '别的卖家',
  ...over,
});

const ids = (listings: readonly MarketListing[]): string[] => listings.map((listing) => listing.id);

const FULL: MarketDemand = {
  eggGameId: 3103,
  natures: ['固执', '保守'],
  body: '大块头',
  voice: '婉转声',
  greenNest: true,
};

const SPECIES_ONLY: MarketDemand = {
  eggGameId: 3103,
  natures: [],
  body: '',
  voice: '',
};

describe('marketDemandMatch · 在售候选过滤', () => {
  test('命中全部条件计 1 只；自己的上架与 ordered/sold/cancelled 不计', () => {
    const listings = [
      listingOf('match'),
      listingOf('mine', snapshotOf(), { accountId: ME }),
      listingOf('ordered', snapshotOf(), { status: 'ordered' }),
      listingOf('sold', snapshotOf(), { status: 'sold' }),
      listingOf('cancelled', snapshotOf(), { status: 'cancelled' }),
    ];
    expect(ids(demandToListings(listings, FULL, ME))).toEqual(['match']);
  });

  test('性格不符不计；需求列多个性格时命中任一即可', () => {
    const listings = [
      listingOf('bold', snapshotOf({ nature: '固执' })),
      listingOf('calm', snapshotOf({ nature: '保守' })),
      listingOf('timid', snapshotOf({ nature: '胆小' })),
    ];
    expect(ids(demandToListings(listings, FULL, ME))).toEqual(['bold', 'calm']);
    expect(ids(demandToListings([listingOf('timid', snapshotOf({ nature: '胆小' }))], SPECIES_ONLY, ME))).toEqual(['timid']);
  });

  test('体型不符不计；兼容档位与 canMatchDemand 一致（大块头↔满体重、小不点↔零体重）', () => {
    const full = [listingOf('max', snapshotOf({ body: '满体重' })), listingOf('zero', snapshotOf({ body: '零体重' }))];
    expect(ids(demandToListings(full, { ...SPECIES_ONLY, body: '大块头' }, ME))).toEqual(['max']);
    expect(ids(demandToListings(full, { ...SPECIES_ONLY, body: '满体重' }, ME))).toEqual(['max']);
    expect(ids(demandToListings(full, { ...SPECIES_ONLY, body: '小不点' }, ME))).toEqual(['zero']);
    expect(ids(demandToListings(full, { ...SPECIES_ONLY, body: '零体重' }, ME))).toEqual(['zero']);
    expect(demandBodyValues('大块头')).toEqual(['大块头', '满体重']);
    expect(demandBodyValues('小不点')).toEqual(['小不点', '零体重']);
    expect(demandBodyValues('')).toEqual([]);
  });

  test('声音不符不计；兼容档位与 canMatchDemand 一致（婉转声↔+100、粗嗓门↔-100）', () => {
    const voices = [
      listingOf('up', snapshotOf({ voice: '+100' })),
      listingOf('down', snapshotOf({ voice: '-100' })),
      listingOf('soft', snapshotOf({ voice: '婉转声' })),
      listingOf('rough', snapshotOf({ voice: '粗嗓门' })),
    ];
    expect(ids(demandToListings(voices, { ...SPECIES_ONLY, voice: '婉转声' }, ME))).toEqual(['up', 'soft']);
    expect(ids(demandToListings(voices, { ...SPECIES_ONLY, voice: '+100' }, ME))).toEqual(['up']);
    expect(ids(demandToListings(voices, { ...SPECIES_ONLY, voice: '粗嗓门' }, ME))).toEqual(['down', 'rough']);
    expect(ids(demandToListings(voices, { ...SPECIES_ONLY, voice: '-100' }, ME))).toEqual(['down']);
    expect(demandVoiceValues('婉转声')).toEqual(['婉转声', '+100']);
    expect(demandVoiceValues('粗嗓门')).toEqual(['粗嗓门', '-100']);
    expect(demandVoiceValues('')).toEqual([]);
  });

  test('绿窝：需求要求时只认快照 greenNest===true；需求没要求时不限', () => {
    const listings = [
      listingOf('green', snapshotOf({ greenNest: true })),
      listingOf('plain', snapshotOf({ greenNest: false })),
      listingOf('missing', snapshotOf({ greenNest: undefined })),
    ];
    expect(ids(demandToListings(listings, FULL, ME))).toEqual(['green']);
    expect(ids(demandToListings(listings, SPECIES_ONLY, ME))).toEqual(['green', 'plain', 'missing']);
  });

  test('物种按 eggGameId 精确比对，同名不同 id 不混计', () => {
    const listings = [
      listingOf('hit', snapshotOf({ eggGameId: 3103 })),
      listingOf('other', snapshotOf({ eggGameId: 3754 })),
    ];
    expect(ids(demandToListings(listings, SPECIES_ONLY, ME))).toEqual(['hit']);
  });

  test('快照字段缺失 / 类型不符不误报', () => {
    const broken: MarketListing[] = [
      listingOf('null', null),
      listingOf('string', 'oops'),
      listingOf('array', [snapshotOf()]),
      listingOf('empty', {}),
      listingOf('no-nature', snapshotOf({ nature: undefined })),
      listingOf('nature-number', snapshotOf({ nature: 123 })),
      listingOf('no-body', snapshotOf({ body: undefined })),
      listingOf('body-null', snapshotOf({ body: null })),
      listingOf('no-voice', snapshotOf({ voice: undefined })),
      listingOf('voice-flag', snapshotOf({ voice: true })),
      listingOf('no-green', snapshotOf({ greenNest: undefined })),
      listingOf('green-string', snapshotOf({ greenNest: 'true' })),
      listingOf('id-string', snapshotOf({ eggGameId: '3103' })),
      listingOf('id-missing', snapshotOf({ eggGameId: undefined })),
    ];
    expect(demandToListings(broken, FULL, ME)).toEqual([]);
    for (const listing of broken) {
      expect(matchesDemandListing(listing, FULL, { me: ME })).toBe(false);
    }
  });

  test('需求未设置的条件不限；只设物种时快照缺其它字段仍可命中', () => {
    const minimal = listingOf('minimal', { eggGameId: 3103 });
    expect(matchesDemandListing(minimal, SPECIES_ONLY, { me: ME })).toBe(true);
    expect(matchesDemandListing(minimal, { eggGameId: 3103 }, { me: ME })).toBe(true);
    expect(matchesDemandListing(minimal, FULL, { me: ME })).toBe(false);
    // 只要求性格时，不要求绿窝/体型/声音字段存在。
    const natureOnly: MarketDemand = { eggGameId: 3103, natures: ['固执'] };
    expect(matchesDemandListing(minimal, natureOnly, { me: ME })).toBe(false);
    expect(matchesDemandListing(listingOf('n', { eggGameId: 3103, nature: '固执' }), natureOnly, { me: ME })).toBe(true);
  });

  test('不修改输入列表与挂单', () => {
    const listings = [listingOf('a'), listingOf('mine', snapshotOf(), { accountId: ME })];
    const frozen = JSON.stringify(listings);
    const result = demandToListings(listings, FULL, ME);
    expect(ids(result)).toEqual(['a']);
    expect(JSON.stringify(listings)).toBe(frozen);
  });
});

describe('marketDemandMatch · demandToMarketIntent 与候选集合一致', () => {
  test('完整需求展开为物种数值字符串 + 兼容档位 + replace', () => {
    expect(demandToMarketIntent(FULL)).toEqual({
      species: ['3103'],
      natures: ['固执', '保守'],
      bodies: ['大块头', '满体重'],
      voices: ['婉转声', '+100'],
      greenNest: true,
      activeOnly: true,
      replace: true,
    });
  });

  test('未设置的条件是空数组 / 不出现绿窝；replace 仍为 true', () => {
    const intent = demandToMarketIntent({ eggGameId: 3103, natures: [], body: '', voice: '' });
    expect(intent).toEqual({
      species: ['3103'],
      natures: [],
      bodies: [],
      voices: [],
      activeOnly: true,
      replace: true,
    });
    expect('greenNest' in intent).toBe(false);
  });

  test('性格 / 体型 / 声音 / 绿窝：intent 经现有 matchesBuyerFilters 筛出的行集合与候选一致', () => {
    const listings: MarketListing[] = [
      listingOf('hit-soft', snapshotOf({ voice: '婉转声' })),
      listingOf('hit-db', snapshotOf({ voice: '+100' })),
      listingOf('hit-max', snapshotOf({ body: '满体重' })),
      listingOf('hit-calm-green-db', snapshotOf({ nature: '保守', body: '大块头', voice: '+100', greenNest: true })),
      listingOf('miss-nature', snapshotOf({ nature: '胆小' })),
      listingOf('miss-body', snapshotOf({ body: '小不点' })),
      listingOf('miss-voice', snapshotOf({ voice: '粗嗓门' })),
      listingOf('miss-green', snapshotOf({ greenNest: false })),
      listingOf('miss-species', snapshotOf({ eggGameId: 3754 })),
      listingOf('mine', snapshotOf(), { accountId: ME }),
      listingOf('ordered', snapshotOf(), { status: 'ordered' }),
      listingOf('sold', snapshotOf(), { status: 'sold' }),
      listingOf('cancelled', snapshotOf(), { status: 'cancelled' }),
      listingOf('broken', snapshotOf({ body: undefined })),
    ];
    const demand: MarketDemand = {
      eggGameId: 3103,
      natures: ['固执', '保守'],
      body: '大块头',
      voice: '婉转声',
      greenNest: true,
    };
    const candidates = demandToListings(listings, demand, ME);
    const intent = demandToMarketIntent(demand);

    // 与服务端快照 → 买方行 → 现有 matchesBuyerFilters 同一套转换。
    const sellable = listings.filter((listing) => listing.status === 'active' && listing.accountId !== ME);
    const data: MarketData = {
      prices: Object.fromEntries(sellable.map((listing) => [listing.eggKey, { price: listing.price, at: listing.createdAt }])),
      orders: [],
      ledger: [],
    };
    const eggs = sellable.map((listing) => serverEggOf(listing)).filter((egg): egg is NonNullable<typeof egg> => egg != null);
    const rows = buildBuyerRows(data, eggs, ME);
    expect(rows.every((row) => row.status === 'active')).toBe(true);

    const filters: BuyerFilters = {
      ...emptyBuyerFilters(),
      species: [...(intent.species ?? [])],
      natures: [...(intent.natures ?? [])],
      bodies: [...(intent.bodies ?? [])],
      voices: [...(intent.voices ?? [])],
      green: intent.greenNest === true,
    };
    // 同一份 intent 喂给集市买方模型（物种按 eggGameId 数值字符串精确比较）。
    const marketRows = rows.filter((row) => matchesBuyerFilters(row, filters, '', null));

    expect(marketRows.map((row) => row.id).sort()).toEqual(ids(candidates).map((id) => `egg-${id}`).sort());
    // 具体命中：两种声音档 + 满体重 + 保守/绿窝都算；不符项与自己的/非 active/缺字段都不算。
    expect(ids(candidates).sort()).toEqual(['hit-calm-green-db', 'hit-db', 'hit-max', 'hit-soft']);
  });

  test('空条件需求的 intent 与候选一致（只按物种）', () => {
    const listings = [
      listingOf('a', snapshotOf({ nature: '胆小', body: '小不点', voice: '粗嗓门', greenNest: false })),
      listingOf('b', snapshotOf()),
      listingOf('other', snapshotOf({ eggGameId: 3754 })),
      listingOf('mine', snapshotOf(), { accountId: ME }),
    ];
    const demand: MarketDemand = { eggGameId: 3103, natures: [], body: '', voice: '' };
    const candidates = demandToListings(listings, demand, ME);
    expect(ids(candidates)).toEqual(['a', 'b']);
    const intent = demandToMarketIntent(demand);
    expect(intent.species).toEqual(['3103']);
    expect(intent.natures).toEqual([]);
    expect(intent.bodies).toEqual([]);
    expect(intent.voices).toEqual([]);
    expect(intent.replace).toBe(true);
  });
});
