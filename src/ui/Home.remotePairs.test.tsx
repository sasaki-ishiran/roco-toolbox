import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AccountSnapshot } from '../domain/parseBackup';
import { parsePatrolScene, type PatrolParent } from '../shared/eggPatrol';
import { remoteHomeFromScene, type RemoteHomePairs } from '../shared/homePairs';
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

const avatarUrl = (gameId: number, shiny = false): string =>
  `https://game.gtimg.cn/images/rocom/rocodata/jingling/${gameId}/${shiny ? 'icon_yise.png' : 'icon.png'}`;
const avatarSrcOf = (scope: ParentNode): string =>
  (scope.querySelector('[data-testid="pet-avatar"]') as HTMLImageElement | null)?.src ?? '';

interface ScenePet {
  petId: string;
  speciesGameId: number;
  mutationName?: string;
  individualBonuses?: { name: string; value: number }[];
}
interface ScenePair { mother: ScenePet; fathers: ScenePet[] }

const rawSceneParent = (pet: ScenePet) => ({
  pet_gid: pet.petId,
  pet_cfg_id: pet.speciesGameId,
  nature: 2,
  voice: 100,
  furniture: { furniture_config_id: 1001072, furniture_guid: `nest-${pet.petId}` },
  ...(pet.mutationName === undefined ? {} : { mutation_name: pet.mutationName }),
});

/** 从自造的 scene-info 原文走真实解析 → remoteHomeFromScene → JSON（模拟 /api/home-pairs 响应）。 */
const remoteFromScene = (...pairs: ScenePair[]): RemoteHomePairs => {
  const scene = parsePatrolScene({
    code: 0,
    data: {
      home_scene_info: {
        snapshot_status: 'valid',
        egg_count: 0,
        eggs: [],
        home_pets: pairs.flatMap((pair) => [pair.mother, ...pair.fathers]).map((pet) => ({
          pet_gid: pet.petId,
          pet_cfg_id: pet.speciesGameId,
          weight: 1000,
          height: 100,
          ...(pet.mutationName === undefined ? {} : { mutation_name: pet.mutationName }),
        })),
        breeding_pairs: pairs.map((pair) => ({
          female: rawSceneParent(pair.mother),
          male_partners: pair.fathers.map(rawSceneParent),
        })),
      },
    },
  }, Date.parse('2026-12-19T12:00:00.000Z'));
  // scene-info 本身不带个体三维；模拟服务端巡查在保存 scene_json 前用 home/info 按 petId 补齐。
  const bonusesByPetId = new Map<string, { name: string; value: number }[]>();
  for (const pair of pairs) {
    for (const pet of [pair.mother, ...pair.fathers]) {
      if (pet.individualBonuses?.length) bonusesByPetId.set(pet.petId, pet.individualBonuses);
    }
  }
  for (const pair of scene.pairs) {
    for (const parent of [pair.mother, ...pair.fathers]) {
      const bonuses = bonusesByPetId.get(parent.petId);
      if (bonuses) parent.individualBonuses = bonuses;
    }
  }
  return JSON.parse(JSON.stringify(
    remoteHomeFromScene('151910', '测试甲', scene, 'patrol'),
  )) as RemoteHomePairs;
};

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

