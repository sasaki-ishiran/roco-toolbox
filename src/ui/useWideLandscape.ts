import { useEffect, useState } from 'react';

/**
 * 宽横屏判定（2026-11-21）：16:9 / 16:10 这类宽屏才并排两个面板；
 * 4:3 和竖屏仍走「点击切换」的老逻辑。抽成共享 hook，收集页的
 * 5 / 6 列切换也用同一份断点，避免两处写的宽度对不上。
 */
const QUERY = '(orientation: landscape) and (min-width: 1120px)';

export function useWideLandscape(): boolean {
  const [wide, setWide] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(QUERY).matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(QUERY);
    const onChange = () => setWide(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return wide;
}

/**
 * 是否处在横屏（任意宽度）：看板左栏折叠、收集页右栏折叠都只在横屏生效，
 * 竖屏保持原来的单列 / 上下顺序，避免把这些桌面式分栏带到手机上。
 */
const LANDSCAPE_QUERY = '(orientation: landscape)';

export function useLandscape(): boolean {
  const [landscape, setLandscape] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(LANDSCAPE_QUERY).matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(LANDSCAPE_QUERY);
    const onChange = () => setLandscape(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return landscape;
}

/**
 * 横屏且宽度 ≥1000px：母本页首屏先铺 6 组蛋组（见 MotherView 的 initialSections）。
 * 精灵背包收起筛选后的加列不按这个断点，而是按「卡片宽度不变」反推列数
 * （`petGridColumns.ts`），手机横屏 844 也会加列。
 */
const TABLET_LANDSCAPE_QUERY = '(orientation: landscape) and (min-width: 1000px)';

export function useTabletLandscape(): boolean {
  const [wide, setWide] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(TABLET_LANDSCAPE_QUERY).matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(TABLET_LANDSCAPE_QUERY);
    const onChange = () => setWide(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return wide;
}

/**
 * 家园配窝卡「左侧两组三只 + 右侧竖排两只」断点（2026-11-22 用户口径）。
 *
 * 手机横屏（19.5:9，约 800~1080px）的可用宽放不下两个三只组（473×2 = 946），
 * 但放得下一组三只 + 一组竖排两只（473 + 约 170 = 约 650）。
 * 再宽到能并排两个三只组时就不该再拆，所以设了上限。
 */
const HOME_PAIR_SPLIT_QUERY =
  '(orientation: landscape) and (max-height: 600px) and (min-width: 800px) and (max-width: 1080px)';

export function useHomePairSplit(): boolean {
  const [split, setSplit] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(HOME_PAIR_SPLIT_QUERY).matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(HOME_PAIR_SPLIT_QUERY);
    const onChange = () => setSplit(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return split;
}

/**
 * 手机横屏（2026-11-30 用户口径「和宽横屏的卡片样式一致」）：
 * 横屏、宽 <1120、宽高比 ≥16:10 的窄横屏。主区只剩约 300px，四列时卡宽 70，
 * 放不下横屏大字几何（头像 58 / 名字 12.75）；改两列后卡宽约 145，与宽横屏实测的 148 一致，
 * 收起筛选后由 `columnsForCollapsedRail` 自动回到四列（约 155）。
 */
const PHONE_LANDSCAPE_QUERY =
  '(orientation: landscape) and (max-width: 1119px) and (min-aspect-ratio: 16/10)';

/**
 * 16:10 以上横屏（精灵背包横屏大字卡与「展开 4 列 / 收起 6 列」同一断点）。
 * 样式侧的 `(orientation: landscape) and (min-aspect-ratio: 16/10)` 必须与这里一致。
 */
const SIXTEEN_TEN_LANDSCAPE_QUERY =
  '(orientation: landscape) and (min-aspect-ratio: 16/10)';

export function useSixteenTenLandscape(): boolean {
  const [wide, setWide] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(SIXTEEN_TEN_LANDSCAPE_QUERY).matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(SIXTEEN_TEN_LANDSCAPE_QUERY);
    const onChange = () => setWide(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return wide;
}

export function usePhoneLandscape(): boolean {
  const [phone, setPhone] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(PHONE_LANDSCAPE_QUERY).matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(PHONE_LANDSCAPE_QUERY);
    const onChange = () => setPhone(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return phone;
}

/**
 * 视口宽度（2026-12-05）：母本页蛋组整块打包的每行容量按可用宽度反推，
 * 必须在窗口尺寸变化时重算——直接读 window.innerWidth 只在渲染那一下取一次，
 * 转屏 / 拖窗口后容量会停在旧值（REV 复审 RV-2）。
 */
export function useViewportWidth(): number {
  const read = () => (typeof window === 'undefined' ? 0 : window.innerWidth);
  const [width, setWidth] = useState(read);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return width;
}
