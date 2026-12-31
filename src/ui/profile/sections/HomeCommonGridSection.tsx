import { useMemo, useState, type ReactNode } from 'react';
import { species } from '../../../data/catalog';
import { mergeRareEvents } from '../../../domain/rareCalendar';
import { RareCalendarOverlay } from '../../rareCalendar/RareCalendarOverlay';
import { useManualEntries } from '../../rareCalendar/rareManualStore';
import {
  readHomeGridOrder,
  resetHomeGridOrder,
  saveHomeGridOrder,
  swapHomeGridItems,
  type HomeCommonId,
} from '../homeGridOrderStore';
import { useProfilePoints } from '../points/useProfilePoints';
import { useNearbyCardStats } from '../useNearbyCardStats';
import type { SectionProps } from '../types';

interface CoreTileDef {
  id: HomeCommonId;
  label: string;
  subtitle: string;
  icon: ReactNode;
  badge?: string | null;
  dot?: boolean;
  dotLabel?: string;
  onClick: () => void;
}

interface ExtraTileDef {
  id: 'rare-calendar' | 'blessing' | 'nearby' | 'homeland';
  label: string;
  icon: ReactNode;
  badge?: string | null;
  onClick?: () => void;
}

const SVG_CLS = 'size-5';

function PokedexIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 4.5h11a2 2 0 0 1 2 2v13H7a2 2 0 0 0-2 2V4.5Z" />
      <path d="M5 19.5a2 2 0 0 1 2-2h11" />
      <circle cx="11.5" cy="10.5" r="2.2" />
    </svg>
  );
}

function InventoryIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="4" y="7" width="16" height="13" rx="3" />
      <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
      <path d="M4 12h16M10 12v2.5h4V12" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3.5" y="5" width="17" height="15" rx="3" />
      <path d="M3.5 9.5h17M8 3.5v3M16 3.5v3" />
      <path transform="translate(12 14.5) scale(1.4)" fill="currentColor" stroke="none" d="M0-1.4L.4-.4L1.4 0L.4.4L0 1.4L-.4.4L-1.4 0L-.4-.4Z" />
    </svg>
  );
}

function EggStockIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden>
      <path d="M12 20C8.5 20 6 17 6 13C6 8.5 8.5 4 12 4C15.5 4 18 8.5 18 13C18 17 15.5 20 12 20Z" />
      <path transform="translate(12 12) scale(1.8)" fill="currentColor" stroke="none" d="M0-1.4L.4-.4L1.4 0L.4.4L0 1.4L-.4.4L-1.4 0L-.4-.4Z" />
    </svg>
  );
}

function MarketIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 9.5L5.5 5h13L20 9.5" />
      <path d="M4 9.5a2.5 2.5 0 0 0 4 2 2.5 2.5 0 0 0 4 0 2.5 2.5 0 0 0 4 0 2.5 2.5 0 0 0 4-2" />
      <path d="M5.5 12v7h13v-7" />
    </svg>
  );
}

function DashboardIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="4" y="4" width="6.5" height="7.5" rx="1.5" />
      <rect x="13.5" y="4" width="6.5" height="5" rx="1.5" />
      <rect x="13.5" y="12" width="6.5" height="8" rx="1.5" />
      <rect x="4" y="14.5" width="6.5" height="5.5" rx="1.5" />
    </svg>
  );
}

function MothersIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="9.5" cy="9.5" r="4.5" />
      <path d="M9.5 14v6M7 17.5h5" />
      <circle cx="16.5" cy="8.5" r="3" />
      <path d="M18.7 6.3L21 4M18 4h3v3" />
    </svg>
  );
}

function NearbyIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <path d="M12 12l5.2-3.5" />
    </svg>
  );
}

function BlessingIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3.5l2.2 5.3 5.3 2.2-5.3 2.2L12 18.5l-2.2-5.3-5.3-2.2 5.3-2.2L12 3.5Z" />
      <path d="M18.5 4.5v2.5M17.25 5.75h2.5" />
    </svg>
  );
}

function HomelandIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3.5 10.5L12 4l8.5 6.5" />
      <path d="M5.5 9.5V19h13V9.5" />
      <path d="M10 19v-5h4v5" />
    </svg>
  );
}

/**
 * 首页游戏功能区（2026-12-31 去重升级）：
 * - 卡 1「核心常用」：3×2 带图标与实时状态副标题的高频核心入口，支持右上角「调整顺序」存 localStorage；
 * - 卡 2「扩展玩法」：4×1 整齐排列的游戏扩展小功能（珍稀日历 / 精灵赐福 / 附近奇遇 / 家园记录），
 *   与下方「工具与设置」（纯 App 系统项）边界清晰。
 */
