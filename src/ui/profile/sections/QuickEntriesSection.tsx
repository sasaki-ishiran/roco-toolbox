import type { KeyboardEvent, ReactNode } from 'react';
import { Card } from '../../kit';
import type { SectionProps } from '../types';
import { useProfilePoints } from '../points/useProfilePoints';
import { formatPoints } from '../points/pointsFormat';
import { BotPointsBindSection } from '../points/BotPointsBindSection';
import { PointsRewardsSection, type PointsTaskAction } from '../points/PointsRewardsSection';

/**
 * 「我的」页四个高频入口（2026-12-07，替换旧的「蛋仓 / 小组」两卡）。
 *
 * 规格只认两份材料：
 * - `D:\roco-build\wt-market-1206\docs\preview\my-page.html`（1:1 真实 CSS 版）
 * - 同目录 `pairing-2026-12-06/我的页-对齐表.md`
 *
 * 顺序：我的蛋仓 / 我的积分 / 我的货架 / 我的订单（2×2）。
 * - 蛋仓徽标 = 待标注数（与货架/订单同款数字徽标）；第二行「共有 N · 待标注 M」；
 *   2026-12-18 用户口径：徽标只写数字，不再盖住标题；
 * - 积分卡右上角是签到按钮（不是徽标），卡身是可用积分；点卡身进积分明细，点按钮只签到；
 * - 货架徽标 = 在售数；订单徽标 = 待发货 + 待确认收货。
 * - 「我的小组」入口已删除，不再出现 `profile-section-groups`。
 */

/**
 * 卡片底座复用 `Card`（圆角 / 描边 / 底色 / 阴影 / p-s3）；这里只补四入口的
 * 10px 内边距、96/92 高度和整卡点击态。`ICON_BOX` / `BADGE` 是入口卡专用尺寸，
 * kit 没有对应常量（Chip 是通用组件，尺寸不同），保留在本文件。
 */
const CARD =
  'h-full min-h-24 w-full cursor-pointer !p-[10px] text-left transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent max-[340px]:min-h-[92px] max-[340px]:!p-2 [&>div]:h-full';

const GRID =
  'grid grid-cols-2 items-stretch gap-2.5 max-[340px]:gap-2';

const ICON_BOX =
  'flex size-9 shrink-0 items-center justify-center rounded-tile bg-accent-soft text-accent-strong max-[380px]:size-8 max-[340px]:size-7';

const ICON =
  'size-6 max-[340px]:size-5';

const TITLE =
  'min-w-0 flex-1 truncate text-body font-semibold text-ink-strong max-[380px]:text-[12px] max-[380px]:leading-4 max-[340px]:text-[11px] max-[340px]:leading-[15px]';

const BADGE =
  'inline-flex min-h-5 shrink-0 items-center rounded-chip px-1.5 text-caption font-semibold max-[380px]:px-1 max-[380px]:text-[9px] max-[340px]:min-h-[15px] max-[340px]:px-px max-[340px]:text-[8px]';

const SUB =
  // 2026-12-14 设计检查：窄屏 10.5px 特例去掉，统一 text-meta
  'mt-1 truncate pl-[44px] text-meta leading-tight text-ink-muted max-[380px]:pl-10 max-[340px]:pl-9';

/** 蛋仓第二行是「共有 N · 待标注 M」，比其它卡副文案长：占满整卡宽度，不截断（390/320 都能完整显示）。 */
const EGG_SUB =
  'mt-1 pl-0 text-meta leading-tight text-ink-muted whitespace-nowrap max-[340px]:text-[11px]';

/** 整卡可点时补键盘：Enter / 空格等同点击。 */
const activateOnKey = (action: () => void) => (event: KeyboardEvent<HTMLElement>) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  action();
};

function CardShell({
  children,
  testId,
  label,
  onClick,
}: {
  children: ReactNode;
  testId: string;
  label: string;
  onClick: () => void;
}) {
  return (
    <Card
      role="button"
      tabIndex={0}
      aria-label={label}
      testId={testId}
      onClick={onClick}
      onKeyDown={activateOnKey(onClick)}
      className={CARD}
    >
      <div className="flex h-full flex-col">{children}</div>
    </Card>
  );
}

function Row({
  icon,
  iconTestId,
  title,
  badge,
}: {
  icon: ReactNode;
  iconTestId: string;
  title: ReactNode;
  badge: ReactNode;
}) {
  return (
    <div className="flex items-center gap-1">
      <span className={ICON_BOX} aria-hidden data-testid={iconTestId}>
        {icon}
      </span>
      <span className={TITLE}>{title}</span>
      {badge}
    </div>
  );
}

