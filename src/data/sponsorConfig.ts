export type SponsorChannelId = 'wechat' | 'alipay';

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
 * 「支持小布 / 赞助开发」集中配置。
 * - 将收款码图片放到 `public/sponsor/wechat-pay.png` 与 `public/sponsor/alipay.png` 即可自动展示；
 * - 图片尚未上传或加载失败时，弹窗会自动降级为柔和占位卡，不会出现裂图。
 */
export const SPONSOR_CONFIG: SponsorConfig = {
  title: '支持小布',
  intro:
    '小布助手核心功能永久免费、无广告。服务器、域名与数据接口均有持续开销，如果觉得好用，欢迎请开发者喝杯奶茶，支持项目持续更新。',
  promise: '赞助完全自愿，不影响任何功能的正常使用。',
  channels: [
    {
      id: 'wechat',
      label: '微信赞赏',
      qrImage: '/sponsor/wechat-pay.png',
      hint: '微信扫一扫或长按保存赞赏码',
      placeholderTitle: '微信赞赏码筹备中',
      placeholderDesc: '赞赏码图片暂未上传，感谢你的这份心意。',
    },
    {
      id: 'alipay',
      label: '支付宝',
      qrImage: '/sponsor/alipay.png',
      hint: '支付宝扫一扫或长按保存收款码',
      placeholderTitle: '支付宝收款码筹备中',
      placeholderDesc: '收款码图片暂未上传，感谢你的这份心意。',
    },
  ],
  supporters: [],
  emptySupportersText: '首批鸣谢名单虚位以待，感谢每一位反馈建议与支持小布的训练家。',
  footerNote: '每一份支持都会用于服务器续费与功能迭代，感谢一路陪伴。',
};
