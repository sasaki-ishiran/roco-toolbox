import { useEffect, useState } from 'react';
import { clearAccountFilter, useAccountFilter } from './accountFilterStore';
import { sortAccountNames } from './accountOrder';

export interface AccountFilterBarProps {
  accounts: string[];
  compact?: boolean;
}

/** 可折叠账号摘要与选择面板；与看板共用筛选状态和交互。 */
export function AccountFilterBar({ accounts: rawAccounts, compact = false }: AccountFilterBarProps) {
  // 账号一律按数字排序（2026-11-20 用户口径）：即使调用方传进来的顺序不对，这里也兜底。
  const accounts = sortAccountNames(rawAccounts);
  const [open, setOpen] = useState(false);
  const { excluded, toggleAccount, toggleAllAccounts } = useAccountFilter();
  const selectedAccounts = accounts.filter((account) => !excluded.has(account));
  const selectedCount = selectedAccounts.length;
  const noSelectedAccounts = accounts.length > 0 && selectedCount === 0;
  useEffect(() => {
    if (noSelectedAccounts) clearAccountFilter();
  }, [noSelectedAccounts]);
  if (accounts.length === 0) return null;

  return (
    <section className={compact ? 'relative min-w-0' : ''} data-testid="account-filter">
      <div className={compact ? 'min-w-0' : 'grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2'}>
        {compact ? null : <span className="text-xs font-medium text-slate-500">账号</span>}
        {accounts.length > 0 ? (
          <button
            type="button"
            onClick={() => setOpen((wasOpen) => !wasOpen)}
            aria-expanded={open}
            aria-controls={open ? 'account-filter-options' : undefined}
            aria-label={compact ? `账号筛选 ${selectedCount}/${accounts.length}` : undefined}
            className={
              compact
                ? 'dashboard-rail-account'
                : `flex min-h-[32px] min-w-0 w-full items-center rounded-lg border gap-1 px-2 text-xs text-slate-700 shadow-sm hover:border-emerald-300 ${
                    open ? 'border-emerald-300 bg-emerald-50/50' : 'border-slate-200 bg-white'
                  }`
            }
            data-testid="account-filter-summary"
            title={`${selectedAccounts.join('、')} (${selectedCount}/${accounts.length})`}
          >
            {compact ? (
              <>
                <span className="dashboard-rail-account-name">
                  {selectedAccounts[0] ?? '账号'}
                </span>
                <span className="dashboard-rail-account-count">
                  <span>({selectedCount}/{accounts.length})</span>
                  <span aria-hidden className="dashboard-rail-account-caret shrink-0">
                    {open ? '⌃' : '⌄'}
                  </span>
                </span>
              </>
            ) : (
              <>
              <span className="flex min-w-0 flex-1 items-center">
                <span
                  className={`truncate ${
                    selectedAccounts.length > 1 ? 'max-w-[45%] shrink-0' : 'min-w-0 flex-1'
                  }`}
                >
                  {selectedAccounts[0] ?? '选择账号'}
                </span>
                {selectedAccounts.length > 1 ? (
                  <span className="min-w-0 flex-1 truncate" title={selectedAccounts.slice(1).join('、')}>
                    、{selectedAccounts.slice(1).join('、')}
                  </span>
                ) : null}
              </span>
              <span className="shrink-0">{`(${selectedCount}/${accounts.length})`}</span>
              <span aria-hidden className="shrink-0 text-[10px] text-slate-600">
                {open ? '⌃' : '⌄'}
              </span>
              </>
            )}
          </button>
        ) : null}
      </div>
      {open && accounts.length > 0 ? (
        <div
          className={
            compact
              ? 'rail-account-popover'
              : 'mt-2 w-1/2 rounded-xl border border-slate-100 bg-slate-50/70 p-2'
          }
          data-testid="account-filter-selector"
          id="account-filter-options"
        >
          {selectedCount < accounts.length ? (
            <div className="mb-1 flex justify-end">
              <button
                type="button"
                onClick={() => toggleAllAccounts(accounts)}
                className={compact ? 'rail-account-select-all' : 'text-meta font-medium text-emerald-700'}
                data-testid="account-filter-select-all"
              >
                全选
              </button>
            </div>
          ) : null}
          <div className="flex flex-col gap-1" role="group" aria-label="账号选择">
            {accounts.map((account) => {
              const selected = !excluded.has(account);
              const isLastSelected = selected && selectedCount === 1;
              return (
                <button
                  key={account}
                  type="button"
                  aria-pressed={selected}
                  disabled={isLastSelected}
                  title={isLastSelected ? '至少保留一个已选账号' : account}
                  onClick={() => toggleAccount(account)}
                  className={
                    compact
                      ? 'rail-account-option'
                      : `min-h-[32px] w-full min-w-0 max-w-full truncate rounded-lg border px-2 text-left text-xs ${
                          selected
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                            : 'border-slate-200 bg-white text-slate-500'
                        } disabled:cursor-not-allowed`
                  }
                  data-testid={`account-filter-${account}`}
                >
                  {account}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}
