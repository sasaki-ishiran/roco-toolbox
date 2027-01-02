import { useEffect, useState } from 'react';
import type { AppPage } from './navigation';
import { readAccountId, subscribeSession } from '../api/session';
import { useOrderBadge } from './market/orderBadge';
import { SegmentedTabs } from './primitives/SegmentedTabs';
import { useLandscape } from './useWideLandscape';

export type TabId = AppPage;

export interface TabNavProps {
  active: TabId;
  onChange: (tab: TabId) => void;
  /** 拓展玩法浮层覆盖时保持挂载不卸载（杜绝退出时高度跳动），仅对辅助技术隐藏并禁点 */
  hiddenByOverlay?: boolean;
}

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'profile', label: '首页' },
  { id: 'dashboard', label: '看板' },
  { id: 'collection', label: '收集' },
  { id: 'groups', label: '换蛋' },
];

/**
 * 主导航（2026-12-29 收敛为 4 主 Tab：首页 / 看板 / 收集 / 换蛋）。
 *
 * 「附近」与「家园」不再占顶栏一级 Tab，由首页小组件与宫格 1 步直达，
 * 进入后顶栏高亮仍归「首页」，同时保留独立页面埋点（tab_view）。
 * 「换蛋」上的红点数字 = **待发货 + 待确认收货**（服务端订单同一份快照）。
 */
export function TabNav({ active, onChange, hiddenByOverlay = false }: TabNavProps) {
  const [accountId, setAccountId] = useState<string | null>(() => readAccountId());
  useEffect(() => subscribeSession(() => setAccountId(readAccountId())), []);
  const orderBadge = useOrderBadge(accountId);
  // 横屏左侧整栏竖排（2026-12-14 回归修复）：页签改纵向，滑块随之走 Y 轴。
  const landscape = useLandscape();
  return (
    <nav
      className={`border-b border-line-soft bg-surface px-2${hiddenByOverlay ? ' pointer-events-none' : ''}`}
      data-tour="tab-nav"
      aria-hidden={hiddenByOverlay ? true : undefined}
    >
      <SegmentedTabs
        orientation={landscape ? 'vertical' : 'horizontal'}
        items={TABS.map((tab) => {
          const badge = tab.id === 'groups' ? orderBadge.total : 0;
          return {
            id: tab.id,
            label: tab.label,
            ariaCurrent: active === tab.id ? 'page' as const : undefined,
            dataTour: `tab-${tab.id}`,
            countNode: badge > 0 ? (
              <span
                className="inline-flex min-w-[16px] shrink-0 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold leading-[16px] text-white"
                data-testid="tab-badge-groups"
              >
                {badge > 99 ? '99+' : badge}
              </span>
            ) : undefined,
          };
        })}
        activeId={active}
        onChange={(id) => onChange(id as TabId)}
        ariaLabel="主导航"
        testId="tab-nav-segments"
        sliderTestId="tab-nav-slider"
        className="rounded-none border-0 bg-transparent [&>button]:min-h-[44px]"
      />
    </nav>
  );
}
