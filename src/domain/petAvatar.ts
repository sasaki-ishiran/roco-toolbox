/**
 * 精灵头像地址（Rust 域实现，经 rustBridge 调用；对应 `rust/roco-domain/src/pet_display.rs`）。
 * 无 TS 回退：桥不可用 → RocoBridgeError('petAvatarUrl', 'bridge-unavailable')，结果非 string/null → 'invalid-result'。
 */
import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge.js';
import petIconOverrides from '../data/petIconOverrides.json';

const iconOverrides: Record<string, string> = petIconOverrides;

/** 头像档位：普通 / 异色（炫彩是游戏内染色，官方素材里没有单独的炫彩立绘） */
export type PetAvatarVariant = 'normal' | 'shiny';

/**
 * 精灵头像地址：官方 CDN 的 256×256 透明 PNG。
 *
 * 路径按**形态**（SpeciesEntry.gameId）拼，不是按蛋物种拼 —— 雪绒鸟春/夏/秋/本来
 * 四个形态各有自己的头像文件。`gameId` 缺失或非法时返回 `null`，调用方退化为首字占位。
 *
 * 异色档的文件名是 `icon_yise.png`；官方尚未收录异色图的新精灵会 404，
 * 调用方应先退回普通头像，再失败才用首字占位。
 */
export function petAvatarUrl(
  gameId: number | null | undefined,
  variant: PetAvatarVariant = 'normal',
): string | null {
  // test 新增：普通档头像覆盖（数据层维护的官方 CDN 修正），优先于 Rust 默认路径。
  if (variant === 'normal' && gameId != null) {
    const override = iconOverrides[String(gameId)];
    if (override) return override;
  }
  const result = invokeOrThrow('petAvatarUrl', [gameId, variant]);
  if (result === null || typeof result === 'string') return result;
  throw new RocoBridgeError('petAvatarUrl', 'invalid-result');
}