/** 订单=清单、货架=框线+实心蛋、积分=星章、蛋仓=空心蛋+星（用户 2026-12-07 定稿 SVG）。 */
function EggIcon() {
  return (
    <svg viewBox="0 0 24 24" className={ICON} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>
      <path d="M12 20C8.5 20 6 17 6 13C6 8.5 8.5 4 12 4C15.5 4 18 8.5 18 13C18 17 15.5 20 12 20Z" />
      <path transform="translate(12 12) scale(2)" fill="currentColor" stroke="none" d="M0-1.4L.4-.4L1.4 0L.4.4L0 1.4L-.4.4L-1.4 0L-.4-.4Z" />
    </svg>
  );
}

function PointsIcon() {
  return (
    <svg viewBox="0 0 24 24" className={ICON} fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
      <circle cx="12" cy="12" r="7.5" />
      <path transform="translate(12 12) scale(3.5)" fill="currentColor" stroke="none" d="M0-1.4L.4-.4L1.4 0L.4.4L0 1.4L-.4.4L-1.4 0L-.4-.4Z" />
    </svg>
  );
}

function OrdersIcon() {
  return (
    <svg viewBox="0 0 24 24" className={ICON} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="5" y="3.5" width="14" height="17" rx="2.5" />
      <path d="M8.5 9h7M8.5 12.5h7M8.5 16h4.5" strokeWidth="2" />
    </svg>
  );
}

function ShelfIcon() {
  return (
    <svg viewBox="0 0 24 24" className={ICON} fill="none" aria-hidden>
      <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3.5" y="3.5" width="17" height="17" rx="1.2" />
        <path d="M3.5 12h17" />
      </g>
      <g fill="currentColor">
        <path transform="translate(8.5 11.2)" d="M0 0C-1.2 0-2.2-1.2-2.2-2.6C-2.2-4.4-1.4-5.8 0-5.8C1.4-5.8 2.2-4.4 2.2-2.6C2.2-1.2 1.2 0 0 0Z" />
        <path transform="translate(8.5 19.7)" d="M0 0C-1.2 0-2.2-1.2-2.2-2.6C-2.2-4.4-1.4-5.8 0-5.8C1.4-5.8 2.2-4.4 2.2-2.6C2.2-1.2 1.2 0 0 0Z" />
        <path transform="translate(15.5 19.7)" d="M0 0C-1.2 0-2.2-1.2-2.2-2.6C-2.2-4.4-1.4-5.8 0-5.8C1.4-5.8 2.2-4.4 2.2-2.6C2.2-1.2 1.2 0 0 0Z" />
        <path transform="translate(15.5 7.4) scale(1.7)" d="M0-1.4L.4-.4L1.4 0L.4.4L0 1.4L-.4.4L-1.4 0L-.4-.4Z" />
      </g>
    </svg>
  );
}

