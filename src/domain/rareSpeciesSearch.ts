import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge.js';
import { RARE_SHINY_CHAINS, SPECIES_CHAR_PINYIN, type RareShinyChain, type RareShinyMember } from '../data/rareShinySpecies';

/**
 * 手动记录异色的精灵搜索（2026-12-27）：
 * - 只允许选官方五季异色名单里的物种（91 条进化链展开到 214 个形态），不列其它精灵；
 * - 支持中文名、全拼、首字母与错字（如「毛豆」→「帽兜」：同音 / 前缀拼音近似）；
 * - 返回按进化链分组的结果，界面展示整条进化链供玩家点选形态。
 */
export interface RareSpeciesHit {
  chain: RareShinyChain;
  /** 本链最匹配的形态（排序依据） */
  matched: RareShinyMember;
  score: number;
}

const collator = new Intl.Collator('zh');
const names = RARE_SHINY_CHAINS.map(chain => chain.officialName).sort(collator.compare);
const ranks = RARE_SHINY_CHAINS.map(chain => names.indexOf(chain.officialName));

export function searchRareShinySpecies(query: string, limit = 8): RareSpeciesHit[] {
  const hits = invokeOrThrow('searchRareShinySpecies', [query, limit, RARE_SHINY_CHAINS, SPECIES_CHAR_PINYIN, ranks]);
  if (!Array.isArray(hits)) throw new RocoBridgeError('searchRareShinySpecies', 'invalid-result');
  return hits.map(hit => {
    if (Array.isArray(hit) && hit.length === 3 && hit.every(Number.isInteger)) {
      const [i, j, score] = hit;
      const chain = RARE_SHINY_CHAINS[i];
      const matched = chain?.members[j];
      if (matched) return { chain, matched, score };
    }
    throw new RocoBridgeError('searchRareShinySpecies', 'invalid-result');
  });
}

export function rareShinyChainOf(speciesId: number): RareShinyChain | null {
  const index = invokeOrThrow('rareShinyChainOf', [speciesId, RARE_SHINY_CHAINS]);
  if (index === null) return null;
  if (typeof index === 'number' && Number.isInteger(index) && RARE_SHINY_CHAINS[index]) return RARE_SHINY_CHAINS[index];
  throw new RocoBridgeError('rareShinyChainOf', 'invalid-result');
}
