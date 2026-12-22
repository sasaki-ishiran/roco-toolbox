import { describe, expect, test } from 'vitest';
import type { MarketOrder } from '../../domain/market';
import {
  EMPTY_SELLER_STATS,
  orderProgressOf,
  orderTodoCounts,
  priceReferenceText,
  readDeliveryDraft,
  saveDeliveryDraft,
  sellerTrustText,
  validateDeliveryDraft,
} from './marketUpgradeModel';

const NOW = Date.UTC(2026, 11, 23, 0, 0, 0);
const HOUR = 3_600_000;

const order = (overrides: Partial<MarketOrder> = {}): MarketOrder => ({
  id: 'o1',
  listingId: 'l1',
  eggId: 'e1',
  sellerAccountId: 'seller',
  buyerAccountId: 'buyer',
  price: 30,
  status: 'placed',
  createdAt: NOW,
  ...overrides,
});

describe('卖家信任 / 成交参考文案', () => {
  test('S0 新卖家显示「新卖家 · 暂无评价」，不显示 0% 假好评', () => {
    expect(sellerTrustText(undefined)).toBe('新卖家 · 暂无评价');
    expect(sellerTrustText({ ...EMPTY_SELLER_STATS })).toBe('新卖家 · 暂无评价');
    expect(sellerTrustText({ ...EMPTY_SELLER_STATS })).not.toContain('0%');
  });

  test('有评价显示成交与好评率', () => {
    expect(
      sellerTrustText({ ...EMPTY_SELLER_STATS, completedCount: 5, ratedCount: 4, goodCount: 3, goodRate: 75 }),
    ).toBe('已成交 5 笔 · 好评 75%');
  });

  test('参考价无数据返回 null；样本少提示少；样本足显示中位/区间', () => {
    expect(priceReferenceText(null)).toBeNull();
    expect(
      priceReferenceText({
        eggGameId: 3001,
        sampleCount: 0,
        minPrice: 0,
        maxPrice: 0,
        medianPrice: 0,
        lowSample: true,
        windowDays: 30,
      }),
    ).toBeNull();
    expect(
      priceReferenceText({
        eggGameId: 3001,
        sampleCount: 2,
        minPrice: 10,
        maxPrice: 20,
        medianPrice: 15,
        lowSample: true,
        windowDays: 30,
      }),
    ).toContain('近期成交少');
    expect(
      priceReferenceText({
        eggGameId: 3001,
        sampleCount: 3,
        minPrice: 10,
        maxPrice: 30,
        medianPrice: 20,
        lowSample: false,
        windowDays: 30,
      }),
    ).toContain('中位 20 分');
  });
});

describe('订单时间线 / 下一步', () => {
  test('settling 明示 72h 自动取消；卖家看到待你送出', () => {
    const seller = orderProgressOf(order(), 'sell', NOW + HOUR);
    expect(seller.label).toBe('待你送出');
    expect(seller.nextText).toContain('72h 内未送出自动取消');
    expect(seller.deadlineText).toContain('剩余约 71 小时');
    const buyer = orderProgressOf(order(), 'buy', NOW + HOUR);
    expect(buyer.label).toBe('待卖家送出');
  });

  test('shipped 明示 48h 自动确认与积分结算给卖家（48h 从发货时间算）', () => {
    const shipped = order({
      status: 'delivered',
      deliveredAt: NOW + 2 * HOUR,
    });
    const buyer = orderProgressOf(shipped, 'buy', NOW + 2 * HOUR);
    expect(buyer.label).toBe('等你确认');
    expect(buyer.nextText).toContain('确认后积分立即结算给卖家');
    expect(buyer.nextText).toContain('48h');
    expect(buyer.deadlineText).toContain('剩余约 48 小时');
  });

  test('free 单文案不承诺积分结算', () => {
    const freeShipped = order({ status: 'delivered', kind: 'free', price: 0, deliveredAt: NOW });
    const buyer = orderProgressOf(freeShipped, 'buy', NOW);
    expect(buyer.nextText).not.toContain('积分');
    const done = orderProgressOf(order({ status: 'done', kind: 'free', price: 0 }), 'buy', NOW);
    expect(done.label).toBe('已完成');
    expect(done.nextText).not.toContain('积分结算');
  });

  test('completed 付费单显示已完成 · 积分已结算；cancelled 显示积分退回', () => {
    expect(orderProgressOf(order({ status: 'done' }), 'buy', NOW).nextText).toBe('已完成 · 积分已结算给卖家');
    expect(orderProgressOf(order({ status: 'cancelled' }), 'buy', NOW).nextText).toBe('已取消 · 积分已退回买家');
  });

  test('争议中覆盖状态并暂停自动确认', () => {
    const disputed = order({
      status: 'delivered',
      dispute: {
        reason: 'not_received',
        statement: '',
        status: 'open',
        createdAt: NOW,
        resolvedAt: null,
        resolver: null,
        resolutionNote: null,
        openedBy: 'buyer',
      },
    });
    const view = orderProgressOf(disputed, 'buy', NOW + 50 * HOUR);
    expect(view.label).toBe('争议中');
    expect(view.disputed).toBe(true);
    expect(view.nextText).toContain('暂停自动确认');
    expect(view.deadlineAt).toBeNull();
  });
});

