import { useState } from 'react';

/**
 * 收集页右侧标题栏的「当前账号」切换（2026-12-06 用户口径）：
 * 仿真背包上方不再有自己的账号栏，账号统一在这里点开选择。
 *
 * 与 `AccountFilterBar` 的区别：这里**单选**——点哪个号就切到哪个号，
 * 不会把其余账号从全局筛选里排除掉。
 */
export function SimAccountSwitch({
  accounts,
  value,
  onChange,
}: {
  accounts: readonly string[];
  value: string;
  onChange: (account: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (accounts.length === 0) return null;
  const currentIndex = accounts.indexOf(value) + 1;

  return (
    <section className="relative min-w-0" data-testid="sim-account-switch">
      <button
        type="button"
        onClick={() => setOpen((wasOpen) => !wasOpen)}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={`当前账号 ${value}`}
        title={`当前账号 ${value}`}
        data-testid="sim-account-switch-btn"
        /* 2026-12-18：与精灵背包/母本/种公的账号摘要同一套槽位样式与高度，
           切仿真背包时第一格不再重排（沿用 AccountFilterBar compact 的 .dashboard-rail-account） */
        className="dashboard-rail-account"
      >
        <span className="dashboard-rail-account-name">{value}</span>
        {/* 2026-12-18 RFIX2 ②：用户改口「还是跳改成 1/N 吧」，与 AccountFilterBar compact 同款
            （计数 + 箭头），两态内容一致、同高，不再靠 min-height 硬锁。 */}
        <span className="dashboard-rail-account-count">
          <span>({currentIndex}/{accounts.length})</span>
          <span aria-hidden className="dashboard-rail-account-caret shrink-0">
            {open ? '⌃' : '⌄'}
          </span>
        </span>
      </button>
      {open ? (
        <div
          className="rail-account-popover"
          role="listbox"
          aria-label="当前账号"
          data-testid="sim-account-switch-options"
        >
          <div className="flex flex-col gap-1">
            {accounts.map((account) => (
              <button
                key={account}
                type="button"
                role="option"
                aria-selected={account === value}
                onClick={() => {
                  onChange(account);
                  setOpen(false);
                }}
                className="rail-account-option"
                data-testid={`sim-account-option-${account}`}
              >
                {account}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
