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
 * 母本卡（2026-12-05 用户口径）：家园配窝卡里只有母本可点，点开是母本详情悬浮窗。
 * 不加绿点 / 任何标记，纯靠卡本身可点；键盘 Enter / 空格也能开。
 */
export function MotherClickCard({
  node,
  partners,
  onOpen,
}: {
  node: HomePairNode;
  partners: readonly HomePairNode[];
  onOpen: (mother: HomePairNode, partners: readonly HomePairNode[]) => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      className="min-w-0 cursor-pointer rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500"
      data-testid="home-pair-mother-clickable"
      onClick={() => onOpen(node, partners)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onOpen(node, partners);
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
