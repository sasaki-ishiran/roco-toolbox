/**
 * 母本链清单「行级虚拟化」纯函数与测量工具（2026-12-19 PERF3）。
 *
 * 背景：已收集 198 条母本链。旧实现把 198 行全部挂进 DOM（按图鉴号更是一次性
 * 把 198 行塞进一个分区一起挂出），并且每个分区用 `content-visibility:auto` +
 * 固定 180px 占位导致滚动高度随挂载漂移。
 *
 * 这里按 **grid 行** 开窗：只挂视口附近的行（可见行上下各加 overscan 行），
 * 其余行用分区内 `<ul>` 的 padding-top / padding-bottom 等高占位撑住。
 * 记 T = 分区总行数、W = 窗口内行数、stride = 行高 + 行距（gap）：
 *
 *   非空窗口（localStart..localEnd，W = localEnd - localStart > 0）：
 *     topPad    = localStart * stride
 *     bottomPad = (T - localEnd) * stride
 *     窗口内容高 = W * 行高 + (W - 1) * gap = W * stride - gap
 *     合计 = T * stride - gap = T * 行高 + (T - 1) * gap ✅
 *
 *   空窗口（整个分区在视口上方或下方）：
 *     整段占位 = T * stride - gap（不能写 T * stride，否则多一个 gap）
 *
 * 行高：竖屏 / 普通横屏母本卡固定 104px + gap-1(4px) = 108；
 * ≥1200px 大横屏 `mother-chain-row` 高 156px + 4px = 160。
 * 真实浏览器挂载后用 `measureMotherRowMetrics` 实测首行高度与 computed rowGap，
 * jsdom / 首帧无布局时用确定性 fallback。
 */

/** 母本卡行高（`PetCardLayout` 的 `h-[104px]`） */
export const MOTHER_ROW_HEIGHT_PX = 104;
/** ≥1200px 大横屏行高（`src/index.css` 的 `mother-chain-row { height: 156px }`） */
export const MOTHER_ROW_HEIGHT_BIG_WIDE_PX = 156;
/** 卡片网格行距（`ul.grid.gap-1` = 0.25rem = 4px） */
export const MOTHER_ROW_GAP_PX = 4;
/**
 * 可见行上下各多挂的 grid 行数。
 * 取 1 而不是 2：母本卡一行就是 4~8 张真卡，多挂一行就多一份挂载成本；
 * 配合 edgeBuffer=1，可见范围逼近窗口边缘时即提前一帧平移窗口（一帧一行，批量更小）。
 */
export const MOTHER_OVERSCAN_ROWS = 1;
/** 可见范围离窗口上下边缘不足 1 行才平移窗口（避免每滚一行就 setState） */
export const MOTHER_EDGE_BUFFER_ROWS = 1;
/**
 * jsdom（无布局）滚动定位估算用：分区标题行高度、分区间距（`space-y-2`）。
 * 只影响无布局环境下的可见行估算，真实浏览器一律以 DOM 实测坐标为准。
 */
export const MOTHER_TITLE_FALLBACK_PX = 28;
export const MOTHER_SECTION_GAP_PX = 8;

export interface MotherRowMetrics {
  height: number;
  gap: number;
  stride: number;
}

export interface MotherSectionLayout {
  /** 该分区第一行在整张链清单里的全局行号 */
  startRow: number;
  /** 该分区的 grid 行数 = ceil(条数 / 列数) */
  rows: number;
}

export interface MotherRowWindow {
  /** 窗口起始全局行（含） */
  startRow: number;
  /** 窗口结束全局行（不含） */
  endRow: number;
}

export interface MotherVisibleRows {
  start: number;
  end: number;
}

/** jsdom / 首帧无布局时的确定性行高回退 */
export function fallbackMotherRowMetrics(bigWide: boolean): MotherRowMetrics {
  const height = bigWide ? MOTHER_ROW_HEIGHT_BIG_WIDE_PX : MOTHER_ROW_HEIGHT_PX;
  return { height, gap: MOTHER_ROW_GAP_PX, stride: height + MOTHER_ROW_GAP_PX };
}

