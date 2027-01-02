import { useEffect, useState } from 'react';
import localAvatarIcons from '../../data/pokedexAvatarIcons.json';
import { PetAvatar, type PetAvatarProps, type PetAvatarSize } from '../PetAvatar';

const LOCAL_AVATARS: Record<string, string> = localAvatarIcons;
const SIZE_CLASS: Record<PetAvatarSize, string> = {
  20: 'h-5 w-5 text-[10px]',
  24: 'h-6 w-6 text-[11px]',
  32: 'h-8 w-8 text-sm',
  36: 'h-9 w-9 text-sm',
  40: 'h-10 w-10 text-sm',
  44: 'h-11 w-11 text-sm',
  48: 'h-12 w-12 text-sm',
  52: 'h-[52px] w-[52px] text-base',
  56: 'h-14 w-14 text-lg',
  58: 'h-[58px] w-[58px] text-base',
  62: 'h-[62px] w-[62px] text-lg',
  64: 'h-16 w-16 text-lg',
  66: 'h-[66px] w-[66px] text-lg',
  72: 'h-[4.5rem] w-[4.5rem] text-xl',
};

/** 图鉴专用的新形态本地头像；不在表里的形态继续走统一 PetAvatar。 */
export function pokedexLocalAvatarUrl(gameId: number | null | undefined): string | null {
  if (gameId == null) return null;
  return LOCAL_AVATARS[String(gameId)] ?? null;
}

/**
 * 图鉴头像：魔法书/新赛季形态的官方素材站没有图，旧实现指向第三方临时图床，
 * 用户在部分网络下只能看到首字占位。图鉴所需的新形态图标已落到
 * `public/ui/pokedex/avatars`，这里优先使用站内资源；本地图也加载失败时退回
 * 名字首字占位，不留下破图或空白，也不再请求外站。
 */
export function PokedexAvatar({ gameId, name, shiny = false, size = 32, className = '' }: PetAvatarProps) {
  const localUrl = shiny ? null : pokedexLocalAvatarUrl(gameId);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  useEffect(() => {
    setFailedUrl(null);
  }, [localUrl]);

  if (localUrl) {
    if (failedUrl === localUrl) {
      return (
        <span
          data-testid="pet-avatar-fallback"
          aria-hidden="true"
          className={`flex shrink-0 items-center justify-center rounded-md bg-slate-100 font-semibold text-slate-500 ${SIZE_CLASS[size]} ${className}`}
        >
          {name.slice(0, 1)}
        </span>
      );
    }
    return (
      <img
        data-testid="pokedex-local-avatar"
        src={localUrl}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        onError={() => setFailedUrl(localUrl)}
        className={`shrink-0 object-contain ${SIZE_CLASS[size]} ${className}`}
      />
    );
  }
  return <PetAvatar gameId={gameId} name={name} shiny={shiny} size={size} className={className} />;
}
