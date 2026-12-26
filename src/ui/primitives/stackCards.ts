/**
 * 卡片滚动堆叠（Stacking cards）· 原生 TS，不依赖任何库。
 * 参考 Animation Handbook 的 stacking-cards 做法（MIT），按本站口径自己实现，没有复制代码。
 *
 * 用法：stackCards(列表, options)，返回 { update(), destroy() }。列表的每个直接子元素是一张卡
 * （配合 .sc-list 样式：卡 position:sticky、transform-origin 在上边）。
 *
 * 卡要自己有不透明底色，不然下层文字会透上来；卡上别写 transition:all（缩放会慢半拍）。
 * 卡的原始行内 top / transform / data-sc-active 只在首次见到时记录，增删卡后用 MutationObserver
 * 重新收集并套用，已经被摘掉的卡会把行内样式还原成原样。缩放写成标准 `transform: scale()`，
 * 不依赖较新的独立 `scale` 属性（老 WebView 也能缩）；卡自己原有的 transform 会保留并叠乘。
 *
 * 默认模式：第 i 张卡（从 0 起）贴在离顶 top + i × offset 处，下滑时一张盖一张，相邻两张露出 offset 的边。
 * 被盖住程度 q = clamp((这一张上边 + 卡高 − 下一张上边) / (卡高 − offset), 0, 1)；
 * 这一张缩到 1 − (1 − scale) × q；最后一张从不缩放。
 * 焦点模式（focus）：「中间卡」= 卡心离视口中线最近的那张，放大到 focusCenterScale；
 * 上下每远一层左右各内缩 focusShrinkPx px。它和身后最近 stackLimit-1 张（默认共 5 张）按槽位
 * top + 槽位×offset 堆叠，更旧的 role=hidden 隐藏；中间卡下方的卡 role=below 留在正常文档流、不 sticky 不堆叠。
 * 只有中间卡带 data-sc-active（CSS 只给它挂阴影，阴影不叠加）。
 * 焦点模式浏览中一直保留堆叠 / 放大动效（初进、中途停滚都不铺开）；只有真正拉到滚动容器最底部
 * （后面没有更多可滚内容）才把全部卡铺平（role=below、无行内 top、无 scale），保证最后一张完整展开、
 * 不被上一张的放大区压住；向上离开底部重新接上动效，内容本来就滚不动时直接平铺（2026-12-21 返工口径）。
 * 性能：每帧只用二分查找读 O(log n) 个矩形定位中间卡；中间卡没变的滚动帧零 DOM 写入。
 *
 * 滚动里只排一次逐帧更新；列表 / 滚动容器变大小、卡增删时重算；update() 手动重算。
 * 开启「减少动态」时：不监听滚动、不排逐帧、不缩放（错开的 top 照写，卡照样 sticky 叠着）；
 * ignoreReducedMotion 只给演示强制播放用。没有脚本时：CSS 让每张卡都贴在 --sc-top，照样叠。
 * destroy()：摘监听、取消排好的逐帧、还原行内 top / transform / data-sc-active，之后 update() 什么都不做；
 * 对同一列表重复调用会先 destroy 旧的。
 */
import { effectiveMotion, isMotionComponentOn } from '../theme/themeStore';
import type { MotionId } from '../theme/themeStore';