describe('HomeLand 远程-only 住户异色（mutation_name → synthetic isShiny → 配窝卡）', () => {
  test('scene → JSON → 远程-only 异色母本：配窝卡和母本详情实配卡都用 icon_yise.png，普通种公保持 icon.png', () => {
    saveHomeView('nests');
    h.snapshots = [];
    h.remotes = [remoteFromScene({
      mother: { petId: 'rc-shiny-m', speciesGameId: 3810, mutationName: '异色' },
      fathers: [{ petId: 'rc-plain-f', speciesGameId: 3215, mutationName: '普通' }],
    })];
    render(<HomeLand />);

    const card = screen.getByTestId('home-pair-card');
    expect(within(card).getAllByTestId('breed-pet-card')).toHaveLength(2);
    const femaleCard = within(within(card).getByTestId('home-pair-females')).getByTestId('breed-pet-card');
    const maleCard = within(within(card).getByTestId('home-pair-males')).getByTestId('breed-pet-card');
    expect(avatarSrcOf(femaleCard)).toBe(avatarUrl(3810, true));
    expect(avatarSrcOf(maleCard)).toBe(avatarUrl(3215, false));

    fireEvent.click(screen.getByTestId('home-pair-mother-clickable'));
    const pair = within(screen.getByTestId('home-mother-dialog')).getByTestId('home-mother-dialog-pair');
    const dialogCards = within(pair).getAllByTestId('breed-pet-card');
    expect(dialogCards).toHaveLength(2);
    expect(avatarSrcOf(dialogCards[0])).toBe(avatarUrl(3810, true));
    expect(avatarSrcOf(dialogCards[1])).toBe(avatarUrl(3215, false));
  });

  test('混合布局：只有远程-only 异色母本换 icon_yise.png；普通母本/炫彩种公保持 icon.png，三维占位仍是三横线', () => {
    saveHomeView('nests');
    h.snapshots = [];
    const colorfulMale: ScenePet = { petId: 'rc-colorful-m', speciesGameId: 3215, mutationName: '炫彩' };
    h.remotes = [remoteFromScene(
      {
        mother: { petId: 'rc-shiny-m', speciesGameId: 3810, mutationName: '异色' },
        fathers: [colorfulMale],
      },
      {
        mother: { petId: 'rc-normal-m', speciesGameId: 3490, mutationName: '普通' },
        fathers: [colorfulMale],
      },
    )];
    render(<HomeLand />);

    const card = screen.getByTestId('home-pair-card');
    expect(card.dataset.layout).toBe('triple');
    const rowCards = within(within(card).getByTestId('home-pair-triple')).getAllByTestId('breed-pet-card');
    expect(rowCards).toHaveLength(3);
    expect(rowCards.map(avatarSrcOf)).toEqual([
      avatarUrl(3810, true),
      avatarUrl(3490, false),
      avatarUrl(3215, false),
    ]);
    expect(rowCards.filter((item) => avatarSrcOf(item).endsWith('/icon_yise.png'))).toHaveLength(1);
    for (const item of rowCards) {
      const stats = within(item).getByTestId('breed-pet-stats');
      expect(stats.children).toHaveLength(3);
      expect(stats.getAttribute('title')).toBe('该快照未采集个体三维');
      expect(within(item).getByTestId('breed-pet-stat-0').textContent).toBe('—');
      expect(within(item).getByTestId('breed-pet-stat-1').textContent).toBe('—');
      expect(within(item).getByTestId('breed-pet-stat-2').textContent).toBe('—');
    }
  });

  test('旧缓存远程-only 无 mutationName：两张卡都保持 icon.png，不伪造异色', () => {
    saveHomeView('nests');
    h.snapshots = [];
    h.remotes = [remoteHome('2026-12-19T12:00:00.000Z', false)];
    render(<HomeLand />);

    const cards = screen.getAllByTestId('breed-pet-card');
    expect(cards).toHaveLength(2);
    expect(new Set(cards.map(avatarSrcOf))).toEqual(new Set([
      avatarUrl(3810, false),
      avatarUrl(3215, false),
    ]));
  });

  test('远程-only 异色 + 三维：配窝卡 icon_yise.png 且三格显示真实加成（不是 —），无三维种公仍 —', () => {
    saveHomeView('nests');
    h.snapshots = [];
    h.remotes = [remoteFromScene({
      mother: {
        petId: 'rc-shiny-m',
        speciesGameId: 3810,
        mutationName: '异色',
        individualBonuses: [
          { name: '生命', value: 10 },
          { name: '物防', value: 9 },
          { name: '魔防', value: 7 },
        ],
      },
      fathers: [{ petId: 'rc-plain-f', speciesGameId: 3215, mutationName: '普通' }],
    })];
    render(<HomeLand />);

    const card = screen.getByTestId('home-pair-card');
    const femaleCard = within(within(card).getByTestId('home-pair-females')).getByTestId('breed-pet-card');
    const maleCard = within(within(card).getByTestId('home-pair-males')).getByTestId('breed-pet-card');
    expect(avatarSrcOf(femaleCard)).toBe(avatarUrl(3810, true));
    expect(avatarSrcOf(maleCard)).toBe(avatarUrl(3215, false));

    expect(within(femaleCard).getByTestId('breed-pet-stats').children).toHaveLength(3);
    expect(within(femaleCard).getByTestId('breed-pet-stat-0')).toHaveTextContent('生命+10');
    expect(within(femaleCard).getByTestId('breed-pet-stat-1')).toHaveTextContent('物防+9');
    expect(within(femaleCard).getByTestId('breed-pet-stat-2')).toHaveTextContent('魔防+7');
    expect(within(femaleCard).getByTestId('breed-pet-stats').getAttribute('title')).toBeNull();

    expect(within(maleCard).getByTestId('breed-pet-stats').getAttribute('title')).toBe('该快照未采集个体三维');
    expect(within(maleCard).getByTestId('breed-pet-stat-0').textContent).toBe('—');
    expect(within(maleCard).getByTestId('breed-pet-stat-1').textContent).toBe('—');
    expect(within(maleCard).getByTestId('breed-pet-stat-2').textContent).toBe('—');

    // 母本详情弹窗里同一只远程-only 母本也带三维。
    fireEvent.click(screen.getByTestId('home-pair-mother-clickable'));
    const pair = within(screen.getByTestId('home-mother-dialog')).getByTestId('home-mother-dialog-pair');
    const dialogCards = within(pair).getAllByTestId('breed-pet-card');
    expect(within(dialogCards[0]).getByTestId('breed-pet-stat-0')).toHaveTextContent('生命+10');
    expect(within(dialogCards[0]).getByTestId('breed-pet-stat-1')).toHaveTextContent('物防+9');
    expect(within(dialogCards[0]).getByTestId('breed-pet-stat-2')).toHaveTextContent('魔防+7');
  });
});
