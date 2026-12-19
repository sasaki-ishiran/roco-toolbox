/**
 * 滚动速度驱动的卡片 stagger（精灵背包懒加载专用，2026-12-18）。
 *
 * 旧实现只给前 12 张卡挂 CSS stagger，其余卡片（以及滚动追加的卡片）没有入场；
 * 而且每次触底都会同步追加一批 DOM，配合 FLIP 会让画面在滚动中抽搐。
 *
 * 这里把「什么时候挂载 / 挂载后播多快」统一交给一个按帧推进的控制器：
 * - 基准节奏 35ms 一张、单张 220ms、缓动 cubic-bezier(.2,.7,.3,1)（2026-12-18 用户要求再加快）；
 * - 滑动越快，间隔和时长按速度等比例缩短（封顶 3.2 倍）；慢慢滑则放慢（最低 0.55 倍）；
 * - 停止滑动后不立刻回到基准速度：保留最后一次滚动速度，按每 16.67ms ×0.93 的摩擦惯性衰减，
 *   衰减过程中排队的卡片继续以逐渐变慢的节奏出现，直到速度低于阈值才停；
 * - 所有进入预加载范围的卡片都走这一套节奏，没有 12 张上限。
 *
 * 纯 TS、无 React / DOM 依赖，方便单测；PetList 负责用 IntersectionObserver 把「接近视口」的卡片入队。
 */

export const STAGGER_BASE_STEP_MS = 35;
export const STAGGER_BASE_DURATION_MS = 220;
export const STAGGER_EASING = 'cubic-bezier(0.2, 0.7, 0.3, 1)';
/** 速度基准：900 px/s 时用基准 35ms / 220ms；按比例换算 */
export const STAGGER_REF_SPEED = 900;
/** 极慢拖动 / 惯性尾段最少放慢到 0.55 倍；快速滑动最多加快到 3.2 倍 */
export const STAGGER_MIN_FACTOR = 0.55;
export const STAGGER_MAX_FACTOR = 3.2;
export const STAGGER_MIN_STEP_MS = 16;
export const STAGGER_MAX_STEP_MS = 100;
export const STAGGER_MIN_DURATION_MS = 80;
export const STAGGER_MAX_DURATION_MS = 480;
/** 惯性摩擦：每 16.67ms 保留的速度比例 */
export const STAGGER_FRICTION = 0.93;
/** 低于这个速度（px/s）视为停住 */
export const STAGGER_MIN_SPEED = 20;
/** 距离上一次滚动事件超过这么久，才开始按惯性衰减 */
export const STAGGER_SCROLL_IDLE_MS = 80;
/** 单帧最多释放几张，避免长帧 / 切回标签页后一次挂载太多卡片 */
export const STAGGER_MAX_RELEASES_PER_FRAME = 3;
const STAGGER_MAX_TRACKED_SPEED = 6000;

export interface MomentumStaggerScheduler {
  now(): number;
  requestFrame(callback: (now: number) => void): number;
  cancelFrame(handle: number): void;
}

export interface MomentumStaggerOptions {
  scheduler?: MomentumStaggerScheduler;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

/**
 * 速度倍率：`hasMotion=false`（首屏 / 筛选后首次出现）用基准 1 倍；
 * 一旦进入滑动，就按实际速度换算，停住或惯性衰减到低速时用最慢档 0.55。
 */
export function staggerSpeedFactor(speed: number, hasMotion = true): number {
  if (!hasMotion) return 1;
  const magnitude = Math.abs(speed);
  if (magnitude <= STAGGER_MIN_SPEED) return STAGGER_MIN_FACTOR;
  return clamp(magnitude / STAGGER_REF_SPEED, STAGGER_MIN_FACTOR, STAGGER_MAX_FACTOR);
}

/** 相邻两张卡片释放间隔（ms） */
export function staggerStepMs(speed: number, hasMotion = true): number {
  const factor = staggerSpeedFactor(speed, hasMotion);
  return clamp(STAGGER_BASE_STEP_MS / factor, STAGGER_MIN_STEP_MS, STAGGER_MAX_STEP_MS);
}

/** 单张卡片入场动画时长（ms） */
export function staggerDurationMs(speed: number, hasMotion = true): number {
  const factor = staggerSpeedFactor(speed, hasMotion);
  return clamp(
    STAGGER_BASE_DURATION_MS / factor,
    STAGGER_MIN_DURATION_MS,
    STAGGER_MAX_DURATION_MS,
  );
}

/** 惯性衰减一步：时间无关的指数摩擦，dt 用 ms */
export function decayScrollVelocity(velocity: number, dtMs: number): number {
  if (!velocity || dtMs <= 0) return velocity;
  const next = velocity * Math.pow(STAGGER_FRICTION, dtMs / 16.67);
  return Math.abs(next) < 0.01 ? 0 : next;
}

function defaultScheduler(): MomentumStaggerScheduler {
  return {
    now: () =>
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now(),
    requestFrame: (callback) => {
      if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(callback);
      return setTimeout(() => callback(defaultScheduler().now()), 16) as unknown as number;
    },
    cancelFrame: (handle) => {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle);
      else clearTimeout(handle);
    },
  };
}

type ReleaseCallback = (durationMs: number) => void;

