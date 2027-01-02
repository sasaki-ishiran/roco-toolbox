import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LiveNearbyPet } from '../collector/captureProgress';
import { metersPerPixel, projectToPixel, worldMapForScene, worldMapImageUrl, type WorldMap } from '../pcap/worldMap';
import { kindDotColor, kindLabel } from './nearbyBadges';

const kindText = (kinds: readonly string[]) => kinds.map(kindLabel).join('·');

/** 默认视野半径 150m（= 横向 300m），刚好把 120m 圈完整包住 */
const DEFAULT_VIEW_METERS = 300;
/** 唯一的距离参考圈（半径 120m） */
const VIEW_RING_METERS = 120;
const ZOOM_KEY = 'roco.nearbyMapZoom';
const MIN_SCALE = 0.04;
const MAX_SCALE = 6;

/** 读取上次的缩放倍率；没有 / 非法时回默认 1（= 150m 视野）。导出仅供测试。 */
export function readSavedZoom(): number {
  if (typeof window === 'undefined') return 1;
  try {
    const value = Number(window.localStorage.getItem(ZOOM_KEY));
    if (Number.isFinite(value) && value >= 0.25 && value <= 8) return value;
  } catch {
    /* 忽略 */
  }
  return 1;
}

export interface NearbyMapProps {
  pets: readonly LiveNearbyPet[];
  /** 自身世界坐标（307）；没有时退回第一只精灵/地图中心 */
  origin: { x: number; y: number } | null;
  scene: number | null;
  className?: string;
}

export interface ViewState {
  scale: number;
  tx: number;
  ty: number;
}

/**
 * 自身位置变化 → 新的视图偏移：按同一位移平移地图，保留用户的缩放与拖动偏移。
 * 抽成纯函数，便于单测「自身移动时地图确实跟着走」。
 */
export function panForSelfMove(
  map: WorldMap,
  previous: { x: number; y: number },
  next: { x: number; y: number },
  view: ViewState,
): ViewState {
  const before = projectToPixel(map, previous);
  const after = projectToPixel(map, next);
  if (before.px === after.px && before.py === after.py) return view;
  return {
    ...view,
    tx: view.tx - (after.px - before.px) * view.scale,
    ty: view.ty - (after.py - before.py) * view.scale,
  };
}

/**
 * 以 (focusX, focusY) 为锚点缩放；任何一步算出 NaN / Infinity 都原样返回旧视图。
 */
export function zoomView(view: ViewState, factor: number, focusX: number, focusY: number): ViewState {
  if (!Number.isFinite(factor) || factor <= 0) return view;
  if (!Number.isFinite(focusX) || !Number.isFinite(focusY)) return view;
  const current = Number.isFinite(view.scale) && view.scale > 0 ? view.scale : 1;
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, current * factor));
  const ratio = scale / current;
  const tx = focusX - (focusX - view.tx) * ratio;
  const ty = focusY - (focusY - view.ty) * ratio;
  if (!Number.isFinite(scale) || !Number.isFinite(tx) || !Number.isFinite(ty)) return view;
  return { scale, tx, ty };
}

