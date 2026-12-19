import { useCallback, useEffect, useState } from 'react';
import { stackCards, type StackCardsController, type StackCardsOptions } from './stackCards';

/**
 * 卡片滚动堆叠的 React 包装（配合 .sc-list 样式，见 stackCards.ts）。
 *
 * 把返回的 ref 挂到列表元素上即可：
 *   const ref = useStackingCards<HTMLUListElement>();
 *   <ul className="sc-list" ref={ref}>…</ul>
 *
 * 返回的是稳定的 callback ref：列表节点挂载 / 卸载时都会触发状态更新，
 * 所以条件渲染的列表（例如看板从「种公推荐」切到「母本缺口」才出现的列表）
 * 也能在节点真正出现后挂上控制器，而不是只在首次渲染时试一次。
 *
 * - 卸载时 destroy()：摘监听、还原行内 top / transform / 标记，内容完全不受影响。
 * - 系统切换「减少动态」时重建：开→不缩放（只保留错开的 top），关→恢复缩放。
 * - listKey 变化（卡增删 / 换列表）时重建，让新卡也纳入（stackCards 本身只管挂载时的卡）。
 * - enabled=false（如看板横屏有自己的滚动布局）时不挂载控制器，切回 true 再挂上。
 */
export function useStackingCards<T extends HTMLElement = HTMLElement>(
  options: StackCardsOptions & { listKey?: string | number; enabled?: boolean } = {},
) {
  const { listKey, enabled = true, ...rest } = options;
  const [node, setNode] = useState<T | null>(null);
  /** 稳定的 callback ref：节点出现 / 消失时更新 node，驱动下面的 effect 挂载 / 销毁控制器。 */
  const ref = useCallback((next: T | null) => {
    setNode(next);
  }, []);

  // options 是对象字面量，每次渲染引用都不同；拆成原始值做依赖，避免无谓重建。
  const {
    top, offset, scale, focus, focusShrinkPx, focusStackShrinkPx, focusMinScale, focusCenterScale,
    focusBandSize, focusBandStep, stackLimit, root, ignoreReducedMotion,
  } = rest;

  useEffect(() => {
    const list = node;
    if (!list || !enabled) return;

    const opts: StackCardsOptions = {
      top, offset, scale, focus, focusShrinkPx, focusStackShrinkPx, focusMinScale, focusCenterScale,
      focusBandSize, focusBandStep, stackLimit, root, ignoreReducedMotion,
    };
    let ctl: StackCardsController = stackCards(list, opts);

    // 运行期切换「减少动态」：重建控制器以应用 / 撤销缩放。
    let mq: MediaQueryList | null = null;
    const onChange = () => {
      ctl.destroy();
      ctl = stackCards(list, opts);
    };
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        mq = window.matchMedia('(prefers-reduced-motion: reduce)');
        if (mq.addEventListener) mq.addEventListener('change', onChange);
        else mq.addListener(onChange);
      } catch {
        mq = null;
      }
    }

    return () => {
      if (mq) {
        if (mq.removeEventListener) mq.removeEventListener('change', onChange);
        else mq.removeListener(onChange);
      }
      ctl.destroy();
    };
  }, [node, enabled, top, offset, scale, focus, focusShrinkPx, focusStackShrinkPx, focusMinScale, focusCenterScale, focusBandSize, focusBandStep, stackLimit, root, ignoreReducedMotion, listKey]);

  return ref;
}
