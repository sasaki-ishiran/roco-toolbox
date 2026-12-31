import { setShinyTarget, useShinyTarget } from './shinyTargetStore';

/**
 * 母本 / 种公页的「异色」常驻开关，与看板共用同一份 store。
 * 放在单牌 / 双牌 / 满分双牌目标模式的同一行右侧，勾选后只按真异色精灵统计与展示。
 */
export function CollectionShinyToggle() {
  const shinyOn = useShinyTarget();
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={shinyOn}
      aria-label="异色"
      title="只按真异色精灵计算：只认本来的样子，地区异色与其他样子不算"
      data-testid="collection-shiny-toggle"
      onClick={() => setShinyTarget(!shinyOn)}
      className={`flex h-7 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium ${
        shinyOn
          ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
          : 'border-line bg-surface text-ink-muted'
      }`}
    >
      <span
        aria-hidden="true"
        className={`flex h-3.5 w-3.5 items-center justify-center rounded border text-[9px] leading-none ${
          shinyOn
            ? 'border-emerald-500 bg-emerald-500 text-white'
            : 'border-slate-300 bg-white text-transparent'
        }`}
      >
        ✓
      </span>
      异色
    </button>
  );
}