export interface StackCardsOptions {
  /** 第一张卡离顶多远（px，默认 24） */
  top?: number;
  /** 露出的边（px，默认 16） */
  offset?: number;
  /** 被盖住的卡最后缩到多少（默认 0.94）；focus 模式下不使用 */
  scale?: number;
  /**
   * 焦点缩放模式（默认关，走「被盖住缩小」）：以离视口中线最近的那张卡为「中间卡」，
   * 它的比例为 1（最大）；往上、往下每远一层，左右各内缩 focusShrinkPx 像素（相应缩小）。
   */
  focus?: boolean;
  /** focus 模式：中间卡下方未堆叠的卡，每远一层左右各内缩多少 px（默认 3） */
  focusShrinkPx?: number;
  /** focus 模式：上方已经堆叠的卡，每远一层左右各内缩多少 px（默认 10，缩小更明显） */
  focusStackShrinkPx?: number;
  /** focus 模式：中间放大区第一张（离中线最近）的放大倍率（默认 1.12） */
  focusCenterScale?: number;
  /** focus 模式：中间放大区包含离中线最近的几张卡（默认 4，这几张都 >1 倍放大） */
  focusBandSize?: number;
  /** focus 模式：放大区内每往下一个名次递减的倍率（默认 0.03 → 1.12 / 1.09 / 1.06 / 1.03） */
  focusBandStep?: number;
  /** focus 模式：堆叠上限（含中间卡，默认 5）；超出的旧卡隐藏。中间卡下方的卡不堆叠（留在正常文档流） */
  stackLimit?: number;
  /** focus 模式：层级很深时比例最小不低于多少（默认 0.72） */
  focusMinScale?: number;
  /** 额外观察尺寸的滚动容器，默认 window；卡在自己会滚的框里时传那个框 */
  root?: HTMLElement | Window;
  /** 只给演示强制播放用 */
  ignoreReducedMotion?: boolean;
}

export interface StackCardsController {
  update(): void;
  destroy(): void;
}

/** 每个列表当前装着的控制对象（对同一列表重复调用时先拆旧的） */
const prevs = new WeakMap<HTMLElement, StackCardsController>();

/** 堆叠卡动效档位画像（纯函数，便于单测）：无过冲、临界阻尼；关闭档不缩放、不监听、时长 1ms。 */
export interface StackMotionProfile {
  /** 松手吸附时长（ms）：完整 220 / 轻柔 176 / 关闭 1 */
  snapMs: number;
  /** 是否允许过冲（三档均为 false：临界阻尼） */
  overshoot: boolean;
  /** 是否保留滚动惯性/逐帧跟随：仅完整档 */
  inertia: boolean;
  /** 是否做缩放 / 焦点放大：完整、轻柔保留，关闭关闭 */
  scale: boolean;
  damping: 'critical' | 'none';
}

export function stackMotionProfile(motion: MotionId = effectiveMotion()): StackMotionProfile {
  if (motion === 'off') {
    return { snapMs: 1, overshoot: false, inertia: false, scale: false, damping: 'none' };
  }
  if (motion === 'soft') {
    return { snapMs: 176, overshoot: false, inertia: false, scale: true, damping: 'critical' };
  }
  return {
    snapMs: 220,
    overshoot: false,
    inertia: true,
    scale: true,
    damping: 'critical',
  };
}

function isWindow(value: HTMLElement | Window): value is Window {
  return value === window;
}

const ACTIVE_ATTR = 'data-sc-active';
const FRESH_ATTR = 'data-sc-fresh';
const NEXT_ATTR = 'data-sc-next';
const ROLE_ATTR = 'data-sc-role';
const STACK_TOP_ROLE = 'stack';
const BELOW_ROLE = 'below';
const HIDDEN_ROLE = 'hidden';
const STACK_LIMIT_MIN = 1;