/** React.memo：父层无关状态变化不重绘整张地图；画布自身内部状态照常更新。 */
export const NearbyMap = memo(function NearbyMap({ pets, origin, scene, className }: NearbyMapProps) {
  const map = worldMapForScene(scene);
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<ViewState>({ scale: 0.6, tx: 0, ty: 0 });
  const [selected, setSelected] = useState<string | null>(null);
  const zoom = useRef(readSavedZoom());

  const self = useMemo(() => {
    if (origin) return origin;
    if (pets.length === 0) return null;
    return pets.reduce((best, pet) => {
      if (!pet.pos) return best;
      if (!best) return { x: pet.pos.x, y: pet.pos.y };
      return best;
    }, null as { x: number; y: number } | null);
  }, [origin, pets]);

  const baseScale = useCallback((width: number) => {
    if (!map || width === 0) return 1;
    return width / (DEFAULT_VIEW_METERS / metersPerPixel(map));
  }, [map]);

  const saveZoom = useCallback((scale: number, width: number) => {
    const base = baseScale(width);
    if (!base) return;
    zoom.current = scale / base;
    try {
      window.localStorage.setItem(ZOOM_KEY, String(zoom.current));
    } catch {
      /* 忽略 */
    }
  }, [baseScale]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      setSize({ width: rect.width, height: rect.height });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const centerOnSelf = useCallback(() => {
    if (!map || size.width === 0) return;
    const point = self ?? { x: map.originX + map.sideUnits / 2, y: map.originY + map.sideUnits / 2 };
    const { px, py } = projectToPixel(map, point);
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, baseScale(size.width) * zoom.current));
    if (!Number.isFinite(scale) || !Number.isFinite(px) || !Number.isFinite(py)) return;
    setView({
      scale,
      tx: size.width / 2 - px * scale,
      ty: size.height / 2 - py * scale,
    });
  }, [map, self, size.width, size.height, baseScale]);

  const lastFocus = useRef<{ x: number; y: number } | null>(null);
  const lastFit = useRef<{ map: WorldMap | null; width: number; height: number } | null>(null);
  useEffect(() => {
    if (!map || size.width === 0) return;
    const fitChanged = lastFit.current?.map !== map
      || lastFit.current?.width !== size.width
      || lastFit.current?.height !== size.height;
    lastFit.current = { map, width: size.width, height: size.height };
    const previous = lastFocus.current;
    lastFocus.current = self;
    if (fitChanged || !previous || !self) {
      centerOnSelf();
      return;
    }
    setView((current) => panForSelfMove(map, previous, self, current));
  }, [map, self, size.width, size.height, centerOnSelf]);

  const zoomAt = useCallback((factor: number, focusX: number, focusY: number) => {
    setView((current) => {
      const next = zoomView(current, factor, focusX, focusY);
      if (next !== current) saveZoom(next.scale, size.width);
      return next;
    });
  }, [saveZoom, size.width]);

  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const pinch = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStart = useRef<{ distance: number; scale: number } | null>(null);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('[data-map-pet]')) return;
    pinch.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch.current.size === 2) {
      const [a, b] = [...pinch.current.values()];
      pinchStart.current = { distance: Math.hypot(a.x - b.x, a.y - b.y), scale: view.scale };
      drag.current = null;
      return;
    }
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* 指针已回收时忽略 */
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (pinch.current.has(event.pointerId)) pinch.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const start = pinchStart.current;
    if (start && pinch.current.size === 2) {
      const [a, b] = [...pinch.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (distance > 0 && start.distance > 0) {
        const factor = distance / start.distance;
        setView((current) => {
          const next = zoomView(current, factor, size.width / 2, size.height / 2);
          if (next !== current) saveZoom(next.scale, size.width);
          return next;
        });
      }
      return;
    }
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    drag.current = { ...current, x: event.clientX, y: event.clientY };
    setView((value) => ({ ...value, tx: value.tx + dx, ty: value.ty + dy }));
  };

  const endPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    pinch.current.delete(event.pointerId);
    if (pinch.current.size < 2) pinchStart.current = null;
    if (drag.current?.id === event.pointerId) drag.current = null;
  };

  if (!map) return null;

  const scale = Number.isFinite(view.scale) && view.scale > 0 ? view.scale : 1;
  const tx = Number.isFinite(view.tx) ? view.tx : 0;
  const ty = Number.isFinite(view.ty) ? view.ty : 0;
  const selectedPet = selected ? pets.find((pet) => pet.key === selected) ?? null : null;
  const toScreen = (point: { x: number; y: number }) => {
    const { px, py } = projectToPixel(map, point);
    return { x: tx + px * scale, y: ty + py * scale, px, py };
  };
  const selfScreen = self ? toScreen(self) : null;

  return (
    <div
      ref={containerRef}
      className={`relative touch-none overflow-hidden rounded-2xl bg-surface-sunken ${className ?? 'aspect-square w-full'}`}
      data-testid="nearby-map-view"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
      onWheel={(event) => {
        try {
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          zoomAt(event.deltaY < 0 ? 1.18 : 1 / 1.18, event.clientX - rect.left, event.clientY - rect.top);
        } catch (error) {
          console.error('地图缩放失败', error);
        }
      }}
    >
      <img
        src={worldMapImageUrl(map)}
        alt={`${map.name}地图`}
        draggable={false}
        className="pointer-events-none absolute left-0 top-0 max-w-none select-none"
        style={{
          width: map.width * scale,
          height: map.height * scale,
          transform: `translate(${tx}px, ${ty}px)`,
          imageRendering: scale > 1.5 ? 'pixelated' : 'auto',
        }}
      />

      {/* 视野圈（以自身为圆心，帮助判断远近） */}
      {selfScreen ? [VIEW_RING_METERS].map((meters) => (
        <div
          key={meters}
          className="pointer-events-none absolute rounded-full border border-white/75"
          style={{
            left: selfScreen.x - (meters / metersPerPixel(map)) * scale,
            top: selfScreen.y - (meters / metersPerPixel(map)) * scale,
            width: (meters / metersPerPixel(map)) * scale * 2,
            height: (meters / metersPerPixel(map)) * scale * 2,
            boxShadow: '0 0 0 1px rgba(15,23,42,0.28)',
          }}
        >
          <span className="absolute left-1/2 top-0 -translate-x-1/2 -translate-y-full rounded-full bg-surface/90 px-1.5 py-0.5 text-[9px] font-medium leading-none text-ink shadow-sm">
            {meters}m
          </span>
        </div>
      )) : null}

      {pets.map((pet) => {
        if (!pet.pos) return null;
        const screen = toScreen(pet.pos);
        if (screen.x < -40 || screen.y < -40 || screen.x > size.width + 40 || screen.y > size.height + 40) return null;
        const distance = self
          ? Math.hypot(pet.pos.x - self.x, pet.pos.y - self.y) / 100
          : pet.distanceM ?? null;
        return (
          <button
            key={pet.key}
            type="button"
            data-map-pet={pet.key}
            onClick={(event) => {
              event.stopPropagation();
              setSelected(pet.key === selected ? null : pet.key);
            }}
            className="absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: screen.x, top: screen.y }}
            title={`${pet.name} ${pet.level}级${distance != null ? ` · ${distance.toFixed(0)}m` : ''}`}
          >
            {pet.alertReason ? (
              <span className="absolute left-1/2 top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-rose-500" />
            ) : null}
            <span
              className={`block rounded-full border-2 border-white shadow ${pet.rare ? 'h-3.5 w-3.5' : 'h-2.5 w-2.5'} ${
                pet.key === selected ? 'ring-2 ring-accent' : ''
              }`}
              style={{ background: kindDotColor(pet.kinds) }}
            />
            {pet.rare ? (
              <span className="absolute left-1/2 top-full mt-0.5 -translate-x-1/2 whitespace-nowrap rounded-full bg-surface/90 px-1.5 py-0.5 text-[9px] font-semibold leading-none text-ink-strong shadow-sm">
                {pet.name}
              </span>
            ) : null}
          </button>
        );
      })}

      {selfScreen && selfScreen.x > -20 && selfScreen.y > -20 && selfScreen.x < size.width + 20 && selfScreen.y < size.height + 20 ? (
        <div
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: selfScreen.x, top: selfScreen.y }}
        >
          <span className="block h-4 w-4 rounded-full border-2 border-white bg-sky-500 shadow-lg" />
          <span className="mt-0.5 block rounded-full bg-surface/85 px-1 text-center text-[9px] font-semibold leading-tight text-ink-strong shadow-sm">
            我
          </span>
        </div>
      ) : null}

      {/* 缩放 / 回到自身（避开右上角画布切换工具栏，放在右侧居中偏下） */}
      <div className="absolute bottom-9 right-2.5 flex flex-col gap-1.5">
        <button
          type="button"
          aria-label="放大"
          data-mat="btn"
          onClick={() => zoomAt(1.35, size.width / 2, size.height / 2)}
          className="flex h-8 w-8 items-center justify-center rounded-xl border border-line/70 bg-surface/90 text-sm font-semibold text-ink shadow-card"
        >
          +
        </button>
        <button
          type="button"
          aria-label="缩小"
          data-mat="btn"
          onClick={() => zoomAt(1 / 1.35, size.width / 2, size.height / 2)}
          className="flex h-8 w-8 items-center justify-center rounded-xl border border-line/70 bg-surface/90 text-sm font-semibold text-ink shadow-card"
        >
          −
        </button>
        <button
          type="button"
          aria-label="回到自身"
          title="回到自身"
          data-mat="btn"
          onClick={centerOnSelf}
          className="flex h-8 w-8 items-center justify-center rounded-xl border border-line/70 bg-surface/90 text-caption font-semibold text-accent-strong shadow-card"
        >
          我
        </button>
      </div>

      {/* 底部轻巧图例胶囊 */}
      <div className="pointer-events-none absolute bottom-2 left-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 rounded-full border border-line/60 bg-surface/85 px-2.5 py-1 text-[10px] font-medium text-ink-soft shadow-sm">
        <span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-full bg-sky-500" />我</span>
        <span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-full bg-slate-400" />普通</span>
        <span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-full bg-amber-600" />异色/炫彩</span>
        <span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-full bg-rose-600" />污染/命中</span>
      </div>

      {selectedPet ? (
        <div className="absolute bottom-10 left-2.5 right-12 rounded-2xl border border-line bg-surface/95 px-3 py-2 text-ink shadow-card">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-body font-semibold text-ink-strong">
                {selectedPet.name} · Lv{selectedPet.level}
                {selectedPet.gender ? ` · ${selectedPet.gender}` : ''}
              </p>
              <p className="text-caption text-ink-muted">
                {[
                  selectedPet.nature ? `性格 ${selectedPet.nature}` : '',
                  kindText(selectedPet.kinds),
                  selectedPet.distanceM != null ? `${selectedPet.distanceM.toFixed(0)}m` : '',
                ].filter(Boolean).join(' · ') || '普通精灵'}
              </p>
            </div>
            <button
              type="button"
              className="shrink-0 rounded-lg px-1.5 py-0.5 text-caption font-medium text-ink-muted"
              onClick={() => setSelected(null)}
            >
              关闭
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
});
