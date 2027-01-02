import { useCallback, useEffect, useState } from 'react';
import {
  claimPointsRewards,
  fetchPointsRewards,
  type PointsRewardsSummary,
} from '../../../api/pointsRewards';
import { marketErrorText } from '../../market/marketServerModel';
import { refreshServerMarket } from '../../market/serverMarketStore';

/**
 * 积分任务 / 邀请摘要的读模型（积分与任务融合页用）。
 *
 * 口径沿用 `PointsRewardsSection`：
 * - GET `/api/points/rewards` 自动评估并发放达标奖励；
 * - POST `/api/points/rewards/claim` 手动刷新可领奖励；
 * - newlyGrantedTotal > 0 时刷新同一份服务端积分快照。
 *
 * 这里不修改任何奖励规则，只负责加载、刷新和把接口返回的摘要交给页面。
 */
export interface ProfilePointsRewards {
  summary: PointsRewardsSummary | null;
  /** 正在读取首次 / 刷新摘要。 */
  loading: boolean;
  /** 手动刷新的请求进行中。 */
  pending: boolean;
  error: string;
  reload: () => void;
  claim: () => void;
  /** 绑定邀请码接口返回新摘要后写回，避免额外再请求一次。 */
  applySummary: (next: PointsRewardsSummary) => void;
}

export function usePointsRewards(accountId: string | null): ProfilePointsRewards {
  const [summary, setSummary] = useState<PointsRewardsSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    setSummary(null);
    setError('');
  }, [accountId]);

  useEffect(() => {
    if (!accountId) {
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    fetchPointsRewards()
      .then((next) => {
        if (!alive) return;
        setSummary(next);
        setError('');
        if (next.newlyGrantedTotal > 0) {
          void refreshServerMarket(accountId);
        }
      })
      .catch((failure: unknown) => {
        if (!alive) return;
        setError(marketErrorText(failure));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [accountId, reloadTick]);

  const reload = useCallback(() => setReloadTick((tick) => tick + 1), []);

  const applySummary = useCallback((next: PointsRewardsSummary) => {
    setSummary(next);
    setError('');
  }, []);

  const claim = useCallback(() => {
    if (!accountId || pending) return;
    setPending(true);
    setError('');
    claimPointsRewards()
      .then((next) => {
        setSummary(next);
        if (next.newlyGrantedTotal > 0) {
          void refreshServerMarket(accountId);
        }
      })
      .catch((failure: unknown) => setError(marketErrorText(failure)))
      .finally(() => setPending(false));
  }, [accountId, pending]);

  return { summary, loading, pending, error, reload, claim, applySummary };
}
