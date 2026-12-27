import { track } from '../../api/analytics';

/**
 * 全站画风 store（2026-12-02）。
 *
 * 只做一件事：把选中的档位写到 <html data-theme>，并记住选择。
 * 默认档 = native（用户 2026-12-02 拍板），未选过时回到原生观感。
 */
export type ThemeId =
  | 'native'
  | 'calm'
  | 'waylight'
  | 'hera'
  | 'studio'
  | 'pureai'
  | 'paper'
  | 'editorial'
  | 'gamify'
  | 'limeclub'
  | 'zhuaban'
  | 'doorline'
  | 'sugarnotes'
  | 'stillwave'
  | 'sproutswap';

export interface ThemeOption {
  id: ThemeId;
  name: string;
  desc: string;
  /** 设置卡上的三色预览：页底 / 卡面 / 强调 */
  swatch: [string, string, string];
}

export const THEMES: ThemeOption[] = [
  { id: 'native', name: '原生', desc: '白卡 + 翠绿，App 默认', swatch: ['#f8fafc', '#ffffff', '#059669'] },
  { id: 'calm', name: '柔光治愈', desc: '薄荷光晕 · 浮空大圆角', swatch: ['#eef7f7', '#ffffff', '#189e72'] },
  { id: 'waylight', name: '雾蓝寻光', desc: '雾蓝画布 · 磨砂石板', swatch: ['#aebbc9', '#d7e1f4', '#536ca3'] },
  { id: 'hera', name: '纯净画廊', desc: '大留白 · 纯黑胶囊', swatch: ['#f2f2f2', '#ffffff', '#111111'] },
  { id: 'studio', name: '极简工作室', desc: '冷浅灰 · 黑承托卡', swatch: ['#f5f5f7', '#ffffff', '#111113'] },
  { id: 'pureai', name: '纯净轻灰', desc: '发丝描边 · 无阴影', swatch: ['#f5f5f4', '#ffffff', '#141414'] },
  { id: 'paper', name: '磨砂收纳', desc: '纸袋磨砂 · 内高光', swatch: ['#eef1f7', '#eef0f5', '#111318'] },
  { id: 'editorial', name: '暗黑刊物', desc: '暖黑纸面 · 衬线金字', swatch: ['#14120f', '#efe8dc', '#d9b98c'] },
  { id: 'gamify', name: '多巴胺闯关', desc: '厚底 3D 卡 · 高饱和撞色', swatch: ['#ff6b2c', '#ffb800', '#18b87e'] },
  { id: 'limeclub', name: '酸柠露营社', desc: '酸柠雾面 · 黑 GO 胶囊', swatch: ['#c8f36b', '#181a16', '#ff6b2c'] },
  { id: 'zhuaban', name: '爪伴宠护', desc: '奶粉渐变 · 软萌大圆角', swatch: ['#fdf8f9', '#ffffff', '#f27fa9'] },
  { id: 'doorline', name: '光门夜演', desc: '深蓝夜场 · 门缝青光', swatch: ['#060a18', '#0d1730', '#7fe3f6'] },
  { id: 'sugarnotes', name: '糖记墨绘', desc: '奶粉底 · 墨线手账', swatch: ['#f9c9ce', '#fdf4e7', '#171310'] },
  { id: 'stillwave', name: '静波声记', desc: '暖灰拟物 · 浮雕卡面', swatch: ['#d7d6d5', '#ebeae8', '#171717'] },
  { id: 'sproutswap', name: '绿芽交换', desc: '奶油纸底 · 柠檬绿块', swatch: ['#f7f3ea', '#fffdf8', '#d9f05c'] },
];

const KEY = 'roco.theme';
const DEFAULT: ThemeId = 'native';

