import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Collection, type CollectionProps } from './Collection';

vi.mock('./useCollectionSummary', () => ({
  useCollectionSummary: () => ({
    loaded: true,
    owned: [],
    motherGroups: [],
    mode: 'perfect',
    mother: { collected: 0, total: 0 },
    stud: { cells: [], groupCount: 14, passedGroups: 0, total: 0, covered: 0, groupSummary: [] },
    coverageByAccount: new Map(),
    plans: [],
    recommendations: [],
  }),
}));
vi.mock('./useMotherSuggestions', () => ({
  useMotherSuggestions: () => ({
    suggestions: new Map(),
    targetLabel: '目标未选',
    bodyMedal: null,
    voiceDb: null,
    weightPercent: null,
  }),
}));
vi.mock('./MotherView', () => ({ MotherView: () => <div data-testid="stub-mother-view" /> }));
vi.mock('./MyPets', () => ({
  MyPets: ({
    filtersOnly,
    railCollapsed,
    simEntry,
  }: {
    filtersOnly?: boolean;
    railCollapsed?: boolean;
    simEntry?: ReactNode;
  }) =>
    filtersOnly ? (
      <div data-testid="stub-mypets-filters" />
    ) : (
      <div data-testid="stub-mypets" data-rail-collapsed={railCollapsed ? 'true' : 'false'}>
        {simEntry}
      </div>
    ),
}));
vi.mock('./Coverage', () => ({ Coverage: () => <div data-testid="stub-coverage" /> }));
vi.mock('./useOwnedPets', () => ({
  useOwnedPets: () => ({ owned: [], all: [], accounts: ['账号甲', '账号乙'] }),
}));

const RAIL_KEY = 'roco.collectionRailCollapsed';

const originalMatchMedia = window.matchMedia;

function stubLandscape(matches: boolean) {
  window.matchMedia = ((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

function railWrites(spy: ReturnType<typeof vi.spyOn>) {
  return spy.mock.calls.filter(([key]) => key === RAIL_KEY);
}

function renderCollection(props: Partial<CollectionProps> = {}) {
  const onNavigate = vi.fn();
  const view = render(
    <Collection
      location={{ kind: 'inventory' }}
      onNavigate={onNavigate}
      {...props}
    />,
  );
  return { ...view, onNavigate };
}

beforeEach(() => {
  window.localStorage.clear();
  stubLandscape(true);
});

afterEach(() => {
  window.matchMedia = originalMatchMedia;
  vi.restoreAllMocks();
});

describe('Collection 教程打开时精灵背包筛选栏自动收起并保持（T-20261220-13）', () => {
  test('教程打开且停在精灵背包：未存偏好时自动收起并写入 1', () => {
    renderCollection({ tourActive: true });

    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'true');
    expect(screen.getByTestId('stub-mypets')).toHaveAttribute('data-rail-collapsed', 'true');
    expect(window.localStorage.getItem(RAIL_KEY)).toBe('1');
  });

  test('教程打开且停在精灵背包：原偏好为 0 时改为收起并写入 1', () => {
    window.localStorage.setItem(RAIL_KEY, '0');
    renderCollection({ tourActive: true });

    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'true');
    expect(window.localStorage.getItem(RAIL_KEY)).toBe('1');
  });

  test('教程打开且已收起：保持收起，偏好仍为 1', () => {
    window.localStorage.setItem(RAIL_KEY, '1');
    renderCollection({ tourActive: true });

    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'true');
    expect(window.localStorage.getItem(RAIL_KEY)).toBe('1');
  });

  test('教程未打开：精灵背包保持展开且不写偏好', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    renderCollection({ tourActive: false });

    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'false');
    expect(screen.getByTestId('stub-mypets')).toHaveAttribute('data-rail-collapsed', 'false');
    expect(window.localStorage.getItem(RAIL_KEY)).toBeNull();
    expect(railWrites(setItem)).toHaveLength(0);
  });

  test('教程未打开且原偏好为 0：保持展开且不写偏好', () => {
    window.localStorage.setItem(RAIL_KEY, '0');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    renderCollection({ tourActive: false });

    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'false');
    expect(window.localStorage.getItem(RAIL_KEY)).toBe('0');
    expect(railWrites(setItem)).toHaveLength(0);
  });

  test('教程未打开且原偏好为 1：保持收起且不写偏好', () => {
    window.localStorage.setItem(RAIL_KEY, '1');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    renderCollection({ tourActive: false });

    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'true');
    expect(window.localStorage.getItem(RAIL_KEY)).toBe('1');
    expect(railWrites(setItem)).toHaveLength(0);
  });

  test.each<CollectionProps['location']>([
    { kind: 'mothers', status: 'missing' },
    { kind: 'studs', view: 'coverage' },
  ])('教程打开但在非精灵背包视图（$kind）：不收起、不写偏好', (location) => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    renderCollection({ tourActive: true, location });

    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'false');
    expect(window.localStorage.getItem(RAIL_KEY)).toBeNull();
    expect(railWrites(setItem)).toHaveLength(0);
  });

  test('教程从关闭到打开自动收起；关闭后仍收起，手动展开写 0 且不再被拉回', () => {
    const { rerender, onNavigate } = renderCollection({ tourActive: false });
    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'false');

    rerender(
      <Collection location={{ kind: 'inventory' }} onNavigate={onNavigate} tourActive />,
    );
    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'true');
    expect(window.localStorage.getItem(RAIL_KEY)).toBe('1');

    rerender(
      <Collection location={{ kind: 'inventory' }} onNavigate={onNavigate} tourActive={false} />,
    );
    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'true');
    expect(screen.getByTestId('stub-mypets')).toHaveAttribute('data-rail-collapsed', 'true');
    expect(window.localStorage.getItem(RAIL_KEY)).toBe('1');

    fireEvent.click(screen.getByTestId('collection-rail-toggle'));
    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'false');
    expect(screen.getByTestId('stub-mypets')).toHaveAttribute('data-rail-collapsed', 'false');
    expect(window.localStorage.getItem(RAIL_KEY)).toBe('0');

    rerender(
      <Collection location={{ kind: 'inventory' }} onNavigate={onNavigate} tourActive={false} />,
    );
    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'false');
    expect(window.localStorage.getItem(RAIL_KEY)).toBe('0');
  });

  test('手动展开后再次打开教程（重播）：重新自动收起并写 1', () => {
    const { rerender, onNavigate } = renderCollection({ tourActive: true });
    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'true');

    rerender(
      <Collection location={{ kind: 'inventory' }} onNavigate={onNavigate} tourActive={false} />,
    );
    fireEvent.click(screen.getByTestId('collection-rail-toggle'));
    expect(window.localStorage.getItem(RAIL_KEY)).toBe('0');

    rerender(
      <Collection location={{ kind: 'inventory' }} onNavigate={onNavigate} tourActive />,
    );
    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'true');
    expect(window.localStorage.getItem(RAIL_KEY)).toBe('1');
  });

  test('不传 tourActive 时按未打开处理：保持原行为且不写偏好', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    renderCollection();

    expect(screen.getByTestId('collection-scope')).toHaveAttribute('data-rail-collapsed', 'false');
    expect(window.localStorage.getItem(RAIL_KEY)).toBeNull();
    expect(railWrites(setItem)).toHaveLength(0);
  });
});
