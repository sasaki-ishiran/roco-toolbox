import type { SeasonEncounter } from '../collector/captureProgress';
import { KIND_LABELS } from '../pcap/rareRules';

export const KIND_ORDER = [
  'colorful',
  'shiny',
  'exotic',
  'pollution',
  'big',
  'small',
  'high',
  'low',
] as const;

export const MUTATION_KINDS = new Set(['colorful', 'shiny', 'exotic', 'pollution']);

/**
 * 15 套主题自适应的语义徽章样式：
 * 优先使用映射到 --p-* 主题变量的色阶（amber/rose/emerald/sky/pink）与柔和透明边框，
 * 确保在暗黑刊物、光门夜演、柔光治愈、毛玻璃与液态玻璃下都具备清晰对比度且不刺眼。
 */
export const KIND_BADGE_CLASS: Record<string, string> = {
  colorful: 'border border-pink-300/80 bg-pink-50 text-pink-800',
  shiny: 'border border-amber-300/90 bg-amber-50 text-amber-800',
  exotic: 'border border-sky-300/90 bg-sky-50 text-sky-800',
  pollution: 'border border-rose-300/90 bg-rose-50 text-rose-700',
  big: 'border border-info-line bg-info-soft text-info',
  small: 'border border-info-line bg-info-soft text-info',
  high: 'border border-accent-line bg-accent-soft text-accent-strong',
  low: 'border border-accent-line bg-accent-soft text-accent-strong',
};

export const KIND_DOT_COLOR: Record<string, string> = {
  pollution: 'rgb(var(--p-rose-600))',
  exotic: 'rgb(var(--p-sky-600))',
  shiny: 'rgb(var(--p-amber-600))',
  colorful: 'rgb(var(--p-pink-600))',
  big: 'rgb(var(--p-sky-600))',
  small: 'rgb(var(--p-sky-600))',
  high: 'var(--color-accent)',
  low: 'var(--color-accent)',
};

const DOT_PRIORITY = ['pollution', 'exotic', 'shiny', 'colorful', 'big', 'small', 'high', 'low'] as const;

export function kindDotColor(kinds: readonly string[]): string {
  for (const kind of DOT_PRIORITY) {
    if (kinds.includes(kind)) return KIND_DOT_COLOR[kind];
  }
  return 'var(--color-ink-muted)';
}

export function kindLabel(kind: string): string {
  return KIND_LABELS[kind as keyof typeof KIND_LABELS] || kind;
}

export function sortKinds(kinds: Iterable<string>): string[] {
  return [...new Set(kinds)].sort((a, b) => {
    const ia = KIND_ORDER.indexOf(a as (typeof KIND_ORDER)[number]);
    const ib = KIND_ORDER.indexOf(b as (typeof KIND_ORDER)[number]);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
}

/** 百分位文案：截断一位小数（不四舍五入），整数去掉 `.0`，缺失给 `—`。 */
export function formatPct(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const truncated = Math.trunc(value * 10) / 10;
  return `${Number.isInteger(truncated) ? truncated : truncated.toFixed(1)}%`;
}

/** 分贝文案：完整保留负号（如 `-13 dB`）与正号（如 `+14 dB`），0 显示 `0 dB`。 */
export function formatVoiceDb(value: number | null | undefined, compact = false): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const rounded = Math.round(value);
  const sign = rounded > 0 ? '+' : '';
  return compact ? `${sign}${rounded}dB` : `${sign}${rounded} dB`;
}

export function isHotVoice(value: number | null | undefined): boolean {
  return value != null && Number.isFinite(value) && Math.abs(value) >= 96;
}

export function hasBodyKind(kinds: readonly string[]): boolean {
  return kinds.includes('big') || kinds.includes('small');
}

export interface GuardMeta {
  /** S6 三守卫识别：1659 酸涩=污染 / 1660 奇妙=奇异 / 1662 美好=普通或异色 */
  impliedKind?: 'pollution' | 'exotic';
  tag?: string;
}

/**
 * 识别 S6 三守卫：
 * - 酸涩的记忆（1659）→ 污染
 * - 奇妙的记忆（1660）→ 奇异
 * - 美好的记忆（1662）→ 普通或异色（异色看 mutation/kinds）
 */
export function s6GuardMeta(guardName: string | null | undefined): GuardMeta {
  const name = (guardName ?? '').trim();
  if (!name) return {};
  if (name.includes('酸涩') || name.includes('1659')) {
    return { impliedKind: 'pollution', tag: 'S6 · 酸涩守卫' };
  }
  if (name.includes('奇妙') || name.includes('1660')) {
    return { impliedKind: 'exotic', tag: 'S6 · 奇妙守卫' };
  }
  if (name.includes('美好') || name.includes('1662')) {
    return { tag: 'S6 · 美好守卫' };
  }
  return {};
}

type EncounterWithExtras = SeasonEncounter & { kinds?: readonly string[] };

/** 提取奇遇战精灵的全部稀有/变异/体型/声音徽章，完整兼容 S6 三守卫与 mutation 位掩码。 */
export function encounterBadgesOf(encounter: SeasonEncounter): string[] {
  const ext = encounter as EncounterWithExtras;
  const seen = new Set<string>(ext.kinds ?? encounter.bodyKinds ?? []);
  const mutation = encounter.mutation ?? 0;
  if ((mutation & 8) !== 0) seen.add('colorful');
  if ((mutation & 1) !== 0) seen.add('shiny');
  if ((mutation & 166) !== 0) seen.add('pollution');

  const guard = s6GuardMeta(encounter.guardName);
  if (guard.impliedKind) seen.add(guard.impliedKind);

  if (encounter.voiceDb != null && Number.isFinite(encounter.voiceDb)) {
    if (encounter.voiceDb >= 96) seen.add('high');
    else if (encounter.voiceDb <= -96) seen.add('low');
  }
  return sortKinds(seen);
}
