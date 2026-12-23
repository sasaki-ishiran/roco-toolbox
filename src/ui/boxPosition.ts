import type { OwnedPet } from '../domain/types';

/**
 * 盒位格式（2026-12-19 CARDSCALE）：`N盒N行N列`。
 *
 * 游戏里每个盒子 6 列 × 5 行 = 30 格，`slotOrder` 是盒内格子序号（1-based）。
 * 行 = ceil(slot / 6)，列 = (slot - 1) % 6 + 1（与仿真背包同口径）。
 *
 * 安全兜底（不产生 0 段）：
 * - 盒号缺失 / 非法（0、负数、小数、NaN）→ `盒外精灵`；
 * - slot 缺失 / 非法 / 越界（> 30）→ 只保留盒号，如 `1盒`。
 *
 * 省列写法 `1盒2行2` 由调用方从完整格式派生（如去掉末尾「列」），本函数只出完整格式。
 */
// 与 src/ui/simBackpackLayout.ts 的 SIM_BAG_COLUMNS / SIM_BAG_SLOTS 同口径（每盒 6×5）。
const BOX_COLUMNS = 6;
const BOX_SLOTS = 30;
const BOX_NUMBER_RE = /^盒子\s*(\d+)/;

function isPositiveInt(value: number | null | undefined): value is number {
  return (
    typeof value === 'number'
    && Number.isFinite(value)
    && Number.isInteger(value)
    && value >= 1
  );
}

export function formatBoxPosition(
  boxNumber: number | null | undefined,
  slotOrder: number | null | undefined,
): string {
  if (!isPositiveInt(boxNumber)) return '盒外精灵';
  if (!isPositiveInt(slotOrder) || slotOrder > BOX_SLOTS) return `${boxNumber}盒`;

  const row = Math.ceil(slotOrder / BOX_COLUMNS);
  const col = ((slotOrder - 1) % BOX_COLUMNS) + 1;
  return `${boxNumber}盒${row}行${col}列`;
}

/**
 * 从 OwnedPet 读盒号：优先 `boxNumber`，其次从 `boxGroup`（如「盒子01」）解析；
 * 盒外精灵 / 无盒号返回 undefined，交给 formatBoxPosition 兜底成「盒外精灵」。
 */
export function boxNumberFromPet(pet: Pick<OwnedPet, 'boxNumber' | 'boxGroup'>): number | undefined {
  if (pet.boxGroup === '盒外精灵') return undefined;
  if (pet.boxNumber != null && Number.isFinite(pet.boxNumber) && pet.boxNumber >= 1) {
    return Math.floor(pet.boxNumber);
  }
  const matched = BOX_NUMBER_RE.exec(pet.boxGroup ?? '');
  return matched ? Number(matched[1]) : undefined;
}