/** 切档过渡时长（ms），与 themes.css 里的 360ms 保持一致。 */
export const THEME_MOTION_MS = 360;
const MOTION_ATTR = 'data-theme-motion';
let motionTimer: ReturnType<typeof setTimeout> | null = null;

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** 只在真正换档时开过渡，首屏 applyTheme 不经过这里。 */
function beginThemeMotion(): void {
  if (typeof document === 'undefined' || prefersReducedMotion()) return;
  const root = document.documentElement;
  if (motionTimer !== null) clearTimeout(motionTimer);
  root.setAttribute(MOTION_ATTR, '');
  // 先让旧档位样式落定，切变量时浏览器才会算出「变了」而触发过渡
  void root.offsetWidth;
  motionTimer = setTimeout(() => {
    motionTimer = null;
    root.removeAttribute(MOTION_ATTR);
  }, THEME_MOTION_MS + 60);
}
const VALID = new Set<string>(THEMES.map((t) => t.id));

function isThemeId(v: string | null): v is ThemeId {
  return v !== null && VALID.has(v);
}

let current: ThemeId = DEFAULT;
const listeners = new Set<() => void>();

/** 读存储；隐私模式 / 配额异常时回默认档。 */
export function readTheme(): ThemeId {
  if (typeof window === 'undefined') return DEFAULT;
  try {
    const raw = window.localStorage.getItem(KEY);
    return isThemeId(raw) ? raw : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

/** 写 <html data-theme>。首屏前调一次，避免闪白 / 闪错色。 */
export function applyTheme(id: ThemeId): void {
  current = id;
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', id);
  }
  for (const fn of listeners) fn();
}

/** 设置并记住。切到不同档位时带一次过渡。 */
export function setTheme(id: ThemeId): void {
  const changed = id !== current;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(KEY, id);
    } catch {
      // 存不下只影响下次打开，本次照样生效
    }
  }
  if (changed) beginThemeMotion();
  applyTheme(id);
  if (changed) {
    track('theme_change', { theme: current, material: currentMaterial, motion: currentMotion });
  }
}

export function getTheme(): ThemeId {
  return current;
}

