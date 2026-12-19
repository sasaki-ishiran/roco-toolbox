import { useId } from 'react';
import { FIELD } from './styles';
import { useSearchBarExpand } from './useSearchBarExpand';

export interface SearchFieldProps {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  description?: string;
  testId?: string;
  className?: string;
}

/**
 * 清单搜索（2026-10-24 统一控件）：固定在清单顶部、独立于高级筛选。
 *
 * - 始终有可访问名称（label）
 * - 有值时才出现「清除搜索」，触区 44×44，且**只**清这个词——不碰其他筛选
 */
export function SearchField({
  label,
  value,
  onValueChange,
  placeholder,
  description,
  testId,
  className = '',
}: SearchFieldProps) {
  const id = useId();
  const { barRef, expand } = useSearchBarExpand<HTMLDivElement>();
  return (
    <div className={className}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      {description ? <p className="mb-1 text-xs text-slate-400">{description}</p> : null}
      <div ref={barRef} className="relative sbe-bar">
        <input
          id={id}
          type="search"
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          onFocus={expand}
          placeholder={placeholder}
          data-testid={testId}
          className={`${FIELD} ${value ? 'pr-12' : 'pr-3'}`}
        />
        {value ? (
          <button
            type="button"
            onClick={() => onValueChange('')}
            aria-label="清除搜索"
            className="absolute right-0 top-0 flex min-h-[36px] min-w-[36px] items-center justify-center text-sm text-slate-600"
          >
            ✕
          </button>
        ) : null}
      </div>
    </div>
  );
}
