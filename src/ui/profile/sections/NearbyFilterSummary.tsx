import { NearbyAlertSummaryCard } from '../../NearbyAlertSummaryCard';
import { PanelCollapseButton } from './PanelCollapseButton';

/**
 * 首页「精灵出现提醒」摘要卡（2027-01-01 重构）：
 * 只读附近页已有 store，通过「调整 ›」回到附近页打开统一设置抽屉。
 */
export interface NearbyFilterSummaryProps {
  /** 附近目标名单里的数量（= 本机目标数） */
  targets: number;
  onGoNearby: () => void;
  /** 标题行右侧的「收起」；不传就不画（组件单测直接渲染时用） */
  onCollapse?: () => void;
  testId?: string;
}

export function NearbyFilterSummary({
  targets,
  onGoNearby,
  onCollapse,
  testId = 'profile-nearby-summary',
}: NearbyFilterSummaryProps) {
  return (
    <NearbyAlertSummaryCard
      targetsCount={targets}
      onAdjust={onGoNearby}
      headerExtra={onCollapse ? <PanelCollapseButton onClick={onCollapse} /> : undefined}
      testId={testId}
      adjustTestId="profile-nearby-summary-goto"
      itemTestIds={{
        range: 'profile-nearby-range',
        species: 'profile-nearby-species',
        condition: 'profile-nearby-target',
        mode: 'profile-nearby-mode',
      }}
    />
  );
}