export function QuickEntriesSection({ ctx }: SectionProps) {
  const points = useProfilePoints(ctx.accountId);
  // 蛋仓数字来自同一次 `egg-matching` 读取（useProfileTodos），取不到就写 0，卡片不藏。
  const pendingLabels = ctx.todos.eggPending ?? 0;
  const eggTotal = ctx.todos.eggTotal ?? 0;
  const listed = ctx.todos.eggListed ?? 0;
  const orderCount = points.toShip + points.toConfirm;

  const canHandleTaskAction = (taskAction: PointsTaskAction): boolean => {
    switch (taskAction) {
      case 'blessing':
        return Boolean(ctx.onGoBlessing);
      case 'goal':
        return Boolean(ctx.onGoDashboard);
      case 'shelf':
      case 'market':
      case 'signin':
        return true;
      case 'bind_bot':
      case 'sync':
        return false;
    }
  };

  const handleTaskAction = (taskAction: PointsTaskAction) => {
    switch (taskAction) {
      case 'blessing':
        ctx.onGoBlessing?.();
        break;
      case 'shelf':
        ctx.onGoShelf();
        break;
      case 'goal':
        ctx.onGoDashboard?.();
        break;
      case 'market':
        if (ctx.onGoMarket) ctx.onGoMarket();
        else ctx.onGoShelf();
        break;
      case 'signin':
        ctx.onGoPoints();
        break;
      default:
        break;
    }
  };

  return (
    <div data-section="quick-entries" data-testid="profile-quick-entries" className={GRID}>
      <CardShell testId="profile-egg-card" label="我的蛋仓" onClick={ctx.onGoEggStock}>
        <Row
          icon={<EggIcon />}
          iconTestId="profile-entry-egg-icon"
          title={<span data-testid="profile-entry-egg-stock">我的蛋仓</span>}
          badge={
            <span
              data-testid="profile-egg-badge"
              className={`${BADGE} border border-accent-line bg-accent-soft text-accent-strong`}
            >
              {pendingLabels}
            </span>
          }
        />
        <p className={EGG_SUB} data-testid="profile-egg-sub">
          共有 {eggTotal} · 待标注 {pendingLabels}
        </p>
      </CardShell>

      <Card
        role="button"
        tabIndex={0}
        aria-label="我的积分"
        testId="profile-entry-points"
        onClick={ctx.onGoPoints}
        onKeyDown={(event) => {
          // 焦点在签到按钮上时，Enter/空格归按钮，不再触发整卡跳转。
          if (event.target !== event.currentTarget) return;
          activateOnKey(ctx.onGoPoints)(event);
        }}
        className={CARD}
      >
        <div className="flex h-full flex-col">
          <div className="flex items-center gap-1">
            <span className={ICON_BOX} aria-hidden data-testid="profile-entry-points-icon">
              <PointsIcon />
            </span>
            <span className={TITLE} data-testid="profile-entry-points-title">
              我的积分
            </span>
            {/* 2026-12-14 设计检查：触区 44×44；字号 10.5/9.5 → 语义 text-meta */}
            <button
              type="button"
              data-testid="profile-entry-points-signin"
              disabled={points.available == null || points.signedToday || points.pending}
              title={points.available == null ? '登录后查看' : points.error || undefined}
              onClick={(event) => {
                // 点签到只签到，不跳积分明细（2026-12-06 口径）。
                event.stopPropagation();
                points.signIn();
              }}
              className={`inline-flex min-h-6 shrink-0 items-center justify-center rounded-md px-2 text-meta font-semibold transition-colors max-[340px]:px-1.5 ${
                points.available == null || points.signedToday
                  ? 'border border-line bg-surface text-ink-muted'
                  : 'border border-accent bg-accent text-on-accent active:opacity-80'
              }`}
            >
              {points.available == null
                ? '签到'
                : points.signedToday
                  ? '已签'
                  : points.pending
                    ? '签到中'
                    : '签到'}
            </button>
          </div>
          <div
            data-testid="profile-entry-points-line"
            className="mt-1.5 flex min-w-0 items-baseline gap-[5px] whitespace-nowrap"
          >
            {points.available == null ? (
              <span
                data-testid="profile-entry-points-value"
                className="text-meta font-semibold leading-none text-ink-muted"
              >
                登录后查看
              </span>
            ) : (
              <>
                {/* 2026-12-14 复验收尾：20px 特例并入 text-hero，收敛字号档数 */}
                <span
                  data-testid="profile-entry-points-value"
                  className="text-hero font-bold leading-none tracking-[-.2px] text-emerald-600"
                >
                  {formatPoints(points.available)}
                </span>
                <span className="text-meta leading-none text-ink-muted" data-testid="profile-entry-points-unit">
                  分
                </span>
              </>
            )}
          </div>
          <BotPointsBindSection accountId={ctx.accountId} />
          <PointsRewardsSection
            accountId={ctx.accountId}
            onTaskAction={handleTaskAction}
            canHandleAction={canHandleTaskAction}
          />
        </div>
      </Card>

      <CardShell testId="profile-shelf-card" label="我的货架" onClick={ctx.onGoShelf}>
        <Row
          icon={<ShelfIcon />}
          iconTestId="profile-entry-shelf-icon"
          title={<span data-testid="profile-entry-shelf">我的货架</span>}
          badge={
            <span
              data-testid="profile-shelf-badge"
              className={`${BADGE} border border-accent-line bg-accent-soft text-accent-strong`}
            >
              {listed}
            </span>
          }
        />
        <p className={SUB} data-testid="profile-shelf-sub">在售 {listed} 颗</p>
      </CardShell>

      <CardShell testId="profile-order-card" label="我的订单" onClick={ctx.onGoOrders}>
        <Row
          icon={<OrdersIcon />}
          iconTestId="profile-entry-orders-icon"
          title={<span data-testid="profile-entry-orders">我的订单</span>}
          badge={
            <span
              data-testid="profile-order-badge"
              className={`${BADGE} border border-accent-line bg-accent-soft text-accent-strong`}
            >
              {orderCount}
            </span>
          }
        />
        <p className={SUB} data-testid="profile-order-sub">
          待发货 {points.toShip} · 待确认 {points.toConfirm}
        </p>
      </CardShell>
    </div>
  );
}
