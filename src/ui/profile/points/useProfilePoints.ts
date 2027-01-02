import { useMemo, useState } from 'react';
import { hasSignedInToday, type PointsEntry } from '../../../domain/market';
import { signInMarketPoints, type SignInResult } from '../../../api/market';
import { serverLedgerToDomain, serverOrderToDomain, marketErrorText } from '../../market/marketServerModel';
import { refreshServerMarket, useServerMarket } from '../../market/serverMarketStore';

/**
 * 「我的」页的积分读模型（2026-12-07，2026-12-08 改为**只读服务端**）。
 *
 * 用户 2026-12-08 拍板：积分只存服务端，本地旧账本作废、不再读取、不再写入。
 * - 已登录且服务端快照就绪：`/api/points` + `/api/points/ledger`（同一份快照）；
 * - 未登录 / 401 / 还没回来：`available` / `settling` 为 `null`，UI 显示「登录后查看」，
 *   **不再回退本地账本数字**；
 * - 签到只调 `POST /api/points/signin`，成功与否以服务端返回为准。
 */
export const LOCAL_POINTS_ACCOUNT = 'local';

export interface ProfilePoints {
  owner: string;
  /** 可用积分；null = 未登录 / 服务端数据还没回来（UI 不能显示本地假数字）。 */
  available: number | null;
  /** 结算中积分；null 同 `available`。 */
  settling: number | null;
  signedToday: boolean;
  /** 本账号的流水，最新的在前；未登录 = 空数组。 */
  ledger: PointsEntry[];
  /** 签到记录（最近 7 条），最新的在前。 */
  signIns: PointsEntry[];
  /** 我的订单：待发货 / 待确认收货。 */
  toShip: number;
  toConfirm: number;
  /** 签到请求进行中（防重复提交）。 */
  pending: boolean;
  /** 签到失败提示；空串 = 没有错误。 */
  error: string;
  /** 签到并刷新服务端积分快照；返回接口结果（未发起请求时为 null）。 */
  signIn: () => Promise<SignInResult | null>;
}

const EMPTY_STATE = (): { listings: []; orders: []; ledger: [] } => ({
  listings: [],
  orders: [],
  ledger: [],
});

export function useProfilePoints(accountId: string | null): ProfilePoints {
  const server = useServerMarket(accountId);
  const owner = accountId || LOCAL_POINTS_ACCOUNT;
  const serverMode = Boolean(accountId) && server.loaded && server.status === 'ready';
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const serverOrders = useMemo(
    () => (serverMode ? (server.orders ?? []).map(serverOrderToDomain) : []),
    [serverMode, server.orders],
  );
  const serverLedger = useMemo(
    () => (serverMode && accountId ? (server.ledger ?? []).map((entry) => serverLedgerToDomain(entry, accountId)) : []),
    [serverMode, accountId, server.ledger],
  );

  const ledger = useMemo(
    () => (serverMode ? [...serverLedger].sort((a, b) => b.at - a.at) : []),
    [serverMode, serverLedger],
  );
  const signIns = useMemo(() => {
    // 签到记录只看最近 7 天（改动清单口径），最多 7 条。
    const since = Date.now() - 7 * 86_400_000;
    return ledger.filter((entry) => entry.reason === 'sign-in' && entry.at >= since).slice(0, 7);
  }, [ledger]);
  const signedState = useMemo(
    () => (serverMode
      ? { listings: [], orders: serverOrders, ledger: serverLedger }
      : EMPTY_STATE()),
    [serverMode, serverOrders, serverLedger],
  );
  const toShip = serverMode
    ? (server.orders ?? []).filter((order) => order.sellerAccountId === owner && order.status === 'settling').length
    : 0;
  const toConfirm = serverMode
    ? (server.orders ?? []).filter((order) =>
      order.buyerAccountId === owner && (order.status === 'settling' || order.status === 'shipped')).length
    : 0;

  const signIn = (): Promise<SignInResult | null> => {
    if (pending) return Promise.resolve(null);
    if (!accountId) {
      setError('登录后才能签到');
      return Promise.resolve(null);
    }
    setPending(true);
    setError('');
    return signInMarketPoints()
      .then(async (result) => {
        await refreshServerMarket(accountId);
        return result;
      })
      .catch((failure: unknown) => {
        setError(marketErrorText(failure));
        return null;
      })
      .finally(() => setPending(false));
  };

  return {
    owner,
    available: serverMode ? (server.points?.available ?? 0) : null,
    settling: serverMode ? (server.points?.settling ?? 0) : null,
    signedToday: serverMode ? hasSignedInToday(signedState, owner, Date.now()) : false,
    ledger,
    signIns,
    toShip,
    toConfirm,
    pending,
    error,
    signIn,
  };
}
