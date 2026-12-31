import type { AccountSnapshot } from '../../domain/parseBackup';
import type { SpeciesEntry } from '../../domain/types';
import type { MotherGroupDetail } from '../../shared/motherGroups';
import type { MarketView } from '../navigation';
import { EggMatchingHub } from './EggMatchingHub';

/**
 * 「换蛋」页的内容容器（2026-11-28 CLEAN2 从已删除的 `MotherGroupResources` 搬出）。
 *
 * 2026-12-08 S35 小组下线：只保留换蛋页真正用到的字段——
 * `EggMatchingHub` 自己用 `useEggMatching(groupId, me)` 读需求 / 蛋仓 / 订单，
 * 之前透传的 target / tasks / onClaim… 全都是没人读的死 props，一并删除。
 */
export interface GroupPlanHubProps {
  group: MotherGroupDetail;
  viewerAccountId: string;
  species: SpeciesEntry[];
  /** 本机背包：蛋仓 / 计划收集按它判定现蛋与产线。 */
  snapshots?: readonly AccountSnapshot[];
  onGoPlan?: () => void;
  /** 「我的」页的蛋仓入口直达：透传给换蛋页的蛋仓屏（2026-11-25 U2） */
  openStock?: boolean;
  /** 「我的」页的货架 / 订单入口直达：透传给集市（2026-12-07）。 */
  marketView?: MarketView | null;
  /** 2026-12-23 M3：「发布想收」→ 计划收集开新需求编辑器。 */
  openPlanDraft?: boolean;
  onPlanOpened?: () => void;
  /** 2026-12-31：首页「精灵赐福」直达换蛋 → 赐福。 */
  openBlessing?: boolean;
  onBlessingOpened?: () => void;
  onStockOpened?: () => void;
  /** 蛋仓屏「返回」的去向（2026-11-25 U3）：透传给蛋仓屏，不传 = 回换蛋页 */
  onStockBack?: () => void;
  stockBackLabel?: string;
}

export function GroupPlanHub({
  group,
  viewerAccountId,
  species,
  snapshots,
  onGoPlan,
  openStock,
  marketView,
  openPlanDraft,
  onPlanOpened,
  openBlessing,
  onBlessingOpened,
  onStockOpened,
  onStockBack,
  stockBackLabel,
}: GroupPlanHubProps) {
  return (
    <div>
      <EggMatchingHub
        groupId={group.group.id}
        viewerAccountId={viewerAccountId}
        species={species}
        snapshots={snapshots}
        onGoPlan={onGoPlan}
        openStock={openStock}
        marketView={marketView}
        openPlanDraft={openPlanDraft}
        onPlanOpened={onPlanOpened}
        openBlessing={openBlessing}
        onBlessingOpened={onBlessingOpened}
        onStockOpened={onStockOpened}
        onStockBack={onStockBack}
        stockBackLabel={stockBackLabel}
      />
    </div>
  );
}
