import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { MarketListing } from '../../api/market';
import { createDemand, type EggDemand } from '../../shared/eggMatching';
import { emptyEggWorkflow } from '../../shared/eggWorkflow';
import { takeMarketIntent } from '../market/marketIntent';
import { resetServerMarketForTest, seedServerMarketForTest } from '../market/serverMarketStore';
import { EggMatchingHub } from './EggMatchingHub';

const ME = 'a';

let state = emptyEggWorkflow();

vi.mock('./useEggMatching', () => ({
  useEggMatching: () => ({
    data: { version: 0, state },
    loading: false,
    busy: false,
    error: null,
    refresh: vi.fn(),
    mutate: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock('../market/MarketPane', () => ({
  MarketPane: (props: { initialTab?: string }) => (
    <div data-testid="fake-market-pane" data-initial-tab={props.initialTab ?? ''}>
      集市内容
    </div>
  ),
}));

const props = {
  groupId: 'g',
  viewerAccountId: ME,
  species: [{ gameId: 3103, eggGameId: 3103, name: '布是石', key: '3103', number: '027', eggGroups: [11, 2] }],
  snapshots: [],
};

const snapshotOf = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  eggGameId: 3103,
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
  accountId: 'seller-other',
  eggKey: `egg-${id}`,
  eggSnapshot: snapshot,
  price: 50,
  status: 'active',
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  sellerName: '别的卖家',
  ...over,
});

const demandOf = (over: Partial<Parameters<typeof createDemand>[0]> = {}): EggDemand =>
  createDemand({
    id: 'd1',
    groupId: 'g',
    demanderAccountId: ME,
    eggGameId: 3103,
    natures: ['固执'],
    body: '大块头',
    voice: '婉转声',
    greenNest: true,
    quantity: 1,
    ...over,
  });

beforeEach(() => {
  window.localStorage.clear();
  state = emptyEggWorkflow();
  resetServerMarketForTest();
  takeMarketIntent();
});

afterEach(() => {
  cleanup();
  resetServerMarketForTest();
  takeMarketIntent();
  window.localStorage.clear();
});

describe('EggMatchingHub 计划收集 · 集市匹配摘要（AC-05）', () => {
  test('S1：open 需求卡显示可买匹配数（排除自己的/非 active/不符/缺字段）；点击写 intent 并切到集市', async () => {
    state = {
      ...emptyEggWorkflow(),
      demands: [demandOf()],
    };
    seedServerMarketForTest(ME, {
      status: 'ready',
      listings: [
        listingOf('hit-1'),
        listingOf('hit-2', snapshotOf({ body: '满体重', voice: '+100', nature: '固执' })),
        listingOf('mine', snapshotOf(), { accountId: ME }),
        listingOf('ordered', snapshotOf(), { status: 'ordered' }),
        listingOf('sold', snapshotOf(), { status: 'sold' }),
        listingOf('cancelled', snapshotOf(), { status: 'cancelled' }),
        listingOf('wrong-nature', snapshotOf({ nature: '胆小' })),
        listingOf('wrong-green', snapshotOf({ greenNest: false })),
        listingOf('broken', snapshotOf({ body: undefined })),
      ],
    });
    render(<EggMatchingHub {...props} />);
    const summary = screen.getByTestId('demand-match-d1');
    expect(summary).toHaveTextContent('集市有 2 只符合你的条件');
    expect(summary).toBeEnabled();

    fireEvent.click(summary);
    expect(await screen.findByTestId('fake-market-pane')).toBeInTheDocument();
    expect(screen.getByTestId('egg-hub-tab-market')).toHaveAttribute('aria-pressed', 'true');
    expect(takeMarketIntent()).toEqual({
      species: ['3103'],
      natures: ['固执'],
      bodies: ['大块头', '满体重'],
      voices: ['婉转声', '+100'],
      greenNest: true,
      activeOnly: true,
      replace: true,
    });
  });

  test('N=0 显示「暂时没有符合的在售」，不伪造数量；点击仍带条件去集市', async () => {
    state = { ...emptyEggWorkflow(), demands: [demandOf({ greenNest: false })] };
    seedServerMarketForTest(ME, {
      status: 'ready',
      listings: [
        listingOf('wrong-voice', snapshotOf({ voice: '粗嗓门' })),
        listingOf('mine', snapshotOf(), { accountId: ME }),
        listingOf('sold', snapshotOf(), { status: 'sold' }),
        listingOf('broken', snapshotOf({ voice: undefined })),
      ],
    });
    render(<EggMatchingHub {...props} />);
    const summary = screen.getByTestId('demand-match-d1');
    expect(summary).toHaveTextContent('暂时没有符合的在售');
    expect(summary).not.toHaveTextContent(/集市有\s*\d/);

    fireEvent.click(summary);
    expect(await screen.findByTestId('fake-market-pane')).toBeInTheDocument();
    expect(takeMarketIntent()).toEqual({
      species: ['3103'],
      natures: ['固执'],
      bodies: ['大块头', '满体重'],
      voices: ['婉转声', '+100'],
      activeOnly: true,
      replace: true,
    });
  });

  test('多张 open 需求各自计数；已完成/已撤回需求不出现匹配行', () => {
    state = {
      ...emptyEggWorkflow(),
      demands: [
        demandOf({ id: 'd-green', greenNest: true }),
        demandOf({ id: 'd-any', natures: ['胆小'], body: '', voice: '', greenNest: false }),
        demandOf({ id: 'd-done', fulfilled: 1, quantity: 1 }),
        {
          ...demandOf({ id: 'd-withdrawn' }),
          status: 'withdrawn',
        },
      ],
    };
    seedServerMarketForTest(ME, {
      status: 'ready',
      listings: [listingOf('hit-green', snapshotOf({ greenNest: true }))],
    });
    render(<EggMatchingHub {...props} />);
    expect(screen.getByTestId('demand-match-d-green')).toHaveTextContent('集市有 1 只符合你的条件');
    expect(screen.getByTestId('demand-match-d-any')).toHaveTextContent('暂时没有符合的在售');
    expect(screen.queryByTestId('demand-match-d-done')).toBeNull();
    expect(screen.queryByTestId('demand-match-d-withdrawn')).toBeNull();
  });

  test('S0：没有 open 需求时什么都不显示、不报错、不伪造 0', () => {
    state = { ...emptyEggWorkflow(), demands: [] };
    seedServerMarketForTest(ME, { status: 'ready', listings: [listingOf('hit')] });
    render(<EggMatchingHub {...props} />);
    expect(document.querySelector('[data-testid^="demand-match-"]')).toBeNull();
    expect(screen.queryByText(/暂时没有符合的在售/)).toBeNull();
    expect(screen.queryByText(/集市有\s*\d/)).toBeNull();
    expect(screen.queryByTestId('fake-market-pane')).toBeNull();
  });

  test('服务端未就绪：只显示加载态、不报匹配数；就绪后同卡自动更新', async () => {
    state = { ...emptyEggWorkflow(), demands: [demandOf()] };
    seedServerMarketForTest(ME, {
      status: 'loading',
      listings: [listingOf('hit')],
    });
    const view = render(<EggMatchingHub {...props} />);
    const loading = screen.getByTestId('demand-match-d1');
    expect(loading).toHaveTextContent('正在读取集市…');
    expect(loading).toBeDisabled();
    expect(screen.queryByText(/集市有\s*\d/)).toBeNull();
    expect(screen.queryByText('暂时没有符合的在售')).toBeNull();
    expect(takeMarketIntent()).toBeNull();

    act(() => {
      seedServerMarketForTest(ME, {
        status: 'ready',
        at: Date.now(),
        listings: [listingOf('hit'), listingOf('hit-2')],
      });
    });
    await waitFor(() => expect(screen.getByTestId('demand-match-d1')).toHaveTextContent('集市有 2 只符合你的条件'));
    expect(screen.getByTestId('demand-match-d1')).toBeEnabled();
    expect(view.getByTestId('egg-matching-hub')).toBeInTheDocument();
  });
});