export function subscribeTheme(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function themeName(id: ThemeId): string {
  return THEMES.find((t) => t.id === id)?.name ?? id;
}

/** 选档卡片的取色：卡底用该档页底色，文字与描边按底色亮度自动取深 / 浅。 */
export interface ThemeSurface {
  dark: boolean;
  fg: string;
  fgMuted: string;
  edge: string;
}

/** WCAG 相对亮度：只用来决定卡面文字是黑还是白。 */
function relativeLuminance(hex: string): number {
  const h = hex.replace('#', '');
  const channel = (index: number) => {
    const v = parseInt(h.slice(index, index + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

/** 2026-12-02 用户口径「每个卡片按自己的画风显示」：底色亮度 < 0.4 视为深色档。 */
export function themeSurface(pageColor: string): ThemeSurface {
  const dark = relativeLuminance(pageColor) < 0.4;
  return dark
    ? { dark, fg: '#f8fafc', fgMuted: 'rgba(248,250,252,0.68)', edge: 'rgba(255,255,255,0.18)' }
    : { dark, fg: '#0f172a', fgMuted: 'rgba(15,23,42,0.56)', edge: 'rgba(0,0,0,0.09)' };
}

/* ============================================================================
 * 材质与动效（2026-12-22 材质与动效方案）
 * ----------------------------------------------------------------------------
 * 材质：无 / 毛玻璃 / 液态玻璃，默认液态玻璃；旧存储 acrylic / matte 回退液态玻璃；
 * 应用范围：外壳与控件逐类可选（弹窗自带背景虚化，不参与范围），默认仅「精灵卡片」不应用，写 <html data-mat-off>；
 * 动效：完整 / 轻柔 / 关闭，默认完整；系统 prefers-reduced-motion: reduce 时
 * 「完整」自动按「轻柔」生效（写进 <html data-motion> 的是有效档，组件无需
 * 自己再判断系统偏好），用户选「关闭」则保持关闭。
 * 两者各自持久化、各自订阅，不触发主题切换过渡（data-theme-motion）。
 * ========================================================================== */

export type MaterialId = 'none' | 'blur' | 'glass';

export interface MaterialOption {
  id: MaterialId;
  name: string;
  desc: string;
}

export const MATERIALS: MaterialOption[] = [
  { id: 'none', name: '无', desc: '纯色实底，无模糊无渐变' },
  { id: 'blur', name: '毛玻璃', desc: '白透渐变 + 16px 背景模糊；弹窗只虚化窗外' },
  { id: 'glass', name: '液态玻璃', desc: '25% 白 tint + 折射 + 内外高光；弹窗自带背景虚化' },
];

const MATERIAL_KEY = 'roco.material';
const MATERIAL_ATTR = 'data-material';
const DEFAULT_MATERIAL: MaterialId = 'glass';
const VALID_MATERIAL = new Set<string>(MATERIALS.map((m) => m.id));
let currentMaterial: MaterialId = DEFAULT_MATERIAL;
const materialListeners = new Set<() => void>();

function isMaterialId(v: string | null): v is MaterialId {
  return v !== null && VALID_MATERIAL.has(v);
}

/** 读已存的材质；没有或读不到时回默认「液态玻璃」。 */
export function readMaterial(): MaterialId {
  try {
    if (typeof window !== 'undefined') {
      const stored = window.localStorage.getItem(MATERIAL_KEY);
      if (isMaterialId(stored)) return stored;
    }
  } catch {
    // 隐私模式 / 禁用存储：回默认
  }
  return DEFAULT_MATERIAL;
}

/** 写 <html data-material>。首屏前调一次，避免闪错材质。 */
export function applyMaterial(id: MaterialId): void {
  currentMaterial = id;
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute(MATERIAL_ATTR, id);
    syncMaterialScopeAttr();
  }
  for (const fn of materialListeners) fn();
}

/** 设置并记住材质。材质切换不带主题过渡标记。 */
export function setMaterial(id: MaterialId): void {
  const changed = id !== currentMaterial;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(MATERIAL_KEY, id);
    } catch {
      // 存不下只影响下次打开，本次照样生效
    }
  }
  applyMaterial(id);
  if (changed) {
    track('theme_change', { theme: current, material: currentMaterial, motion: currentMotion });
  }
}

export function getMaterial(): MaterialId {
  return currentMaterial;
}

export function subscribeMaterial(fn: () => void): () => void {
  materialListeners.add(fn);
  return () => materialListeners.delete(fn);
}

export function materialName(id: MaterialId): string {
  return MATERIALS.find((m) => m.id === id)?.name ?? id;
}

/* ------------------------- 材质应用范围（18 类；弹窗自带背景虚化，不在范围清单） ------------------------- */

export type MaterialScopeId =
  | 'pet' | 'egg' | 'hero' | 'nest' | 'row' | 'profile' | 'settings' | 'about' | 'appbar' | 'tabbar'
  | 'seg' | 'search' | 'select' | 'input' | 'btn' | 'fab' | 'float' | 'tag';

export interface MaterialScopeOption {
  id: MaterialScopeId;
  name: string;
}

/** 范围清单：弹窗自带背景虚化，不再作为可切换类别；默认只有精灵卡片不应用材质。 */
export const MATERIAL_SCOPE: MaterialScopeOption[] = [
  { id: 'pet', name: '精灵卡片' },
  { id: 'egg', name: '蛋卡片' },
  { id: 'hero', name: '配窝主卡' },
  { id: 'nest', name: '配窝卡' },
  { id: 'row', name: '列表行' },
  { id: 'profile', name: '资料卡' },
  { id: 'settings', name: '设置列表' },
  { id: 'about', name: '说明卡' },
  { id: 'appbar', name: '顶部栏' },
  { id: 'tabbar', name: '底部导航' },
  { id: 'seg', name: '分段控件' },
  { id: 'search', name: '搜索框' },
  { id: 'select', name: '下拉框' },
  { id: 'input', name: '输入框' },
  { id: 'btn', name: '按钮' },
  { id: 'fab', name: '悬浮按钮' },
  { id: 'float', name: '浮窗' },
  { id: 'tag', name: '标签徽章' },
];

/** 内容层：卡片、列表与说明类表面；毛玻璃 / 液态玻璃只作用于外壳与控件，不作用于内容层。 */
export const MATERIAL_CONTENT_SCOPE_IDS = [
  'pet',
  'egg',
  'hero',
  'nest',
  'row',
  'profile',
  'settings',
  'about',
] as const;
const MATERIAL_CONTENT_SCOPE = new Set<string>(MATERIAL_CONTENT_SCOPE_IDS);

export type MaterialScope = Record<MaterialScopeId, boolean>;

export const MATERIAL_SCOPE_KEY = 'roco.material.scope';
const MATERIAL_SCOPE_ATTR = 'data-mat-off';
const DEFAULT_MATERIAL_SCOPE: MaterialScope = {
  pet: false,
  egg: true,
  hero: true,
  nest: true,
  row: true,
  profile: true,
  settings: true,
  about: true,
  appbar: true,
  tabbar: true,
  seg: true,
  search: true,
  select: true,
  input: true,
  btn: true,
  fab: true,
  float: true,
  tag: true,
};
let currentMaterialScope: MaterialScope = { ...DEFAULT_MATERIAL_SCOPE };

function defaultMaterialScope(): MaterialScope {
  return { ...DEFAULT_MATERIAL_SCOPE };
}

/** 只接受 18 个已知 id 的布尔值；未知字段（含旧版弹窗）忽略，缺失/类型不对的字段回默认。 */
function normalizeMaterialScope(input: unknown): MaterialScope {
  const result = defaultMaterialScope();
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const record = input as Record<string, unknown>;
    for (const item of MATERIAL_SCOPE) {
      const value = record[item.id];
      if (typeof value === 'boolean') result[item.id] = value;
    }
  }
  return result;
}

/**
 * 当前材质下可应用的表面类别（2026-12-22 修订）：
 * - 弹窗自带背景虚化，仅材质「无」关闭，因此不进入范围清单；
 * - 无：没有材质效果，保留完整范围清单；
 * - 毛玻璃 / 液态玻璃：内容层（卡片、列表、说明类）一律不应用、不展示；
 */
export function materialScopeOptions(material: MaterialId = currentMaterial): MaterialScopeOption[] {
  if (material === 'none') return MATERIAL_SCOPE;
  return MATERIAL_SCOPE.filter((item) => !MATERIAL_CONTENT_SCOPE.has(item.id));
}

/** 读已存的应用范围；无记录 / JSON 损坏 / 存储不可读时回默认（仅 pet 不应用）。 */
export function readMaterialScope(): MaterialScope {
  try {
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem(MATERIAL_SCOPE_KEY);
      if (raw) return normalizeMaterialScope(JSON.parse(raw));
    }
  } catch {
    // 损坏 JSON / 隐私模式：回默认
  }
  return defaultMaterialScope();
}

