import { useEffect, useState } from 'react';
import type { AppPage } from './navigation';
import { readAccountId, subscribeSession } from '../api/session';
import { useOrderBadge } from './market/orderBadge';
import { SegmentedTabs } from './primitives/SegmentedTabs';
import { useLandscape } from './useWideLandscape';
import { isEavonOffline } from '../shared/eavonOffline';

export type TabId = AppPage;

export interface TabNavProps {
  active: TabId;
  onChange: (tab: TabId) => void;
}

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'dashboard', label: '看板' },
  { id: 'home', label: '家园' },
  { id: 'collection', label: '收集' },
  { id: 'groups', label: '换蛋' },
  { id: 'profile', label: '我的' },
];

/**
 * 主导航（2026-11-21 五入口；2026-12-06 集市并进「换蛋」后恢复五个）。
 *
 * 「附近」不再是独立页签：它挂进「我的 · 游戏数据」（页面仍是 `nearby`，
 * 由 App 渲染成我的页里的「附近」子视图，见 Profile 的 dataView）。
 * 「小组」的管理入口搬进「我的 · 小组」后，这个页签只剩换蛋/集市，因此改名叫「换蛋」。
 * 「换蛋」上的红点数字 = **待发货 + 待确认收货**（服务端订单同一份快照，2026-12-08）。
 */
export function TabNav({ active, onChange }: TabNavProps) {
  const [accountId, setAccountId] = useState<string | null>(() => readAccountId());
  useEffect(() => subscribeSession(() => setAccountId(readAccountId())), []);
  const orderBadge = useOrderBadge(accountId);
  // 离线自持包没有换蛋页（集市 / 蛋仓都不在）：页签去掉 groups，剩 看板 / 家园 / 收集 / 我的。
  const tabs = isEavonOffline() ? TABS.filter((tab) => tab.id !== 'groups') : TABS;
  // 横屏左侧整栏竖排（2026-12-14 回归修复）：页签改纵向，滑块随之走 Y 轴。
  const landscape = useLandscape();
  return (
    <nav className="border-b border-line-soft bg-surface px-2" data-tour="tab-nav">
      <SegmentedTabs
        orientation={landscape ? 'vertical' : 'horizontal'}
        items={tabs.map((tab) => {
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
