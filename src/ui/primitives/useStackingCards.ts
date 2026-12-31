import { useLayoutEffect, useState } from 'react';
import { stackCards, type StackCardsOptions } from './stackCards';

/** 条件渲染时跟随实际列表节点。切号、切页签重新测量，追加由现有控制器处理。 */
export function useStackingCards<T extends HTMLElement = HTMLElement>(
  { listKey, enabled = true, root }: StackCardsOptions & { listKey?: string | number; enabled?: boolean } = {},
) {
  const [node, setNode] = useState<T | null>(null);

  useLayoutEffect(() => {
    if (!node || !enabled) return;
    const controller = stackCards(node, { root });
    return () => controller.destroy();
  }, [node, enabled, listKey, root]);

  return setNode;
}
