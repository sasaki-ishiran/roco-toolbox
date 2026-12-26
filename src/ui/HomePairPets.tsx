import type { NestPet } from '../domain/nestPlan';
import type { OwnedPet } from '../domain/types';
import type { HomePairNode } from './HomePairDiagram';
import { averageVoiceOf, PairingPetCard, type PairCardPet } from './NestPlanCard';

export const natureOf = (node: HomePairNode): string => node.nature || node.pet?.nature || '';

interface NatureChance {
  nature: string;
  chance: number;
}

/** 只在这只母本和她的种公里找学院小窝；不能用整簇，否则多母本会被别的学院精灵带成 100%。 */
export function pairNaturesOf(
  mother: HomePairNode | null,
  males: readonly HomePairNode[],
): NatureChance[] {
  const academy = [mother, ...males].find((node) => node?.academy && natureOf(node));
  if (academy) {
    const nature = natureOf(academy);
    return nature ? [{ nature, chance: 1 }] : [];
  }
  const motherNature = mother ? natureOf(mother) : '';
  const maleNatures = new Set(males.map(natureOf).filter(Boolean));
  const result: NatureChance[] = [];
  if (motherNature) {
    result.push({ nature: motherNature, chance: maleNatures.has(motherNature) ? 0.6 : 0.3 });
  }
  for (const nature of maleNatures) {
    if (nature !== motherNature) result.push({ nature, chance: 0.3 });
  }
  return result;
}

export const voiceOfPair = (
  female: HomePairNode,
  partners: readonly HomePairNode[],
): number | null =>
  averageVoiceOf([
    { gender: female.gender, voiceDb: female.pet?.voiceDb },
    ...partners.map((male) => ({ gender: male.gender, voiceDb: male.pet?.voiceDb })),
  ]);

/** 住在家园、但背包里没有这只的实例：后代性格和声音未知，先不算。 */
export const missingPetsOfPair = (
  female: HomePairNode,
  partners: readonly HomePairNode[],
): HomePairNode[] => [female, ...partners].filter((node) => !node.missing && !node.pet);

export function petCardOf(node: HomePairNode): PairCardPet {
  const pet = node.pet;
  return {
    key: node.actorId,
    gameId: pet?.gameId ?? (node.baseId ? Number(node.baseId) || null : null),
    name: node.name.split('_')[0] || node.name,
    // 名字拿不到个体记录时的说明放进 title（悬停 / 长按可见）
    fullName: node.hint ? `${node.name}（${node.hint}）` : node.name,
    gender: node.gender,
    nature: natureOf(node),
    voiceDb: pet?.voiceDb,
    medalBody: pet?.medalBody,
    heightPercent: pet?.heightPercent,
    weightPercent: pet?.weightPercent,
    // 个体三维（2026-11-22 用户口径）：家园卡底部一行「物攻+8·生命+9·速度+10」
    individualBonuses: pet?.individualBonuses,
    // 只有真实背包个体带 isShiny；家园住户没匹配到个体时不冒充异色
    isShiny: pet?.isShiny === true,
    // 家园卡不写小窝位置（2026-11-19 用户口径）
    box: '',
  };
}

export function NatureChips({ natures }: { natures: NatureChance[] }) {
  return (
    <>
      {natures.map(({ nature, chance }) => (
        <span
          key={nature}
          className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-amber-700"
          data-testid="home-pair-nature"
        >
          {Math.round(chance * 100)}%{nature}
        </span>
      ))}
    </>
  );
}

/**
 * 可点开「配窝卡片」悬浮窗的精灵卡（2026-12-05 / 2026-12-07 用户口径）：
 * 母本和种公都算入口，点哪张都打开同一张配窝卡片；不加任何标记，纯靠卡本身可点，
 * 键盘 Enter / 空格也能开。
 *
 * `anchor` 是悬浮窗要展示的母本（点种公时也传这只），`partners` 是她的种公。
 */
export function PairClickCard({
  node,
  anchor = node,
  partners,
  onOpen,
  testId = 'home-pair-mother-clickable',
}: {
  /** 卡片上显示的精灵（种公卡就是种公本身） */
  node: HomePairNode;
  /** 悬浮窗展示的母本：点种公卡时传与她对应的母本，默认就是本卡 */
  anchor?: HomePairNode;
  partners: readonly HomePairNode[];
  onOpen: (mother: HomePairNode, partners: readonly HomePairNode[]) => void;
  /** 母本 / 种公卡用不同 testid，方便测试与样式分别定位 */
  testId?: string;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      className="min-w-0 cursor-pointer rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500"
      data-testid={testId}
      onClick={() => onOpen(anchor, partners)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onOpen(anchor, partners);
      }}
    >
      <PairingPetCard
        pet={petCardOf(node)}
        collectedGroupIds={new Set()}
        academy={node.academy}
        home
      />
    </div>
  );
}

/**
 * 配窝建议里的 `NestPet` → 家园节点（2026-12-07 用户口径）：
 * 看板点母本卡复用家园「母本详情」悬浮窗，但配窝建议给的是 `NestPet`，
 * 悬浮窗要 `HomePairNode` 才能算子代与待补母本。
 *
 * 优先按「账号 + 物种 + 性格 + 分贝」找回真实背包个体（拿 `captureId` 去重、三维补全）；
 * 找不到就用卡片字段拼一个最小个体，保证悬浮窗不因为缺实例而报错。
 */
export function homeNodeOfNestPet(pet: NestPet, allPets: readonly OwnedPet[]): HomePairNode {
  const real = allPets.find(
    (owned) =>
      owned.account === pet.account &&
      owned.gameId === pet.gameId &&
      owned.nature === pet.nature &&
      owned.voiceDb === pet.voiceDb,
  );
  return {
    actorId: pet.key,
    name: pet.name,
    gender: pet.gender,
    academy: false,
    missing: false,
    nature: pet.nature,
    pet:
      real ?? {
        account: pet.account,
        gameId: pet.gameId,
        name: pet.name,
        gender: pet.gender,
        nature: pet.nature,
        voiceDb: pet.voiceDb,
        medalBody: pet.medalBody,
        heightPercent: pet.heightPercent ?? undefined,
        weightPercent: pet.weightPercent ?? undefined,
        isShiny: false,
      },
  };
}