/** 按各分区命中链数切分 grid 行：行号连续，startRow 用于把全局窗口折算到分区内 */
export function layoutMotherSections(
  sectionGroupCounts: readonly number[],
  columns: number,
): { sections: MotherSectionLayout[]; totalRows: number } {
  const safeColumns = Math.max(1, Math.floor(columns) || 1);
  let startRow = 0;
  const sections = sectionGroupCounts.map((count) => {
    const rows = count > 0 ? Math.ceil(count / safeColumns) : 0;
    const layout: MotherSectionLayout = { startRow, rows };
    startRow += rows;
    return layout;
  });
  return { sections, totalRows: startRow };
}

/** 把窗口夹到 [0, totalRows]；空列表返回 0..0 */
export function clampMotherRowWindow(window: MotherRowWindow, totalRows: number): MotherRowWindow {
  if (totalRows <= 0) return { startRow: 0, endRow: 0 };
  const startRow = Math.max(0, Math.min(window.startRow, totalRows - 1));
  const endRow = Math.max(startRow + 1, Math.min(window.endRow, totalRows));
  return { startRow, endRow };
}

/** 窗口内要挂的分区局部行范围（localStartRow..localEndRow，均为 0 基行号） */
export function sectionRowWindow(
  layout: MotherSectionLayout,
  window: MotherRowWindow,
): { localStartRow: number; localEndRow: number } {
  const localStartRow = Math.max(0, Math.min(layout.rows, window.startRow - layout.startRow));
  const localEndRow = Math.max(localStartRow, Math.min(layout.rows, window.endRow - layout.startRow));
  return { localStartRow, localEndRow };
}

/**
 * 分区 `<ul>` 的上下占位（px）：
 * 非空窗口 top/bottom 见文件头守恒式；空窗口整段占位为 T*stride - gap。
 */
export function sectionWindowPadding(
  layout: MotherSectionLayout,
  window: MotherRowWindow,
  stride: number,
  gap: number,
): { top: number; bottom: number } {
  if (layout.rows <= 0) return { top: 0, bottom: 0 };
  const { localStartRow, localEndRow } = sectionRowWindow(layout, window);
  if (localEndRow <= localStartRow) {
    const fullHeight = Math.max(0, layout.rows * stride - gap);
    return localStartRow >= layout.rows
      ? { top: fullHeight, bottom: 0 }
      : { top: 0, bottom: fullHeight };
  }
  return {
    top: localStartRow * stride,
    bottom: (layout.rows - localEndRow) * stride,
  };
}

export interface ComputeNextMotherRowWindowOptions {
  overscan?: number;
  edgeBuffer?: number;
  /** true：布局变化 / resize 后强制按可见范围重新开窗；false：滚动时仅在可见范围逼近窗口边缘才平移 */
  force?: boolean;
}

/**
 * 滚动 / 布局变化后的窗口：
 * - 非 force 且可见范围在窗口内、离上下边缘都 ≥ edgeBuffer 行（或已贴列表端点）→ 返回原窗口，不 setState；
 * - 否则按可见行上下各扩 overscan 行重新开窗，并夹到 [0, totalRows]。
 */
export function computeNextMotherRowWindow(
  current: MotherRowWindow,
  visible: MotherVisibleRows,
  totalRows: number,
  options: ComputeNextMotherRowWindowOptions = {},
): MotherRowWindow {
  if (totalRows <= 0) return { startRow: 0, endRow: 0 };
  const overscan = options.overscan ?? MOTHER_OVERSCAN_ROWS;
  const edgeBuffer = options.edgeBuffer ?? MOTHER_EDGE_BUFFER_ROWS;
  const force = options.force ?? false;
  const clamped = clampMotherRowWindow(current, totalRows);
  const visibleStart = Math.max(0, Math.min(totalRows - 1, visible.start));
  const visibleEnd = Math.max(visibleStart + 1, Math.min(totalRows, visible.end));
  if (!force) {
    const topOk = clamped.startRow === 0 ? visibleStart === 0 : visibleStart >= clamped.startRow + edgeBuffer;
    const bottomOk = clamped.endRow === totalRows ? visibleEnd === totalRows : visibleEnd <= clamped.endRow - edgeBuffer;
    if (topOk && bottomOk) {
      return current.startRow === clamped.startRow && current.endRow === clamped.endRow
        ? current
        : clamped;
    }
  }
  const startRow = Math.max(0, visibleStart - overscan);
  const endRow = Math.min(totalRows, Math.max(visibleEnd + overscan, startRow + 1));
  return { startRow, endRow };
}

