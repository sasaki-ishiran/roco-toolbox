import { AccountBlock, countOf } from './ImportResultCard';
import { toggleExpandedResult, useExpandedResult } from './additionCardStore';
import { useLastImportResult } from './useLastImportResult';
import { sortByAccountName } from './accountOrder';
import { STUDIO } from './studioSkin';

/**
 * 看板顶部的「本次新增」卡片：导入 / 云同步后立刻告诉用户这次新进来的、够格进看板分类的精灵。
 *
 * 2026-10-05（用户拍板）：明细从「导入数据」页移到看板，标题就叫「本次新增」；
 * 导入数据页只剩历史入口。重启后内存里没有最新结果 → 卡片不渲染（历史不走看板）。
 *
 * 默认只显示新增数量，切页时保留用户手动展开的明细。
 */
export function ImportAdditionCard({ tone = 'default' }: { tone?: 'default' | 'studio' } = {}) {
  const results = useLastImportResult();
  const expanded = useExpandedResult();
  const studio = tone === 'studio';

  if (results === null || results.length === 0) return null;

  const open = expanded === results;
  const total = results.reduce((sum, account) => sum + countOf(account), 0);
  /** 本次新增按账号分组展示，账号按数字排序（2026-11-20 用户口径）。 */
  const orderedResults = sortByAccountName(results, (account) => account.accountName);

  return (
    <section
      data-testid="import-result"
      className={studio ? `${STUDIO.card} p-4` : 'rounded-2xl bg-white p-4 shadow-sm'}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className={studio ? 'text-[13px] font-semibold text-ink' : 'text-sm font-medium text-slate-500'}>
          本次新增 {total} 只{' '}
          <span className="text-xs font-normal text-slate-500">全部导入账号 · 不限异色</span>
        </h2>
        <button
          type="button"
          data-testid="import-result-dismiss"
          aria-expanded={open}
          onClick={() => toggleExpandedResult(results)}
          className="min-h-[28px] shrink-0 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-600"
        >
          {open ? '收起' : '展开'}
        </button>
      </div>

      {/* ANIM2 ③：常驻 DOM + data-open 切换 grid 行 0fr↔1fr 展开（看板「本次新增」） */}
      <div
        className="roco-collapse-body"
        data-open={open ? 'true' : 'false'}
        aria-hidden={!open}
      >
        <div className="roco-collapse-inner">
          {total === 0 ? (
            <p className="mt-2 text-xs text-slate-400" data-testid="import-result-empty">
              本次没有新增符合看板分类的精灵。
            </p>
          ) : (
            <div className="mt-2 space-y-3">
              {orderedResults.map((account) => (
                <AccountBlock key={account.accountKey} account={account} />
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