export function stackCards(
  list: HTMLElement,
  {
    top = 24,
    offset = 16,
    scale = 0.94,
    focus = false,
    focusStackShrinkPx = 10,
    focusMinScale = 0.72,
    focusCenterScale = 1.12,
    focusBandSize = 4,
    focusBandStep = 0.03,
    stackLimit = 5,
    root = window,
    ignoreReducedMotion = false,
  }: StackCardsOptions = {},
): StackCardsController {
  prevs.get(list)?.destroy();

  const motion: MotionId = ignoreReducedMotion ? 'full' : effectiveMotion();
  // 组件级开关「滚动堆叠」关掉时按关闭档处理：不缩放、不监听、不排逐帧（静态错开 top 照写，卡照样 sticky 叠着）。
  const profile =
    !ignoreReducedMotion && !isMotionComponentOn('stack')
      ? { snapMs: 1, overshoot: false, inertia: false, scale: false, damping: 'none' as const }
      : stackMotionProfile(motion);
  // 关闭档：不缩放、不监听滚动、不排逐帧（静态错开 top 照写，卡照样 sticky 叠着）
  const reduce = !profile.scale;
  const prevMotionAttr = list.getAttribute('data-sc-motion');
  const prevSnapMs = list.style.getPropertyValue('--sc-snap-ms');
  list.setAttribute('data-sc-motion', motion);
  list.style.setProperty('--sc-snap-ms', `${profile.snapMs}ms`);

  /** 每张卡的原始行内 top / transform / 控制器加的 data-sc-* 标记只在首次见到时记录。 */
  const originals = new WeakMap<
    HTMLElement,
    {
      top: string; transform: string; active: string | null; role: string | null;
      fresh: string | null; next: string | null;
    }
  >();
  const remember = (el: HTMLElement) => {
    if (!originals.has(el)) {
      originals.set(el, {
        top: el.style.top,
        transform: el.style.transform,
        active: el.getAttribute(ACTIVE_ATTR),
        role: el.getAttribute(ROLE_ATTR),
        fresh: el.getAttribute(FRESH_ATTR),
        next: el.getAttribute(NEXT_ATTR),
      });
    }
  };
  const restore = (el: HTMLElement) => {
    const original = originals.get(el);
    if (!original) return;
    el.style.top = original.top;
    el.style.transform = original.transform;
    const restoreAttr = (name: string, value: string | null) => {
      if (value === null) el.removeAttribute(name);
      else el.setAttribute(name, value);
    };
    restoreAttr(ACTIVE_ATTR, original.active);
    restoreAttr(ROLE_ATTR, original.role);
    restoreAttr(FRESH_ATTR, original.fresh);
    restoreAttr(NEXT_ATTR, original.next);
  };
  /** 用标准 `transform: scale()`（不依赖较新的独立 `scale` 属性，老 WebView 也能缩放）；
   *  卡自己的原始 transform 如有则保留在前面；传空 = 还原成原始 transform。 */
  const writeScale = (el: HTMLElement, value: string): void => {
    const original = originals.get(el)?.transform ?? '';
    const own = original && original !== 'none' ? `${original} ` : '';
    if (value) el.style.transform = `${own}scale(${value})`;
    else el.style.transform = original;
  };

  let cards: HTMLElement[] = [];
  let freshFrame = 0;
  const collect = () => {
    const previous = cards;
    const nextCards = Array.from(list.children).filter(
      (el): el is HTMLElement => typeof HTMLElement !== 'undefined' && el instanceof HTMLElement,
    );
    // 只有真正被移除的旧卡才还原行内样式；仍留在列表里的旧卡保持当前的角色 / 槽位 / 缩放不动，
    // 这样懒加载在底部追加新卡时，不会先把整摞旧卡打回原形重新测量而造成闪现。
    const nextSet = new Set<HTMLElement>(nextCards);
    previous.forEach((el) => {
      if (!nextSet.has(el)) restore(el);
    });
    cards = nextCards;
    const fresh: HTMLElement[] = [];
    cards.forEach((el) => {
      const isNew = !originals.has(el);
      if (isNew) {
        remember(el);
        // 新追加的卡（懒加载 / 切页签换卡）先禁一帧过渡：直接落在目标缩放，避免从原尺寸「闪一下再缩」
        if (focus && !reduce) {
          el.setAttribute(FRESH_ATTR, 'true');
          fresh.push(el);
        }
      }
    });
    if (fresh.length > 0) {
      if (freshFrame) cancelAnimationFrame(freshFrame);
      freshFrame = requestAnimationFrame(() => {
        freshFrame = 0;
        fresh.forEach((el) => el.removeAttribute(FRESH_ATTR));
      });
    }
    // 默认模式 / 减少动态：仍用静态错开 top（全部 sticky 叠着、不缩放）。
    // 焦点模式且未开启减少动态时，top / 角色 / 缩放全部交给 update() 按「中间卡」动态分配。
    if (reduce || !focus) {
      cards.forEach((el, i) => {
        el.removeAttribute(ROLE_ATTR);
        el.style.top = `${top + i * offset}px`;
      });
    }
  };

  let dead = false;
  let frame = 0;
  let bound = false;
  let resized: ResizeObserver | null = null;
  let mutated: MutationObserver | null = null;
  /** 上次实际写入的「中间卡 + 中间放大区 4 张」签名：滚动时先只算它，没变就什么都不写（性能关键）。 */
  let appliedSignature = '';
  /** 稳定后的 active 下标：切换带滞回，避免停在中线附近时两张卡因 1px 抖动来回换 active，导致堆叠/平铺反复闪。 */
  let stableActive = -1;
  let pendingForce = false;
  /**
   * 2026-12-21 08:15 用户返工：T-19 的「停滚 160ms 一律铺开」被否——一进页面 / 中途停滚就全平开了。
   * 正确口径：浏览过程中保留堆叠 / 焦点动效；只有真正滚到滚动容器最底部（后面确实没有更多可滚内容）
   * 才铺开最后一张（role=below、无行内 top、无 scale），向上离开底部重新接上；
   * 内容本来就滚不动（scrollHeight <= clientHeight）直接平铺，不用用户做无意义滚动。
   *
   * 「到底」= 实际滚动容器（默认 window/document）的 scrollTop + clientHeight >= scrollHeight - 2；
   * 没有可滚内容时（scrollHeight <= clientHeight + 2）也算到底。
   */
  const SCROLL_END_TOLERANCE = 2;
  const isAtScrollEnd = (): boolean => {
    let scrollTop = 0;
    let clientHeight = 0;
    let scrollHeight = 0;
    if (root === window) {
      const scroller = document.scrollingElement ?? document.documentElement;
      scrollTop = window.scrollY ?? scroller?.scrollTop ?? 0;
      clientHeight = window.innerHeight || scroller?.clientHeight || 0;
      scrollHeight = scroller?.scrollHeight ?? 0;
    } else {
      const el = root as HTMLElement;
      scrollTop = el.scrollTop;
      clientHeight = el.clientHeight;
      scrollHeight = el.scrollHeight;
    }
    // 没有真实布局（jsdom / 首帧未排版）时 scrollHeight = 0：当作「未知、还能滚」，
    // 不然单测里没排版的卡会被一律铺平，焦点/堆叠动效的既有断言会假失败。
    if (scrollHeight <= 0) return false;
    if (scrollHeight <= clientHeight + SCROLL_END_TOLERANCE) return true;
    return scrollTop + clientHeight >= scrollHeight - SCROLL_END_TOLERANCE;
  };

  const settle = () => {
    if (dead || reduce || !focus) return;
    cards.forEach((el) => {
      el.setAttribute(ROLE_ATTR, BELOW_ROLE);
      el.removeAttribute(ACTIVE_ATTR);
      el.removeAttribute(NEXT_ATTR);
      el.style.removeProperty('top');
      writeScale(el, '');
    });
    // 下次滚动时签名要重新算过，不能命中「没变就不写」的早退（否则会停在平铺态不再播放堆叠）。
    appliedSignature = '';
  };

  /** 视口中线位置（滚动容器是自己滚的框时用框的中线） */
  const viewportCenter = () => {
    if (root === window) return window.innerHeight / 2;
    const frameEl = root as HTMLElement;
    return frameEl.getBoundingClientRect().top + frameEl.clientHeight / 2;
  };
  /** 可视区域的上下边界与宽度：放大后的卡不能冲出这个范围（底部/两侧留 6-8px 余量） */
  const viewportBounds = () => {
    if (root === window) {
      return { top: 0, bottom: window.innerHeight, width: window.innerWidth };
    }
    const frameEl = root as HTMLElement;
    const rect = frameEl.getBoundingClientRect();
    return { top: rect.top, bottom: rect.top + frameEl.clientHeight, width: frameEl.clientWidth };
  };

  const update = (force = false) => {
    if (dead || reduce) return;

    if (focus) {
      if (cards.length === 0) return;
      // 真正的「拉到底、后面没有更多可滚内容」才铺开；浏览中（初进 / 中途停滚）保持堆叠 / 焦点动效。
      // 只有 1 张卡时没有堆叠/放大的意义（也没有「下一张」可露），直接平铺，不要求用户做无意义滚动。
      if (cards.length <= 1 || isAtScrollEnd()) {
        settle();
        return;
      }
      // 「中间卡」= 卡心离视口中线最近的那张（卡心在 DOM 顺序里单调递增 → 二分查找）。
      // 同一帧读过的矩形缓存起来，后面找「最近 4 张放大区」不再重复读。
      const center = viewportCenter();
      const rectCache = new Map<number, DOMRect>();
      const rectOf = (i: number) => {
        let rect = rectCache.get(i);
        if (!rect) {
          rect = cards[i].getBoundingClientRect();
          rectCache.set(i, rect);
        }
        return rect;
      };
      const centerCache = new Map<number, number>();
      const centerOf = (i: number) => {
        let value = centerCache.get(i);
        if (value === undefined) {
          value = rectOf(i).top + cards[i].offsetHeight / 2;
          centerCache.set(i, value);
        }
        return value;
      };
      let lo = 0;
      let hi = cards.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (centerOf(mid) < center) lo = mid + 1;
        else hi = mid;
      }
      let activeIndex = lo;
      if (lo > 0 && Math.abs(centerOf(lo - 1) - center) <= Math.abs(centerOf(lo) - center)) {
        activeIndex = lo - 1;
      }
      // 滞回：上一个 active 只要离中线仍在「当前最近卡距离 + 24px」以内，就继续保持它，
      // 不因停在中线边界时的细微滚动抖动在两张卡之间来回切（那会让角色/槽位/缩放整套反复重写）。
      if (stableActive >= 0 && stableActive < cards.length && stableActive !== activeIndex) {
        const nearestDistance = Math.abs(centerOf(activeIndex) - center);
        const stableDistance = Math.abs(centerOf(stableActive) - center);
        if (stableDistance <= nearestDistance + 24) activeIndex = stableActive;
      }
      if (activeIndex !== stableActive) stableActive = activeIndex;
      // 中间放大区：离视口中线最近的 bandSize 张（默认 4 张）一起放大；
      // 它们按离中线的距离排序 → 名次越靠前越大（1.12 / 1.09 / 1.06 / 1.03，全部 > 1 倍）。
      const bandSize = Number.isFinite(focusBandSize)
        ? Math.max(1, Math.floor(focusBandSize))
        : 4;
      // 放大区 = 屏幕中线附近的「中间四张」：从中间卡及其下方尚未入堆的卡里取离中线最近的 bandSize 张
      // （中间卡 rank0 最大 1.12，随后往下 1.09 / 1.06 / 1.03）。
      // 中间卡上方的已入堆旧卡（顶部堆叠区）一律不放大，按堆叠层级缩小。
      const scanFrom = activeIndex;
      const scanTo = Math.min(cards.length - 1, activeIndex + bandSize);
      const ranked: { index: number; distance: number }[] = [];
      for (let i = scanFrom; i <= scanTo; i += 1) {
        ranked.push({ index: i, distance: Math.abs(centerOf(i) - center) });
      }
      ranked.sort((a, b) => a.distance - b.distance || a.index - b.index);
      const band = ranked.slice(0, Math.min(bandSize, cards.length - activeIndex)).map((entry) => entry.index);
      // 放大后的卡不能冲出视口：以卡片上边为原点会向下、向两侧撑大；
      // 若下方剩余高度 / 屏幕宽度装不下放大后的尺寸，就先保持 1 倍（等完全进入视口再放大）。
      // 例：上滑时卡片从底部进入，半截在屏外时不提前放大，避免放大后底部冲出屏幕。
      const bounds = viewportBounds();
      const bandScales = band.map((idx, rank) => {
        const enlarged = focusCenterScale - rank * focusBandStep;
        if (enlarged <= 1) return enlarged;
        const rect = rectOf(idx);
        const h = cards[idx].offsetHeight || 1;
        const w = cards[idx].offsetWidth || 1;
        const roomBelow = bounds.bottom - 6 - rect.top;
        const maxWidth = bounds.width - 8;
        if (roomBelow >= h * enlarged && w * enlarged <= maxWidth) return enlarged;
        // 装不下放大后的尺寸：不要回到 1 倍（完整尺寸的卡从堆叠区后面扫过就是「完整尺寸闪现」），
        // 而是按可用高度/宽度先缩到 <1 的合适尺寸，完全进入视口后再平滑放大到目标倍率。
        const fit = Math.min(1, roomBelow / h, maxWidth / w);
        return Math.max(focusMinScale, fit);
      });
      const bandScaleByIndex = new Map<number, number>();
      band.forEach((idx, rank) => bandScaleByIndex.set(idx, bandScales[rank] ?? 1));

      // 中间卡 / 放大区 / 容纳状态都没变：这一帧不做任何 DOM 写入（多数滚动帧都命中这里）
      const signature = `${activeIndex}|${band.join(',')}|${bandScales.map((s) => s.toFixed(4)).join(',')}`;
      if (!force && signature === appliedSignature) return;
      appliedSignature = signature;

      const limit = Number.isFinite(stackLimit)
        ? Math.max(STACK_LIMIT_MIN, Math.floor(stackLimit))
        : 5;
      // 堆叠上限 limit 张（含中间卡）：只留 activeIndex 往前 limit-1 张，更旧的隐藏。
      // 中间卡下方的卡（i > activeIndex）不堆叠：不进 sticky、留在正常文档流（data-sc-role="below"）。
      const start = Math.max(0, activeIndex - (limit - 1));
      cards.forEach((el, i) => {
        if (i < start) {
          // 超出上限的旧卡：立即隐藏、立即让出槽位
          el.setAttribute(ROLE_ATTR, HIDDEN_ROLE);
          el.removeAttribute(ACTIVE_ATTR);
          el.style.removeProperty('top');
          // 隐藏卡仍保持它该有的缩小比例（不返回、继续走到下面的缩放）：
          // 这样它重新露出来时已经是小尺寸，不会从原尺寸「闪一下再缩」。
        } else if (i < activeIndex) {
          el.setAttribute(ROLE_ATTR, STACK_TOP_ROLE);
          el.removeAttribute(ACTIVE_ATTR);
          // 上下关系：最新交棒的旧卡（i = activeIndex-1）叠在最上面 24px，更旧的依次往下 40/56/72px 被压后面。
          // （之前用 i-start，最旧的占 24px、最新的反而在最下面，上下反了。）
          const slot = activeIndex - i - 1;
          el.style.top = `${top + slot * offset}px`;
        } else if (i === activeIndex) {
          el.setAttribute(ROLE_ATTR, STACK_TOP_ROLE);
          el.setAttribute(ACTIVE_ATTR, 'true');
          // 当前中间卡按最上层槽位 24px 吸住；它正常在中线附近不会立刻钉顶，等滚上来后成为旧卡时已在最上面。
          el.style.top = `${top}px`;
        } else {
          el.setAttribute(ROLE_ATTR, BELOW_ROLE);
          el.removeAttribute(ACTIVE_ATTR);
          el.style.removeProperty('top');
        }
        // ① 中间放大区（当前中间卡及下方离中线最近的几张）：按离中线名次放大（1.12 / 1.09 / 1.06 / 1.03）；
        //    放大区之外的更下方卡片保持原尺寸。
        if (i >= activeIndex) {
          const enlarged = bandScaleByIndex.get(i);
          writeScale(el, enlarged != null ? enlarged.toFixed(4) : '');
          return;
        }
        // ② 堆叠区旧卡（index < activeIndex）：按堆叠层级缩小，越旧越小（下限 focusMinScale）
        const width = el.offsetWidth || 1;
        const level = activeIndex - i;
        const inset = Math.min(focusStackShrinkPx * level, width / 2);
        const s = Math.max(focusMinScale, 1 - (2 * inset) / width);
        writeScale(el, s >= 1 ? '' : s.toFixed(4));
      });
      // 预热点：下一张即将入堆的卡提前挂上模糊层（data-sc-next），避免它变成 stack 的那一帧才新建 backdrop-filter 图层而闪一下
      cards.forEach((el) => el.removeAttribute(NEXT_ATTR));
      if (activeIndex + 1 < cards.length) cards[activeIndex + 1].setAttribute(NEXT_ATTR, 'true');
      return;
    }

    const rects = cards.map((el) => el.getBoundingClientRect());
    const tops = rects.map((rect) => rect.top);
    cards.forEach((el, i) => {
      if (i === cards.length - 1) {
        writeScale(el, '');
        return;
      }
      const h = el.offsetHeight;
      const room = h - offset;
      const q = room > 0
        ? Math.min(1, Math.max(0, (tops[i] + h - tops[i + 1]) / room))
        : (tops[i + 1] <= tops[i] + h ? 1 : 0);
      const s = 1 - (1 - scale) * q;
      writeScale(el, s >= 1 ? '' : s.toFixed(4));
    });
  };

  const schedule = (force = false) => {
    if (dead) return;
    if (force) pendingForce = true;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const runForce = pendingForce;
      pendingForce = false;
      update(runForce);
    });
  };
  // 焦点模式：滚动事件里同步更新角色 / 槽位 / 缩放。快速上滑时如果拖到下一帧 rAF，
  // 浏览器会先用旧的 sticky top 把旧堆叠卡贴到屏幕顶端，下一帧才隐藏 → 看起来就是放大卡闪到屏幕上方。
  // 现在同步更新（内部仍有签名差量，中间卡/放大区没变时零 DOM 写入），贴顶和隐藏在同一帧完成。
  const onScroll = () => {
    if (focus) update(false);
    else schedule(false);
  };
  const onResize = () => schedule(true);

  const rebuild = () => {
    if (dead) return;
    collect();
    appliedSignature = '';
    update(true);
  };

  // 注：stableActive 不随 rebuild 清零，懒加载追加新卡时保持当前中间卡不跳动。

  collect();

  if (!reduce) {
    bound = true;
    // capture 让「页面滚动」和「祖先滚动容器滚动」都能触发；帧闸保证一次只排一次更新。
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('resize', onResize, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      resized = new ResizeObserver(onResize);
      resized.observe(list);
      if (!isWindow(root)) resized.observe(root);
    }
    update(true);
  }

  // 卡增删（React 条件渲染）后重新收集，保证新卡纳入、被摘掉的卡还原。
  if (typeof MutationObserver !== 'undefined') {
    mutated = new MutationObserver(rebuild);
    mutated.observe(list, { childList: true });
  }

  const ctl: StackCardsController = {
    update: () => update(true),
    destroy() {
      if (dead) return;
      dead = true;
      cancelAnimationFrame(frame);
      frame = 0;
      if (freshFrame) cancelAnimationFrame(freshFrame);
      freshFrame = 0;
      if (bound) {
        window.removeEventListener('scroll', onScroll, true);
        window.removeEventListener('resize', onResize);
      }
      resized?.disconnect();
      mutated?.disconnect();
      cards.forEach(restore);
      if (prevMotionAttr === null) list.removeAttribute('data-sc-motion');
      else list.setAttribute('data-sc-motion', prevMotionAttr);
      if (prevSnapMs) list.style.setProperty('--sc-snap-ms', prevSnapMs);
      else list.style.removeProperty('--sc-snap-ms');
      if (prevs.get(list) === ctl) prevs.delete(list);
    },
  };

  prevs.set(list, ctl);
  return ctl;
}
