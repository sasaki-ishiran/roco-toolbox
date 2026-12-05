import { useState } from 'react';
import { STUDIO } from './studioSkin';

export interface ProgressCardProps {
  title: string;
  numerator: number;
  denominator: number;
  hint?: string;
  /** 给了它就整卡可点，用作快速入口 */
  onClick?: () => void;
  /** 可点卡的 testid（页面里可能有多张可点卡，避免 strict mode 冲突） */
  actionTestId?: string;
  /** 皮肤：'studio' = 极简工作室（22 圆角白卡 + 4px 黑细进度条）；默认不变 */
  tone?: 'default' | 'studio' | 'studio-dark';
}

export function ProgressCard({
  title,
  numerator,
  denominator,
  hint,
  onClick,
  actionTestId,
  tone = 'default',
}: ProgressCardProps) {
  const studio = tone === 'studio' || tone === 'studio-dark';
  const dark = tone === 'studio-dark';
  const percent = denominator > 0 ? Math.round((numerator / denominator) * 100) : 0;
  /** 说明默认收起：点标题右侧的圆圈问号再展开（2026-11-21 用户口径） */
  const [hintOpen, setHintOpen] = useState(false);
  const content = (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2
          className={
            dark
              ? 'text-[11px] font-medium text-[color:var(--color-hero-sub)]'
              : studio
                ? 'text-[11.5px] font-medium text-ink-muted'
                : 'text-sm font-medium text-slate-500'
          }
        >
          {title}
        </h2>
        {hint ? (
          <span
            role="button"
            tabIndex={0}
            aria-expanded={hintOpen}
            aria-label={hintOpen ? '收起说明' : '查看说明'}
            data-testid="progress-card-info"
            onClick={(event) => {
              event.stopPropagation();
              setHintOpen((open) => !open);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              event.stopPropagation();
              setHintOpen((open) => !open);
            }}
            className={`flex shrink-0 cursor-pointer items-center justify-center rounded-full border ${
              dark
                ? 'h-4 w-4 text-[9px] border-[color:var(--color-hero-line)] text-[color:var(--color-hero-sub)]'
                : studio
                  ? 'h-5 w-5 text-[11px] border-line text-ink-muted'
                  : 'h-5 w-5 text-[11px] border-slate-200 text-slate-400'
            }`}
          >
            ?
          </span>
        ) : null}
      </div>
      <p
        className={
          studio
            ? dark
              ? 'mt-1 text-[30px] font-semibold tracking-[-0.03em] text-[color:var(--color-hero-ink)] tabular-nums'
              : 'mt-1 text-[22px] font-semibold tracking-[-0.025em] text-ink tabular-nums'
            : 'mt-1 text-2xl font-semibold text-slate-900'
        }
      >
        {numerator}{' '}
        <span
          className={
            dark
              ? 'text-[13px] font-semibold text-[color:var(--color-hero-sub)]'
              : studio
                ? 'text-[15px] font-semibold text-ink-faint'
                : 'text-slate-400'
          }
        >{' '}/ {denominator}</span>
      </p>
      <div
        className={
          dark
            ? 'mt-2 h-2 w-full overflow-hidden rounded-full bg-[color:var(--color-hero-track)]'
            : studio
              ? 'mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-raised'
              : 'mt-2 h-2 w-full rounded-full bg-slate-100'
        }
      >
        <div
          className={
            dark ? 'h-2 rounded-full bg-[color:var(--color-hero-fill)]' : studio ? 'h-2 rounded-full bg-accent' : 'h-2 rounded-full bg-emerald-500'
          }
          style={{ width: `${percent}%` }}
        />
      </div>
      {hint && hintOpen ? (
        <p className={dark ? 'mt-1 text-xs text-[color:var(--color-hero-sub)]' : 'mt-1 text-xs text-slate-400'}>{hint}</p>
      ) : null}
    </>
  );

  // 卡片并排时等高（grid stretch），内容垂直居中避免矮卡下方留白（2026-10-05 修复）
  if (!onClick)
    return (
      <section
        className={
          dark
            ? 'flex flex-col justify-center'
            : `flex flex-col justify-center p-4 ${studio ? STUDIO.card : 'rounded-2xl bg-white shadow-sm'}`
        }
      >
        {content}
      </section>
    );

  return (
    <button
      type="button"
      onClick={onClick}
      className={
        dark
          ? 'flex flex-col justify-center text-left'
          : `flex flex-col justify-center p-4 text-left ${studio ? STUDIO.card : 'rounded-2xl bg-white shadow-sm'}`
      }
      data-testid={actionTestId ?? 'progress-card-action'}
    >
      {content}
    </button>
  );
}