/** 当前内存中的应用范围快照（防止调用方直接改内部对象）。 */
export function getMaterialScope(): MaterialScope {
  return { ...currentMaterialScope };
}

/** 写 data-mat-off：用户关掉的类别 + 当前材质不适用的类别（内容层）。 */
function syncMaterialScopeAttr(): void {
  if (typeof document === 'undefined') return;
  const applicable = new Set(materialScopeOptions(currentMaterial).map((item) => item.id));
  const off = MATERIAL_SCOPE.filter(
    (item) => !applicable.has(item.id) || !currentMaterialScope[item.id],
  ).map((item) => item.id);
  if (off.length > 0) document.documentElement.setAttribute(MATERIAL_SCOPE_ATTR, off.join(' '));
  else document.documentElement.removeAttribute(MATERIAL_SCOPE_ATTR);
}

/** 写 <html data-mat-off="pet egg ...">（空格分隔；全部应用时移除属性）并通知材质订阅者。 */
export function applyMaterialScope(scope: Partial<MaterialScope>): MaterialScope {
  currentMaterialScope = normalizeMaterialScope({ ...currentMaterialScope, ...scope });
  syncMaterialScopeAttr();
  for (const fn of materialListeners) fn();
  return { ...currentMaterialScope };
}

/** 合并设置若干类并持久化，立即生效。 */
export function setMaterialScope(scope: Partial<MaterialScope>): MaterialScope {
  const next = normalizeMaterialScope({ ...currentMaterialScope, ...scope });
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(MATERIAL_SCOPE_KEY, JSON.stringify(next));
  } catch {
    // 存不下只影响下次打开，本次照样生效
  }
  return applyMaterialScope(next);
}

