import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  applyMaterial,
  applyMotion,
  applyTheme,
  effectiveMotion,
  getMaterial,
  getMotion,
  getTheme,
  MATERIALS,
  materialName,
  MOTION_MS,
  MOTIONS,
  motionMs,
  motionName,
  readMaterial,
  readMotion,
  readTheme,
  setMaterial,
  setMotion,
  setTheme,
  subscribeMaterial,
  subscribeMotion,
  themeName,
  THEMES,
  THEME_MOTION_MS,
} from './themeStore';

const KEY = 'roco.theme';

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-theme-motion');
  vi.unstubAllGlobals();
  applyTheme('native');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-theme-motion');
});

describe('themeStore', () => {
  test('没选过时默认原生', () => {
    expect(readTheme()).toBe('native');
  });

  test('设置后写 localStorage 并改 <html data-theme>', () => {
    setTheme('waylight');
    expect(window.localStorage.getItem(KEY)).toBe('waylight');
    expect(document.documentElement.getAttribute('data-theme')).toBe('waylight');
    expect(getTheme()).toBe('waylight');
  });

  test('刷新后按存储值恢复', () => {
    window.localStorage.setItem(KEY, 'paper');
    expect(readTheme()).toBe('paper');
  });

  test('存储里是不认识的档位时回到原生', () => {
    window.localStorage.setItem(KEY, 'neon');
    expect(readTheme()).toBe('native');
  });

  test('十五档齐全且都有中文名', () => {
    expect(THEMES).toHaveLength(15);
    for (const option of THEMES) {
      expect(option.name.length).toBeGreaterThan(0);
      expect(themeName(option.id)).toBe(option.name);
    }
  });
});

describe('切换过渡动效', () => {
  test('切到不同档时挂过渡标记，动画结束后自动移除', () => {
    vi.useFakeTimers();
    setTheme('waylight');
    expect(document.documentElement.hasAttribute('data-theme-motion')).toBe(true);
    vi.advanceTimersByTime(THEME_MOTION_MS + 100);
    expect(document.documentElement.hasAttribute('data-theme-motion')).toBe(false);
  });

  test('点当前档不触发过渡', () => {
    setTheme('native');
    expect(document.documentElement.hasAttribute('data-theme-motion')).toBe(false);
  });

  test('系统开启减少动效时不挂过渡标记', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));
    setTheme('paper');
    expect(document.documentElement.hasAttribute('data-theme-motion')).toBe(false);
    expect(document.documentElement.getAttribute('data-theme')).toBe('paper');
  });
});

/** 可切换的 matchMedia 桩：返回 reduce 查询命中的 MediaQueryList 形状。 */
function stubReducedMotion(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? matches : false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
}

