/**
 * 2026-12-27 兼容：游戏新增的两种活动异色蛋（大耳帽兜 item 420009 / 牵线木偶 item 420056）。
 *
 * 抓包解码器自带的 catalog.json 生成于旧版本，尚未收录新的 petConfId 3121009 / 3234007，
 * 所以旧解码结果会把它们写成 `isShiny:false`、`activityEggType:'活动蛋'`；快照里已有旧值。
 * 用户 2026-12-27 11:08 实测确认这两颗是异色蛋。以下映射用于：
 *  - 旧快照与已入库行的兼容识别（不改变其它未知活动蛋的口径）；
 *  - 新物品图标尚未上传 wiki 时，回退到同物种已确认的异色蛋图标。
 *
 * 后续更新解码器 catalog 时，应把这两个配置加入 `eggPets`（preciousEggType: 2）并保留此兜底，
 * 防止旧快照再次被错误归为活动蛋。
 */
export const KNOWN_SHINY_ACTIVITY_EGG_ITEM_IDS: ReadonlySet<number> = new Set([420009, 420056]);
export const KNOWN_SHINY_ACTIVITY_EGG_PET_CONF_IDS: ReadonlySet<number> = new Set([3121009, 3234007]);

/** itemConfId → 同物种异色蛋图标道具编号（大耳帽兜 3121004 用 150703；牵线木偶 3234003 用 150728）。 */
const SHINY_EGG_ICON_FALLBACK_ITEM_IDS: Readonly<Record<number, number>> = {
  420009: 150703,
  420056: 150728,
};

export function isKnownShinyActivityEggItem(itemConfId: number | null | undefined): boolean {
  return typeof itemConfId === 'number' && KNOWN_SHINY_ACTIVITY_EGG_ITEM_IDS.has(itemConfId);
}

export function isKnownShinyActivityEggPetConf(petConfId: number | null | undefined): boolean {
  return typeof petConfId === 'number' && KNOWN_SHINY_ACTIVITY_EGG_PET_CONF_IDS.has(petConfId);
}

export function eggIconFallbackItemId(itemConfId: number | null | undefined): number | undefined {
  return typeof itemConfId === 'number' ? SHINY_EGG_ICON_FALLBACK_ITEM_IDS[itemConfId] : undefined;
}

/** 蛋图候选 URL，顺序与 EggArt 的失败回退链一致：特殊蛋物品图 → 异色同物种兜底 → 普通物种图。 */
export function eggArtCandidates(
  kind: string | undefined,
  itemConfId: number | undefined,
  ordinaryIconUrl: string | undefined,
): string[] {
  const itemUrl = (id: number) => `https://wiki.biligame.com/nrc/Special:Redirect/file/Item_${id}.png`;
  const urls: string[] = [];
  if (kind !== 'ordinary' && typeof itemConfId === 'number' && itemConfId > 0) urls.push(itemUrl(itemConfId));
  if (kind === 'shiny') {
    const fallback = eggIconFallbackItemId(itemConfId);
    if (fallback) urls.push(itemUrl(fallback));
  }
  if (ordinaryIconUrl) urls.push(ordinaryIconUrl);
  return [...new Set(urls)];
}
