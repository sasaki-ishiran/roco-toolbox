import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { MarketSiblingEggList, type MarketSiblingEggItem } from './MarketSiblingEggList';
import type { BuyerRow } from './marketBuyerModel';

/**
 * 同类型其他蛋列表的纯组件断言（2027-01-01 定稿）。
 * 真实可交易挂单必须带齐双奖牌，缺项（—）用 BuyerRow 直接构造来验证「字段不隐藏」。
 */
afterEach(cleanup);

const rowOf = (overrides: Partial<BuyerRow> = {}): BuyerRow => ({
  egg: {
    id: 'e-missing',
    accountId: 'other-buyer',
    gameAccountKey: 'uid:other',
    accountName: '缺项卖家',
    eggGameId: 3103,
    nature: '',
    body: '',
    voice: '',
    obtainedAt: '2026-12-19T21:08:00+08:00',
    heightCm: undefined,
    weightGrams: undefined,
    labelSource: 'system',
  } as unknown as WorkflowEgg,
  id: 'e-missing',
  price: 92,
  species: '布是石',
  eggGameId: 3103,
  nature: '',
  body: '',
  voice: '',
  system: false,
  green: false,
  status: 'active',
  hasOrder: false,
  seller: '缺项卖家',
  weightGrams: null,
  listedAt: 1,
  ...overrides,
});

describe('MarketSiblingEggList', () => {
  test('性格 / 体型 / 声音缺失时逐项写 —，身高体重缺失也写 —；不隐藏字段', () => {
    const items: MarketSiblingEggItem[] = [
      { row: rowOf(), price: 92, free: false, trustLabel: '新卖家 · 暂无评价' },
    ];
    render(<MarketSiblingEggList items={items} currentId="other" onSelect={vi.fn()} />);
    const row = screen.getByTestId('sib-e-missing');
    expect(within(row).getByTestId('sib-e-missing-nature')).toHaveTextContent('性格 —');
    expect(within(row).getByTestId('sib-e-missing-body')).toHaveTextContent('体型 —');
    expect(within(row).getByTestId('sib-e-missing-voice')).toHaveTextContent('声音 —');
    expect(row).toHaveTextContent('身高 —');
    expect(row).toHaveTextContent('体重 —');
    expect(within(row).getByTestId('sib-e-missing-seller')).toHaveTextContent('卖家 缺项卖家 · 新卖家 · 暂无评价');
    // 获取时间等只应在选中后的详情里出现
    expect(row.textContent ?? '').not.toContain('获取时间');
    expect(row.textContent ?? '').not.toContain('2026-12-19');
  });

  test('点击整行与点击「切换 ›」文案所在行都只回调 onSelect(eggId)', () => {
    const onSelect = vi.fn();
    const items: MarketSiblingEggItem[] = [
      { row: rowOf({ id: 'e-1' }), price: 88, free: false, trustLabel: '好评率 98%' },
      { row: rowOf({ id: 'e-2' }), price: 92, free: false, trustLabel: '新卖家 · 暂无评价' },
    ];
    render(<MarketSiblingEggList items={items} currentId="self" onSelect={onSelect} />);
    expect(screen.getByTestId('sib-e-1')).toHaveTextContent('切换 ›');
    fireEvent.click(screen.getByTestId('sib-e-1'));
    fireEvent.click(screen.getByTestId('sib-e-2'));
    expect(onSelect).toHaveBeenNthCalledWith(1, 'e-1');
    expect(onSelect).toHaveBeenNthCalledWith(2, 'e-2');
  });
});