describe('材质 store', () => {
  beforeEach(() => {
    window.localStorage.removeItem('roco.material');
    document.documentElement.removeAttribute('data-material');
    applyMaterial('glass');
  });

  test('三档齐全：无 / 毛玻璃 / 液态玻璃', () => {
    expect(MATERIALS.map((m) => m.id)).toEqual(['none', 'blur', 'glass']);
    expect(MATERIALS.map((m) => m.name)).toEqual(['无', '毛玻璃', '液态玻璃']);
    for (const option of MATERIALS) {
      expect(option.desc.length).toBeGreaterThan(0);
      expect(materialName(option.id)).toBe(option.name);
    }
  });

  test('没选过时默认液态玻璃', () => {
    expect(readMaterial()).toBe('glass');
    expect(getMaterial()).toBe('glass');
  });

  test('设置后写 localStorage 并改 <html data-material>', () => {
    setMaterial('blur');
    expect(window.localStorage.getItem('roco.material')).toBe('blur');
    expect(document.documentElement.getAttribute('data-material')).toBe('blur');
    expect(getMaterial()).toBe('blur');
    expect(materialName(getMaterial())).toBe('毛玻璃');
  });

  test('刷新后按存储值恢复；旧值 acrylic / matte 一律回退液态玻璃', () => {
    window.localStorage.setItem('roco.material', 'blur');
    expect(readMaterial()).toBe('blur');
    window.localStorage.setItem('roco.material', 'acrylic');
    expect(readMaterial()).toBe('glass');
    window.localStorage.setItem('roco.material', 'matte');
    expect(readMaterial()).toBe('glass');
  });

  test('存储里是不认识的材质时回到默认液态玻璃', () => {
    window.localStorage.setItem('roco.material', 'metal');
    expect(readMaterial()).toBe('glass');
  });

  test('applyMaterial 写 html 属性并通知订阅者；切换不带主题过渡标记', () => {
    const listener = vi.fn();
    const off = subscribeMaterial(listener);
    applyMaterial('blur');
    expect(document.documentElement.getAttribute('data-material')).toBe('blur');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(document.documentElement.hasAttribute('data-theme-motion')).toBe(false);
    off();
    applyMaterial('none');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('存储读取抛异常时回默认档', () => {
    const spy = vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    try {
      expect(readMaterial()).toBe('glass');
      expect(readMotion()).toBe('full');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('动效 store', () => {
  beforeEach(() => {
    window.localStorage.removeItem('roco.motion');
    document.documentElement.removeAttribute('data-motion');
    vi.unstubAllGlobals();
    applyMotion('full');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    applyMotion('full');
  });

  test('三档齐全：完整 / 自定义 / 关闭', () => {
    expect(MOTIONS.map((m) => m.id)).toEqual(['full', 'custom', 'off']);
    expect(MOTIONS.map((m) => m.name)).toEqual(['完整', '自定义', '关闭']);
    for (const option of MOTIONS) {
      expect(motionName(option.id)).toBe(option.name);
    }
  });

  test('没选过时默认完整', () => {
    expect(readMotion()).toBe('full');
    expect(getMotion()).toBe('full');
    expect(effectiveMotion()).toBe('full');
  });

  test('设置后写 localStorage 并改 <html data-motion>', () => {
    setMotion('off');
    expect(window.localStorage.getItem('roco.motion')).toBe('off');
    expect(document.documentElement.getAttribute('data-motion')).toBe('off');
    expect(getMotion()).toBe('off');
    expect(effectiveMotion()).toBe('off');
  });

  test('刷新后按存储值恢复；无效值回默认完整', () => {
    window.localStorage.setItem('roco.motion', 'custom');
    expect(readMotion()).toBe('custom');
    // 旧版「轻柔」存量值迁移为「自定义」
    window.localStorage.setItem('roco.motion', 'soft');
    expect(readMotion()).toBe('custom');
    window.localStorage.setItem('roco.motion', 'turbo');
    expect(readMotion()).toBe('full');
  });

  test('applyMotion 写 html 属性并通知订阅者', () => {
    const listener = vi.fn();
    const off = subscribeMotion(listener);
    applyMotion('soft');
    expect(document.documentElement.getAttribute('data-motion')).toBe('soft');
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    applyMotion('full');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('系统 prefers-reduced-motion: reduce 时：完整自动降为轻柔', () => {
    stubReducedMotion(true);
    applyMotion('full');
    expect(effectiveMotion()).toBe('soft');
    expect(document.documentElement.getAttribute('data-motion')).toBe('soft');
    expect(getMotion()).toBe('full');
  });

  test('系统减少动态效果 + 用户选关闭：保持关闭，不回升到轻柔', () => {
    stubReducedMotion(true);
    applyMotion('off');
    expect(effectiveMotion()).toBe('off');
    expect(document.documentElement.getAttribute('data-motion')).toBe('off');
  });

  test('系统减少动态效果 + 用户选轻柔：仍是轻柔', () => {
    stubReducedMotion(true);
    applyMotion('soft');
    expect(effectiveMotion()).toBe('soft');
  });

  test('关闭系统减少动态效果后恢复完整', () => {
    stubReducedMotion(true);
    applyMotion('full');
    expect(effectiveMotion()).toBe('soft');
    stubReducedMotion(false);
    expect(effectiveMotion()).toBe('full');
    applyMotion('full');
    expect(document.documentElement.getAttribute('data-motion')).toBe('full');
  });

  test('MOTION_MS 三档时长与方案表一致', () => {
    expect(MOTION_MS.full).toMatchObject({
      press: 110, regular: 200, expand: 230, tab: 200, segment: 180, stack: 220, staggerStep: 24, staggerDur: 180,
    });
    expect(MOTION_MS.soft).toMatchObject({
      press: 90, regular: 160, expand: 184, tab: 160, segment: 144, stack: 176, staggerStep: 0, staggerDur: 120,
    });
    expect(MOTION_MS.off).toMatchObject({
      press: 1, regular: 1, expand: 1, tab: 1, segment: 1, stack: 1, staggerStep: 0, staggerDur: 1,
    });
  });

  test('motionMs 返回当前有效档的毫秒数（含 reduce 降档）', () => {
    applyMotion('full');
    expect(motionMs('press')).toBe(110);
    expect(motionMs('stack')).toBe(220);
    applyMotion('soft');
    expect(motionMs('expand')).toBe(184);
    applyMotion('off');
    expect(motionMs('regular')).toBe(1);
    stubReducedMotion(true);
    applyMotion('full');
    expect(motionMs('press')).toBe(90);
  });
});

describe('系统减少动态效果切换（matchMedia change 实时响应）', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.removeItem('roco.motion');
    document.documentElement.removeAttribute('data-motion');
  });

  test('change 触发后订阅者被通知、data-motion 在 full↔soft 间切换；选关闭后保持 off；监听只绑一次', async () => {
    // 模块级 reduceBound / currentMotion 是单例状态：换一份全新模块实例，拿到干净的首绑流程
    vi.resetModules();
    let matches = false;
    const changeHandlers: Array<() => void> = [];
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        return query.includes('prefers-reduced-motion') ? matches : false;
      },
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: (type: string, fn: () => void) => {
        if (type === 'change') changeHandlers.push(fn);
      },
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));
    const store = await import('./themeStore');
    const listener = vi.fn();
    const unsubscribe = store.subscribeMotion(listener);

    store.applyMotion('full');
    expect(document.documentElement.getAttribute('data-motion')).toBe('full');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(changeHandlers).toHaveLength(1);
    // 再次 applyMotion 不重复绑定 change
    store.applyMotion('full');
    expect(changeHandlers).toHaveLength(1);
    listener.mockClear();

    // 系统打开「减少动态效果」：有效档 full → soft，订阅者被通知，JS 侧 motionMs 同步降档，用户偏好仍是 full
    matches = true;
    changeHandlers.forEach((fn) => fn());
    expect(document.documentElement.getAttribute('data-motion')).toBe('soft');
    expect(store.effectiveMotion()).toBe('soft');
    expect(store.motionMs('stack')).toBe(176);
    expect(store.getMotion()).toBe('full');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(changeHandlers).toHaveLength(1);

    // 系统关闭：soft → full，再次通知
    matches = false;
    changeHandlers.forEach((fn) => fn());
    expect(document.documentElement.getAttribute('data-motion')).toBe('full');
    expect(store.motionMs('stack')).toBe(220);
    expect(listener).toHaveBeenCalledTimes(2);

    // 用户选「关闭」后，系统开关来回切都保持 off（但每次仍通知订阅者）
    store.setMotion('off');
    expect(document.documentElement.getAttribute('data-motion')).toBe('off');
    listener.mockClear();
    matches = true;
    changeHandlers.forEach((fn) => fn());
    expect(document.documentElement.getAttribute('data-motion')).toBe('off');
    expect(store.effectiveMotion()).toBe('off');
    matches = false;
    changeHandlers.forEach((fn) => fn());
    expect(document.documentElement.getAttribute('data-motion')).toBe('off');
    expect(store.getMotion()).toBe('off');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(changeHandlers).toHaveLength(1);
    unsubscribe();
  });
});

/* ============================================================================
 * CSS 静态契约（jsdom 不算样式，按仓库惯例读源码核对）
 * ========================================================================== */
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const themesCss = stripComments(readFileSync(resolve(process.cwd(), 'src/ui/theme/themes.css'), 'utf8'));
const indexCss = stripComments(readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8'));

/** 取选择器精确等于 selector 的第一个规则体（允许选择器在逗号列表里）。 */
function blockOf(css: string, selector: string): string {
  let from = 0;
  for (;;) {
    const idx = css.indexOf(selector, from);
    if (idx < 0) return '';
    const before = css.slice(0, idx).trimEnd();
    const after = css.slice(idx + selector.length).trimStart();
    const boundaryBefore = before === '' || [',', '}', '{'].includes(before[before.length - 1]);
    const boundaryAfter = after.startsWith('{') || after.startsWith(',');
    if (boundaryBefore && boundaryAfter) {
      const open = css.indexOf('{', idx + selector.length);
      let depth = 0;
      for (let i = open; i < css.length; i += 1) {
        if (css[i] === '{') depth += 1;
        else if (css[i] === '}') {
          depth -= 1;
          if (depth === 0) return css.slice(open + 1, i);
        }
      }
      return '';
    }
    from = idx + selector.length;
  }
}

describe('材质 token（themes.css）', () => {
  test('默认 :root 与 html[data-material=glass] 给液态玻璃：25% 白 tint + 内外高光 + 折射层 blur(3px)，不带外阴影', () => {
    expect(themesCss).toMatch(/:root,\s*html\[data-material='glass'\]\s*\{/);
    const glass = blockOf(themesCss, "html[data-material='glass']");
    expect(glass).toContain('--surface-bg: rgba(255, 255, 255, 0.25)');
    expect(glass).toContain('--surface-filter: none');
    expect(glass).toContain('--surface-refract: blur(3px)');
    expect(glass).toContain('--surface-border: rgba(27, 39, 51, 0.14)');
    expect(glass).toContain('--surface-control-border: rgba(27, 39, 51, 0.16)');
    expect(glass).toContain('--surface-control-bg: rgba(255, 255, 255, 0.72)');
    expect(glass).toMatch(/--surface-highlight:[^;]*inset 2px 2px 1px 0 rgba\(255, 255, 255, 0\.5\)/);
    expect(glass).toMatch(/--surface-highlight:[^;]*inset -1px -1px 1px 1px rgba\(255, 255, 255, 0\.5\)/);
    expect(glass).toMatch(/--surface-shadow:\s*inset 2px 2px 1px 0 rgba\(255, 255, 255, 0\.5\)/);
    expect(glass).not.toMatch(/--surface-shadow:[^;]*rgba\(0, 0, 0/);
  });

  test('三档各自一套 token：none / blur / glass 的滤镜与底色可区分，旧 acrylic / matte 已删除', () => {
    const none = blockOf(themesCss, "html[data-material='none']");
    expect(none).toContain('--surface-bg: #ffffff');
    expect(none).toContain('--surface-filter: none');
    expect(none).not.toContain('linear-gradient');

    const blur = blockOf(themesCss, "html[data-material='blur']");
    expect(blur).toContain('--surface-bg: linear-gradient(#fff2, transparent)');
    expect(blur).toContain('--surface-filter: blur(16px)');
    expect(blur).toContain('--surface-border: rgba(27, 39, 51, 0.12)');
    expect(blur).toContain('--surface-control-border: rgba(27, 39, 51, 0.14)');
    expect(blur).toContain('--surface-control-bg: rgba(255, 255, 255, 0.56)');
    expect(blur).toContain('--surface-shadow: none');
    expect(blur).toContain('--surface-card-shadow: none');

    const glass = blockOf(themesCss, "html[data-material='glass']");
    expect(glass).toContain('--surface-bg: rgba(255, 255, 255, 0.25)');
    expect(glass).toContain('--surface-filter: none');
    expect(glass).toContain('--surface-refract: blur(3px)');

    expect(blockOf(themesCss, "html[data-material='acrylic']")).toBe('');
    expect(blockOf(themesCss, "html[data-material='matte']")).toBe('');
    const filters = [none, blur, glass].map((b) => /--surface-filter:\s*([^;]+);/.exec(b)?.[1] ?? '');
    expect(filters).toEqual(['none', 'blur(16px)', 'none']);
  });

  test('深色主题 editorial / doorline 对三档都有深色 token（含默认玻璃）', () => {
    for (const material of ['none', 'blur', 'glass']) {
      for (const theme of ['editorial', 'doorline']) {
        expect(themesCss).toContain(`html[data-theme='${theme}'][data-material='${material}']`);
      }
    }
    expect(themesCss).toMatch(
      /html\[data-theme='editorial'\]\[data-material='glass'\],\s*html\[data-theme='doorline'\]\[data-material='glass'\]\s*\{[^}]*--surface-bg: linear-gradient\(180deg, rgba\(255, 255, 255, 0\.16\), rgba\(255, 255, 255, 0\.06\)\)/,
    );
    expect(themesCss).toMatch(/html\[data-theme='editorial'\]\[data-material='none'\][^{]*\{[^}]*--surface-bg: #1c232b/);
    expect(themesCss).toMatch(/html\[data-theme='doorline'\]\[data-material='blur'\][^{]*\{[^}]*--surface-filter: blur\(16px\)/);
  });

  test('不支持 backdrop-filter 时有高不透明回退：blur / glass 退回实底、滤镜 none，无旧 acrylic 规则', () => {
    expect(themesCss).toContain('@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))');
    const fallback = themesCss.slice(themesCss.indexOf('@supports not ((backdrop-filter'));
    expect(fallback).toMatch(/html\[data-material='blur'\]\s*\{[^}]*--surface-bg: rgba\(255, 255, 255, 0\.92\);\s*--surface-filter: none;/);
    expect(fallback).toMatch(/html\[data-material='glass'\]\s*\{[^}]*--surface-bg: linear-gradient\(135deg, #ffffff, #eef7f4\);\s*--surface-filter: none;/);
    expect(fallback).not.toContain("data-material='acrylic'");
    expect(fallback).not.toContain('--surface-noise');
    expect(fallback).toMatch(/html\[data-theme='editorial'\]\[data-material='glass'\],\s*html\[data-theme='doorline'\]\[data-material='glass'\]\s*\{[^}]*--surface-bg: linear-gradient\(135deg, #232d36, #1a2329\)/);
  });

  test('主题切换过渡只动颜色类属性，不含 backdrop-filter（换材质 / 换肤都不模糊渐变动画）', () => {
    const themeMotion = blockOf(themesCss, ':root[data-theme-motion]');
    expect(themeMotion).toContain('transition-property: background-color, color, border-color, box-shadow, border-radius, fill,');
    expect(themeMotion).not.toContain('backdrop-filter');
    expect(themeMotion).not.toContain('background-image');
    expect(themeMotion).not.toContain('transform');
  });
});

describe('index.css 材质 / 动效 / 按压 / 骨架 / 转场静态契约', () => {
  test('动效档 token 三档：完整 / 轻柔(约 0.8 倍、错峰 0) / 关闭(全 1ms)', () => {
    expect(indexCss).toMatch(/:root \{\s*--mo-press: 110ms;/);
    expect(indexCss).toMatch(/--mo-tab: 200ms;/);
    expect(indexCss).toMatch(/--mo-stagger-step: 24ms;/);
    const soft = blockOf(indexCss, "html[data-motion='soft']");
    expect(soft).toMatch(/--mo-press: 90ms;/);
    expect(soft).toMatch(/--mo-tab: 160ms;/);
    expect(soft).toMatch(/--mo-stagger-step: 0ms;/);
    expect(soft).toMatch(/--mo-stagger-dur: 120ms;/);
    const off = blockOf(indexCss, "html[data-motion='off']");
    expect(off).toMatch(/--mo-press: 1ms;/);
    expect(off).toMatch(/--mo-stack: 1ms;/);
    expect(off).toMatch(/--mo-stagger-step: 0ms;/);
  });

  test('旧 .sc-glass 配窝卡专属规则已清理（材质统一走 themes.css 与范围 gating）', () => {
    expect(indexCss).not.toMatch(/^\s*\.sc-glass/m);
    expect(indexCss).not.toContain('html[data-material="glass"] .sc-glass');
    expect(indexCss).not.toContain('--sc-glass-blur');
    expect(indexCss).not.toContain('--sc-pet-top');
  });

  test('按压分级：不再有统一 scale(.93)+opacity(.85)；普通 .97+::after 遮罩、文字不缩放、厚底下沉 2px', () => {
    expect(indexCss).not.toMatch(/scale:\s*\.93\b/);
    expect(indexCss).not.toMatch(/opacity:\s*\.85\b/);
    expect(indexCss).toContain('--press-veil: rgba(15, 25, 35, .055)');
    expect(indexCss).toMatch(/button:not\(:disabled\):not\(\[aria-disabled="true"\]\):active,\s*\[role="button"\]:not\(\[aria-disabled="true"\]\):active\s*\{\s*scale:\s*\.97;\s*\}/);
    expect(indexCss).toMatch(/:where\(\.roco-press, \.press, button, \[role="button"\]\)::after\s*\{[^}]*background: var\(--press-veil\);[^}]*opacity: 0;[^}]*transition: opacity var\(--mo-press\)/);
    expect(indexCss).toMatch(/button:not\(:disabled\):not\(\[aria-disabled="true"\]\):active::after,\s*\[role="button"\]:not\(\[aria-disabled="true"\]\):active::after\s*\{\s*opacity: 1;\s*\}/);
    expect(indexCss).toMatch(/:is\(button, \[role="button"\], \.roco-press, \.press\)\.press-text:active\s*\{\s*scale: 1;\s*transform: none;\s*\}/);
    expect(indexCss).toMatch(/:is\(button, \[role="button"\], \.roco-press, \.press\)\.press-thick:active\s*\{\s*scale: 1;\s*transform: translateY\(2px\);\s*\}/);
    // 玻璃表面：.98 + 高光显形
    expect(indexCss).toMatch(/html\[data-material='glass'\] :is\(button, \[role="button"\], \.roco-press, \.press\):is\(\.surface, \[data-surface\]\):active\s*\{\s*scale: \.98;/);
    expect(indexCss).not.toContain('--surface-sheen');
    // 关闭动效：按下不位移，遮罩仍在（无 scale/transform 归零以外不隐藏 ::after）
    expect(indexCss).toMatch(/html\[data-motion='off'\] :is\([^)]*\):active\s*\{\s*scale: 1 !important;\s*transform: none !important;\s*\}/);
  });

  test('骨架流光：完整档 1.4s 扫光；轻柔/关闭/系统 reduce 静止；soft/off 都显示「加载中…」', () => {
    expect(indexCss).toMatch(/@keyframes roco-skeleton-shimmer\s*\{\s*from \{ background-position: 200% 0; \}\s*to\s*\{ background-position: -200% 0; \}\s*\}/);
    expect(indexCss).toMatch(/\.roco-skeleton-bar\s*\{[^}]*background-image: linear-gradient\(100deg, transparent 20%, rgba\(255, 255, 255, \.55\) 45%, transparent 70%\);[^}]*animation: roco-skeleton-shimmer 1\.4s linear infinite;\s*\}/);
    expect(indexCss).toMatch(/html\[data-motion='soft'\] \.roco-skeleton-bar,\s*html\[data-motion='off'\] \.roco-skeleton-bar\s*\{\s*animation: none;/);
    expect(indexCss).toMatch(/\.roco-skeleton-label\s*\{\s*display: none;/);
    expect(indexCss).toMatch(/html\[data-motion='soft'\] \.roco-skeleton-label,\s*html\[data-motion='off'\] \.roco-skeleton-label\s*\{\s*display: inline;\s*\}/);
    // 骨架 reduce 块（index.css 末尾）保留，与 soft 行为一致
    const reduceMatch = /@media \(prefers-reduced-motion: reduce\) \{\r?\n  \.roco-skeleton-bar/.exec(indexCss);
    const reduceAt = reduceMatch ? reduceMatch.index : -1;
    const reduceEnd = reduceAt >= 0 ? indexCss.indexOf('\n}', reduceAt) : -1;
    const reduce = reduceAt >= 0 && reduceEnd >= 0 ? indexCss.slice(reduceAt, reduceEnd + 2) : '';
    expect(reduce).toMatch(/\.roco-skeleton-bar \{ animation: none; background-image: none; \}/);
    expect(reduce).toMatch(/\.roco-skeleton-label \{ display: inline; \}/);
  });

  test('页面方向转场：forward 从右 +12px、backward 从左 -12px；soft 仅淡入；off 无动画', () => {
    expect(indexCss).toMatch(/@keyframes roco-page-in-forward\s*\{\s*from \{ opacity: 0; transform: translateX\(12px\); \}\s*to\s*\{ opacity: 1; transform: translateX\(0\); \}\s*\}/);
    expect(indexCss).toMatch(/@keyframes roco-page-in-backward\s*\{\s*from \{ opacity: 0; transform: translateX\(-12px\); \}\s*to\s*\{ opacity: 1; transform: translateX\(0\); \}\s*\}/);
    const softKeyframes = /@keyframes roco-page-in-soft\s*\{([\s\S]*?)\}\s*\.roco-page-in \{/.exec(indexCss)?.[1] ?? '';
    expect(softKeyframes).toContain('opacity: 0');
    expect(softKeyframes).toContain('opacity: 1');
    expect(softKeyframes).not.toContain('transform');
    expect(indexCss).toContain(".roco-page-in[data-nav-dir='forward'] { animation-name: roco-page-in-forward; }");
    expect(indexCss).toContain(".roco-page-in[data-nav-dir='backward'] { animation-name: roco-page-in-backward; }");
    expect(indexCss).toContain("html[data-motion='soft'] .roco-page-in { animation-name: roco-page-in-soft; }");
    expect(indexCss).toContain("html[data-motion='off'] .roco-page-in { animation: none; }");
    expect(indexCss).toMatch(/\.roco-page-in \{ animation: roco-page-in var\(--mo-tab\) ease-out backwards; \}/);
  });

  test('关闭动效全站兜底：动画/过渡 1ms、延迟 0、循环只跑一次、滚动即时', () => {
    expect(indexCss).toMatch(
      /html\[data-motion='off'\] \*,\s*html\[data-motion='off'\] \*::before,\s*html\[data-motion='off'\] \*::after\s*\{\s*animation-duration: 1ms !important;\s*animation-delay: 0ms !important;\s*animation-iteration-count: 1 !important;\s*transition-duration: 1ms !important;\s*transition-delay: 0ms !important;\s*scroll-behavior: auto !important;\s*\}/,
    );
  });

  test('配窝卡只在堆叠模式下使用玻璃外壳，移除旧吸顶与滚动过渡', () => {
    const rules = indexCss.match(/[^{}]*\.sc-list[^{}]*\{[^{}]*\}/g)?.join('\n') ?? '';
    expect(rules).not.toMatch(/position:\s*sticky|--sc-snap-ms|data-sc-role/);
    expect(rules).toMatch(/border-radius:\s*28px/);
    expect(rules).toMatch(/backdrop-filter:/);
    expect(rules).toMatch(/box-shadow:/);
    expect(rules).toContain('editorial');
    expect(rules).toContain('doorline');
    // 共用主题 token 仍兼容原动效档。
    expect(indexCss).toMatch(/--mo-stack: 220ms;/);
    expect(blockOf(indexCss, "html[data-motion='soft']")).toMatch(/--mo-stack: 176ms;/);
    expect(blockOf(indexCss, "html[data-motion='off']")).toMatch(/--mo-stack: 1ms;/);
  });

  test('旧 reduce 媒体块不再把 soft 压成「无动画 / 无过渡」：只剩骨架块与 .sbe-bar 终态兜底，页面转场/按钮/错峰/折叠/autohide/换层/sv4 全由 data-motion 控制', () => {
    // 收集 index.css 里所有 @media … prefers-reduced-motion: reduce 块（按括号配对取整块）
    const reduceBlocks: string[] = [];
    let cursor = 0;
    for (;;) {
      const at = indexCss.indexOf('prefers-reduced-motion: reduce', cursor);
      if (at < 0) break;
      const open = indexCss.indexOf('{', at);
      let depth = 0;
      let end = -1;
      for (let i = open; i < indexCss.length; i += 1) {
        if (indexCss[i] === '{') depth += 1;
        else if (indexCss[i] === '}') {
          depth -= 1;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      reduceBlocks.push(indexCss.slice(open, end + 1));
      cursor = end + 1;
    }
    // 只剩两块：骨架块（与 soft 行为一致：静止纯色条 + 显示「加载中…」）与 .sbe-bar 终态兜底（无脚本/无 JS 时就是终态，不是时长覆盖）
    expect(reduceBlocks).toHaveLength(2);
    const reduceCss = reduceBlocks.join('\n');
    expect(reduceCss).toContain('.roco-skeleton-bar');
    expect(reduceCss).toContain('.roco-skeleton-label');
    expect(reduceCss).toContain('.sbe-bar { transform: none; opacity: 1; }');
    // 除骨架块外的 reduce 块不得出现 animation/transition 压成 none 的覆盖
    const nonSkeletonReduce = reduceBlocks.filter((b) => !b.includes('.roco-skeleton-bar')).join('\n');
    expect(nonSkeletonReduce).not.toMatch(
      /roco-page-in|roco-press|roco-stagger-enter|roco-collapse-body|\.autohide|profile-section-fade|sv4-|button|role="button"|transition:\s*none|animation:\s*none/,
    );
    // 骨架块也不得夹带页面转场 / 按压 / 按钮 / 错峰 / 折叠 / autohide / 换层淡入 / sv4
    const skeletonReduce = reduceBlocks.find((b) => b.includes('.roco-skeleton-bar')) ?? '';
    expect(skeletonReduce).not.toBe('');
    expect(skeletonReduce).not.toMatch(
      /roco-page-in|roco-press|roco-stagger-enter|roco-collapse-body|\.autohide|profile-section-fade|sv4-|sbe-bar|button|role="button"|transition:\s*none/,
    );
    // 旧覆盖的具体规则确实已删除
    expect(indexCss).not.toMatch(/\.autohide \{ transition: none; \}/);
    expect(indexCss).not.toMatch(/\.profile-section-fade \{ animation: none; \}/);
    expect(indexCss).not.toMatch(/\.sv4-sheet-mask,\s*\.sv4-detail-mask\s*\{\s*animation: none;/);
    expect(indexCss).not.toMatch(/\.sv4-check-btn \.sv4-box \{\s*transition: none;/);
    expect(indexCss).not.toMatch(/\.roco-stagger-enter,\s*\.roco-collapse-body/);
    // 改由 data-motion=soft / off 的 token 与规则控制
    expect(indexCss).toContain("html[data-motion='soft'] .roco-page-in { animation-name: roco-page-in-soft; }");
    expect(indexCss).toContain("html[data-motion='off'] .roco-page-in { animation: none; }");
    expect(blockOf(indexCss, '.roco-stagger-enter')).toMatch(/animation: roco-card-in var\(--mo-stagger-dur\)/);
    expect(blockOf(indexCss, '.roco-collapse-body')).toContain('transition: grid-template-rows var(--mo-expand) ease-in-out');
    // 原本不走 --mo-* 的动画保持原时长（只去掉了 reduce→none 的覆盖）
    expect(blockOf(indexCss, '.autohide')).toContain('--autohide-duration: 300ms;');
    expect(indexCss).toContain('animation: profile-section-fade 120ms ease-out;');
    expect(indexCss).toContain('animation: sv4fade 0.12s ease-out;');
  });
});

describe('二级卡片折叠静态契约（2026-12-22 材质与动效 AC-EXP）', () => {
  test('AC-EXP-01/04：外层 grid-template-rows 0fr→1fr + opacity + 4px 位移，不用 clip-path / max-height', () => {
    const body = blockOf(indexCss, '.roco-collapse-body');
    expect(body).toContain('display: grid');
    expect(body).toContain('grid-template-rows: 0fr');
    expect(body).toContain('opacity: 0');
    expect(body).toContain('transform: translateY(-4px)');
    expect(body).toContain('visibility: hidden');
    expect(body).toContain('pointer-events: none');
    expect(body).toContain('grid-template-rows var(--mo-expand) ease-in-out');
    expect(body).toContain('opacity var(--mo-expand) ease-in-out');
    expect(body).toContain('transform var(--mo-expand) ease-in-out');
    expect(body).toContain('visibility var(--mo-expand) ease-in-out');
    expect(body).not.toContain('clip-path');
    expect(body).not.toContain('max-height');
    // 收起态的 overflow:hidden 由内层负责，外层不裁切
    expect(body).not.toContain('overflow');

    const open = blockOf(indexCss, '.roco-collapse-body[data-open="true"]');
    expect(open).toContain('grid-template-rows: 1fr');
    expect(open).toContain('opacity: 1');
    expect(open).toContain('transform: translateY(0)');
    expect(open).toContain('visibility: visible');
    expect(open).toContain('pointer-events: auto');
    expect(open).not.toContain('clip-path');
    expect(open).not.toContain('max-height');

    const inner = blockOf(indexCss, '.roco-collapse-inner');
    expect(inner).toContain('min-height: 0');
    expect(inner).toContain('min-width: 0');
    expect(inner).toContain('overflow: hidden');
  });

  test('AC-EXP-03：轻柔档去位移只留高度 + 淡入；关闭档瞬时完成', () => {
    const soft = blockOf(indexCss, "html[data-motion='soft'] .roco-collapse-body");
    expect(soft).toContain('transform: none');
    expect(soft).toContain('transition-duration: var(--mo-expand)');
    const off = blockOf(indexCss, "html[data-motion='off'] .roco-collapse-body");
    expect(off).toContain('transition: none');
    expect(off).toContain('transform: none');
  });

  test('文字扫光 .roco-text-shimmer：双层背景 + no-repeat，高光带在文字外停顿不卡在字面上', () => {
    const shimmer = blockOf(indexCss, '.roco-text-shimmer');
    expect(shimmer).toContain('linear-gradient(currentColor, currentColor)');
    expect(shimmer).toContain('background-repeat: no-repeat, no-repeat;');
    expect(shimmer).toContain('background-size: 200% 100%, 100% 100%;');
    expect(shimmer).toContain('animation: roco-text-shimmer 3.2s linear infinite;');

    const keyframesMatch = /@keyframes roco-text-shimmer\s*\{[\s\S]*?\n\}/.exec(indexCss)?.[0] ?? '';
    expect(keyframesMatch).toContain('0% { background-position: 140% 0, 0 0; }');
    expect(keyframesMatch).toContain('65%, 100% { background-position: -40% 0, 0 0; }');
  });
});
