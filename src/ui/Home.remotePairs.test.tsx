import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AccountSnapshot } from '../domain/parseBackup';
import type { PatrolParent } from '../shared/eggPatrol';
import type { RemoteHomePairs } from '../shared/homePairs';
import { HomeLand } from './Home';
import { saveHomeView } from './homeView';

const h = vi.hoisted(() => ({
  snapshots: [] as AccountSnapshot[],
  remotes: [] as RemoteHomePairs[],
  loaded: true,
}));

vi.mock('./useSnapshots', () => ({
  useSnapshots: () => ({
    snapshots: h.snapshots,
    loaded: h.loaded,
    refreshError: null,
    refreshedAt: null,
  }),
}));

vi.mock('./useRemoteHomePairs', () => ({
  useRemoteHomePairs: () => h.remotes,
}));

const parent = (petId: string, speciesGameId: number): PatrolParent => ({
  petId,
  nestId: `nest-${petId}`,
  speciesGameId,
  natureId: 2,
  voiceDb: 100,
  weightKg: 1.389,
  heightCm: 120,
  nestConfigId: 1001072,
});

const remoteHome = (capturedAt: string, twoPairs: boolean): RemoteHomePairs => ({
  uid: '151910',
  accountName: '测试甲',
  capturedAt,
  source: 'rc-ingest',
  pairs: twoPairs
    ? [
        { mother: parent('rc-m1', 3810), fathers: [parent('rc-f1', 3215)] },
        { mother: parent('rc-m2', 3810), fathers: [parent('rc-f2', 3215)] },
      ]
    : [{ mother: parent('rc-m1', 3810), fathers: [parent('rc-f1', 3215)] }],
  sceneEggs: [],
});

const localSnapshot = (capturedAt: string): AccountSnapshot => ({
  accountName: '测试甲',
  gameId: 151910,
  accountKey: 'uid:151910',
  exportedAt: capturedAt,
  importedAt: capturedAt,
  pets: [],
  eggs: [],
  home: {
    schemaVersion: 1,
    gameId: '151910',
    capturedAt,
    residents: [],
    nests: [],
    layEggCouples: [{ femaleActorId: 'local-m', maleActorIds: ['local-f'] }],
    sceneEggs: [],
    couplesStale: false,
    snapshotKind: 'full',
  },
});

afterEach(() => {
  cleanup();
  window.localStorage.removeItem('roco.homeView');
  h.snapshots = [];
  h.remotes = [];
  h.loaded = true;
});

describe('HomeLand 顶部实际配窝：本机抓包 + rc 上报/巡查两路', () => {
  test('rc 较新：显示 rc 配窝、准确时间与来源（本机快照较旧）', () => {
    saveHomeView('nests');
    h.snapshots = [localSnapshot('2026-12-19T11:00:00.000Z')];
    h.remotes = [remoteHome('2026-12-19T12:00:00.000Z', true)];
    render(<HomeLand />);

    expect(screen.getAllByTestId('home-pair-card')).toHaveLength(2);
    expect(screen.getByTestId('home-captured-at')).toHaveTextContent('rc 上报');
    expect(screen.getByTestId('home-account-summary')).toHaveTextContent('测试甲');
  });

  test('本机抓包较新：仍显示本机配窝，不被旧 rc 数据覆盖', () => {
    saveHomeView('nests');
    h.snapshots = [localSnapshot('2026-12-19T12:30:00.000Z')];
    h.remotes = [remoteHome('2026-12-19T12:00:00.000Z', true)];
    render(<HomeLand />);

    expect(screen.getAllByTestId('home-pair-card')).toHaveLength(1);
    expect(screen.getByTestId('home-captured-at')).not.toHaveTextContent('rc 上报');
  });

  test('没有本机家园快照但服务端有 rc 数据：仍能显示实际配窝区块', () => {
    saveHomeView('nests');
    h.snapshots = [];
    h.remotes = [remoteHome('2026-12-19T12:00:00.000Z', false)];
    render(<HomeLand />);

    expect(screen.getAllByTestId('home-pair-card')).toHaveLength(1);
    expect(screen.getByTestId('home-captured-at')).toHaveTextContent('rc 上报');
    expect(screen.getByTestId('home-account-summary')).toHaveTextContent('测试甲');
  });

  test('没有 rc 数据（离线/未登录）：保持原本机家园行为与采集时间', () => {
    saveHomeView('nests');
    h.snapshots = [localSnapshot('2026-12-19T12:30:00.000Z')];
    h.remotes = [];
    render(<HomeLand />);

    expect(screen.getAllByTestId('home-pair-card')).toHaveLength(1);
    expect(screen.getByTestId('home-captured-at')).not.toHaveTextContent('rc 上报');
    expect(screen.getByTestId('home-captured-at')).toHaveTextContent('采集时间');
  });

  test('rc 较新但本机背包有同一只个体：沿用本机 isShiny 显示异色头像，远程-only 亲本不伪造', () => {
    saveHomeView('nests');
    h.snapshots = [
      {
        ...localSnapshot('2026-12-19T11:00:00.000Z'),
        pets: [
          {
            gameId: 3810,
            name: '本机异色母',
            captureId: 'capture_151910_rc-m1',
            gender: '母',
            nature: '固执',
            voiceDb: 100,
            medalBody: '大块头',
            isShiny: true,
            account: '测试甲',
          },
        ],
      },
    ];
    h.remotes = [remoteHome('2026-12-19T12:00:00.000Z', false)];
    render(<HomeLand />);

    const cards = screen.getAllByTestId('breed-pet-card');
    expect(cards).toHaveLength(2);
    const motherCard = cards.find((card) => card.textContent?.includes('本机异色母'));
    const fatherCard = cards.find((card) => card !== motherCard);
    if (!motherCard || !fatherCard) throw new Error('缺少配窝卡');
    expect((motherCard.querySelector('[data-testid="pet-avatar"]') as HTMLImageElement).src).toBe(
      'https://game.gtimg.cn/images/rocom/rocodata/jingling/3810/icon_yise.png',
    );
    // 远程-only 的种公只有合成个体（isShiny:false），不能冒充异色
    expect((fatherCard.querySelector('[data-testid="pet-avatar"]') as HTMLImageElement).src).toBe(
      'https://game.gtimg.cn/images/rocom/rocodata/jingling/3215/icon.png',
    );
  });
});
