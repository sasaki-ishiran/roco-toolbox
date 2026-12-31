import { createModuleStore } from './createModuleStore';

/**
 * 看板目标奖牌组合旁的「异色」条件开关。
 *
 * 单牌 / 双牌 / 满分双牌都能叠加异色条件；勾选后，
 * 种公推荐与母本缺口里并入的迭代路线只展示能出异色蛋的配窝（至少一方为异色亲本）。
 */
const STORAGE_KEY = 'roco.shinyTarget';

const readShinyTarget = (): boolean => {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
};

const store = createModuleStore<boolean>(readShinyTarget());

export function setShinyTarget(next: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
  } catch {
    // 隐私模式：只在本次会话生效
  }
  store.set(next);
}

export function useShinyTarget(): boolean {
  return store.use();
}

/** 供单元测试复位。 */
export function resetShinyTargetForTest(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 忽略存储不可用
  }
  store.set(false);
}