/** 切换单类应用状态并持久化，返回新范围。 */
export function toggleMaterialScope(id: MaterialScopeId): MaterialScope {
  return setMaterialScope({ [id]: !currentMaterialScope[id] });
}

/** 材质/范围任一变化都会通知；返回取消订阅函数。 */
export function subscribeMaterialScope(fn: () => void): () => void {
  materialListeners.add(fn);
  return () => materialListeners.delete(fn);
}

/** 「10 / 10 类已应用」计数文案；只统计当前材质实际可应用的类别。 */
export function materialScopeLabel(
  scope: MaterialScope = getMaterialScope(),
  material: MaterialId = currentMaterial,
): string {
  const options = materialScopeOptions(material);
  const applied = options.reduce((count, item) => count + (scope[item.id] ? 1 : 0), 0);
  return `${applied} / ${options.length} 类已应用`;
}

/* ------------------------------ 动效 ------------------------------ */

/**
 * 2026-12-22 用户口径：「完整，关闭中间加一个自定义」。
 * 用户可选三档：full（完整）/ custom（自定义，下方逐项开关）/ off（关闭）。
 * `soft`（轻柔）保留为内部有效档：系统「减少动态效果」时自动降级用，不再作为可选档位展示。
 */
export type MotionId = 'full' | 'custom' | 'soft' | 'off';
/** 写到 <html data-motion> 的有效档（CSS 消费）：完整 / 轻柔 / 关闭。 */
export type EffectiveMotion = 'full' | 'soft' | 'off';

export interface MotionOption {
  id: MotionId;
  name: string;
  desc: string;
}

export const MOTIONS: MotionOption[] = [
  { id: 'full', name: '完整', desc: '全部动效开启，保留错峰' },
  { id: 'custom', name: '自定义', desc: '下方逐项开关，关掉哪项就停哪项' },
  { id: 'off', name: '关闭', desc: '全部 ≤ 1ms，无动画无过渡' },
];

const MOTION_KEY = 'roco.motion';
const MOTION_PREF_ATTR = 'data-motion';
const DEFAULT_MOTION: MotionId = 'full';
const VALID_MOTION = new Set<string>(MOTIONS.map((m) => m.id));
let currentMotion: MotionId = DEFAULT_MOTION;
const motionListeners = new Set<() => void>();
let reduceQuery: MediaQueryList | null = null;
let reduceBound = false;

function isMotionId(v: string | null): v is MotionId {
  return v !== null && VALID_MOTION.has(v);
}

/** 读已存的动效档（用户选择，不是有效档）；没有或读不到时回默认「完整」。 */
export function readMotion(): MotionId {
  try {
    if (typeof window !== 'undefined') {
      const stored = window.localStorage.getItem(MOTION_KEY);
      // 旧版「轻柔」档已并入「自定义」（组件开关默认全开），存量用户平滑迁移。
      if (stored === 'soft') return 'custom';
      if (isMotionId(stored)) return stored;
    }
  } catch {
    // 隐私模式 / 禁用存储：回默认
  }
  return DEFAULT_MOTION;
}

/** 当前档在系统「减少动态效果」下的有效档：off 保持 off；其余降为 soft。 */
export function effectiveMotion(motion: MotionId = currentMotion): EffectiveMotion {
  if (motion === 'off') return 'off';
  if (prefersReducedMotion()) return 'soft';
  if (motion === 'soft') return 'soft';
  return 'full';
}

/** 写 <html data-motion>（写的是有效档）。系统偏好变化时自动重写。 */
export function applyMotion(id: MotionId): void {
  currentMotion = id;
  const effective = effectiveMotion(id);
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute(MOTION_PREF_ATTR, effective);
  }
  bindReduceListener();
  for (const fn of motionListeners) fn();
}

