import { useMemo, useState, type KeyboardEvent } from 'react';
import { mergeRareEvents } from '../../../domain/rareCalendar';
import { Card } from '../../kit';
import { RareCalendarOverlay } from '../../rareCalendar/RareCalendarOverlay';
import { accountColor } from '../../rareCalendar/accountColors';
import { useManualEntries } from '../../rareCalendar/rareManualStore';
import type { SectionProps } from '../types';

/**
 * 「我的」页 · 珍稀刷新日历入口卡（2026-12-26）。
 *
 * 口径：非棱镜球野外捕捉的炫彩自动进日历（大世界刷新的珍稀精灵）；
 * 野外异色在日历内「＋ 记录异色」从采集记录勾选或手动选日期添加。
 * 卡面只展示汇总与最近一条，点开进入手机日历式的可翻页整屏日历。
 */
const CARD =
  'w-full cursor-pointer !p-[10px] text-left transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

const ICON_BOX =
  'flex size-9 shrink-0 items-center justify-center rounded-tile bg-accent-soft text-accent-strong';

export function RareCalendarSection({ ctx }: SectionProps) {
  const entries = useManualEntries();
  const events = useMemo(() => mergeRareEvents(ctx.snapshots, entries), [ctx.snapshots, entries]);
  const [open, setOpen] = useState(false);

  const accounts = useMemo(() => {
    const set = new Set<string>();
    for (const snap of ctx.snapshots) set.add(snap.accountName);
    for (const ev of events) set.add(ev.account);
    return [...set];
  }, [ctx.snapshots, events]);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const ev of events) map.set(ev.account, (map.get(ev.account) ?? 0) + 1);
    return map;
  }, [events]);

  const latest = events[events.length - 1];
  const summary = accounts.length
    ? accounts.map((name) => `${name} ${counts.get(name) ?? 0}`).join(' · ')
    : '暂无账号数据';

  const activate = () => setOpen(true);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      activate();
    }
  };

  return (
    <div data-section="rare-calendar">
      <Card
        role="button"
        tabIndex={0}
        aria-label="打开珍稀刷新日历"
        testId="rare-calendar-card"
        onClick={activate}
        onKeyDown={onKeyDown}
        className={CARD}
      >
        <div className="flex items-center gap-2.5">
          <span className={ICON_BOX} aria-hidden>
            <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3.5" y="5" width="17" height="15" rx="3" />
              <path d="M3.5 9.5h17M8 3.5v3M16 3.5v3" />
              <path transform="translate(12 14.5) scale(1.5)" fill="currentColor" stroke="none" d="M0-1.4L.4-.4L1.4 0L.4.4L0 1.4L-.4.4L-1.4 0L-.4-.4Z" />
            </svg>
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-body font-semibold text-ink-strong">珍稀刷新日历</span>
              <span className="inline-flex min-h-5 shrink-0 items-center rounded-chip bg-accent-soft px-1.5 text-caption font-semibold text-accent-strong">
                {events.length} 条幸运
              </span>
            </div>
            <div className="mt-0.5 truncate text-meta text-ink-muted" data-testid="rare-calendar-card-summary">
              {latest
                ? `最近：${latest.date.slice(5)} ${latest.petName}（${latest.account} · ${latest.kind}）`
                : '非棱镜球野外炫彩自动入历，野外异色可勾选或手动添加'}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink-muted">
              {accounts.map((name) => (
                <span key={name} className="inline-flex items-center gap-1">
                  <span className="size-2 rounded-full" style={{ background: accountColor(name, accounts) }} />
                  {summary.includes(name) ? `${name} ${counts.get(name) ?? 0}` : name}
                </span>
              ))}
              {accounts.length === 0 ? <span>{summary}</span> : null}
            </div>
          </div>
          <span className="shrink-0 text-meta font-semibold text-accent-strong">打开 ›</span>
        </div>
      </Card>
      <RareCalendarOverlay open={open} onClose={() => setOpen(false)} snapshots={ctx.snapshots} />
    </div>
  );
}