export class MomentumStagger {
  private readonly scheduler: MomentumStaggerScheduler;
  private queue: ReleaseCallback[] = [];
  private frameHandle: number | null = null;
  private running = false;
  private velocity = 0;
  private hasMotion = false;
  private lastPosition: number | null = null;
  private lastPositionAt = 0;
  private lastInputAt = 0;
  private lastFrameAt = 0;
  private nextReleaseAt: number | null = null;

  constructor(options: MomentumStaggerOptions = {}) {
    this.scheduler = options.scheduler ?? defaultScheduler();
  }

  /** 当前跟踪到的滚动速度（px/s，带惯性衰减） */
  get speed(): number {
    return this.velocity;
  }

  /** 已入队、尚未释放的卡片数 */
  get pending(): number {
    return this.queue.length;
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** 把一张待挂载卡片加入队列；释放时会回传「此刻速度对应的动画时长」 */
  enqueue(callback: ReleaseCallback): void {
    this.queue.push(callback);
    if (!this.running) {
      this.lastFrameAt = 0;
      this.start();
    }
  }

  /** 卡片在排队期间被卸载（筛选 / 切页）：只移除这一项，不影响其余卡片节奏 */
  remove(callback: ReleaseCallback): boolean {
    const index = this.queue.indexOf(callback);
    if (index < 0) return false;
    this.queue.splice(index, 1);
    return true;
  }

  /**
   * 喂入滚动位置（px）和采样时间（ms）。首次采样只记基线；
   * 之后按位移 / 时间计算瞬时速度，并与上一次速度做平滑。
   */
  notifyScroll(position: number, at: number = this.scheduler.now()): void {
    if (this.lastPosition === null) {
      this.lastPosition = position;
      this.lastPositionAt = at;
      return;
    }
    const dt = clamp(at - this.lastPositionAt, 1, 100);
    const delta = position - this.lastPosition;
    this.lastPosition = position;
    this.lastPositionAt = at;
    if (delta === 0) return;

    const instant = (delta / dt) * 1000;
    if (this.velocity === 0 || Math.sign(instant) !== Math.sign(this.velocity)) {
      this.velocity = instant;
    } else {
      this.velocity = this.velocity * 0.5 + instant * 0.5;
    }
    this.velocity = clamp(
      this.velocity,
      -STAGGER_MAX_TRACKED_SPEED,
      STAGGER_MAX_TRACKED_SPEED,
    );
    this.lastInputAt = at;
    if (Math.abs(this.velocity) >= STAGGER_MIN_SPEED) this.hasMotion = true;
    if (!this.running) {
      this.lastFrameAt = 0;
      this.start();
    }
  }

  /** 卸载 / 列表重建：清空队列并取消帧回调 */
  clear(): void {
    this.queue = [];
    if (this.frameHandle !== null) {
      this.scheduler.cancelFrame(this.frameHandle);
      this.frameHandle = null;
    }
    this.running = false;
    this.velocity = 0;
    this.hasMotion = false;
    this.lastPosition = null;
    this.lastPositionAt = 0;
    this.lastInputAt = 0;
    this.lastFrameAt = 0;
    this.nextReleaseAt = null;
  }

  private start(): void {
    if (this.running) return;
    this.running = true;
    this.frameHandle = this.scheduler.requestFrame(this.pump);
  }

  private pump = (now: number): void => {
    if (!this.running) return;
    this.frameHandle = null;

    const dt = this.lastFrameAt === 0 ? 0 : clamp(now - this.lastFrameAt, 0, 64);
    this.lastFrameAt = now;

    // 滚动事件停止后，速度按摩擦自动衰减（惯性尾段）
    if (
      this.hasMotion &&
      this.velocity !== 0 &&
      now - this.lastInputAt > STAGGER_SCROLL_IDLE_MS
    ) {
      this.velocity = decayScrollVelocity(this.velocity, dt);
      if (Math.abs(this.velocity) < STAGGER_MIN_SPEED) this.velocity = 0;
    }

    const step = staggerStepMs(this.velocity, this.hasMotion);
    const duration = staggerDurationMs(this.velocity, this.hasMotion);

    if (this.nextReleaseAt === null) this.nextReleaseAt = now;
    let released = 0;
    while (
      this.queue.length > 0 &&
      now >= this.nextReleaseAt &&
      released < STAGGER_MAX_RELEASES_PER_FRAME
    ) {
      const callback = this.queue.shift();
      if (callback) {
        callback(duration);
        released += 1;
      }
      this.nextReleaseAt += step;
    }

    if (this.queue.length === 0) {
      this.nextReleaseAt = null;
    } else if (released === STAGGER_MAX_RELEASES_PER_FRAME && now >= this.nextReleaseAt) {
      // 还有积压且帧时间已落后：下一帧继续，不在一帧里突击挂载
      this.nextReleaseAt = now;
    }

    const coasting = this.hasMotion && Math.abs(this.velocity) >= STAGGER_MIN_SPEED;
    if (this.queue.length > 0 || coasting) {
      this.frameHandle = this.scheduler.requestFrame(this.pump);
      return;
    }

    this.running = false;
    this.lastFrameAt = 0;
    this.nextReleaseAt = null;
    this.velocity = 0;
    this.hasMotion = false;
    this.lastPosition = null;
    this.lastPositionAt = 0;
  };
}
