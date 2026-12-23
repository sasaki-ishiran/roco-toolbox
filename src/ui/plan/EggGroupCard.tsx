import { EggArt } from './EggStockPanel';
import { formatEggObtainedAt } from './eggTime';
import type { EggGroup } from './eggStockGroups';

/**
 * 同类蛋聚合卡（2026-11-25 U5，口径 = 同物种）。
 *
 * 主卡只回答两件事：**这是什么蛋、有几颗**；外加必要状态（已挂出数、待认领数、自产、绿窝）。
 * 性格 / 体型 / 声音的差异**不在卡上展开**——点开卡片看明细（二级分组卡已随死代码删除）。
 * `×N` 做在蛋图右下角，像「一堆蛋」的计数，不占名字宽度。
 */
export function EggGroupCard({ group, total, name, expanded, onToggle, footerText, badge, hideObtained = false }: {
  group: EggGroup;
  /** 当前筛选/搜索下该物种总颗数；大于卡上颗数时写 `×N/M`。 */
  total: number;
  name: (eggGameId: number) => string;
  expanded: boolean;
  onToggle: () => void;
  /**
   * 覆盖卡底状态行（集市用「N 颗在售」）。不传 = 蛋仓原有口径
   * （已挂出 / 未挂出 + 待认领），集市不改变蛋仓的任何像素。
   */
  footerText?: string;
  /** 2026-12-07 用户批注：按编号/蛋组排序时，在卡左上角显示对应的角标。 */
  badge?: string;
  /** 2026-12-09 标注：集市聚合卡不显示获取时间（多个蛋混在一起，时间不准）。 */
  hideObtained?: boolean;
}) {
  const latest = group.latestObtainedAt ? formatEggObtainedAt(group.latestObtainedAt) : '';
  const latestConfirmed = !latest && group.home === group.count && group.latestConfirmedAt > 0
    ? formatEggObtainedAt(new Date(group.latestConfirmedAt).toISOString())
    : '';
  return <button
    type="button"
    data-mat="egg"
    data-testid="stock-group-card"
    data-group-key={group.key}
    data-egg-count={group.count}
    aria-expanded={expanded}
    onClick={onToggle}
    className={`relative flex h-[119px] min-w-0 flex-col overflow-hidden rounded-xl border bg-white px-1 pb-1 pt-1 text-center ${group.greenNest > 0 ? 'border-emerald-500' : 'border-slate-200'}`}
  >
    <header className="flex h-[17px] w-full shrink-0 items-start justify-between gap-0.5">
      <span className="flex min-w-0 items-center gap-0.5">
        {group.greenNest > 0 ? <GreenNestIcon /> : null}
        {/* 2026-12-08：自产角标放左上角 */}
        {group.selfProduced === group.count ? (
          <span className="truncate rounded bg-emerald-50 px-1 py-px text-[8.5px] font-semibold leading-none text-emerald-700">自产</span>
        ) : group.selfProduced > 0 ? (
          <span className="truncate rounded bg-emerald-50 px-1 py-px text-[8.5px] font-semibold leading-none text-emerald-700">{`自产${group.selfProduced}/${group.count}`}</span>
        ) : null}
        {badge ? (
          <span
            data-testid="stock-group-badge"
            title={badge}
            className="max-w-full truncate rounded bg-slate-100 px-1 py-px text-[8.5px] font-semibold leading-none text-slate-500"
          >
            {badge}
          </span>
        ) : null}
      </span>
      <span className="flex min-w-0 shrink-0 items-center justify-end" />
    </header>
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-0.5">
      <span className="relative inline-flex shrink-0" title={`共 ${total} 颗`}>
        <EggArt eggGameId={group.eggGameId} name={name(group.eggGameId)} size={43} />

      </span>
      <strong className="w-full truncate text-[10.5px] text-slate-900">{name(group.eggGameId)}</strong>
      {hideObtained
        ? null
        : latest
          ? <span className="text-[9px] leading-[11px] tabular-nums text-slate-400" title="最新获得时间">{latest}</span>
          : latestConfirmed
            ? <span className="text-[9px] leading-[11px] tabular-nums text-emerald-700" title="最近确认">{latestConfirmed}</span>
            : null}
    </div>
    <div className="-mx-1 -mb-1 mt-auto flex flex-col" data-testid="stock-group-status">
      {footerText ? (
        <span className="block bg-emerald-50 text-center text-[9.5px] leading-[15px] text-emerald-700 tabular-nums last:rounded-b-[11px]">{footerText}</span>
      ) : (
        <>
          {group.listed > 0
            ? <span className="block bg-emerald-50 text-center text-[9.5px] leading-[15px] text-emerald-700 tabular-nums first:rounded-t-none last:rounded-b-[11px]">{`${group.listed}/${group.count} 已挂出`}</span>
            : group.availableBag > 0
              ? <span className="block bg-slate-50 text-center text-[9.5px] leading-[15px] text-slate-500 first:rounded-t-none last:rounded-b-[11px]">未挂出</span>
              : null}
        </>
      )}
      {group.claimPending > 0
        ? <span className="block bg-amber-50 text-center text-[9.5px] leading-[15px] text-amber-700 last:rounded-b-[11px]">{`${group.claimPending} 待认领`}</span>
        : null}
    </div>
  </button>;
}

/** 绿窝图标：`public/ui/nest/green-nest.png`（与面板同一张）。 */
export function GreenNestIcon() {
  return <img src="/ui/nest/green-nest.png" alt="绿窝" className="size-3.5 shrink-0 object-contain" />;
}
