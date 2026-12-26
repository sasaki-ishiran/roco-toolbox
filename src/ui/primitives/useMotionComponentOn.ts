import { useSyncExternalStore } from 'react';
import { isMotionComponentOn, subscribeMotion, type MotionComponentId } from '../theme/themeStore';

/**
 * 订阅某一类组件动效此刻是否生效（总档「关闭」或该组件被关掉 → false）。
 * 用于需要在脚本里实时响应开关的动效（下滑隐藏顶栏等）。
 */
export function useMotionComponentOn(id: MotionComponentId): boolean {
  return useSyncExternalStore(
    subscribeMotion,
    () => isMotionComponentOn(id),
    () => true,
  );
}
