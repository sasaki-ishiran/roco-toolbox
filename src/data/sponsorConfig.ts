export type SponsorChannelId = 'qq-group' | 'wechat' | 'alipay';

export interface SponsorChannel {
  readonly id: SponsorChannelId;
  readonly label: string;
  readonly qrImage: string;
  readonly hint: string;
  readonly placeholderTitle: string;
  readonly placeholderDesc: string;
}

export interface SponsorSupporter {
  readonly name: string;
  readonly note?: string;
}

export interface SponsorConfig {
  readonly title: string;
  readonly intro: string;
  readonly promise: string;
  readonly channels: readonly SponsorChannel[];
  readonly supporters: readonly SponsorSupporter[];
  readonly emptySupportersText: string;
  readonly footerNote: string;
}

/**
 * 首页工具区「交流换蛋群 / 支持小布」集中配置。
 * - 当前展示官方 QQ 换蛋群二维码（`public/sponsor/qq-group-qr.jpg`），待收款码就绪后可按需切回或增加渠道；
 * - 图片加载失败时弹窗自动降级为柔和占位卡，不会出现裂图。
 */
export const SPONSOR_CONFIG: SponsorConfig = {
  title: '交流换蛋群',
  intro:
    '欢迎加入小布助手官方 QQ 换蛋群（群号：1124313894），和训练家们一起换蛋、互助赐福、用小阿布查蛋与自动盯蛋。',
  promise: '有任何使用问题或功能建议，也欢迎直接在群里反馈交流。',
  channels: [
    {
      id: 'qq-group',
      label: '官方 QQ 换蛋群',
      qrImage: 'sponsor/qq-group-qr.jpg',
      hint: 'QQ 扫一扫或长按保存二维码，也可搜索群号 1124313894 加入',
      placeholderTitle: '群二维码加载失败',
      placeholderDesc: '请直接在 QQ 搜索群号 1124313894 加入「小布助手换蛋群」。',
    },
  ],
  supporters: [],
  emptySupportersText: '',
  footerNote: '进群后可绑定游戏 UID 与小布积分账号，解锁小阿布查蛋与订单提醒。',
};
