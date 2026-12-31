import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useBackStackEntry } from './historyBackStack';
import { TOUR_ANCHOR_ATTR, type TourStep } from './tour';

/**
 * 新手引导浮层：深色遮罩 + 目标位置的聚光方框 + 气泡说明。
 *
 * 遮罩只接管弹窗外部的点击：外部点击被拦截但不再关闭引导，也不穿透到底下的页面/控件；
 * 聚焦区域不盖遮罩，点击直达被高亮的控件；说明卡 `pointer-events-auto`，卡内按钮照常可用。
 * 遮罩对弹窗外背景做虚化，聚焦区域不虚化；材质选「无」时遮罩不虚化。
 *
 * 定位支持两种：`anchor`（data-tour 值）或 `selector`（任意 `[data-testid="..."]` 这类选择器，
 * 2026-11-25 加：页面里已有稳定 testid 时不用为了教程去改别人组件）。
 *
 * 锚点找不到时：普通步骤退化成居中的说明卡；标了 `skipWhenMissing` 的条件步骤
 * （蛋仓 / 广场 / 雷达这类「登录入组后才有」的元素）直接跳到下一步，不把卡片飘在空位置上。
 */
export interface TourOverlayProps {
  steps: TourStep[];
  onClose: () => void;
  /** 进入某一步时切页面/子视图（由 App 执行导航） */
  onEnter?: (step: TourStep) => void;
  /** 本机是否已有导入数据：`waitForImport` 那步据此放行 */
  importReady?: boolean;
}

const SPOT_PAD = 6;

/** 四角 L 形标记边长（h-3 w-3 = 12px）；定位时用它夹视口，防贴边溢出 */
const CORNER_SIZE = 12;
const TOOLTIP_MAX_WIDTH = 320;
const TOOLTIP_ESTIMATED_HEIGHT = 172;

const TOUR_BACKDROP_CSS = `
.tour-backdrop-pane {
  -webkit-backdrop-filter: blur(4px);
  backdrop-filter: blur(4px);
}
html[data-material='none'] .tour-backdrop-pane {
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}
`;

/** 等锚点挂载（切页/拉数据有延迟）最多等多少帧，约 1 秒 */
const MAX_WAIT_FRAMES = 60;

/** 条件步骤等多久才认定「这个锚点就是没有」并跳过（略大于上面的等待窗口） */
const MISSING_SKIP_MS = 1100;

