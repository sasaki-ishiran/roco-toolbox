import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { createPortal } from 'react-dom';
import { track } from '../../api/analytics';
import type { AccountSnapshot } from '../../domain/parseBackup';
import {
  beijingDateTime,
  beijingToIso,
  listWildShinyCandidates,
  mergeRareEvents,
  pickedEntryOf,
  type RareColorKind,
  type RareEvent,
} from '../../domain/rareCalendar';
import { rareShinyChainOf, searchRareShinySpecies } from '../../domain/rareSpeciesSearch';
import { ModalSurface } from '../primitives/ModalSurface';
import { PetAvatar } from '../PetAvatar';
import { accountColor, tintOf } from './accountColors';
import { addManualEntries, newRareEntryId, removeManualEntry, useManualEntries } from './rareManualStore';

const WDS = ['一', '二', '三', '四', '五', '六', '日'];

const KIND_STYLE: Record<RareColorKind, string> = {
  '异色': 'bg-[var(--color-info-soft)] text-[var(--color-info)]',
  '炫彩': 'bg-accent-soft text-accent-strong',
};

const FIELD =
  'min-h-10 w-full rounded-xl border border-line-strong bg-surface px-3 py-2 text-sm font-normal text-ink-strong shadow-sm outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent-line';

const ANIM_CSS = `
@keyframes rare-in-left { from { opacity: .25; transform: translateX(18px); } to { opacity: 1; transform: none; } }
@keyframes rare-in-right { from { opacity: .25; transform: translateX(-18px); } to { opacity: 1; transform: none; } }
.rare-in-left { animation: rare-in-left 180ms ease-out; }
.rare-in-right { animation: rare-in-right 180ms ease-out; }
@media (prefers-reduced-motion: reduce) { .rare-in-left, .rare-in-right { animation: none; } }
`;

const pad2 = (n: number) => String(n).padStart(2, '0');
const keyOf = (y: number, m: number, d: number) => `${y}-${pad2(m)}-${pad2(d)}`;
const monthKeyOf = (y: number, m: number) => `${y}-${pad2(m)}`;
const parseMonthKey = (key: string): { y: number; m: number } => {
  const [y, m] = key.split('-').map(Number);
  return { y: y || 2026, m: m || 1 };
};
const shiftMonth = (cur: { y: number; m: number }, delta: number) => {
  const t = cur.y * 12 + (cur.m - 1) + delta;
  return { y: Math.floor(t / 12), m: (t % 12) + 1 };
};
const weekdayOf = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  return `周${WDS[(d.getUTCDay() + 6) % 7]}`;
};

function KindBadge({ kind }: { kind: RareColorKind }) {
  return <span className={`inline-flex shrink-0 items-center rounded-full px-1.5 py-px text-[10px] font-bold ${KIND_STYLE[kind]}`}>{kind}</span>;
}

export interface RareCalendarOverlayProps {
  open: boolean;
  onClose: () => void;
  snapshots: readonly AccountSnapshot[];
}

/**
 * 珍稀刷新日历（手机日历式可翻页）：
 * - 月份卡片左右滑动 / ‹ › 翻页；
 * - 「快速浏览」列出所有出现过珍稀精灵的日期，点一下直接跳到那个月并打开当天；
 * - 顶部账号图例按账号着色（可点筛选）；
 * - 「＋ 记录异色」：可从采集记录勾选野外异色，或手动选日期 + 精灵（只从官方五季异色名单选，支持拼音/错字模糊搜索并展示进化链）。
 * - 2026-12-27：日历层挂在 App 顶栏下方（保留「小布助手」/刷新/教程），竖屏按顶栏布局高度 offsetHeight 下移
 *   （不受下滑隐藏 translate 影响），横屏从左侧竖栏右侧开始；打开期间顶栏强制常显、不与日历重叠；
 *   日历根层与子弹层各占一条 history，手机侧滑 / 系统返回每次只收一层（子弹层 → 日历 → 原页面），不退出应用。
 */