/** 系统「减少动态效果」开关变化时重写 data-motion 并通知订阅者，让页面立即降级 / 恢复。 */
function bindReduceListener(): void {
  if (reduceBound || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
  try {
    reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (typeof reduceQuery.addEventListener === 'function') {
      reduceQuery.addEventListener('change', () => {
        // 等价于「写有效档属性 + 遍历 motionListeners」：applyMotion 内再次调 bindReduceListener 时
        // reduceBound 已为 true，不会重复挂监听。用户偏好 currentMotion 不变（full 仍记 full，off 保持 off）。
        applyMotion(currentMotion);
      });
      reduceBound = true;
    }
  } catch {
    // 环境不支持 matchMedia 事件：保持首屏读到的值
  }
}

/** 设置并记住动效档。 */
export function setMotion(id: MotionId): void {
  const changed = id !== currentMotion;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(MOTION_KEY, id);
    } catch {
      // 存不下只影响下次打开，本次照样生效
    }
  }
  applyMotion(id);
  if (changed) {
    track('theme_change', { theme: current, material: currentMaterial, motion: currentMotion });
  }
}

export function getMotion(): MotionId {
  return currentMotion;
}

/**
 * 选择档位（动效弹窗三档按钮走这里）：
 * - 完整：组件开关全部重置为开并持久化，再切到 full；
 * - 自定义：保留当前组件开关（默认全开）；
 * - 关闭：只切档，保留组件开关，切回自定义时按原选择恢复。
 */
export function setMotionPreset(id: MotionId): void {
  if (id === 'full') {
    const all = allComponentsOn();
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(MOTION_COMPONENTS_KEY, JSON.stringify(all));
      }
    } catch {
      // 存不下只影响下次打开，本次照样生效
    }
    applyMotionComponents(all);
  }
  setMotion(id);
}

export function subscribeMotion(fn: () => void): () => void {
  motionListeners.add(fn);
  return () => motionListeners.delete(fn);
}

export function motionName(id: MotionId): string {
  return MOTIONS.find((m) => m.id === id)?.name ?? (id === 'soft' ? '轻柔' : id);
}

export type MotionKind = 'press' | 'regular' | 'expand' | 'tab' | 'segment' | 'stack' | 'staggerStep' | 'staggerDur';

export interface MotionScale {
  press: number;
  regular: number;
  expand: number;
  tab: number;
  segment: number;
  stack: number;
  staggerStep: number;
  staggerDur: number;
}

/** 三档有效时长（ms），与 index.css 的 --mo-* 变量表一致。 */
export const MOTION_MS: Record<EffectiveMotion, MotionScale> = {
  full: { press: 110, regular: 200, expand: 230, tab: 200, segment: 180, stack: 220, staggerStep: 24, staggerDur: 180 },
  soft: { press: 90, regular: 160, expand: 184, tab: 160, segment: 144, stack: 176, staggerStep: 0, staggerDur: 120 },
  off: { press: 1, regular: 1, expand: 1, tab: 1, segment: 1, stack: 1, staggerStep: 0, staggerDur: 1 },
};

/** 当前有效档下某一类动效的毫秒数（off 全 1ms，含系统 reduce 降档）。 */
export function motionMs(kind: MotionKind, motion: MotionId = currentMotion): number {
  return MOTION_MS[effectiveMotion(motion)][kind];
}

/* ---------------------- 组件级动效开关（可选可关） ---------------------- */
/**
 * 2026-12-22 用户口径：「动效里面加上按钮，弹窗，搜索框，导航栏，滑块，页面tab，下拉框。动效弹窗做成
 * 响应式布局。可选可关」。
 *
 * 七个组件各自一个开关，默认全开；关掉某一个只停这一类动效，其余照常。
 * - 持久化：localStorage `roco.motion.components`（JSON：{ id: boolean }，缺省 = 开）
 * - 样式消费：<html data-motion-off="button modal …">（空格分隔的已关闭 id），CSS 用
 *   `html[data-motion-off~='button']` 命中；全部开启时不写该属性
 * - 脚本消费：isMotionComponentOn(id) / componentMotionMs(id, kind)；总档「关闭」时一律视为关
 * - 切换时复用 motionListeners 通知，已订阅的滑块 / 搜索框等立即更新
 */
