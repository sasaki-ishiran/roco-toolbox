/**
 * 毛玻璃吸顶（Frosted sticky header）· 原生 TS，不依赖任何库。
 * 参考 donglang.linter.top 效果库「毛玻璃吸顶」（stable-v2）的同步思路：
 * 外层 .fsh-sticky 负责 sticky + container-type: scroll-state；子级 .fsh-bar
 * 通过 @container fsh-header scroll-state(stuck: top) 与脚本 .is-stuck 同步切到
 * color-mix 半透明底色及 backdrop-filter 饱和模糊。
 *
 * 参数：模糊 14px / 底色不透明度 72% / 切换时长 260ms（写入 CSS 变量，由 index.css 消费）。
 * 滚动判定：滚动位置 > threshold（默认 8px）即视为吸顶，加 .is-stuck。
 *
 * 用法（原生）：吸顶外框加 class="fsh-sticky"，内部顶栏加 class="fsh-bar"，调用
 *   frostedStickyHeader(sticky, { blur: 14, opacity: 72, duration: 260, root });
 * 返回 { update(), destroy() }。destroy() 摘监听、还原类名与 CSS 变量；不影响内容可见性。
 *
 * 降级（在 CSS 里）：
 * - 开启「减少动态」：跳过透明度 / 模糊过渡，吸顶时直接显示毛玻璃最终状态；
 * - 无 backdrop-filter 支持：退回高不透明度底色；
 * - 脚本出错 / 没执行：节点仍是原来的白底，内容照常可见（本模块不隐藏任何东西）。
 */

export interface FrostedStickyOptions {
  /** 模糊半径（px），默认 14 */
  blur?: number;
  /** 底色不透明度（%），默认 72，范围 0~100 */
  opacity?: number;
  /** 切换时长（ms），默认 260 */
  duration?: number;
  /** 滚动超过多少像素算吸顶，默认 8（最小 1） */
  threshold?: number;
  /** 滚动容器；默认找最近的 .fsh-view，否则 window */
  root?: Window | HTMLElement | null;
  /** 只给演示强制播放用（配合 CSS 的 .fsh-sticky:not(.fsh-force) 跳过减少动态） */
  ignoreReducedMotion?: boolean;
}

export interface FrostedStickyController {
  update(): void;
  destroy(): void;
}

export const FROSTED_BLUR = 14;
export const FROSTED_OPACITY = 72;
export const FROSTED_DURATION = 260;
export const FROSTED_THRESHOLD = 8;

function finiteNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * 给吸顶外框接上「毛玻璃吸顶」的脚本同步。
 * 只负责：打 .fsh-sticky / .fsh-force、把参数写成 .fsh-bar 上的 CSS 变量、按滚动位置切 .is-stuck。
 * 外观（半透明底色、backdrop-filter、过渡、降级）全部在 index.css 的 .fsh-* 段。
 */
export function frostedStickyHeader(
  sticky: Element,
  {
    blur = FROSTED_BLUR,
    opacity = FROSTED_OPACITY,
    duration = FROSTED_DURATION,
    threshold = FROSTED_THRESHOLD,
    root = null,
    ignoreReducedMotion = false,
  }: FrostedStickyOptions = {},
): FrostedStickyController | null {
  if (typeof window === 'undefined' || typeof Element === 'undefined') return null;
  if (!(sticky instanceof Element)) return null;

  let destroyed = false;
  const bar = (sticky.querySelector<HTMLElement>('.fsh-bar') ?? (sticky as HTMLElement));
  const view: Window | HTMLElement =
    root ?? (sticky.closest('.fsh-view') as HTMLElement | null) ?? window;

  const blurPx = Math.max(0, finiteNumber(blur, FROSTED_BLUR));
  const pct = Math.min(100, Math.max(0, finiteNumber(opacity, FROSTED_OPACITY)));
  const dur = Math.max(0, finiteNumber(duration, FROSTED_DURATION));
  const minScroll = Math.max(1, finiteNumber(threshold, FROSTED_THRESHOLD));

  sticky.classList.add('fsh-sticky');
  if (ignoreReducedMotion) sticky.classList.add('fsh-force');
  bar.style.setProperty('--fsh-blur', `${blurPx}px`);
  bar.style.setProperty('--fsh-opacity', `${pct}%`);
  bar.style.setProperty('--fsh-duration', `${dur}ms`);

  const scrollPos = (): number =>
    view === window ? window.scrollY || 0 : (view as HTMLElement).scrollTop || 0;

  const update = (): void => {
    if (destroyed) return;
    sticky.classList.toggle('is-stuck', scrollPos() > minScroll);
  };

  let ticking = false;
  const onScroll = (): void => {
    if (ticking || destroyed) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      update();
    });
  };

  view.addEventListener('scroll', onScroll, { passive: true });
  update();

  return {
    update,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      view.removeEventListener('scroll', onScroll);
      sticky.classList.remove('is-stuck', 'fsh-force');
      bar.style.removeProperty('--fsh-blur');
      bar.style.removeProperty('--fsh-opacity');
      bar.style.removeProperty('--fsh-duration');
    },
  };
}
