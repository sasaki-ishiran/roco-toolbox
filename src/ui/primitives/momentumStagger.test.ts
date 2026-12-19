import { describe, expect, it } from 'vitest';
import {
  MomentumStagger,
  STAGGER_BASE_DURATION_MS,
  STAGGER_BASE_STEP_MS,
  STAGGER_MIN_FACTOR,
  STAGGER_MIN_SPEED,
  decayScrollVelocity,
  staggerDurationMs,
  staggerSpeedFactor,
  staggerStepMs,
  type MomentumStaggerScheduler,
} from './momentumStagger';

function makeClock() {
  let now = 0;
  let nextHandle = 1;
  const frames = new Map<number, (at: number) => void>();
  const scheduler: MomentumStaggerScheduler = {
    now: () => now,
    requestFrame: (callback) => {
      const handle = nextHandle;
      nextHandle += 1;
      frames.set(handle, callback);
      return handle;
    },
    cancelFrame: (handle) => {
      frames.delete(handle);
    },
  };
  const step = (dt = 16.67) => {
    now += dt;
    const callbacks = [...frames.values()];
    frames.clear();
    for (const callback of callbacks) callback(now);
  };
  const advance = (framesCount: number, dt = 16.67) => {
    for (let i = 0; i < framesCount; i += 1) step(dt);
  };
  return {
    scheduler,
    step,
    advance,
    get now() {
      return now;
    },
    get pendingFrames() {
      return frames.size;
    },
  };
}

describe('momentumStagger 纯函数', () => {
  it('没有滑动历史时用基准节奏：35ms 间隔、220ms 时长', () => {
    expect(STAGGER_BASE_STEP_MS).toBe(35);
    expect(STAGGER_BASE_DURATION_MS).toBe(220);
    expect(staggerSpeedFactor(0, false)).toBe(1);
    expect(staggerStepMs(0, false)).toBe(35);
    expect(staggerDurationMs(0, false)).toBe(220);
  });

  it('滑动越快节奏越快，极慢时放慢但有下限', () => {
    const slow = staggerSpeedFactor(300, true);
    const normal = staggerSpeedFactor(900, true);
    const fast = staggerSpeedFactor(1800, true);
    expect(slow).toBe(STAGGER_MIN_FACTOR);
    expect(normal).toBe(1);
    expect(fast).toBe(2);
    expect(staggerStepMs(1800, true)).toBe(17.5);
    expect(staggerDurationMs(1800, true)).toBe(110);
    expect(staggerStepMs(300, true)).toBeGreaterThan(35);
    expect(staggerDurationMs(300, true)).toBeGreaterThan(220);
  });

  it('惯性衰减按时间计算指数摩擦', () => {
    expect(decayScrollVelocity(1000, 16.67)).toBeCloseTo(930, 5);
    expect(decayScrollVelocity(1000, 33.34)).toBeCloseTo(1000 * 0.93 * 0.93, 5);
  });
});

describe('MomentumStagger 控制器', () => {
  it('基准节奏下逐张释放，超过 12 张的卡片也全部参与 stagger', () => {
    const clock = makeClock();
    const controller = new MomentumStagger({ scheduler: clock.scheduler });
    const calls: Array<{ at: number; duration: number }> = [];
    for (let i = 0; i < 20; i += 1) {
      controller.enqueue((duration) => calls.push({ at: clock.now, duration }));
    }
    clock.advance(90, 16.67);

    expect(calls).toHaveLength(20);
    expect(calls.every((call) => call.duration === 220)).toBe(true);
    // 第 1 张首帧释放，之后大约每 35ms 释放一张（帧粒度 16.67ms，允许 33/50ms 波动）
    expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(30);
    expect(calls[1].at - calls[0].at).toBeLessThanOrEqual(51);
    expect(calls[19].at - calls[0].at).toBeGreaterThan(600);
    expect(calls[19].at - calls[0].at).toBeLessThan(850);
    expect(controller.pending).toBe(0);
    expect(controller.isRunning).toBe(false);
  });

  it('滚动越快，释放间隔和动画时长越短', () => {
    const clock = makeClock();
    const controller = new MomentumStagger({ scheduler: clock.scheduler });
    controller.notifyScroll(0, 0);
    clock.step(16.67);
    controller.notifyScroll(36, clock.now); // ≈ 2160 px/s

    const calls: Array<{ at: number; duration: number }> = [];
    for (let i = 0; i < 3; i += 1) {
      controller.enqueue((duration) => calls.push({ at: clock.now, duration }));
    }
    // 第一张下一帧立刻释放；后面两张很快跟上
    clock.advance(8, 16.67);
    expect(calls).toHaveLength(3);
    expect(calls[0].duration).toBeLessThan(220);
    expect(calls[0].duration).toBeLessThanOrEqual(110);
    expect(calls[1].at - calls[0].at).toBeLessThanOrEqual(34);
  });

  it('停止滚动后保留速度并惯性衰减：队列尾部的卡片变慢，但最终都能释放', () => {
    const clock = makeClock();
    const controller = new MomentumStagger({ scheduler: clock.scheduler });
    controller.notifyScroll(0, 0);
    clock.step(16.67);
    controller.notifyScroll(40, clock.now); // ≈ 2400 px/s
    const initialSpeed = controller.speed;
    expect(initialSpeed).toBeGreaterThan(2000);

    const calls: Array<{ at: number; duration: number }> = [];
    for (let i = 0; i < 16; i += 1) {
      controller.enqueue((duration) => calls.push({ at: clock.now, duration }));
    }
    // 不再喂滚动事件：速度应逐帧衰减，队列全部释放后控制器停下
    clock.advance(240, 16.67);
    expect(calls).toHaveLength(16);
    expect(controller.speed).toBe(0);
    expect(controller.isRunning).toBe(false);
    expect(controller.pending).toBe(0);
    // 惯性尾段释放的卡片时长比开头快滑时更长
    expect(calls[calls.length - 1].duration).toBeGreaterThan(calls[0].duration);
    expect(calls[calls.length - 1].duration).toBeGreaterThan(220);
  });

  it('clear() 清空未释放队列并停止帧循环', () => {
    const clock = makeClock();
    const controller = new MomentumStagger({ scheduler: clock.scheduler });
    let released = 0;
    controller.enqueue(() => { released += 1; });
    controller.enqueue(() => { released += 1; });
    controller.clear();
    clock.advance(10);
    expect(released).toBe(0);
    expect(controller.pending).toBe(0);
    expect(controller.isRunning).toBe(false);
    expect(clock.pendingFrames).toBe(0);
  });

  it('速度低于停住阈值时不再保留惯性', () => {
    const clock = makeClock();
    const controller = new MomentumStagger({ scheduler: clock.scheduler });
    controller.notifyScroll(0, 0);
    clock.step(16.67);
    controller.notifyScroll(1, clock.now); // 60 px/s：进入滑动，但速度很低
    clock.advance(240, 16.67);
    expect(controller.speed).toBe(0);
    expect(controller.isRunning).toBe(false);
    expect(Math.abs(0)).toBeLessThan(STAGGER_MIN_SPEED);
  });
});