export function HomeCommonGridSection({ ctx }: SectionProps) {
  const [order, setOrder] = useState<HomeCommonId[]>(() => readHomeGridOrder());
  const [editing, setEditing] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);

  const points = useProfilePoints(ctx.accountId);
  const manualEntries = useManualEntries();
  const rareEvents = useMemo(
    () => mergeRareEvents(ctx.snapshots, manualEntries),
    [ctx.snapshots, manualEntries],
  );
  const nearbyStats = useNearbyCardStats();

  const totalPets = useMemo(
    () => ctx.snapshots.reduce((sum, snap) => sum + snap.pets.length, 0),
    [ctx.snapshots],
  );
  const eggTotal = ctx.todos.eggTotal ?? 0;
  const eggPending = ctx.todos.eggPending ?? 0;
  const eggListed = ctx.todos.eggListed ?? 0;
  const activeOrders = points.toShip + points.toConfirm;
  const nearbyCount = nearbyStats.pets;

  const inventorySubtitle = totalPets > 0 ? `已同步 ${totalPets} 只` : '待同步';
  const eggStockSubtitle =
    eggTotal > 0
      ? eggPending > 0
        ? `库存 ${eggTotal} · 待标 ${eggPending}`
        : `库存 ${eggTotal} 颗`
      : '暂无蛋仓';
  const marketSubtitle =
    eggListed > 0 && activeOrders > 0
      ? `在售 ${eggListed} · 订单 ${activeOrders}`
      : activeOrders > 0
        ? `进行中 ${activeOrders} 单`
        : eggListed > 0
          ? `在售 ${eggListed} 颗`
          : '逛逛集市';

  const tileMap: Record<HomeCommonId, CoreTileDef> = {
    inventory: {
      id: 'inventory',
      label: '精灵背包',
      subtitle: inventorySubtitle,
      icon: <InventoryIcon />,
      onClick: () => ctx.onGoCollection?.({ kind: 'inventory' }),
    },
    'egg-stock': {
      id: 'egg-stock',
      label: '我的蛋仓',
      subtitle: eggStockSubtitle,
      icon: <EggStockIcon />,
      badge: eggPending > 0 ? String(eggPending) : null,
      onClick: () => ctx.onGoEggStock(),
    },
    market: {
      id: 'market',
      label: '换蛋集市',
      subtitle: marketSubtitle,
      icon: <MarketIcon />,
      dot: activeOrders > 0,
      dotLabel: activeOrders > 0 ? `${activeOrders} 笔待处理订单` : undefined,
      onClick: () => (ctx.onGoMarket ? ctx.onGoMarket() : ctx.onGoShelf()),
    },
    dashboard: {
      id: 'dashboard',
      label: '配窝看板',
      subtitle: '查看配窝建议',
      icon: <DashboardIcon />,
      onClick: () => ctx.onGoDashboard?.(),
    },
    pokedex: {
      id: 'pokedex',
      label: '精灵图鉴',
      subtitle: `${species.length} 形态`,
      icon: <PokedexIcon />,
      onClick: () => ctx.onGoCollection?.({ kind: 'pokedex' }),
    },
    mothers: {
      id: 'mothers',
      label: '母本种公',
      subtitle: '收集与推荐',
      icon: <MothersIcon />,
      onClick: () => ctx.onGoCollection?.({ kind: 'mothers', status: 'missing' }),
    },
  };

  const extraTiles: readonly ExtraTileDef[] = [
    {
      id: 'rare-calendar',
      label: '珍稀日历',
      icon: <CalendarIcon />,
      badge: rareEvents.length > 0 ? String(rareEvents.length) : null,
      onClick: () => setCalendarOpen(true),
    },
    {
      id: 'blessing',
      label: '精灵赐福',
      icon: <BlessingIcon />,
      onClick: ctx.onGoBlessing,
    },
    {
      id: 'nearby',
      label: '附近奇遇',
      icon: <NearbyIcon />,
      badge: nearbyCount > 0 ? String(nearbyCount) : null,
      onClick: ctx.onGoNearby,
    },
    {
      id: 'homeland',
      label: '家园记录',
      icon: <HomelandIcon />,
      onClick: ctx.onGoHome,
    },
  ];

  const handleTileClick = (index: number, tile: CoreTileDef) => {
    if (!editing) {
      tile.onClick();
      return;
    }
    if (selectedIndex === null) {
      setSelectedIndex(index);
      return;
    }
    if (selectedIndex === index) {
      setSelectedIndex(null);
      return;
    }
    const next = swapHomeGridItems(order, selectedIndex, index);
    setOrder(next);
    saveHomeGridOrder(next);
    setSelectedIndex(null);
  };

  const toggleEditing = () => {
    if (editing) {
      saveHomeGridOrder(order);
      setEditing(false);
      setSelectedIndex(null);
    } else {
      setEditing(true);
      setSelectedIndex(null);
    }
  };

  const handleResetOrder = () => {
    const next = resetHomeGridOrder();
    setOrder(next);
    setSelectedIndex(null);
  };

  return (
    <section
      data-section="common-grid"
      data-testid="home-common-grid-section"
      className="flex flex-col gap-2.5"
    >
      {/* 卡 1：核心常用（3×2 带实时状态副标题图标卡片） */}
      <div
        data-kit="card"
        data-testid="home-common-card"
        className="rounded-card border border-line bg-surface p-s3 shadow-card"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-body font-semibold text-ink-strong">核心常用</h2>
          <div className="flex shrink-0 items-center gap-1.5">
            {editing ? (
              <button
                type="button"
                data-testid="home-grid-reset"
                onClick={handleResetOrder}
                className="inline-flex min-h-6 items-center rounded-tile border border-line bg-surface px-2 text-caption text-ink-muted transition-colors active:bg-surface-sunken"
              >
                恢复默认
              </button>
            ) : null}
            <button
              type="button"
              data-testid="home-grid-sort-toggle"
              aria-pressed={editing}
              onClick={toggleEditing}
              className={`inline-flex min-h-6 items-center rounded-tile px-2 text-caption font-medium transition-colors ${
                editing
                  ? 'border border-accent bg-accent text-on-accent'
                  : 'border border-line bg-surface text-ink-muted active:bg-surface-sunken'
              }`}
            >
              {editing ? '完成' : '调整顺序'}
            </button>
          </div>
        </div>

        {editing ? (
          <p
            data-testid="home-grid-sort-hint"
            className="mt-1.5 rounded-tile bg-accent-soft px-2.5 py-1 text-caption text-accent-strong"
          >
            {selectedIndex === null
              ? '点选第一项，再点另一项即可互换位置'
              : `已选中「${tileMap[order[selectedIndex]!].label}」，再点另一项互换`}
          </p>
        ) : null}

        <div
          data-testid="home-common-grid"
          data-editing={editing ? 'true' : 'false'}
          className="mt-2.5 grid grid-cols-3 gap-2"
        >
          {order.map((id, index) => {
            const tile = tileMap[id];
            const selected = editing && selectedIndex === index;
            return (
              <button
                key={tile.id}
                type="button"
                data-testid={`home-grid-tile-${tile.id}`}
                data-grid-id={tile.id}
                aria-pressed={editing ? selected : undefined}
                onClick={() => handleTileClick(index, tile)}
                className={`relative flex min-h-[88px] min-w-0 flex-col items-center justify-center gap-1 rounded-tile border px-1.5 py-2 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  selected
                    ? 'border-accent bg-accent-soft ring-2 ring-accent'
                    : editing
                      ? 'border-dashed border-accent-line bg-surface-sunken/70 active:bg-accent-soft'
                      : 'border-line-soft bg-surface-sunken/50 active:bg-surface-sunken'
                }`}
              >
                {tile.badge && !editing ? (
                  <span
                    data-testid={`home-grid-badge-${tile.id}`}
                    className="absolute right-1.5 top-1.5 inline-flex min-w-[16px] items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold leading-[16px] text-on-accent tabular-nums"
                  >
                    {tile.badge}
                  </span>
                ) : null}
                {tile.dot && !tile.badge && !editing ? (
                  <span
                    data-testid={`home-grid-dot-${tile.id}`}
                    aria-label={tile.dotLabel}
                    className="absolute right-2 top-2 inline-block size-2 rounded-full bg-danger"
                  />
                ) : null}
                {editing ? (
                  <span className="absolute right-1.5 top-1 text-[10px] font-semibold text-ink-muted tabular-nums">
                    {index + 1}
                  </span>
                ) : null}
                <span
                  aria-hidden
                  className="flex size-9 shrink-0 items-center justify-center rounded-tile bg-accent-soft text-accent-strong"
                >
                  {tile.icon}
                </span>
                <span className="w-full truncate text-xs font-semibold leading-tight text-ink-strong">
                  {tile.label}
                </span>
                <span
                  data-testid={`home-grid-sub-${tile.id}`}
                  className="w-full truncate text-[10px] leading-tight text-ink-muted tabular-nums"
                >
                  {tile.subtitle}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 卡 2：扩展玩法（4×1 整齐一行，归属游戏功能模块） */}
      <div
        data-kit="card"
        data-testid="home-extra-card"
        className="rounded-card border border-line bg-surface p-s3 shadow-card"
      >
        <h2 className="text-body font-semibold text-ink-strong">扩展玩法</h2>
        <div className="mt-2.5 grid grid-cols-4 gap-2" data-testid="home-extra-grid">
          {extraTiles.map((tile) => (
            <button
              key={tile.id}
              type="button"
              data-testid={`home-extra-tile-${tile.id}`}
              onClick={tile.onClick}
              disabled={!tile.onClick}
              className="relative flex min-h-[76px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-tile border border-line-soft bg-surface-sunken/50 px-1 py-2 text-center transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
            >
              {tile.badge ? (
                <span
                  data-testid={`home-extra-badge-${tile.id}`}
                  className="absolute right-1.5 top-1.5 inline-flex min-w-[16px] items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold leading-[16px] text-on-accent tabular-nums"
                >
                  {tile.badge}
                </span>
              ) : null}
              <span
                aria-hidden
                className="flex size-9 shrink-0 items-center justify-center rounded-tile bg-accent-soft text-accent-strong"
              >
                {tile.icon}
              </span>
              <span className="w-full truncate text-[11px] font-medium leading-tight text-ink sm:text-xs">
                {tile.label}
              </span>
            </button>
          ))}
        </div>
      </div>

      <RareCalendarOverlay
        open={calendarOpen}
        onClose={() => setCalendarOpen(false)}
        snapshots={ctx.snapshots}
      />
    </section>
  );
}
