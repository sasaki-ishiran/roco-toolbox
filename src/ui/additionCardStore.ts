import { createModuleStore } from './createModuleStore';
import type { AccountImportResult } from '../domain/importDiff';

/** 仅记住手动展开的结果。切页保留展开状态，新导入或同步的结果默认收起。 */
const store = createModuleStore<AccountImportResult[] | null>(null);

/** 当前展开的结果，null 表示全部收起。 */
export function getExpandedResult(): AccountImportResult[] | null {
  return store.get();
}

/** 收起 / 展开这一份结果。 */
export function toggleExpandedResult(results: AccountImportResult[]): void {
  store.set(store.get() === results ? null : results);
}

export function useExpandedResult(): AccountImportResult[] | null {
  return store.use();
}
