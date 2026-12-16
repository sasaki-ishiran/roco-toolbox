/**
 * 无数据时的统一空态。
 *
 * 2026-11-28 CLEAN2：文件导入删除后，空态只指向「采集 / 登录同步」这两条真实路径，
 * 不再让用户去找不存在的「导入数据」按钮。
 */
import { Button } from './primitives/Button';
import { StateNotice } from './primitives/StateNotice';

export interface EmptyStateProps {
  /** 跳到「我的 · 采集与同步」；不给时只显示文案（用于无法导航的场景） */
  onGoImport?: () => void;
  /** 按钮文案；默认「去采集 / 同步」，其它页面可覆盖。 */
  actionLabel?: string;
}

export function EmptyState({ onGoImport, actionLabel = '去采集 / 同步' }: EmptyStateProps = {}) {
  // EC1（2026-12-15）：只留居中按钮，移除标题与引导文案；testId 锚点保留。
  return (
    <StateNotice
      kind="empty-data"
      layout="stacked-center"
      testId="empty-state"
      action={
        onGoImport ? (
          <Button onClick={onGoImport} data-testid="empty-go-import">
            {actionLabel}
          </Button>
        ) : undefined
      }
    />
  );
}
