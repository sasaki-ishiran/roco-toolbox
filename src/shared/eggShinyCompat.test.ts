import { describe, expect, test } from 'vitest';
import {
  KNOWN_SHINY_ACTIVITY_EGG_ITEM_IDS,
  KNOWN_SHINY_ACTIVITY_EGG_PET_CONF_IDS,
  eggArtCandidates,
  eggIconFallbackItemId,
  isKnownShinyActivityEggItem,
  isKnownShinyActivityEggPetConf,
} from './eggShinyCompat';

describe('eggShinyCompat（迁移后经 Rust 桥）', () => {
  test('已知活动异色蛋的 itemConfId / petConfId 判定只认 2026-12-27 确认的两组', () => {
    expect([...KNOWN_SHINY_ACTIVITY_EGG_ITEM_IDS]).toEqual([420009, 420056]);
    expect([...KNOWN_SHINY_ACTIVITY_EGG_PET_CONF_IDS]).toEqual([3121009, 3234007]);
    expect(isKnownShinyActivityEggItem(420009)).toBe(true);
    expect(isKnownShinyActivityEggItem(420056)).toBe(true);
    expect(isKnownShinyActivityEggItem(420057)).toBe(false);
    expect(isKnownShinyActivityEggItem(null)).toBe(false);
    expect(isKnownShinyActivityEggItem(undefined)).toBe(false);
    expect(isKnownShinyActivityEggPetConf(3121009)).toBe(true);
    expect(isKnownShinyActivityEggPetConf(3234007)).toBe(true);
    expect(isKnownShinyActivityEggPetConf(3121004)).toBe(false);
    expect(isKnownShinyActivityEggPetConf(null)).toBe(false);
    expect(isKnownShinyActivityEggPetConf(undefined)).toBe(false);
  });

  test('图标回退只在有同物种异色蛋兜底时返回编号，其余返回 undefined', () => {
    expect(eggIconFallbackItemId(420009)).toBe(150703);
    expect(eggIconFallbackItemId(420056)).toBe(150728);
    expect(eggIconFallbackItemId(420057)).toBeUndefined();
    expect(eggIconFallbackItemId(null)).toBeUndefined();
    expect(eggIconFallbackItemId(undefined)).toBeUndefined();
  });

  test('候选 URL 顺序：特殊蛋物品图 → 异色兜底 → 普通图，并去重', () => {
    const url = (id: number) => `https://wiki.biligame.com/nrc/Special:Redirect/file/Item_${id}.png`;
    expect(eggArtCandidates('shiny', 420009, url(999))).toEqual([url(420009), url(150703), url(999)]);
    expect(eggArtCandidates('activity', 420056, url(999))).toEqual([url(420056), url(999)]);
    expect(eggArtCandidates('ordinary', 420009, url(999))).toEqual([url(999)]);
    expect(eggArtCandidates('shiny', 420009, url(150703))).toEqual([url(420009), url(150703)]);
    expect(eggArtCandidates('shiny', 123, undefined)).toEqual([url(123)]);
    expect(eggArtCandidates(undefined, 0, '')).toEqual([]);
  });
});
