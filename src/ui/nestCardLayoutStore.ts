import { createModuleStore } from './createModuleStore';

/**
 * 配窝卡的版式偏好：平铺 / 堆叠。
 *
 * 看板宽屏会同时挂两份 NestPlanCard（种公推荐、母本缺口），收起右栏时还会重挂载；
 * 偏好放在模块级 store 并落 localStorage，两处联动，切页签 / 重挂载 / 刷新都不丢。
 * 默认平铺；横屏本来就不跑堆叠，偏好保留，转回竖屏后继续生效。
 */
export type NestCardLayout = 'flat' | 'stack';

export const NEST_CARD_LAYOUT_STORAGE_KEY = 'roco.nestCardLayout.v1';

const sanitize = (value: unknown): NestCardLayout => (value === 'stack' ? 'stack' : 'flat');

const store = createModuleStore<NestCardLayout>('flat', {
  persistKey: NEST_CARD_LAYOUT_STORAGE_KEY,
  migrate: sanitize,
});

export function getNestCardLayout(): NestCardLayout {
  return store.get();
}

export function useNestCardLayout(): NestCardLayout {
  return store.use();
}

export function setNestCardLayout(next: NestCardLayout): void {
  if (store.get() === next) return;
  store.set(next);
}

/** 供单元测试复位。 */
export function resetNestCardLayoutForTest(): void {
  store.set('flat');
}