export type MotionComponentId =
  | 'button'
  | 'modal'
  | 'search'
  | 'navbar'
  | 'slider'
  | 'pageTab'
  | 'dropdown'
  | 'stagger'
  | 'collapse'
  | 'stack'
  | 'skeleton'
  | 'pageTurn'
  | 'flip'
  | 'ripple'
  | 'shake'
  | 'hoverLift'
  | 'underline'
  | 'textShimmer'
  | 'hideHeader'
  | 'progressSmooth'
  | 'blurIn';

/**
 * 动效分类（2026-12-22 用户口径：「根据分类来加」）。
 * 分类名与顺序对齐动廊（donglang.linter.top）的效果库分类：入场与退场 / 加载与状态 /
 * 悬停与指针 / 文字 / 滚动 / 点击与反馈 / 背景与装饰 / 页面与布局。
 */
export type MotionCategoryId =
  | 'entrance'
  | 'loading'
  | 'pointer'
  | 'text'
  | 'scroll'
  | 'feedback'
  | 'decor'
  | 'layout';

export interface MotionCategory {
  id: MotionCategoryId;
  name: string;
  desc: string;
}

export const MOTION_CATEGORIES: readonly MotionCategory[] = [
  { id: 'entrance', name: '入场与退场', desc: '弹层、卡片与切页出现' },
  { id: 'loading', name: '加载与状态', desc: '等待与进度' },
  { id: 'pointer', name: '悬停与指针', desc: '鼠标停在卡片、链接上' },
  { id: 'text', name: '文字', desc: '标题上的光效' },
  { id: 'scroll', name: '滚动', desc: '页面滚动时的变化' },
  { id: 'feedback', name: '点击与反馈', desc: '按下、切换与提示' },
  { id: 'decor', name: '背景与装饰', desc: '页面背景氛围' },
  { id: 'layout', name: '页面与布局', desc: '导航、折叠与重排' },
];

export interface MotionComponentOption {
  id: MotionComponentId;
  name: string;
  desc: string;
  category: MotionCategoryId;
}

export const MOTION_COMPONENTS: readonly MotionComponentOption[] = [
  // 入场与退场
  { id: 'modal', name: '弹窗', desc: '遮罩淡入与面板入场、退场', category: 'entrance' },
  { id: 'dropdown', name: '下拉框', desc: '选项面板展开时的淡入上浮', category: 'entrance' },
  // 2026-12-22 参考动廊（donglang.linter.top）新增：错峰淡入上移 / 平滑折叠展开 / 卡片滚动堆叠 / 扫光骨架屏 / 整页翻页 / 滑动重排。
  { id: 'stagger', name: '卡片错峰', desc: '首屏与新卡片依次淡入上浮', category: 'entrance' },
  { id: 'blurIn', name: '模糊到清晰', desc: '切换页面时内容从模糊慢慢变清楚', category: 'entrance' },
  // 加载与状态
  { id: 'skeleton', name: '加载流光', desc: '加载占位条上的扫光', category: 'loading' },
  { id: 'progressSmooth', name: '平滑进度条', desc: '进度条跟着数值平滑往前走', category: 'loading' },
  // 悬停与指针
  { id: 'hoverLift', name: '悬停上浮', desc: '鼠标停在卡片上时轻轻上浮、阴影加深', category: 'pointer' },
  { id: 'underline', name: '下划线展开', desc: '鼠标停在链接、页签上时下划线从左画出', category: 'pointer' },
  // 文字
  { id: 'textShimmer', name: '文字扫光', desc: '标题上有一道高光扫过', category: 'text' },
  // 滚动
  { id: 'stack', name: '滚动堆叠', desc: '看板堆叠卡片随滚动缩放、吸附', category: 'scroll' },
  { id: 'hideHeader', name: '下滑隐藏顶栏', desc: '往下滑顶栏收起，往上滑拉回', category: 'scroll' },
  // 点击与反馈
  { id: 'button', name: '按钮', desc: '按下时的缩放、下沉与遮罩反馈', category: 'feedback' },
  { id: 'search', name: '搜索框', desc: '聚焦时展开为整行搜索条', category: 'feedback' },
  { id: 'slider', name: '滑块', desc: '分段控件选中块的滑动', category: 'feedback' },
  { id: 'pageTab', name: '页面页签', desc: '页签切换时的滑块滑动', category: 'feedback' },
  { id: 'ripple', name: '点击涟漪', desc: '按下按钮时从触点扩散一圈水波', category: 'feedback' },
  { id: 'shake', name: '抖动提示', desc: '出现错误提示时左右抖几下', category: 'feedback' },
  // 页面与布局
  { id: 'navbar', name: '导航栏', desc: '切换页面时的方向转场', category: 'layout' },
  { id: 'collapse', name: '展开收起', desc: '二级卡片展开、收起时的高度与淡入过渡', category: 'layout' },
  { id: 'pageTurn', name: '翻页', desc: '仿真背包整页翻页的滑动与百叶切换', category: 'layout' },
  { id: 'flip', name: '平滑重排', desc: '筛选、排序后卡片滑动到新位置', category: 'layout' },
];

