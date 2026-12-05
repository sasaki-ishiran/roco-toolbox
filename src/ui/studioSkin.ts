/**
 * 看板 / 卡片皮肤常量（2026-12-02 改为主题驱动）。
 *
 * 只表达外观：底色 / 圆角 / 阴影 / 字重 / 选中态；不参与结构与行为。
 * 取值全部指向 `src/ui/theme/themes.css` 的语义变量，切画风时自动跟随；
 * 默认档（原生）= 白卡 + 翠绿，与原 App 观感一致。
 * 历史：原名极简工作室皮肤，2026-12-02 起升级为全站画风的一部分。
 */
export const STUDIO = {
  /** 页面底色：跟随当前档位 */
  page: 'bg-page',
  /** 卡片：圆角 / 描边 / 阴影都由主题变量给 */
  card: 'rounded-card border border-line-soft bg-surface shadow-card',
  /** 分段控件外壳 */
  segment: 'rounded-pill border border-line bg-surface p-[3px]',
  /** 选中段 */
  segmentOn: 'rounded-pill bg-accent font-semibold text-on-accent',
  /** 未选段 */
  segmentOff: 'rounded-pill text-ink-muted',
  /** 次要文字 */
  muted: 'text-ink-muted',
  /** 正文主色 */
  ink: 'text-ink',
  /** 承托卡（当前档为 studio 时是黑卡，其它档是白卡） */
  hero: 'hero-card rounded-card bg-[var(--color-hero)] text-[var(--color-hero-ink)]',
  /** 卡片内元素细描边 */
  hairline: 'border-line-soft',
} as const;
