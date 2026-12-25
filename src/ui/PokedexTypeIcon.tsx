/**
 * 图鉴小卡的系别图标（2026-12-25）。
 * 使用官方官网精灵图组 `part-2-sprite-icon-type[data-type=N]` 对应的 PNG，已落到
 * `public/ui/types/icon-type-N.png`（来源：game.gtimg.cn/images/rocom/web202507/index/part2/）。
 * 图标只做视觉识别；系别名仍由卡片的 sr-only 文本与 title 提供给读屏和验收断言。
 */
const TYPE_ICON_NUMBER: Record<string, number> = {
  草系: 1,
  水系: 2,
  火系: 3,
  电系: 4,
  毒系: 5,
  幻系: 6,
  冰系: 7,
  武系: 8,
  萌系: 9,
  光系: 10,
  龙系: 11,
  机械系: 12,
  幽系: 13,
  恶系: 14,
  虫系: 15,
  普通系: 16,
  翼系: 17,
  地系: 18,
};

export function pokedexTypeIconSrc(type: string): string | null {
  const n = TYPE_ICON_NUMBER[type];
  return n ? `/ui/types/icon-type-${n}.png` : null;
}

export function PokedexTypeIcon({ type }: { type: string }) {
  const src = pokedexTypeIconSrc(type);
  return (
    <span
      data-type-icon={type}
      data-testid={`pokedex-type-icon-${type}`}
      title={type}
      className="pokedex-type-icon inline-flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-full"
    >
      {src ? (
        <img src={src} alt="" aria-hidden="true" draggable={false} className="h-full w-full rounded-full object-contain" />
      ) : (
        <span aria-hidden="true" className="text-[10px] font-bold leading-none text-slate-500">?</span>
      )}
    </span>
  );
}
