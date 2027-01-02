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

const syllablesOf = (text: string): string[] => {
  const out: string[] = [];
  for (const ch of text.toLowerCase()) {
    if (SPECIES_CHAR_PINYIN[ch]) out.push(SPECIES_CHAR_PINYIN[ch]);
    else if (/[a-z0-9]/.test(ch)) out.push(ch);
  }
  return out;
};
const pinyinOf = (text: string): string => syllablesOf(text).join('');
const initialsOf = (text: string): string => syllablesOf(text).map((s) => s[0] || '').join('');

const lev = (a: string, b: string): number => {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
};

const scoreOf = (query: string, memberName: string): number => {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const name = memberName.toLowerCase();
  if (name === q) return 100;
  if (name.includes(q)) return 92 - Math.min(10, name.length - q.length);
  const qp = pinyinOf(q);
  const np = pinyinOf(name);
  if (!qp) return 0;
  if (np === qp) return 88;
  if (np.startsWith(qp)) return 86 - Math.min(8, np.length - qp.length);
  if (np.includes(qp)) return 78;
  const qi = initialsOf(q);
  const ni = initialsOf(name);
  if (qi && ni === qi) return 74;
  if (qi && ni.startsWith(qi)) return 70;
  if (qi && name.includes(q)) return 66;
  // 错字容错：按拼音前缀做编辑距离（如 maoduo vs maodou，容 1–2 个字母误差）
  const budget = qp.length >= 6 ? 2 : qp.length >= 3 ? 1 : 0;
  if (budget > 0) {
    for (const len of new Set([qp.length, Math.min(np.length, qp.length + 1), Math.min(np.length, qp.length + 2)])) {
      const dist = lev(qp, np.slice(0, len));
      if (dist <= budget) return 64 - dist * 6;
    }
    // 首字母容错只对纯字母输入开放（中文词按首字母近似会把 '喷火龙' 误配到别家）
    if (/^[a-z0-9]+$/.test(q) && qi.length >= 2) {
      const distI = lev(qi, ni.slice(0, qi.length));
      if (distI <= 1) return 55;
    }
  }
  return 0;
};

/** 搜索官方五季异色名单：返回按链去重、按匹配度降序的结果。 */
export function searchRareShinySpecies(query: string, limit = 8): RareSpeciesHit[] {
  const q = query.trim();
  if (!q) return [];
  const best = new Map<string, RareSpeciesHit>();
  for (const chain of RARE_SHINY_CHAINS) {
    for (const member of chain.members) {
      const score = scoreOf(q, member.name);
      if (score <= 0) continue;
      const cur = best.get(chain.chainId);
      if (!cur || score > cur.score) best.set(chain.chainId, { chain, matched: member, score });
    }
  }
  return [...best.values()]
    .sort((a, b) => b.score - a.score || a.matched.stage - b.matched.stage || a.chain.officialName.localeCompare(b.chain.officialName, 'zh'))
    .slice(0, limit);
}

/** 按物种 ID 找它在官方五季名单里的进化链（不在名单里返回 null）。 */
export function rareShinyChainOf(speciesId: number): RareShinyChain | null {
  for (const chain of RARE_SHINY_CHAINS) {
    if (chain.members.some((m) => m.id === speciesId)) return chain;
  }
  return null;
}