/**
 * 无布局环境（jsdom / 首帧）用的分区内容顶边估算坐标：
 * 每个分区 = 标题行（28）+ 全量内容高（T*stride - gap）+ 分区间距（8）。
 * 只用于 jsdom 滚动定位，与真实布局无关。
 */
export function fallbackSectionContentTops(
  layouts: readonly MotherSectionLayout[],
  stride: number,
  gap: number,
  titleHeight = MOTHER_TITLE_FALLBACK_PX,
  sectionGap = MOTHER_SECTION_GAP_PX,
): number[] {
  let y = 0;
  const tops: number[] = [];
  for (const layout of layouts) {
    const contentTop = y + titleHeight;
    tops.push(contentTop);
    const contentHeight = Math.max(0, layout.rows * stride - gap);
    y = contentTop + contentHeight + sectionGap;
  }
  return tops;
}

/**
 * 由各分区「第一行内容顶边」的坐标（与 viewTop/viewBottom 同一坐标系，内容坐标）
 * 求当前视口可见的全局行范围。只统计与视口相交的分区；完全不相交返回 null。
 */
export function visibleMotherRowRangeFromTops(
  tops: readonly number[],
  layouts: readonly MotherSectionLayout[],
  viewTop: number,
  viewBottom: number,
  stride: number,
  gap: number,
  totalRows: number,
): MotherVisibleRows | null {
  if (totalRows <= 0 || stride <= 0 || viewBottom <= viewTop) return null;
  let minRow = Number.POSITIVE_INFINITY;
  let maxRow = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < layouts.length; index += 1) {
    const layout = layouts[index];
    const contentTop = tops[index];
    if (layout.rows <= 0 || !Number.isFinite(contentTop)) continue;
    const contentBottom = contentTop + layout.rows * stride - gap;
    if (viewBottom <= contentTop || viewTop >= contentBottom) continue;
    const localStart = Math.max(
      0,
      Math.min(layout.rows, Math.floor((viewTop - contentTop) / stride)),
    );
    const localEnd = Math.max(
      localStart + 1,
      Math.min(layout.rows, Math.ceil((viewBottom - contentTop) / stride)),
    );
    minRow = Math.min(minRow, layout.startRow + localStart);
    maxRow = Math.max(maxRow, layout.startRow + localEnd);
  }
  if (!Number.isFinite(minRow) || !Number.isFinite(maxRow)) return null;
  return {
    start: Math.max(0, Math.min(totalRows - 1, minRow)),
    end: Math.max(1, Math.min(totalRows, maxRow)),
  };
}

/** 横屏收集页真正的滚动容器是 `.collection-main`；竖屏走 window（与 PetList 同一判定）。 */
export function findMotherScrollContainer(start: HTMLElement): HTMLElement | null {
  if (typeof window === 'undefined') return null;
  let node = start.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
      node.scrollHeight > node.clientHeight + 1
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

/** 当前 window 滚动位置（jsdom 测试可直接覆盖 window.scrollY） */
export function readWindowScrollY(): number {
  if (typeof window === 'undefined') return 0;
  const value = window.scrollY ?? window.pageYOffset;
  return Number.isFinite(value) ? value : 0;
}

/**
 * 实测首行 li 的高度 + 所在 ul 的 computed rowGap。
 * jsdom 无布局（高度 0）返回 null，调用方保留 fallback 常量。
 */
export function measureMotherRowMetrics(
  listRoot: HTMLElement | null,
  bigWide: boolean,
): MotherRowMetrics | null {
  if (!listRoot) return null;
  const row = listRoot.querySelector<HTMLElement>('[data-testid="mother-chain-row"]');
  if (!row) return null;
  const rect = row.getBoundingClientRect();
  if (!(rect.height > 0)) return null;
  const fallback = fallbackMotherRowMetrics(bigWide);
  let gap = fallback.gap;
  const list = row.closest('ul');
  if (list) {
    try {
      const style = window.getComputedStyle(list);
      const rowGap = parseFloat(style.rowGap || '');
      const gapValue = parseFloat((style as CSSStyleDeclaration & { gap?: string }).gap || '');
      if (Number.isFinite(rowGap) && rowGap >= 0) gap = rowGap;
      else if (Number.isFinite(gapValue) && gapValue >= 0) gap = gapValue;
    } catch {
      gap = fallback.gap;
    }
  }
  const height = rect.height;
  return { height, gap, stride: height + gap };
}
