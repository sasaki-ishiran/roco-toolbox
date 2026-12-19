import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useSlidePanel } from './useSlidePanel';
import {
  CollapsibleRailContext,
  useCollapsibleRailContext,
  type CollapsibleRailContextValue,
} from './collapsibleRail';
import './rail.css';
import './slidePanel.css';

/* 横屏三栏骨架：主区 + 可收起的功能列 + 最右纵向标题栏；竖屏不套这一层。 */
export interface RailTestIds {
  scope?: string;
  main?: string;
  filters?: string;
  aside?: string;
  title?: string;
  back?: string;
  toggle?: string;
}

export interface RailLayoutProps {
  collapsed: boolean;
  /** 收起 / 展开由调用方持有（见 useRailCollapsed），这里只负责排版和滑入滑出 */
  children: ReactNode;
  /** 切换收起 / 展开（筛选列或内部右侧筛选页共用同一个状态） */
  onCollapsedChange?: (collapsed: boolean) => void;
  /** 功能列内容；不传 = 这页没有功能列，只留主区 + 标题栏 */
  filters?: ReactNode;
  /** 纵向标题栏（用 RailAside 组） */
  aside: ReactNode;
  className?: string;
  testIds?: RailTestIds;
}

export function RailLayout({
  collapsed,
  onCollapsedChange,
  children,
  filters,
  aside,
  className = '',
  testIds,
}: RailLayoutProps) {
  const hasFilters = filters != null;
  const filtersRef = useRef<HTMLDivElement>(null);
  const lastTriggerRef = useRef<HTMLElement | null>(null);
  const { requestToggle } = useSlidePanel(filtersRef, {
    open: !collapsed,
    enabled: hasFilters && onCollapsedChange != null,
    side: 'right',
    // 筛选列展开只把焦点落在列容器，不自动聚焦搜索框
    focusPanel: true,
    onOpenChange: (open) => onCollapsedChange?.(!open),
  });
  const slideContext = useMemo<CollapsibleRailContextValue>(
    () => ({
      open: !collapsed,
      enabled: hasFilters || onCollapsedChange != null,
      onOpenChange: (open) => onCollapsedChange?.(!open),
      requestToggle: (trigger) => {
        if (trigger) lastTriggerRef.current = trigger;
        requestToggle(trigger ?? lastTriggerRef.current);
      },
      getReturnTo: () => lastTriggerRef.current,
    }),
    [collapsed, hasFilters, onCollapsedChange, requestToggle],
  );
  return (
    <CollapsibleRailContext.Provider value={slideContext}>
      <div
        className={`rail-layout ${className}`.trim()}
        data-collapsed={collapsed ? 'true' : 'false'}
        data-has-filters={hasFilters ? 'true' : 'false'}
        data-testid={testIds?.scope}
      >
        <div className="rail-main" data-testid={testIds?.main}>
          {children}
        </div>
        {/* 筛选列常驻 DOM：收起 / 展开由 slidePanel 做 translate 位移，inert 让键盘 / 读屏都跳过 */}
        {hasFilters ? (
          <div
            ref={filtersRef}
            className="sp-panel rail-filters"
            data-side="right"
            data-open={collapsed ? 'false' : 'true'}
            data-collapsed={collapsed ? 'true' : 'false'}
            data-testid={testIds?.filters}
          >
            {filters}
          </div>
        ) : null}
        {aside}
      </div>
    </CollapsibleRailContext.Provider>
  );
}

export interface RailAsideProps {
  /** 页面标题（只用于标题栏的 aria-label；是否画出来见 hideTitle） */
  title: string;
  /** 不画页面标题（页名由左侧页签表达），标题仍留给 aria-label。 */
  hideTitle?: boolean;
  /** 折叠开关；不传 = 这页没有可收起的列 */
  collapse?: { collapsed: boolean; toggle: () => void };
  /** 返回动作，排在最上面（返回家园 / 返回换蛋） */
  back?: { label: string; onClick: () => void };
  /** 标题下方追加的内容（分区导航等） */
  children?: ReactNode;
  /** 新手引导锚点（data-tour）：横屏把顶栏收进标题栏的页，锚点跟着搬过来 */
  tour?: string;
  testIds?: RailTestIds;
}

export function RailAside({ title, hideTitle = false, collapse, back, children, tour, testIds }: RailAsideProps) {
  const slide = useCollapsibleRailContext();
  return (
    <aside className="rail-aside" data-testid={testIds?.aside} data-tour={tour} aria-label={`${title}标题栏`}>
      {back ? (
        <button
          type="button"
          onClick={back.onClick}
          title={back.label}
          className="rail-back"
          data-testid={testIds?.back}
        >
          {back.label}
        </button>
      ) : null}
      {hideTitle ? null : (
        <h2 className="rail-title" data-testid={testIds?.title}>
          {title}
        </h2>
      )}
      {children}
      {collapse ? (
        <button
          type="button"
          onClick={(event) => {
            if (slide) slide.requestToggle(event.currentTarget);
            else collapse.toggle();
          }}
          aria-expanded={!collapse.collapsed}
          aria-label={collapse.collapsed ? '展开筛选' : '收起筛选'}
          title={collapse.collapsed ? '展开筛选' : '收起筛选'}
          className="rail-toggle"
          data-testid={testIds?.toggle}
        >
          {collapse.collapsed ? '展开筛选' : '收起筛选'}
        </button>
      ) : null}
    </aside>
  );
}

/** 标题栏里的分区 / 子视图导航：按钮一行两个字，状态用 aria-pressed 表达。 */
export function RailNav({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rail-nav" role="group" aria-label={label}>
      {children}
    </div>
  );
}

export function RailNavItem({
  active,
  onClick,
  children,
  testId,
  title,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  testId?: string;
  /** 完整名称（按钮上只写两字），悬停与读屏用完整叫法 */
  title?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      data-testid={testId}
      title={title}
      className="rail-nav-item"
    >
      {children}
    </button>
  );
}

export function readRailCollapsed(key: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function saveRailCollapsed(key: string, collapsed: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, collapsed ? '1' : '0');
  } catch {
    /* 隐私模式 / 配额满：本次照样生效 */
  }
}

/* 折叠偏好按设备存 localStorage，不跟账号、不进云同步。 */
export function useRailCollapsed(key: string): { collapsed: boolean; toggle: () => void } {
  const [collapsed, setCollapsed] = useState(() => readRailCollapsed(key));
  const toggle = useCallback(() => {
    setCollapsed((current) => {
      saveRailCollapsed(key, !current);
      return !current;
    });
  }, [key]);
  return { collapsed, toggle };
}
