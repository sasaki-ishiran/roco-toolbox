import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { MarketListing } from '../../api/market';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { emptyMarketData } from './marketModel';
import { MarketPane } from './MarketPane';
import { marketStore, resetMarketStoreForTest } from './marketStore';
import { resetServerMarketForTest, seedServerMarketForTest } from './serverMarketStore';

/**
 * T-20261228-07 / C4：服务端模式下下架成功后不得把清除价格写回本地 marketStore。
 */
const apiMock = vi.hoisted(() => ({
  deleteMarketListing: vi.fn(async (_id: string) => ({}) as MarketListing),
  fetchMarketListings: vi.fn(async () => [] as MarketListing[]),
  fetchMarketOrders: vi.fn(async () => []),
  fetchMarketPoints: vi.fn(async () => ({ available: 0, settling: 0 })),
  fetchMarketLedger: vi.fn(async () => []),
}));

vi.mock('../../api/market', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/market')>();
  return { ...actual, ...apiMock };
});

const egg: WorkflowEgg = {
  id: 'e1',
  accountId: 'me',
  gameAccountKey: 'uid:1',
  accountName: '我',
  eggGameId: 3227,
  nature: '平和',
  body: '大块头',
  voice: '婉转声',
  provenance: 'self-bred',
  confidence: 'manual',
  kind: 'ordinary',
  status: 'available',
  listed: true,
  location: 'bag',
  labelSource: 'manual',
};

const listing: MarketListing = {
  id: 'l1',
  accountId: 'me',
  eggKey: 'e1',
  eggSnapshot: egg,
  price: 45,
  status: 'active',
  createdAt: 1,
  updatedAt: 1,
  sellerName: '我',
};

beforeEach(() => {
  resetMarketStoreForTest();
  resetServerMarketForTest();
  vi.clearAllMocks();
  marketStore.set({ ...emptyMarketData(), prices: { e1: { price: 45, at: 1 } } });
  seedServerMarketForTest('me', {
    listings: [listing],
    points: { available: 0, settling: 0 },
  });
});

afterEach(() => {
  resetServerMarketForTest();
  resetMarketStoreForTest();
});

test('服务端模式下架成功后不把 clearPrice 写回本地 marketStore', async () => {
  render(<MarketPane eggs={[egg]} me="me" busy={false} initialTab="mine" onToggleListed={vi.fn()} />);

  fireEvent.click(screen.getByTestId('market-my-listing'));
  fireEvent.click(await screen.findByTestId('market-unlist'));
  await waitFor(() => expect(apiMock.deleteMarketListing).toHaveBeenCalledWith('l1'));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已撤下'));
  expect(marketStore.get().prices).toEqual({ e1: { price: 45, at: 1 } });
});
