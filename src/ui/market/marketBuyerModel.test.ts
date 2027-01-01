import { expect, test } from 'vitest';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { buildBuyerGroups, groupPriceRangeText, type BuyerRow } from './marketBuyerModel';

/**
 * T-20261228-07 / C3：无 active 挂单时 CompareCard 的 base 退回全部挂单，
 * 价格区间必须同口径按 base 计算，不能出现「在售 2 颗 + 暂无可买」。
 */
const egg = (id: string): WorkflowEgg => ({
  id,
  accountId: 'me',
  gameAccountKey: `uid:${id}`,
  accountName: '我',
  eggGameId: 3227,
  nature: '平和',
  body: '大块头',
  voice: '婉转声',
  provenance: 'external',
  confidence: 'system',
  kind: 'ordinary',
  status: 'available',
  listed: true,
  location: 'bag',
  labelSource: 'system',
});

const row = (id: string, price: number, status: BuyerRow['status']): BuyerRow => ({
  egg: egg(id),
  id,
  price,
  species: '布是石',
  eggGameId: 3227,
  nature: '平和',
  body: '大块头',
  voice: '婉转声',
  system: true,
  green: false,
  status,
  hasOrder: status === 'ordered',
  seller: 'me',
  weightGrams: 18000,
  listedAt: 100,
});

test('无 active 挂单时，CompareCard 价格区间按 base（全部挂单）计算', () => {
  const groups = buildBuyerGroups([row('e1', 45, 'own'), row('e2', 72, 'ordered')], 'recommend');
  expect(groups).toHaveLength(1);
  expect(groups[0].activeCount).toBe(0);
  expect(groups[0].count).toBe(2);
  expect(groups[0].minPrice).toBe(45);
  expect(groups[0].maxPrice).toBe(72);
  expect(groupPriceRangeText(groups[0])).toBe('区间 45–72 分');
});

test('有 active 挂单时，价格区间仍只统计可买 active', () => {
  const groups = buildBuyerGroups(
    [row('e1', 45, 'active'), row('e2', 72, 'own'), row('e3', 99, 'ordered')],
    'recommend',
  );
  expect(groups[0].activeCount).toBe(1);
  expect(groups[0].minPrice).toBe(45);
  expect(groups[0].maxPrice).toBe(45);
  expect(groupPriceRangeText(groups[0])).toBe('统一价 45 分');
});