const MOTION_COMPONENTS_KEY = 'roco.motion.components';
const MOTION_OFF_ATTR = 'data-motion-off';
const MOTION_COMPONENT_IDS = MOTION_COMPONENTS.map((c) => c.id);

function allComponentsOn(): Record<MotionComponentId, boolean> {
  const all = {} as Record<MotionComponentId, boolean>;
  for (const c of MOTION_COMPONENTS) all[c.id] = true;
  return all;
}

let currentComponents: Record<MotionComponentId, boolean> = allComponentsOn();

/** 读已存的组件开关；缺字段 / 脏数据一律按「开」。 */
export function readMotionComponents(): Record<MotionComponentId, boolean> {
  const result = allComponentsOn();
  try {
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem(MOTION_COMPONENTS_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          for (const id of MOTION_COMPONENT_IDS) {
            const value = (parsed as Record<string, unknown>)[id];
            if (typeof value === 'boolean') result[id] = value;
          }
        }
      }
    }
  } catch {
    // 隐私模式 / 坏 JSON：回默认全开
  }
  return result;
}

/** 写 <html data-motion-off>（空格分隔的已关闭 id）并通知订阅者。 */
export function applyMotionComponents(map: Record<MotionComponentId, boolean>): void {
  const next = allComponentsOn();
  for (const id of MOTION_COMPONENT_IDS) next[id] = map[id] !== false;
  currentComponents = next;
  if (typeof document !== 'undefined') {
    const off = MOTION_COMPONENT_IDS.filter((id) => !next[id]);
    if (off.length > 0) document.documentElement.setAttribute(MOTION_OFF_ATTR, off.join(' '));
    else document.documentElement.removeAttribute(MOTION_OFF_ATTR);
  }
  for (const fn of motionListeners) fn();
}

/** 开 / 关单个组件的动效并记住。 */
export function setMotionComponent(id: MotionComponentId, enabled: boolean): void {
  const next = { ...currentComponents, [id]: enabled };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(MOTION_COMPONENTS_KEY, JSON.stringify(next));
    } catch {
      // 存不下只影响下次打开，本次照样生效
    }
  }
  applyMotionComponents(next);
}

/** 当前组件开关快照（拷贝，外部改不动内部状态）。 */
export function getMotionComponents(): Record<MotionComponentId, boolean> {
  return { ...currentComponents };
}

/** 该组件动效此刻是否生效：总档「关闭」一律 false；总档「完整」一律 true；「自定义」看组件开关。 */
export function isMotionComponentOn(id: MotionComponentId, motion: MotionId = currentMotion): boolean {
  if (effectiveMotion(motion) === 'off') return false;
  if (motion === 'full') return true;
  return currentComponents[id] !== false;
}

/** 组件级动效时长：总档关闭或该组件已关 → 1ms（错峰步长 0），否则走有效档时长。 */
export function componentMotionMs(id: MotionComponentId, kind: MotionKind, motion: MotionId = currentMotion): number {
  const off = !isMotionComponentOn(id, motion);
  if (!off) return motionMs(kind, motion);
  return kind === 'staggerStep' ? 0 : 1;
}