export function RareCalendarOverlay({ open, onClose, snapshots }: RareCalendarOverlayProps) {
  const entries = useManualEntries();
  const eventsAll = useMemo(() => mergeRareEvents(snapshots, entries), [snapshots, entries]);
  const candidates = useMemo(() => listWildShinyCandidates(snapshots), [snapshots]);

  const accounts = useMemo(() => {
    const set = new Set<string>();
    for (const snap of snapshots) set.add(snap.accountName);
    for (const ev of eventsAll) set.add(ev.account);
    return [...set];
  }, [snapshots, eventsAll]);

  const today = beijingDateTime(new Date().toISOString())?.date ?? '2026-12-26';
  const [cursor, setCursor] = useState<{ y: number; m: number }>(() => {
    const latest = eventsAll[eventsAll.length - 1];
    if (latest) return parseMonthKey(latest.date.slice(0, 7));
    return parseMonthKey(today.slice(0, 7));
  });
  const [slide, setSlide] = useState<'left' | 'right' | 'none'>('none');
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addTab, setAddTab] = useState<'pick' | 'manual'>('pick');
  const [pickQuery, setPickQuery] = useState('');
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [mDate, setMDate] = useState(today);
  const [mAccount, setMAccount] = useState(accounts[0] ?? '');
  const [mPet, setMPet] = useState('');
  const [mSpeciesId, setMSpeciesId] = useState<number | null>(null);
  const [chromeBox, setChromeBox] = useState({ top: 0, left: 0 });
  const [mNote, setMNote] = useState('');
  const [formError, setFormError] = useState('');
  const userNavigated = useRef(false);
  const didJump = useRef(false);
  const touch = useRef<{ x: number; y: number } | null>(null);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const prevOpenRef = useRef(false);
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      track('rare_calendar_open');
    }
    prevOpenRef.current = open;
  }, [open]);
  // 系统返回键 / 手机侧滑返回：每层各占一条 history（日历根层 = 1，子弹层 = 2）。
  // 返回一次只退一层：先收子弹层（快速浏览/当天详情/记录异色），再收日历，回到进入日历前的页面，
  // 不会因为 popstate 里补 pushState（部分手机浏览器会拒绝）而直接退出应用。
  const openRef = useRef(open);
  openRef.current = open;
  const nestedOpenRef = useRef(false);
  nestedOpenRef.current = addOpen || quickOpen || selectedDate !== null;
  const historyDepth = (): number => {
    const state = window.history.state;
    if (!state || typeof state !== 'object') return 0;
    const value = (state as { rocoRareCalendar?: unknown }).rocoRareCalendar;
    return typeof value === 'number' && value > 0 ? value : 0;
  };
  const pushHistoryDepth = (depth: number) => {
    const previous = window.history.state && typeof window.history.state === 'object'
      ? window.history.state as Record<string, unknown>
      : {};
    try {
      window.history.pushState({ ...previous, rocoRareCalendar: depth }, '');
    } catch { /* 浏览器拒绝时只影响返回键分层，不影响日历本身 */ }
  };
  const syncHistoryDepth = (depth: number) => {
    const current = historyDepth();
    if (current <= depth) return;
    try { window.history.go(depth - current); } catch { /* ignore */ }
  };
  const ensureSheetDepth = () => {
    if (historyDepth() < 2) pushHistoryDepth(2);
  };
  const closeAllSheets = () => {
    setQuickOpen(false);
    setSelectedDate(null);
    setAddOpen(false);
  };
  useEffect(() => {
    if (open) {
      if (historyDepth() < 1) pushHistoryDepth(1);
      return;
    }
    // 页面内关闭（收起 / Esc / 父组件收起）：把日历与子弹层占的 history 条目退回去
    syncHistoryDepth(0);
  }, [open]);
  useEffect(() => {
    const onPopState = () => {
      if (!openRef.current) return;
      const depth = historyDepth();
      if (depth >= 2) return;
      if (depth === 1) {
        // 退掉的是子弹层：只收子弹层，日历留在原地等下一次返回
        if (nestedOpenRef.current) closeAllSheets();
        return;
      }
      // 退到日历之前：收掉子弹层与日历，回到进入日历前的页面（不退出应用）
      if (nestedOpenRef.current) closeAllSheets();
      onCloseRef.current();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  // Esc 只收根日历（子弹层的 Esc 由 ModalSurface 自己处理）
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || nestedOpenRef.current) return;
      e.preventDefault();
      onCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  // 打开日历时锁定底层页面滚动，避免底层「我的」页跟着滑动产生脱离感
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);
  // 日历层挂在 App 顶栏（小布助手 / 刷新 / 教程 + 页签）下方：
  // - 竖屏：高度取顶栏容器的布局高度 offsetHeight（不受「下滑隐藏顶栏」的 translate 影响，
  //   否则滚动到下方再点开日历时 rect.bottom 为负，日历会顶到 0 被顶栏盖住）；
  // - 横屏：顶栏是左侧竖栏，日历从竖栏右侧开始、顶部不留空；
  // - 打开期间给 html 加 rare-calendar-open：顶栏强制常显，不遮挡日历内容。
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    root.classList.add('rare-calendar-open');
    const measure = () => {
      const header = document.querySelector('header[data-mat="appbar"]');
      const host = (header?.parentElement ?? header) as HTMLElement | null;
      if (!host) return;
      const rect = host.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const isSideRail = rect.height >= vh * 0.6 && rect.width <= vw * 0.5;
      const next = isSideRail
        ? { top: 0, left: Math.round(rect.width || host.offsetWidth) }
        : { top: host.offsetHeight, left: 0 };
      setChromeBox((cur) => (cur.top === next.top && cur.left === next.left ? cur : next));
    };
    measure();
    const raf = window.requestAnimationFrame(measure);
    const host = (document.querySelector('header[data-mat="appbar"]')?.parentElement ?? null) as HTMLElement | null;
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (host) observer?.observe(host);
    let cancelled = false;
    void document.fonts?.ready?.then(() => { if (!cancelled) measure(); }).catch(() => {});
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    window.visualViewport?.addEventListener('resize', measure);
    return () => {
      cancelled = true;
      root.classList.remove('rare-calendar-open');
      window.cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
      window.visualViewport?.removeEventListener('resize', measure);
    };
  }, [open]);

  const openQuickSheet = () => {
    setQuickOpen(true);
    ensureSheetDepth();
  };
  const closeQuickSheet = () => {
    setQuickOpen(false);
    syncHistoryDepth(1);
  };
  const openAddSheet = () => {
    setFormError('');
    setMAccount((cur) => cur || accounts[0] || '');
    setAddOpen(true);
    ensureSheetDepth();
  };
  const closeAddSheet = () => {
    setAddOpen(false);
    syncHistoryDepth(1);
  };
  const openDay = (date: string) => {
    setSelectedDate(date);
    ensureSheetDepth();
  };
  const closeDay = () => {
    setSelectedDate(null);
    syncHistoryDepth(1);
  };

  // 快照异步到达后：第一次拿到事件时自动跳到最近一条，之后不再打扰用户翻页
  useEffect(() => {
    if (didJump.current || userNavigated.current || eventsAll.length === 0) return;
    didJump.current = true;
    const latest = eventsAll[eventsAll.length - 1];
    setCursor(parseMonthKey(latest.date.slice(0, 7)));
  }, [eventsAll]);

  useEffect(() => {
    if (accounts.length > 0 && !mAccount) setMAccount(accounts[0]);
  }, [accounts, mAccount]);

  const visibleEvents = useMemo(() => eventsAll.filter((e) => !hidden.has(e.account)), [eventsAll, hidden]);
  const byDate = useMemo(() => {
    const map = new Map<string, RareEvent[]>();
    for (const ev of visibleEvents) {
      const list = map.get(ev.date) ?? [];
      list.push(ev);
      map.set(ev.date, list);
    }
    return map;
  }, [visibleEvents]);

  const countsByAccount = useMemo(() => {
    const map = new Map<string, number>();
    for (const ev of eventsAll) map.set(ev.account, (map.get(ev.account) ?? 0) + 1);
    return map;
  }, [eventsAll]);

  if (!open) return null;

  const go = (delta: number) => {
    userNavigated.current = true;
    setSlide(delta > 0 ? 'left' : 'right');
    setCursor((cur) => shiftMonth(cur, delta));
  };

  const jumpToMonth = (key: string) => {
    userNavigated.current = true;
    setCursor(parseMonthKey(key));
    setSlide('none');
  };

  const jumpToEvent = (ev: RareEvent, withDay: boolean) => {
    jumpToMonth(ev.date.slice(0, 7));
    setQuickOpen(false);
    if (withDay) {
      setSelectedDate(ev.date);
      ensureSheetDepth();
    } else {
      syncHistoryDepth(1);
    }
  };

  const toggleAccount = (name: string) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const onTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    const t = e.touches[0];
    touch.current = t ? { x: t.clientX, y: t.clientY } : null;
  };
  const onTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touch.current;
    touch.current = null;
    const t = e.changedTouches[0];
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy) * 1.2) go(dx < 0 ? 1 : -1);
  };

  // ---- 月份卡片 ----
  const monthKey = monthKeyOf(cursor.y, cursor.m);
  const monthEvents = visibleEvents.filter((e) => e.date.startsWith(`${monthKey}-`));
  const first = new Date(cursor.y, cursor.m - 1, 1);
  const lead = (first.getDay() + 6) % 7;
  const totalDays = new Date(cursor.y, cursor.m, 0).getDate();
  const cells: Array<{ key: string; day: number; date: string } | null> = [];
  for (let i = 0; i < lead; i += 1) cells.push(null);
  for (let d = 1; d <= totalDays; d += 1) cells.push({ key: `${monthKey}-${pad2(d)}`, day: d, date: keyOf(cursor.y, cursor.m, d) });

  const monthsWithEvents = [...new Set(eventsAll.map((e) => e.date.slice(0, 7)))].sort().reverse();

  // ---- 速览 ----
  const quickList = [...visibleEvents].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

  // ---- 添加异色：采集候选 ----
  const addedCaptureKeys = new Set(entries.map((e) => e.linkedCaptureId).filter((x): x is string => Boolean(x)));
  const q = pickQuery.trim().toLowerCase();
  const filteredCandidates = q
    ? candidates.filter((c) => `${c.petName} ${c.account} ${c.nature ?? ''} ${c.location ?? ''} ${c.date}`.toLowerCase().includes(q))
    : candidates;
  const shownCandidates = filteredCandidates.slice(0, 120);

  const togglePick = (key: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const submitPicked = () => {
    const chosen = candidates.filter((c) => picked.has(c.key) && !addedCaptureKeys.has(c.key));
    if (chosen.length === 0) return;
    const newEntries = chosen.map((c) => pickedEntryOf(c, newRareEntryId('picked')));
    addManualEntries(newEntries);
    track('rare_calendar_add');
    const latest = [...newEntries].sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1))[0];
    setPicked(new Set());
    setPickQuery('');
    setAddOpen(false);
    const bj = latest ? beijingDateTime(latest.occurredAt) : null;
    if (latest && bj) {
      // 记录异色 → 直接打开当天详情：子弹层层数不变（仍是 2），不额外占 history
      jumpToMonth(bj.date.slice(0, 7));
      setSelectedDate(bj.date);
      ensureSheetDepth();
    } else {
      syncHistoryDepth(1);
    }
  };

  // ---- 手动添加：异色名单模糊搜索（只允许官方五季名单里的进化链形态） ----
  const manualHits = addOpen && addTab === 'manual' && mSpeciesId == null ? searchRareShinySpecies(mPet, 8) : [];
  const selectedChain = mSpeciesId != null ? rareShinyChainOf(mSpeciesId) : null;
  const pickManualSpecies = (name: string, id: number) => {
    setMPet(name);
    setMSpeciesId(id);
    setFormError('');
  };

  const submitManual = () => {
    const petName = mPet.trim();
    if (!petName || mSpeciesId == null) { setFormError('请从匹配结果里选择精灵'); return; }
    // 只保留日期：时间固定 00:00（2026-12-27 用户要求删掉手动时间）
    const iso = beijingToIso(mDate);
    if (!iso) { setFormError('请选择有效日期'); return; }
    addManualEntries([{
      id: newRareEntryId('manual'),
      account: mAccount || accounts[0] || '我的账号',
      petName,
      speciesId: mSpeciesId,
      occurredAt: iso,
      note: mNote.trim() || undefined,
    }]);
    track('rare_calendar_add');
    setMPet(''); setMSpeciesId(null); setMNote(''); setFormError('');
    setAddOpen(false);
    jumpToMonth(mDate.slice(0, 7));
    setSelectedDate(mDate);
    ensureSheetDepth();
  };

  const dayEvents = selectedDate ? (eventsAll.filter((e) => e.date === selectedDate)) : [];

  return (
    <>
      <style>{ANIM_CSS}</style>
      {open ? createPortal(
      <div
        className="fixed inset-x-0 bottom-0 z-40 overflow-y-auto overscroll-contain bg-page"
        style={{ top: chromeBox.top, left: chromeBox.left }}
        data-testid="rare-calendar-overlay"
        role="region"
        aria-label="珍稀刷新日历"
      >
        <div className="mx-auto min-h-full max-w-2xl bg-page pb-16 text-ink-strong" data-testid="rare-calendar">
          {/* 顶部：标题/收起 + 账号图例 + 记录异色 */}
          <div className="sticky top-0 z-10 border-b border-line bg-page/95 px-3 pb-2.5 pt-2 backdrop-blur">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold text-ink-strong">珍稀刷新日历</h2>
              <button
                type="button"
                onClick={onClose}
                data-testid="rare-calendar-close"
                aria-label="关闭日历"
                className="inline-flex min-h-8 items-center rounded-full border border-line bg-surface px-3 text-xs font-semibold text-ink-soft active:bg-surface-sunken"
              >
                收起 ×
              </button>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5" data-testid="rare-legend">
                {accounts.length === 0 ? <span className="text-xs text-ink-muted">导入数据后显示账号</span> : null}
                {accounts.map((name) => {
                  const color = accountColor(name, accounts);
                  const off = hidden.has(name);
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => toggleAccount(name)}
                      className={`inline-flex min-h-7 items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 text-xs font-semibold transition-opacity ${off ? 'opacity-35' : ''}`}
                      title="点击显示/隐藏该账号"
                    >
                      <span className="size-2.5 rounded-full" style={{ background: color }} />
                      <span>{name}</span>
                      <span className="font-normal text-ink-muted">{countsByAccount.get(name) ?? 0}</span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={openAddSheet}
                data-testid="rare-add-open"
                className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-ink-strong px-3.5 text-xs font-bold text-surface active:opacity-80"
              >
                ＋ 记录异色
              </button>
            </div>

            {/* 月份切换条 */}
            <div className="mt-2.5 flex items-center justify-between gap-2 rounded-2xl border border-line bg-surface px-1.5 py-1 shadow-card">
              <button type="button" aria-label="上一月" data-testid="rare-prev-month" onClick={() => go(-1)} className="flex size-9 items-center justify-center rounded-xl text-xl text-ink-soft active:bg-surface-sunken">‹</button>
              <div className="text-center leading-tight" data-testid="rare-calendar-month">
                <div className="text-base font-extrabold">{cursor.y}年{cursor.m}月</div>
                <div className="text-[11px] text-ink-muted">{monthEvents.length > 0 ? `${monthEvents.length} 条幸运记录` : '本月暂无记录'}</div>
              </div>
              <button type="button" aria-label="下一月" data-testid="rare-next-month" onClick={() => go(1)} className="flex size-9 items-center justify-center rounded-xl text-xl text-ink-soft active:bg-surface-sunken">›</button>
            </div>

            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-[11px] text-ink-muted">左右滑动切换月份 · 点日期看详情</span>
              <button
                type="button"
                onClick={openQuickSheet}
                data-testid="rare-quick-open"
                className="inline-flex min-h-8 items-center gap-1 rounded-full border border-line bg-surface px-3 text-xs font-bold text-accent-strong active:bg-surface-sunken"
              >
                快速浏览
              </button>
            </div>
          </div>

          {/* 月份卡片 */}
          <div className="px-3 pt-3">
            <div className="rounded-2xl border border-line bg-surface p-2.5 shadow-card">
              <div className="grid grid-cols-7">
                {WDS.map((w) => <span key={w} className="pb-1 text-center text-[11px] font-semibold text-ink-faint">{w}</span>)}
              </div>
              <div
                key={monthKey}
                data-testid="rare-month-card"
                className={`grid grid-cols-7 gap-1 ${slide === 'left' ? 'rare-in-left' : slide === 'right' ? 'rare-in-right' : ''}`}
                onTouchStart={onTouchStart}
                onTouchEnd={onTouchEnd}
              >
                {cells.map((cell, idx) => {
                  if (!cell) return <div key={`empty-${idx}`} className="min-h-[58px]" />;
                  const evs = byDate.get(cell.date) ?? [];
                  const isToday = cell.date === today;
                  return (
                    <button
                      key={cell.key}
                      type="button"
                      data-testid={`rare-day-${cell.date}`}
                      aria-label={`${cell.date}${evs.length ? `：${evs.map((e) => `${e.account} ${e.petName}`).join('、')}` : ''}`}
                      onClick={() => { if (evs.length) openDay(cell.date); }}
                      className={`flex min-h-[58px] flex-col gap-0.5 rounded-xl border px-0.5 pb-1 pt-1 text-left transition-colors ${
                        evs.length
                          ? 'cursor-pointer border-line bg-surface active:bg-surface-sunken'
                          : 'cursor-default border-transparent'
                      } ${isToday ? 'border-accent-line bg-accent-soft' : ''}`}
                    >
                      <span className={`text-center text-[11.5px] tabular-nums ${evs.length ? 'font-bold text-ink-strong' : 'text-ink-faint'}`}>{cell.day}</span>
                      {evs.slice(0, 2).map((ev) => {
                        const color = accountColor(ev.account, accounts);
                        return (
                          <span
                            key={ev.id}
                            className="block w-full truncate rounded-md px-0.5 text-center text-[10px] font-extrabold leading-[1.55]"
                            style={{ background: tintOf(color), color, borderLeft: `2px solid ${color}` }}
                          >
                            {ev.petName}
                          </span>
                        );
                      })}
                      {evs.length > 2 ? <span className="text-center text-[10px] font-semibold text-ink-muted">+{evs.length - 2}</span> : null}
                    </button>
                  );
                })}
              </div>
            </div>

          </div>
        </div>
      </div>,
        document.body,
      ) : null}

      {/* 快速浏览 */}
      <ModalSurface open={quickOpen} title="快速浏览 · 幸运日期" placement="sheet" size="lg" onClose={closeQuickSheet} testId="rare-quick-sheet">
        <div className="px-4 pb-5 pt-3">
          {eventsAll.length === 0 ? (
            <div className="py-8 text-center text-sm text-ink-muted">还没有幸运记录</div>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap gap-1.5" data-testid="rare-quick-months">
                {monthsWithEvents.map((mk) => {
                  const { y, m } = parseMonthKey(mk);
                  const n = eventsAll.filter((e) => e.date.startsWith(`${mk}-`)).length;
                  return (
                    <button
                      key={mk}
                      type="button"
                      onClick={() => { jumpToMonth(mk); closeQuickSheet(); }}
                      className="inline-flex min-h-8 items-center gap-1 rounded-full border border-line bg-surface px-3 text-xs font-bold"
                    >
                      {y}年{m}月<span className="font-normal text-ink-muted">{n}</span>
                    </button>
                  );
                })}
              </div>
              <div className="space-y-1.5">
                {quickList.map((ev) => {
                  const color = accountColor(ev.account, accounts);
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => jumpToEvent(ev, true)}
                      className="flex w-full items-center gap-2.5 rounded-xl border border-line bg-surface px-3 py-2 text-left active:bg-surface-sunken"
                      data-testid={`rare-quick-item-${ev.date}`}
                    >
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} />
                      <PetAvatar gameId={ev.speciesId} name={ev.petName} shiny={ev.kind === '异色'} size={24} />
                      <span className="w-[86px] shrink-0 text-xs font-semibold tabular-nums text-ink-soft">{ev.date.slice(5)} {ev.time.slice(0, 5)}</span>
                      <span className="min-w-0 flex-1 truncate text-sm font-bold">{ev.petName}</span>
                      <KindBadge kind={ev.kind} />
                      <span className="w-12 shrink-0 truncate text-right text-[11px] font-semibold" style={{ color }}>{ev.account}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </ModalSurface>

      {/* 某天详情 */}
      <ModalSurface
        open={selectedDate != null && dayEvents.length > 0}
        title={selectedDate ? `${selectedDate}（${weekdayOf(selectedDate)}）幸运记录` : ''}
        placement="sheet"
        size="lg"
        onClose={closeDay}
        testId="rare-day-sheet"
      >
        <div className="space-y-2.5 px-4 pb-5 pt-3">
          {dayEvents.map((ev) => {
            const color = accountColor(ev.account, accounts);
            return (
              <div key={ev.id} className="rounded-2xl border border-line bg-surface p-3" data-testid={`rare-event-${ev.id}`} style={{ borderLeft: `4px solid ${color}` }}>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-extrabold" style={{ color }}>
                    <span className="size-2 rounded-full" style={{ background: color }} />{ev.account}
                    {ev.catcher ? <span className="text-[10.5px] font-semibold text-ink-faint">（{ev.catcher}捕捉）</span> : null}
                  </span>
                  <KindBadge kind={ev.kind} />
                </div>
                <div className="mt-1 flex items-center gap-2.5">
                  <PetAvatar gameId={ev.speciesId} name={ev.petName} shiny={ev.kind === '异色'} size={44} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-lg font-extrabold">{ev.petName}</span>
                    </div>
                    <span className="text-xs tabular-nums text-ink-soft">{ev.date} {ev.time}</span>
                  </div>
                </div>
                {ev.colorfulCardImage ? (
                  <div className="mt-2 flex items-center gap-2.5 rounded-xl border border-line bg-surface-sunken p-2" data-testid={`rare-colorful-card-${ev.id}`}>
                    <img
                      src={ev.colorfulCardImage}
                      alt={`${ev.petName} 炫彩色卡`}
                      loading="lazy"
                      className="h-[52px] w-[90px] shrink-0 rounded-lg object-cover shadow-sm"
                      onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }}
                    />
                    <div className="min-w-0 text-[11.5px] leading-5 text-ink-soft">
                      <div className="font-bold text-ink-strong">炫彩色卡{ev.colorfulStyle ? ` · ${ev.colorfulStyle}` : ''}</div>
                      <div className="text-[10.5px] text-ink-faint">
                        {ev.kind === '异色' ? '棱镜球附带炫彩' : '野外炫彩'}
                      </div>
                    </div>
                  </div>
                ) : null}
                <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-xs text-ink-soft">
                  <div>获得等级：{ev.level != null ? `Lv.${ev.level}` : '—'}</div>
                  <div>性格：{ev.nature || '—'}</div>
                  <div>地点：{ev.location || '—'}</div>
                  <div>咕噜球：{ev.ballLabel || '—'}</div>
                  <div className="col-span-2">来源：{ev.sourceLabel || (ev.origin === 'manual' ? '手动记录' : '—')}</div>
                  {ev.catcher ? (
                    <div className="col-span-2">世界归属：{ev.account}（刷新在 {ev.account} 的世界，{ev.catcher}捕捉）</div>
                  ) : null}
                  {ev.prismColorful ? (
                    <div className="col-span-2 text-accent-strong">棱镜球附带炫彩</div>
                  ) : null}
                </div>
                {ev.note ? <div className="mt-2 rounded-xl bg-surface-sunken px-2.5 py-1.5 text-xs text-ink-soft">{ev.note}</div> : null}
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-[11px] text-ink-faint">
                    {ev.origin === 'auto' ? '自动记录' : ev.origin === 'picked' ? '来自采集记录（玩家勾选）' : '手动添加'}
                  </span>
                  {ev.origin !== 'auto' ? (
                    <button
                      type="button"
                      onClick={() => {
                        removeManualEntry(ev.id);
                        // 删掉当天最后一条后详情层会自动消失，同步把子弹层占的 history 退回日历根层
                        if (dayEvents.filter((e) => e.id !== ev.id).length === 0) closeDay();
                      }}
                      className="min-h-8 rounded-full border border-line px-3 text-xs font-semibold text-danger-strong"
                    >
                      删除
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </ModalSurface>

      {/* 记录异色 */}
      <ModalSurface
        open={addOpen}
        title="记录异色"
        placement="sheet"
        size="lg"
        onClose={closeAddSheet}
        testId="rare-add-sheet"
        footer={
          addTab === 'pick' ? (
            <button
              type="button"
              disabled={picked.size === 0}
              onClick={submitPicked}
              className="min-h-11 w-full rounded-full bg-ink-strong text-sm font-bold text-surface disabled:opacity-35"
            >
              加入日历（{picked.size}）
            </button>
          ) : (
            <button
              type="button"
              onClick={submitManual}
              className="min-h-11 w-full rounded-full bg-ink-strong text-sm font-bold text-surface"
            >
              添加到日历
            </button>
          )
        }
      >
        <div className="px-4 pb-4 pt-3">
          <div className="mb-3 grid grid-cols-2 gap-1 rounded-full bg-surface-sunken p-1">
            <button
              type="button"
              onClick={() => setAddTab('pick')}
              data-testid="rare-add-tab-pick"
              className={`min-h-8 rounded-full text-xs font-bold ${addTab === 'pick' ? 'bg-surface text-ink-strong shadow-sm' : 'text-ink-muted'}`}
            >
              从采集记录选择
            </button>
            <button
              type="button"
              onClick={() => setAddTab('manual')}
              data-testid="rare-add-tab-manual"
              className={`min-h-8 rounded-full text-xs font-bold ${addTab === 'manual' ? 'bg-surface text-ink-strong shadow-sm' : 'text-ink-muted'}`}
            >
              手动选日期添加
            </button>
          </div>

          {addTab === 'pick' ? (
            <>
              <input
                value={pickQuery}
                onChange={(e) => setPickQuery(e.target.value)}
                placeholder="搜索精灵 / 账号 / 性格 / 地点 / 日期"
                className={`mb-2 ${FIELD}`}
                data-testid="rare-pick-search"
                data-mat="input"
              />
              {candidates.length === 0 ? (
                <div className="py-6 text-center text-xs leading-5 text-ink-muted">
                  当前导入的数据里没有「野外捕捉的异色」可选。
                </div>
              ) : shownCandidates.length === 0 ? (
                <div className="py-6 text-center text-xs text-ink-muted">没有匹配的精灵</div>
              ) : (
                <div className="max-h-[46vh] space-y-1.5 overflow-y-auto pr-0.5" data-testid="rare-pick-list">
                  {shownCandidates.map((c) => {
                    const color = accountColor(c.account, accounts);
                    const added = addedCaptureKeys.has(c.key);
                    const on = picked.has(c.key);
                    return (
                      <button
                        key={c.key}
                        type="button"
                        disabled={added}
                        onClick={() => togglePick(c.key)}
                        className={`flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors ${
                          added ? 'border-line opacity-45' : on ? 'border-ink-strong bg-surface' : 'border-line bg-surface'
                        }`}
                        data-testid={`rare-pick-${c.date}-${c.petName}`}
                      >
                        <span className={`flex size-5 shrink-0 items-center justify-center rounded-md border text-[11px] font-bold ${on ? 'border-ink-strong bg-ink-strong text-surface' : 'border-line-strong text-transparent'}`}>{on ? '✓' : ''}</span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-extrabold">{c.petName}</span>
                            <KindBadge kind={c.kind} />
                            {c.isPrismBall ? <span className="rounded-full bg-accent-soft px-1.5 py-px text-[10px] font-bold text-accent-strong">{c.prismColorful ? '棱镜球·附带炫彩' : '棱镜球'}</span> : null}
                            {added ? <span className="text-[11px] font-semibold text-ink-muted">已记录</span> : null}
                          </span>
                          <span className="mt-0.5 block truncate text-[11.5px] text-ink-soft">
                            <span style={{ color }} className="font-bold">{c.account}</span>
                            {c.catcher ? <span className="text-ink-faint">（{c.catcher}捕捉）</span> : null} · {c.date} {c.time.slice(0, 5)} · {c.location || '地点未知'} · {c.ballLabel || '球未知'}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                  {filteredCandidates.length > shownCandidates.length ? (
                    <div className="py-1 text-center text-[11px] text-ink-muted">仅显示前 {shownCandidates.length} 条（共 {filteredCandidates.length}），用搜索缩小范围</div>
                  ) : null}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-2.5">
              <label className="block text-xs font-semibold text-ink-soft">
                日期
                <input type="date" value={mDate} onChange={(e) => setMDate(e.target.value)} data-testid="rare-manual-date" data-mat="input" className={`mt-1 ${FIELD}`} />
              </label>
              <label className="block text-xs font-semibold text-ink-soft">
                账号
                <select value={mAccount} onChange={(e) => setMAccount(e.target.value)} data-testid="rare-manual-account" data-mat="select" className={`mt-1 ${FIELD}`}>
                  {(accounts.length ? accounts : [mAccount || '我的账号']).map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
              </label>
              <label className="block text-xs font-semibold text-ink-soft">
                精灵（支持名称或拼音搜索）
                <input
                  value={mPet}
                  onChange={(e) => { setMPet(e.target.value); setMSpeciesId(null); setFormError(''); }}
                  placeholder="输入精灵名或拼音，如 帽兜 / maodou"
                  autoComplete="off"
                  data-testid="rare-manual-pet"
                  data-mat="input"
                  className={`mt-1 ${FIELD}`}
                />
              </label>
              {mSpeciesId != null && selectedChain ? (
                <div className="rounded-xl border border-line bg-surface-sunken p-2" data-testid="rare-manual-chain">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                    <span>{selectedChain.season} {selectedChain.seasonName} · {selectedChain.category} · 进化链</span>
                    <button type="button" onClick={() => { setMSpeciesId(null); setMPet(''); }} data-testid="rare-manual-reselect" className="font-semibold text-accent-strong">重新搜索</button>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {selectedChain.members.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => pickManualSpecies(m.name, m.id)}
                        data-testid={`rare-manual-member-${m.id}`}
                        className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-2 text-xs font-bold transition-colors ${
                          m.id === mSpeciesId ? 'border-accent bg-surface text-accent-strong' : 'border-line bg-surface text-ink-soft'
                        }`}
                      >
                        <PetAvatar gameId={m.id} name={m.name} size={24} />
                        {m.name}
                      </button>
                    ))}
                  </div>
                </div>
              ) : mPet.trim() ? (
                <div className="max-h-[34vh] space-y-1.5 overflow-y-auto pr-0.5" data-testid="rare-species-hits">
                  {manualHits.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-xs text-ink-muted">
                      没有匹配的异色精灵
                    </p>
                  ) : manualHits.map((hit) => (
                    <div key={hit.chain.chainId} className="rounded-xl border border-line bg-surface p-2" data-testid={`rare-species-chain-${hit.chain.chainId}`}>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                        <span>{hit.chain.season} {hit.chain.seasonName} · {hit.chain.category}</span>
                        <span>匹配：{hit.matched.name}</span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {hit.chain.members.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => pickManualSpecies(m.name, m.id)}
                            data-testid={`rare-manual-member-${m.id}`}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-2 text-xs font-bold text-ink-soft active:bg-surface-sunken"
                          >
                            <PetAvatar gameId={m.id} name={m.name} size={24} />
                            {m.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
              <label className="block text-xs font-semibold text-ink-soft">
                备注（可选）
                <input value={mNote} onChange={(e) => setMNote(e.target.value)} placeholder="可留空，例如：群里报点 / 朋友世界蹭到" data-testid="rare-manual-note" data-mat="input" className={`mt-1 ${FIELD}`} />
              </label>
              {formError ? <div className="text-xs font-semibold text-danger-strong" data-testid="rare-manual-error">{formError}</div> : null}
            </div>
          )}
        </div>
      </ModalSurface>
    </>
  );
}