export function TourOverlay({ steps, onClose, onEnter, importReady = false }: TourOverlayProps) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  /** 说明卡实际高度（按步骤文案换行数不同）：先给保守估值，挂载后实测，避免底部按钮被视口裁掉 */
  const [cardHeight, setCardHeight] = useState(TOOLTIP_ESTIMATED_HEIGHT);
  const targetRef = useRef<HTMLElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const onEnterRef = useRef(onEnter);
  const onCloseRef = useRef(onClose);
  /** 条件步骤「锚点不存在 → 自动下一步」用；每次渲染指向最新的 next */
  const advanceRef = useRef<() => void>(() => {});
  /** 进入「等导入」那步时本机是否已经有数据（有数据就不用自动跳，用户自己点下一步） */
  const readyAtEntryRef = useRef(importReady);
  const importReadyRef = useRef(importReady);
  importReadyRef.current = importReady;
  const step = steps[index];
  const last = index === steps.length - 1;
  /** 收尾「重看引导」步：跳过时先跳到这里，再点一次才关闭 */
  const hintIndex = useMemo(() => steps.findIndex((item) => item.hint === true), [steps]);
  const waitingForImport = step.waitForImport === true && !importReady;

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const measure = () => {
      const nextHeight = el.offsetHeight;
      if (nextHeight > 0) setCardHeight(nextHeight);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [index, waitingForImport]);

  useEffect(() => {
    onEnterRef.current = onEnter;
    onCloseRef.current = onClose;
  });

  useBackStackEntry(true, () => onCloseRef.current(), 'tour-overlay');

  // 无障碍（对照 primitives/ModalSurface 的既有做法）：聚焦卡片、Esc 关闭、关闭后还原焦点
  useEffect(() => {
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    return () => restoreFocusRef.current?.focus?.();
  }, []);

  useEffect(() => {
    cardRef.current?.focus();
  }, [index]);

  // 「先导入一次」那步：进入时先记住本机有没有数据，只有进入后才导入成功的才自动继续；
  // 本来就有数据的（重看引导）不抢跳，用户自己点下一步。
  useEffect(() => {
    readyAtEntryRef.current = importReadyRef.current;
  }, [index]);

  useEffect(() => {
    if (step.waitForImport !== true || !importReady || readyAtEntryRef.current || last) return;
    const timer = window.setTimeout(() => setIndex((value) => value + 1), 600);
    return () => window.clearTimeout(timer);
  }, [step.waitForImport, importReady, last]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // 上层还有模态弹层时让给它关，别一次 Esc 关两层
      if (document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // 进步骤：先切页面，再等锚点出现、滚到视野中间并量位置
  useEffect(() => {
    onEnterRef.current?.(step);
    let cancelled = false;
    let frame = 0;
    let tries = 0;
    targetRef.current = null;
    setRect(null);

    const hasTarget = Boolean(step.anchor || step.selector);

    const findAnchor = () => {
      if (step.selector) return document.querySelector(step.selector) as HTMLElement | null;
      if (step.anchor) {
        return document.querySelector(
          `[${TOUR_ANCHOR_ATTR}="${step.anchor}"]`,
        ) as HTMLElement | null;
      }
      return null;
    };

    const measure = (element: HTMLElement) => {
      targetRef.current = element;
      frame = requestAnimationFrame(() => {
        if (cancelled) return;
        // 量之前目标被卸载：清掉高亮，不画到错误位置
        setRect(element.isConnected ? element.getBoundingClientRect() : null);
      });
    };

    const locate = () => {
      if (cancelled) return;
      cancelAnimationFrame(frame);
      setRect(null);
      const element = findAnchor();
      if (!element) {
        if (hasTarget && tries < MAX_WAIT_FRAMES) {
          tries += 1;
          frame = requestAnimationFrame(locate);
        }
        return;
      }
      tries = 0;
      element.scrollIntoView?.({ block: 'center', inline: 'nearest' });
      measure(element);
    };

    locate();

    // 目标中途被卸载（用户点了别的页签）或晚挂载（数据还没回来）：每 0.6 秒补找一次
    const watchdog = hasTarget
      ? window.setInterval(() => {
          if (cancelled) return;
          const current = targetRef.current;
          if (current?.isConnected) return;
          const element = findAnchor();
          if (element) {
            tries = 0;
            element.scrollIntoView?.({ block: 'center', inline: 'nearest' });
            measure(element);
          } else if (current) {
            // 原来有目标、现在整个没了：退回居中说明卡，不指着空位置
            targetRef.current = null;
            setRect(null);
          }
        }, 600)
      : null;

    // 条件步骤：等满约 1 秒还是找不到锚点 → 认定这一步对本机不适用，自动进下一步
    const skipTimer =
      hasTarget && step.skipWhenMissing
        ? window.setTimeout(() => {
            if (cancelled) return;
            if (targetRef.current?.isConnected) return;
            advanceRef.current();
          }, MISSING_SKIP_MS)
        : null;

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      if (watchdog !== null) window.clearInterval(watchdog);
      if (skipTimer !== null) window.clearTimeout(skipTimer);
    };
    // step 由 index 决定，无需单独列进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  // 滚动 / 旋转屏幕后重新量一次，方框不会错位
  useEffect(() => {
    const update = () => {
      const element = targetRef.current;
      // 目标已不在页面上：交给上面每步的补找逻辑，别把高亮量成 0×0
      if (!element?.isConnected) return;
      setRect(element.getBoundingClientRect());
    };
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, []);

  const next = useCallback(() => {
    if (last) onClose();
    else setIndex((value) => value + 1);
  }, [last, onClose]);
  advanceRef.current = next;

  /**
   * 跳过：不直接消失，先跳到收尾的「教程入口」那一步（用户要求：跳过时也要告诉他能从教程再进）；
   * 已经在收尾步时再点才是真正关闭。
   */
  const skip = useCallback(() => {
    if (hintIndex >= 0 && index !== hintIndex) {
      setIndex(hintIndex);
      return;
    }
    onClose();
  }, [hintIndex, index, onClose]);

  const tooltipStyle: CSSProperties = useMemo(() => {
    const width = Math.min(TOOLTIP_MAX_WIDTH, window.innerWidth - 24);
    if (!rect || rect.height === 0) {
      return { left: '50%', top: '50%', width, transform: 'translate(-50%, -50%)' };
    }
    const below = rect.bottom + 12;
    const above = rect.top - 12 - cardHeight;
    const placeAbove = below + cardHeight > window.innerHeight - 12 && above > 12;
    const maxTop = Math.max(12, window.innerHeight - cardHeight - 12);
    return {
      left: Math.min(Math.max(12, rect.left + rect.width / 2 - width / 2), window.innerWidth - width - 12),
      // 目标滑到屏幕外时，卡片也要留在屏幕内（否则「下一步」会跟着滑出去，用户以为卡死）
      top: Math.max(
        12,
        Math.min(placeAbove ? above : below, maxTop),
      ),
      width,
    };
  }, [rect, cardHeight]);

  // 单独存数字（CSSProperties 的 left/top 是 string | number，直接取出来做四角定位会丢类型）
  // 2026-12-14 设计检查：目标贴屏边时 rect.left - SPOT_PAD 会变负、右侧会超出视口，
  // 这里统一夹到视口内——高亮框本身宽高也要跟着收，否则窄屏上整块会溢出 6~8px。
  const spot = (() => {
    if (!rect) return null;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(rect.width + SPOT_PAD * 2, vw);
    const height = Math.min(rect.height + SPOT_PAD * 2, vh);
    return {
      left: Math.min(Math.max(0, rect.left - SPOT_PAD), Math.max(0, vw - width)),
      top: Math.min(Math.max(0, rect.top - SPOT_PAD), Math.max(0, vh - height)),
      width,
      height,
    };
  })();

  return (
    <div className="pointer-events-none fixed inset-0 z-[80]" data-testid="tour-root">
      <style>{TOUR_BACKDROP_CSS}</style>
      {/* 外部遮罩：只拦截点击并虚化背景，不关闭引导。有聚焦目标时在目标矩形留洞，
          聚焦区域不盖遮罩，点击直达被高亮的控件（2026-12-22 用户口径）。 */}
      <div className="pointer-events-none absolute inset-0" data-testid="tour-backdrop">
        {spot ? (
          <>
            <div
              aria-hidden
              className="tour-backdrop-pane pointer-events-auto absolute left-0 right-0 top-0 cursor-default"
              style={{ height: Math.max(0, spot.top) }}
              onClick={(event) => event.stopPropagation()}
            />
            <div
              aria-hidden
              className="tour-backdrop-pane pointer-events-auto absolute bottom-0 left-0 right-0 cursor-default"
              style={{ top: spot.top + spot.height }}
              onClick={(event) => event.stopPropagation()}
            />
            <div
              aria-hidden
              className="tour-backdrop-pane pointer-events-auto absolute left-0 cursor-default"
              style={{ top: spot.top, width: Math.max(0, spot.left), height: spot.height }}
              onClick={(event) => event.stopPropagation()}
            />
            <div
              aria-hidden
              className="tour-backdrop-pane pointer-events-auto absolute right-0 cursor-default"
              style={{ top: spot.top, left: spot.left + spot.width, height: spot.height }}
              onClick={(event) => event.stopPropagation()}
            />
          </>
        ) : (
          <div
            aria-hidden
            className="tour-backdrop-pane pointer-events-auto absolute inset-0 cursor-default"
            onClick={(event) => event.stopPropagation()}
          />
        )}
      </div>
      {spot ? (
        <div
          data-testid="tour-spotlight"
          className="absolute rounded-xl ring-2 ring-emerald-400"
          style={{ ...spot, boxShadow: '0 0 0 9999px var(--color-scrim)' }}
        />
      ) : (
        <div className="absolute inset-0 bg-[var(--color-scrim)]" />
      )}

      {spot ? (
        <>
          <Corner className="-ml-0.5 -mt-0.5 border-l-2 border-t-2 rounded-tl-lg" left={spot.left} top={spot.top} />
          <Corner
            className="-mr-0.5 -mt-0.5 border-r-2 border-t-2 rounded-tr-lg"
            left={spot.left + spot.width - CORNER_SIZE}
            top={spot.top}
          />
          <Corner
            className="-mb-0.5 -ml-0.5 border-b-2 border-l-2 rounded-bl-lg"
            left={spot.left}
            top={spot.top + spot.height - CORNER_SIZE}
          />
          <Corner
            className="-mb-0.5 -mr-0.5 border-b-2 border-r-2 rounded-br-lg"
            left={spot.left + spot.width - CORNER_SIZE}
            top={spot.top + spot.height - CORNER_SIZE}
          />
        </>
      ) : null}

      <div
        ref={cardRef}
        role="dialog"
        aria-label="新手引导"
        aria-describedby="tour-card-body"
        tabIndex={-1}
        data-testid="tour-card"
        className="pointer-events-auto absolute rounded-2xl border border-[color:var(--color-hero-line)] bg-white p-4 focus:outline-none"
        style={{
          ...tooltipStyle,
          boxShadow: 'var(--shadow-sheet)',
          maxHeight: 'calc(100dvh - 24px)',
          overflowY: 'auto',
        }}
      >
        <div className="flex items-center justify-between">
          <span className="text-meta font-medium text-emerald-700" data-testid="tour-progress">
            第 {index + 1} / {steps.length} 步
          </span>
          <button
            type="button"
            onClick={skip}
            data-testid="tour-skip"
            className="min-h-[28px] px-1 text-meta text-ink-muted"
          >
            跳过
          </button>
        </div>
        <div aria-live="polite">
          <h3 className="mt-1 text-title font-semibold text-slate-800" data-testid="tour-title">
            {step.title}
          </h3>
          <p
            id="tour-card-body"
            className="mt-1 text-body leading-relaxed text-slate-600"
            data-testid="tour-body"
          >
            {step.body}
          </p>
          {waitingForImport ? (
            <p
              className="mt-2 rounded-lg bg-slate-50 px-2 py-1.5 text-meta text-slate-600"
              data-testid="tour-wait"
            >
              导入成功后会自动继续；也可以先跳过
            </p>
          ) : null}
        </div>
        <div className="mt-3 flex items-center gap-2">
          {index > 0 ? (
            <button
              type="button"
              onClick={() => setIndex((value) => value - 1)}
              data-testid="tour-prev"
              className="min-h-[36px] rounded-xl border border-slate-200 px-3 text-body font-medium text-slate-600"
            >
              上一步
            </button>
          ) : null}
          <button
            type="button"
            onClick={next}
            disabled={waitingForImport}
            data-testid={last ? 'tour-done' : 'tour-next'}
            className="min-h-[36px] flex-1 rounded-xl bg-accent-strong text-body font-medium text-white active:bg-accent-strong disabled:opacity-50"
          >
            {last ? (step.hint ? '知道了' : '开始用') : '下一步'}
          </button>
        </div>
      </div>
    </div>
  );
}

function Corner({
  className,
  left,
  top,
}: {
  className: string;
  left: number;
  top: number;
}) {
  // 2026-12-14 设计检查：四角标记向外扩 2px，贴屏边时会溢出，这里再夹一层。
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  return (
    <div
      aria-hidden
      className={`absolute h-3 w-3 border-emerald-400 ${className}`}
      style={{
        left: Math.min(Math.max(0, left), Math.max(0, vw - CORNER_SIZE)),
        top: Math.min(Math.max(0, top), Math.max(0, vh - CORNER_SIZE)),
      }}
    />
  );
}
