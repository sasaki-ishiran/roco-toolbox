import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge';
import { chainTopNaturesByGameId } from '../data/catalog';
import { type TargetGrade, type TargetMode } from './petFilters';
import { type StudCoverageResult } from './studCoverage';
import type { OwnedPet, SpeciesEntry } from './types';

/** 换蛋清单里的一只可选精灵 */
export interface SwapOption {
  gameId: number;
  /** 物种名（不带形态） */
  name: string;
  /** 官方显示名（有形态时为 `雪绒鸟_夏天的样子`）；交易里就报这个名字 */
  displayName: string;
  number: string;
  /** 用户是否已经拥有该物种（一只都没有 = false） */
  owned: boolean;
}

/**
 * 一条换蛋目标 = **要补的蛋组（1~2 个）× 目标性格 × 档位**。
 *
 * 为什么不是一只一只精灵：图鉴里同属「巨灵组 × 拟人组」的物种有上百只，
 * 逐个列会到 2500+ 条。换蛋时真正要说清的是「要一只同时属于这两个组的精灵的蛋」，
 * 具体是哪只可以任选，所以按组组合聚合，再给一只建议物种。
 */
export interface SwapWish {
  /** 要补的蛋组（升序）。换一只同时属于这些组的精灵即可一次补掉 */
  fillGroups: number[];
  groupLabels: string[];
  natureName: string;
  grade: TargetGrade;
  /** = fillGroups.length，换一只蛋能补掉的目标数 */
  score: number;
  /** 建议去要的蛋：优先「未拥有」里图鉴号最小的物种 */
  suggested: SwapOption;
  /** 该组组合下能出公的物种总数（按物种名去重，同物种的多个形态算一种） */
  optionCount: number;
  unownedOptionCount: number;
  /** 换来「建议的那只」**马上能配**的格数（原本缺 → 换上就 covered/breedable） */
  unlockedCells: number;
  /** 换上能立刻补上的缺口（`蛋组|性格|档位`），界面用来说明"换它能补什么" */
  unlockedCellKeys: string[];
}

export interface RankSwapWishesInput {
  species: SpeciesEntry[];
  coverage: StudCoverageResult;
  /**
   * 手上的精灵（算「换了这一只，我能多配上几格」要用）。
   * 判定复用覆盖度那份 `cellStateFor`，保证和配窝建议同一套口径。
   */
  owned: OwnedPet[];
  /** 档位模式（追满分 / 追双牌），影响档位判定 */
  mode: TargetMode;
  /**
   * 已拥有的**蛋物种** gameId（按蛋/物种判，不按形态）：手里有这条血脉的任意一个形态，
   * 就算这颗蛋「已拥有」——同物种不同形态（石肤蜥_本来的样子 / 石肤蜥_球球尾巴的样子）
   * 本质是一回事，不该互相推荐。只影响排序，不作硬门槛。
   */
  ownedEggGameIds: Set<number>;
  /** 能出公的物种 gameId（只用来排除**完全出不了公**的物种，不按"这格缺公/缺母"再砍） */
  maleCapableGameIds: Set<number>;
  eggGroupNames: Record<number, string>;
}

export function rankSwapWishes(input: RankSwapWishesInput): SwapWish[] {
  const result = rankWithRust(input);
  if (result) return result;
  throw new RocoBridgeError('rankSwapWishes', 'invalid-result');
}

const compareWishes = (a: SwapWish, b: SwapWish): number =>
      b.unlockedCells - a.unlockedCells ||
      b.score - a.score ||
      b.unownedOptionCount - a.unownedOptionCount ||
      a.fillGroups.join('+').localeCompare(b.fillGroups.join('+')) ||
      a.natureName.localeCompare(b.natureName) ||
      a.grade.localeCompare(b.grade);

  // 聚合（2026-10-05 用户拍板，留在数据层）：同性格 + 同档位下，组范围被别的建议**完全包住**的
  // 不再单独返回——换上"包住它的那条"就已经把这几组一起补了，列两遍反而让人以为要换两次。

function rankWithRust(input: RankSwapWishesInput): SwapWish[] | null {
  const { species, coverage, ownedEggGameIds, maleCapableGameIds, eggGroupNames, owned, mode } = input;
  const byId = new Map(species.map((item) => [item.gameId, item]));
  // Rust compares strings by code point, so pass the host's collation ranks.
  const numbers = [...new Set(species.map((item) => item.number))].sort((a, b) => a.localeCompare(b));
  const rank = new Map<string, string>();
  let value = 0;
  numbers.forEach((number, index) => {
    if (index && number.localeCompare(numbers[index - 1])) value++;
    rank.set(number, String(value).padStart(10, '0'));
  });
  const top: Record<number, string[]> = {};
  const entries = species.map(({ gameId, name, number, form, officialName, eggGameId, eggGroups, recommendedNatures, stats }) => {
    const natures = chainTopNaturesByGameId.get(gameId);
    if (natures) top[gameId] = natures;
    return { gameId, name, number: rank.get(number), form, officialName, eggGameId, eggGroups: eggGroups ?? [], recommendedNatures, stats };
  });
  // 只把完整覆盖格交给桥。旧 TS 对缺少 natureName/grade 的残缺格（部分旧测试夹具）
  // 生成 `undefined` 键，永远不会命中任何建议；这里过滤掉等价于同样的空结果。
  const cells = coverage.cells
    .filter(({ natureName, grade, state }) =>
      typeof natureName === 'string' && typeof grade === 'string' && typeof state === 'string')
    .map(({ groupId, natureName, natureId, grade, state }) =>
      ({ groupId, natureName, natureId: natureId ?? 0, grade, state, matched: [] }));
  const wishes = invokeOrThrow('rankSwapWishes', [{
    species: entries, mode, eggGroupNames, chainTopNatures: top,
    ownedEggGameIds: [...ownedEggGameIds], maleCapableGameIds: [...maleCapableGameIds],
    coverage: { cells, total: cells.length, covered: 0, groupSummary: [], passedGroups: 0, groupCount: 0 },
    owned: owned.map(({ gameId, nature, gender, voiceDb, medalBody, heightPercent, weightPercent, account }) =>
      ({ gameId, nature, gender, voiceDb, medalBody, heightPercent, weightPercent, account })),
  }]) as SwapWish[] | null;
  if (!Array.isArray(wishes)) return null;
  const options = new Map<number, SwapOption>();
  for (const wish of wishes) {
    const id = wish.suggested.gameId;
    const option = options.get(id);
    if (option) wish.suggested = option;
    else {
      wish.suggested.number = byId.get(id)!.number;
      options.set(id, wish.suggested);
    }
  }
  return wishes.sort(compareWishes);
}