describe('订单待办计数', () => {
  test('待我送出 / 等买家确认 / 争议中 分组正确', () => {
    const orders: MarketOrder[] = [
      order({ id: 'a', status: 'placed', sellerAccountId: 'me', buyerAccountId: 'b1' }),
      order({ id: 'b', status: 'delivered', sellerAccountId: 'me', buyerAccountId: 'b1' }),
      order({ id: 'c', status: 'placed', sellerAccountId: 's1', buyerAccountId: 'me' }),
      order({ id: 'd', status: 'delivered', sellerAccountId: 's1', buyerAccountId: 'me' }),
      order({
        id: 'e',
        status: 'delivered',
        sellerAccountId: 's1',
        buyerAccountId: 'me',
        dispute: {
          reason: 'other',
          statement: '',
          status: 'open',
          createdAt: NOW,
          resolvedAt: null,
          resolver: null,
          resolutionNote: null,
          openedBy: 'me',
        },
      }),
      order({ id: 'f', status: 'done', sellerAccountId: 'me', buyerAccountId: 'b1' }),
      order({ id: 'g', status: 'cancelled', sellerAccountId: 'me', buyerAccountId: 'b1' }),
    ];
    expect(orderTodoCounts(orders, 'me')).toEqual({ toDeliver: 1, toConfirm: 2, disputed: 1, listed: 4 });
  });
});

describe('下单交付信息草稿', () => {
  test('校验：空收蛋角色报错；超长报错；合法通过', () => {
    expect(validateDeliveryDraft({ buyerRole: '   ', buyerContact: '', buyerNote: '' })).toMatchObject({
      ok: false,
      roleError: '请填写收蛋角色',
    });
    expect(
      validateDeliveryDraft({ buyerRole: '角色', buyerContact: 'x'.repeat(61), buyerNote: 'x'.repeat(101) }),
    ).toMatchObject({ ok: false });
    expect(validateDeliveryDraft({ buyerRole: '角色', buyerContact: '', buyerNote: '' }).ok).toBe(true);
  });

  test('本机记住上次填写；读回失败时返回空草稿', () => {
    localStorage.clear();
    expect(readDeliveryDraft()).toEqual({ buyerRole: '', buyerContact: '', buyerNote: '' });
    saveDeliveryDraft({ buyerRole: '阿乙角色', buyerContact: '群内联系', buyerNote: '今晚送' });
    expect(readDeliveryDraft()).toEqual({ buyerRole: '阿乙角色', buyerContact: '群内联系', buyerNote: '今晚送' });
    localStorage.setItem('roco.market.delivery.draft.v1', 'not-json');
    expect(readDeliveryDraft()).toEqual({ buyerRole: '', buyerContact: '', buyerNote: '' });
  });
});
