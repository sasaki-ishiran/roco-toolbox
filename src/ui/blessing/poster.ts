/**
 * 「可赐福精灵」图片导出用的数据模型（2026-12-31）。
 *
 * 排版口径（用户指定）：
 * - 按账号分组，账号顺序 = 精灵第一次出现的顺序；标题写「1. 千度月（UID 8736494）」；
 * - 每个账号内部先列「异色精灵」，再列「原色精灵」（两组分开，没有的组不出现）；
 * - 每条：头像 + 精灵名 + 性格 + 三维 + 特长；
 * - 一个账号展示完，才切到下一个账号。
 */
import type { BlessingBonus } from '../../domain/blessing';

export interface PosterPet {
  account: string;
  uid: string;
  speciesId: number;
  name: string;
  isShiny: boolean;
  nature: string;
  speciality: string;
  bonuses: readonly BlessingBonus[];
}

export interface PosterAccountGroup {
  /** 从 1 开始的序号（展示为「1.」） */
  seq: number;
  account: string;
  uid: string;
  shiny: PosterPet[];
  normal: PosterPet[];
  total: number;
}

export function buildPosterGroups(pets: readonly PosterPet[]): PosterAccountGroup[] {
  const map = new Map<string, PosterAccountGroup>();
  for (const pet of pets) {
    const key = pet.account || '未知账号';
    let group = map.get(key);
    if (!group) {
      group = {
        seq: map.size + 1,
        account: key,
        uid: pet.uid || '',
        shiny: [],
        normal: [],
        total: 0,
      };
      map.set(key, group);
    }
    if (!group.uid && pet.uid) group.uid = pet.uid;
    if (pet.isShiny) group.shiny.push(pet);
    else group.normal.push(pet);
    group.total += 1;
  }
  return [...map.values()];
}

/** 账号标题：`千度月（UID 8736494）`；没有 UID 时只写账号名 */
export function posterAccountLabel(group: Pick<PosterAccountGroup, 'account' | 'uid'>): string {
  return group.uid ? `${group.account}（UID ${group.uid}）` : group.account;
}

export function posterTotals(groups: readonly PosterAccountGroup[]): { total: number; shiny: number; normal: number } {
  let shiny = 0;
  let normal = 0;
  for (const group of groups) {
    shiny += group.shiny.length;
    normal += group.normal.length;
  }
  return { total: shiny + normal, shiny, normal };
}

export function posterDateStamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

export function posterDateLabel(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
