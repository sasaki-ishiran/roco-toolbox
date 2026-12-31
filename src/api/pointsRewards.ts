import { authFetch } from './session';
import { MarketApiError } from './market';

/**
 * 积分平滑过渡礼包、新手里程碑与轻量周期任务接口（2026-12-28）。
 *
 * 契约来自 `functions/_lib/pointsRewards.ts`：
 * - GET  `/api/points/rewards`：自动评估发放已达标奖励，返回进度摘要；
 * - POST `/api/points/rewards/claim`：同款幂等评估并发放。
 */
export type PointsRewardStatus = 'claimed' | 'available' | 'locked';

export interface PointsRewardItem {
  id: string;
  title: string;
  delta: number;
  status: PointsRewardStatus;
  progress?: { current: number; target: number };
  hint: string;
}

export interface GrantedRewardItem {
  grantKey: string;
  rewardType: string;
  delta: number;
  label: string;
}

export interface PointsInviteSummary {
  myCode: string | null;
  invitedCount: number;
  maxInvites: number | null;
  inviterDelta: number;
  inviteeDelta: number;
  totalEarned: number;
  canClaim: boolean;
  claimedCode: string | null;
  claimStatus: 'pending' | 'rewarded' | null;
}

export interface PointsRewardsSummary {
  balance: number;
  newlyGranted: GrantedRewardItem[];
  newlyGrantedTotal: number;
  migration: PointsRewardItem[];
  onboarding: PointsRewardItem[];
  periodic: PointsRewardItem[];
  invite?: PointsInviteSummary;
}

const networkError = (): MarketApiError =>
  new MarketApiError(0, 'NETWORK', '网络连接失败，请重试');

async function request(path: string, init: RequestInit = {}): Promise<PointsRewardsSummary> {
  let response: Response;
  try {
    response = await authFetch(path, init);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/登录|401|UNAUTHENTICATED/i.test(message)) {
      throw new MarketApiError(401, 'UNAUTHENTICATED', message || '请先登录');
    }
    throw networkError();
  }

  const text = await response.text().catch(() => '');
  let data: Record<string, unknown> | null = null;
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const code = typeof data?.code === 'string' ? data.code : `HTTP_${response.status}`;
    const message = typeof data?.error === 'string' ? data.error : `请求失败（${response.status}）`;
    if (response.status === 401) {
      throw new MarketApiError(401, 'UNAUTHENTICATED', message);
    }
    throw new MarketApiError(response.status, code, message);
  }
  if (
    !data ||
    data.ok !== true ||
    !Array.isArray(data.migration) ||
    !Array.isArray(data.onboarding) ||
    !Array.isArray(data.periodic)
  ) {
    throw new MarketApiError(502, 'INVALID_RESPONSE', '服务返回格式不正确，请刷新重试');
  }
  const inviteRaw =
    data.invite && typeof data.invite === 'object'
      ? (data.invite as Record<string, unknown>)
      : null;
  const invite: PointsInviteSummary | undefined = inviteRaw
    ? {
        myCode: typeof inviteRaw.myCode === 'string' ? inviteRaw.myCode : null,
        invitedCount: typeof inviteRaw.invitedCount === 'number' ? inviteRaw.invitedCount : 0,
        maxInvites:
          typeof inviteRaw.maxInvites === 'number' && inviteRaw.maxInvites > 0
            ? inviteRaw.maxInvites
            : null,
        inviterDelta: typeof inviteRaw.inviterDelta === 'number' ? inviteRaw.inviterDelta : 500,
        inviteeDelta: typeof inviteRaw.inviteeDelta === 'number' ? inviteRaw.inviteeDelta : 100,
        totalEarned: typeof inviteRaw.totalEarned === 'number' ? inviteRaw.totalEarned : 0,
        canClaim: inviteRaw.canClaim === true,
        claimedCode: typeof inviteRaw.claimedCode === 'string' ? inviteRaw.claimedCode : null,
        claimStatus:
          inviteRaw.claimStatus === 'rewarded'
            ? 'rewarded'
            : inviteRaw.claimStatus === 'pending'
              ? 'pending'
              : null,
      }
    : undefined;

  return {
    balance: typeof data.balance === 'number' ? data.balance : 0,
    newlyGranted: Array.isArray(data.newlyGranted) ? (data.newlyGranted as GrantedRewardItem[]) : [],
    newlyGrantedTotal: typeof data.newlyGrantedTotal === 'number' ? data.newlyGrantedTotal : 0,
    migration: data.migration as PointsRewardItem[],
    onboarding: data.onboarding as PointsRewardItem[],
    periodic: data.periodic as PointsRewardItem[],
    invite,
  };
}

/** GET /api/points/rewards：拉取积分奖励与周期任务进度，同时自动发放已达标奖励。 */
export function fetchPointsRewards(): Promise<PointsRewardsSummary> {
  return request('/api/points/rewards');
}

/** POST /api/points/rewards/claim：手动触发幂等检查并发放已达标奖励。 */
export function claimPointsRewards(): Promise<PointsRewardsSummary> {
  return request('/api/points/rewards/claim', { method: 'POST' });
}

/** POST /api/points/rewards/invite/claim：新用户填写好友邀请码并尝试触发双边发分。 */
export function claimPointsInviteCode(code: string): Promise<PointsRewardsSummary> {
  return request('/api/points/rewards/invite/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
}
