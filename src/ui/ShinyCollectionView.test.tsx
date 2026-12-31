import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { OwnedPet } from '../domain/types';
import { PRIORITY_STUD_IDS } from '../domain/studPriority';
import { ShinyCollectionView } from './ShinyCollectionView';

const ownedState = vi.hoisted(() => ({
  owned: [] as OwnedPet[],
  all: [] as OwnedPet[],
}));

vi.mock('./useOwnedPets', () => ({
  useOwnedPets: () => ({ owned: ownedState.owned, accounts: ['甲'], all: ownedState.all }),
}));

describe('异色种公收集 · 优先推荐清单', () => {
  beforeEach(() => {
    ownedState.owned = [];
    ownedState.all = [];
  });

  test('矩阵顶部展示 7 只桥接种公，顺序与清单一致且标出优先/备选', () => {
    render(<ShinyCollectionView view="studs" lockView />);
    const panel = screen.getByTestId('shiny-priority-studs');
    expect(panel).toHaveTextContent('优先推荐异色种公');
    expect(panel).toHaveTextContent('7 只双蛋组 · 覆盖 14 蛋组');
    const items = within(panel).getAllByTestId(/^shiny-priority-stud-/);
    expect(items.map((item) => item.getAttribute('data-testid'))).toEqual(
      PRIORITY_STUD_IDS.map((id) => `shiny-priority-stud-${id}`),
    );
    expect(items[0]).toHaveTextContent('豆粒鹅');
    expect(items[0]).toHaveTextContent('优先推荐');
    expect(items[items.length - 1]).toHaveTextContent('嘟嘟煲');
    expect(items[items.length - 1]).toHaveTextContent('备选补齐');
  });

  test('缺格详情给出清单里覆盖该蛋组的优先种公', () => {
    render(<ShinyCollectionView view="studs" lockView />);
    fireEvent.click(screen.getByTestId('shiny-matrix-cell-2-atk'));
    const recommend = screen.getByTestId('shiny-cell-priority');
    expect(recommend).toHaveTextContent('瑰眼仔');
    expect(recommend).not.toHaveTextContent('嘟嘟煲');
  });

  test('可异色形态图鉴保留同一颗蛋的多个异色形态：只收集本来的样子时，磨损形态仍单独显示未收集', () => {
    ownedState.owned = [
      {
        gameId: 3330,
        name: '海盔虫',
        gender: '母',
        nature: '沉默',
        voiceDb: 100,
        weightPercent: 100,
        medalBody: '大块头',
        isShiny: true,
        account: '甲',
        captureId: 'm-3330',
      },
    ];
    ownedState.all = [...ownedState.owned];
    render(<ShinyCollectionView view="dex" lockView />);
    const rows = screen
      .getAllByTestId('mother-chain-row')
      .filter((row) => row.getAttribute('data-shiny-row') === 'true' && (row.textContent ?? '').includes('海盔虫'));
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.getAttribute('data-shiny-status')).sort()).toEqual(['done', 'missing']);
    expect(rows.some((row) => (row.textContent ?? '').includes('磨损'))).toBe(true);
  });
});
