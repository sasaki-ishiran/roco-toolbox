import type { PointsReason } from '../../../domain/market';

/** 积分千分位（1,240）；不用 Intl 是为了测试环境与浏览器的空格/分组符一致。 */
export function formatPoints(value: number): string {
  const sign = value < 0 ? '-' : '';
  return `${sign}${Math.abs(Math.trunc(value)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

/** 账本原因 → 用户能看懂的四个字以内文案。 */
export function pointsReasonLabel(reason: PointsReason): string {
  switch (reason) {
    case 'init':
      return '初始积分';
    case 'sign-in':
      return '签到';
    case 'hold':
    case 'buy':
      return '买蛋';
    case 'sell':
      return '卖蛋';
    case 'release':
      return '结算';
    case 'refund':
      return '撤单退回';
    case 'bot-fee':
      return '小阿布功能';
    case 'reward':
      return '积分奖励';
    case 'online-status':
      return '查在线';
  }
}
